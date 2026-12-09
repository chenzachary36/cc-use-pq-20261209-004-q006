import { v as version, d as details, a as actions, b as button, n as note, e as el, t as table, m as marked } from './controls-8c21c4b4.js';

const eventLabels = { open: '登记', claim: '交接', annotate: '确认片段', decide: '结案', reopen: '重新复核' };

function decisionCard(record, item, catalog) {
  const outcome = catalog.outcomes.find(value => value.id === item.outcome).label;
  const actor = catalog.staff.find(value => value.id === item.by).name;
  return el('section', { class: 'paper' },
    el('h2', {}, '处置 ' + version(item.caseRev)),
    el('p', {}, outcome + ' · ' + actor),
    note(item.reason),
    item.evidence.map(marked),
    el('a', { href: '/api/cases/' + record.id + '/export?rev=' + item.caseRev, download: true }, '下载凭证 ' + version(item.caseRev)),
  );
}

async function mount(context) {
  const record = await context.request('/api/cases/' + context.id);
  if (!context.active()) return;
  const history = record.events.map(item => [
    version(item.rev),
    eventLabels[item.type],
    context.catalog.staff.find(actor => actor.id === item.by).name,
    item.source === 'handover'
      ? '采纳 ' + context.catalog.staff.find(actor => actor.id === item.origin).name + ' 的离线材料 ' + item.handover
      : (item.note ?? '–'),
    item.at,
  ]);
  context.root.replaceChildren(
    details('处置历史 ' + record.id, record.programInfo.title),
    actions(button('返回案卷', () => context.open('case', record.id)), button('返回队列', () => context.open('queue'))),
    ...(record.decisions.length ? record.decisions.slice().reverse().map(item => decisionCard(record, item, context.catalog))
      : [note('该案卷尚未生成正式处置')]),
    el('h2', {}, '办理记录'),
    table(['版本', '操作', '审核员', '说明', '时间'], history),
  );
}

export { mount };
