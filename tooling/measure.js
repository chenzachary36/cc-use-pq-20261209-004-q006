export const settings = Object.freeze({
  viewport: { width: 412, height: 860 },
  latency: 65,
  download: 720 * 1024 / 8,
  upload: 420 * 1024 / 8,
});

export async function browserContext(browser) {
  const context = await browser.newContext({ viewport: settings.viewport });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: settings.latency,
    downloadThroughput: settings.download,
    uploadThroughput: settings.upload,
    connectionType: 'cellular3g',
  });
  await cdp.send('Performance.enable');
  await page.addInitScript(() => {
    window.reviewShift = [];
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.reviewShift.push({ value: entry.value, start: entry.startTime });
      }
    });
    observer.observe({ type: 'layout-shift', buffered: true });
  });
  const requests = [];
  page.on('request', value => requests.push({ path: new URL(value.url()).pathname, type: value.resourceType() }));
  return { context, page, cdp, requests };
}

// 路由级断网只作用于该浏览器上下文，不影响同浏览器另一个上下文里的本地会话。
// 先注册常驻处理器并等待生效，再切换标志位，避免首次断网与写入竞争。
export async function setContextOffline(context, offline) {
  if (!context._reviewOffline) {
    const state = { value: false };
    context._reviewOffline = state;
    await context.route('**', route => state.value ? route.abort('failed') : route.continue());
  }
  context._reviewOffline.value = offline;
}

export async function ready(page, view) {
  await page.waitForFunction(value => {
    const state = document.querySelector('#work')?.dataset.view;
    return state === value || state === 'error';
  }, view);
  const message = await page.locator('#activity').innerText();
  if (message) throw Error(message);
}

export async function sample(probe, phase) {
  const page = await probe.page.evaluate(view => {
    const scripts = performance.getEntriesByType('resource').filter(entry =>
      new URL(entry.name).pathname.startsWith('/assets/') && entry.name.endsWith('.js')).map(entry => ({
      path: new URL(entry.name).pathname, transfer: entry.transferSize,
      decoded: entry.decodedBodySize, start: entry.startTime, elapsed: entry.duration,
    }));
    const mark = performance.getEntriesByName('review:' + view + ':ready').at(-1)?.startTime ?? null;
    return {
      scripts, mark,
      transfer: scripts.reduce((sum, item) => sum + item.transfer, 0),
      cumulativeShift: window.reviewShift.reduce((sum, item) => sum + item.value, 0),
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      visibleRows: document.querySelectorAll('#queue-items tr').length,
    };
  }, phase);
  const { metrics } = await probe.cdp.send('Performance.getMetrics');
  const entries = Object.fromEntries(metrics.map(item => [item.name, item.value]));
  return {
    ...page,
    layoutMs: entries.LayoutDuration * 1000,
    scriptMs: entries.ScriptDuration * 1000,
    taskMs: entries.TaskDuration * 1000,
    requests: probe.requests.slice(),
  };
}
