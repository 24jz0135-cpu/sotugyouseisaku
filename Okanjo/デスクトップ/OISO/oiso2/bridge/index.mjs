import { start as startLan } from './lan-helper/server.mjs';
import { saveLocalImage } from './upload.mjs';
import { fileURLToPath } from 'node:url';
const appDirectory = fileURLToPath(new URL('../', import.meta.url));
import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import QRCode from 'qrcode';
import { createResultShares, lanAddresses } from './result-shares.mjs';

try {
  const envFile = await readFile(resolve(process.cwd(), '.env'), 'utf8');
  for (const line of envFile.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
} catch { /* .env is optional; process environment variables also work. */ }

const config = { token: process.env.DISCORD_BOT_TOKEN, channelId: process.env.DISCORD_CHANNEL_ID, port: Number(process.env.PORT || 8788), analyzer: process.env.ANALYZER_MODE || 'mock', codex: process.env.CODEX_COMMAND || 'codex', autoAnalyze: process.env.AUTO_ANALYZE === 'true' };
const root = resolve(process.cwd(), 'bridge-data');
const inbox = join(root, 'inbox');
const results = join(root, 'results');
export const lanHelper = await startLan({ directory: join(root, 'lan'), port: Number(process.env.LAN_PORT||8793), adminPort: Number(process.env.LAN_ADMIN_PORT||8794), discoveryPort: Number(process.env.LAN_DISCOVERY_PORT||8795) });
const {browserTransfers} = lanHelper;
const resultShares = createResultShares({
  port: Number(process.env.RESULT_SHARE_PORT || 8789), browserTransfers,
});
if (browserTransfers.hasActive()) {
  resultShares.start().catch(error => console.error('Safari接続を再開できません:', error.message));
}
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const mimeFor = filename => ({ '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[extname(filename).toLowerCase()] || 'image/jpeg');
await Promise.all([mkdir(inbox, { recursive: true }), mkdir(results, { recursive: true })]);

function csvEscape(value) { const text = value == null ? '' : String(value); return /[\",\n]/.test(text) ? `\"${text.replaceAll('\"', '\"\"')}\"` : text; }
function toCsv(records) { const fields = ['receiptId', 'date', 'vendor', 'amount', 'category', 'confidence']; return [fields.join(','), ...records.map(record => fields.map(field => csvEscape(record[field])).join(','))].join('\n'); }
async function listInbox() {
  const files = await readdir(inbox);
  const rows = await Promise.all(files.filter(file => imageExtensions.has(extname(file).toLowerCase())).map(async file => {
    const info = await stat(join(inbox, file)); const [id] = file.split('__');
    return { id, fileName: file.slice(file.indexOf('__') + 2), size: info.size, receivedAt: info.mtime.toISOString(), url: `/api/files/${encodeURIComponent(file)}` };
  }));
  return rows.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}
async function saveAttachment(attachment) {
  const sourceName = basename(attachment.name || 'receipt.jpg').replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!imageExtensions.has(extname(sourceName).toLowerCase())) return null;
  if (attachment.size > 20 * 1024 * 1024) throw new Error(`${sourceName} は20MBを超えています`);
  const id = `D-${randomUUID().slice(0, 8).toUpperCase()}`;
  const destination = join(inbox, `${id}__${sourceName}`);
  const response = await fetch(attachment.url);
  if (!response.ok || !response.body) throw new Error(`${sourceName} をダウンロードできませんでした`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
  return { id, fileName: sourceName };
}
async function receiptFiles(ids) { const rows = await listInbox(); const byId = new Map(rows.map(row => [row.id, row])); return ids.map(id => byId.get(id)).filter(Boolean).map(row => ({ ...row, path: join(inbox, `${row.id}__${row.fileName}`) })); }
function run(command, args) { return new Promise((resolveRun, reject) => {
  const child = spawn(command, args, { cwd: root, shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  const timer = setTimeout(() => { child.kill(); reject(new Error('解析が5分以内に完了しませんでした。Codexのログインと利用枠を確認してください。')); }, 300_000);
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-8000); });
  child.on('error', error => { clearTimeout(timer); reject(error); });
  child.on('close', code => { clearTimeout(timer); code === 0 ? resolveRun() : reject(new Error(stderr || `${command} exited with ${code}`)); });
}); }
async function analyze(ids) {
  const files = await receiptFiles(ids); if (!files.length) throw new Error('解析する受信画像を選択してください');
  const jobId = `job-${Date.now()}-${randomUUID().slice(0, 8)}`; let records;
  if (config.analyzer === 'codex') {
    const outputPath = join(results, `${jobId}.json`); const imagePaths = files.map(file => file.path).join(',');
    const prompt = `画像内の各レシートを解析してください。画像の対応IDは順に ${files.map(file => file.id).join(', ')} です。日付、店名、合計金額、勘定科目候補を抽出し、読めない値は null にしてください。JSONだけを返してください。`;
    await run(config.codex, ['exec', '--sandbox', 'read-only', '--skip-git-repo-check', '--image', imagePaths, '--output-schema', fileURLToPath(new URL('./schema.json', import.meta.url)), '--output-last-message', outputPath, prompt]);
    records = JSON.parse(await readFile(outputPath, 'utf8')).records;
    const expected = new Set(files.map(file => file.id));
    if (!Array.isArray(records) || records.length !== expected.size || records.some(record => !record || !expected.delete(record.receiptId) || !['date', 'vendor', 'category'].every(key => record[key] === null || typeof record[key] === 'string') || !['amount', 'confidence'].every(key => record[key] === null || Number.isFinite(record[key])))) throw new Error('解析結果の形式またはレシートIDが一致しません。再解析してください。');
  } else records = files.map(file => ({ receiptId: file.id, date: null, vendor: null, amount: null, category: null, confidence: null }));
  const csv = toCsv(records); const csvPath = join(results, `${jobId}.csv`); await writeFile(csvPath, `\uFEFF${csv}`, 'utf8');
  return { jobId, records, csv, csvPath, mode: config.analyzer };
}
let discordChannel = null;
let analysisQueue = Promise.resolve();
const jobs = new Map();
const mobileSessions = new Map();
function expireSession(sessionId) {
  const session = mobileSessions.get(sessionId);
  if (!session) return;
  mobileSessions.delete(sessionId);
  session.webhook?.delete('OISO mobile relay session expired').catch(() => {});
}
async function createMobileSession() {
  if (!discordChannel?.createWebhook) throw new Error('Discord Bridgeを接続してから一時QRを作成してください');
  const sessionId = `S-${randomUUID().slice(0, 8).toUpperCase()}`;
  const webhook = await discordChannel.createWebhook({ name: `OISO-${sessionId}` });
  const expiresAt = Date.now() + 10 * 60 * 1000;
  const payload = { format: 'oiso-relay', version: 1, sessionId, uploadUrl: webhook.url, expiresAt };
  mobileSessions.set(sessionId, { webhook, expiresAt });
  setTimeout(() => expireSession(sessionId), 10 * 60 * 1000 + 1000).unref();
  return { ...payload, qrDataUrl: await QRCode.toDataURL(JSON.stringify(payload), { errorCorrectionLevel: 'M', margin: 1, width: 280 }) };
}
async function sendResultToDiscord(result) { if (discordChannel) await discordChannel.send({ content: `OISO2解析結果 ${result.jobId}（${result.records.length}件）`, files: [result.csvPath] }); }
function queueReceiptAnalysis(ids) {
  const jobId = `queue-${Date.now()}-${randomUUID().slice(0, 4)}`;
  jobs.set(jobId, { id: jobId, ids, status: 'queued', createdAt: new Date().toISOString() });
  analysisQueue = analysisQueue.catch(() => {}).then(async () => {
    const job = jobs.get(jobId); job.status = 'running'; job.startedAt = new Date().toISOString();
    try { const result = await analyze(ids); await sendResultToDiscord(result); Object.assign(job, { status: 'completed', completedAt: new Date().toISOString(), resultId: result.jobId }); }
    catch (error) { Object.assign(job, { status: 'failed', completedAt: new Date().toISOString(), error: error.message }); if (discordChannel) await discordChannel.send(`OISO2解析失敗（${jobId}）: ${error.message}`); }
  });
  return jobId;
}
async function bootDiscord() {
  if (!config.token || !config.channelId) { console.log('Discord未設定: ローカルAPIのみを起動します。'); return; }
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent], partials: [Partials.Channel] });
  client.once('ready', async () => { discordChannel = await client.channels.fetch(config.channelId); console.log(`Discord Relay接続済み: ${client.user.tag}`); });
  client.on('messageCreate', async message => {
    const isOisoWebhook = message.webhookId && [...mobileSessions.values()].some(session => session.webhook.id === message.webhookId);
    if ((!isOisoWebhook && message.author.bot) || message.channelId !== config.channelId || !message.attachments.size) return;
    try {
      const saved = (await Promise.all([...message.attachments.values()].map(saveAttachment))).filter(Boolean);
      if (!saved.length) return;
      if (config.autoAnalyze) {
        const jobId = queueReceiptAnalysis(saved.map(file => file.id));
        if (!isOisoWebhook) await message.reply(`OISO2が${saved.length}枚を受信し、固定のレシート解析ジョブ ${jobId} をキューへ追加しました。`);
      } else if (!isOisoWebhook) await message.reply(`OISO2が${saved.length}枚をPCの受信箱へ保存しました。OISO2で確認・解析できます。`);
    } catch (error) { if (!isOisoWebhook) await message.reply(`受信に失敗しました: ${error.message}`); }
  });
  await client.login(config.token);
}
function json(response, status, body) { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': 'http://127.0.0.1:4174' }); response.end(JSON.stringify(body)); }
function parseBody(request, limit = 100000) { request.setEncoding('utf8'); return new Promise((resolveBody, reject) => { let text = ''; request.on('data', chunk => { text += chunk; if (Buffer.byteLength(text) > limit) request.destroy(); }); request.on('end', () => { try { resolveBody(text ? JSON.parse(text) : {}); } catch { reject(new Error('JSON形式が不正です')); } }); request.on('error', reject); }); }
const server = createServer(async (request, response) => {
  if(request.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(request.headers.origin)) return json(response,403,{error:'PC上のOISO2から操作してください'});
  if (request.method === 'OPTIONS') { response.writeHead(204, { 'Access-Control-Allow-Origin': 'http://127.0.0.1:4174', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Oiso-Lan' }); return response.end(); }
  try { const url = new URL(request.url, `http://${request.headers.host}`);
    if (url.pathname.startsWith('/api/lan/')) {
      if(!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.host||'')) return json(response,403,{error:'localhostを使用してください'});
      if(request.method==='POST' && request.headers['x-oiso-lan']!=='1') return json(response,403,{error:'OISO2画面から操作してください'});
      response.setHeader('Cache-Control','no-store');
      if(request.method==='GET' && url.pathname==='/api/lan/receipts') {
        return json(response,200,{receipts:lanHelper.state.receipts.map(r=>({id:r.id,created:r.created,type:r.type,hash:r.hash,deviceId:r.deviceId,url:'/api/lan/images/'+r.id}))});
      }
      if(request.method==='GET' && /^\/api\/lan\/images\/[a-f0-9]{32}$/.test(url.pathname)) {
        const id=url.pathname.split('/').pop();const receipt=lanHelper.state.receipts.find(r=>r.id===id);
        if(!receipt)return json(response,404,{error:'写真が見つかりません'});
        response.writeHead(200,{'Content-Type':'image/'+receipt.type,'X-Content-Type-Options':'nosniff'});
        return response.end(await readFile(join(root,'lan','images',id)));
      }
      const routes = { '/api/lan/state': ['GET','/api/state'], '/api/lan/pair': ['POST','/api/pair'], '/api/lan/revoke': ['POST','/api/revoke'] };
      const route=routes[url.pathname];
      if(!route || request.method!==route[0]) return json(response,404,{error:'not found'});
      if(request.method==='POST' && request.headers['content-type']!=='application/json') return json(response,403,{error:'JSON形式で操作してください'});
      const body=request.method==='POST'?await parseBody(request):null;
      const result=await fetch('http://127.0.0.1:'+lanHelper.adminServer.address().port+route[1], {method:route[0],headers:{'Content-Type':'application/json','X-Oaiso-Admin':'1'},...(body?{body:JSON.stringify(body)}:{})});
      return json(response,result.status,await result.json());
    }
    if(request.method==='GET' && url.pathname==='/lan-pair.js') {response.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return response.end(await readFile(join(appDirectory,'lan-pair.js')));}
    if(url.pathname.startsWith('/api/workflow/')){
      if(!/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.host||''))return json(response,403,{error:'PC上のOaisoから操作してください'});
      if(request.method==='GET'&&url.pathname==='/api/workflow/state')return json(response,200,lanHelper.workflow.getState());
      if(request.method!=='POST'||request.headers['x-oiso-lan']!=='1'||request.headers['content-type']!=='application/json')return json(response,403,{error:'Oaiso画面から操作してください'});
      const body=await parseBody(request,3*1024*1024);
      if(url.pathname==='/api/workflow/prepare')return json(response,200,await lanHelper.workflow.prepare(body.images,body.per));
      if(url.pathname==='/api/workflow/import')return json(response,200,await lanHelper.workflow.importAnswers(body.text));
      if(url.pathname==='/api/workflow/copied')return json(response,200,await lanHelper.workflow.copied(body.groupId));
      return json(response,404,{error:'not found'});
    }
    if (url.pathname === '/api/browser-transfer' || url.pathname === '/api/browser-transfer/revoke') {
      response.setHeader('Cache-Control', 'no-store');
      if (request.method !== 'POST' || !/^(127\.0\.0\.1|localhost):\d+$/.test(request.headers.host ?? '') ||
          request.headers['x-oiso-lan'] !== '1' || request.headers['content-type'] !== 'application/json') {
        return json(response, 403, {error: 'PCのOISO画面から操作してください'});
      }
      const body = await parseBody(request, 4096);
      if (url.pathname.endsWith('/revoke')) {
        await browserTransfers.revoke(body.id);
        return json(response, 200, {ok: true});
      }
      const addresses = lanAddresses();
      if (!addresses.length) throw Error('PCをWi-Fiまたは家庭内LANに接続してください');
      const port = await resultShares.start();
      const session = await browserTransfers.create();
      const links = await Promise.all(addresses.map(async address => {
        const url = `http://${address}:${port}/b/${session.token}/`;
        return {address, url, qrDataUrl: await QRCode.toDataURL(url, {margin: 2, width: 300})};
      }));
      return json(response, 201, {id: session.id, expiresAt: session.expiresAt, links});
    }
    if (request.method === 'POST' && url.pathname === '/api/result-shares') {
      const addresses = lanAddresses();
      if (!addresses.length) throw Error('PCをWi-Fiまたは家庭内LANに接続してください');
      const body = await parseBody(request, 3 * 1024 * 1024);
      const share = await resultShares.create(body.csv);
      const links = await Promise.all(addresses.map(async address => {
        const url = `http://${address}:${share.port}/s/${share.token}/`;
        return { address, url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 280 }) };
      }));
      return json(response, 201, { ...share, links });
    }
    if (request.method === 'POST' && url.pathname === '/api/result-shares/revoke') {
      const body = await parseBody(request); resultShares.revoke(body.token);
      return json(response, 200, { ok: true });
    }
    if (request.method === 'GET' && url.pathname === '/mobile-review-data.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(await readFile(join(appDirectory, '../../../スマートフォン/OISO/instant-ledger/frontend-app/review-data.js')));
    }
    if (request.method === 'GET' && url.pathname === '/ledger.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(await readFile(join(appDirectory, 'ledger.js')));
    }
    const assets = { '/browser-transfer.js':['browser-transfer.js','text/javascript'], '/analysis-data.js':['analysis-data.js','text/javascript'], '/analysis-workflow.js':['analysis-workflow.js','text/javascript'], '/received-photos.js':['received-photos.js','text/javascript'], '/beginner.js': ['beginner.js', 'text/javascript'], '/result-share.js': ['result-share.js', 'text/javascript'], '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/landing.html': ['landing.html', 'text/html'], '/workspace.js': ['workspace.js', 'text/javascript'], '/theme.js': ['theme.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/tax.js': ['tax.js', 'text/javascript'], '/tax-ui.js': ['tax-ui.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
    if (request.method === 'GET' && assets[url.pathname]) {
      const [name, type] = assets[url.pathname];
      response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return response.end(await readFile(join(appDirectory, name)));
    }
    if (request.method === 'POST' && url.pathname === '/api/inbox') return json(response,201,await saveLocalImage(request,inbox));
    if (request.method === 'GET' && url.pathname === '/api/health') return json(response, 200, { ok: true, discord: Boolean(discordChannel), analyzer: config.analyzer, autoAnalyze: config.autoAnalyze });
    if (request.method === 'GET' && url.pathname === '/api/jobs') return json(response, 200, { jobs: [...jobs.values()].slice(-20).reverse() });
    if (request.method === 'POST' && url.pathname === '/api/mobile-sessions') return json(response, 200, await createMobileSession());
    if (request.method === 'GET' && url.pathname === '/api/inbox') return json(response, 200, { receipts: await listInbox() });
    if (request.method === 'GET' && url.pathname.startsWith('/api/files/')) { const file = basename(decodeURIComponent(url.pathname.slice('/api/files/'.length))); const data = await readFile(join(inbox, file)); response.writeHead(200, { 'Content-Type': mimeFor(file), 'Access-Control-Allow-Origin': 'http://127.0.0.1:4174' }); return response.end(data); }
    if (request.method === 'POST' && url.pathname === '/api/analyze') { const body = await parseBody(request); const result = await analyze(Array.isArray(body.ids) ? body.ids : []); let deliveryError; try { await sendResultToDiscord(result); } catch(error) { deliveryError=error.message; } return json(response, 200, { jobId: result.jobId, records: result.records, csv: result.csv, mode: result.mode, sentToDiscord: Boolean(discordChannel)&&!deliveryError, deliveryError }); }
    return json(response, 404, { error: 'not found' });
  } catch (error) { return json(response, 400, { error: error.message }); }
});
server.listen(config.port, '127.0.0.1', () => console.log(`OISO2 Bridge: http://127.0.0.1:${config.port}`));
await bootDiscord();
