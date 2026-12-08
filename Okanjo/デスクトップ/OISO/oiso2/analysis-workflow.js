globalThis.OisoWorkflow=(()=>{
 let groups=[],busy=false,preparing=false,ready=false;
 const get=id=>document.getElementById(id);
 async function request(action,body){return bridgeRequest('/api/workflow/'+action,body?{method:'POST',headers:{'Content-Type':'application/json','X-Oiso-Lan':'1'},body:JSON.stringify(body)}:{});}
 async function refresh(){
  if(!bridge.online)return;
  const state=await request('state');groups=state.groups;ready=true;
  const waiting=groups.reduce((n,g)=>n+g.images.length-g.records.length,0),returning=groups.reduce((n,g)=>n+g.records.length-g.delivered.length,0);
  get('analysis-status').textContent=`結果の取り込み待ち ${waiting}枚・スマホへの保存確認待ち ${returning}件。コピーしただけでは、ChatGPTへの送信完了にはなりません。`;
  const out=get('analysis-history');out.replaceChildren();
  for(const g of [...groups].reverse()){
   const card=document.createElement('article'),title=document.createElement('p');card.className='analysis-job';
   const label=g.records.length===g.images.length?(g.delivered.length===g.images.length?'スマホに保存済み':g.images[0]?.deviceId?'スマホの受け取り待ち':'取り込み済み・④からスマホへ渡せます'):g.copiedAt?'結果の取り込み待ち（送信状況は未確認）':'画像の準備済み（送信状況は未確認）';
   title.textContent=`${new Date(g.created).toLocaleString('ja-JP')} · ${g.images.length}枚 · ${label} · 回収 ${g.records.length}/${g.images.length}件`;
   const show=document.createElement('button');show.className='sub';show.textContent='この作業の画像を表示';show.onclick=async()=>{try{await showGroups([g]);get('batches').scrollIntoView({behavior:'smooth'});}catch(e){get('analysis-status').textContent=e.message;}};
   card.append(title,show);
   if(g.records.length){const result=document.createElement('button');result.className='sub';result.textContent='この結果を④に表示';result.onclick=()=>{importLedger(g.records);get('step-return').scrollIntoView({behavior:'smooth'});};card.append(result);}
   out.append(card);
  }
 }
 async function photoFor(i){
  const existing=S.r.find(r=>r.id===i.receiptId&&(!i.lanId||i.lanId===r.sourceLanId));if(existing)return existing;
  if(i.lanId){const response=await fetch(bridge.base+'/api/lan/images/'+i.lanId);if(!response.ok)throw Error('保存した写真を開けませんでした');const blob=await response.blob();return {...await load(new File([blob],i.lanId,{type:blob.type})),id:i.receiptId,sourceLanId:i.lanId};}
  const history=await workspaceTransaction('readonly',null,'history')||[];
  const saved=history.flatMap(h=>h.images).find(r=>r.id===i.receiptId);if(!saved)throw Error('元画像をもう一度選んでください。保存済みの解析結果はそのまま残っています。');return Object.assign(await load(saved.file),saved);
 }
 async function showGroups(rows){
  const prepared=[];
  try{for(const g of rows){const items=[];for(const i of g.images)items.push(await photoFor(i));prepared.push(batch(items,prepared.length,g.id));}}
  catch(e){for(const b of prepared)for(const i of b.items)if(!S.r.includes(i))URL.revokeObjectURL(i.url);throw e;}
  for(const b of S.b)for(const i of b.items)if(!S.r.includes(i))URL.revokeObjectURL(i.url);S.b=prepared;renderBatches();
 }
 async function prepare(){
  if(preparing)return;preparing=true;make.disabled=true;
  try{
   if(!S.r.length)throw Error('先に写真を選ぶか、スマホから送ってください');
   const data=await request('prepare',{images:S.r.map(r=>({receiptId:r.id,lanId:r.sourceLanId||null})),per:+get('per').value});
   await refresh();const pending=data.groups.filter(g=>g.records.length<g.images.length);await showGroups(pending.length?pending:data.groups);
  }finally{preparing=false;make.disabled=!S.r.length;}
 }
 async function importText(supplied){
  if(busy)return;const text=(typeof supplied==='string'?supplied:get('answer').value).trim();if(!text){get('answer-status').textContent='ChatGPTの回答全体を貼り付けてください。複数の回答もまとめて取り込めます。';return;}
  busy=true;get('answer-import').disabled=true;
  try{
   if(!bridge.online)throw Error('PC補助アプリに接続できません。OISO2を起動して、もう一度取り込んでください');
   if(S.r.length)await request('prepare',{images:S.r.map(r=>({receiptId:r.id,lanId:r.sourceLanId||null})),per:+get('per').value});
   const result=await request('import',{text});importLedger(result.records);await refresh();
   get('answer-status').textContent=`新しく${result.added}件を取り込みました。重複する${result.skipped}件は保存済みの内容を保護しました。スマホを同じWi-Fiにつなぎ、ホームを開くかPCに再接続すると、未確定として受け取れます。旧版のスマホは④のコードをご利用ください。`;
   get('step-return').scrollIntoView({behavior:'smooth'});
  }catch(e){get('answer-status').textContent='取り込めませんでした。'+e.message;}
  finally{busy=false;get('answer-import').disabled=false;}
 }
 get('answer').addEventListener('paste',()=>setTimeout(importText,0));
 get('workflow-refresh').onclick=()=>refresh().catch(e=>get('analysis-status').textContent=e.message);
 return {prepare,refresh,importText,copied:id=>request('copied',{groupId:id}),assigned:lanId=>groups.some(g=>g.images.some(i=>i.lanId===lanId)),get ready(){return ready;}};
})();
