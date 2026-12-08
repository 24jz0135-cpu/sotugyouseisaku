(() => {
  const get = id => document.getElementById(id);
  const selecting = new Set();
  const viewer = get('received-viewer');
  let loading = false;
  let previous = '';
  get('received-close').onclick = () => viewer.close();

  const selected = id => S.r.some(item => item.sourceLanId === id);

  async function addPhoto(photo) {
    if (selected(photo.id) || selecting.has(photo.id)) return false;
    selecting.add(photo.id);
    try {
      const response = await fetch(bridge.base + photo.url);
      if (!response.ok) throw Error('写真を取得できませんでした');
      const blob = await response.blob();
      const name = 'スマホのレシート_' + photo.created.slice(0, 10) + '.' + (photo.type || 'jpg');
      const file = new File([blob], name, {type: blob.type});
      const id = await receiptIdFor(file);
      const existing = S.r.find(item => item.id === id && !item.sourceLanId);
      if (existing) {
        existing.sourceLanId = photo.id;
      } else {
        const item = await load(file);
        S.r.push({...item, id, sourceLanId: photo.id});
      }
      return true;
    } finally {
      selecting.delete(photo.id);
    }
  }

  function photoCard(photo) {
    const card = document.createElement('article');
    card.className = 'tile';
    const image = document.createElement('img');
    image.src = bridge.base + photo.url;
    image.alt = '届いたレシート';
    image.loading = 'lazy';
    const actions = document.createElement('div');
    actions.className = 'received-photo-actions';
    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'sub';
    select.disabled = selected(photo.id) || selecting.has(photo.id);
    select.textContent = selected(photo.id) ? '選択済み' : 'この写真を選ぶ';
    select.onclick = async () => {
      select.disabled = true;
      select.textContent = '追加しています…';
      try {
        if (await addPhoto(photo)) {
          render();
          if (bridge.online && globalThis.OisoWorkflow) await OisoWorkflow.prepare();
        }
        await refresh();
      } catch (error) {
        get('received-status').textContent = '写真を準備できませんでした。' + error.message;
      } finally {
        select.disabled = selected(photo.id);
        select.textContent = selected(photo.id) ? '選択済み' : 'この写真を選ぶ';
      }
    };
    const view = document.createElement('button');
    view.type = 'button';
    view.className = 'sub';
    view.textContent = '写真を大きく見る';
    view.onclick = () => {
      get('received-full').src = bridge.base + photo.url;
      viewer.showModal();
    };
    const date = document.createElement('p');
    date.textContent = new Date(photo.created).toLocaleString('ja-JP');
    actions.append(select, view);
    card.append(image, date, actions);
    return card;
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    get('received-refresh').disabled = true;
    try {
      const result = await bridgeRequest('/api/lan/receipts');
      const photos = result.receipts.slice().sort((a, b) => b.created.localeCompare(a.created));
      if (workspaceReady && bridge.online && globalThis.OisoWorkflow) {
        await OisoWorkflow.refresh();
        let added = false;
        for (const photo of photos.slice().reverse()) {
          if (OisoWorkflow.assigned(photo.id)) continue;
          if (await addPhoto(photo)) added = true;
        }
        if (added) render();
        if (added || (!S.b.length && S.r.some(item => item.sourceLanId))) {
          await OisoWorkflow.prepare();
        }
      }
      const signature = JSON.stringify(photos.map(photo => [photo.id, selected(photo.id)]));
      if (signature !== previous) {
        get('received-photos').replaceChildren(...photos.map(photoCard));
        previous = signature;
      }
      get('received-status').textContent = photos.length
        ? photos.length + '枚の写真をPCに保存済みです。新しく届いた写真は自動で解析の準備をします。'
        : 'まだ写真が届いていません。スマホで写真を選び、「送信」を押してください。';
    } catch (_) {
      get('received-status').textContent = '届いた写真を確認できませんでした。PC補助アプリを開き直して、もう一度お試しください。';
    } finally {
      loading = false;
      get('received-refresh').disabled = false;
    }
  }

  get('received-refresh').onclick = refresh;
  document.addEventListener('oiso-work-changed', refresh);
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
