import { el, review, hideReview, label, status, shortcut, when } from './review.js';
import { preview, expand } from './media.js';

const get = id => document.getElementById(id);
const project = id => db.projects.find(p => p.id === id);
const byId = id => db.entries.find(e => e.id === id);
let db, tag, page, filter, side, item, note, search = '';
let active = true, stateID = 0, pending = 0;
let feedbackFilter = 'unresolved', activityFilter = 'latest';

function route(visit = true) {
  const url = new URL(location.href);
  const [a, b, c] = url.hash.slice(1).split('/');
  page = ['review', 'activity', 'feedback'].includes(a) ? a : 'review';
  filter = url.searchParams.get('project') || '';
  search = (url.searchParams.get('q') || '').slice(0, 120);
  item = db.entries.find(e => e.project === b && e.key === c);
  side = url.searchParams.get('side') === 'before' && item?.study?.before ? 'before' : 'after';
  note = visit ? db.feedback.find(f => f.entryId === item?.id && f.id === Number(url.searchParams.get('pin'))) : undefined;
  if (filter && !project(filter)) filter = '';
  if (b && c && !item) return false;
  return true;
}
function link() {
  const u = new URL('/', location.href);
  if (filter) u.searchParams.set('project', filter);
  if (search) u.searchParams.set('q', search);
  if (page === 'review' && item) {
    u.hash = 'review/' + item.project + '/' + item.key;
    if (side === 'before') u.searchParams.set('side', side);
    if (note) u.searchParams.set('pin', note.id);
  } else u.hash = page;
  return u;
}
function navigate(replace) {
  const url = link();
  if (url.href !== location.href) history[replace ? 'replaceState' : 'pushState'](null, '', url);
  render();
}
function show(next, nextSide = 'after', pin) {
  const replace = page === 'review' && item?.id === next.id;
  if (page !== 'review') search = '';
  // The thumbnail's click handler can outlive a feedback-only refresh.
  item = byId(next.id);
  page = 'review';
  side = nextSide;
  note = pin;
  navigate(replace);
}
// A section remembers its own query. A deliberate visit to the logo or
// empty-state reset always starts from the newest study.
const places = new Map();
function section(dest, id = filter, start = false) {
  const prior = start ? null : places.get(dest + '/' + id);
  page = dest;
  filter = id;
  item = prior && byId(prior.id);
  side = prior?.side ?? 'after';
  search = prior?.search ?? '';
  note = undefined;
  expand(false);
  navigate(false);
}

const scroll = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    target.src = target.dataset.src;
    scroll.unobserve(target);
  }
});
function projectTabs() {
  const bar = get('projects');
  const picker = get('projectPicker');
  const all = { id: '', name: 'All projects' };
  const active = new Set(db.entries.map(entry => entry.project));
  const options = [all, ...db.projects.filter(p => active.has(p.id) || p.id === filter)];
  const version = JSON.stringify([options, db.projects]);
  if (bar.dataset.version !== version) {
    bar.dataset.version = version;
    picker.replaceChildren();
    for (const p of [all, ...db.projects.toSorted((a, b) => a.name.localeCompare(b.name))]) {
      picker.add(new Option(p.name, p.id));
    }
    get('projectCount').textContent = 'Browse (' + db.projects.length + ')';
    bar.replaceChildren();
    for (const p of options) {
      const button = el('button', p.name);
      button.dataset.project = p.id;
      button.onclick = () => section(page, p.id);
      bar.append(button);
    }
  }
  picker.value = filter;
  for (const b of bar.children) b.setAttribute('aria-current', String(filter === b.dataset.project));
  const selected = bar.querySelector('[aria-current=true]');
  if (selected.offsetLeft < bar.scrollLeft || selected.offsetLeft + selected.offsetWidth > bar.scrollLeft + bar.clientWidth)
    bar.scrollLeft = selected.offsetLeft - (bar.clientWidth - selected.offsetWidth) / 2;
}
get('projectPicker').onchange = e => section(page, e.target.value);
function empty(title, subtitle, command) {
  const block = get('empty');
  block.hidden = false;
  block.querySelector('h1').textContent = title;
  block.querySelector('p').textContent = subtitle;
  block.querySelector('pre').textContent = command || '';
  block.querySelector('pre').hidden = !command;
  const reset = block.querySelector('button');
  reset.hidden = !search && !filter;
  reset.textContent = 'Show all projects';
  reset.onclick = () => section(page, '', true);
}

