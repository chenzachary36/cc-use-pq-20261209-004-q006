import { outcomes, programs, staff, topics } from '../intake/contracts.js';

const insist = (condition, label) => {
  if (!condition) throw Error('归档校验失败：' + label);
};
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const idOf = (rows, id) => rows.some(row => row.id === id);
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function verifyCaptions(state) {
  const index = new Map();
  for (const program of programs) {
    const items = state.captions?.[program.id];
    insist(Array.isArray(items), '缺少节目转录');
    for (const item of items) {
      const key = program.id + '/' + item.id;
      insist(typeof item.id === 'string' && !index.has(key), '片段标识重复');
      insist(Array.isArray(item.versions) && item.versions.length, '缺少转录版本');
      let previous = 0;
      for (const entry of item.versions) {
        insist(entry.id === item.id && Number.isInteger(entry.rev) && entry.rev > previous, '转录版本乱序');
        insist(Number.isInteger(entry.start) && Number.isInteger(entry.end) && entry.start >= 0 && entry.start < entry.end &&
          typeof entry.text === 'string' && entry.text.length > 0, '片段边界或内容非法');
        previous = entry.rev;
      }
      index.set(key, item.versions);
    }
  }
  return index;
}

function verifyEvidence(index, record, evidence, label) {
  insist(Array.isArray(evidence), label);
  const seen = new Set();
  for (const marker of evidence) {
    const versions = index.get(record.program + '/' + marker.id) ?? [];
    insist(!seen.has(marker.id) && versions.some(item => same(item, marker)), label);
    seen.add(marker.id);
  }
}

function verifyCase(record, index, nextCase) {
  insist(/^R[1-9]\d*$/.test(record.id) && Number(record.id.slice(1)) < nextCase &&
    idOf(programs, record.program) && idOf(topics, record.topic) && idOf(staff, record.owner), '案卷身份不完整');
  insist(Number.isInteger(record.rev) && record.rev > 0 && Array.isArray(record.events) &&
    record.events.length === record.rev && record.events[0].type === 'open' &&
    Array.isArray(record.decisions), '案卷版本不连贯');
  verifyEvidence(index, record, record.evidence, '当前证据无法找回');
  let phase = 'open';
  let decisionIndex = 0;
  for (const [i, event] of record.events.entries()) {
    insist(event.rev === i + 1 && idOf(staff, event.by) && time(event.at), '办理历史版本或时间非法');
    switch (event.type) {
      case 'open':
        insist(i === 0, '重复登记');
        break;
      case 'claim':
      case 'annotate':
        insist(phase === 'open', '已结案案卷被直接改写');
        break;
      case 'decide': {
        const decision = record.decisions[decisionIndex++];
        insist(phase === 'open' && decision?.caseRev === event.rev && time(decision.at) &&
          idOf(outcomes, decision.outcome) && decision.by === event.by &&
          typeof decision.reason === 'string', '历史结论与办理事件不符');
        verifyEvidence(index, record, decision.evidence, '历史结论证据被改写');
        phase = 'closed';
        break;
      }
      case 'reopen':
        insist(phase === 'closed', '重复打开案卷');
        phase = 'open';
        break;
      default:
        insist(false, '未知办理事件');
    }
  }
  insist(record.phase === phase && decisionIndex === record.decisions.length, '办理状态与历史不符');
}

const handoverStatuses = ['pending', 'accepted', 'rejected'];
const markerStatuses = ['current', 'superseded', 'unavailable', 'missing'];

function verifyHandovers(state) {
  insist(Array.isArray(state.handovers) && Number.isInteger(state.nextHandover) &&
    state.nextHandover > state.handovers.length, '离线补交材料编号不完整');
  const seen = new Set();
  for (const pack of state.handovers) {
    insist(/^H[1-9]\d*$/.test(pack.id) && Number(pack.id.slice(1)) < state.nextHandover &&
      !seen.has(pack.id), '补交材料编号重复');
    seen.add(pack.id);
    insist(idOf(state.cases, pack.case) && idOf(staff, pack.by), '补交材料归属不完整');
    insist(handoverStatuses.includes(pack.status) && time(pack.deliveredAt) &&
      Number.isInteger(pack.seq) && pack.seq >= 1 && pack.seq <= state.seq &&
      typeof pack.note === 'string' && pack.note.length > 0 &&
      Number.isInteger(pack.baseRev) && pack.baseRev >= 1, '补交材料信息非法');
    insist(Array.isArray(pack.markers) && pack.markers.length && pack.markers.length <= 25, '补交片段为空或超限');
    const ids = new Set();
    for (const marker of pack.markers) {
      insist(!ids.has(marker.id), '补交片段重复');
      ids.add(marker.id);
      insist(markerStatuses.includes(marker.status), '补交片段状态非法');
      if (marker.status === 'missing') {
        insist(marker.snapshot === null, '缺失片段不应附带内容');
      } else {
        const index = state.captions[state.cases.find(item => item.id === pack.case).program] ?? [];
        const versions = index.find(item => item.id === marker.id)?.versions ?? [];
        insist(versions.some(item => same(item, marker.snapshot)), '补交片段快照无法找回');
      }
      if (marker.status !== 'missing') insist(Number.isInteger(marker.pinned) && marker.pinned >= 1, '补交片段版本非法');
    }
    if (pack.status === 'pending') {
      insist(pack.resolvedAt === null && pack.resolvedBy === null && pack.resolution === null &&
        pack.adoptedCaseRev === null, '待处理材料不应有结论');
    } else {
      insist(time(pack.resolvedAt) && idOf(staff, pack.resolvedBy) &&
        typeof pack.resolution === 'string' && pack.resolution.length > 0, '材料处理结论不完整');
      if (pack.status === 'accepted') {
        insist(Number.isInteger(pack.adoptedCaseRev) && pack.adoptedCaseRev >= 1, '采纳记录缺少案卷版本');
      } else insist(pack.adoptedCaseRev === null, '不采用的材料不应记录采纳版本');
    }
  }
}

export function auditArchive(state) {
  insist(state?.schema === 1 && Number.isInteger(state.seq) && state.seq >= 0 &&
    Number.isInteger(state.nextCase) && state.nextCase > 0 && Array.isArray(state.cases) &&
    state.operations && Object.getPrototypeOf(state.operations) === Object.prototype, '格式未知');
  const index = verifyCaptions(state);
  const seen = new Set();
  for (const record of state.cases) {
    insist(!seen.has(record.id), '案卷编号重复');
    verifyCase(record, index, state.nextCase);
    seen.add(record.id);
  }
  verifyHandovers(state);
  const sequences = new Set();
  for (const receipt of Object.values(state.operations)) {
    insist(typeof receipt.version === 'string' && Number.isInteger(receipt.seq) &&
      receipt.seq >= 1 && receipt.seq <= state.seq && !sequences.has(receipt.seq) && receipt.result, '操作凭证非法');
    sequences.add(receipt.seq);
  }
  insist(sequences.size === state.seq, '操作凭证不完整');
}
