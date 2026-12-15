# OISO Flutter アプリ

このディレクトリはスマートフォン向けFlutterアプリです。既存のHTML版はそのまま残し、Flutter版はAndroidとiPhone向けのプロジェクトです。

## 起動

このプロジェクトは日本語を含むWindowsパスにあります。Android実機の起動では一部Androidツールがそのパスを扱えないため、英数字のショートカットを用意しています。

```powershell
Set-Location C:\tmp\OISOFlutter
flutter devices
flutter run -d <端末ID>
```

ショートカットがない場合は、PowerShellで次のように作成します。

```powershell
# このREADMEがあるflutter-appフォルダーで実行します。
New-Item -ItemType Junction -Path C:\tmp\OISOFlutter -Target (Get-Location).Path
```

## 保存先

アプリの記録・テーマ・解析結果は端末内のアプリ設定領域に保存します。写真はアプリ専用領域の `OISO/receipts` と `OISO/theme-photos` に保存され、他のファイルと混在しません。端末バックアップは `.oaiso` ファイルとして共有・復元できます。

## 主な画面

- ログイン：メールアドレス・パスワード入力、入力チェック、パスワード表示切替。アカウント認証は未接続で、入力したパスワードは保存・送信しません。「ログインせずに使う」で保存済みの記録を利用できます。履歴一覧からログイン画面に戻れます。
- 経費帳：月の集計、未確定・確定済み件数、記録追加、バックアップ
- レシート保管：カメラ撮影、端末写真の選択、写真の閲覧と削除
- 履歴一覧：記録の編集・確定、PCへ送信（Relay）
- 詳細設定：5色テーマ、画面・ウィジェット別の写真、写真の範囲選択、薄く表示する設定、テーマ設定の保存
- 解析結果の確認：PC側で作成したCSVの読み込み、編集、確定、共有

音声メモの録音画面は含めていません。

## テストと実機確認用APK

Flutter SDKのbinをPATHに追加した環境で、このフォルダーから実行します。
Android SDKが自動検出されない場合は、`$env:ANDROID_HOME` にSDKのフォルダーを指定してください。

```powershell
flutter test
flutter analyze
flutter build apk --release
```

APKは `build/app/outputs/flutter-apk/app-release.apk` です。
現在のreleaseビルドは開発用キーで署名しています。ストア配布用の署名設定は別途必要です。
USBデバッグを許可した端末を接続し、`adb devices` で `device` と表示されたら
`adb install -r build/app/outputs/flutter-apk/app-release.apk` で更新できます。
既存データを守るため、更新前に端末バックアップを保存してください。

検証結果とデモ手順は `../../VERIFICATION.md` を参照してください。

## iPhone実機で確認する

iPhone向けのビルドにはmacOS、Xcode、Flutterが必要です。対象はiOS 15以降です。手元のiPhoneで試すだけなら、XcodeのPersonal Teamで署名できます。

1. Macでこのフォルダーを開き、`flutter pub get` を実行します。
2. Xcodeで `ios/Runner.xcworkspace` を開き、Runnerの「Signing & Capabilities」で自分の開発チームを選びます。
3. iPhoneをMacにつなぎ、`flutter devices` で表示されたIDを指定して `flutter run -d <端末ID>` を実行します。
4. iPhoneでOISOを開き、カメラとローカルネットワークの利用を許可します。PCと同じWi-Fiに接続し、「レシート保管」→「PC接続・送受信」からPCの接続コードを読み取ります。
5. 写真の撮影と写真ライブラリからの追加、PCへの送信、解析結果の受信、スマホでの修正と確定、アプリ再起動後の再接続を順に確認します。

iPhoneはPCの保存済みアドレスへ接続します。PCのアドレスが変わった場合は、PCでコードを出し直し、iPhoneの「PCの接続QRを読む」で読み取ります。