function row(entry, comment) {
  const card = el('article', null, 'row');
  const media = el('button', null, 'poster');
  media.setAttribute('aria-label', 'Open ' + entry.title);
  const go = () => show(entry, comment?.side, comment);
  media.onclick = go;
  if (entry.study) {
    const thumb = preview(entry, comment?.side);
    scroll.observe(thumb);
    media.append(thumb);
  } else media.textContent = '↗';
  const copy = el('div', null, 'excerpt');
  copy.append(el('div', project(entry.project).name + ' / ' + label(entry.stream), 'eyebrow'));
  const title = el('button', entry.title, 'title');
  title.onclick = go;
  copy.append(title, el('p', comment ? comment.body : entry.question || entry.summary));
  if (comment?.note) copy.append(el('p', comment.note, 'reply'));
  const attrs = comment
    ? [comment.side && label(comment.side), comment.seconds != null && comment.seconds.toFixed(2) + ' s',
       (comment.side === 'before' ? entry.study.beforeRevision : entry.revision)?.slice(0, 8), new Date(comment.created).toLocaleDateString()]
    : [entry.actor, entry.stage && label(entry.stage), entry.revision?.slice(0, 8), when(entry)];
  copy.append(el('small', attrs.filter(Boolean).join('  ·  ')));
  const outcome = el('div', null, 'outcome');
  outcome.append(el('span', comment ? label(comment.state) : status[entry.status], comment?.state || entry.status));
  if (comment) {
    const change = el('button', comment.state === 'resolved' ? 'Reopen' : 'Resolve');
    change.onclick = () => resolve(comment);
    outcome.append(change);
  } else {
    const url = entry.buildUrl || project(entry.project).url;
    if (url) {
      const open = el('a', entry.buildUrl ? 'Open build ↗' : 'Open project ↗');
      open.href = url;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      outcome.append(open);
    }
  }
  card.append(media, copy, outcome);
  return card;
}

function list(entries, query) {
  const feed = get('list'), desk = page === 'activity';
  const bar = el('div', null, 'line heading');
  bar.append(el('h1', desk ? 'Activity' : 'Feedback'));
  const filters = desk
    ? { latest: 'Latest per stream', decisions: 'Decisions', history: 'All updates' }
    : { unresolved: 'Unresolved', resolved: 'Resolved', all: 'All notes' };
  const select = el('select');
  select.setAttribute('aria-label', 'Filter ' + page);
  for (const [key, text] of Object.entries(filters)) select.add(new Option(text, key));
  select.value = desk ? activityFilter : feedbackFilter;
  select.onchange = () => {
    if (desk) activityFilter = select.value;
    else feedbackFilter = select.value;
    render();
  };
  bar.append(select);
  feed.replaceChildren(bar);
  if (desk) {
    const seen = new Set();
    for (const entry of entries) {
      const key = entry.project + '/' + entry.stream;
      if (activityFilter !== 'history' && seen.has(key)) continue;
      seen.add(key);
      if (activityFilter === 'decisions' && !entry.question && entry.status !== 'blocked') continue;
      feed.append(row(entry));
    }
  } else {
    for (const comment of db.feedback) {
      const entry = byId(comment.entryId);
      if (filter && entry.project !== filter) continue;
      if (query && !entries.includes(entry) && ![comment.body, comment.note].join(' ').toLowerCase().includes(query)) continue;
      if (feedbackFilter !== 'all' && (comment.state === 'resolved') !== (feedbackFilter === 'resolved')) continue;
      feed.append(row(entry, comment));
    }
  }
  if (feed.children.length === 1) empty(desk ? 'No matching updates' : 'No matching feedback',
    desk ? 'Try a different project or filter.' : 'Leave a note in Review and it will appear here.');
}

