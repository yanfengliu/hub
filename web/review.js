import { arm, armed, display, expand, markers, playhead, preview } from './media.js';

const get = id => document.getElementById(id);
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
export const label = text => text.replaceAll('-', ' ').replace(/^./, x => x.toUpperCase());
export const status = { working: 'In progress', review: 'In review', blocked: 'Blocked', done: 'Complete' };
const timestamp = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
});
export const when = e => {
  const date = e.imported ? e.observed : e.created;
  return date ? timestamp.format(new Date(date)) : 'Imported';
};

function pair(term, value) {
  if (value != null && value !== '') get('meta').append(el('dt', term), el('dd', String(value)));
}
function detail(item, project, side) {
  const study = item.study;
  const prior = side === 'before';
  get('eyebrow').textContent = project.name + '  /  ' + label(item.stream);
  get('title').textContent = item.title;
  get('copy').textContent = prior ? study.beforeNote || 'In the updated view — ' + item.summary : item.summary;
  get('compose').hidden = Boolean(item.visualRetired);
  if (item.visualRetired) get('copy').append(' The visual has retired from the latest 100 updates.');
  const credit = get('credit');
  credit.replaceChildren(el('span', status[item.status], item.status), el('span', item.actor), el('span', when(item)));
  const open = get('openBuild');
  open.hidden = !(item.buildUrl || project.url);
  open.textContent = item.buildUrl ? 'Open build ↗' : 'Open project ↗';
  open.href = item.buildUrl ?? project.url ?? '#';
  get('question').hidden = !item.question;
  get('question').textContent = item.question ?? '';
  const meta = get('meta');
  meta.replaceChildren();
  pair('Version', item.stage && label(item.stage));
  pair('Revision', prior ? study?.beforeRevision : item.revision);
  pair('Camera', study?.camera);
  pair('Frame', study?.frame);
  pair('Seed', study?.seed);
  pair('Source', when(item));
  pair('Key', item.key);
  if (project.repo) {
    const link = el('a', 'Repository ↗');
    link.rel = 'noopener noreferrer';
    link.target = '_blank';
    link.href = project.repo;
    const value = el('dd');
    value.append(link);
    meta.append(el('dt', 'Code'), value);
  }
}

const strip = get('strip'), post = get('post'), note = get('note'), anchor = get('anchor');
const drafts = new Map();
const speaking = new Set();
let data, actions, thumbs, priorKey, marker;
const contextKey = () => data.item.id + ':' + data.side;
const mine = () => data.comments.filter(entry => entry.entryId === data.item.id);
const reveal = () => {
  const active = strip.querySelector('[aria-current=true]');
  if (!active) return;
  const x = active.offsetLeft;
  if (x < strip.scrollLeft + 2 || x + active.offsetWidth > strip.scrollLeft + strip.clientWidth - 2) {
    strip.scrollLeft = x + (active.offsetWidth - strip.clientWidth) / 2;
  }
};
new ResizeObserver(reveal).observe(strip);

const loader = new IntersectionObserver(changes => {
  for (const change of changes) if (change.isIntersecting) {
    const media = change.target;
    media.src = media.dataset.src;
    loader.unobserve(media);
  }
}, { root: strip, rootMargin: '0px 10%' });

function browse() {
  const { entries, item } = data;
  const index = entries.findIndex(row => row.id === item.id);
  const images = entries.map(entry => entry.id + (entry.study.after.preview ? '*' : '')).join(',');
  const active = document.activeElement?.parentElement === strip;
  if (thumbs !== images) {
    thumbs = images;
    loader.disconnect();
    strip.replaceChildren();
    for (const entry of entries) {
      const button = el('button');
      const thumb = preview(entry);
      button.title = entry.title + ' · ' + when(entry);
      button.dataset.id = entry.id;
      button.setAttribute('aria-label', entry.title);
      button.onclick = () => actions.show(entry);
      button.append(thumb);
      if (entries.length > 1 && entry === entries[0]) button.append(el('span', 'Newest', 'latest'));
      if (entry.study.after.type.startsWith('video/')) button.append(el('span', '▶'));
      strip.append(button);
      loader.observe(thumb);
    }
  }
  for (const button of strip.children) {
    const selected = Number(button.dataset.id) === item.id;
    button.tabIndex = selected ? 0 : -1;
    button.setAttribute('aria-current', String(selected));
    if (selected && active) button.focus({ preventScroll: true });
  }
  get('position').textContent = (index + 1) + ' / ' + entries.length;
  get('prev').disabled = index === 0;
  get('next').disabled = index === entries.length - 1;
  get('newest').disabled = index === 0;
  get('newest').textContent = index === 0 ? 'Newest first' : '← Jump to newest';
  get('order').hidden = entries.length <= 1;
  strip.hidden = entries.length <= 1;
  reveal();
  // Load the visible row immediately, before the observer's first callback.
  const left = strip.scrollLeft, right = left + strip.clientWidth;
  for (const button of strip.children) {
    if (button.offsetLeft > right) break;
    if (button.offsetLeft + button.offsetWidth < left) continue;
    const img = button.firstElementChild;
    if (!img.hasAttribute('src')) { img.src = img.dataset.src; loader.unobserve(img); }
  }
}

function locate(row) {
  if (row.side) actions.show(data.item, row.side, row);
  else get('feedback-' + row.id)?.focus();
}

