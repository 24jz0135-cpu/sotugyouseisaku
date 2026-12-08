typedef AnalysisRequest =
    Future<dynamic> Function(
      String method,
      String route,
      Map<String, dynamic>? body,
    );

class AnalysisReceiveReport {
  int added = 0;
  int failed = 0;
}

Future<AnalysisReceiveReport> receivePendingAnalysis({
  required AnalysisRequest request,
  required Future<int> Function(List<Map<String, dynamic>>) saveNew,
}) async {
  final response = await request('GET', '/analysis-results', null);
  if (response is! Map ||
      response['groups'] is! List ||
      (response['groups'] as List).length > 5000)
    throw const FormatException('PCの結果一覧の形式が不正です');
  final report = AnalysisReceiveReport();
  var count = 0;
  for (final raw in response['groups']) {
    try {
      if (raw is! Map || raw['id'] is! String || raw['records'] is! List)
        throw const FormatException('PCの解析グループが不正です');
      final ids = <String>{}, rows = <Map<String, dynamic>>[];
      for (final value in raw['records']) {
        if (++count > 5000) throw const FormatException('受信件数が多すぎます');
        if (value is! Map ||
            value['receiptId'] is! String ||
            (value['receiptId'] as String).isEmpty ||
            !ids.add(value['receiptId']))
          throw const FormatException('レシート番号が不正・重複しています');
        for (final field in ['date', 'vendor', 'category']) {
          if (value[field] != null && value[field] is! String)
            throw const FormatException('レシートの形式が不正です');
        }
        final amount = value['amount'];
        if (amount != null && amount is! num && amount is! String)
          throw const FormatException('金額の形式が不正です');
        final source = value['sourceReceiptId'];
        if (source != null &&
            (source is! String || !RegExp(r'^[a-f0-9]{64}$').hasMatch(source)))
          throw const FormatException('元画像の番号が不正です');
        rows.add(<String, dynamic>{
          'receiptId': value['receiptId'],
          if (source != null) 'sourceReceiptId': source,
          'date': value['date'] ?? '',
          'vendor': value['vendor'] ?? '',
          'amount': amount == null
              ? ''
              : amount is num && amount.isFinite && amount == amount.truncate()
              ? amount.toInt().toString()
              : amount.toString(),
          'category': value['category'] ?? '',
          'transaction_type':
              value['transaction_type'] ??
              (value['category'] == '売上高'
                  ? 'income'
                  : value['category'] == '仕入高'
                  ? 'purchase'
                  : 'expense'),
          'payment_method': value['payment_method'] ?? 'cash',
          'confidence': '${value['confidence'] ?? ''}',
          'confirmed': false,
        });
      }
      if (rows.isEmpty) continue;
      report.added += await saveNew(rows);
      // Acknowledge only after the phone's SQLite transaction has succeeded.
      await request('POST', '/analysis-ack', {
        'groupId': raw['id'],
        'receiptIds': ids.toList(),
      });
    } catch (_) {
      report.failed++;
    }
  }
  return report;
}
