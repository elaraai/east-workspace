/**
 * Copyright (c) 2025 Elara AI Pty Ltd
 * Licensed under BSL 1.1. See LICENSE for details.
 */

import { it } from 'node:test';
import assert from 'node:assert/strict';
import { RACK_GPU_FEATURES, RACK_OBJECT_KEY_BYTES, RACK_PHASE_MARKS, RACK_REASON_CODES, describeRackPhases, describeRackReason, leaseFits, leaseFitsRack, leaseReserve,
  rackEverHolds, rackGivesGpu, readRackLeaseObjectKey, readRackLeaseResources, readRackLeaseScope, readRackPhases, readRackReason, readRackRetries,
  writeRackLeaseObjectKey } from './task-envelope.js';
import { RACK_C_DATASCIENCE_GPU, RACK_SCOPES_ENDED_MAX, readRackScopesEnded, readRackWaiting } from './rack-json.js';

it('reads a result\'s reason for the fields it knows, keeps a code of a later release, and leaves out what it cannot read, refusing nothing', () => {
  assert.equal(readRackReason(undefined), undefined);
  assert.deepEqual(readRackReason({ code: 'outgrew-cap', capBytes: 3_328_599_654, peakBytes: 3_328_599_654, later: { anything: true } }),
    { code: 'outgrew-cap', capBytes: 3_328_599_654, peakBytes: 3_328_599_654 });
  assert.deepEqual(readRackReason({ code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' }), { code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' });
  // A code this build does not know is still a reason: a rack's fault it cannot name.
  assert.deepEqual(readRackReason({ code: 'thermal-shutdown', detail: 'node 3' }), { code: 'thermal-shutdown', detail: 'node 3' });
  assert.equal(readRackReason({ code: 'guest-crashed', detail: 'x'.repeat(2000) })!.detail!.length, 500, 'a run prints a line, not a log');
  // No code this build can print: no reason.
  for (const none of ['because', null, [], {}, { code: 7 }, { code: 'Not A Code' }, { code: 'task_error' }]) {
    assert.equal(readRackReason(none), undefined, JSON.stringify(none));
  }
  // A field of another kind is left out, and the reason kept.
  assert.deepEqual(readRackReason({ code: 'outgrew-cap', capBytes: -1, peakBytes: 1.5 }), { code: 'outgrew-cap' });
  assert.deepEqual(readRackReason({ code: 'source-unreachable', ms: '120000' }), { code: 'source-unreachable' });
  assert.deepEqual(readRackReason({ code: 'guest-crashed', detail: 7, cause: 'its VM exited' }), { code: 'guest-crashed', cause: 'its VM exited' });
  assert.deepEqual([...RACK_REASON_CODES].sort(), ['environment-failed', 'guest-boot-failed', 'guest-crashed', 'input-transfer-failed', 'memory-limit-exceeded', 'no-room',
    'outgrew-cap', 'output-transfer-failed', 'rack-failed', 'rack-stopping', 'requeued-pressure', 'source-unreachable', 'task-error', 'tier-image-failed', 'work-disk-full']);
  // Each is a word a reason's reader keeps, and a code it does not know is kept as it is read
  for (const code of [...RACK_REASON_CODES, 'a-later-release-s-word']) assert.deepEqual(readRackReason({ code, detail: 'why' }), { code, detail: 'why' });
});

it('says a reason as a run prints it: its code, and the words it carries', () => {
  assert.equal(describeRackReason({ code: 'input-transfer-failed', attempts: 5, cause: 'connection reset' }), 'input-transfer-failed: connection reset');
  assert.equal(describeRackReason({ code: 'guest-crashed', detail: 'the VM exited 137' }), 'guest-crashed: the VM exited 137');
  assert.equal(describeRackReason({ code: 'task-error' }), 'task-error');
  assert.equal(describeRackReason({ code: 'outgrew-cap', capBytes: 1024, peakBytes: 1024 }), 'outgrew-cap', 'a size is for its reader to format');
});

it('reads the retries a result lists, keeps a kind of transfer a later release names, and leaves out a retry it cannot read, refusing nothing', () => {
  assert.deepEqual(readRackRetries(undefined), []);
  const retry = { transfer: 'input', attempt: 2, of: 5, cause: 'connection reset' };
  assert.deepEqual(readRackRetries([retry, { ...retry, transfer: 'output', attempt: 3, later: true }]), [retry, { ...retry, transfer: 'output', attempt: 3 }]);
  assert.deepEqual(readRackRetries([{ ...retry, transfer: 'layer' }]), [{ ...retry, transfer: 'layer' }], 'a kind a later release names');
  assert.deepEqual(readRackRetries('twice'), []);
  assert.deepEqual(readRackRetries([7, { ...retry, transfer: 'Sideways' }, { ...retry, attempt: 0 }, { ...retry, of: 1.5 }, { ...retry, cause: 7 }, retry]), [retry],
    'each retry it cannot read is left out, and the rest kept');
  assert.equal(readRackRetries(Array.from({ length: 5000 }, () => retry)).length, 4096, 'at most what a lease\'s transfers make');
});

it('reads what a lease asks of a rack, and whether a rack\'s offer holds it', () => {
  const unit = { kind: 'unit', cores: 1, memoryBytes: 3 * 1024 ** 3, gpu: false } as const;
  assert.equal(readRackLeaseResources(undefined), undefined, 'a source that does not size its leases names none');
  assert.deepEqual(readRackLeaseResources({ ...unit, later: true }), unit);
  for (const bad of ['large', null, { ...unit, kind: 'piece' }, { ...unit, cores: 0 }, { ...unit, memoryBytes: 1.5 }, { ...unit, memoryBytes: -1 }, { ...unit, gpu: 1 }]) {
    assert.throws(() => readRackLeaseResources(bad), /a lease/, JSON.stringify(bad));
  }
  assert.equal(leaseFits(unit, { cores: 1, memoryBytes: 3 * 1024 ** 3, gpus: 0 }), true, 'exactly what is offered fits');
  // A lease that reserves less than its cap fits an offer of its reservation, and a rack only whose whole memory holds its cap.
  const reserving = { ...unit, reserveBytes: 2 * 1024 ** 3 };
  assert.equal(leaseFits(reserving, { cores: 1, memoryBytes: 2 * 1024 ** 3, gpus: 0 }), true, 'an offer of its reservation');
  assert.equal(leaseFits(reserving, { cores: 1, memoryBytes: 2 * 1024 ** 3 - 1, gpus: 0 }), false, 'a byte short of its reservation');
  assert.equal(leaseFitsRack(reserving, { cores: 1, memoryBytes: 2 * 1024 ** 3, gpus: 0 }), false, 'a rack whose memory is short of its cap');
  assert.equal(leaseFitsRack(reserving, { cores: 1, memoryBytes: 3 * 1024 ** 3, gpus: 0 }), true);
  assert.equal(leaseReserve(reserving), 2 * 1024 ** 3);
  assert.equal(leaseReserve(unit), 3 * 1024 ** 3, 'a lease that reserves nothing less reserves its cap');
  assert.deepEqual(readRackLeaseResources({ ...reserving, later: true }), reserving);
  for (const bad of [0, 1.5, -1, 3 * 1024 ** 3 + 1, '1']) {
    assert.throws(() => readRackLeaseResources({ ...unit, reserveBytes: bad }), /a lease reserves a whole number of bytes/, String(bad));
  }
  assert.equal(leaseFits(unit, { cores: 0, memoryBytes: 2 ** 40, gpus: 4 }), false, 'no core');
  assert.equal(leaseFits(unit, { cores: 8, memoryBytes: 3 * 1024 ** 3 - 1, gpus: 0 }), false, 'a byte short of its cap');
  assert.equal(leaseFits({ ...unit, gpu: true }, { cores: 8, memoryBytes: 2 ** 40, gpus: 0 }), false, 'no GPU');
  assert.equal(leaseFits({ ...unit, gpu: true }, { cores: 8, memoryBytes: 2 ** 40, gpus: 1 }), true);
  assert.deepEqual(readRackWaiting('{"cores":1,"memoryBytes":34359738368,"gpus":0,"ms":12000,"later":1}'), { cores: 1, memoryBytes: 34359738368, gpus: 0, ms: 12000 });
  assert.equal(readRackWaiting(null), undefined);
  assert.equal(readRackWaiting('not json'), undefined);
});

it('gives GPU work of a tier that names a feature only to a rack that names it, by the one rule a source grants by and a run places by', () => {
  assert.equal(RACK_C_DATASCIENCE_GPU, 'c-datascience-gpu', 'the word racks name');
  assert.deepEqual([...RACK_GPU_FEATURES], [['c-datascience', 'c-datascience-gpu']], 'py-datascience names none');
  assert.equal(rackGivesGpu('c-datascience', []), false);
  assert.equal(rackGivesGpu('c-datascience', ['resources', RACK_C_DATASCIENCE_GPU]), true);
  for (const tier of ['py-datascience', 'node', 'c', 'constructor', '__proto__']) assert.equal(rackGivesGpu(tier, []), true, tier);
  const gpu = { kind: 'task', cores: 2, memoryBytes: 4 * 1024 ** 3, gpu: true } as const;
  const all = { cores: 8, memoryBytes: 64 * 1024 ** 3, gpus: 1 };
  // A rack with a GPU that does not name the feature never holds it, by its resources or its slots
  assert.equal(rackEverHolds(gpu, all, 'c-datascience', ['resources']), false);
  assert.equal(rackEverHolds(gpu, undefined, 'c-datascience', []), false);
  assert.equal(rackEverHolds(gpu, all, 'c-datascience', ['resources', RACK_C_DATASCIENCE_GPU]), true);
  assert.equal(rackEverHolds(gpu, undefined, 'c-datascience', [RACK_C_DATASCIENCE_GPU]), true);
  // The feature gives no GPU a rack does not have
  assert.equal(rackEverHolds(gpu, { ...all, gpus: 0 }, 'c-datascience', ['resources', RACK_C_DATASCIENCE_GPU]), false);
  // Work that asks for none, and py-datascience's GPU work, ask no feature
  assert.equal(rackEverHolds({ ...gpu, gpu: false }, all, 'c-datascience', ['resources']), true);
  assert.equal(rackEverHolds(gpu, all, 'py-datascience', ['resources']), true);
});

it('reads a result\'s phases for the marks and counts it knows, keeps a mark of a later release, and leaves out what it cannot read, refusing nothing (#1723)', () => {
  const marks = Object.fromEntries(RACK_PHASE_MARKS.map((mark, i) => [mark, i * 1_000]));
  const phases = { marks, fetchedBytes: 903, fetchMs: 260_000, cachedBytes: 0, sentBytes: 4 };
  assert.deepEqual(readRackPhases(JSON.parse(JSON.stringify(phases))), phases);
  // As a wire's JSON reads: `__proto__` an entry of its own
  assert.deepEqual(readRackPhases(JSON.parse('{"marks": {"admitted": 5, "warmed-up": 7, "Booted": 9, "__proto__": 1, "booted": -1, "runner-started": 1.5, '
    + '"runner-ended": "9"}, "fetchedBytes": 10, "fetchMs": -1, "cachedBytes": 1152921504606846976, "sentBytes": "4", "later": true}')),
  { marks: { 'admitted': 5, 'warmed-up': 7 }, fetchedBytes: 10 });
  assert.equal(Object.keys(readRackPhases({ marks: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`mark-${i}`, i])) })!.marks).length, 32);
  // Marks that do not read take no place of those after them that do, and no more entries than a bound are looked at
  const unread = Array.from({ length: 40 }, (_, i) => [`Bad-${i}`, i] as const);
  assert.deepEqual(readRackPhases({ marks: Object.fromEntries([...unread, ['admitted', 0], ['booted', 3_000]]) })?.marks, { 'admitted': 0, 'booted': 3_000 });
  const flood = Array.from({ length: 10_000 }, (_, i) => [`Bad-${i}`, i] as const);
  assert.equal(readRackPhases({ marks: Object.fromEntries([...flood, ['admitted', 0]]) }), undefined, 'past the bound, nothing more is read');
  // A rack from before them says none, and one that says nothing that reads says none
  for (const none of [undefined, null, 'phases', [], {}, { marks: [] }, { marks: { booted: 'soon' } }]) {
    assert.equal(readRackPhases(none), undefined, JSON.stringify(none));
  }
  assert.deepEqual(readRackPhases({ sentBytes: 0 }), { marks: {}, sentBytes: 0 });
});

