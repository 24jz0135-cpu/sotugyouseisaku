import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import '../ledger.js';
import '../analysis-data.js';

export async function createAnalysisWorkflow({directory,receipts}){
 const file=path.join(directory,'analysis-groups.json');let state={version:1,groups:[]},writes=Promise.resolve();
 try{state=JSON.parse(await fs.readFile(file,'utf8'));if(state.version!==1||!Array.isArray(state.groups)||state.groups.some(g=>!g.id||!Array.isArray(g.images)||!Array.isArray(g.records)||!Array.isArray(g.delivered)))throw Error('解析待ちデータの形式が不正です');}catch(e){if(e.code!=='ENOENT')throw e;}
 const clone=x=>structuredClone(x);
 const transaction=fn=>{
  const result=writes.catch(()=>{}).then(async()=>{const next=clone(state),value=fn(next);await fs.writeFile(file+'.tmp',JSON.stringify(next),{mode:0o600});await fs.rename(file+'.tmp',file);state=next;return clone(value);});
  writes=result.then(()=>{},()=>{});return result;
 };
 function image(value){
  if(!value||typeof value.receiptId!=='string'||!value.receiptId.trim()||value.receiptId.length>150)throw Error('画像の番号が不正です');
  if(value.lanId){const r=receipts().find(r=>r.id===value.lanId);if(!r||value.receiptId!=='R-'+r.hash.slice(0,32))throw Error('受信した写真と解析番号が一致しません');return {receiptId:value.receiptId,lanId:r.id,deviceId:r.deviceId,sourceReceiptId:r.hash};}
  return {receiptId:value.receiptId,lanId:null,deviceId:null};
 }
 return {
  getState:()=>({...clone(state),groups:clone(state.groups.filter(g=>!g.superseded))}),
  async prepare(values,per=2){
   if(![1,2,4].includes(per)||!Array.isArray(values)||!values.length||values.length>5000)throw Error('写真と、1枚・2枚・4枚のいずれかを選んでください');
   const images=values.map(image),keys=new Set();for(const i of images){const key=(i.lanId||'local')+':'+i.receiptId;if(keys.has(key))throw Error('写真の指定が重複しています');keys.add(key);}
   return transaction(next=>{
    const selected=new Set(),fresh=new Map();
    const key=i=>(i.lanId||'local')+':'+i.receiptId;
    for(const g of next.groups){
     if(!g.superseded&&!g.copiedAt&&!g.records.length&&g.images.every(i=>keys.has(key(i))))g.superseded=true;
    }
    for(const i of images){
     const old=next.groups.find(g=>!g.superseded&&g.images.some(p=>key(p)===key(i)));
     if(old){selected.add(old.id);continue;}
     const owner=i.deviceId||'local';if(!fresh.has(owner))fresh.set(owner,[]);fresh.get(owner).push(i);
    }
    for(const rows of fresh.values())for(let n=0;n<rows.length;n+=per){
     const chunk=rows.slice(n,n+per),chunkKeys=new Set(chunk.map(key));
     let g=next.groups.find(g=>!g.copiedAt&&!g.records.length&&g.images.length===chunk.length&&g.images.every(i=>chunkKeys.has(key(i))));
     if(g)g.superseded=false;
     else{g={id:'G-'+randomUUID(),created:new Date().toISOString(),images:chunk,records:[],delivered:[],copiedAt:null};next.groups.push(g);}
     selected.add(g.id);
    }
    return {groups:next.groups.filter(g=>selected.has(g.id))};
   });
  },
  copied(id){return transaction(next=>{const group=next.groups.find(g=>g.id===id);if(!group)throw Error('保存した作業が見つかりません');group.copiedAt=new Date().toISOString();return {ok:true};});},
  async importAnswers(text){
   const blocks=OisoAnalysisData.parse(text);
   return transaction(next=>{
    const added=new Set(),skipped=new Set(),returned=new Map(),updated=new Set();
    for(const block of blocks){
     const candidates=block.groupId?next.groups.filter(g=>g.id===block.groupId):next.groups;
     if(block.groupId&&!candidates.length)throw Error('このPCに保存されていない解析グループです');
     for(const row of block.records){
      const matches=candidates.filter(g=>g.images.some(i=>i.receiptId===row.receiptId));
      if(!matches.length)throw Error('写真の番号が一致しません。今回の画像で作成した回答全体を確認してください');
      const owners=new Set(matches.map(g=>g.images[0]?.deviceId||'local'));
      for(const owner of owners){
       const related=next.groups.filter(g=>(g.images[0]?.deviceId||'local')===owner&&g.images.some(i=>i.receiptId===row.receiptId));
       const old=related.flatMap(g=>g.records).find(r=>r.receiptId===row.receiptId),source=related[0].images.find(i=>i.receiptId===row.receiptId);
       const record=old||{...row,...(source.sourceReceiptId?{sourceReceiptId:source.sourceReceiptId}:{}),confirmed:false};
       const key=owner+':'+row.receiptId;if(old){if(!added.has(key))skipped.add(key);}else added.add(key);
       for(const group of related)if(!group.records.some(r=>r.receiptId===row.receiptId)){group.records.push(record);group.importedAt=new Date().toISOString();updated.add(group.id);}
       returned.set(record.receiptId,record);
      }
     }
    }
    return {added:added.size,skipped:skipped.size,records:[...returned.values()],groups:next.groups.filter(g=>updated.has(g.id)&&!g.superseded)};
   });
  },
  forDevice(deviceId){return {groups:clone(state.groups.filter(g=>!g.superseded&&g.images[0]?.deviceId===deviceId).map(g=>({id:g.id,records:g.records.filter(r=>!g.delivered.includes(r.receiptId))})).filter(g=>g.records.length))};},
  acknowledge(deviceId,groupId,ids){
   if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)throw Error('受取確認の番号が不正です');
   return transaction(next=>{const group=next.groups.find(g=>g.id===groupId&&g.images[0]?.deviceId===deviceId);if(!group)throw Error('受取確認の作業が見つかりません');if(ids.some(id=>!group.records.some(r=>r.receiptId===id)))throw Error('未取り込みの結果は受取済みにできません');for(const related of next.groups.filter(g=>g.images[0]?.deviceId===deviceId)){const received=ids.filter(id=>related.records.some(r=>r.receiptId===id));related.delivered=[...new Set([...related.delivered,...received])];if(received.length)related.deliveredAt=new Date().toISOString();}return {ok:true};});
  }
 };
}
