export class DeskError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const invalid = (code, message) => new DeskError(400, code, message);
export const absent = (code, message) => new DeskError(404, code, message);
export const conflict = (code, message, details) => new DeskError(409, code, message, details);

export const programs = [
  { id: 'garden', title: '屋顶花园讲解', group: '青屿工作室' },
  { id: 'lights', title: '灯具使用说明', group: '青屿工作室' },
  { id: 'books', title: '旧书修订交流', group: '远岸工作室' },
];

export const staff = [
  { id: 'ming', name: '齐明' },
  { id: 'lin', name: '宋林' },
];

export const topics = [
  { id: 'claim', label: '介绍有待核证' },
  { id: 'context', label: '前后语境缺失' },
  { id: 'correction', label: '本场更正待确认' },
];

export const outcomes = [
  { id: 'clear', label: '无需处置' },
  { id: 'clarify', label: '要求补充说明' },
  { id: 'hold', label: '暂停发布片段' },
];

const compactId = /^[a-z][a-z0-9-]{0,31}$/;

export function identify(raw, kind = '标识') {
  if (typeof raw !== 'string' || !compactId.test(raw)) {
    throw invalid('identifier', kind + '须使用小写字母、数字或短横线');
  }
  return raw;
}

function lookup(items, id, code, label) {
  const result = items.find(item => item.id === id);
  if (!result) throw absent(code, label + '不存在');
  return result;
}

export const programOf = id => lookup(programs, id, 'program', '节目');
export const reviewerOf = id => lookup(staff, id, 'reviewer', '审核员');
export const topicOf = id => lookup(topics, id, 'topic', '复核事由');
export const outcomeOf = id => lookup(outcomes, id, 'outcome', '处置结论');

export function text(value, label, length) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (normalized.length === 0 || normalized.length > length) {
    throw invalid('text', label + '需为 1 到 ' + length + ' 字的文字');
  }
  return normalized;
}

export function integer(value, label, min, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw invalid('number', label + '须在有效范围内');
  }
  return value;
}

export function revision(value) {
  return integer(value, '版本', 1);
}

export function operationId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(value)) {
    throw invalid('request', '操作编号无效');
  }
  return value;
}

export function windowOf(value) {
  const start = integer(value?.start, '起点', 0, 86400000);
  const end = integer(value?.end, '终点', 1, 86400000);
  if (end <= start) throw invalid('window', '片段终点须晚于起点');
  return { start, end };
}

export function batchOf(value) {
  if (!Array.isArray(value) || !value.length || value.length > 50) {
    throw invalid('batch', '单次可交付 1 到 50 条转录片段');
  }
  return value;
}
