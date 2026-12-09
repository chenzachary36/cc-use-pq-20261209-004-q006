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
import { browserContext, ready, sample, settings } from './measure.js';

const clock = () => new Date('2026-12-09T00:00:00Z');

async function run(browser, files, archivePath, mode) {
  const archive = new Archive(archivePath);
  const board = new Board(archive, clock);
  seed(board);
  const server = await serverOf(board, files);
  const origin = await listen(server);
  let probe;
  try {
    probe = await browserContext(browser);
    const { page } = probe;
    const errors = [];
    page.on('pageerror', exception => errors.push(exception.message));
    await page.goto(origin + '/?delivery=' + mode);
    await ready(page, 'queue');
    const initial = await sample(probe, 'queue');
    const rows = await page.locator('#queue-items').innerText();
    assert.equal(initial.visibleRows, 2);
    await page.getByRole('button', { name: 'R1', exact: true }).click();
    await ready(page, 'case');
    const caseView = await sample(probe, 'case');
    await page.getByRole('checkbox', { name: '选择 description', exact: true }).check();
    await page.getByRole('button', { name: '保存证据', exact: true }).click();
    await ready(page, 'case');
    await page.locator('.paper').getByText(/description · v1/).waitFor();

    board.ingest('garden', { request: 'browser-correction', items: [{
      id: 'description', rev: 2, start: 7000, end: 15400, text: '补充说明：样品来自本项目虚构资料。',
    }] });
    await page.getByRole('combobox', { name: '处置结论', exact: true }).selectOption('clarify');
    await page.getByRole('textbox', { name: '处置说明', exact: true }).fill('需要按实际说明核对');
    await page.getByRole('button', { name: '确认处置', exact: true }).click();
    const refusal = await page.getByRole('alert').innerText();
    assert.match(refusal, /证据内容有新版/);

    await page.getByRole('button', { name: '刷新案卷', exact: true }).click();
    await ready(page, 'case');
    await page.getByRole('button', { name: '版本 description', exact: true }).click();
    await page.getByRole('button', { name: '对照版本', exact: true }).click();
    await page.getByText('时段发生变化 · 转录正文发生变化').waitFor();
    const inspected = await sample(probe, 'case');
    await page.getByRole('checkbox', { name: '选择 description', exact: true }).check();
    await page.getByRole('button', { name: '保存证据', exact: true }).click();
    await ready(page, 'case');
    await page.locator('aside .paper').getByText(/description · v2/).waitFor();
    await page.getByRole('combobox', { name: '处置结论', exact: true }).selectOption('clarify');
    await page.getByRole('textbox', { name: '处置说明', exact: true }).fill('已核对更新的证据');
    await page.getByRole('button', { name: '确认处置', exact: true }).click();
    await ready(page, 'archive');
    const exportLink = page.locator('#work a[download]');
    assert.equal(await exportLink.count(), 1, await page.locator('#work').innerText());
    assert.equal(await exportLink.getAttribute('href'), '/api/cases/R1/export?rev=4',
      await page.locator('#work').innerText());
    const historical = await sample(probe, 'archive');
    const contents = await page.locator('#work').innerText();
    const reopened = new Board(new Archive(archivePath), clock);
    const certificate = reopened.export('R1', 4);
    assert.equal(certificate.decision.evidence[0].rev, 2);
    assert.equal(certificate.decision.outcome, 'clarify');
    assert.deepEqual(errors, []);
    return { initial, caseView, inspected, historical, contract: { rows, refusal, contents, certificate } };
  } finally {
    if (probe) await probe.context.close();
    await close(server);
  }
}

function loaded(stage, name) {
  return stage.scripts.some(entry => entry.path.includes('/' + name + '-'));
}

function check(full, split) {
  assert.deepEqual(full.contract, split.contract);
  assert.equal(full.initial.scripts.length, 1);
  assert.equal(split.initial.scripts.length, 1);
  assert.ok(split.initial.transfer > 0 && split.initial.transfer < full.initial.transfer * 0.55);
  assert.ok(!split.initial.requests.some(request => request.path.startsWith('/api/')));
  assert.ok(loaded(split.caseView, 'case-view'));
  assert.ok(!loaded(split.caseView, 'history-view') && !loaded(split.caseView, 'compare-view'));
  assert.ok(loaded(split.inspected, 'compare-view'));
  assert.ok(loaded(split.historical, 'history-view'));
  for (const mode of [full, split]) {
    assert.equal(mode.initial.viewport, mode.initial.document);
    assert.ok(mode.initial.cumulativeShift <= 0.08);
    for (const part of [mode.initial, mode.caseView, mode.inspected, mode.historical]) assert.ok(part.mark > 0);
  }
}

const directory = await mkdtemp(join(tmpdir(), 'live-review-browser-'));
let browser;
try {
  const files = await assets(join(directory, 'build'));
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE ?? '/ms-playwright/chromium-1194/chrome-linux/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const full = await run(browser, files, join(directory, 'full.json'), 'full');
  const split = await run(browser, files, join(directory, 'split.json'), 'split');
  check(full, split);
  const { contract: result, ...fullMetrics } = full;
  const splitMetrics = Object.fromEntries(Object.entries(split).filter(([key]) => key !== 'contract'));
  console.log(JSON.stringify({ browser: browser.version(), settings, full: fullMetrics, split: splitMetrics, result: result.certificate }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(directory, { recursive: true, force: true });
}
