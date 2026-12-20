'use strict';
/*
 * Nagare core unit tests.
 * The core logic lives inside nagare.html (single-file product). These tests
 * extract the marked core block and run the exact shipped code — no copies.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const html = fs.readFileSync(path.join(__dirname, '..', 'nagare.html'), 'utf8');
const startMark = '// === NAGARE CORE START ===';
const endMark = '// === NAGARE CORE END ===';
const start = html.indexOf(startMark);
const end = html.indexOf(endMark);
assert.ok(start >= 0 && end > start, 'core markers must exist in nagare.html');
vm.runInThisContext(html.slice(start, end + endMark.length), { filename: 'nagare-core.js' });
const core = globalThis.NagareCore;
assert.ok(core, 'NagareCore must be exported');

// ---------- helpers ----------
function sampleSdp(sessionId) {
  return [
    'v=0',
    'o=- ' + sessionId + ' 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0 1',
    'a=msid-semantic: WMS stream1',
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98',
    'c=IN IP4 0.0.0.0',
    'a=rtcp:9 IN IP4 0.0.0.0',
    'a=ice-ufrag:abcd',
    'a=ice-pwd:efghijklmnopqrstuvwxyz123456',
    'a=ice-options:trickle',
    'a=fingerprint:sha-256 00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF',
    'a=setup:actpass',
    'a=mid:0',
    'a=sendonly',
    'a=rtpmap:96 VP8/90000',
    'a=candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host generation 0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=mid:1',
    'a=sendonly',
    'a=rtpmap:111 opus/48000/2'
  ].join('\r\n') + '\r\n';
}
function samplePayload(kind, seed) {
  return {
    v: 1,
    kind: kind || 'offer',
    sdp: sampleSdp(seed || 4611686018427387904),
    ice: [
      { candidate: 'candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host generation 0', sdpMid: '0', sdpMLineIndex: 0 },
      { candidate: 'candidate:2 1 udp 1686052607 203.0.113.5 61234 typ srflx raddr 192.168.1.10 rport 54321 generation 0', sdpMid: '0', sdpMLineIndex: 0 },
      { candidate: 'candidate:3 1 udp 2113937151 192.168.1.10 54322 typ host generation 0', sdpMid: '1', sdpMLineIndex: 1 }
    ],
    meta: { role: 'origin', depth: 1, name: 'テスト配信者', createdAt: 1730000000000 }
  };
}
// Deterministic PRNG for reproducible "random" payloads.
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- CRC32 ----------
test('crc32 matches the standard check vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(core.crc32(bytes), 0xCBF43926);
  assert.equal(core.crc32Hex(bytes), 'cbf43926');
  assert.equal(core.crc32(new Uint8Array(0)), 0);
});

// ---------- base64url ----------
test('base64url round-trips arbitrary bytes', () => {
  const rnd = mulberry32(42);
  for (let len = 1; len < 300; len += 17) {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(rnd() * 256);
    const encoded = core.bytesToBase64Url(bytes);
    assert.ok(!/[+/=]/.test(encoded), 'must be url-safe without padding');
    assert.deepEqual(core.base64UrlToBytes(encoded), bytes);
  }
  assert.equal(core.base64UrlToBytes('not*valid'), null);
  assert.equal(core.base64UrlToBytes(''), null);
});

// ---------- signal codec ----------
test('signal codec round-trips a realistic offer payload exactly', async () => {
  const payload = samplePayload('offer');
  const code = await core.encodeSignal(payload);
  assert.match(code, /^NG1\.[A-Za-z0-9\-_]+\.[0-9a-f]{8}$/);
  const dec = await core.decodeSignal(code);
  assert.equal(dec.ok, true);
  assert.deepEqual(dec.payload, payload);
});

test('signal codec round-trips randomized payloads', async () => {
  const rnd = mulberry32(7);
  for (let i = 0; i < 25; i++) {
    const payload = samplePayload(i % 2 ? 'answer' : 'offer', Math.floor(rnd() * 1e15));
    payload.meta.name = 'user-' + Math.floor(rnd() * 1e9) + '-あ';
    payload.meta.depth = Math.floor(rnd() * 5);
    payload.ice = payload.ice.slice(0, Math.floor(rnd() * 4));
    const code = await core.encodeSignal(payload);
    const dec = await core.decodeSignal(code);
    assert.equal(dec.ok, true, 'iteration ' + i);
    assert.deepEqual(dec.payload, payload);
  }
});

test('signal codec tolerates whitespace and full invite links', async () => {
  const payload = samplePayload('offer');
  const code = await core.encodeSignal(payload);
  const withBreaks = code.slice(0, 20) + '\n  ' + code.slice(20) + '\n';
  const dec1 = await core.decodeSignal(withBreaks);
  assert.equal(dec1.ok, true);
  assert.deepEqual(dec1.payload, payload);
  const link = 'https://example.com/nagare.html#i=' + code;
  const dec2 = await core.decodeSignal(link);
  assert.equal(dec2.ok, true);
  assert.deepEqual(dec2.payload, payload);
});

test('signal codec rejects a damaged code via checksum', async () => {
  const code = await core.encodeSignal(samplePayload('offer'));
  const parts = code.split('.');
  // Flip one character in the compressed body.
  const body = parts[1];
  const flip = body[5] === 'A' ? 'B' : 'A';
  const damaged = parts[0] + '.' + body.slice(0, 5) + flip + body.slice(6) + '.' + parts[2];
  const dec = await core.decodeSignal(damaged);
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'code-checksum');
  // Truncated code: also a checksum/format failure, never a silent success.
  const dec2 = await core.decodeSignal(code.slice(0, code.length - 12));
  assert.equal(dec2.ok, false);
});

test('signal codec rejects wrong version and garbage', async () => {
  const code = await core.encodeSignal(samplePayload('offer'));
  const v2 = 'NG2' + code.slice(3);
  const decV = await core.decodeSignal(v2);
  assert.equal(decV.ok, false);
  assert.equal(decV.reason, 'code-version');
  for (const junk of ['', 'hello', 'NG1.', 'NG1.x', 'XX1.aaaa.12345678', null, undefined, 42]) {
    const dec = await core.decodeSignal(junk);
    assert.equal(dec.ok, false, JSON.stringify(junk));
  }
});

test('signal codec rejects a well-formed code whose payload version differs', async () => {
  // Build a syntactically valid code (correct CRC) around a v:2 payload,
  // using Node zlib — the decoder must still refuse it.
  const payload = samplePayload('offer');
  payload.v = 2;
  const raw = new TextEncoder().encode(JSON.stringify(payload));
  const compressed = new Uint8Array(zlib.deflateRawSync(raw));
  const code = 'NG1.' + core.bytesToBase64Url(compressed) + '.' + core.crc32Hex(compressed);
  const dec = await core.decodeSignal(code);
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'code-version');
});

test('signal codec rejects structurally invalid payloads', async () => {
  const bad = samplePayload('offer');
  bad.kind = 'invite';
  const raw = new TextEncoder().encode(JSON.stringify(bad));
  const compressed = new Uint8Array(zlib.deflateRawSync(raw));
  const code = 'NG1.' + core.bytesToBase64Url(compressed) + '.' + core.crc32Hex(compressed);
  const dec = await core.decodeSignal(code);
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'payload-invalid');
});

test('signal codec rejects a compressed bomb before inflating past the raw limit', async () => {
  const bomb = { pad: 'A'.repeat(1024 * 1024) };
  const raw = new TextEncoder().encode(JSON.stringify(bomb));
  const compressed = new Uint8Array(zlib.deflateRawSync(raw));
  assert.ok(compressed.length < 262144, 'compressed bomb fixture must fit below the compressed-size cap');
  const code = 'NG1.' + core.bytesToBase64Url(compressed) + '.' + core.crc32Hex(compressed);
  const dec = await core.decodeSignal(code);
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'code-too-large');
});

test('signal codec rejects compressed bytes larger than the raw limit', async () => {
  const rnd = mulberry32(99);
  const noiseBytes = new Uint8Array(360000);
  for (let i = 0; i < noiseBytes.length; i++) noiseBytes[i] = Math.floor(rnd() * 256);
  let noise = '';
  for (let i = 0; i < noiseBytes.length; i++) noise += noiseBytes[i].toString(16).padStart(2, '0');
  const raw = new TextEncoder().encode(JSON.stringify({ pad: noise }));
  const compressed = new Uint8Array(zlib.deflateRawSync(raw));
  assert.ok(compressed.length > 262144, 'test input must exceed the compressed-size cap');
  const code = 'NG1.' + core.bytesToBase64Url(compressed) + '.' + core.crc32Hex(compressed);
  const dec = await core.decodeSignal(code);
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'code-too-large');
});

test('signal codec rejects overlong encoded input before base64 decoding', async () => {
  assert.equal(core.MAX_SIGNAL_CODE_LEN, 349539);
  const fixedLen = 'NG1..00000000'.length;
  const originalAtob = globalThis.atob;
  let atobCalls = 0;
  globalThis.atob = function (value) {
    atobCalls++;
    return originalAtob(value);
  };
  let dec;
  try {
    const tooLong = 'NG1.' + 'A'.repeat(core.MAX_SIGNAL_CODE_LEN - fixedLen + 1) + '.00000000';
    dec = await core.decodeSignal(tooLong);
  } finally {
    globalThis.atob = originalAtob;
  }
  assert.equal(dec.ok, false);
  assert.equal(dec.reason, 'code-too-large');
  assert.equal(atobCalls, 0, 'overlong input must be rejected before base64 decoding');

  const atBoundary = 'NG1.' + 'A'.repeat(core.MAX_SIGNAL_CODE_LEN - fixedLen) + '.00000000';
  const boundary = await core.decodeSignal(atBoundary);
  assert.equal(boundary.ok, false);
  assert.equal(boundary.reason, 'code-checksum', 'boundary-length input must still reach the existing checksum validation');
});

test('signal codec exposes the raw size limit constant', () => {
  assert.equal(core.MAX_SIGNAL_RAW_LEN, 262144);
});

test('validateSignalPayload checks each field', () => {
  assert.equal(core.validateSignalPayload(samplePayload('answer')).ok, true);
  const cases = [
    [p => { p.sdp = 'short'; }, 'payload-invalid'],
    [p => { p.ice = [{ nope: 1 }]; }, 'payload-invalid'],
    [p => { p.meta.role = 'server'; }, 'payload-invalid'],
    [p => { p.meta.depth = -1; }, 'payload-invalid'],
    [p => { p.meta.depth = 1.5; }, 'payload-invalid'],
    [p => { delete p.meta; }, 'payload-invalid'],
    [p => { p.v = 99; }, 'code-version']
  ];
  for (const [mutate, reason] of cases) {
    const p = samplePayload('offer');
    mutate(p);
    const r = core.validateSignalPayload(p);
    assert.equal(r.ok, false);
    assert.equal(r.reason, reason);
  }
});

test('validateSignalPayload enforces size and type limits', () => {
  assert.equal(core.MAX_SDP_LEN, 65536);
  assert.equal(core.MAX_ICE_CANDIDATES, 64);
  assert.equal(core.MAX_CANDIDATE_LEN, 1024);
  assert.equal(core.MAX_SDP_MID_LEN, core.MAX_CANDIDATE_LEN);
  assert.equal(core.MAX_PEER_NAME_LEN, 200);
  assert.equal(core.MAX_SIGNAL_DEPTH, 8);
  assert.equal(core.validateSignalPayload(samplePayload('offer')).ok, true);

  const validCandidate = () => ({ candidate: 'candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host generation 0', sdpMid: '0', sdpMLineIndex: 0 });
  const cases = [
    p => { p.sdp = 'x'.repeat(core.MAX_SDP_LEN + 1); },
    p => { p.ice = Array.from({ length: core.MAX_ICE_CANDIDATES + 1 }, validCandidate); },
    p => { p.ice[0].candidate = 'x'.repeat(core.MAX_CANDIDATE_LEN + 1); },
    p => { p.ice[0].sdpMid = 'x'.repeat(core.MAX_CANDIDATE_LEN + 1); },
    p => { p.ice[0].sdpMid = 0; },
    p => { p.ice[0].sdpMLineIndex = '0'; },
    p => { p.meta.depth = core.MAX_SIGNAL_DEPTH + 1; },
    p => { p.meta.name = 'x'.repeat(core.MAX_PEER_NAME_LEN + 1); }
  ];
  for (const mutate of cases) {
    const p = samplePayload('offer');
    mutate(p);
    const r = core.validateSignalPayload(p);
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'payload-invalid');
  }
});

test('validateSignalPayload accepts exact payload limits', () => {
  const p = samplePayload('answer');
  p.sdp = 'x'.repeat(core.MAX_SDP_LEN);
  p.ice = Array.from({ length: core.MAX_ICE_CANDIDATES }, () => ({
    candidate: 'x'.repeat(core.MAX_CANDIDATE_LEN),
    sdpMid: null,
    sdpMLineIndex: null
  }));
  p.ice[0].sdpMid = '0'.repeat(core.MAX_CANDIDATE_LEN);
  p.meta.depth = core.MAX_SIGNAL_DEPTH;
  p.meta.name = 'x'.repeat(core.MAX_PEER_NAME_LEN);
  assert.equal(core.validateSignalPayload(p).ok, true);
});

test('validateSignalPayload accepts missing ICE identification fields', () => {
  const missingMid = samplePayload('offer');
  delete missingMid.ice[0].sdpMid;
  assert.equal(core.validateSignalPayload(missingMid).ok, true);

  const missingLineIndex = samplePayload('offer');
  delete missingLineIndex.ice[0].sdpMLineIndex;
  assert.equal(core.validateSignalPayload(missingLineIndex).ok, true);
});

// ---------- state machine ----------
test('session FSM follows the documented lifecycle', () => {
  const fsm = core.createFSM();
  assert.equal(fsm.state, 'idle');
  assert.equal(fsm.transition('gathering'), true);
  assert.equal(fsm.transition('awaiting-peer'), true);
  assert.equal(fsm.transition('connecting'), true);
  assert.equal(fsm.transition('connected'), true);
  assert.equal(fsm.transition('closed'), true);
  assert.equal(fsm.state, 'closed');
});

test('session FSM refuses illegal transitions and keeps state', () => {
  const fsm = core.createFSM();
  assert.equal(fsm.transition('connected'), false);
  assert.equal(fsm.state, 'idle');
  assert.equal(fsm.transition('awaiting-peer'), false);
  fsm.transition('gathering');
  assert.equal(fsm.transition('connected'), false);
  assert.equal(fsm.state, 'gathering');
  // Terminal states are sticky.
  fsm.transition('failed', 'ice-failed');
  assert.equal(fsm.transition('gathering'), false);
  assert.equal(fsm.transition('closed'), true);
  assert.equal(fsm.transition('closed'), false);
});

test('session FSM records the failure reason', () => {
  const fsm = core.createFSM();
  fsm.transition('gathering');
  fsm.transition('failed', 'connect-timeout');
  assert.equal(fsm.state, 'failed');
  assert.equal(fsm.reason, 'connect-timeout');
});

test('canTransition agrees with the transition table', () => {
  assert.equal(core.canTransition('idle', 'gathering'), true);
  assert.equal(core.canTransition('idle', 'connected'), false);
  assert.equal(core.canTransition('connected', 'failed'), true);
  assert.equal(core.canTransition('closed', 'idle'), false);
  assert.equal(core.canTransition('nonexistent', 'idle'), false);
});

// ---------- tree policy ----------
test('tree limits: children and depth', () => {
  assert.equal(core.canAddChild(0, 3), true);
  assert.equal(core.canAddChild(2, 3), true);
  assert.equal(core.canAddChild(3, 3), false);
  assert.equal(core.canAddChild(4, 3), false);
  assert.equal(core.canHostDepth(4, 4), true);
  assert.equal(core.canHostDepth(5, 4), false);
  assert.equal(core.canHostDepth(1, 1), true);
});

test('maxViewers computes tree capacity', () => {
  assert.equal(core.maxViewers(3, 4), 120); // 3+9+27+81
  assert.equal(core.maxViewers(3, 1), 3);
  assert.equal(core.maxViewers(2, 3), 14);  // 2+4+8
  assert.equal(core.maxViewers(1, 5), 5);
  assert.equal(core.maxViewers(0, 4), 0);
  assert.equal(core.maxViewers(3, 0), 0);
});

test('estimateUplinkKbps includes protocol overhead', () => {
  assert.equal(core.estimateUplinkKbps(2000, 3), 6900);
  assert.equal(core.estimateUplinkKbps(4500, 1), 5175);
  assert.equal(core.estimateUplinkKbps(900, 0), 0);
});

test('computeSubtree aggregates child reports and ignores junk', () => {
  assert.equal(core.computeSubtree(0, []), 0);
  assert.equal(core.computeSubtree(2, [3, 4]), 9);
  assert.equal(core.computeSubtree(1, [0, -5, 2.5, 'x', null]), 1);
  assert.equal(core.computeSubtree(3, [10, 20]), 33);
});

// ---------- settings sanitization ----------
function settingsDefaults() {
  return {
    name: '',
    stun: 'stun:stun.l.google.com:19302\nstun:stun1.l.google.com:19302',
    turnUrl: '',
    turnUser: '',
    turnPass: '',
    maxChildren: 3,
    maxDepth: 4
  };
}

test('sanitizeSettings returns a copy of defaults for non-object, array, or null saved settings', () => {
  const defaults = settingsDefaults();
  for (const saved of [null, undefined, 42, 'x', true, []]) {
    const result = core.sanitizeSettings(saved, defaults);
    assert.deepEqual(result, defaults, JSON.stringify(saved));
    assert.notEqual(result, defaults);
  }
});

test('sanitizeSettings only accepts string fields when they are strings', () => {
  const defaults = settingsDefaults();
  for (const badStun of [42, null]) {
    const result = core.sanitizeSettings({ stun: badStun }, defaults);
    assert.equal(result.stun, defaults.stun);
    assert.equal(typeof result.stun, 'string');
    assert.doesNotThrow(() => result.stun.split(/\n/));
  }
  const result = core.sanitizeSettings({
    name: 42,
    stun: null,
    turnUrl: {},
    turnUser: [],
    turnPass: true
  }, defaults);
  for (const key of ['name', 'stun', 'turnUrl', 'turnUser', 'turnPass']) {
    assert.equal(result[key], defaults[key], key);
  }
});

test('sanitizeSettings clamps integer tree limits to the documented ranges', () => {
  const defaults = settingsDefaults();
  assert.equal(core.sanitizeSettings({ maxChildren: 999 }, defaults).maxChildren, 6);
  assert.equal(core.sanitizeSettings({ maxChildren: 0 }, defaults).maxChildren, 1);
  assert.equal(core.sanitizeSettings({ maxDepth: 99 }, defaults).maxDepth, 8);
  assert.equal(core.sanitizeSettings({ maxDepth: -5 }, defaults).maxDepth, 1);
});

test('sanitizeSettings uses defaults for non-integer tree limits', () => {
  const defaults = settingsDefaults();
  for (const bad of ['4', 2.5, true, null]) {
    assert.equal(core.sanitizeSettings({ maxChildren: bad }, defaults).maxChildren, defaults.maxChildren);
    assert.equal(core.sanitizeSettings({ maxDepth: bad }, defaults).maxDepth, defaults.maxDepth);
  }
});

test('sanitizeSettings preserves a valid saved settings round-trip', () => {
  const saved = {
    name: 'Alice',
    stun: 'stun:stun.example.com:3478',
    turnUrl: 'turn:turn.example.com:3478',
    turnUser: 'user',
    turnPass: 'pass',
    maxChildren: 6,
    maxDepth: 8
  };
  const result = core.sanitizeSettings(JSON.parse(JSON.stringify(saved)), settingsDefaults());
  assert.deepEqual(result, saved);
});

test('sanitizeSettings uses an allowlist and drops unknown keys', () => {
  const defaults = settingsDefaults();
  const result = core.sanitizeSettings({
    name: 'Alice',
    unexpectedKey: 'must-not-survive',
    nestedUnexpected: { enabled: true }
  }, defaults);
  assert.deepEqual(Object.keys(result).sort(), Object.keys(defaults).sort());
  assert.equal(result.name, 'Alice');
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'unexpectedKey'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result, 'nestedUnexpected'), false);
});

test('sanitizeSettings does not mutate the defaults object', () => {
  const defaults = settingsDefaults();
  const before = Object.assign({}, defaults);
  core.sanitizeSettings({
    name: 'Alice',
    stun: 'stun:stun.example.com:3478',
    maxChildren: 999,
    maxDepth: -5
  }, defaults);
  assert.deepEqual(defaults, before);
});

test('sanitizeSettings truncates saved names to the peer name limit', () => {
  const defaults = settingsDefaults();
  const longName = 'n'.repeat(core.MAX_PEER_NAME_LEN + 1);
  const result = core.sanitizeSettings({ name: longName }, defaults);
  assert.equal(result.name.length, core.MAX_PEER_NAME_LEN);
  assert.equal(result.name, longName.slice(0, core.MAX_PEER_NAME_LEN));
});

test('sanitizeSettings leaves conforming names unchanged and defaults non-string names', () => {
  const defaults = settingsDefaults();
  const exactLimitName = 'あ'.repeat(core.MAX_PEER_NAME_LEN);
  const exactResult = core.sanitizeSettings({ name: exactLimitName }, defaults);
  assert.equal(exactResult.name, exactLimitName);
  const shortResult = core.sanitizeSettings({ name: 'Alice' }, defaults);
  assert.equal(shortResult.name, 'Alice');
  for (const badName of [42, null, {}, [], true]) {
    const result = core.sanitizeSettings({ name: badName }, defaults);
    assert.equal(result.name, defaults.name);
  }
});

test('sanitizeSettings truncates TURN fields to their limits', () => {
  const defaults = settingsDefaults();
  assert.equal(core.MAX_ICE_SERVER_URL_LEN, 1024);
  assert.equal(core.MAX_TURN_CREDENTIAL_LEN, 1024);
  const result = core.sanitizeSettings({
    turnUrl: 'turn:' + 'a'.repeat(core.MAX_ICE_SERVER_URL_LEN),
    turnUser: 'u'.repeat(core.MAX_TURN_CREDENTIAL_LEN + 1),
    turnPass: 'p'.repeat(core.MAX_TURN_CREDENTIAL_LEN + 500)
  }, defaults);
  assert.equal(result.turnUrl.length, core.MAX_ICE_SERVER_URL_LEN);
  assert.equal(result.turnUser.length, core.MAX_TURN_CREDENTIAL_LEN);
  assert.equal(result.turnPass.length, core.MAX_TURN_CREDENTIAL_LEN);
});

test('sanitizeSettings caps the STUN list by line count and line length', () => {
  const defaults = settingsDefaults();
  assert.equal(core.MAX_ICE_SERVER_COUNT, 64);
  const manyLines = Array.from({ length: core.MAX_ICE_SERVER_COUNT + 36 }, (_, i) => 'stun:host' + i + '.example.com').join('\n');
  const capped = core.sanitizeSettings({ stun: manyLines }, defaults);
  assert.equal(capped.stun.split('\n').length, core.MAX_ICE_SERVER_COUNT);
  assert.equal(capped.stun.split('\n')[0], 'stun:host0.example.com');

  const longLine = 'stun:' + 'a'.repeat(core.MAX_ICE_SERVER_URL_LEN) + '.example.com';
  const truncated = core.sanitizeSettings({ stun: longLine }, defaults);
  assert.equal(truncated.stun.length, core.MAX_ICE_SERVER_URL_LEN);
  assert.equal(truncated.stun, longLine.slice(0, core.MAX_ICE_SERVER_URL_LEN));
});

test('sanitizeSettings leaves conforming STUN and TURN values unchanged', () => {
  const defaults = settingsDefaults();
  const saved = {
    stun: 'stun:a.example.com:19302\nstun:b.example.com:19302\nturn:c.example.com:3478',
    turnUrl: 'turn:turn.example.com:3478?transport=tcp',
    turnUser: 'user@example',
    turnPass: 's3cret'
  };
  const result = core.sanitizeSettings(saved, defaults);
  assert.equal(result.stun, saved.stun);
  assert.equal(result.turnUrl, saved.turnUrl);
  assert.equal(result.turnUser, saved.turnUser);
  assert.equal(result.turnPass, saved.turnPass);

  const exactLines = Array.from({ length: core.MAX_ICE_SERVER_COUNT }, (_, i) => 'stun:h' + i).join('\n');
  assert.equal(core.sanitizeSettings({ stun: exactLines }, defaults).stun, exactLines);
  const exactUrl = 'x'.repeat(core.MAX_ICE_SERVER_URL_LEN);
  assert.equal(core.sanitizeSettings({ turnUrl: exactUrl }, defaults).turnUrl, exactUrl);
});

test('a sanitized long name produces a hello message parseMessage accepts', () => {
  const longName = 'n'.repeat(100000);
  const result = core.sanitizeSettings({ name: longName }, settingsDefaults());
  const hello = core.msgHello(result.name, 0);
  assert.deepEqual(core.parseMessage(JSON.stringify(hello)), hello);
});

test('sanitizeSettings removes an unpaired surrogate split by the name limit', () => {
  const input = 'a'.repeat(core.MAX_PEER_NAME_LEN - 1) + '😀' + 'x'.repeat(10);
  const result = core.sanitizeSettings({ name: input }, settingsDefaults());
  assert.equal(result.name, 'a'.repeat(core.MAX_PEER_NAME_LEN - 1));
  assert.equal(result.name.isWellFormed(), true);
});

test('sanitizeSettings removes unpaired surrogates split by STUN and TURN field limits', () => {
  const cases = [
    ['stun', core.MAX_ICE_SERVER_URL_LEN],
    ['turnUrl', core.MAX_ICE_SERVER_URL_LEN],
    ['turnUser', core.MAX_TURN_CREDENTIAL_LEN],
    ['turnPass', core.MAX_TURN_CREDENTIAL_LEN]
  ];
  const input = {};
  for (const [key, limit] of cases) {
    input[key] = key[0].repeat(limit - 1) + '😀' + 'x'.repeat(10);
  }
  const result = core.sanitizeSettings(input, settingsDefaults());
  for (const [key, limit] of cases) {
    assert.equal(result[key], key[0].repeat(limit - 1), key);
    assert.equal(result[key].isWellFormed(), true, key);
  }
});

test('sanitizeSettings removes interior unpaired surrogates below the limits', () => {
  const result = core.sanitizeSettings({
    name: 'ab\uD800cd',
    stun: 'stun:a\uDC00.example.com\nstun:😀.example.com',
    turnUser: 'u\uD800ser'
  }, settingsDefaults());
  assert.equal(result.name, 'abcd');
  assert.equal(result.stun, 'stun:a.example.com\nstun:😀.example.com');
  assert.equal(result.turnUser, 'user');
  for (const key of ['name', 'stun', 'turnUser']) {
    assert.equal(result[key].isWellFormed(), true, key);
  }
});

test('sanitizeSettings preserves valid surrogate pairs and exact-limit ordinary strings', () => {
  const exactPairName = 'a'.repeat(core.MAX_PEER_NAME_LEN - 2) + '😀';
  const exactOrdinaryName = 'n'.repeat(core.MAX_PEER_NAME_LEN);
  const exactPairTurnUrl = 't'.repeat(core.MAX_ICE_SERVER_URL_LEN - 2) + '😀';
  const result = core.sanitizeSettings({
    name: exactPairName,
    turnUrl: exactPairTurnUrl
  }, settingsDefaults());
  assert.equal(result.name, exactPairName);
  assert.equal(result.turnUrl, exactPairTurnUrl);
  assert.equal(core.sanitizeSettings({ name: exactOrdinaryName }, settingsDefaults()).name, exactOrdinaryName);
});

// ---------- data channel protocol ----------
test('protocol messages round-trip through parseMessage', () => {
  const chat = core.msgChat('m1', 'Alice', 'こんにちは', 1730000000000);
  assert.deepEqual(core.parseMessage(JSON.stringify(chat)), chat);
  assert.deepEqual(core.parseMessage(JSON.stringify(core.msgHello('Bob', 2))), { type: 'hello', name: 'Bob', depth: 2 });
  assert.deepEqual(core.parseMessage(JSON.stringify(core.msgState(7))), { type: 'state', subtree: 7 });
  assert.deepEqual(core.parseMessage(JSON.stringify(core.msgAudience(42))), { type: 'audience', total: 42 });
  assert.deepEqual(core.parseMessage(JSON.stringify(core.msgBye('peer-left'))), { type: 'bye', reason: 'peer-left' });
});

test('parseMessage rejects malformed input instead of throwing', () => {
  assert.equal(core.parseMessage('not json'), null);
  assert.equal(core.parseMessage(''), null);
  assert.equal(core.parseMessage('null'), null);
  assert.equal(core.parseMessage('{"type":"unknown"}'), null);
  assert.equal(core.parseMessage('{"type":"chat","id":"","from":"a","text":"x","ts":1}'), null);
  assert.equal(core.parseMessage('{"type":"chat","id":"m","from":"a","text":"x","ts":"1"}'), null);
  const longText = 'x'.repeat(core.MAX_CHAT_LEN + 1);
  assert.equal(core.parseMessage(JSON.stringify({ type: 'chat', id: 'm', from: 'a', text: longText, ts: 1 })), null);
  assert.equal(core.parseMessage('{"type":"state","subtree":-1}'), null);
  assert.equal(core.parseMessage('{"type":"state","subtree":1.5}'), null);
  assert.equal(core.parseMessage('{"type":"audience","total":"3"}'), null);
  assert.equal(core.parseMessage('{"type":"hello","name":"a","depth":-2}'), null);
});

test('parseMessage enforces data channel field limits', () => {
  const maxChatIdLen = 128;
  const chat = { type: 'chat', id: 'm', from: 'a', text: 'x', ts: 1 };
  const cases = [
    Object.assign({}, chat, { id: 1 }),
    Object.assign({}, chat, { id: 'x'.repeat(maxChatIdLen + 1) }),
    Object.assign({}, chat, { from: 1 }),
    Object.assign({}, chat, { from: 'x'.repeat(core.MAX_PEER_NAME_LEN + 1) }),
    { type: 'hello', name: 1, depth: 1 },
    { type: 'hello', name: 'x'.repeat(core.MAX_PEER_NAME_LEN + 1), depth: 1 },
    { type: 'hello', name: 'a', depth: 1.5 },
    { type: 'hello', name: 'a', depth: core.MAX_SIGNAL_DEPTH + 1 },
    { type: 'bye', reason: 'x'.repeat(core.MAX_PEER_NAME_LEN + 1) }
  ];
  for (const message of cases) {
    assert.equal(core.parseMessage(JSON.stringify(message)), null, JSON.stringify(message));
  }
  assert.equal(core.MAX_CHAT_ID_LEN, maxChatIdLen);
});

test('parseMessage accepts exact data channel field limits', () => {
  const chat = {
    type: 'chat',
    id: 'x'.repeat(128),
    from: 'x'.repeat(core.MAX_PEER_NAME_LEN),
    text: 'x',
    ts: 1
  };
  const hello = {
    type: 'hello',
    name: 'x'.repeat(core.MAX_PEER_NAME_LEN),
    depth: core.MAX_SIGNAL_DEPTH
  };
  const bye = { type: 'bye', reason: 'x'.repeat(core.MAX_PEER_NAME_LEN) };
  assert.deepEqual(core.parseMessage(JSON.stringify(chat)), chat);
  assert.deepEqual(core.parseMessage(JSON.stringify(hello)), hello);
  assert.deepEqual(core.parseMessage(JSON.stringify(bye)), bye);
  assert.equal(core.MAX_CHAT_ID_LEN, 128);
});

test('parseMessage exposes an envelope limit that fits the largest escaped valid message', () => {
  assert.equal(core.MAX_MESSAGE_LEN, 16384);
  const worst = {
    type: 'chat',
    id: '\u0001'.repeat(core.MAX_CHAT_ID_LEN),
    from: '\u0001'.repeat(core.MAX_PEER_NAME_LEN),
    text: '\u0001'.repeat(core.MAX_CHAT_LEN),
    ts: 1
  };
  const raw = JSON.stringify(worst);
  assert.ok(raw.length <= core.MAX_MESSAGE_LEN, 'escaped valid limit message length=' + raw.length);
  assert.deepEqual(core.parseMessage(raw), worst);
});

test('parseMessage strips unknown fields instead of forwarding them', () => {
  const message = { type: 'chat', id: 'm', from: 'a', text: 'x', ts: 1, pad: 'A'.repeat(1000) };
  const parsed = core.parseMessage(JSON.stringify(message));
  assert.deepEqual(parsed, { type: 'chat', id: 'm', from: 'a', text: 'x', ts: 1 });
  assert.equal(Object.prototype.hasOwnProperty.call(parsed, 'pad'), false);
});

test('parseMessage rejects an overlong serialized envelope even when visible fields are valid', () => {
  const message = {
    type: 'chat', id: 'm', from: 'a', text: 'x', ts: 1,
    pad: 'A'.repeat(core.MAX_MESSAGE_LEN)
  };
  assert.ok(JSON.stringify(message).length > core.MAX_MESSAGE_LEN);
  assert.equal(core.parseMessage(JSON.stringify(message)), null);
});

test('parseMessage rejects non-finite chat timestamps', () => {
  assert.equal(core.parseMessage('{"type":"chat","id":"m","from":"a","text":"x","ts":1e999}'), null);
  assert.equal(core.parseMessage('{"type":"chat","id":"m","from":"a","text":"x","ts":-1e999}'), null);
});

test('parseMessage caps tree viewer counts at the maximum conforming tree size', () => {
  assert.equal(core.MAX_TREE_VIEWERS, 2015538);
  assert.equal(core.MAX_TREE_VIEWERS, core.maxViewers(6, 8));
  const stateAtCap = { type: 'state', subtree: core.MAX_TREE_VIEWERS };
  const audienceAtCap = { type: 'audience', total: core.MAX_TREE_VIEWERS };
  assert.deepEqual(core.parseMessage(JSON.stringify(stateAtCap)), stateAtCap);
  assert.deepEqual(core.parseMessage(JSON.stringify(audienceAtCap)), audienceAtCap);

  const huge = Number.MAX_SAFE_INTEGER;
  const cases = [
    { type: 'state', subtree: core.MAX_TREE_VIEWERS + 1 },
    { type: 'state', subtree: huge },
    { type: 'audience', total: core.MAX_TREE_VIEWERS + 1 },
    { type: 'audience', total: huge }
  ];
  for (const message of cases) {
    assert.equal(core.parseMessage(JSON.stringify(message)), null, JSON.stringify(message));
  }
});

test('parseMessage rejects negative chat timestamps and accepts zero', () => {
  const zeroTs = { type: 'chat', id: 'm', from: 'a', text: 'x', ts: 0 };
  assert.deepEqual(core.parseMessage(JSON.stringify(zeroTs)), zeroTs);
  assert.equal(core.parseMessage(JSON.stringify(Object.assign({}, zeroTs, { ts: -1 }))), null);
});

// ---------- storage guard ----------
// localStorage can throw (blocked storage, private mode, strict file://
// policies). The UI script reads it at startup; an unguarded throw there
// would kill the whole UI before anything renders.
test('UI storage helpers survive a throwing localStorage', () => {
  const uiStart = html.indexOf('<script>', html.indexOf(endMark));
  const uiEnd = html.indexOf('</script>', uiStart);
  assert.ok(uiStart >= 0 && uiEnd > uiStart, 'UI script block must exist');
  const ui = html.slice(uiStart, uiEnd);
  const getFn = ui.match(/function storageGet\(key\) \{[^\n]*\}/);
  const setFn = ui.match(/function storageSet\(key, value\) \{[^\n]*\}/);
  assert.ok(getFn && setFn, 'UI script must define storageGet/storageSet helpers');
  const ctx = {
    localStorage: {
      getItem() { throw new Error('blocked'); },
      setItem() { throw new Error('blocked'); }
    }
  };
  vm.createContext(ctx);
  vm.runInContext(getFn[0] + '\n' + setFn[0] + '\nthis.g = storageGet("nagare.lang"); storageSet("nagare.lang", "en");', ctx);
  assert.equal(ctx.g, null);
});

test('UI script has no unguarded localStorage access', () => {
  const uiStart = html.indexOf('<script>', html.indexOf(endMark));
  const uiEnd = html.indexOf('</script>', uiStart);
  let ui = html.slice(uiStart, uiEnd);
  // Strip the guarded sites: the two helpers, the settings load try block
  // and saveSettings (both already wrap their accesses in try/catch).
  ui = ui.replace(/function storageGet\(key\) \{[^\n]*\}/, '');
  ui = ui.replace(/function storageSet\(key, value\) \{[^\n]*\}/, '');
  ui = ui.replace(/try \{\n    var saved = JSON\.parse\(localStorage[\s\S]*?catch \(e\) \{ \/\* ignore \*\/ \}/, '');
  ui = ui.replace(/function saveSettings\(\) \{[^\n]*\}/, '');
  assert.ok(!ui.includes('localStorage.'), 'every localStorage access in the UI script must be guarded');
});

// ---------- settings save path ----------
// The settings UI input handler assigns raw field values to `settings`
// directly, and api.setName did the same. Every mutation funnels through
// saveSettings, so that is where the sanitize is unified: without it the
// unbounded values persist (and drive iceConfig) until the load-time
// sanitize on the next reload.
function saveSettingsHarness() {
  const uiStart = html.indexOf('<script>', html.indexOf(endMark));
  const uiEnd = html.indexOf('</script>', uiStart);
  assert.ok(uiStart >= 0 && uiEnd > uiStart, 'UI script block must exist');
  const ui = html.slice(uiStart, uiEnd);
  const defStunDecl = ui.match(/var DEF_STUN = [^\n]*\n/);
  const defaultsDecl = ui.match(/var SETTINGS_DEFAULTS = \{[^}]*\};/);
  const getFn = ui.match(/function storageGet\(key\) \{[^\n]*\}/);
  const loadBlock = ui.match(/try \{\n    var parsed = JSON\.parse\(storageGet\('nagare\.settings'\) \|\| 'null'\);\n    settings = core\.sanitizeSettings\(parsed, SETTINGS_DEFAULTS\);\n  \} catch \(e\) \{ \/\* ignore \*\/ \}/);
  const saveFn = ui.match(/function saveSettings\(\) \{[^\n]*\}/);
  assert.ok(defStunDecl && defaultsDecl, 'UI script must define SETTINGS_DEFAULTS');
  assert.ok(getFn && loadBlock, 'UI script must define the settings load path');
  assert.ok(saveFn, 'UI script must define saveSettings');
  const writes = [];
  const backing = new Map();
  const ctx = {
    core,
    localStorage: {
      getItem(key) { return backing.has(key) ? backing.get(key) : null; },
      setItem(key, value) { backing.set(key, String(value)); }
    },
    storageSet(key, value) { writes.push([key, value]); backing.set(key, String(value)); },
    settings: null
  };
  vm.createContext(ctx);
  vm.runInContext(defStunDecl[0] + defaultsDecl[0] + '\n' + getFn[0] + '\n' + saveFn[0], ctx);
  return {
    ctx,
    writes,
    backing,
    loadSettings() { vm.runInContext(loadBlock[0], ctx); }
  };
}

test('UI saveSettings bounds raw values assigned through the UI paths before persisting', () => {
  const { ctx, writes } = saveSettingsHarness();
  ctx.settings = {
    name: 'x'.repeat(5000),
    stun: Array.from({ length: 5000 }, (_, i) => 'stun:s' + i + '.example.com:19302').join('\n'),
    turnUrl: 'turn:' + 'u'.repeat(5000),
    turnUser: 'u'.repeat(5000),
    turnPass: 'p'.repeat(5000),
    maxChildren: 999,
    maxDepth: -3
  };
  vm.runInContext('saveSettings()', ctx);
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], 'nagare.settings');
  const saved = JSON.parse(writes[0][1]);
  assert.equal(saved.name.length, core.MAX_PEER_NAME_LEN);
  assert.equal(saved.stun.split('\n').length, core.MAX_ICE_SERVER_COUNT);
  assert.ok(saved.stun.split('\n').every(line => line.length <= core.MAX_ICE_SERVER_URL_LEN));
  assert.equal(saved.turnUrl.length, core.MAX_ICE_SERVER_URL_LEN);
  assert.equal(saved.turnUser.length, core.MAX_TURN_CREDENTIAL_LEN);
  assert.equal(saved.turnPass.length, core.MAX_TURN_CREDENTIAL_LEN);
  assert.equal(saved.maxChildren, 6);
  assert.equal(saved.maxDepth, 1);
  // The in-memory object is replaced by the sanitized copy too, so the
  // values iceConfig and myName consume are bounded in the same session,
  // not just after a reload.
  assert.deepEqual(ctx.settings, saved);
});

test('UI saveSettings defaults non-string fields and leaves conforming values unchanged', () => {
  const { ctx, writes } = saveSettingsHarness();
  ctx.settings = {
    name: 42,
    stun: 'stun:a.example.com:19302\nstun:b.example.com:19302',
    turnUrl: 'turn:t.example.com:3478',
    turnUser: 'user',
    turnPass: 'secret',
    maxChildren: 3,
    maxDepth: 4
  };
  vm.runInContext('saveSettings()', ctx);
  const saved = JSON.parse(writes[0][1]);
  assert.equal(saved.name, '');
  assert.equal(saved.stun, 'stun:a.example.com:19302\nstun:b.example.com:19302');
  assert.equal(saved.turnUrl, 'turn:t.example.com:3478');
  assert.equal(saved.turnUser, 'user');
  assert.equal(saved.turnPass, 'secret');
  assert.equal(saved.maxChildren, 3);
  assert.equal(saved.maxDepth, 4);
});

test('UI settings load-save-reload round-trip drops unknown keys and preserves known keys', () => {
  const { ctx, writes, backing, loadSettings } = saveSettingsHarness();
  backing.set('nagare.settings', JSON.stringify({
    name: 'Alice',
    stun: 'stun:stun.example.com:3478',
    turnUrl: 'turn:turn.example.com:3478',
    turnUser: 'user',
    turnPass: 'pass',
    maxChildren: 4,
    maxDepth: 5,
    unexpectedKey: 'must-not-survive',
    nestedUnexpected: { enabled: true }
  }));
  const allowedKeys = Object.keys(settingsDefaults()).sort();
  const expected = {
    name: 'Alice',
    stun: 'stun:stun.example.com:3478',
    turnUrl: 'turn:turn.example.com:3478',
    turnUser: 'user',
    turnPass: 'pass',
    maxChildren: 4,
    maxDepth: 5
  };

  loadSettings();
  assert.deepEqual(Object.keys(ctx.settings).sort(), allowedKeys);
  assert.deepEqual(ctx.settings, expected);

  vm.runInContext('saveSettings()', ctx);
  assert.equal(writes.length, 1);
  const persisted = JSON.parse(writes[0][1]);
  assert.deepEqual(Object.keys(persisted).sort(), allowedKeys);
  assert.deepEqual(persisted, expected);

  ctx.settings = null;
  loadSettings();
  assert.deepEqual(Object.keys(ctx.settings).sort(), allowedKeys);
  assert.deepEqual(ctx.settings, expected);
});

// ---------- signal produce / apply bounds ----------
// decodeSignal enforces MAX_ICE_CANDIDATES and MAX_CANDIDATE_LEN on the
// codes it accepts. The producing side (collectCandidates) and the
// applying side (applyRemoteIce) live in the UI script; these tests run
// the exact shipped functions so a self-generated code always satisfies
// the same contract, and one unusable candidate cannot drop the rest.
function uiFunction(name) {
  const uiStart = html.indexOf('<script>', html.indexOf(endMark));
  const uiEnd = html.indexOf('</script>', uiStart);
  assert.ok(uiStart >= 0 && uiEnd > uiStart, 'UI script block must exist');
  const ui = html.slice(uiStart, uiEnd);
  const m = ui.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n  \\}\\n'));
  assert.ok(m, 'UI script must define ' + name);
  return m[0];
}

test('UI collectCandidates stops at the limits decodeSignal enforces', () => {
  const ctx = { core };
  vm.createContext(ctx);
  vm.runInContext(uiFunction('collectCandidates'), ctx);
  const session = { pc: {}, candidates: [], candSet: new Set() };
  ctx.collectCandidates(session);
  const fire = c => session.pc.onicecandidate({ candidate: c });
  for (let i = 0; i < core.MAX_ICE_CANDIDATES + 6; i++) {
    fire({ candidate: 'candidate:' + i + ' 1 udp 2113937151 10.0.0.' + (i % 250) + ' ' + (40000 + i) + ' typ host generation 0', sdpMid: i === 0 ? 'x'.repeat(core.MAX_CANDIDATE_LEN + 1) : '0', sdpMLineIndex: 0 });
  }
  // A duplicate of a collected candidate and an over-long candidate are
  // never collected either.
  fire({ candidate: session.candidates[0].candidate, sdpMid: '0', sdpMLineIndex: 0 });
  fire({ candidate: 'candidate:' + 'x'.repeat(core.MAX_CANDIDATE_LEN + 1), sdpMid: '0', sdpMLineIndex: 0 });
  assert.equal(session.candidates.length, core.MAX_ICE_CANDIDATES);
  assert.ok(session.candidates.every(c => c.candidate.length <= core.MAX_CANDIDATE_LEN));
  assert.ok(session.candidates.every(c => typeof c.sdpMid !== 'string' || c.sdpMid.length <= core.MAX_CANDIDATE_LEN));
  // A payload built from what was gathered passes the product's own
  // validation: the failure this guards against was a self-generated
  // code rejected as payload-invalid on the peer's screen.
  const v = core.validateSignalPayload({
    v: 1, kind: 'offer', sdp: sampleSdp(1), ice: session.candidates,
    meta: { role: 'origin', depth: 1, name: 'x' }
  });
  assert.ok(v.ok);
});

test('UI applyRemoteIce skips unusable candidates instead of dropping the rest', async () => {
  const applied = [];
  const ctx = {
    RTCIceCandidate: function (c) {
      if (c.candidate.indexOf('ctor-bad') >= 0) throw new TypeError('cannot construct');
      this.candidate = c.candidate;
    }
  };
  vm.createContext(ctx);
  vm.runInContext(uiFunction('applyRemoteIce'), ctx);
  const session = {
    pc: {
      addIceCandidate(c) {
        if (c.candidate.indexOf('add-bad') >= 0) return Promise.reject(new Error('unusable'));
        applied.push(c.candidate);
        return Promise.resolve();
      }
    }
  };
  await ctx.applyRemoteIce(session, [
    { candidate: 'candidate:ok-1' },
    { candidate: 'candidate:ctor-bad' },
    { candidate: 'candidate:add-bad' },
    { candidate: 'candidate:ok-2' }
  ]);
  assert.deepEqual(applied, ['candidate:ok-1', 'candidate:ok-2']);
});

// ---------- chat retention bounds ----------
// parseMessage caps each chat message, but the kept log (data + DOM) and
// the dedup id set are session-lifetime state fed by peers: without
// aggregate bounds, one chatty peer grows page memory and the DOM for
// as long as the stream runs (and every relay re-broadcasts the flood).
test('chat retention limit constants are exposed and sane', () => {
  assert.ok(Number.isInteger(core.MAX_CHAT_LOG_ENTRIES) && core.MAX_CHAT_LOG_ENTRIES > 0);
  assert.ok(Number.isInteger(core.MAX_CHAT_SEEN_IDS) && core.MAX_CHAT_SEEN_IDS >= core.MAX_CHAT_LOG_ENTRIES);
});

function chatHarness() {
  function makeEl() {
    return {
      children: [], className: '', textContent: '', scrollTop: 0, scrollHeight: 1,
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
      get firstChild() { return this.children[0] || null; }
    };
  }
  const logEl = makeEl();
  const ctx = {
    core,
    chatLogData: [],
    seenChat: new Set(),
    document: { createElement: () => makeEl(), createTextNode: t => ({ text: t }) },
    $: id => (id === 'chatLog' ? logEl : makeEl())
  };
  vm.createContext(ctx);
  return { ctx, logEl };
}

test('UI appendChat keeps only the newest MAX_CHAT_LOG_ENTRIES in data and DOM', () => {
  const { ctx, logEl } = chatHarness();
  vm.runInContext(uiFunction('appendChat'), ctx);
  const total = core.MAX_CHAT_LOG_ENTRIES + 25;
  for (let i = 0; i < total; i++) ctx.appendChat({ from: 'peer', text: 'msg-' + i, ts: i }, false);
  assert.equal(ctx.chatLogData.length, core.MAX_CHAT_LOG_ENTRIES);
  assert.equal(logEl.children.length, core.MAX_CHAT_LOG_ENTRIES);
  assert.equal(ctx.chatLogData[0].text, 'msg-25');
  assert.equal(ctx.chatLogData[ctx.chatLogData.length - 1].text, 'msg-' + (total - 1));
});

test('UI rememberChatId forgets the oldest ids past MAX_CHAT_SEEN_IDS', () => {
  const { ctx } = chatHarness();
  vm.runInContext(uiFunction('rememberChatId'), ctx);
  const total = core.MAX_CHAT_SEEN_IDS + 10;
  for (let i = 0; i < total; i++) ctx.rememberChatId('id-' + i);
  assert.equal(ctx.seenChat.size, core.MAX_CHAT_SEEN_IDS);
  assert.ok(!ctx.seenChat.has('id-9'));
  assert.ok(ctx.seenChat.has('id-10'));
  assert.ok(ctx.seenChat.has('id-' + (total - 1)));
  // Re-remembering a known id does not grow the set.
  ctx.rememberChatId('id-' + (total - 1));
  assert.equal(ctx.seenChat.size, core.MAX_CHAT_SEEN_IDS);
});

function doSendChatHarness() {
  const calls = { append: [], broadcast: [], remember: [], log: [] };
  const ctx = {
    core,
    chatSeq: 0,
    myName: () => 'sender',
    rememberChatId: id => calls.remember.push(id),
    appendChat: (m, mine) => calls.append.push([m, mine]),
    broadcastDc: (m, except) => { calls.broadcast.push([m, except]); return 1; },
    logEvent: (text, cls) => calls.log.push([text, cls]),
    t: key => key
  };
  vm.createContext(ctx);
  vm.runInContext(uiFunction('doSendChat'), ctx);
  return { ctx, calls };
}

test('UI doSendChat refuses overlong chat before append or broadcast', () => {
  const { ctx, calls } = doSendChatHarness();
  const result = ctx.doSendChat('x'.repeat(core.MAX_CHAT_LEN + 1));
  assert.equal(result, false);
  assert.deepEqual(calls.append, []);
  assert.deepEqual(calls.broadcast, []);
  assert.deepEqual(calls.remember, []);
  assert.deepEqual(calls.log, [['chatTooLong', 'err']]);
});

test('UI doSendChat still sends a message exactly at the chat length limit', () => {
  const { ctx, calls } = doSendChatHarness();
  const text = 'x'.repeat(core.MAX_CHAT_LEN);
  const result = ctx.doSendChat(text);
  assert.equal(result, true);
  assert.equal(calls.append.length, 1);
  assert.equal(calls.broadcast.length, 1);
  assert.equal(calls.append[0][0].text, text);
  assert.deepEqual(core.parseMessage(JSON.stringify(calls.broadcast[0][0])), calls.broadcast[0][0]);
  assert.deepEqual(calls.log, []);
});

// ---------- event log retention bound ----------
// logEvent appends one div per event with no backing data array, so the
// DOM children are the only retention; without a bound they grow for the
// whole session lifetime like the chat log did before it was capped.
test('event log retention limit constant is exposed and sane', () => {
  assert.ok(Number.isInteger(core.MAX_EVENT_LOG_ENTRIES) && core.MAX_EVENT_LOG_ENTRIES > 0);
});

test('UI logEvent keeps only the newest MAX_EVENT_LOG_ENTRIES in the DOM', () => {
  function makeEl() {
    return {
      children: [], className: '', textContent: '', scrollTop: 0, scrollHeight: 1,
      appendChild(c) { this.children.push(c); return c; },
      removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); return c; },
      get firstChild() { return this.children[0] || null; }
    };
  }
  const logEl = makeEl();
  const ctx = {
    core,
    document: { createElement: () => makeEl() },
    $: id => (id === 'eventLog' ? logEl : makeEl())
  };
  vm.createContext(ctx);
  vm.runInContext(uiFunction('logEvent'), ctx);
  const total = core.MAX_EVENT_LOG_ENTRIES + 25;
  for (let i = 0; i < total; i++) ctx.logEvent('evt-' + i);
  assert.equal(logEl.children.length, core.MAX_EVENT_LOG_ENTRIES);
  assert.ok(logEl.children[0].textContent.indexOf('evt-25') >= 0);
  assert.ok(logEl.children[logEl.children.length - 1].textContent.indexOf('evt-' + (total - 1)) >= 0);
});

// ---------- quality presets ----------
test('quality presets are internally consistent', () => {
  for (const [name, q] of Object.entries(core.QUALITY)) {
    assert.ok(q.videoKbps >= 0, name);
    if (name !== 'audio') {
      assert.ok(q.width > 0 && q.height > 0 && q.frameRate > 0, name);
    }
  }
  assert.ok(core.QUALITY['720p'].videoKbps < core.QUALITY['1080p'].videoKbps);
});

function closeSessionHarness() {
  const ctx = {
    downstream: new Map(),
    upstream: null,
    refreshCount: 0,
    clearTimeout,
    refreshAll() {}
  };
  vm.createContext(ctx);
  vm.runInContext(uiFunction('closeSession'), ctx);
  return ctx;
}

function closeTestSession(id, dir, panel) {
  return {
    id, dir, panel, dc: null, pc: null, connectTimer: null, graceTimer: null,
    fsm: {
      state: 'connected',
      reason: null,
      transition(state, reason) {
        this.state = state;
        if (reason !== undefined) this.reason = reason;
        return true;
      }
    }
  };
}

test('UI closeSession removes only the closed downstream session from panel sessions', () => {
  const ctx = closeSessionHarness();
  const panel = { sessions: [], pending: null };
  const keep = closeTestSession(1, 'down', panel);
  const closing = closeTestSession(2, 'down', panel);
  keep.fsm.state = 'failed';
  keep.fsm.reason = 'peer-lost';
  panel.sessions.push(keep, closing);
  panel.pending = closing;

  ctx.closeSession(closing);

  assert.equal(closing.fsm.state, 'closed');
  assert.equal(panel.sessions.length, 1);
  assert.equal(panel.sessions[0], keep);
  assert.equal(panel.pending, null);
});

test('UI closeSession keeps panel sessions bounded across repeated create-close cycles', () => {
  const ctx = closeSessionHarness();
  const panel = { sessions: [], pending: null };
  const keep = closeTestSession(1, 'down', panel);
  panel.sessions.push(keep);

  for (let i = 0; i < 10; i++) {
    const closing = closeTestSession(10 + i, 'down', panel);
    panel.sessions.push(closing);
    ctx.closeSession(closing);
  }

  assert.equal(panel.sessions.length, 1);
  assert.equal(panel.sessions[0], keep);
});

test('UI closeSession accepts an upstream session without a panel', () => {
  const ctx = closeSessionHarness();
  const session = closeTestSession(1, 'up', null);
  ctx.upstream = session;

  assert.doesNotThrow(() => ctx.closeSession(session));
  assert.equal(session.fsm.state, 'closed');
  assert.equal(ctx.upstream, null);
});
