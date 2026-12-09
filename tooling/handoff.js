import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { Archive } from '../review/archive.js';
import { Board } from '../review/board.js';
import { seed } from '../review/samples.js';
import { close, listen, serverOf } from '../interface/server.js';
import { assets } from './assets.js';
import { browserContext, ready, sample, setContextOffline, settings } from './measure.js';

const clock = () => new Date('2026-12-09T08:00:00Z');
const COLD_BUDGET = 7 * 1024;

function caption(rev, text, start = 1000, end = 4000) {
  return { id: 'main', rev, start, end, text };
}

async function launch(files, archivePath) {
  const board = new Board(new Archive(archivePath), clock);
  seed(board);
  board.ingest('garden', { request: 'browser-ho-main', items: [caption(1, '移动端离线圈定的转录正文')] });
  const server = await serverOf(board, files);
  const origin = await listen(server);
  return { board, server, origin };
}

async function openSession(launchBrowser, origin, person) {
  const browser = await launchBrowser();
  const probe = await browserContext(browser);
  const { page, context } = probe;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const setOffline = offline => setContextOffline(context, offline);
  await page.goto(origin + '/?actor=' + person);
  await ready(page, 'queue');
  // 冷开队列首屏：只加载入口脚本，尚未点开案卷、未预取任何接口。
  const cold = await sample(probe, 'queue');
  await page.getByRole('button', { name: 'R1', exact: true }).click();
  await ready(page, 'case');
  return { browser, probe, page, setOffline, errors, cold };
}

async function closeSession(session) {
  await session.probe.context.close();
  await session.browser.close();
}

async function expectOwner(board, owner) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (board.read('R1').owner === owner) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(board.read('R1').owner, owner);
}

async function coldEntry(page) {
  await page.getByRole('checkbox', { name: '选择 main', exact: true }).check();
  await page.getByRole('button', { name: '保存证据', exact: true }).click();
  await page.locator('#cold-queue').waitFor();
  const banner = await page.locator('#cold-queue').innerText();
  assert.match(banner, /冷开队列 · 断网未送达 1 项/);
  assert.match(banner, /\/api\/cases\/R1\/annotate/);
}

// 情形一：未发生交接。原审核员恢复连接后自行补送，接任者无法以他人名义办理。
async function withoutHandover(launchBrowser, files, archivePath) {
  const { board, server, origin } = await launch(files, archivePath);
  const ming = await openSession(launchBrowser, origin, 'ming');
  const lin = await openSession(launchBrowser, origin, 'lin');
  try {
    await ming.setOffline(true);
    assert.equal(await ming.page.evaluate(() =>
      fetch('/api/cases/R1').then(() => 'online').catch(() => 'offline')), 'offline');
    await coldEntry(ming.page);
    assert.equal(board.read('R1').evidence.length, 0, '断网写入不得落案');

    await ming.setOffline(false);
    await ming.page.locator('#cold-queue').getByRole('button', { name: '重试', exact: true }).click();
    await ming.page.locator('#cold-queue').waitFor({ state: 'detached' });
    await ready(ming.page, 'case');
    await ming.page.locator('aside .paper').getByText(/main · v1/).waitFor();
    assert.equal(board.read('R1').evidence[0].text, '移动端离线圈定的转录正文');
    assert.equal(board.read('R1').owner, 'ming');

    await lin.page.getByRole('button', { name: '刷新案卷', exact: true }).click();
    await ready(lin.page, 'case');
    assert.equal(await lin.page.getByRole('button', { name: '保存证据', exact: true }).count(), 0,
      '未交接时接任者不能直接保存证据');
    assert.equal(await lin.page.getByRole('button', { name: '确认处置', exact: true }).count(), 0,
      '未交接时接任者不能以原审核员名义结案');
    const decide = await fetch(origin + '/api/cases/R1/decide', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'lin', request: 'no-ho-decide', base: 2, outcome: 'hold', note: '越权结案' }),
    });
    assert.equal(decide.status, 409);
    assert.equal((await decide.json()).code, 'owner');
    const reply = await fetch(origin + '/api/cases/R1/handovers', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'ming', request: 'no-ho-self-pack', base: 2, note: '自己补交',
        choice: [{ id: 'main', rev: 1 }] }),
    });
    assert.equal(reply.status, 409);
    assert.equal((await reply.json()).code, 'already-owned');
    assert.deepEqual(board.read('R1').handovers, []);
    assert.deepEqual(ming.errors, []);
    assert.deepEqual(lin.errors, []);
    return {
      ming: { cold: ming.cold, case: await sample(ming.probe, 'case') },
      lin: { cold: lin.cold, case: await sample(lin.probe, 'case') },
    };
  } finally {
    await closeSession(ming);
    await closeSession(lin);
    await close(server);
  }
}

