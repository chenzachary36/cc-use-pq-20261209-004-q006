import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { Archive } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';
import { close, listen, serverOf } from '../interface/server.js';
import { assets, build } from '../tooling/assets.js';

async function launch(t) {
  const directory = await mkdtemp(join(tmpdir(), 'review-handover-http-'));
  const release = join(directory, 'build');
  await build(release);
  const archive = new Archive(join(directory, 'review.json'));
  const board = new Board(archive, () => new Date('2026-12-09T10:00:00Z'));
  seed(board);
  const server = await serverOf(board, await assets(release));
  const origin = await listen(server);
  t.after(async () => {
    await close(server);
    await rm(directory, { recursive: true, force: true });
  });
  const get = path => fetch(origin + path);
  const post = (path, data) => fetch(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const json = async (reply, status) => {
    assert.equal(reply.status, status);
    return reply.json();
  };
  return { origin, get, post, json, directory, board };
}

test('离线补交经 HTTP 隔离送达，接任者在页面数据中核对来源并完成采纳或不采用', async t => {
  const { get, post, json } = await launch(t);
  await post('/api/programs/garden/captions', {
    request: 'http-ho-intake', items: [
      { id: 'main', rev: 1, start: 0, end: 5000, text: '离线圈选正文' },
      { id: 'late', rev: 1, start: 5200, end: 8000, text: '另一条圈选' },
    ],
  });
  await json(await post('/api/cases/R1/annotate', {
    actor: 'ming', request: 'http-ho-annotate', base: 1, choice: [{ id: 'main', rev: 1 }],
  }), 200);
  await json(await post('/api/cases/R1/claim', {
    actor: 'lin', request: 'http-ho-claim', base: 2, note: '接任',
  }), 200);

  const delivered = await json(await post('/api/cases/R1/handovers', {
    actor: 'ming', request: 'http-ho-pack', base: 2, note: '地铁断网前圈选',
    choice: [{ id: 'main', rev: 1 }, { id: 'late', rev: 1 }],
  }), 200);
  assert.equal(delivered.handover.id, 'H1');
  assert.equal(delivered.case.owner, 'lin');
  assert.deepEqual(delivered.handover.markers.map(item => [item.id, item.status]),
    [['main', 'current'], ['late', 'current']]);

  const view = await json(await get('/api/cases/R1'), 200);
  assert.equal(view.handovers[0].by, 'ming');
  assert.equal(view.handovers[0].markers[0].snapshot.text, '离线圈选正文');
  const queue = await json(await get('/api/cases?phase=open'), 200);
  assert.equal(queue.items.find(item => item.id === 'R1').pendingHandovers, 1);

  const accepted = await json(await post('/api/cases/R1/handovers/H1/resolve', {
    actor: 'lin', request: 'http-ho-accept', base: 3, decision: 'accept',
    note: '来源可核，采纳 main', choice: [{ id: 'main', rev: 1 }],
  }), 200);
  assert.equal(accepted.handover.status, 'accepted');
  assert.equal(accepted.handover.adoptedCaseRev, 4);
  assert.deepEqual(accepted.record.evidence.map(item => item.id), ['main']);

  const closed = await json(await post('/api/cases/R1/decide', {
    actor: 'lin', request: 'http-ho-decide', base: 4, outcome: 'clarify', note: '正式处置',
  }), 200);
  assert.equal(closed.record.phase, 'closed');
  const certificate = await json(await get('/api/cases/R1/export'), 200);
  assert.equal(certificate.decision.by, 'lin');
  assert.deepEqual(certificate.decision.evidence.map(item => item.id), ['main']);
});

test('不采用需写明理由，已处理材料、非办理人和错误协议都会被拒绝', async t => {
  const { get, post, json } = await launch(t);
  await post('/api/programs/garden/captions', {
    request: 'http-ho2-intake',
    items: [{ id: 'main', rev: 1, start: 0, end: 5000, text: '正文' }],
  });
  await post('/api/cases/R1/annotate', {
    actor: 'ming', request: 'http-ho2-annotate', base: 1, choice: [{ id: 'main', rev: 1 }],
  });
  await post('/api/cases/R1/claim', { actor: 'lin', request: 'http-ho2-claim', base: 2, note: '接任' });
  const pack = await json(await post('/api/cases/R1/handovers', {
    actor: 'ming', request: 'http-ho2-pack', base: 2, note: '补交', choice: [{ id: 'main', rev: 1 }],
  }), 200);
  assert.equal((await json(await post('/api/cases/R1/handovers', {
    actor: 'lin', request: 'http-ho2-owner', base: 3, note: '自己办理', choice: [{ id: 'main', rev: 1 }],
  }), 409)).code, 'already-owned');
  assert.equal((await json(await post('/api/cases/R1/handovers/' + pack.handover.id + '/resolve', {
    actor: 'ming', request: 'http-ho2-who', base: 3, decision: 'reject', note: '无权处理',
  }), 409)).code, 'owner');
  assert.equal((await json(await post('/api/cases/R1/handovers/' + pack.handover.id + '/resolve', {
    actor: 'lin', request: 'http-ho2-bad-decision', base: 3, decision: 'ponder', note: '犹豫',
  }), 400)).code, 'decision');
  const rejected = await json(await post('/api/cases/R1/handovers/' + pack.handover.id + '/resolve', {
    actor: 'lin', request: 'http-ho2-reject', base: 3, decision: 'reject', note: '片段语境不足，不采用',
  }), 200);
  assert.equal(rejected.handover.status, 'rejected');
  assert.equal((await json(await post('/api/cases/R1/handovers/' + pack.handover.id + '/resolve', {
    actor: 'lin', request: 'http-ho2-again', base: 3, decision: 'reject', note: '重复',
  }), 409)).code, 'handover-closed');
  const wrongMethod = await get('/api/cases/R1/handovers');
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('allow'), 'POST');
});

test('篡改补交材料快照或采纳结论会阻止档案重新加载', async t => {
  const { directory } = await launch(t);
  const path = join(directory, 'review.json');
  const board = new Board(new Archive(path), () => new Date('2026-12-09T10:00:00Z'));
  board.ingest('garden', { request: 'tamper-intake', items: [
    { id: 'main', rev: 1, start: 0, end: 5000, text: '原始正文' },
  ] });
  board.submit('ming', 'annotate', 'R1', {
    request: 'tamper-annotate', base: 1, choice: [{ id: 'main', rev: 1 }],
  });
  board.submit('lin', 'claim', 'R1', { request: 'tamper-claim', base: 2, note: '接任' });
  board.deliverHandover('ming', 'R1', {
    request: 'tamper-pack', base: 2, note: '离线材料', choice: [{ id: 'main', rev: 1 }],
  });
  const raw = JSON.parse(await readFile(path, 'utf8'));
  const tampered = structuredClone(raw);
  tampered.handovers[0].markers[0].snapshot.text = '伪造离线正文';
  await writeFile(path, JSON.stringify(tampered));
  assert.throws(() => new Archive(path), /补交片段快照无法找回/);
  await writeFile(path, JSON.stringify(raw));
  const resolved = structuredClone(raw);
  resolved.handovers[0].status = 'accepted';
  resolved.handovers[0].resolvedBy = 'lin';
  resolved.handovers[0].resolution = '缺少采纳时间';
  await writeFile(path, JSON.stringify(resolved));
  assert.throws(() => new Archive(path), /材料处理结论不完整/);
});
