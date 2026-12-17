import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {start as startLan} from '../デスクトップ/OISO/oiso2/bridge/lan-helper/server.mjs';
import { createResultShares } from '../デスクトップ/OISO/oiso2/bridge/result-shares.mjs';
const csv = 'receiptId,date,vendor,amount,category,confidence\nR-1,2026-11-10,店舗,1250,消耗品費,0.8\nR-2,,,,,';

test('phone receives only explicitly shared results; assets, revocation and expiry work', async t => {
  let time = 100;
  const shares = createResultShares({port:0, host:'127.0.0.1', ttl:100, now:()=>time});
  t.after(()=>shares.close());
  const first = await shares.create(csv);
  const base = `http://127.0.0.1:${first.port}`, url = `${base}/s/${first.token}/`;
  assert.equal(first.count,2);
  assert.equal((await (await fetch(url+'data')).json()).csv,csv);
  const page=await fetch(url);
  assert.match(await page.text(),/解析結果を確認する/);
  assert.equal(page.headers.get('cache-control'),'no-store');
  for(const asset of ['review.js','review-data.js','receive.js','style.css']) assert.equal((await fetch(url+asset)).status,200,asset);
  for(const path of ['/','/api/inbox','/api/analyze',`/s/${'x'.repeat(32)}/data`]) assert.equal((await fetch(base+path)).status,404,path);
  assert.equal((await fetch(url+'data',{method:'POST',body:'{}'})).status,405);
  assert.equal(shares.revoke(first.token),true);
  assert.equal((await fetch(url+'data')).status,404);
  const second=await shares.create(csv);
  time=201;
  assert.equal((await fetch(`${base}/s/${second.token}/data`)).status,404);
});

test('malformed, duplicate and oversized shares are rejected without publishing', async t=>{
  const shares=createResultShares({port:0,host:'127.0.0.1'});t.after(()=>shares.close());
  for(const value of ['', {}, 'x'.repeat(2*1024*1024+1), csv+'\nR-1,,,,,']) await assert.rejects(shares.create(value));
});

test('browser transfers persist receipt ownership and deliver only that session’s results', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'oiso-browser-transfer-'));
  const start = () => startLan({directory: dir, port: 0, adminPort: 0, discoveryPort: 0, quiet: true});
  let lan = await start();
  let shares;
  t.after(async () => {
    await shares?.close();
    await lan.close();
    await rm(dir, {recursive: true, force: true});
  });
  async function open() {
    shares = createResultShares({port: 0, host: '127.0.0.1', browserTransfers: lan.browserTransfers});
    return 'http://127.0.0.1:' + await shares.start();
  }
  let base = await open();
  const first = await lan.browserTransfers.create();
  const second = await lan.browserTransfers.create();
  const url = (session, route = '') => base + '/b/' + session.token + '/' + route;
  const get = async (session) => (await fetch(url(session, 'data'))).json();
  const send = (session, route, body, type) => fetch(url(session, route), {
    method: 'POST',
    headers: {'X-Oiso-Browser': '1', 'Content-Type': type},
    body,
  });
  const page = await fetch(url(first));
  assert.match(await page.text(), /写真をPCに送る/);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.equal((await fetch(url(first, 'transfer.js'))).status, 200);
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
  const photo = await send(first, 'upload', bytes, 'application/octet-stream');
  assert.equal(photo.status, 201);
  const {id} = await photo.json();
  assert.equal((await send(first, 'upload', bytes, 'application/octet-stream')).status, 200);
  assert.equal((await send(first, 'upload', 'not an image', 'application/octet-stream')).status, 400);
  assert.equal((await get(first)).received, 1);
  assert.equal((await get(second)).received, 0);
  const receiptId = 'R-' + createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  const {groups: [group]} = await lan.workflow.prepare([{receiptId, lanId: id}], 1);
  await lan.workflow.importAnswers(JSON.stringify({groupId: group.id, records: [{
    receiptId, date: '2026-12-17', vendor: 'テスト店舗', amount: 300, category: '消耗品費',
  }]}));
  await shares.close();
  shares = undefined;
  await lan.close();
  lan = await start();
  assert.equal(lan.browserTransfers.hasActive(), true);
  base = await open();
  assert.equal((await get(first)).groups[0].records[0].vendor, 'テスト店舗');
  assert.deepEqual((await get(second)).groups, []);
  const ack = JSON.stringify({groupId: group.id, receiptIds: [receiptId]});
  assert.equal((await send(second, 'ack', ack, 'application/json')).status, 400);
  assert.equal((await send(first, 'ack', ack, 'application/json')).status, 200);
  assert.deepEqual((await get(first)).groups, []);
  await lan.browserTransfers.revoke(first.id);
  assert.equal((await fetch(url(first, 'data'))).status, 404);
});
