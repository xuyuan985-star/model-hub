// Uses the same RemoteAccount, pairing codec, pins, Noise and Mux as DSH Go.
// The only IPC is the parent app's stdin/stdout. Never put a link or key in argv.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:dsh_remote/dsh_remote.dart';

typedef Json = Map<String, dynamic>;
void send(Json data) => stdout.writeln(jsonEncode(data));
final saves = <int, Completer<void>>{};
int serial = 0;

class Vault implements SecretStore {
  final values = <String, String>{};
  Json target = {};
  // Serialize whole-vault writes. A credential refresh must never overwrite
  // a newer binding, and an unacknowledged candidate is not a saved host.
  Future<void> _tail = Future.value();

  Future<void> update({
    Json? destination,
    bool? auto,
    bool clear = false,
    String? key,
    String? value,
  }) {
    final op = _tail.then((_) async {
      final data = clear ? <String, String>{} : {...values};
      if (key != null) {
        if (value == null) {
          data.remove(key);
        } else {
          data[key] = value;
        }
      }
      final next = clear ? <String, dynamic>{} : {...?destination};
      if (!clear && destination == null) next.addAll(target);
      if (auto != null && next.isNotEmpty) next['auto'] = auto;
      final id = ++serial, done = Completer<void>();
      saves[id] = done;
      try {
        send({
          'save': id,
          'vault': {'values': data, 'target': next},
        });
        await done.future.timeout(
          const Duration(seconds: 10),
          onTimeout: () => throw Problem('STORE_UNCONFIRMED'),
        );
        values
          ..clear()
          ..addAll(data);
        target = next;
      } finally {
        saves.remove(id);
      }
    });
    _tail = op.catchError((Object _) {});
    return op;
  }

  @override
  Future<String?> read(String key) async => values[key];
  @override
  Future<void> write(String key, String value) => update(key: key, value: value);
  @override
  Future<void> delete(String key) => update(key: key);
}

class Problem implements Exception {
  final String code;
  Problem(this.code);
}

// In the pinned dsh_remote (DSH Go v2.3.3) the HTTP layer wraps a
// HandshakeException in CONNECTION_FAILED. The pairing layer retains
// that label, but loses the type. Only emit a public category over IPC.
String transportReason(String code, String message) {
  if (code == 'CONNECTION_FAILED') {
    if (message.startsWith('TLS handshake failed:')) return 'TLS_ERROR';
    if (message == 'The server request timed out.') return 'TIMEOUT';
  }
  return code;
}

String reason(Object e) => switch (e) {
  Problem p => p.code,
  PairingException p => transportReason(p.code, p.message),
  RemoteConnectException p => transportReason(p.code, p.failure.message),
  RemoteApiException p => transportReason(p.code, p.message),
  DshException _ => 'RPC_REFUSED',
  TimeoutException _ => 'TIMEOUT',
  HandshakeException _ => 'TLS_ERROR',
  SocketException _ => 'CONNECTION_FAILED',
  _ => 'REMOTE_ERROR',
};
String label(String raw) {
  final clean = raw
      .replaceAll(RegExp(r'[\x00-\x1F\x7F\u202a-\u202e\u2066-\u2069]'), '')
      .trim();
  return String.fromCharCodes(clean.runes.take(64));
}

class Bridge {
  final vault = Vault();
  Json? pendingTarget;
  Future<void>? pairingWrite;
  RemoteAccount? account;
  DshClient? client;
  PairingScan? scan;
  PairingOffer? offer;
  RemotePairing? pairing;
  String phase = 'idle', error = '';
  int epoch = 0;
  Json get target => vault.target;
  Json view() => {
    'phase': phase,
    'error': error,
    if (scan != null) 'server': scan!.origin.origin,
    if (offer != null) ...{
      'name': label(offer!.host.name),
      'platform': label(offer!.host.platform),
      'fingerprint': offer!.host.fingerprint,
      'expires': offer!.expiresAt.millisecondsSinceEpoch,
    },
    if (pairing != null) ...{
      'code': pairing!.verificationCode,
      'expires': pairing!.codeExpiresAt.millisecondsSinceEpoch,
    },
    if (target.isNotEmpty) ...{
      'saved': true,
      'auto': target['auto'] == true,
      'name': target['name'],
      'platform': target['platform'],
      'server': target['server'],
      'fingerprint': target['fingerprint'],
      'binding': target['binding'],
    },
  };
  void state(String next, [String why = '']) {
    phase = next;
    error = why;
    send({'state': view()});
  }

