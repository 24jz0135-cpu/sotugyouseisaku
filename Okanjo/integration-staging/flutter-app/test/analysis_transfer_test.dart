import 'package:flutter_test/flutter_test.dart';
import 'package:instant_ledger/analysis_transfer.dart';

Map<String, dynamic> record(String id) => <String, dynamic>{
  'receiptId': id,
  'sourceReceiptId': 'a' * 64,
  'date': '2026-12-08',
  'vendor': '店',
  'amount': 1200,
  'category': '消耗品費',
  'confirmed': true,
};
void main() {
  test(
    'results stay pending and are acknowledged only after successful phone storage',
    () async {
      final events = <String>[], saved = <Map<String, dynamic>>[];
      final report = await receivePendingAnalysis(
        request: (method, path, body) async {
          if (method == 'GET')
            return {
              'groups': [
                {
                  'id': 'G-test',
                  'records': [record('R-1')],
                },
              ],
            };
          events.add('ack');
          expect(saved.single['confirmed'], false);
          expect(body?['receiptIds'], ['R-1']);
          return {'ok': true};
        },
        saveNew: (rows) async {
          events.add('save');
          saved.addAll(rows);
          return rows.length;
        },
      );
      expect(events, ['save', 'ack']);
      expect(report.added, 1);
      expect(report.failed, 0);
      expect(saved.single['sourceReceiptId'], 'a' * 64);
    },
  );
  test(
    'failed SQLite storage never acknowledges and a later retry can succeed',
    () async {
      var acks = 0;
      Future<dynamic> request(
        String method,
        String route,
        Map<String, dynamic>? body,
      ) async {
        if (method == 'GET')
          return {
            'groups': [
              {
                'id': 'G-test',
                'records': [record('R-1')],
              },
            ],
          };
        acks++;
        return {'ok': true};
      }

      final first = await receivePendingAnalysis(
        request: request,
        saveNew: (_) async {
          throw Exception('storage full');
        },
      );
      expect(first.failed, 1);
      expect(acks, 0);
      final next = await receivePendingAnalysis(
        request: request,
        saveNew: (_) async => 1,
      );
      expect(next.added, 1);
      expect(acks, 1);
    },
  );
  test('lost acknowledgment retries protect already saved edits', () async {
    final saved = <Map<String, dynamic>>[];
    var attempts = 0;
    Future<dynamic> request(
      String method,
      String route,
      Map<String, dynamic>? body,
    ) async {
      if (method == 'GET')
        return {
          'groups': [
            {
              'id': 'G-test',
              'records': [record('R-1')],
            },
          ],
        };
      if (++attempts == 1) throw Exception('offline');
      return {'ok': true};
    }

    Future<int> save(List<Map<String, dynamic>> rows) async {
      if (saved.isNotEmpty) return 0;
      saved.addAll(rows);
      return rows.length;
    }

    final first = await receivePendingAnalysis(request: request, saveNew: save);
    expect(first.added, 1);
    expect(first.failed, 1);
    saved.single['vendor'] = '手修正済み';
    saved.single['confirmed'] = true;
    final next = await receivePendingAnalysis(request: request, saveNew: save);
    expect(next.added, 0);
    expect(next.failed, 0);
    expect(saved.single['vendor'], '手修正済み');
    expect(saved.single['confirmed'], true);
  });
  test(
    'bad group is not saved or acknowledged while valid groups can still arrive',
    () async {
      final acknowledged = <String>[], saved = <Map<String, dynamic>>[];
      final report = await receivePendingAnalysis(
        request: (method, path, body) async {
          if (method == 'GET')
            return {
              'groups': [
                {
                  'id': 'bad',
                  'records': [record('R-1'), record('R-1')],
                },
                {
                  'id': 'good',
                  'records': [record('R-2')],
                },
              ],
            };
          acknowledged.add(body!['groupId']);
          return {'ok': true};
        },
        saveNew: (rows) async {
          saved.addAll(rows);
          return rows.length;
        },
      );
      expect(report.failed, 1);
      expect(saved.single['receiptId'], 'R-2');
      expect(acknowledged, ['good']);
    },
  );
}
