# OKANJO 開発プロジェクト

このプロジェクトは、スマートフォン向けInstant Ledger、PC向けOISO2、両者をつなぐOISO2 Bridgeで構成します。

機能一覧は [FEATURES.md](FEATURES.md)、PCで解析した結果をスマホへ返す手順は [PHONE-RESULTS.md](PHONE-RESULTS.md)、過去の検証記録は [VERIFICATION.md](VERIFICATION.md) を参照してください。

## デスクトップ
- `デスクトップ\OISO\oiso2`: レシートの一括取り込み、分析用画像・manifest作成、AI解析結果の取り込み、およびBridge受信箱からの取り込み。
- `デスクトップ\OISO\oiso2\bridge`: 利用者PCで動かすDiscord連携Bridge。初回設定と起動手順は同フォルダーの `README.md` を参照してください。

## スマートフォン
- `スマートフォン\OISO\instant-ledger\frontend-app`: Instant LedgerのWebフロントエンド。テーマ写真・範囲選択・プリセット機能、使い方ガイド、保存済みレシートをBridgeへ送るRelayを統合しています。
- Flutterアプリは `integration-staging\flutter-app` です。このフォルダーをAndroid StudioまたはVS Codeで開いて実行します。Android実機で起動する手順は同フォルダーのREADMEを参照してください。

## 共通
- `共通\OISO\instant-ledger\backend-wokers`: API、アップロード、検証、集計などのバックエンド。
- `共通\OISO\instant-ledger\database-d1`: D1データベースのマイグレーションとテストデータ。

Bridgeの`.env`と`bridge-data`はPC内に保管し、ルートの`.gitignore`で除外しています。必要なnpm依存関係はBridgeフォルダーで `npm install` して準備してください。

## 整理済みバックアップ
- 以前の統合スナップショットと統合前の差し戻し用ファイルは `archive` に保管しています。GitHubには含めない保管用データです。