  Future<RemoteAccount> select(Uri origin) async {
    if (origin.scheme != 'https') throw Problem('HTTPS_REQUIRED');
    if (account?.serverUrl == origin) return account!;
    await account?.close();
    return account = RemoteAccount(
      serverUrl: origin,
      secrets: vault,
      deviceName: '灵搭 Android',
      preferredTransports: () async => [RemoteTransportMode.relay],
    );
  }

  Future<void> finishPair(RemotePairing current, int n) async {
    try {
      final paired = await current.result;
      if (n != epoch) return;
      pairing = null;
      offer = null;
      scan = null;
      final device = paired.host;
      pendingTarget = {
        'server': paired.user.serverUrl.origin,
        'id': device.deviceId,
        'name': label(device.name),
        'platform': label(device.platform),
        'fingerprint': device.fingerprint,
        'auto': true,
        'binding': base64Url.encode(
          List.generate(18, (_) => random.nextInt(256)),
        ),
      };
      await savePair(n);
    } catch (e) {
      if (n == epoch) {
        pairing = null;
        offer = null;
        scan = null;
        state('failed', reason(e));
      }
    }
  }

  // The host already confirmed the code. Retrying writes the exact same
  // binding locally, without sending another claim or exposing the code.
  Future<void> savePair(int n) async {
    final candidate = pendingTarget;
    if (candidate == null || pairingWrite != null || n != epoch) {
      throw Problem('PAIRING_SCAN_INVALID');
    }
    state('saving');
    final write = pairingWrite = vault.update(destination: candidate);
    try {
      await write;
    } catch (e) {
      if (n == epoch) state('unsaved', reason(e));
      return;
    } finally {
      pairingWrite = null;
    }
    pendingTarget = null;
    if (n == epoch) unawaited(connect());
  }

  final random = Random.secure();
  Future<void> connect() async {
    if (target.isEmpty) throw Problem('NOT_PAIRED');
    if (phase == 'connecting' ||
        phase == 'connected' ||
        phase == 'reconnecting')
      return;
    final n = ++epoch;
    state('connecting');
    try {
      final a = await select(Uri.parse(target['server']));
      if (n != epoch) return;
      if (target['auto'] != true) {
        await vault.update(auto: true);
        if (n != epoch) return;
      }
      final hosts = await a.listHosts().timeout(const Duration(seconds: 35));
      if (n != epoch) return;
      final h = hosts.where((h) => h.id == target['id']).firstOrNull;
      if (h == null) throw Problem('DEVICE_NOT_FOUND');
      if (h.trust != RemoteHostTrust.pinned ||
          h.identityKey == null ||
          pairingFingerprint(h.identityKey!) != target['fingerprint'])
        throw Problem('PEER_IDENTITY_MISMATCH');
      if (!h.online) throw Problem('HOST_OFFLINE');
      final next = await a.connectHost(
        h,
        onState: (s) {
          if (n != epoch || s.phase == RemoteConnectionPhase.closed) return;
          if (s.phase == RemoteConnectionPhase.connected && client == null)
            return;
          final failure = s.failure;
          state(
            s.phase.name,
            failure == null
                ? ''
                : transportReason(failure.code, failure.message),
          );
        },
      );
      if (n != epoch) {
        await next.close();
        return;
      }
      client = next;
      state('connected');
    } catch (e) {
      if (n == epoch) state('failed', reason(e));
    }
  }

  Future<void> reset({bool forget = false}) async {
    ++epoch;
    final current = pairing;
    pendingTarget = null;
    scan = null;
    offer = null;
    pairing = null;
    try {
      await current?.cancel().timeout(const Duration(seconds: 5));
    } catch (_) {}
    final old = account;
    client = null;
    account = null;
    await old?.close();
    // Cancelling a scan has no destination to persist. Do not overwrite
    // a binding whose late Android acknowledgement is still in transit.
    if (!forget && target.isEmpty) {
      state('idle');
      return;
    }
    try {
      await vault.update(clear: forget, auto: false);
    } catch (e) {
      state('failed', reason(e));
      return;
    }
    state(target.isEmpty ? 'idle' : 'disconnected');
  }

