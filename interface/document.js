import { outcomes, programs, staff, topics } from '../intake/contracts.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' };
const escaped = value => String(value).replace(/[&<>'"]/g, glyph => entities[glyph]);
const data = JSON.stringify({ programs, topics, outcomes, staff }).replaceAll('<', '\\u003c');

function options(values, selected) {
  return values.map(row =>
    `<option value="${escaped(row.id)}"${selected === row.id ? ' selected' : ''}>${escaped(row.name ?? row.title ?? row.label)}</option>`).join('');
}

function entry(item) {
  return `<tr>
    <td><button type="button" data-case="${item.id}">${item.id}</button></td>
    <td>${escaped(item.program.title)}</td>
    <td>${escaped(item.topic.label)}</td>
    <td>${item.priority === 'urgent' ? '加急' : '常规'}</td>
    <td>${item.phase === 'closed' ? '已结案' : '待复核'}</td>
    <td>${item.staleCount ? `<strong>${item.staleCount} 项待重核</strong>` : `${item.evidenceCount} 项`}${
      item.pendingHandovers ? ` · <strong>${item.pendingHandovers} 份离线补交</strong>` : ''}</td>
  </tr>`;
}

export function queueContents(items) {
  return items.length ? items.map(entry).join('') :
    '<tr><td colspan="6">当前条件下没有案卷</td></tr>';
}

export function document({ delivery, actor, phase, items }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>直播内容复核台</title>
<link rel="stylesheet" href="/review.css">
</head>
<body>
<header class="mast"><div><a href="/" class="brand">直播内容复核台</a><span>节目审查 · 人工办理</span></div></header>
<main>
  <form id="filters" method="get" action="/">
    <input name="delivery" type="hidden" value="${delivery}">
    <label>演示审核员 <select id="actor" name="actor">${options(staff, actor)}</select></label>
    <label>案卷状态 <select id="phase" name="phase">${options([
      { id: '', label: '全部' }, { id: 'open', label: '待复核' }, { id: 'closed', label: '已结案' },
    ], phase)}</select></label>
    <button type="submit">查询</button>
  </form>
  <p id="activity" role="status"></p>
  <section id="inbox" aria-labelledby="inbox-title">
    <div class="headline"><h1 id="inbox-title">复核队列</h1>
    <div class="actions"><button id="intake-case" type="button">收录转录</button>
    <button id="new-case" type="button" class="primary">登记案卷</button></div></div>
    <div class="scroll"><table>
      <thead><tr><th>案卷</th><th>节目</th><th>事由</th><th>优先级</th><th>状态</th><th>证据</th></tr></thead>
      <tbody id="queue-items">${queueContents(items)}</tbody>
    </table></div>
  </section>
  <section id="work" aria-label="复核办理" hidden></section>
</main>
<script type="application/json" id="catalog">${data}</script>
<script type="module" src="/assets/${delivery}/queue.js"></script>
</body>
</html>`;
}
