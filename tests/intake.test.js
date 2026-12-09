import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptCaptions, currentCaption, listing, readVersions } from '../intake/captions.js';
import { identify, integer, operationId, text, windowOf } from '../intake/contracts.js';
import { emptyArchive } from '../review/archive.js';
import { compareVersions, contextFor } from '../review/receipt.js';

const row = (id, rev, start, end, text = '合成说明') => ({ id, rev, start, end, text });
const matches = code => error => error.code === code;

test('转录接收整理空白与边界，当前视图按时间而非接收顺序排列', () => {
  const state = emptyArchive();
  const accepted = acceptCaptions(state, 'garden', [
    row('late', 1, 8500, 10000, ' 第二条 '),
    row('first', 1, 0, 6000),
    row('overlap', 1, 5800, 9000),
  ]);
  assert.deepEqual(accepted.changed, [
    { id: 'late', rev: 1, previous: null },
    { id: 'first', rev: 1, previous: null },
    { id: 'overlap', rev: 1, previous: null },
  ]);
  const view = listing(state, 'garden');
  assert.deepEqual(view.items.map(entry => entry.id), ['first', 'overlap', 'late']);
  assert.equal(currentCaption(state, 'garden', 'late').text, '第二条');
  view.items[0].text = '覆盖测试';
  assert.equal(currentCaption(state, 'garden', 'first').text, '合成说明');
});

test('保留收到的高版，拒绝更改已收版本，未收的较早版本只产生忽略回执', () => {
  const state = emptyArchive();
  const item = row('one', 4, 0, 1000);
  acceptCaptions(state, 'garden', [item]);
  const next = acceptCaptions(state, 'garden', [
    row('one', 2, 0, 900),
    item,
    row('one', 6, 100, 1000),
  ]);
  assert.deepEqual(next.ignored, [
    { id: 'one', rev: 2, reason: 'older' },
    { id: 'one', rev: 4, reason: 'duplicate' },
  ]);
  assert.deepEqual(next.changed, [{ id: 'one', rev: 6, previous: 4 }]);
  assert.deepEqual(readVersions(state, 'garden', 'one').map(item => item.rev), [6, 4]);
  assert.equal(currentCaption(state, 'garden', 'one').start, 100);
  assert.throws(() => acceptCaptions(state, 'garden', [row('one', 4, 0, 1001)]), matches('caption-version'));
});

test('光标限制分页，同一时间按结束和编号排序并可按区间跳转', () => {
  const state = emptyArchive();
  acceptCaptions(state, 'books', [
    row('echo', 1, 0, 500), row('beta', 1, 0, 500),
    row('long', 1, 0, 650), row('tail', 1, 600, 800),
  ]);
  const first = listing(state, 'books', { limit: 2 });
  assert.equal(first.count, 4);
  assert.deepEqual(first.items.map(item => item.id), ['beta', 'echo']);
  assert.equal(first.next, 'echo');
  const second = listing(state, 'books', { limit: 2, after: first.next });
  assert.deepEqual(second.items.map(item => item.id), ['long', 'tail']);
  assert.equal(second.next, null);
  assert.deepEqual(listing(state, 'books', { from: 650 }).items.map(item => item.id), ['tail']);
  assert.throws(() => listing(state, 'books', { after: 'ghost' }), matches('cursor'));
  assert.throws(() => listing(state, 'books', { from: 650, after: 'echo' }), matches('cursor'));
});

test('一个节目中的修订不会改变其他节目同名的片段', () => {
  const state = emptyArchive();
  acceptCaptions(state, 'books', [row('common', 1, 0, 500)]);
  acceptCaptions(state, 'lights', [row('common', 1, 50, 550)]);
  acceptCaptions(state, 'books', [row('common', 2, 100, 500)]);
  assert.deepEqual(readVersions(state, 'lights', 'common').map(item => [item.rev, item.start]), [[1, 50]]);
  assert.deepEqual(readVersions(state, 'books', 'common').map(item => [item.rev, item.start]), [[2, 100], [1, 0]]);
  assert.throws(() => currentCaption(state, 'garden', 'common'), matches('caption'));
  assert.throws(() => listing(state, 'unlisted'), matches('program'));
});