  Future<Object?> run(String op, Json data) async {
    switch (op) {
      case 'init':
        vault.values.addAll(Map<String, String>.from(data['values'] ?? {}));
        vault.target = Map<String, dynamic>.from(data['target'] ?? {});
        if (target.isNotEmpty) state('disconnected');
      case 'inspect':
        if (target.isNotEmpty || pairing != null || pendingTarget != null)
          throw Problem('ALREADY_PAIRED');
        final scanned = parsePairingScan(data['text']);
        if (scanned.origin.scheme != 'https') throw Problem('HTTPS_REQUIRED');
        scan = scanned;
        offer = null;
        state('server');
      case 'resolve':
        if (scan == null || phase != 'server')
          throw Problem('PAIRING_SCAN_INVALID');
        final a = await select(scan!.origin);
        offer = await a
            .resolvePairing(scan!)
            .timeout(const Duration(seconds: 40));
        state('offer');
      case 'claim':
        if (offer == null || phase != 'offer' || pairing != null)
          throw Problem('PAIRING_SCAN_INVALID');
        final n = ++epoch;
        final current = pairing = await account!.claimPairing(offer!);
        state('code');
        unawaited(finishPair(current, n));
      case 'status':
        // A read-only barrier after a slow platform commit. All state
        // notifications caused by the pending write precede this reply.
        final saving = pairingWrite;
        if (saving != null) {
          try {
            await saving;
          } catch (_) {}
        }
      case 'retrySave':
        if (phase != 'unsaved') throw Problem('PAIRING_SCAN_INVALID');
        await savePair(epoch);
      case 'cancel':
        // A cancel queued while Android commits cannot undo an acknowledged
        // binding or race another whole-vault write against it.
        final writing = pairingWrite;
        if (writing != null) {
          try {
            await writing;
          } catch (_) {}
        }
        if (target.isEmpty) await reset();
      case 'forget':
        await reset(forget: true);
      case 'disconnect':
        await reset();
      case 'connect':
        if (target.isNotEmpty) unawaited(connect());
      case 'rpc':
        if (client == null ||
            phase != 'connected' ||
            target['binding'] != data['binding'])
          throw Problem('NOT_CONNECTED');
        final method = data['method'] as String;
        if (!const {
          'session/list',
          'session/create',
          'session/page',
          'session/prompt',
          'session/cancel',
        }.contains(method)) {
          throw Problem('RPC_REFUSED');
        }
        final result = await client!.rpc.call(
          method,
          Map<String, Object?>.from(data['args']),
          const Duration(seconds: 35),
        );
        if (method == 'session/list') {
          return {
            'items': [
              for (final item in (result as Json)['items'] as List)
                if (item['parentSessionId'] == null)
                  {
                    'sessionId': item['sessionId'],
                    'running': item['running'] == true,
                  },
            ],
          };
        }
        if (method == 'session/create')
          return {'sessionId': (result as Json)['sessionId']};
        if (method == 'session/page') return compactPage(result as Json);
        return true;
      default:
        throw Problem('UNKNOWN');
    }
    return view();
  }
}

// Neither tool output nor chain of thought crosses the process boundary.
Json compactPage(Json page) {
  final records = <Json>[];
  for (final row in page['records'] as List) {
    final ev = row['event'], type = ev?['type'];
    if (!const {
      'user/message',
      'turn/start',
      'turn/end',
      'assistant/message',
    }.contains(type))
      continue;
    final d = ev['data'] as Json;
    final content = d['message']?['content'];
    final filtered = <String, dynamic>{
      if (d['turn'] != null) 'turn': d['turn'],
      if (type == 'user/message') 'source': {'rpcId': d['source']?['rpcId']},
      if (type == 'turn/end') 'reason': d['reason'],
      if (type == 'assistant/message')
        'message': {
          'content': [
            for (final p in content is List ? content : const [])
              if (p['type'] == 'text' && p['text'] is String)
                {
                  'type': 'text',
                  'text': String.fromCharCodes(
                    (p['text'] as String).runes.take(8000),
                  ),
                },
          ],
        },
    };
    records.add({
      'event': {'type': type, 'data': filtered},
    });
  }
  return {'records': records, 'hasMore': page['hasMore'] == true};
}

Future<void> main() async {
  final bridge = Bridge();
  Future<void> queue = Future.value();
  await for (final line
      in stdin.transform(utf8.decoder).transform(const LineSplitter())) {
    final input = jsonDecode(line) as Json;
    if (input['ack'] != null) {
      final ack = saves[input['ack']];
      if (input['ok'] == true) {
        ack?.complete();
      } else {
        ack?.completeError(Problem('STORE_FAILED'));
      }
      continue;
    }
    queue = queue.then((_) async {
      try {
        final result = await bridge.run(input['op'], input['data']);
        send({'id': input['id'], 'result': result});
      } catch (e) {
        send({'id': input['id'], 'error': reason(e)});
      }
    });
  }
  exit(0);
}
