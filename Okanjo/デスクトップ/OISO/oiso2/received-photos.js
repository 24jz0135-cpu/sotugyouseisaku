(() => {
  const get=id=>document.getElementById(id);
  let loading=false,previous='';
  const selecting=new Set();
  const viewer=get('received-viewer');
  get('received-close').onclick=()=>viewer.close();
  async function refresh(){
    if(loading)return;loading=true;get('received-refresh').disabled=true;
    try{
      const result=await bridgeRequest('/api/lan/receipts');
      const photos=result.receipts.slice().sort((a,b)=>b.created.localeCompare(a.created));
      const signature=JSON.stringify(photos);
      if(signature!==previous){
        const cards=photos.map(photo=>{
          const card=document.createElement('article');card.className='tile';
          const image=document.createElement('img');image.src=bridge.base+photo.url;image.alt='届いたレシート';image.loading='lazy';
          const actions=document.createElement('div');actions.className='received-photo-actions';
          const select=document.createElement('button');select.type='button';select.className='sub';
          const existing=S.r.find(item=>item.sourceLanId===photo.id),pending=selecting.has(photo.id);select.textContent=existing?'選択済み':pending?'追加しています…':'この写真を選ぶ';select.disabled=Boolean(existing)||pending;
          select.onclick=async()=>{selecting.add(photo.id);select.disabled=true;select.textContent='追加しています…';try{const response=await fetch(bridge.base+photo.url);if(!response.ok)throw Error('写真を取得できませんでした');const blob=await response.blob();const file=new File([blob],`スマホのレシート_${photo.created.slice(0,10)}.${photo.type||'jpg'}`,{type:blob.type||`image/${photo.type||'jpeg'}`});const id=await receiptIdFor(file);let item=S.r.find(row=>row.id===id);if(!item){await add([file]);item=S.r.find(row=>row.id===id);}if(!item)throw Error('選択中の写真を確認できませんでした');item.sourceLanId=photo.id;saveWorkspace();selecting.delete(photo.id);previous='';refresh();get('received-status').textContent='写真を作業に追加しました。「写真を読み取る」へ進めます。';}catch(error){selecting.delete(photo.id);previous='';refresh();get('received-status').textContent=`写真を選べませんでした: ${error.message}`;}};
          const button=document.createElement('button');button.type='button';button.className='sub';button.textContent='写真を大きく見る';
          button.onclick=()=>{get('received-full').src=bridge.base+photo.url;viewer.showModal();};
          const date=document.createElement('p');date.textContent=new Date(photo.created).toLocaleString('ja-JP');
          actions.append(select,button);card.append(image,date,actions);return card;
        });
        get('received-photos').replaceChildren(...cards);previous=signature;
      }
      get('received-status').textContent=photos.length?`${photos.length}枚の写真が届いています。写真を大きく確認するか、作業に直接追加できます。`:'まだ写真が届いていません。スマホで写真を選び、「送信」を押してください。';
    }catch(_){get('received-status').textContent='届いた写真を確認できませんでした。PC補助アプリを開き直して、もう一度お試しください。';}
    finally{loading=false;get('received-refresh').disabled=false;}
  }
  get('received-refresh').onclick=refresh;
  document.addEventListener('oiso-work-changed',()=>{previous='';refresh();});
  refresh();setInterval(()=>{if(!document.hidden)refresh();},4000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
})();
