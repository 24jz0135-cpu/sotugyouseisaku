# OISO2 Bridge（利用者PCで実行）

Discordを受信箱として使い、添付されたレシート画像をこのPCへ保存します。Botトークン・画像・CSVは開発者のサーバーへ送信しません。

## 通常のLAN利用（Discord設定不要）

`OISO2を起動.cmd` から開きます。スマホの写真を受信すると解析用画像を自動準備し、ChatGPTの回答を貼り付けると取り込みます。ChatGPTへの送信と回答のコピーは利用者が行います。APIキー・Bot・クラウドは不要です。

解析グループ、写真ID、結果、スマホの保存確認は `bridge-data/lan/analysis-groups.json` に保存します。スマホは認証済みHTTPSの `/analysis-results` で自分の結果だけを受信し、SQLite保存後に `/analysis-ack` で受取確認します。未回収結果はPC再起動後も保持します。PC内の写真を手動選択した作業は端末との紐づけがないため、従来の結果QRを利用します。

以下は以前の任意Discord連携の設定です。通常の操作には必要ありません。

## 以前のDiscord連携の初回設定

1. Discord Developer Portalで**自分用**のBotを作成し、専用の非公開チャンネルへ追加します。
2. Botにそのチャンネルの「メッセージを見る」「メッセージを送信」「添付ファイルを送信」権限を与えます。
3. `.env.example` をコピーして `.env` を作り、`DISCORD_BOT_TOKEN` と `DISCORD_CHANNEL_ID` を設定します。`.env` はGit管理外です。トークンをOISO本体やGitへ書かないでください。
4. このフォルダで `npm install`、続けて `npm start` を実行します。
5. OISO2を `http://127.0.0.1:4174/` で開き、「Bridgeの受信箱を取り込む」を押します。

## スマホから送る

Discord接続済みのOISO2で「スマホ送信用QRを作成」を押し、OISOの履歴画面にある「PCへ送信（Relay）」から読み取ります。QRは送信専用の一時Webhook URLで、10分後にPC Bridgeが削除します。BotトークンはQRにもスマホにも渡りません。

## 解析モード

- `ANALYZER_MODE=mock` はCSVまでの配送・編集を検証する安全な初期設定です。
- `ANALYZER_MODE=codex` は、このPCでサインイン済みの `codex` を起動します。画像を添付し、`schema.json` に沿うJSONを作らせます。利用者自身のCodex/ChatGPT利用枠を使います。

`AUTO_ANALYZE=true` にすると、Discordから受信した画像をFIFOキューへ追加し、完了時にCSVを同じDiscordチャンネルへ返します。受け付けるのは画像だけで、Discordの自由文をCodexやシェルへ渡すことはありません。まずは `false` のまま受信・手動解析を確認してから有効にしてください。

Bridgeは `127.0.0.1` だけで待ち受けます。外部ネットワークへ受信箱を公開しません。