it('says where a lease\'s time went as a run prints it, leaving out what its rack did not say (#1723)', () => {
  const MB = 1024 ** 2;
  const phases = { marks: { 'admitted': 0, 'booted': 3_000, 'runner-started': 3_200, 'runner-ended': 22_200, 'outputs-sent': 23_200 },
    fetchedBytes: 903 * MB, fetchMs: 260_000, cachedBytes: 0, sentBytes: 4 * MB };
  assert.equal(describeRackPhases(phases, 12_000), 'granted +12 s · fetched 903 MB (0 B cached) 260 s · booted 3 s · ran 19 s · sent 4 MB 1 s');
  // Its caller did not measure the grant; tenths of a second under ten; a wait for room the rack said
  assert.equal(describeRackPhases({ marks: { 'admitted': 2_400, 'booted': 2_650, 'runner-started': 2_700, 'runner-ended': 2_830 }, cachedBytes: 1536 }),
    'admitted +2.4 s · fetched 0 B (1.5 KB cached) · booted 0.3 s · ran 0.1 s');
  assert.equal(describeRackPhases({ marks: {} }, 400), 'granted +0.4 s');
  assert.equal(describeRackPhases({ marks: {} }), '', 'nothing to say');
  assert.equal(describeRackPhases({ marks: { 'outputs-sent': 5 }, sentBytes: 2 * 1024 ** 3 }, undefined, (bytes) => `${bytes} bytes`), 'sent 2147483648 bytes',
    'a size as its caller prints one');
});

