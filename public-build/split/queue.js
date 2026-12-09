const inbox = document.querySelector('#inbox');
const tbody = document.querySelector('#queue-items');
const work = document.querySelector('#work');
const activity = document.querySelector('#activity');
const form = document.querySelector('#filters');
const actor = document.querySelector('#actor');
const phase = document.querySelector('#phase');
const catalog = JSON.parse(document.querySelector('#catalog').textContent);
let controller;
let dirty = false;
const COLD_KEY = 'review-cold-queue';
const coldList = () => {
  try { return JSON.parse(localStorage.getItem(COLD_KEY)) ?? []; } catch { return []; }
};
const saveCold = items => localStorage.setItem(COLD_KEY, JSON.stringify(items));
const dropCold = token => saveCold(coldList().filter(item => item.request !== token));
const markCold = (token, conflict) => saveCold(coldList().map(item =>
  item.request === token ? { ...item, conflict: conflict ?? null } : item));
let coldRerender = () => {};
async function coldBanner() {
  if (!coldList().length) return document.querySelector('#cold-queue')?.remove();
  const { renderCold } = await import('./handover-view-f15f2342.js');
  renderCold({
    form, activity, json, coldList, dropCold, markCold, coldBanner,
    onDelivered: () => { dirty = true; coldRerender(); },
  });
}

async function json(path, signal, payload) {
  const request = payload === undefined ? { signal } : {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  };
  const response = await fetch(path, request);
  const value = await response.json();
  if (!response.ok) throw Object.assign(Error(value.message), { code: value.code, details: value.details });
  return value;
}

function row(item) {
  const tr = document.createElement('tr');
  const cells = [null, item.program.title, item.topic.label, item.priority === 'urgent' ? '加急' : '常规',
    item.phase === 'closed' ? '已结案' : '待复核',
    (item.staleCount ? item.staleCount + ' 项待重核' : item.evidenceCount + ' 项') +
    (item.pendingHandovers ? ' · ' + item.pendingHandovers + ' 份离线补交' : '')];
  for (const value of cells) tr.insertCell().textContent = value;
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.case = item.id;
  button.textContent = item.id;
  tr.cells[0].append(button);
  return tr;
}

async function refresh(signal) {
  const params = new URLSearchParams(location.search);
  params.delete('delivery');
  params.delete('actor');
  params.set('phase', phase.value);
  const { items } = await json('/api/cases?' + params, signal);
  if (signal.aborted) return;
  tbody.replaceChildren(...items.map(row));
  if (!items.length) {
    const info = tbody.insertRow().insertCell();
    info.colSpan = 6;
    info.textContent = '当前条件下没有案卷';
  }
  dirty = false;
}

async function show(view, id) {
  controller?.abort();
  const { signal } = controller = new AbortController();
  const active = () => !signal.aborted;
  work.hidden = view === 'queue';
  inbox.hidden = !work.hidden;
  work.dataset.view = 'loading';
  work.replaceChildren();
  activity.textContent = '';
  const person = actor.value;
  const request = (path, payload) => json(path, signal, payload);
  coldRerender = () => { if (!signal.aborted) show(view, id); };
  try {
    if (view === 'queue') {
      if (dirty) await refresh(signal);
    } else {
      const modules = {
        archive: () => import('./history-view-40c4e908.js'),
        intake: () => import('./intake-view-84a416ac.js'),
      };
      const module = await (modules[view]?.() ?? import('./case-view-6754b64a.js'));
      if (!active()) return;
      await module.mount({
        root: work, request, active, actor: person, catalog, id,
        invalidate: () => { dirty = true; },
        write: (path, content, token = crypto.randomUUID()) => {
          dirty = true;
          const payload = { actor: person, request: token, ...content };
          return request(path, payload).catch(error => {
            if (error.name === 'TypeError' &&
                !coldList().some(item => item.request === token)) {
              saveCold([...coldList(), { path, payload, request: token }]);
              coldBanner();
            }
            throw error;
          });
        },
        open: navigate,
      }, view);
    }
    if (!active()) return;
    work.dataset.view = view;
    performance.mark('review:' + view + ':ready');
  } catch (error) {
    if (!active()) return;
    activity.textContent = error.message;
    work.dataset.view = 'error';
  }
}

function navigate(view, id) {
  const target = view === 'queue' ? '#queue' : '#' + view + (id ? '/' + id : '');
  if (location.hash !== target) history.pushState(null, '', target);
  return show(view, id);
}

function syncLocation() {
  const match = location.hash.match(/^#(case|archive)\/(R[1-9]\d*)$/);
  if (match) return show(match[1], match[2]);
  return show(['#new', '#intake'].includes(location.hash) ? location.hash.slice(1) : 'queue');
}

inbox.addEventListener('click', event => {
  const choice = event.target.closest('[data-case]');
  if (choice) navigate('case', choice.dataset.case);
  else if (event.target.closest('#new-case')) navigate('new');
  else if (event.target.closest('#intake-case')) navigate('intake');
});

form.addEventListener('submit', () => { controller?.abort(); });
window.addEventListener('popstate', syncLocation);
window.addEventListener('pageshow', event => {
  if (event.persisted) {
    dirty = true;
    syncLocation();
  }
});
window.addEventListener('online', coldBanner);
syncLocation();
coldBanner();

export { json };