function drawNotes(focus) {
  const notes = mine(), container = get('notes');
  const dots = [];
  container.replaceChildren();
  get('notesCount').textContent = notes.length || '';
  for (const [index, row] of [...notes].reverse().entries()) {
    const number = index + 1;
    const card = el('article', null, 'comment');
    card.id = 'feedback-' + row.id;
    card.tabIndex = -1;
    const line = el('div', null, 'line');
    const place = [row.x != null ? String(number) : '', row.side && label(row.side),
      row.seconds != null ? row.seconds.toFixed(2) + ' s' : ''].filter(Boolean).join(' · ');
    if (place) {
      const go = el('button', place, 'where');
      go.onclick = () => locate(row);
      line.append(go);
    }
    line.append(el('span', label(row.state)));
    const change = el('button', row.state === 'resolved' ? 'Reopen' : 'Resolve', 'resolve');
    change.onclick = () => actions.resolve(row);
    line.append(change);
    card.append(line, el('p', row.body));
    if (row.note) card.append(el('p', row.note, 'reply'));
    container.prepend(card);
    if (row.side === data.side && row.x != null && (row.state !== 'resolved' || focus?.id === row.id)) {
      dots.push({ ...row, label: number, select: () => {
        expand(false);
        card.focus();
      } });
    }
  }
  if (marker) dots.push({ ...marker, select: unpin });
  markers(dots);
  if (focus) get('feedback-' + focus.id)?.focus();
}

function sync() {
  post.disabled = !note.value.trim() || speaking.has(contextKey());
  anchor.hidden = !data.item.study;
  anchor.textContent = marker ? 'Remove pin' : armed() ? 'Click on the frame' : 'Pin on frame';
  const key = contextKey();
  if (marker || note.value) drafts.set(key, { marker, body: note.value });
  else drafts.delete(key);
}
function unpin() {
  marker = undefined;
  arm(false);
  drawNotes();
  sync();
}
function togglePin() {
  if (marker || armed()) return unpin();
  arm(true);
  sync();
}
function placePin(point) {
  marker = point;
  arm(false);
  if (document.body.classList.contains('wide')) expand(false);
  drawNotes();
  sync();
  note.focus();
}

export function review(state, handlers) {
  data = state;
  actions = handlers;
  const { item, project, side, focus } = data;
  const key = contextKey();
  // On a short screen the lower edge of the document can otherwise lift
  // the entire viewer when the shorter caption replaces the longer one.
  const same = priorKey?.split(':')[0] === String(item.id);
  document.body.style.minHeight = same && window.scrollY ? Math.ceil(window.scrollY + innerHeight) + 'px' : '';
  if (priorKey !== key) {
    const draft = drafts.get(key);
    marker = draft?.marker;
    note.value = draft?.body ?? '';
    if (!same) {
      get('details').parentElement.scrollTop = 0;
      get('meta').hidden = true;
      get('specs').setAttribute('aria-expanded', 'false');
    }
    priorKey = key;
  }
  get('review').classList.toggle('no-media', !item.study);
  detail(item, project, side);
  const compare = get('compare');
  compare.disabled = !item.study?.before;
  compare.querySelector('span').textContent = side === 'before' ? 'Show after' : 'Show before';
  display(item, side, placePin, focus?.seconds ?? undefined);
  if (item.study) browse();
  else strip.hidden = true;
  drawNotes(focus);
  sync();
}

export function hideReview() {
  priorKey = undefined;
  document.body.style.minHeight = '';
  display();
  expand(false);
}

get('pin').onclick = anchor.onclick = togglePin;
get('expand').onclick = () => expand(!document.body.classList.contains('wide'));
get('specs').onclick = () => {
  get('meta').hidden = !get('meta').hidden;
  get('specs').setAttribute('aria-expanded', String(!get('meta').hidden));
};
get('compare').onclick = () => {
  if (data.item.study?.before) actions.show(data.item, data.side === 'after' ? 'before' : 'after');
};
function step(shift) {
  const list = data.entries;
  const pos = list.findIndex(row => row.id === data.item.id);
  if (list[pos + shift]) actions.show(list[pos + shift]);
}
get('newest').onclick = () => actions.show(data.entries[0]);
get('prev').onclick = () => step(-1);
get('next').onclick = () => step(1);
note.oninput = sync;
note.onkeydown = e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    post.click();
  }
};
get('compose').onsubmit = async e => {
  e.preventDefault();
  if (post.disabled) return;
  const key = contextKey();
  const { item, side } = data;
  const body = note.value.trim();
  const target = item.study ? { side, seconds: playhead(), ...marker } : {};
  const previous = note.value;
  speaking.add(key);
  sync();
  try {
    const ok = await actions.save(item.project, { entryId: item.id, body, ...target });
    if (ok && drafts.get(key)?.body === previous) {
      drafts.delete(key);
      if (contextKey() === key) {
        note.value = '';
        unpin();
      }
    }
  } finally {
    speaking.delete(key);
    if (key === contextKey()) sync();
  }
};

export function shortcut(e) {
  if (e.key === 'Escape') {
    if (armed()) { arm(false); sync(); }
    else if (document.body.classList.contains('wide')) expand(false);
    else if (marker) unpin();
    return;
  }
  if (!data?.item.study) return;
  const command = { arrowleft: 'prev', arrowright: 'next', home: 'newest', b: 'compare', p: 'pin', f: 'expand' }[e.key.toLowerCase()];
  if (command) {
    e.preventDefault();
    if (!e.repeat || e.key.startsWith('Arrow')) get(command).click();
  }
}
