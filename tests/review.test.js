import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { Archive, store } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';

const clock = () => new Date('2026-12-09T10:00:00.000Z');
const code = expected => error => error.code === expected;
let counter = 0;

async function setup(t, persist) {
  const directory = await mkdtemp(join(tmpdir(), 'review-unit-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'review.json');
  const archive = new Archive(path, persist);
  const board = new Board(archive, clock);
  const run = (action, body = {}, id = 'R1', actor = 'ming') =>
    board.submit(actor, action, id, { request: 'unit-request-' + ++counter, ...body });
  const create = (fields = {}, actor = 'ming') => run('open', {
    program: 'garden', topic: 'claim', priority: 'routine', note: '核对资料来源', ...fields,
  }, null, actor);
  const ingest = (items, program = 'garden') => board.ingest(program, { request: 'unit-intake-' + ++counter, items });
  const caption = (rev = 1, id = 'main', text = '初次说明') => ({ id, rev, start: 0, end: 7500, text });
  const mark = (base = 1, rev = 1) => run('annotate', { base, choice: [{ id: 'main', rev }] });
  const decide = (base = 2, outcome = 'clarify') => run('decide', { base, outcome, note: '需要明确来源' });
  return { directory, path, archive, board, run, create, ingest, caption, mark, decide };
}

test('队列同时支持关键优先级、节目、责任人和状态筛选', async t => {
  const { board, create, run } = await setup(t);
  create();
  create({ priority: 'urgent', program: 'lights' }, 'lin');
  create({ priority: 'urgent' }, 'lin');
  run('decide', { base: 1, outcome: 'clear', note: '证据不足以处置' });
  assert.deepEqual(board.queue().items.map(item => item.id), ['R2', 'R3', 'R1']);
  assert.deepEqual(board.queue({ phase: 'open', owner: 'lin' }).items.map(item => item.id), ['R2', 'R3']);
  assert.deepEqual(board.queue({ phase: 'closed', program: 'garden' }).items.map(item => item.id), ['R1']);
  assert.equal(board.queue({ program: 'books' }).items.length, 0);
  assert.equal(board.queue().items.at(-1).lastOutcome, 'clear');
});

test('拒绝空处置、无效录入、未知角色与没有历史凭证的下载', async t => {
  const { board, run, create, decide } = await setup(t);
  assert.throws(() => create({ note: '' }), code('text'));
  assert.throws(() => create({ priority: 'outside' }), code('priority'));
  assert.throws(() => create({ topic: 'unlisted' }), code('topic'));
  assert.throws(() => create({}, 'guest'), code('reviewer'));
  assert.throws(() => board.read('R2'), code('case'));
  create();
  assert.throws(() => decide(1), code('missing-evidence'));
  assert.throws(() => board.export('R1'), code('decision'));
  assert.throws(() => run('reopen', { base: 1, note: '复核' }), code('phase'));
  assert.equal(board.queue().seq, 1);
});

test('证据版本变化不移动案卷版本，但正式结论会拒绝旧引用', async t => {
  const { board, create, ingest, caption, mark, decide } = await setup(t);
  ingest([caption()]);
  create();
  mark();
  ingest([caption(2, 'main', '更新说明')]);
  const current = board.read('R1');
  assert.equal(current.rev, 2);
  assert.equal(current.evidence[0].text, '初次说明');
  assert.deepEqual(current.stale, [{ id: 'main', pinned: 1, current: 2 }]);
  assert.equal(board.queue().items[0].staleCount, 1);
  assert.throws(() => decide(), error => error.code === 'stale-evidence' && error.details[0].current === 2);
  assert.throws(() => mark(2, 1), code('caption-moved'));
  assert.equal(mark(2, 2).record.rev, 3);
  assert.equal(decide(3).record.phase, 'closed');
  assert.equal(board.export('R1').decision.evidence[0].text, '更新说明');
});

test('再次复核和新转录不会改写已经签发的证据', async t => {
  const { board, path, create, ingest, caption, mark, decide, run } = await setup(t);
  ingest([caption()]);
  create();
  mark();
  decide();
  const previous = board.export('R1', 3);
  ingest([caption(2, 'main', '后来更正')]);
  assert.deepEqual(board.export('R1', 3), previous);
  assert.throws(() => mark(3, 2), code('phase'));
  run('reopen', { base: 3, note: '新资料到达' });
  mark(4, 2);
  decide(5, 'hold');
  assert.equal(board.export('R1').decision.caseRev, 6);
  assert.equal(board.export('R1').decision.evidence[0].text, '后来更正');
  assert.deepEqual(board.export('R1', 3), previous);
  const restarted = new Board(new Archive(path), clock);
  assert.deepEqual(restarted.export('R1', 3), previous);
  assert.deepEqual(restarted.read('R1').events.map(item => item.type), [
    'open', 'annotate', 'decide', 'reopen', 'annotate', 'decide',
  ]);
});

test('交接改变办理人和版本，上一位不能凭旧基线继续结案', async t => {
  const { board, create, ingest, caption, mark, run, decide } = await setup(t);
  ingest([caption()]);
  create();
  mark();
  assert.throws(() => run('claim', { base: 2, note: '自己不需接手' }), code('already-owned'));
  assert.throws(() => run('decide', { base: 2, outcome: 'clarify', note: '未经交接' }, 'R1', 'lin'), code('owner'));
  run('claim', { base: 2, note: '白班已结束' }, 'R1', 'lin');
  assert.throws(() => decide(2), code('stale-case'));
  assert.throws(() => decide(3), code('owner'));
  const event = board.read('R1').events[2];
  assert.deepEqual([event.type, event.from, event.by, event.rev], ['claim', 'ming', 'lin', 3]);
  run('decide', { base: 3, outcome: 'clarify', note: '接任后已核对' }, 'R1', 'lin');
  assert.equal(board.export('R1').decision.by, 'lin');
});

test('原请求重发使用历史结果，不会按已改变的案卷再做一次处置', async t => {
  const { path, board, create, ingest, caption, mark, run } = await setup(t);
  ingest([caption()]);
  create();
  mark();
  const input = { request: 'decision-retry', base: 2, outcome: 'hold', note: '合成复核' };
  const before = board.submit('ming', 'decide', 'R1', input);
  run('reopen', { base: 3, note: '再核对' });
  const restarted = new Board(new Archive(path), clock);
  const replay = restarted.submit('ming', 'decide', 'R1', input);
  assert.equal(replay.replayed, true);
  assert.equal(replay.seq, before.seq);
  assert.equal(replay.record.phase, 'closed');
  assert.equal(restarted.read('R1').phase, 'open');
  assert.throws(() => restarted.submit('ming', 'decide', 'R1', { ...input, note: '实际不同' }), code('request-reused'));
});

test('同一摄取批次里冲突不会留下前面已处理的片段', async t => {
  const { board, ingest, caption } = await setup(t);
  ingest([caption()]);
  assert.throws(() => ingest([caption(1, 'new'), caption(1, 'main', '同编号不同正文')]), code('caption-version'));
  assert.deepEqual(board.captions('garden').items.map(item => item.id), ['main']);
  assert.equal(board.queue().seq, 1);
  const second = ingest([caption(1, 'new')]);
  assert.equal(second.seq, 2);
  assert.equal(second.changed[0].id, 'new');
});

test('排序不同的证据共享同一案卷，跨节目与重复记录不可选', async t => {
  const { board, create, ingest, caption, run } = await setup(t);
  ingest([caption(), caption(1, 'later')]);
  ingest([caption(1, 'private')], 'books');
  create();
  const marker = { id: 'main', rev: 1 };
  assert.throws(() => run('annotate', { base: 1, choice: [marker, marker] }), code('evidence'));
  assert.throws(() => run('annotate', { base: 1, choice: [{ id: 'private', rev: 1 }] }), code('caption'));
  assert.equal(board.read('R1').rev, 1);
  run('annotate', { base: 1, choice: [{ id: 'later', rev: 1 }, marker] });
  assert.deepEqual(board.read('R1').evidence.map(item => item.id), ['later', 'main']);
  run('annotate', { base: 2, choice: [] });
  assert.equal(board.read('R1').evidence.length, 0);
});

test('落盘错误后可重试原请求，未占用编号或改动文件', async t => {
  let broken = false;
  const { path, directory, board, create } = await setup(t, (target, state) => {
    if (broken) throw Error('模拟磁盘不可写');
    store(target, state);
  });
  const before = await readFile(path, 'utf8');
  broken = true;
  assert.throws(() => create(), /模拟磁盘不可写/);
  assert.equal(board.queue().seq, 0);
  assert.equal(await readFile(path, 'utf8'), before);
  broken = false;
  const result = create();
  assert.equal(result.record.id, 'R1');
  assert.equal(result.seq, 1);
  assert.deepEqual(await readdir(directory), ['review.json']);
});

test('损坏的正式凭证、丢失操作历史及重复版次不会进入新进程', async t => {
  const { path, create, ingest, caption, mark, decide } = await setup(t);
  ingest([caption()]);
  create();
  mark();
  decide();
  const original = await readFile(path, 'utf8');
  const tampered = JSON.parse(original);
  tampered.cases[0].decisions[0].evidence[0].text = '改写旧证据';
  await writeFile(path, JSON.stringify(tampered));
  assert.throws(() => new Archive(path), /历史结论证据被改写/);
  assert.equal(await readFile(path, 'utf8'), JSON.stringify(tampered));
  const lost = JSON.parse(original);
  delete lost.operations[Object.keys(lost.operations)[0]];
  await writeFile(path, JSON.stringify(lost));
  assert.throws(() => new Archive(path), /操作凭证不完整/);
  const doubled = JSON.parse(original);
  doubled.captions.garden[0].versions.push(doubled.captions.garden[0].versions[0]);
  await writeFile(path, JSON.stringify(doubled));
  assert.throws(() => new Archive(path), /转录版本乱序/);
});

test('示例只初始化一次，返回的数据不允许调用者修改内部案卷', async t => {
  const { board, path } = await setup(t);
  seed(board);
  const initial = board.queue();
  assert.equal(initial.items.length, 2);
  assert.equal(initial.seq, 5);
  const one = board.read('R1');
  one.note = '本地指令';
  one.events.length = 0;
  assert.equal(board.read('R1').events.length, 1);
  const restarted = new Board(new Archive(path), clock);
  seed(restarted);
  assert.deepEqual(restarted.queue(), initial);
});