it('reads a lease\'s split scope and a heartbeat answer\'s ended scopes for what it knows, refusing nothing', () => {
  const id = '0193b1c2-7f00-7abc-8def-0123456789ab';
  assert.deepEqual(readRackLeaseScope({ id, feeds: true, later: 1 }), { id, feeds: true });
  assert.deepEqual(readRackLeaseScope({ id: 'a', feeds: false }), { id: 'a', feeds: false });
  // A scope that does not read is none: the lease is the same work without it
  for (const none of [undefined, null, id, [], {}, { id }, { feeds: true }, { id, feeds: 'yes' }, { id: '', feeds: true }, { id: '-a', feeds: true },
    { id: 'a/b', feeds: true }, { id: 'x'.repeat(65), feeds: true }, { id: 7, feeds: true }]) {
    assert.equal(readRackLeaseScope(none), undefined, JSON.stringify(none));
  }
  assert.deepEqual(readRackScopesEnded(JSON.stringify([id, 7, 'a/b', 'b'])), [id, 'b']);
  for (const none of [null, 'not json', '{"id":"a"}', '"a"']) assert.deepEqual(readRackScopesEnded(none), [], String(none));
  assert.equal(readRackScopesEnded(JSON.stringify(Array.from({ length: 2000 }, (_, i) => `s${i}`))).length, RACK_SCOPES_ENDED_MAX);
});

