import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { Archive } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';

const clock = () => new Date('2026-12-09T10:00:00.000Z');
const code = expected => error => error.code === expected;
let counter = 0;

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'review-handover-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'review.json');
  const archive = new Archive(path);
  const board = new Board(archive, clock);
  seed(board);
  const run = (actor, action, body, id = 'R1') =>
    board.submit(actor, action, id, { request: 'ho-request-' + ++counter, ...body });
  const ingest = items => board.ingest('garden', { request: 'ho-intake-' + ++counter, items });
  const deliver = (actor, body, id = 'R1') =>
    board.deliverHandover(actor, id, { request: 'ho-deliver-' + ++counter, ...body });
  const resolve = (actor, packId, body) =>
    board.resolveHandover(actor, packId, { request: 'ho-resolve-' + ++counter, ...body });
  return { path, board, run, ingest, deliver, resolve };
}

const caption = (id, rev, text = '离线时圈定的内容', start = 0, end = 5000) =>
  ({ id, rev, start, end, text });

test('离线补交进入隔离材料区，不改变案卷证据、版本或办理人', async t => {
  const { board, run, ingest, deliver } = await setup(t);
  ingest([caption('main', 1)]);
  run('ming', 'annotate', { base: 1, choice: [{ id: 'main', rev: 1 }] });
  run('lin', 'claim', { base: 2, note: '夜班接手' });
  const before = board.read('R1');
  const result = deliver('ming', { base: 2, note: '断网前圈的片段', choice: [{ id: 'main', rev: 1 }] });
  assert.equal(result.handover.id, 'H1');
  assert.equal(result.handover.status, 'pending');
  assert.equal(result.handover.by, 'ming');
  assert.equal(result.handover.seq, result.seq);
  assert.deepEqual(result.handover.markers[0], {
    id: 'main', pinned: 1, current: 1, status: 'current',
    snapshot: caption('main', 1),
  });
  const after = board.read('R1');
  assert.equal(after.rev, before.rev);
  assert.equal(after.owner, 'lin');
  assert.deepEqual(after.evidence, before.evidence);
  assert.equal(after.handovers[0].id, 'H1');
  assert.equal(board.queue().items[0].pendingHandovers, 1);
  assert.throws(() => deliver('ming', { base: 3, note: '重复尝试', choice: [] }), code('evidence'));
  assert.throws(() => board.deliverHandover('lin', 'R1', {
    request: 'owner-cannot-' + ++counter, base: 3, note: '自己办理中', choice: [{ id: 'main', rev: 1 }],
  }), code('already-owned'));
});

test('接任者采纳仍可引用的片段，凭证以接任者名义和真实采用版本出具', async t => {
  const { board, run, ingest, deliver, resolve } = await setup(t);
  ingest([caption('main', 1), caption('other', 1, '另一条', 6000, 9000)]);
  run('ming', 'annotate', { base: 1, choice: [{ id: 'main', rev: 1 }] });
  run('lin', 'claim', { base: 2, note: '接手' });
  const pack = deliver('ming', {
    base: 2, note: '两条圈选',
    choice: [{ id: 'main', rev: 1 }, { id: 'other', rev: 1 }],
  }).handover;
  assert.throws(() => resolve('ming', pack.id, { base: 3, decision: 'accept', note: '非办理人' }), code('owner'));
  const accepted = resolve('lin', pack.id, {
    base: 3, decision: 'accept', note: '两条都核对无误',
    choice: [{ id: 'main', rev: 1 }, { id: 'other', rev: 1 }],
  });
  assert.equal(accepted.record.rev, 4);
  assert.deepEqual(accepted.record.evidence.map(item => item.id), ['main', 'other']);
  const event = accepted.record.events.at(-1);
  assert.deepEqual([event.type, event.by, event.source, event.handover, event.origin],
    ['annotate', 'lin', 'handover', 'H1', 'ming']);
  const decision = run('lin', 'decide', { base: 4, outcome: 'hold', note: '接任者结案' });
  assert.equal(decision.record.phase, 'closed');
  const certificate = board.export('R1');
  assert.equal(certificate.decision.by, 'lin');
  assert.deepEqual(certificate.decision.evidence.map(item => item.id), ['main', 'other']);
  const stored = board.read('R1').handovers[0];
  assert.equal(stored.status, 'accepted');
  assert.equal(stored.adoptedCaseRev, 4);
  assert.equal(stored.resolvedBy, 'lin');
});

