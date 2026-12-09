import { actions, button, controls, details, el, label, marked, note, select, version } from './controls.js';
import { buildTimeline } from './timeline.js';

const pathOf = id => '/api/cases/' + id;

function setupForm(context) {
  const catalog = context.catalog;
  const program = select('节目', catalog.programs);
  const topic = select('复核事由', catalog.topics);
  const priority = select('优先级', [{ id: 'routine', label: '常规' }, { id: 'urgent', label: '加急' }]);
  const reason = el('textarea', { maxlength: 400, rows: 3 });
  const output = el('div', {});
  const submit = controls('登记并开案', async token => {
    const result = await context.write('/api/cases', { program: program.value, topic: topic.value,
      priority: priority.value, note: reason.value }, token);
    if (context.active()) await context.open('case', result.record.id);
  }, output);
  for (const field of [program, topic, priority, reason]) field.addEventListener('input', submit.renew);
  context.root.replaceChildren(details('登记案卷'),
    actions(label('节目', program), label('复核事由', topic), label('优先级', priority)),
    label('登记说明', reason), actions(submit.action, button('返回队列', () => context.open('queue'))), output);
}

function actionForm(context, record, action, title, fieldName) {
  const reason = el('textarea', { maxlength: 400, rows: 3 });
  const choice = action === 'decide' ? select('处置结论', context.catalog.outcomes) : null;
  const output = el('div', {});
  const submit = controls(title, async token => {
    await context.write(pathOf(record.id) + '/' + action, {
      base: record.rev, note: reason.value, ...(choice ? { outcome: choice.value } : {}),
    }, token);
    if (context.active()) await context.open(action === 'decide' ? 'archive' : 'case', record.id);
  }, output);
  reason.addEventListener('input', submit.renew);
  choice?.addEventListener('input', submit.renew);
  return el('section', { class: 'paper' },
    el('h2', {}, title),
    choice ? label('处置结论', choice) : null,
    label(fieldName, reason), submit.action, output);
}

function evidenceCards(record) {
  const articles = record.evidence.map(item => {
    const block = marked(item);
    const stale = record.stale.find(marker => marker.id === item.id);
    if (stale) block.append(note('此证据已更新至 ' + version(stale.current), 'alert'));
    return block;
  });
  return el('section', { class: 'paper' }, el('h2', {}, '当前证据'),
    articles.length ? articles : note('尚未选择证据'));
}

async function showRecord(context) {
  const record = await context.request(pathOf(context.id));
  if (!context.active()) return;
  const { handoverSection } = await import('./handover-view.js');
  if (!context.active()) return;
  const actorName = context.catalog.staff.find(item => item.id === record.owner).name;
  const isOwner = context.actor === record.owner;
  const isOpen = record.phase === 'open';
  const canEdit = isOwner && isOpen;
  const output = el('div', {});
  const choices = { used: record.evidence.map(({ id, rev }) => ({ id, rev })) };
  const submit = controls('保存证据', async token => {
    await context.write(pathOf(record.id) + '/annotate', { base: record.rev, choice: choices.used }, token);
    if (context.active()) await context.open('case', record.id);
  }, output);
  const timeline = await buildTimeline(context, record, selected => {
    choices.used = selected;
    submit.renew();
  }, canEdit);
  if (!context.active()) return;
  const operations = [];
  if (canEdit) {
    operations.push(actions(submit.action), output, actionForm(context, record, 'decide', '确认处置', '处置说明'));
  } else if (isOpen) {
    operations.push(actionForm(context, record, 'claim', '接手案卷', '交接说明'));
  } else if (isOwner) {
    operations.push(actionForm(context, record, 'reopen', '重新复核', '复核说明'));
  }
  context.root.replaceChildren(
    details('案卷 ' + record.id, record.programInfo.title + ' · ' + version(record.rev) + ' · ' + actorName),
    actions(button('返回队列', () => context.open('queue')), button('处置历史', () => context.open('archive', record.id)),
      button('刷新案卷', () => context.open('case', record.id))),
    note(isOpen ? '待复核' : '已结案'), note(record.note),
    el('div', { class: 'work-grid' }, timeline, el('aside', {}, evidenceCards(record), operations, handoverSection(context, record))),
  );
}

export async function mount(context, view) {
  if (view === 'new') return setupForm(context);
  return showRecord(context);
}
