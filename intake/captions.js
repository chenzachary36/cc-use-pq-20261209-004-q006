import { absent, batchOf, conflict, identify, programOf, revision, text, windowOf } from './contracts.js';

function readCaption(input) {
  return {
    id: identify(input?.id, '片段编号'),
    rev: revision(input.rev),
    ...windowOf(input),
    text: text(input.text, '转录内容', 1200),
  };
}

export function captionHistory(state, program, id) {
  programOf(program);
  const history = state.captions[program].find(item => item.id === id);
  if (!history) throw absent('caption', '片段不存在');
  return history.versions;
}

export function currentCaption(state, program, id) {
  return captionHistory(state, program, id).at(-1);
}

function newestFirst(left, right) {
  return left.start - right.start || left.end - right.end || left.id.localeCompare(right.id);
}

export function listing(state, program, { from = 0, limit = 80, after = null } = {}) {
  programOf(program);
  const rows = state.captions[program].map(item => item.versions.at(-1))
    .filter(item => item.end > from).sort(newestFirst);
  const index = after ? rows.findIndex(item => item.id === after) : -1;
  if (after && index < 0) throw absent('cursor', '片段定位点不存在');
  const rest = rows.slice(index + 1);
  const items = rest.slice(0, limit).map(row => ({ ...row }));
  return { items, next: rest.length > items.length ? items.at(-1).id : null, count: rows.length };
}

export function acceptCaptions(state, program, input) {
  programOf(program);
  const batch = batchOf(input).map(readCaption);
  const entries = state.captions[program];
  const index = new Map(entries.map(record => [record.id, record]));
  const changed = [];
  const ignored = [];
  for (const next of batch) {
    let entry = index.get(next.id);
    if (!entry) {
      entry = { id: next.id, versions: [] };
      entries.push(entry);
      index.set(next.id, entry);
    }
    const duplicate = entry.versions.find(item => item.rev === next.rev);
    if (duplicate) {
      if (JSON.stringify(duplicate) !== JSON.stringify(next)) {
        throw conflict('caption-version', '同一版转录内容已经收到，不能改写', { id: next.id, rev: next.rev });
      }
      ignored.push({ id: next.id, rev: next.rev, reason: 'duplicate' });
      continue;
    }
    const previous = entry.versions.at(-1);
    if (previous && previous.rev > next.rev) {
      ignored.push({ id: next.id, rev: next.rev, reason: 'older' });
      continue;
    }
    entry.versions.push(next);
    changed.push({ id: next.id, rev: next.rev, previous: previous?.rev ?? null });
  }
  return { changed, ignored };
}

export function readVersions(state, program, id) {
  const rows = captionHistory(state, program, id);
  return rows.slice().reverse();
}
