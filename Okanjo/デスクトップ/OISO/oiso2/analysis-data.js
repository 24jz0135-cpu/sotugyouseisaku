globalThis.OisoAnalysisData=(()=>{
 function documents(text){
  if(typeof text!=='string'||text.length>2*1024*1024)throw Error('回答は2MB以内にしてください');
  const fenced=[...text.matchAll(/```(?:json)?[ \t]*\r?\n?([\s\S]*?)```/gi)];
  if(fenced.length)return fenced.map(m=>JSON.parse(m[1].trim()));
  const values=[];let start=-1,depth=0,quoted=false,escaped=false;
  for(let i=0;i<text.length;i++){
   const c=text[i];
   if(start<0){if(/\s/.test(c))continue;if(c!=='{'&&c!=='[')throw Error('JSONの回答全体を貼り付けてください');start=i;}
   if(quoted){if(escaped)escaped=false;else if(c==='\\')escaped=true;else if(c==='"')quoted=false;continue;}
   if(c==='"')quoted=true;else if(c==='{'||c==='[')depth++;else if(c==='}'||c===']'){if(--depth===0){values.push(JSON.parse(text.slice(start,i+1)));start=-1;}}
  }
  if(start>=0||!values.length)throw Error('回答が途中です。JSONの回答全体を貼り付けてください');
  return values;
 }
 function parse(text){
  const blocks=[];let count=0;
  function add(value){
   if(Array.isArray(value)&&value.length&&value.every(v=>v&&typeof v==='object'&&!Array.isArray(v)&&(Array.isArray(v.records)||Array.isArray(v.receipts)))){value.forEach(add);return;}
   const rows=Array.isArray(value)?value:value?.records??value?.receipts;
   if(!Array.isArray(rows)||!rows.length)throw Error('読み取り結果が含まれていません');
   const records=OisoLedger.normalize(rows);count+=records.length;if(count>5000)throw Error('一度に取り込める結果は5000件までです');
   const groupId=Array.isArray(value)?null:value.groupId??null;
   if(groupId!==null&&(typeof groupId!=='string'||!groupId||groupId.length>100))throw Error('解析グループの番号が不正です');
   blocks.push({groupId,records});
  }
  try{documents(text).forEach(add);}catch(e){throw Error(e instanceof SyntaxError?'JSONを読み取れません。回答全体を貼り付けてください':e.message);}
  return blocks;
 }
 return {parse};
})();
