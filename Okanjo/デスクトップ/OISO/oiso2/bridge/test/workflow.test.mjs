import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createAnalysisWorkflow} from '../workflow.mjs';
const row=id=>({receiptId:id,date:'2026-12-08',vendor:'お店',amount:1200,category:'消耗品費',confidence:null});
test('prepare persists groups; later multi-answer import is atomic; partial delivery is isolated and acknowledged after restart',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'oaiso-workflow-'));
 const receipts=[{id:'a'.repeat(32),deviceId:'phone-a',hash:'1'.repeat(64)},{id:'b'.repeat(32),deviceId:'phone-a',hash:'2'.repeat(64)},{id:'c'.repeat(32),deviceId:'phone-b',hash:'3'.repeat(64)}];
 const images=receipts.map(r=>({receiptId:'R-'+r.hash.slice(0,32),lanId:r.id}));
 try{
  let store=await createAnalysisWorkflow({directory:dir,receipts:()=>receipts});
  const prepared=await store.prepare(images,2);assert.equal(prepared.groups.length,2);const [a,b]=prepared.groups;
  assert.equal((await store.prepare(images,4)).groups[0].id,a.id);assert.equal(store.getState().groups.length,2);
  await assert.rejects(store.prepare([{...images[0],receiptId:'wrong'}]),/一致/);
  await store.copied(a.id);store=await createAnalysisWorkflow({directory:dir,receipts:()=>receipts});assert.ok(store.getState().groups[0].copiedAt);
  const one=JSON.stringify({groupId:a.id,records:[row(images[0].receiptId)]});
  const bad=JSON.stringify({groupId:b.id,records:[row('unknown')]});
  await assert.rejects(store.importAnswers(one+'\n'+bad),/番号/);assert.equal(store.forDevice('phone-a').groups.length,0);
  await store.importAnswers('```json\n'+one+'\n```');assert.equal(store.forDevice('phone-a').groups[0].records.length,1);assert.equal(store.forDevice('phone-b').groups.length,0);
  await assert.rejects(store.acknowledge('phone-b',a.id,[images[0].receiptId]),/見つかりません/);
  await assert.rejects(store.acknowledge('phone-a',a.id,[images[1].receiptId]),/未取り込み/);
  await store.acknowledge('phone-a',a.id,[images[0].receiptId]);assert.equal(store.forDevice('phone-a').groups.length,0);
  const next=JSON.stringify({groupId:a.id,records:[row(images[1].receiptId)]}),other=JSON.stringify({groupId:b.id,records:[row(images[2].receiptId)]});
  await store.importAnswers('回答1\n```json\n'+next+'\n```\n回答2\n```json\n'+other+'\n```');
  const repeated=await store.importAnswers(JSON.stringify([{...row(images[0].receiptId),vendor:'上書きしない'}]));assert.ok(repeated.skipped);assert.equal(store.getState().groups[0].records[0].vendor,'お店');
  store=await createAnalysisWorkflow({directory:dir,receipts:()=>receipts});assert.equal(store.forDevice('phone-a').groups[0].records[0].receiptId,images[1].receiptId);assert.equal(store.forDevice('phone-a').groups[0].records[0].sourceReceiptId,receipts[1].hash);
  assert.equal(store.forDevice('phone-b').groups.length,1);
  const operations=await Promise.all([store.acknowledge('phone-a',a.id,[images[1].receiptId]),store.copied(b.id)]);assert.equal(operations.length,2);assert.equal(store.forDevice('phone-a').groups.length,0);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
test('malformed answers and corrupt saved data are rejected without losing existing work',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'oaiso-workflow-'));
 try{
  const store=await createAnalysisWorkflow({directory:dir,receipts:()=>[]});await store.prepare([{receiptId:'R-local'}],1);
  for(const text of ['[{','説明です[]','[]','```json\n'+JSON.stringify([row('R-local'),row('R-local')])+'\n```',JSON.stringify([{...row('R-local'),amount:'oops'}])])await assert.rejects(store.importAnswers(text));
  assert.equal(store.getState().groups[0].records.length,0);
  await store.importAnswers(JSON.stringify({records:[{...row('R-local'),vendor:'店名に } と [ と \"引用\" を含む'}]}));
  assert.equal(store.getState().groups[0].records.length,1);
  await fs.writeFile(path.join(dir,'analysis-groups.json'),'broken');await assert.rejects(createAnalysisWorkflow({directory:dir,receipts:()=>[]}));assert.equal(await fs.readFile(path.join(dir,'analysis-groups.json'),'utf8'),'broken');
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});

test('changing unsent image grouping preserves older group answers and does not duplicate phone delivery',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'oaiso-regroup-'));
 const receipts=Array.from({length:4},(_,i)=>({id:String(i).repeat(32),hash:String(i+1).repeat(64),deviceId:'phone'}));const images=receipts.map(r=>({receiptId:'R-'+r.hash.slice(0,32),lanId:r.id}));
 try{
  const store=await createAnalysisWorkflow({directory:dir,receipts:()=>receipts});
  const old=await store.prepare(images,1);assert.equal(old.groups.length,4);
  assert.equal((await store.prepare(images,2)).groups.length,2);
  const current=await store.prepare(images,4);assert.equal(current.groups.length,1);assert.equal(store.getState().groups.length,1);
  const imported=await store.importAnswers(JSON.stringify({groupId:old.groups[0].id,records:[row(images[0].receiptId)]}));assert.equal(imported.added,1);assert.equal(store.forDevice('phone').groups[0].id,current.groups[0].id);assert.equal(store.forDevice('phone').groups[0].records.length,1);
  await store.acknowledge('phone',current.groups[0].id,[images[0].receiptId]);assert.equal(store.forDevice('phone').groups.length,0);
  await store.copied(current.groups[0].id);assert.equal((await store.prepare(images,1)).groups[0].id,current.groups[0].id);
 }finally{await fs.rm(dir,{recursive:true,force:true});}
});