it('writes a repository\'s object key as one text of base64url, and reads only that text back, refusing nothing', () => {
  // Keys made here, of bytes anyone can read: a test holds no secret
  const key = Uint8Array.from({ length: RACK_OBJECT_KEY_BYTES }, (_, i) => i * 7);
  const text = writeRackLeaseObjectKey(key);
  assert.match(text, /^[A-Za-z0-9_-]{43}$/, 'base64url of 32 bytes, with no padding');
  assert.deepEqual(readRackLeaseObjectKey(text), key);
  // A key at an offset of a larger buffer is its own bytes
  const within = new Uint8Array(RACK_OBJECT_KEY_BYTES + 8).fill(255);
  within.set(key, 4);
  assert.equal(writeRackLeaseObjectKey(within.subarray(4, 4 + RACK_OBJECT_KEY_BYTES)), text);
  for (const size of [0, 31, 33]) assert.throws(() => writeRackLeaseObjectKey(new Uint8Array(size)), /32 bytes/, String(size));
  // A key that does not read is none: the lease is the same work without it
  const bytes = (size: number) => Buffer.from(Uint8Array.from({ length: size }, (_, i) => i)).toString('base64url');
  // The last letter of 32 bytes carries two bits no byte holds: set, it names the same bytes, and is not the key's one text
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const unusedBitsSet = text.slice(0, -1) + alphabet[alphabet.indexOf(text.at(-1)!) + 1]!;
  assert.deepEqual(new Uint8Array(Buffer.from(unusedBitsSet, 'base64url')), key, 'the same bytes, another text');
  for (const none of [undefined, null, 7, key, [text], { key: text }, '', bytes(31), bytes(33), `${text}=`, Buffer.from(key).toString('base64'),
    `${text.slice(0, 42)}+`, `${text.slice(0, 42)}/`, ` ${text}`, `${text} `, unusedBitsSet]) {
    assert.equal(readRackLeaseObjectKey(none), undefined, String(none));
  }
});
