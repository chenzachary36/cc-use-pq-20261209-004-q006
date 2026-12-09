import { programs } from '../intake/contracts.js';

export function seed(board) {
  if (board.queue().seq !== 0) return;
  for (const program of programs) {
    board.ingest(program.id, {
      request: 'demo-caption-' + program.id,
      items: [
        { id: 'intro', rev: 1, start: 0, end: 6600, text: '主持人介绍节目主题：' + program.title + '。' },
        { id: 'description', rev: 1, start: 6800, end: 15300, text: '本段使用示范样品，相关来历仍待查证。' },
        { id: 'update', rev: 1, start: 15800, end: 23600, text: '主持人说明会在节目后补上来源。' },
      ],
    });
  }
  board.submit('ming', 'open', null, {
    request: 'demo-case-garden', program: 'garden', topic: 'claim', priority: 'urgent',
    note: '核对演示样品的来源说明',
  });
  board.submit('lin', 'open', null, {
    request: 'demo-case-lights', program: 'lights', topic: 'context', priority: 'routine',
    note: '确认片段的上文和下文均可定位',
  });
}