test('缺字、区间倒序、空白内容和无效版次阻止整批开始摄取', () => {
  const state = emptyArchive();
  const initial = row('good', 1, 0, 100);
  assert.throws(() => acceptCaptions(state, 'garden', [initial, row('bad', 1, 200, 100)]), matches('window'));
  assert.throws(() => acceptCaptions(state, 'garden', [initial, row('bad', 0, 0, 100)]), matches('number'));
  assert.throws(() => acceptCaptions(state, 'garden', [initial, row('bad', 1, 0, 100, ' ')]), matches('text'));
  assert.throws(() => acceptCaptions(state, 'garden', [initial, row('BAD', 1, 0, 100)]), matches('identifier'));
  assert.throws(() => acceptCaptions(state, 'garden', Array(51).fill(initial)), matches('batch'));
  assert.throws(() => acceptCaptions(state, 'garden', []), matches('batch'));
  assert.deepEqual(listing(state, 'garden').items, []);
});

test('硬边界支持最大时间而不允许浮点或模糊编号', () => {
  assert.deepEqual(windowOf({ start: 86399999, end: 86400000 }), { start: 86399999, end: 86400000 });
  assert.throws(() => windowOf({ start: 1, end: 86400001 }), matches('number'));
  assert.throws(() => windowOf({ start: 0, end: 0 }), matches('number'));
  assert.throws(() => integer(1.1, '整数', 0, 100), matches('number'));
  assert.throws(() => identify('x/y'), matches('identifier'));
  assert.throws(() => operationId('x'), matches('request'));
  assert.equal(operationId('known-123'), 'known-123');
  assert.equal(text(' 标题 ', '标题', 3), '标题');
  assert.throws(() => text('四五六七', '标题', 3), matches('text'));
});

test('对照分别说明转录正文和区间变化，历史记录参与证据影响', () => {
  const state = emptyArchive();
  const initial = row('common', 1, 100, 800);
  acceptCaptions(state, 'garden', [initial, row('common', 2, 120, 900), row('common', 3, 120, 900, '更新')]);
  state.cases.push(
    { id: 'R1', program: 'garden', phase: 'closed', evidence: [initial], decisions: [{ caseRev: 3, evidence: [initial] }] },
    { id: 'R2', program: 'lights', phase: 'open', evidence: [initial], decisions: [] },
    { id: 'R3', program: 'garden', phase: 'open', evidence: [], decisions: [] },
  );
  const moved = compareVersions(state, 'garden', 'common', 1, 2);
  assert.equal(moved.positionChanged, true);
  assert.equal(moved.textChanged, false);
  assert.deepEqual(moved.impacts, [{ id: 'R1', phase: 'closed', currentPin: 1, records: [3] }]);
  const rewritten = compareVersions(state, 'garden', 'common', 2, 3);
  assert.equal(rewritten.positionChanged, false);
  assert.equal(rewritten.textChanged, true);
  assert.throws(() => compareVersions(state, 'garden', 'common', 1, 5), matches('caption-version'));
});

test('旧锚点保持其时刻，当前上下文允许观察重叠并区分首尾', () => {
  const state = emptyArchive();
  acceptCaptions(state, 'garden', [
    row('lead', 1, 0, 160), row('anchor', 1, 120, 300),
    row('next', 1, 280, 470), row('anchor', 2, 520, 690),
  ]);
  const first = contextFor(state, 'garden', 'anchor', 1);
  assert.equal(first.preceding.id, 'lead');
  assert.equal(first.following.id, 'next');
  assert.equal(first.overlapsEarlier, true);
  assert.equal(first.overlapsLater, true);
  const latest = contextFor(state, 'garden', 'anchor', 2);
  assert.equal(latest.preceding.id, 'next');
  assert.equal(latest.following, null);
  assert.equal(latest.overlapsEarlier, false);
  assert.equal(latest.contextSource, 'current');
  assert.throws(() => contextFor(state, 'books', 'anchor', 2), matches('caption-version'));
});