// 情形二：交接已成立。离线操作只能进隔离材料区，接任者核对来源与片段后采纳或不采用。
async function withHandover(launchBrowser, files, archivePath) {
  const { board, server, origin } = await launch(files, archivePath);
  const ming = await openSession(launchBrowser, origin, 'ming');
  const lin = await openSession(launchBrowser, origin, 'lin');
  try {
    await ming.setOffline(true);
    assert.equal(await ming.page.evaluate(() =>
      fetch('/api/cases/R1').then(() => 'online').catch(() => 'offline')), 'offline');
    await coldEntry(ming.page);
    assert.equal(board.read('R1').evidence.length, 0, '断网写入不得落案');

    // 断网期间，接任者在另一会话完成交接，并形成一版已送达的在线证据序号。
    await lin.page.getByRole('textbox', { name: '交接说明', exact: true }).fill('夜班接手案卷');
    await lin.page.getByRole('button', { name: '接手案卷', exact: true }).click();
    await lin.page.waitForFunction(() => {
      const heading = document.querySelector('#work h1')?.textContent ?? '';
      return !heading.includes('v1 · 齐明');
    }, null, { timeout: 10000 });
    await expectOwner(board, 'lin');
    const claimSeq = board.queue().seq;
    assert.equal(board.read('R1').owner, 'lin');

    await ming.setOffline(false);
    await ming.page.locator('#cold-queue').getByRole('button', { name: '重试', exact: true }).click();
    await ming.page.locator('#cold-queue strong').waitFor();
    const blocked = await ming.page.locator('#cold-queue').innerText();
    assert.match(blocked, /直接办理被拒/);
    assert.match(blocked, /请改为离线补交/);
    await ming.page.locator('#cold-queue').getByRole('button', { name: '离线补交', exact: true }).click();
    await ming.page.locator('#cold-queue').waitFor({ state: 'detached' });
    const pack = board.read('R1').handovers[0];
    assert.equal(pack.by, 'ming');
    assert.equal(pack.status, 'pending');
    assert.equal(pack.baseRev, 1);
    assert.equal(pack.markers[0].status, 'current');
    assert.equal(pack.markers[0].snapshot.text, '移动端离线圈定的转录正文');
    assert.ok(pack.seq > claimSeq, '恢复后补交的序号必须晚于断网时已送达的办理');
    assert.equal(board.read('R1').rev, 2, '补交不得推进案卷版本或改写证据');

    // 第二份材料引用 intro；恢复后 intro 出新版，使其不可直接引用，只能说明不采用。
    const second = board.deliverHandover('ming', 'R1', {
      request: 'browser-ho-pack-two', base: 2, note: '另一处离线圈选',
      choice: [{ id: 'intro', rev: 1 }],
    });
    board.ingest('garden', { request: 'browser-ho-intro-v2', items: [
      { id: 'intro', rev: 2, start: 0, end: 6200, text: '恢复连接后送达的 intro 新版' },
    ] });

    await lin.page.reload();
    await ready(lin.page, 'case');
    await lin.page.getByText('离线补交材料').waitFor();
    const panel = await lin.page.locator('aside').innerText();
    assert.match(panel, /来源：齐明/);
    assert.match(panel, /办理序号/);
    assert.match(panel, /已有新版/);

    const first = board.read('R1').handovers.find(item => item.id === pack.id);
    const accept = await fetch(origin + '/api/cases/R1/handovers/' + first.id + '/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'lin', request: 'browser-ho-accept', base: 2, decision: 'accept',
        note: '来源与片段均可核，采纳 main', choice: [{ id: 'main', rev: 1 }] }),
    });
    const accepted = await accept.json();
    assert.equal(accept.status, 200);
    assert.equal(accepted.handover.adoptedCaseRev, 3);
    assert.equal(accepted.record.events.at(-1).by, 'lin');
    assert.equal(accepted.record.events.at(-1).origin, 'ming');

    const staleAttempt = await fetch(origin + '/api/cases/R1/handovers/' + second.handover.id + '/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'lin', request: 'browser-ho-bad-accept', base: 3, decision: 'accept',
        note: '试图采纳过时片段', choice: [{ id: 'intro', rev: 1 }] }),
    });
    assert.equal(staleAttempt.status, 409);
    assert.equal((await staleAttempt.json()).code, 'marker-unusable');
    const reject = await fetch(origin + '/api/cases/R1/handovers/' + second.handover.id + '/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actor: 'lin', request: 'browser-ho-reject', base: 3, decision: 'reject',
        note: 'intro 已有新版，离线引用不再采用' }),
    });
    assert.equal(reject.status, 200);

    await lin.page.reload();
    await ready(lin.page, 'case');
    await lin.page.getByRole('heading', { name: /补交材料 H1（已采纳）/ }).waitFor();
    await lin.page.getByRole('heading', { name: /补交材料 H2（不采用）/ }).waitFor();
    await lin.page.getByRole('combobox', { name: '处置结论', exact: true }).selectOption('hold');
    await lin.page.getByRole('textbox', { name: '处置说明', exact: true }).fill('按接任者核对后的版本结案');
    await lin.page.getByRole('button', { name: '确认处置', exact: true }).click();
    await ready(lin.page, 'archive');

    const certificate = board.export('R1');
    assert.equal(certificate.decision.by, 'lin');
    assert.deepEqual(certificate.decision.evidence.map(item => item.id), ['main']);
    assert.equal(certificate.decision.evidence[0].text, '移动端离线圈定的转录正文');
    const record = board.read('R1');
    assert.equal(record.phase, 'closed');
    assert.deepEqual(record.handovers.map(item => item.status), ['accepted', 'rejected']);
    assert.deepEqual(ming.errors, []);
    assert.deepEqual(lin.errors, []);
    return {
      ming: { cold: ming.cold, case: await sample(ming.probe, 'case') },
      lin: { cold: lin.cold, case: await sample(lin.probe, 'case') },
    };
  } finally {
    await closeSession(ming);
    await closeSession(lin);
    await close(server);
  }
}

