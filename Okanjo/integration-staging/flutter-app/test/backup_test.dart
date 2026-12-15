import 'dart:convert';
import 'dart:io';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:instant_ledger/data_store.dart';
import 'package:sqflite/sqflite.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late Directory directory;
  final store = LedgerStore.instance;
  setUpAll(() async {
    sqfliteFfiInit();
    databaseFactory = databaseFactoryFfi;
    directory = await Directory.systemTemp.createTemp('oiso-backup-test-');
    final oldDb=await openDatabase('${directory.path}/OISO/oaiso.sqlite',version:2,onCreate:(db,version)async{
      await db.execute('CREATE TABLE records(id TEXT PRIMARY KEY, occurred_at TEXT NOT NULL, transaction_type TEXT, payment_method TEXT, amount INTEGER, category TEXT, status TEXT, receipt_path TEXT, payload TEXT NOT NULL)');
      await db.execute('CREATE TABLE receipts(id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, status TEXT, added_at TEXT, linked_record_id TEXT, last_error TEXT)');
    });
    await oldDb.close();
    SharedPreferences.setMockInitialValues({'instant-ledger-reviews':jsonEncode([{'receiptId':'legacy-review','confirmed':false}])});
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('plugins.flutter.io/path_provider'),
          (_) async => directory.path,
        );
    await store.init();
    expect(store.reviews().single['receiptId'],'legacy-review');
    final migrated=await openDatabase('${directory.path}/OISO/oaiso.sqlite');
    expect(await migrated.getVersion(),3);
  });
  tearDownAll(() async {
    final db = await openDatabase('${directory.path}/OISO/oaiso.sqlite');
    await db.close();
    await directory.delete(recursive: true);
  });

  test('received reviews are pending; approval and edit update the ledger atomically',()async{
    await store.saveRecords([]);await store.saveReviews([]);
    final pending=<String,dynamic>{'receiptId':'received-1','vendor':'受信店舗','date':'2026-11-24','amount':'1200','category':'消耗品費','confirmed':false};
    await store.saveReviewWorkflow([pending]);
    expect(store.records().single['status'],'pending');expect(store.reviews().single['confirmed'],false);
    final recordId=store.records().single['id'];
    await store.saveReviewWorkflow([{...pending,'confirmed':true}]);
    expect(store.records().single['status'],'confirmed');expect(store.reviews().single['confirmed'],true);
    await store.saveReviewWorkflow([{...pending,'confirmed':true}]);expect(store.records().length,1);expect(store.records().single['id'],recordId);
    await store.saveReviewWorkflow([{...pending,'amount':'1500'}]);
    expect(store.records().single['status'],'pending');expect(store.records().single['amount'],1500);
    await expectLater(store.saveReviewWorkflow([{...pending,'receiptId':'new-2'}, {...pending,'amount':'','confirmed':true}]),throwsFormatException);
    expect(store.records().length,1);expect(store.records().single['amount'],1500);expect(store.reviews().single['confirmed'],false);
    await store.saveRecords([{...store.records().single,'status':'confirmed'}]);
    expect(store.reviews().single['confirmed'],true);
    await store.saveReviewWorkflow(store.reviews());
    expect(store.records().single['status'],'confirmed');
  });

  test('automatic results preserve edits, link original photos and serialize concurrent updates',()async{
    await store.saveRecords([]);await store.saveReviews([]);
    final source=File('${directory.path}/auto-receipt.png');await source.writeAsBytes([9,8,7,6]);
    final photo=await store.savePhoto(source);final image=(await store.receipts()).singleWhere((r)=>r['path']==photo);
    final row=<String,dynamic>{'receiptId':'R-auto','sourceReceiptId':image['id'],'vendor':'受信した店','date':'2026-12-08','amount':'1200','category':'消耗品費','confirmed':true};
    expect(await store.addReviewResults([row]),1);expect(store.reviews().single['confirmed'],false);expect(store.records().single['image_path'],photo);
    expect((await store.receipts()).singleWhere((r)=>r['path']==photo)['status'],'needs_review');
    await store.saveReviewWorkflow([{...store.reviews().single,'vendor':'手修正した店','confirmed':true}]);
    expect(await store.addReviewResults([row]),0);expect(store.reviews().single['vendor'],'手修正した店');expect(store.reviews().single['confirmed'],true);
    final before=store.reviews();
    await Future.wait([store.addReviewResults([{...row,'receiptId':'R-next','sourceReceiptId':null}]),store.saveReviewWorkflow(before,preserveMissing:true)]);
    expect(store.reviews().length,2);expect(store.records().length,2);
    await expectLater(store.addReviewResults([{...row,'receiptId':''}]),throwsFormatException);
    expect(store.reviews().length,2);
    expect(await store.addReviewResults([{...row,'receiptId':'R-last','sourceReceiptId':null}]),1);
  });

  test('history changes retain a receipt arriving during the same save', () async {
    await store.saveRecords([
      {'id': 'edit', 'vendor_name': '古い店名', 'amount': 900},
      {'id': 'remove', 'vendor_name': '削除予定', 'amount': 400},
    ]);
    await store.saveReviews([]);
    final edit = store.records().first;
    const incoming = {
      'receiptId': 'R-concurrent',
      'date': '2026-12-15',
      'vendor': 'PCから受信',
      'amount': '1200',
      'category': '消耗品費',
    };
    await Future.wait([
      store.addReviewResults([incoming]),
      store.updateRecords(
        updated: [{...edit, 'vendor_name': '修正した店名', 'amount': 950}],
        removed: ['remove'],
      ),
    ]);
    final records = {for (final row in store.records()) row['id']: row};
    expect(records['edit']?['vendor_name'], '修正した店名');
    expect(records['edit']?['amount'], 950);
    expect(records.containsKey('remove'), isFalse);
    expect(records['review:R-concurrent']?['status'], 'pending');
    final db = await openDatabase('${directory.path}/OISO/oaiso.sqlite');
    expect(
      (await db.query('records')).map((row) => row['id']),
      unorderedEquals(['edit', 'review:R-concurrent']),
    );
    await store.updateRecords(removed: ['review:R-concurrent']);
    await store.addReviewResults([{...incoming, 'receiptId': 'R-later'}]);
    expect(store.records().map((row) => row['id']),
      unorderedEquals(['edit', 'review:R-later']));
  });

  test(
    'backup restores photos, records, reviews and theme presets on another device',
    () async {
      final source = File('${directory.path}/sample.png');
      await source.writeAsBytes([1, 2, 3]);
      final photo = await store.savePhoto(source);
      final themePhoto = await store.saveThemePhoto(
        Uint8List.fromList([4, 5, 6]),
      );
      await store.saveRecords([
        {'id': 'r1', 'image_path': photo, 'amount': 1250},
      ]);
      await store.saveReviews([
        {'receiptId': 'r1', 'confirmed': true},
      ]);
      await store.saveSettings({'backgroundPhoto': themePhoto});
      await store.savePresets([
        {
          'name': '保存済み',
          'settings': {'backgroundPhoto': themePhoto},
        },
      ]);
      final backup = await store.exportBackup();
      // Simulate paths saved on a different device, then restore missing files.
      final foreign = backup.replaceAll(
        jsonEncode(
          directory.path,
        ).substring(1, jsonEncode(directory.path).length - 1),
        '/old-device',
      );
      await File(photo).delete();
      await File(themePhoto).delete();
      await store.saveRecords([]);
      await store.savePresets([]);
      await store.importBackup(foreign);
      expect(store.records().single['image_path'], photo);
      expect(store.records().single['amount'], 1250);
      expect(await File(photo).readAsBytes(), [1, 2, 3]);
      expect(store.reviews().single['confirmed'], true);
      expect(store.settings()['backgroundPhoto'], themePhoto);
      expect(store.presets().single['settings']['backgroundPhoto'], themePhoto);
    },
  );

  test(
    'malformed image or review leaves saved records and settings intact',
    () async {
      await store.saveRecords([
        {'id': 'keep', 'amount': 900},
      ]);
      await store.saveSettings({'backgroundPhoto': 'keep'});
      for (final extra in [
        {
          'receiptImages': [
            {'name': 'bad.png', 'bytes': '%%%'},
          ],
        },
        {
          'reviews': [42],
        },
      ]) {
        await expectLater(
          store.importBackup(
            jsonEncode({
              'format': 'oaiso',
              'records': [
                {'id': 'replacement'},
              ],
              ...extra,
            }),
          ),
          throwsA(anything),
        );
        expect(store.records().single['id'], 'keep');
        expect(store.settings()['backgroundPhoto'], 'keep');
      }
    },
  );
}
