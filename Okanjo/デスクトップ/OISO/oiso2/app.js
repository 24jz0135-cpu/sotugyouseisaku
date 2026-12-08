const $=id=>document.getElementById(id),S={r:[],b:[]},bridge={base:['http:','https:'].includes(location.protocol)&&location.port!=='4174'?location.origin:'http://127.0.0.1:8788',online:false};const input=$('files'),drop=$('drop'),list=$('list'),count=$('count'),make=$('make'),manifest=$('manifest');
const currentKey='oiso-current-result-ids';
try{const saved=JSON.parse(localStorage.getItem(currentKey));S.currentResultIds=Array.isArray(saved)?saved:null;}catch{S.currentResultIds=[];}
function currentResultRows(){return S.currentResultIds===null?(S.records||[]):(S.records||[]).filter(r=>S.currentResultIds.includes(r.receiptId));}
function setCurrentResults(ids){localStorage.setItem(currentKey,JSON.stringify(ids));S.currentResultIds=[...ids];document.dispatchEvent(new Event('oiso-results-changed'));}
function updateNextReceiptButtons(){const disabled=!S.r.length&&!currentResultRows().length;document.querySelectorAll('[data-next-receipts]').forEach(button=>button.disabled=disabled);}
document.addEventListener('oiso-work-changed',updateNextReceiptButtons);
function invalidateCurrentWork(){setCurrentResults([]);S.b=[];$('batches').replaceChildren();$('answer').value='';document.dispatchEvent(new Event('oiso-work-changed'));}
async function receiptIdFor(file){const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()));return 'R-'+[...hash].map(n=>n.toString(16).padStart(2,'0')).join('').slice(0,32);}
const dl=(data,name,type='image/png')=>{const a=document.createElement('a');a.href=typeof data==='string'&&data.startsWith('data:')?data:URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),100)};
const load=file=>new Promise((ok,no)=>{const url=URL.createObjectURL(file),im=new Image();im.onload=()=>ok({im,url,name:file.name,file});im.onerror=()=>{URL.revokeObjectURL(url);no(Error('画像を読み込めませんでした'))};im.src=url});
async function add(files){let added=0;for(const file of [...files].filter(file=>file.type.startsWith('image/'))){try{const id=await receiptIdFor(file);if(S.r.some(r=>r.id===id))continue;const item=await load(file);item.id=id;S.r.push(item);added++;}catch{alert(`${file.name} を読み込めませんでした`)}}if(added)invalidateCurrentWork();render();return added}

