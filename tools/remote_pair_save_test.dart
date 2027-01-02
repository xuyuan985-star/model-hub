// Run in a staged Remote build with this file under tool/. No network.
import 'dart:async';
import '../bin/lingda_remote.dart' as remote;

class LocalBridge extends remote.Bridge {
  int starts = 0;
  @override
  Future<void> connect() async {
    starts++;
    state('failed', 'HOST_OFFLINE');
  }
}

void check(bool yes, String what) {
  if (!yes) throw StateError(what);
}

Future<Completer<void>> waiting() async {
  for (var n = 0; n < 50; n++) {
    await Future<void>.delayed(Duration.zero);
    if (remote.saves.isNotEmpty) return remote.saves.values.single;
  }
  throw StateError('missing write');
}

Future<void> main() async {
  final b = LocalBridge();
  b.pendingTarget = {'binding': 'local', 'auto': true};
  final first = b.savePair(0);
  final ack = await waiting();
  check(b.view()['phase'] == 'saving' && !b.view().containsKey('binding'),
      'binding published before ack');
  ack.completeError(remote.Problem('STORE_FAILED'));
  await first;
  check(b.phase == 'unsaved' && b.starts == 0 &&
      !b.view().containsKey('saved') && !b.view().containsKey('code'),
      'refused save must not publish');
  final retry = b.run('retrySave', {});
  (await waiting()).complete();
  await retry;
  check(b.starts == 1 && b.view()['binding'] == 'local' &&
      b.view()['saved'] == true && b.error == 'HOST_OFFLINE',
      'store succeeds while host is offline');
  try {
    await b.run('retrySave', {});
    throw StateError('unexpected replay');
  } on remote.Problem catch (e) {
    check(e.code == 'PAIRING_SCAN_INVALID', 'unexpected failure');
  }
  for (final accepted in [true, false]) {
    final c = LocalBridge();
    c.pendingTarget = {'binding': 'pending', 'auto': true};
    final committing = c.savePair(0);
    final pending = await waiting();
    final cancel = c.run('cancel', {});
    if (accepted) {
      pending.complete();
    } else {
      pending.completeError(remote.Problem('STORE_FAILED'));
    }
    await committing;
    check(remote.saves.isEmpty, "cancel must not rewrite an empty binding");
    await cancel;
    check(c.target.isNotEmpty == accepted && c.pendingTarget == null &&
        c.starts == (accepted ? 1 : 0), 'cancel race');
    if (!accepted) {
      check(c.phase == 'idle', 'cancel did not return to idle');
      final newScan = await c.run('inspect', {
        'text': 'https://localhost/pair#v1.' + 'A' * 43
      });
      check((newScan as remote.Json)['phase'] == 'server', 'cannot rescan');
    }
  }
  final slow = LocalBridge();
  slow.pendingTarget = {'binding': 'delayed', 'auto': true};
  final committing = slow.savePair(0);
  final late = await waiting();
  bool drained = false;
  final status = slow.run('status', {}).then((result) {
    drained = true;
    return result as remote.Json;
  });
  await Future<void>.delayed(Duration.zero);
  check(!drained, 'status read a half-written record');
  await committing.timeout(const Duration(seconds: 15));
  final view = await status;
  check(view['phase'] == 'unsaved' && view['error'] == 'STORE_UNCONFIRMED' &&
      !view.containsKey('binding'), 'timeout looked saved');
  late.complete();
  await slow.run('cancel', {});
  check(slow.phase == 'idle' && remote.saves.isEmpty && slow.starts == 0,
      'late confirmation overwrote the destination or connected');
  print('PASS waiting for status, missing ACK deadline and cancellation after late confirmation');

  final vault = remote.Vault();
  final target = vault.update(destination: {'binding': 'latest'});
  final secretWrite = vault.write('sample', 'local');
  (await waiting()).complete();
  await target;
  (await waiting()).complete();
  await secretWrite;
  check(vault.target['binding'] == 'latest' && await vault.read('sample') == 'local',
      'concurrent storage writes lost a binding');
  print('PASS staged post-claim save, retry, no replay, offline, cancellation races and queued writes');
}
