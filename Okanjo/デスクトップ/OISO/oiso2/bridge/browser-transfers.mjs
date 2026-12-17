import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const maxImageBytes = 20 * 1024 * 1024;
const sessionDuration = 12 * 60 * 60_000;
const hash = value => createHash('sha256').update(value).digest('hex');
const assets = new Map([
  ['', ['../phone-review/transfer.html', 'text/html']],
  ['transfer.js', ['../phone-review/transfer.js', 'text/javascript']],
  ['review-data.js', ['../mobile-review-data.js', 'text/javascript']],
  ['review.js', ['../../../../スマートフォン/OISO/instant-ledger/frontend-app/review.js', 'text/javascript']],
  ['style.css', ['../phone-review/style.css', 'text/css']],
]);

async function body(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Error('送信サイズが大きすぎます');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

function localAddress(value) {
  const ip = value?.replace(/^::ffff:/, '');
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip ?? '');
}

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

export function createBrowserTransfers({state, save, workflow, storeReceipt, now = Date.now}) {
  state.browserSessions ??= [];
  const uploading = new Set();
  const active = () => state.browserSessions.filter(session => session.expiresAt > now());
  return {
    hasActive: () => active().length > 0,
    async create() {
      const previous = active();
      if (previous.length >= 10) throw Error('同時に開ける接続は10件までです');
      const token = randomBytes(24).toString('base64url');
      const session = {id: randomBytes(16).toString('hex'), hash: hash(token), expiresAt: now() + sessionDuration};
      state.browserSessions = [...previous, session];
      await save();
      return {id: session.id, token, expiresAt: session.expiresAt};
    },
    async revoke(id) {
      state.browserSessions = state.browserSessions.filter(session => session.id !== id);
      await save();
    },
    async handle(req, res, pathname) {
      const match = /^\/b\/([A-Za-z0-9_-]{32})\/(.*)$/.exec(pathname);
      const host = req.headers.host ?? '';
      const session = match && localAddress(req.socket.remoteAddress) &&
        /^(?:\d{1,3}\.){3}\d{1,3}:\d+$/.test(host) && localAddress(host) &&
        active().find(item => item.hash === hash(match[1]));
      if (!session) {
        return json(res, 404, {error: '接続が終了しました。PCで「Safari用のQRを表示」を押して開き直してください。'});
      }
      const action = match[2];
      if (req.method === 'GET' && action === 'data') {
        return json(res, 200, {
          expiresAt: session.expiresAt,
          received: state.receipts.filter(receipt => receipt.deviceId === session.id).length,
          ...workflow.forDevice(session.id),
        });
      }
      if (req.method === 'GET' && assets.has(action)) {
        const [file, type] = assets.get(action);
        const data = await readFile(new URL(file, import.meta.url));
        res.writeHead(200, {'Content-Type': type + '; charset=utf-8'});
        return res.end(data);
      }
      if (req.method !== 'POST' || !['upload', 'ack'].includes(action)) return json(res, 404, {});
      if (req.headers['x-oiso-browser'] !== '1' ||
          (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        return json(res, 403, {error: 'OISOのSafari画面から操作してください'});
      }
      try {
        if (action === 'ack') {
          if (req.headers['content-type'] !== 'application/json') return json(res, 415, {});
          const data = JSON.parse((await body(req, 32 * 1024)).toString('utf8'));
          return json(res, 200, await workflow.acknowledge(session.id, data.groupId, data.receiptIds));
        }
        if (req.headers['content-type'] !== 'application/octet-stream') return json(res, 415, {});
        if (Number(req.headers['content-length']) > maxImageBytes) return json(res, 413, {error: '写真は20MB以内にしてください'});
        if (uploading.has(session.id) || uploading.size >= 4) return json(res, 429, {error: '写真を受信中です。少し待ってから再試行してください'});
        uploading.add(session.id);
        try {
          const bytes = await body(req, maxImageBytes);
          if (!active().includes(session)) return json(res, 404, {error: '接続が終了しました'});
          const {id, added} = await storeReceipt(session.id, bytes, undefined, 100);
          return json(res, added ? 201 : 200, {id, added});
        } finally {
          uploading.delete(session.id);
        }
      } catch (error) {
        return json(res, 400, {error: error.message});
      }
    },
  };
}
