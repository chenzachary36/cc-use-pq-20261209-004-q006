export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(value => value !== null && value !== undefined));
  return node;
}

export const button = (label, click, css) => el('button', { type: 'button', onclick: click, class: css }, label);
export const note = (value, role = 'status') => el('p', { role, class: 'notice' }, value);
export const label = (title, input) => el('label', { class: 'field' }, el('span', {}, title), input);
export const actions = (...items) => el('div', { class: 'actions' }, items);

export function select(title, items) {
  return el('select', { 'aria-label': title },
    items.map(item => el('option', { value: item.id }, item.title ?? item.label ?? item.name)));
}

export function details(title, message) {
  return el('header', { class: 'intro' }, el('h1', {}, title), message ? el('p', {}, message) : null);
}

export const version = value => 'v' + value;
export const timecode = time => (time / 1000).toFixed(3) + ' 秒';

export function table(headers, entries) {
  return el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, headers.map(title => el('th', { scope: 'col' }, title)))),
    el('tbody', {}, entries.map(row => el('tr', {}, row.map(value => el('td', {}, value))))),
  ));
}

export function controls(text, callback, output) {
  let token = crypto.randomUUID();
  const action = button(text, async () => {
    action.disabled = true;
    try {
      await callback(token);
    } catch (error) {
      if (error.name !== 'AbortError') output.replaceChildren(note(error.message, 'alert'));
    } finally {
      action.disabled = false;
    }
  }, 'primary');
  return { action, renew: () => { token = crypto.randomUUID(); } };
}

export function marked(item) {
  return el('article', { class: 'caption' },
    el('div', { class: 'caption-label' }, item.id + ' · ' + version(item.rev) + ' · ' + timecode(item.start) + '–' + timecode(item.end)),
    el('p', {}, item.text),
  );
}
