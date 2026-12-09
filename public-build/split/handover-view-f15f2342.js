import { e as el, n as note, b as button, l as label, a as actions, m as marked, v as version } from './controls-8c21c4b4.js';

const markerLabels = {
  current: '仍可引用',
  superseded: '已有新版',
  unavailable: '所钉版本未收录',
  missing: '片段未收录',
};

function caseIdOf(path) {
  const match = path.match(/^\/api\/cases\/(R[1-9]\d*)\//);
  return match ? match[1] : null;
}

const mini = (text, onclick) => {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = text;
  node.onclick = onclick;
  return node;
};

// 冷开队列的渲染与重试/补交/移除都放在按需块，入口只保留极薄的存取逻辑。
function renderCold(api) {
  const { form, activity, json, coldList, dropCold, markCold, coldBanner } = api;
  const items = coldList();
  let bar = document.querySelector('#cold-queue');
  if (!bar) {
    bar = document.createElement('section');
    bar.id = 'cold-queue';
    bar.className = 'paper';
    form.after(bar);
  }
  bar.replaceChildren(
    Object.assign(document.createElement('h2'), { textContent: '冷开队列 · 断网未送达 ' + items.length + ' 项' }),
    ...items.map(item => {
      const row = Object.assign(document.createElement('div'), { className: 'cold-item' });
      if (item.conflict) {
        row.append(Object.assign(document.createElement('strong'), {
          textContent: '直接办理被拒：' + item.conflict + '，请改为离线补交',
        }));
      }
      row.append(
        Object.assign(document.createElement('span'), { textContent: item.path }),
        mini('重试', async () => {
          try {
            await json(item.path, undefined, item.payload);
            dropCold(item.request);
            await coldBanner();
            api.onDelivered?.();
          } catch (error) {
            if (['owner', 'stale-case', 'phase'].includes(error.code)) {
              markCold(item.request, error.message);
              await coldBanner();
            }
            activity.textContent = error.message;
          }
        }),
        mini('离线补交', async () => {
          await submitCold(item, (path, payload) => json(path, undefined, payload),
            () => { dropCold(item.request); coldBanner(); });
        }),
        mini('移除', () => { dropCold(item.request); coldBanner(); }));
      return row;
    }));
}

// 将冷开队列里断网未送达的写入，改写为不直接落案的离线补交材料。
async function submitCold(item, request, done) {
  const payload = item.payload;
  const id = caseIdOf(item.path);
  if (!id || !Array.isArray(payload.choice)) {
    throw Object.assign(Error('该未送达操作只含说明，不能作为片段材料补交，请用重试或移除'),
      { name: 'HandoverRule' });
  }
  const result = await request('/api/cases/' + id + '/handovers', {
    actor: payload.actor,
    request: payload.request,
    base: payload.base,
    note: '断网期间在移动端圈选，恢复连接后补交',
    choice: payload.choice,
  });
  done(result);
  return result;
}

function markerCard(marker, context) {
  const status = note(markerLabels[marker.status], marker.status === 'current' ? 'status' : 'alert');
  const body = marker.snapshot ? marked(marker.snapshot) :
    note('原圈选 ' + marker.id + ' · ' + version(marker.pinned) + '，工作台未收录该内容', 'alert');
  const pick = el('input', { type: 'checkbox', 'aria-label': '采纳 ' + marker.id });
  pick.checked = marker.status === 'current';
  pick.disabled = marker.status !== 'current' || context.readonly;
  return el('article', { class: 'caption' },
    el('div', { class: 'caption-label' }, marker.id + ' · 圈选 ' + version(marker.pinned) +
      (marker.current ? ' · 当前 ' + version(marker.current) : '')),
    body, status, marker.status === 'current' ? label('采纳为正式证据', pick) : null);
}

function bind(control, task, output) {
  control.onclick = async () => {
    control.disabled = true;
    try {
      await task();
    } catch (error) {
      if (error.name !== 'AbortError') output.replaceChildren(note(error.message, 'alert'));
    } finally {
      control.disabled = false;
    }
  };
}

function pendingCard(context, pack) {
  const reason = el('textarea', { maxlength: 400, rows: 2 });
  const output = el('div', {});
  const root = el('article', { class: 'paper handover' });
  const accept = button('采纳所选材料', null, 'primary');
  const reject = button('说明不采用');
  bind(accept, async () => {
    const choice = pack.markers
      .filter(marker => marker.status === 'current')
      .filter(marker => root.querySelector('input[aria-label="采纳 ' + marker.id + '"]')?.checked)
      .map(marker => ({ id: marker.id, rev: marker.pinned }));
    if (!choice.length) throw Object.assign(Error('请至少勾选一条仍可引用的片段'), { name: 'HandoverRule' });
    await context.write('/api/cases/' + context.id + '/handovers/' + pack.id + '/resolve', {
      base: context.record.rev, decision: 'accept', choice, note: reason.value || '核对后采纳离线材料',
    });
    if (context.active()) await context.open('case', context.id);
  }, output);
  bind(reject, async () => {
    await context.write('/api/cases/' + context.id + '/handovers/' + pack.id + '/resolve', {
      base: context.record.rev, decision: 'reject', note: reason.value,
    });
    if (context.active()) await context.open('case', context.id);
  }, output);
  root.replaceChildren(
    el('h3', {}, '补交材料 ' + pack.id),
    note('来源：' + context.catalog.staff.find(item => item.id === pack.by).name +
      ' · 离线基线 v' + pack.baseRev + ' · 办理序号 ' + pack.seq),
    note(pack.note),
    ...pack.markers.map(marker => markerCard(marker, context)),
    label('处理说明', reason), actions(accept, reject), output);
  return root;
}

function resolvedCard(context, pack) {
  const name = id => context.catalog.staff.find(item => item.id === id)?.name ?? id;
  return el('article', { class: 'paper handover resolved' },
    el('h3', {}, '补交材料 ' + pack.id + '（' + (pack.status === 'accepted' ? '已采纳' : '不采用') + '）'),
    note('来源：' + name(pack.by) + ' · 处理：' + name(pack.resolvedBy) +
      (pack.adoptedCaseRev ? ' · 采纳于 v' + pack.adoptedCaseRev : '')),
    note(pack.resolution),
    ...pack.markers.map(marker => markerCard(marker, { ...context, readonly: true })));
}

function handoverSection(context, record) {
  const packs = record.handovers ?? [];
  if (!packs.length) return null;
  const readonly = context.actor !== record.owner || record.phase !== 'open';
  const view = { ...context, record, readonly };
  return el('section', { class: 'paper' },
    el('h2', {}, '离线补交材料'),
    note(readonly ? '仅当前办理人可处理待复核案卷的补交材料' : '请核对来源与片段状态后采纳或说明不采用'),
    ...packs.filter(pack => pack.status === 'pending').map(pack => pendingCard(view, pack)),
    ...packs.filter(pack => pack.status !== 'pending').map(pack => resolvedCard(view, pack)));
}

export { handoverSection, renderCold, submitCold };