function render(){count.textContent=`${S.r.length} 枚`;make.disabled=manifest.disabled=!S.r.length;updateNextReceiptButtons();$('bridge-analyze').disabled=analyzing||!bridge.online||!S.r.length;list.innerHTML='';S.r.forEach((item,index)=>{const e=document.createElement('article');e.className='tile';e.innerHTML=`<img src="${item.url}" alt="${item.id}"><div><code>${item.id}${item.relayId?' · PC保存済み':''}</code><button aria-label="削除"><i data-lucide="x"></i></button></div>`;e.querySelector('button').onclick=()=>{URL.revokeObjectURL(item.url);S.r.splice(index,1);invalidateCurrentWork();render()};list.append(e)});globalThis.lucide?.createIcons();if(typeof saveWorkspace==='function')saveWorkspace()}
function draw(ctx,im,x,y,w,h){const s=Math.min(w/im.width,h/im.height),iw=im.width*s,ih=im.height*s;ctx.drawImage(im,x+(w-iw)/2,y+(h-ih)/2,iw,ih)}
function wrapImageText(ctx,text,maxWidth){
 const lines=[];
 for(const paragraph of text.split(/\r?\n/)){
  let line='';
  const tokens=paragraph.match(/[A-Za-z0-9_-]+[、。，．！？）),.:;]*|.[、。，．！？）),.:;]*/gu)||[];
  for(const token of tokens){
   const chunks=ctx.measureText(token).width>maxWidth?[...token]:[token];
   for(const chunk of chunks){if(line&&ctx.measureText(line+chunk).width>maxWidth){lines.push(line);line=chunk;}else line+=chunk;}
  }
  lines.push(line);
 }
 return lines;
}
function batch(items,n,groupId=null){
 const c=items.length===1?1:2,r=Math.ceil(items.length/c),m=42,w=680,h=950,lineHeight=36;
 const can=document.createElement('canvas');can.width=c*w+(c+1)*m;
 const x=can.getContext('2d');x.font='24px sans-serif';
 const basePrompt=$('prompt').textContent.trim();
 const instruction=groupId?basePrompt.replace('JSON配列のみ','JSONオブジェクトのみ')+` 回答は {"groupId":"${groupId}","records":[]} の形式にし、records配列には全レシートの結果を入れてください。groupIdは変更しないでください。`:basePrompt;
 const prompt='画像上部の文章は解析の指示です。下部のレシートだけを対象にしてください。'+instruction;
 const lines=wrapImageText(x,prompt,can.width-2*m),head=112+lines.length*lineHeight;
 can.height=head+r*h+(r+1)*m;
 x.fillStyle='#f5f8fa';x.fillRect(0,0,can.width,can.height);
 x.fillStyle='#14213d';x.font='700 28px sans-serif';x.fillText('Oaiso · レシート解析のお願い',m,44);
 x.font='24px sans-serif';lines.forEach((line,i)=>x.fillText(line,m,88+i*lineHeight));
 x.strokeStyle='#c9d8e2';x.lineWidth=2;x.beginPath();x.moveTo(m,head);x.lineTo(can.width-m,head);x.stroke();
 items.forEach((v,i)=>{const px=m+(i%c)*(w+m),py=head+m+Math.floor(i/c)*(h+m);x.fillStyle='#fff';x.fillRect(px,py,w,h);x.strokeStyle='#c9d8e2';x.lineWidth=3;x.strokeRect(px,py,w,h);x.fillStyle='#1769aa';x.font='700 26px monospace';x.fillText(v.id,px+20,py+38);draw(x,v.im,px+24,py+61,w-48,h-85)});
 return{id:`batch_${String(n+1).padStart(3,'0')}`,items,url:can.toDataURL('image/png'),canvas:can,groupId};
}
async function copyBatchImage(b,button,status,openChatGPT=false){
 button.disabled=true;button.textContent='コピー中…';status.textContent='';
 try{
  if(!globalThis.isSecureContext||!navigator.clipboard?.write||!globalThis.ClipboardItem)throw Error('画像コピーに未対応です');
  const png=new Promise((resolve,reject)=>b.canvas.toBlob(blob=>blob?resolve(blob):reject(Error('画像を作成できませんでした')),'image/png'));
  // Some browsers require the clipboard request itself to run during the click.
  png.catch(()=>{});
  await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);
  if(b.groupId&&globalThis.OisoWorkflow)OisoWorkflow.copied(b.groupId).then(()=>OisoWorkflow.refresh()).catch(()=>{status.textContent='画像はコピー済みですが、作業の記録に失敗しました。PC補助アプリを確認してください。';});
  if(openChatGPT)window.open('https://chatgpt.com/','_blank','noopener');
  status.textContent='コピーしました。ChatGPTの入力欄で Ctrl＋V を1回押してください。お願い文も画像に含まれています。画面が開かない場合は、下のChatGPTリンクを使ってください。';
 }catch{
  status.textContent='画像をコピーできませんでした。「この画像を保存」で保存し、ChatGPTに添付してください。お願い文も画像に入っています。';
 }finally{button.disabled=false;button.textContent=openChatGPT?'コピーしてChatGPTを開く':'ChatGPT用にコピー';}
}
function renderBatches(){
 const out=$('batches');out.replaceChildren();
 S.b.forEach((b,i)=>{
  const e=document.createElement('article');e.className='batch';
  const preview=document.createElement('img');preview.src=b.url;preview.alt=`お願い文とレシート${b.items.length}枚をまとめた画像${i+1}`;
  const label=document.createElement('p');label.textContent=`画像${i+1}：レシート${b.items.length}枚＋お願い文`;
  const actions=document.createElement('div');actions.className='batch-actions';
  const copy=document.createElement('button');copy.type='button';copy.textContent='ChatGPT用にコピー';
  const save=document.createElement('a');save.href=b.url;save.download=b.id+'.png';save.textContent='この画像を保存';
  const status=document.createElement('p');status.className='batch-status';status.setAttribute('role','status');
  const combined=document.createElement('button');combined.type='button';combined.textContent='コピーしてChatGPTを開く';combined.onclick=()=>copyBatchImage(b,combined,status,true);
  copy.className='sub';copy.onclick=()=>copyBatchImage(b,copy,status);actions.append(combined,copy,save);e.append(preview,label,actions,status);out.append(e);
 });
}
function batches(){
 if(globalThis.OisoWorkflow&&bridge.online){OisoWorkflow.prepare().catch(e=>$('analysis-status').textContent='画像を準備できませんでした。'+e.message);return;}
 S.b=[];const n=+$('per').value;for(let i=0;i<S.r.length;i+=n)S.b.push(batch(S.r.slice(i,i+n),S.b.length));renderBatches();
}
function renderResults(rows){
 const out=$('results');out.innerHTML='';S.records=rows.map(row=>({...row}));updateNextReceiptButtons();
 S.records.forEach(v=>{const r=document.createElement('article');r.className='result';const id=document.createElement('code');id.textContent=v.receiptId||v.id||'IDなし';r.append(id);
 for(const [key,label,type] of [['vendor','店舗名','text'],['date','日付','date'],['amount','金額','number'],['category','勘定科目','text']]){const field=document.createElement('label');field.textContent=label;const input=document.createElement('input');input.type=type;input.value=v[key]??'';input.setAttribute('aria-label',label+' '+id.textContent);input.style.cssText='display:block;width:100%;min-width:0;padding:8px;border:1px solid #bcd3e0;border-radius:6px';if(type==='number')input.step='any';input.oninput=()=>{v[key]=input.value===''?null:type==='number'?Number(input.value):input.value;if(key==='category')v.taxCategory=OisoTax.categories.includes(v[key])?v[key]:'';if(key==='date')delete v.bookedDate;v.taxConfirmed=false;renderTax()};field.append(input);r.append(field)}out.append(r)});
 const button=document.createElement('button');button.textContent='確認・修正したCSVを保存';button.disabled=!S.records.length;button.onclick=()=>{const fields=['receiptId','date','vendor','amount','category','confidence'];const escape=value=>{let text=value==null?'':String(value);if(typeof value==='string'&&/^[=+@\t\r-]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'};dl('\uFEFF'+[fields.join(','),...S.records.map(row=>fields.map(key=>escape(row[key])).join(','))].join('\r\n'),'oiso2_reviewed.csv','text/csv;charset=utf-8')};out.append(button);renderTax()
}
async function bridgeRequest(path,options){const response=await fetch(`${bridge.base}${path}`,options),body=await response.json();if(!response.ok)throw Error(body.error||'Bridgeとの通信に失敗しました');return body}
function bridgeStatus(text,state=''){const status=$('bridge-status');status.textContent=text;status.className=state}
async function checkBridge(){bridgeStatus('確認中…');try{const health=await bridgeRequest('/api/health');bridge.online=true;$('bridge-actions').hidden=false;$('bridge-hint').hidden=true;$('bridge-import').disabled=false;$('bridge-session').disabled=!health.discord;bridgeStatus('PC補助機能は起動しています','ok');render()}catch{bridge.online=false;$('bridge-actions').hidden=true;$('bridge-hint').hidden=false;$('bridge-import').disabled=true;$('bridge-session').disabled=true;bridgeStatus('PC補助機能に接続できません','warn');render()}}
async function createMobileSession(){const button=$('bridge-session');button.disabled=true;button.textContent='QR作成中…';try{const session=await bridgeRequest('/api/mobile-sessions',{method:'POST'}),box=$('bridge-qr');box.hidden=false;box.innerHTML=`<img src="${session.qrDataUrl}" alt="OISO送信設定QR"><p>OISOで読み取ると、このPC専用の送信先が設定されます。<b>${new Date(session.expiresAt).toLocaleTimeString('ja-JP',{hour:'2-digit',minute:'2-digit'})}</b>まで有効です。</p>`}catch(error){alert(`QRを作成できませんでした: ${error.message}`)}finally{button.disabled=false;button.innerHTML='<i data-lucide="qr-code"></i> スマホ送信用QRを作成';globalThis.lucide?.createIcons()}}
async function importBridgeInbox(){const button=$('bridge-import');button.disabled=true;button.textContent='取り込み中…';try{const {receipts}=await bridgeRequest('/api/inbox');let added=0;for(const receipt of receipts){if(S.r.some(item=>item.relayId===receipt.id))continue;const response=await fetch(`${bridge.base}${receipt.url}`);if(!response.ok)throw Error('画像を取得できませんでした');const blob=await response.blob(),item=await load(new File([blob],receipt.fileName,{type:blob.type}));item.relayId=receipt.id;item.id=await receiptIdFor(item.file);S.r.push(item);added++}if(added)invalidateCurrentWork();render();alert(added?`${added}枚をBridge受信箱から追加しました。`:'未取り込みの画像はありません。')}catch(error){alert(`受信箱を取り込めませんでした: ${error.message}`)}finally{button.disabled=false;button.innerHTML='<i data-lucide="inbox"></i> 受信箱を取り込む';globalThis.lucide?.createIcons()}}
let analyzing=false;
async function analyzeWithBridge(){
 if(analyzing||!bridge.online||!S.r.length)return;
 const selected=[...S.r],button=$('bridge-analyze');analyzing=true;button.disabled=true;
 try{
  for(let i=0;i<selected.length;i++){
   const item=selected[i];if(item.relayId)continue;
   if(!item.file||item.file.size>20*1024*1024)throw Error(`${item.name}: 画像は20MB以内にしてください`);
   button.textContent=`PCに保存中… ${i+1}/${selected.length}`;
   const saved=await bridgeRequest('/api/inbox',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:item.file});
   item.relayId=saved.id;
  }
  button.textContent='解析中…';
  const result=await bridgeRequest('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ids:selected.map(item=>item.relayId)})});
  importLedger(result.records);
  alert(result.mode==='mock'?'動作確認用の空欄の結果を作成しました。店舗名・金額などを入力してCSVを保存できます。AIで読み取るには解析モードの設定が必要です。':(result.sentToDiscord?'解析結果を表示し、DiscordへCSVを返送しました。内容を確認・修正して保存してください。':'解析結果を表示しました。内容を確認・修正して保存してください。'+(result.deliveryError?'Discordへの返送失敗: '+result.deliveryError:'')));
 }catch(error){alert(`解析に失敗しました: ${error.message}。保存済みの画像は再実行時に再利用します。`)}
 finally{analyzing=false;button.innerHTML='<i data-lucide="bot"></i> 追加した画像を解析';render()}
}
input.onchange=e=>{add(e.target.files);e.target.value=''};['dragenter','dragover'].forEach(k=>drop.addEventListener(k,e=>{e.preventDefault();drop.classList.add('drag')}));['dragleave','drop'].forEach(k=>drop.addEventListener(k,e=>{e.preventDefault();drop.classList.remove('drag')}));drop.addEventListener('drop',e=>add(e.dataTransfer.files));make.onclick=batches;manifest.onclick=()=>dl(JSON.stringify({format:'oiso2-manifest',receipts:S.r.map(x=>({receiptId:x.id,relayId:x.relayId||null,fileName:x.name,batchId:S.b.find(b=>b.items.includes(x))?.id||null}))},null,2),'oiso2_manifest.json','application/json');$('copy').onclick=async()=>{await navigator.clipboard.writeText($('prompt').textContent);$('copy').textContent='コピーしました'};$('json').onchange=async e=>{try{const text=await e.target.files[0].text(),d=JSON.parse(text);if(d.format!=='oiso-business-expenses'&&globalThis.OisoWorkflow&&bridge.online){await OisoWorkflow.importText(text);return;}const a=Array.isArray(d)?d:d.records;if(!Array.isArray(a)||a.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw Error('レシートのJSON配列またはrecords配列が必要です');if(d.format==='oiso-business-expenses'){document.getElementById('tax-year').value=d.year;document.getElementById('tax-form').value=d.form;}importLedger(a,document.getElementById('ledger-duplicates').value==='update')}catch(err){alert(`読み込み失敗: ${err.message}`)}finally{e.target.value=''}};$('bridge-check').onclick=checkBridge;$('bridge-session').onclick=createMobileSession;$('bridge-import').onclick=importBridgeInbox;$('bridge-analyze').onclick=analyzeWithBridge;globalThis.lucide?.createIcons();

initTax();
initLedger();

initWorkspace();
