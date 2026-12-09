import { v as version, s as select, e as el, n as note, b as button, m as marked, a as actions } from './controls-8c21c4b4.js';

function changeLabels(comparison) {
  const statuses = [];
  if (comparison.positionChanged) statuses.push('时段发生变化');
  if (comparison.textChanged) statuses.push('转录正文发生变化');
  return statuses.length ? statuses.join(' · ') : '两版的时段与正文一致';
}

function affected(comparison) {
  if (comparison.impacts.length === 0) return note('此片段还未被案卷固定为证据');
  return el('ul', {}, comparison.impacts.map(item => el('li', {},
    item.id,
    item.currentPin !== null ? ' · 当前证据 ' + version(item.currentPin) : '',
    item.records.length ? ' · 已用于正式处置 ' + item.records.map(version).join('、') : '')));
}

async function attachComparison(context, program, id, records, target) {
  const choices = records.map(record => ({ id: record.rev, label: version(record.rev) }));
  const left = select('对照原版', choices);
  const right = select('对照新版', choices);
  left.value = String(records.at(-1).rev);
  right.value = String(records[0].rev);
  const output = el('div', {}, note('选择两版可核对修订及所引用的案卷'));
  const endpoint = '/api/programs/' + program + '/captions/' + id;
  const show = button('对照版本', async () => {
    show.disabled = true;
    try {
      const query = new URLSearchParams({ left: left.value, right: right.value });
      const result = await context.request(endpoint + '/compare?' + query);
      if (!context.active() || !target.isConnected) return;
      output.replaceChildren(
        note(changeLabels(result)),
        el('div', { class: 'work-grid' }, marked(result.original), marked(result.edited)),
        el('h3', {}, '曾使用此片段的案卷'), affected(result),
      );
    } catch (error) {
      if (context.active()) output.replaceChildren(note(error.message, 'alert'));
    } finally {
      show.disabled = false;
    }
  });
  target.append(actions(left, right, show), output);
}

async function showContext(context, program, marker, target) {
  const endpoint = '/api/programs/' + program + '/captions/' + marker.id + '/context?rev=' + marker.rev;
  const result = await context.request(endpoint);
  if (!context.active() || !target.isConnected) return;
  target.replaceChildren(
    note('锚点使用所选版本，相邻片段来自当前时间线'),
    result.preceding ? marked(result.preceding) : note('没有上文'),
    marked(result.anchor),
    result.following ? marked(result.following) : note('没有下文'),
    ...(result.overlapsEarlier || result.overlapsLater ? [note('锚点和相邻片段在时间上有重叠')] : []),
  );
}

export { attachComparison, showContext };