const directory = await mkdtemp(join(tmpdir(), 'live-review-handover-'));
let versionBrowser;
try {
  const files = await assets(join(directory, 'build'));
  const launchBrowser = () => chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  versionBrowser = await launchBrowser();
  const browserVersion = versionBrowser.version();
  await versionBrowser.close();
  const results = {};
  for (const mode of ['split', 'full']) {
    results[mode] = {
      noHandover: await withoutHandover(launchBrowser, files, join(directory, mode + '-no-handover.json')),
      with: await withHandover(launchBrowser, files, join(directory, mode + '-with-handover.json')),
    };
  }
  const splitCold = results.split.noHandover.ming.cold;
  assert.ok(splitCold.transfer > 0 && splitCold.transfer <= COLD_BUDGET,
    '冷开队列脚本传输 ' + splitCold.transfer + ' 超过 7 KiB');
  assert.ok(!splitCold.requests.some(request => request.path.startsWith('/api/')),
    '冷开首屏不得预取接口');
  for (const mode of ['split', 'full']) {
    for (const session of [results[mode].noHandover.ming, results[mode].noHandover.lin,
      results[mode].with.ming, results[mode].with.lin]) {
      assert.ok(session.case.mark > 0);
      assert.ok(session.case.cumulativeShift <= 0.08);
    }
  }
  console.log(JSON.stringify({
    browser: browserVersion,
    budget: COLD_BUDGET,
    splitColdTransfer: splitCold.transfer,
    splitScripts: splitCold.scripts.map(item => ({ file: item.path.split('/').at(-1), transfer: item.transfer })),
    modes: Object.fromEntries(Object.entries(results).map(([mode, value]) => [mode, {
      noHandover: { ming: value.noHandover.ming.case.transfer, lin: value.noHandover.lin.case.transfer },
      handover: { ming: value.with.ming.case.transfer, lin: value.with.lin.case.transfer },
    }])),
  }, null, 2));
} finally {
  if (versionBrowser) await versionBrowser.close();
  await rm(directory, { recursive: true, force: true });
}
