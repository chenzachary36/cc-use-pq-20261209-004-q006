import { s as select, e as el, c as controls, b as button, d as details, a as actions, l as label, n as note, t as table, m as marked } from './controls-8c21c4b4.js';

async function mount(context) {
  const program = select('收录节目', context.catalog.programs);
  const id = el('input', { maxlength: 32 });
  const rev = el('input', { type: 'number', min: 1, step: 1, value: 1 });
  const start = el('input', { type: 'number', min: 0, step: 1 });
  const end = el('input', { type: 'number', min: 1, step: 1 });
  const text = el('textarea', { maxlength: 1200, rows: 4 });
  const output = el('div', { 'aria-live': 'polite' });
  const current = el('div', { 'aria-live': 'polite' });
  let previewEpoch = 0;

  const submit = controls('收录该版转录', async request => {
    const version = { id: id.value, rev: Number(rev.value), start: Number(start.value), end: Number(end.value), text: text.value };
    const chosen = program.value;
    const result = await context.request('/api/programs/' + chosen + '/captions', { request, items: [version] });
    if (!context.active()) return;
    context.invalidate();
    const kinds = { older: '晚到旧版', duplicate: '完全重复' };
    const rows = [
      ...result.changed.map(item => [item.id, 'v' + item.rev, '已采用']),
      ...result.ignored.map(item => [item.id, 'v' + item.rev, kinds[item.reason]]),
    ];
    output.replaceChildren(note('收录回执 · ' + result.seq), table(['片段', '版本', '结果'], rows));
    if (chosen === program.value && version.id === id.value) await preview();
  }, output);
  const load = button('查找现有片段', preview);
  for (const control of [program, id, rev, start, end, text]) control.addEventListener('input', () => {
    submit.renew();
    if (control === id || control === program) {
      previewEpoch++;
      current.replaceChildren();
    }
  });

  async function preview() {
    const epoch = ++previewEpoch;
    try {
      const path = '/api/programs/' + program.value + '/captions/' + encodeURIComponent(id.value);
      const versions = await context.request(path);
      if (context.active() && epoch === previewEpoch) {
        current.replaceChildren(el('h2', {}, '已收录的最新版本'), marked(versions[0]));
      }
    } catch (error) {
      if (context.active() && epoch === previewEpoch) current.replaceChildren(note(error.message, 'alert'));
    }
  }

  context.root.replaceChildren(
    details('收录转录', '填写合成片段。已收录的同一版保留原文。'),
    actions(button('返回队列', () => context.open('queue'))),
    el('section', { class: 'paper' },
      actions(label('收录节目', program), label('片段编号', id), load),
      current,
      actions(label('版本号', rev), label('起点毫秒', start), label('终点毫秒', end)),
      label('转录正文', text), submit.action, output),
  );
}

export { mount };