test('片段在补交后被修订时标记为不可直接引用，只能不采用或重新核对', async t => {
  const { run, ingest, deliver, resolve } = await setup(t);
  ingest([caption('main', 1)]);
  run('ming', 'annotate', { base: 1, choice: [{ id: 'main', rev: 1 }] });
  run('lin', 'claim', { base: 2, note: '接手' });
  const pack = deliver('ming', { base: 2, note: '离线圈选', choice: [{ id: 'main', rev: 1 }] }).handover;
  ingest([caption('main', 2, '恢复后才送到的新版')]);
  assert.throws(() => resolve('lin', pack.id, { base: 3, decision: 'accept', note: '尝试采纳旧版' }),
    code('marker-unusable'));
  const rejected = resolve('lin', pack.id, { base: 3, decision: 'reject', note: '引用已过时，改按新版办理' });
  assert.equal(rejected.handover.status, 'rejected');
  assert.equal(rejected.handover.adoptedCaseRev, null);
  assert.equal(rejected.record.rev, 3);
  assert.equal(rejected.record.evidence[0].rev, 1);
  assert.throws(() => resolve('lin', pack.id, { base: 3, decision: 'reject', note: '重复处理' }),
    code('handover-closed'));
});

test('未收录片段保留来源说明但无法找回内容，状态区分缺失与版本缺位', async t => {
  const { ingest, run, deliver } = await setup(t);
  ingest([caption('main', 2, '只收到第二版')]);
  run('lin', 'claim', { base: 1, note: '接手' });
  const result = deliver('ming', {
    base: 1, note: '含缺失片段',
    choice: [{ id: 'main', rev: 1 }, { id: 'ghost', rev: 1 }],
  });
  const statuses = Object.fromEntries(result.handover.markers.map(item => [item.id, item.status]));
  assert.deepEqual(statuses, { main: 'unavailable', ghost: 'missing' });
  assert.deepEqual(result.handover.markers.map(item => item.snapshot), [null, null]);
});

test('断网期间已送达的操作与恢复后补交按办理序号区分，且补交请求可幂等重放', async t => {
  const { path, board, run, ingest, deliver } = await setup(t);
  ingest([caption('main', 1)]);
  const online = run('ming', 'annotate', { base: 1, choice: [{ id: 'main', rev: 1 }] });
  run('lin', 'claim', { base: 2, note: '接手' });
  const input = { base: 2, note: '恢复连接后补交', choice: [{ id: 'main', rev: 1 }] };
  const first = board.deliverHandover('ming', 'R1', { request: 'offline-pack-one', ...input });
  const replayed = board.deliverHandover('ming', 'R1', { request: 'offline-pack-one', ...input });
  assert.equal(replayed.replayed, true);
  assert.equal(replayed.seq, first.seq);
  assert.equal(replayed.handover.id, first.handover.id);
  assert.ok(first.seq > online.seq);
  assert.throws(() => board.deliverHandover('ming', 'R1', {
    request: 'offline-pack-one', ...input, note: '偷改内容',
  }), code('request-reused'));
  const restarted = new Board(new Archive(path), clock);
  const again = restarted.deliverHandover('ming', 'R1', { request: 'offline-pack-one', ...input });
  assert.equal(again.replayed, true);
  assert.equal(again.handover.id, 'H1');
  assert.equal(restarted.read('R1').handovers[0].seq, first.seq);
});

test('案卷在离线期间继续变动后，处理材料需先刷新基线，避免覆盖接任后的办理', async t => {
  const { run, ingest, deliver, resolve } = await setup(t);
  ingest([caption('main', 1), caption('extra', 1, '接任后新增证据', 6000, 9000)]);
  run('ming', 'annotate', { base: 1, choice: [{ id: 'main', rev: 1 }] });
  run('lin', 'claim', { base: 2, note: '接手' });
  const pack = deliver('ming', { base: 2, note: '离线材料', choice: [{ id: 'main', rev: 1 }] }).handover;
  run('lin', 'annotate', { base: 3, choice: [{ id: 'extra', rev: 1 }] });
  assert.throws(() => resolve('lin', pack.id, { base: 3, decision: 'accept', note: '基线过期' }),
    code('stale-case'));
  const accepted = resolve('lin', pack.id, {
    base: 4, decision: 'accept', note: '刷新后只采纳仍有效部分',
    choice: [{ id: 'main', rev: 1 }],
  });
  assert.equal(accepted.record.rev, 5);
  assert.deepEqual(accepted.record.evidence.map(item => item.id), ['main']);
  assert.equal(accepted.handover.adoptedCaseRev, 5);
});
