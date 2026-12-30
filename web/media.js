const get = id => document.getElementById(id);

export function source(entry, side = 'after') {
  return '/media/' + entry.project + '/' + entry.id + '/' + side + '/' + entry.study[side].id;
}

export function preview(entry, side = 'after') {
  const cached = entry.study[side].preview;
  const movie = !cached && entry.study[side].type.startsWith('video/');
  const media = document.createElement(movie ? 'video' : 'img');
  if (movie) {
    media.muted = true;
    media.preload = 'metadata';
    media.playsInline = true;
  } else {
    media.loading = 'eager';
    media.alt = '';
    media.decoding = 'async';
  }
  const original = source(entry, side);
  media.dataset.src = cached ? original.replace('/media/', '/preview/') : original;
  if (cached) media.onerror = () => {
    media.onerror = null;
    const fallback = preview({ ...entry, study: { [side]: { ...entry.study[side], preview: false } } }, side);
    fallback.src = original;
    media.replaceWith(fallback);
  };
  return media;
}

const surface = get('surface'), screen = get('screen');
let active, onPin, pins = [], arming = false;

function rect() {
  if (!active) return;
  const box = surface.getBoundingClientRect();
  const w = active.naturalWidth || active.videoWidth, h = active.naturalHeight || active.videoHeight;
  if (!(w && h && box.width && box.height)) return;
  const s = Math.min(box.width / w, box.height / h);
  return { x: (box.width - w * s) / 2, y: (box.height - h * s) / 2, width: w * s, height: h * s };
}

function align() {
  const target = rect();
  for (const [dot, place] of pins) {
    const delta = Math.abs((place.seconds ?? 0) - (active?.currentTime ?? 0));
    dot.hidden = !target || (place.seconds != null && delta > .16);
    if (dot.hidden) continue;
    dot.style.left = target.x + target.width * place.x + 'px';
    dot.style.top = target.y + target.height * place.y + 'px';
  }
}

new ResizeObserver(align).observe(surface);
export function markers(notes) {
  for (const [dot] of pins) dot.remove();
  pins = notes.filter(point => point.x != null).map(point => {
    const dot = document.createElement('button');
    dot.className = 'pin' + (point.id ? '' : ' draft');
    dot.textContent = point.label || '+';
    dot.title = point.body || 'Remove pin';
    dot.setAttribute('aria-label', dot.title);
    dot.onclick = e => { e.stopPropagation(); point.select?.(); };
    screen.append(dot);
    return [dot, point];
  });
  align();
}

export function playhead() {
  return active instanceof HTMLVideoElement ? Math.round(active.currentTime * 1000) / 1000 : undefined;
}
export function arm(value) {
  arming = Boolean(value);
  if (arming && active?.pause) active.pause();
  screen.classList.toggle('armed', arming);
  get('pin').setAttribute('aria-pressed', String(arming));
  if (active instanceof HTMLVideoElement) active.controls = !arming;
}
export const armed = () => arming;

surface.onclick = e => {
  if (!arming) return;
  const target = rect(), box = surface.getBoundingClientRect();
  if (!target) return;
  const x = (e.clientX - box.left - target.x) / target.width;
  const y = (e.clientY - box.top - target.y) / target.height;
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) onPin({ x, y, seconds: playhead() });
};

function seek(media, time, playing) {
  const apply = () => {
    if (media !== active) return;
    if (Number.isFinite(time)) media.currentTime = Math.min(media.duration, time);
    if (playing) media.play().catch(() => {});
  };
  if (media.readyState >= 1) apply();
  else media.addEventListener('loadedmetadata', apply, { once: true });
}

function clear() {
  for (const media of surface.children) {
    if (media instanceof HTMLVideoElement) {
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
  }
  active = undefined;
  surface.replaceChildren();
  markers([]);
  arm(false);
}

export function display(entry, side, pin, time) {
  onPin = pin;
  if (!entry?.study) { clear(); return; }
  if (active?.dataset.id !== String(entry.id)) {
    clear();
    for (const key of ['after', 'before']) {
      const asset = entry.study[key];
      if (!asset) continue;
      const video = asset.type.startsWith('video/');
      const el = document.createElement(video ? 'video' : 'img');
      if (video) {
        el.muted = el.playsInline = true;
        el.preload = 'auto';
        el.onloadedmetadata = align;
        el.ontimeupdate = align;
        el.onseeked = align;
      } else {
        el.alt = entry.title + (entry.study.before ? ', ' + key : '');
        el.onload = align;
      }
      el.dataset.id = entry.id;
      el.dataset.side = key;
      el.hidden = true;
      el.onerror = () => {
        el.dataset.error = 'true';
        if (active === el) get('mediaError').hidden = false;
      };
      el.src = source(entry, key);
      surface.append(el);
    }
  }
  const next = surface.querySelector('[data-side="' + side + '"]');
  const changed = active !== next, playback = active && !active.paused && active instanceof HTMLVideoElement;
  const at = time ?? playhead();
  if (changed) {
    if (active) {
      active.pause?.();
      active.hidden = true;
    }
    active = next;
    active.hidden = false;
    arm(false);
  }
  if (active instanceof HTMLVideoElement && (changed || time != null)) {
    if (time != null) active.pause();
    seek(active, at, time == null && playback);
  }
  get('which').textContent = entry.study.before ? (side === 'after' ? 'After' : 'Before') : '';
  get('which').hidden = !entry.study.before;
  get('mediaError').hidden = !active.dataset.error;
  get('original').href = source(entry, side);
  align();
}

export function expand(wide) {
  document.body.classList.toggle('wide', wide);
  for (const e of document.querySelectorAll('header, #tools, #strip, aside')) e.inert = wide;
  const label = wide ? 'Return to review' : 'Expand viewer';
  get('expand').title = label + ' (F)';
  get('expand').setAttribute('aria-label', label);
  get('expand').querySelector('path').setAttribute('d', wide
    ? 'M3 9H9V3M15 3v6h6M3 15H9v6m6 0v-6h6'
    : 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6');
  if (wide) get('expand').focus({ preventScroll: true });
}
