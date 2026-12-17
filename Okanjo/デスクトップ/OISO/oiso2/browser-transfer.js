(() => {
  const get = id => document.getElementById(id);
  const create = get('browser-transfer-create');
  const stop = get('browser-transfer-stop');
  const status = get('browser-transfer-status');
  const box = get('browser-transfer-qr');
  const cacheKey = 'oiso-browser-transfer';
  let session;
  try { session = JSON.parse(sessionStorage.getItem(cacheKey)); } catch {}
  const request = (path, body) => bridgeRequest('/api/browser-transfer' + path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Oiso-Lan': '1'},
    body: JSON.stringify(body),
  });
  function show() {
    box.replaceChildren();
    stop.hidden = !session;
    if (!session || session.expiresAt <= Date.now()) {
      status.textContent = session ? '接続の有効期限が切れました。QRを作り直してください。' : '';
      return;
    }
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Safari接続に使うPCのアドレス');
    for (const link of session.links) select.add(new Option(link.address, link.address));
    const img = document.createElement('img');
    img.alt = 'iPhoneの標準カメラで読むSafari接続QR';
    img.width = 300;
    const link = document.createElement('a');
    link.textContent = 'Safari用の接続リンク';
    link.rel = 'noreferrer';
    select.onchange = () => {
      const current = session.links[select.selectedIndex];
      img.src = current.qrDataUrl;
      link.href = current.url;
    };
    const settings = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'つながらないときは接続先を変更';
    settings.append(summary, select, link);
    box.append(img, settings);
    select.onchange();
    status.textContent = 'iPhoneの標準カメラで読み、Safariで開いてください。有効期限は ' +
      new Date(session.expiresAt).toLocaleString('ja-JP') + ' です。';
    create.textContent = 'Safari用のQRを再表示';
  }

  create.onclick = async () => {
    create.disabled = true;
    try {
      if (!session || session.expiresAt <= Date.now()) {
        session = await request('', {});
        try { sessionStorage.setItem(cacheKey, JSON.stringify(session)); } catch {}
      }
      show();
    } catch (error) {
      status.textContent = 'QRを作れませんでした。' + error.message;
    } finally {
      create.disabled = false;
    }
  };
  stop.onclick = async () => {
    stop.disabled = true;
    create.disabled = true;
    try {
      await request('/revoke', {id: session.id});
      session = null;
      try { sessionStorage.removeItem(cacheKey); } catch {}
      show();
      create.textContent = 'Safari用のQRを表示';
      status.textContent = 'Safariとの接続を終了しました。';
    } catch (error) {
      status.textContent = '接続を終了できませんでした。' + error.message;
    } finally {
      stop.disabled = false;
      create.disabled = false;
    }
  };
  if (session) show();
})();
