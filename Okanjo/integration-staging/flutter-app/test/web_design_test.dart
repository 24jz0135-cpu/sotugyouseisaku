import 'dart:io';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:instant_ledger/main.dart';
import 'package:instant_ledger/data_store.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory directory;
  setUpAll(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    directory = await Directory.systemTemp.createTemp('oaiso-design-test-');
    SharedPreferences.setMockInitialValues({});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.flutter.io/path_provider'),
          (_) async => directory.path,
        );
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.it_nomads.com/flutter_secure_storage'),
          (_) async => null,
        );
    await LedgerStore.instance.init();
    await LedgerStore.instance.saveRecords([
      {
        'id': 'design-1',
        'timestamp': DateTime.now().toIso8601String(),
        'vendor_name': 'テスト店舗',
        'amount': 1250,
        'category': '消耗品費',
        'status': 'pending',
      },
      {
        'id': 'design-2',
        'timestamp': DateTime.now().toIso8601String(),
        'vendor_name': '確定済み店舗',
        'amount': 750,
        'category': '交通費',
        'status': 'confirmed',
      },
    ]);
  });
  tearDownAll(() async {
    final db = await openDatabase('${directory.path}/OISO/oaiso.sqlite');
    await db.close();
    await directory.delete(recursive: true);
  });

  for (final width in [320.0, 390.0]) {
    for (final theme in ['light', 'dark', 'brown', 'ocean', 'forest']) {
      testWidgets(
        '$theme at $width: dashboard, capture, history and settings fit',
        (tester) async {
          tester.view.physicalSize = Size(width, 844);
          tester.view.devicePixelRatio = 1;
          addTearDown(tester.view.resetPhysicalSize);
          addTearDown(tester.view.resetDevicePixelRatio);
          await LedgerStore.instance.saveTheme(theme);
          await tester.pumpWidget(const OisoApp());
          await tester.ensureVisible(find.byKey(const Key('login-local')));
          await tester.tap(find.byKey(const Key('login-local')));
          await tester.pump();
          await tester.runAsync(() async {
            await Future<void>.delayed(const Duration(milliseconds: 100));
          });
          await tester.pumpAndSettle();
          expect(find.text('ダッシュボード'), findsOneWidget);
          // Only confirmed expenses contribute to the current ledger total.
          expect(find.text('¥750'), findsWidgets);
          expect(find.text('¥1,250'), findsWidgets);
          expect(find.text('¥750'), findsWidgets);
          expect(tester.takeException(), isNull);
          await tester.tap(find.text('レシート保管'));
          await tester.pumpAndSettle();
          expect(find.text('写真を追加する'), findsOneWidget);
          if (theme == 'light' && width == 390) {
            final connect = find.text('PC接続・送受信');
            await tester.ensureVisible(connect);
            await tester.tap(connect);
            await tester.pumpAndSettle();
            expect(find.text('PCとLAN接続'), findsOneWidget);
            await tester.pageBack();
            await tester.pumpAndSettle();
          }
          expect(tester.takeException(), isNull);
          await tester.tap(find.text('履歴一覧'));
          await tester.pumpAndSettle();
          expect(find.text('端末バックアップ'), findsOneWidget);
          expect(tester.takeException(), isNull);
          // Reopen the app to verify the stored ledger survives a fresh session.
          await tester.pumpWidget(OisoApp(key:UniqueKey()));
          await tester.pumpAndSettle();
          expect(find.byKey(const Key('login-email')), findsOneWidget);
          await tester.ensureVisible(find.byKey(const Key('login-local')));
          await tester.tap(find.byKey(const Key('login-local')));
          await tester.pump();
          await tester.runAsync(() async {
            await Future<void>.delayed(const Duration(milliseconds: 100));
          });
          await tester.pumpAndSettle();
          // Only confirmed expenses contribute to the current ledger total.
          expect(find.text('¥750'), findsWidgets);
          await tester.tap(find.byTooltip('テーマを選択'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('詳細設定'));
          await tester.pumpAndSettle();
          expect(find.text('THEME CUSTOMIZATION'), findsOneWidget);
          expect(find.text('見た目を保存'), findsOneWidget);
          expect(tester.takeException(), isNull);
        },
      );
    }
  }
  testWidgets('dashboard moves earlier-year receipts from pending to confirmed without changing monthly totals', (tester) async {
    final store=LedgerStore.instance;
    final now=DateTime.now();
    final date='${now.year-1}-01-02';
    final reviews=[
      <String,dynamic>{'receiptId':'old-pending','vendor':'前年の未確定','date':date,'amount':'2000','category':'消耗品費','confirmed':false},
      <String,dynamic>{'receiptId':'current-approved','vendor':'今月の確定','date':now.toIso8601String().substring(0,10),'amount':'750','category':'消耗品費','confirmed':true},
    ];
    await tester.runAsync(() async {
      await store.saveRecords([]);await store.saveReviews([]);
      await store.saveReviewWorkflow(reviews);
      await store.saveRecords([...store.records(),<String,dynamic>{'id':'no-date','timestamp':'','vendor_name':'日付未確認','amount':300,'status':'pending'}]);
    });
    Future<void> openDashboard() async {
      await tester.pumpWidget(OisoApp(key:UniqueKey()));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.byKey(const Key('login-local')));
      await tester.tap(find.byKey(const Key('login-local')));
      await tester.pump();
      await tester.runAsync(() async {await Future<void>.delayed(const Duration(milliseconds:100));});
      await tester.pumpAndSettle();
    }
    await openDashboard();
    expect(find.text('全期間'),findsNWidgets(2));
    expect(find.text('2 件'),findsOneWidget);
    expect(find.text('¥2,300'),findsOneWidget);
    expect(find.text('¥750'),findsWidgets);
    await tester.runAsync(() async {await store.saveReviewWorkflow(store.reviews().map((r)=>r['receiptId']=='old-pending'?{...r,'confirmed':true}:r).toList());});
    await openDashboard();
    expect(find.text('¥2,300'),findsNothing);
    expect(find.text('¥300'),findsWidgets);
    expect(find.text('¥750'),findsWidgets);
    expect(find.text('1 件'),findsOneWidget);
    expect(find.text('2 件'),findsOneWidget);
    expect(find.text('¥2,750'),findsOneWidget);
    final monthlyCard=find.ancestor(of:find.text('今月の経費合計'),matching:find.byType(Column)).first;
    expect(find.descendant(of:monthlyCard,matching:find.text('¥750')),findsOneWidget);
    expect(tester.takeException(),isNull);
  });

  testWidgets('confirming a current-month expense immediately updates the home monthly total', (tester) async {
    final store=LedgerStore.instance;
    final date=DateTime.now().toIso8601String().substring(0,10);
    await tester.runAsync(() async {
      await store.saveRecords([]);await store.saveReviews([]);
      await store.saveReviewWorkflow([
        <String,dynamic>{'receiptId':'monthly-confirmed','vendor':'確定済み店舗','date':date,'amount':'750','category':'消耗品費','confirmed':true},
        <String,dynamic>{'receiptId':'monthly-new','vendor':'今月追加店舗','date':date,'amount':'1200','category':'消耗品費','confirmed':false},
      ]);
    });
    await tester.pumpWidget(OisoApp(key:UniqueKey()));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('login-local')));
    await tester.tap(find.byKey(const Key('login-local')));await tester.pump();
    await tester.runAsync(() async {await Future<void>.delayed(const Duration(milliseconds:100));});
    await tester.pumpAndSettle();
    Finder monthlyCard()=>find.ancestor(of:find.text('今月の経費合計'),matching:find.byType(Column)).first;
    expect(find.descendant(of:monthlyCard(),matching:find.text('¥750')),findsOneWidget);
    await tester.tap(find.text('履歴一覧'));await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.text('解析結果を確認'),300,scrollable:find.byType(Scrollable).first);
    await tester.tap(find.text('解析結果を確認'));await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.byIcon(Icons.check_circle_outline),200,scrollable:find.byType(Scrollable).first);
    await tester.runAsync(() async {await tester.tap(find.byIcon(Icons.check_circle_outline));await Future<void>.delayed(const Duration(milliseconds:200));});
    await tester.pumpAndSettle();
    expect(store.records().every((r)=>r['status']=='confirmed'),true);
    await tester.pageBack();await tester.pumpAndSettle();
    await tester.tap(find.text('ホーム'));await tester.pumpAndSettle();
    expect(find.descendant(of:monthlyCard(),matching:find.text('¥1,950')),findsOneWidget);
    expect(tester.takeException(),isNull);
  });

}