function render() {
  for (const tab of get('pages').children) tab.setAttribute('aria-current', String(tab.dataset.page === page));
  const searchBox = get('search');
  if (searchBox.value !== search) searchBox.value = search;
  searchBox.placeholder = { review: 'Search studies', activity: 'Search updates', feedback: 'Search feedback' }[page];
  projectTabs();
  get('empty').hidden = true;
  get('review').hidden = page !== 'review' || !db.projects.length;
  get('list').hidden = page === 'review' || !db.projects.length;
  const count = db.feedback.filter(f => f.state !== 'resolved' && (!filter || f.project === filter)).length;
  get('count').textContent = count;
  get('count').hidden = !count;
  scroll.disconnect();
  const q = search.trim().toLowerCase();
  if (page !== 'review') places.set(page + '/' + filter, { search });
  const found = db.entries.filter(e => (!filter || e.project === filter) && (!q || [
    e.title, project(e.project).name, e.actor, e.stream, e.key, e.question, e.summary, e.revision,
    e.study?.camera, e.study?.beforeNote, e.study?.beforeRevision,
  ].join(' ').toLowerCase().includes(q)));
  document.title = label(page) + ' · Hub';
  if (!db.projects.length) {
    hideReview();
    return empty('Bring a project into Hub', 'Register its folder from the Hub checkout, then submit an update.',
      'node bin/hub.mjs register demo "Demo" ../demo');
  }
  if (page !== 'review') {
    hideReview();
    get('list').hidden = false;
    return list(found, q);
  }
  const visual = found.filter(e => e.study && !e.feedbackOnly);
  if (!item || !found.includes(item)) {
    item = visual[0] || found[0];
    note = undefined;
    side = 'after';
    history.replaceState(null, '', link());
  }
  if (!item) {
    get('review').hidden = true;
    hideReview();
    return empty(search ? 'No matching studies' : 'Waiting for a first update',
      search ? 'Try another phrase or project.' : 'Use submit_progress or the Hub command line to share a change.');
  }
  places.set('review/' + filter, { id: item.id, side, search });
  document.title = item.title + ' · Hub';
  get('review').hidden = false;
  review({ entries: item.feedbackOnly ? [item] : visual, item, project: project(item.project), comments: db.feedback, side, focus: note },
    { show, save: (id, value) => write(id, 'feedback', value), resolve });
  note = undefined;
}

async function refresh(force = false) {
  const version = ++stateID;
  const headers = { 'X-Hub': '1' };
  if (tag && !force) headers['If-None-Match'] = tag;
  try {
    const reply = await fetch('/api/desk', { headers });
    if (stateID !== version) return;
    if (reply.status !== 304 && !reply.ok) throw new Error();
    get('network').textContent = 'Local';
    document.body.classList.remove('offline');
    if (reply.status === 304) return;
    const updated = await reply.json();
    if (version !== stateID) return;
    tag = reply.headers.get('etag');
    const visit = !db;
    db = updated;
    if (route(visit)) render();
    else {
      get('review').hidden = get('list').hidden = true;
      empty('Study unavailable', 'This link refers to a study outside the current library.');
    }
  } catch {
    get('network').textContent = 'Offline';
    document.body.classList.add('offline');
    if (!db) empty('Waiting for Hub', 'Start the local server to reconnect.');
  }
}
function message(text) { get('status').textContent = text; }
async function write(project, target, body) {
  pending++;
  try {
    const result = await fetch('/api/' + project + '/' + target, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub': '1' },
      body: JSON.stringify(body),
    });
    if (!result.ok) { message((await result.json()).error); return false; }
    message('');
    await refresh(true);
    return true;
  } catch {
    message('Connection interrupted. Check Feedback before retrying.');
    return false;
  } finally {
    pending--;
  }
}
function resolve(row) {
  return write(row.project, 'resolve', { id: row.id, resolved: row.state !== 'resolved' });
}

for (const tab of get('pages').children) {
  tab.onclick = e => { e.preventDefault(); section(tab.dataset.page); };
}
get('brand').onclick = e => { e.preventDefault(); section('review', '', true); };
get('search').oninput = e => {
  search = e.target.value;
  item = note = undefined;
  side = 'after';
  navigate(true);
};
window.onpopstate = () => { if (db) { route(); render(); } };
const dialog = get('shortcuts');
get('keys').onclick = () => dialog.showModal();
dialog.querySelector('button').onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
window.onkeydown = e => {
  if (e.altKey || e.ctrlKey || e.metaKey || dialog.open) return;
  if (['INPUT', 'TEXTAREA', 'SELECT', 'VIDEO'].includes(e.target.tagName)) {
    if (e.key === 'Escape' && !e.target.value) e.target.blur();
    return;
  }
  if (e.key === '?') dialog.showModal();
  else if (e.key === '/' && !document.body.classList.contains('wide')) { e.preventDefault(); get('search').focus(); }
  else if (page === 'review' && item) shortcut(e);
};
document.addEventListener('visibilitychange', () => {
  active = !document.hidden;
  if (active && !pending) refresh();
});
setInterval(() => { if (active && !pending) refresh(); }, 4500);
await refresh(true);
