document.addEventListener('DOMContentLoaded', () => {
  const get = id => document.getElementById(id);
  const send = get('send-photos');
  const clear = get('clear-photos');
  const refresh = get('receive-results');
  const uploadStatus = get('upload-status');
  const receiveStatus = get('receive-status');
  const connectionStatus = get('connection-status');
  const maxImageBytes = 20 * 1024 * 1024;
  let selection = [];
  let sending = false;
  let checking = false;
  let expired = false;

  function renderSelection() {
    get('photo-selection').textContent = selection.length ? selection.length + '枚を選びました。' : '写真を選んでください。';
    send.disabled = sending || expired || !selection.length;
    clear.disabled = sending || !selection.length;
  }

  async function request(route, {body, type, timeout = 15000} = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(route, {
        signal: controller.signal,
        cache: 'no-store',
        ...(body === undefined ? {} : {
          method: 'POST',
          headers: {'Content-Type': type, 'X-Oiso-Browser': '1'},
          body,
        }),
      });
      const value = await response.json();
      if (response.status === 404) {
        expired = true;
        renderSelection();
      }
      if (!response.ok) throw Error(value.error || 'PCが操作を受け付けませんでした');
      return value;
    } finally {
      clearTimeout(timer);
    }
  }

  async function photoBytes(file) {
    if (file.size && file.size <= maxImageBytes && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(Error('この形式は読み取れません。写真ライブラリから選び直すか、JPEGで送ってください'));
        image.src = url;
      });
      const scale = Math.min(1, 3500 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('写真をJPEGに変換できませんでした')), 'image/jpeg', 0.92);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  for (const input of [get('photos'), get('capture')]) {
    input.onchange = () => {
      const files = Array.from(input.files);
      input.value = '';
      if (sending) return;
      if (selection.length + files.length > 20) {
        uploadStatus.textContent = '一度に送る写真は20枚までです。';
        return;
      }
      selection.push(...files);
      uploadStatus.textContent = '';
      renderSelection();
    };
  }
  clear.onclick = () => {
    selection = [];
    renderSelection();
  };

  get('photo-form').onsubmit = async event => {
    event.preventDefault();
    if (sending || expired || !selection.length) return;
    sending = true;
    renderSelection();
    let sent = 0;
    let duplicate = 0;
    try {
      while (selection.length) {
        uploadStatus.textContent = '送信中… 残り' + selection.length + '枚';
        const photo = await photoBytes(selection[0]);
        const result = await request('upload', {body: photo, type: 'application/octet-stream', timeout: 60000});
        if (result.added) sent++;
        else duplicate++;
        selection.shift();
      }
      uploadStatus.textContent = sent + '枚をPCに送りました。' + (duplicate ? duplicate + '枚は送信済みです。' : '') + ' PCのOISOで読み取りを進めてください。';
    } catch (error) {
      uploadStatus.textContent = sent + '枚を保存済みです。残りを送れませんでした。' + error.message;
    } finally {
      sending = false;
      renderSelection();
      checkResults();
    }
  };

  async function checkResults(manual = false) {
    if (checking || expired || (!manual && document.hidden)) return;
    checking = true;
    refresh.disabled = true;
    try {
      const data = await request('data');
      connectionStatus.textContent = 'PCに接続中。送信済み ' + data.received + '枚。';
      if (!data.groups.length) {
        if (manual) receiveStatus.textContent = '新しい結果はまだありません。PCで回答を取り込んでください。';
        return;
      }
      const focused = document.activeElement;
      if (focused?.matches('input') && get('review-list').contains(focused)) return;
      let added = 0;
      for (const group of data.groups) {
        const imported = globalThis.importOisoReviewRows(group.records);
        added += imported.added;
        await request('ack', {
          type: 'application/json',
          body: JSON.stringify({groupId: group.id, receiptIds: group.records.map(row => row.receiptId)}),
        });
      }
      receiveStatus.textContent = added ? added + '件を受信しました。下で内容を確認できます。' : 'PCへの受取確認が済みました。保存済みの明細は下に残っています。';
    } catch (error) {
      connectionStatus.textContent = expired ? error.message : 'PCとの通信を完了できませんでした。同じWi-FiとPCの起動を確認してください。';
      if (manual || !expired) receiveStatus.textContent = error.message;
    } finally {
      checking = false;
      refresh.disabled = expired;
    }
  }

  refresh.onclick = () => checkResults(true);
  document.addEventListener('visibilitychange', () => checkResults());
  setInterval(() => checkResults(), 5000);
  renderSelection();
  checkResults();
});
