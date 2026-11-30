// Kit shell: sidebar, search / paste-anything, home, and loading a tool module.
import { CATEGORIES, TOOLS, byId } from '/tools/registry.js';
import { h, clear, store, toast } from '/ui.js';

const CAT_ICONS = {
  security: '<path d="M12 3 4 6v6c0 5 3.4 8.4 8 9 4.6-.6 8-4 8-9V6l-8-3z"/><path d="m9 12 2 2 4-4"/>',
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  pdf: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  dev: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14"/>',
  data: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  text: '<path d="M4 6h16M4 12h10M4 18h14"/>',
  gen: '<path d="m12 3 2.2 5.3L20 9l-4.4 3.8L17 18.5 12 15.6 7 18.5l1.4-5.7L4 9l5.8-.7z"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  home: '<path d="M3 11 12 4l9 7M5 10v10h14V10"/>',
};
const svg = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const catIcon = cat => h('span', { class: `cat-ico cat-${cat}`, html: svg(CAT_ICONS[cat] || CAT_ICONS.dev) });

const main = document.getElementById('main');
const side = document.getElementById('side');
const search = document.getElementById('search');
const results = document.getElementById('results');

// ------------------------------------------------------------------ favourites + recents
const favs = () => store.get('favs', ['ip', 'pdf-edit', 'dns', 'json', 'password', 'hash']);
const recents = () => store.get('recents', []);
function toggleFav(id) {
  const f = favs();
  store.set('favs', f.includes(id) ? f.filter(x => x !== id) : [...f, id]);
  renderSide();
}
function pushRecent(id) {
  store.set('recents', [id, ...recents().filter(x => x !== id)].slice(0, 8));
}

// ------------------------------------------------------------------ theme
const root = document.documentElement;
const savedTheme = store.get('theme', null);
if (savedTheme) root.dataset.theme = savedTheme;
document.getElementById('theme').onclick = () => {
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  store.set('theme', root.dataset.theme);
};

// ------------------------------------------------------------------ sidebar
function renderSide() {
  const route = parseRoute();
  const link = (href, icon, label, count, on) =>
    h('a', { href, class: on ? 'on' : '' }, h('span', { html: svg(icon, 17) }), label,
      count != null ? h('span', { class: 'count' }, count) : null);
  clear(side,
    link('#/', CAT_ICONS.home, 'Home', null, route.view === 'home'),
    link('#/c/favorites', CAT_ICONS.star, 'Favorites', favs().length, route.cat === 'favorites'),
    h('div', { class: 'sep' }),
    h('div', { class: 'side-label' }, 'Categories'),
    CATEGORIES.map(c => link(`#/c/${c.id}`, CAT_ICONS[c.id], c.name, TOOLS.filter(t => t.cat === c.id).length,
      route.cat === c.id || (route.tool && byId[route.tool]?.cat === c.id))));
}

// ------------------------------------------------------------------ search + paste-anything
function score(tool, q) {
  const name = tool.name.toLowerCase(), hay = `${tool.name} ${tool.kw || ''} ${tool.desc}`.toLowerCase();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return 0;
  let s = 0;
  for (const w of words) {
    if (name.startsWith(w)) s += 6;
    else if (name.includes(w)) s += 4;
    else if ((tool.kw || '').toLowerCase().split(/\s+/).some(k => k.startsWith(w))) s += 3;
    else if (hay.includes(w)) s += 1;
    else return 0;
  }
  return s;
}

// Tools whose detect() sees the whole pasted value; the rest only see single-line pastes.
const MULTILINE = new Set(['email-headers', 'ioc', 'svg-to-png', 'safe-links', 'docker-compose']);

/** Tools whose detect() matches the pasted value, most specific first. */
export function detectTools(value) {
  const v = value.trim();
  if (!v || v.length > 200_000) return [];
  const single = v.split('\n').length === 1 ? v : null;
  return TOOLS.filter(t => {
    if (!t.detect) return false;
    try { return t.detect(MULTILINE.has(t.id) ? v : (single ?? '\u0000')); } catch { return false; }
  });
}

let sel = 0, items = [];
let pastedRaw = null; // multi-line paste: <input> flattens newlines, so keep the original
const currentQuery = () => (pastedRaw && pastedRaw.replace(/\s+/g, '') === search.value.replace(/\s+/g, '') ? pastedRaw : search.value);
function renderResults() {
  const q = currentQuery();
  if (!q.trim()) { results.hidden = true; items = []; return; }
  const detected = detectTools(q).slice(0, 4);
  const matches = TOOLS.map(t => [t, score(t, q)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t);
  items = [...detected.map(t => ({ t, withQ: true })), ...matches.filter(t => !detected.includes(t)).map(t => ({ t, withQ: false }))];
  sel = 0;
  if (!items.length) {
    clear(results, h('div', { class: 'res' }, h('span', { class: 'muted' }, 'No tool matches. Try a word like "pdf", "dns" or "hash".')));
    results.hidden = false;
    return;
  }
  const row = (it, i) => h('a', {
    class: `res ${i === sel ? 'sel' : ''}`, href: href(it), role: 'option',
    onmousedown: e => e.preventDefault(), onclick: () => closeSearch(),
  }, catIcon(it.t.cat), h('div', { class: 'res-text' }, h('div', { class: 'res-name' }, it.t.name, serverBadge(it.t)), h('div', { class: 'res-desc' }, it.t.desc)),
  it.withQ ? h('span', { class: 'why' }, 'Use pasted value ↵') : null);
  const nodes = [];
  if (detected.length) nodes.push(h('div', { class: 'grp' }, 'Looks like input for'));
  items.forEach((it, i) => {
    if (i === detected.length && matches.length && detected.length) nodes.push(h('div', { class: 'grp' }, 'Tools'));
    nodes.push(row(it, i));
  });
  clear(results, nodes);
  results.hidden = false;
}
function href(it) {
  if (!it.withQ) return `#/${it.t.id}`;
  const q = currentQuery().trim();
  if (q.length > 1500 || q.includes('\n')) {  // too big or multi-line for a URL: hand off in session storage
    try { sessionStorage.setItem('kit:handoff', q); } catch { /* ignore */ }
    return `#/${it.t.id}?q=@handoff`;
  }
  return `#/${it.t.id}?q=${encodeURIComponent(q)}`;
}
function closeSearch() { results.hidden = true; search.value = ''; pastedRaw = null; search.blur(); }

search.addEventListener('input', renderResults);
search.addEventListener('paste', e => {
  const t = e.clipboardData?.getData('text');
  if (t && t.includes('\n')) { pastedRaw = t.trim(); }
});
search.addEventListener('focus', renderResults);
search.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 120));
search.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!items.length) return;
    sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    [...results.querySelectorAll('.res')].forEach((r, i) => r.classList.toggle('sel', i === sel));
    results.querySelectorAll('.res')[sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter' && items[sel]) {
    e.preventDefault();
    const target = href(items[sel]);
    closeSearch();
    location.hash = target;
  } else if (e.key === 'Escape') {
    closeSearch();
  }
});
document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if ((e.key === '/' && !typing) || (e.key === 'k' && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    search.focus();
    search.select();
  }
});
document.getElementById('nav-toggle').onclick = () => document.body.classList.toggle('nav-open');
side.addEventListener('click', e => { if (e.target.closest('a')) document.body.classList.remove('nav-open'); });

// ------------------------------------------------------------------ routing
function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(qs || ''));
  if (!path) return { view: 'home', params };
  if (path.startsWith('c/')) return { view: 'cat', cat: path.slice(2), params };
  return { view: 'tool', tool: path, params };
}

// Tools that send data to the Kit server (and on to third parties) are labelled everywhere
// they appear; the rest run entirely in the browser.
const serverBadge = t => (t.server ? h('span', { class: 'badge warn srv', title: t.server }, 'Server') : null);

const tile = t => h('a', { class: 'tile', href: `#/${t.id}` }, catIcon(t.cat),
  h('div', { class: 't-text' }, h('div', { class: 't-name' }, t.name, serverBadge(t)), h('div', { class: 't-desc' }, t.desc)));

function renderHome() {
  document.title = 'Kit';
  const fav = favs().map(id => byId[id]).filter(Boolean);
  const rec = recents().map(id => byId[id]).filter(Boolean).filter(t => !fav.includes(t)).slice(0, 4);
  clear(main,
    h('div', { class: 'hero' }, h('h1', null, 'Kit'),
      h('p', null, 'Press ', h('kbd', null, '/'), ' and type a tool name, or paste an IP, domain, hash, URL, JWT, timestamp or raw email headers to jump straight to the right tool.')),
    fav.length ? [h('div', { class: 'section-h' }, h('h2', null, 'Favorites'), h('span', null, 'Star any tool to pin it here')),
      h('div', { class: 'tiles' }, fav.map(tile))] : null,
    rec.length ? [h('div', { class: 'section-h' }, h('h2', null, 'Recent')), h('div', { class: 'tiles' }, rec.map(tile))] : null,
    CATEGORIES.map(c => [
      h('div', { class: 'section-h' }, h('h2', null, c.name), h('span', null, c.desc)),
      h('div', { class: 'tiles' }, TOOLS.filter(t => t.cat === c.id).map(tile)),
    ]));
}

function renderCat(cat) {
  const isFav = cat === 'favorites';
  const c = isFav ? { name: 'Favorites', desc: 'Star a tool to add it here' } : CATEGORIES.find(x => x.id === cat);
  if (!c) return renderNotFound();
  document.title = `${c.name} · Kit`;
  const list = isFav ? favs().map(id => byId[id]).filter(Boolean) : TOOLS.filter(t => t.cat === cat);
  clear(main,
    h('div', { class: 'hero' }, h('h1', null, c.name), h('p', null, c.desc)),
    h('div', { class: 'section-h' }),
    list.length ? h('div', { class: 'tiles' }, list.map(tile)) : h('div', { class: 'empty-state' }, 'No favorites yet. Open a tool and press the star.'));
}

function renderNotFound() {
  clear(main, h('div', { class: 'empty-state' }, 'No such tool. ', h('a', { href: '#/' }, 'Back to all tools')));
}

let cleanup = null, mounted = null;
async function renderTool(id, params) {
  const t = byId[id];
  if (!t) return renderNotFound();
  document.title = `${t.name} · Kit`;
  pushRecent(id);
  const cat = CATEGORIES.find(c => c.id === t.cat);
  const star = h('button', { class: `icon-btn star ${favs().includes(id) ? 'on' : ''}`, type: 'button', title: 'Favorite',
    html: svg(CAT_ICONS.star, 20),
    onclick: () => { toggleFav(id); star.classList.toggle('on', favs().includes(id)); } });
  const body = h('div', { class: 'tool-body' });
  clear(main,
    h('div', { class: 'crumbs' }, h('a', { href: `#/c/${t.cat}` }, cat.name)),
    h('div', { class: 'tool-head' }, catIcon(t.cat),
      h('div', null, h('h1', null, t.name), h('p', null, t.desc),
        t.server
          ? h('div', { class: 'where' }, h('span', { class: 'badge warn' }, 'Runs on the server'), ' ', t.server)
          : h('div', { class: 'where' }, h('span', { class: 'badge ok' }, 'Runs in your browser'), ' Nothing you enter here leaves this device.')),
      star),
    body);
  const token = mounted = `${id}?${JSON.stringify(params)}`;
  try {
    const mod = await import(`/tools/${t.mod}.js`);
    if (mounted !== token) return;
    const fn = mod[t.fn || 'mount'];
    if (typeof fn !== 'function') throw new Error(`tools/${t.mod}.js has no export "${t.fn || 'mount'}"`);
    const ctx = {
      id, q: params.q === '@handoff' ? (sessionStorage.getItem('kit:handoff') || '') : (params.q || ''), params,
      setQuery(q) { history.replaceState(null, '', `#/${id}${q ? `?q=${encodeURIComponent(q)}` : ''}`); },
    };
    const ret = await fn(body, ctx);
    if (typeof ret === 'function') cleanup = ret;
  } catch (e) {
    console.error(e);
    clear(body, h('div', { class: 'note bad' }, `This tool failed to load: ${e.message}`));
  }
}

let lastToolKey = null;
function route() {
  const r = parseRoute();
  const key = r.view === 'tool' ? `${r.tool}?${JSON.stringify(r.params)}` : null;
  // ctx.setQuery() uses replaceState, which doesn't fire hashchange; a real change remounts.
  if (key && key === lastToolKey) return;
  lastToolKey = key;
  if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  mounted = null;
  renderSide();
  if (r.view === 'home') renderHome();
  else if (r.view === 'cat') renderCat(r.cat);
  else renderTool(r.tool, r.params);
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}
window.addEventListener('hashchange', route);
route();

// Paste anywhere outside a field on the home page = search with it.
document.addEventListener('paste', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
  if (typing || parseRoute().view === 'tool') return;
  const text = e.clipboardData?.getData('text');
  if (!text) return;
  e.preventDefault();
  pastedRaw = text.trim();
  search.value = text.replace(/\s+/g, ' ').trim();
  search.focus();
  renderResults();
});

window.addEventListener('unhandledrejection', e => toast(e.reason?.message || 'Something went wrong', 'error'));

// A redeploy doesn't reach a tab that's already open: tools are loaded once per page load.
// Check the server's build id when the tab regains focus or you change tools, and offer a reload.
let loadedBuild = null, lastBuildCheck = 0, updateShown = false;
async function checkBuild(force = false) {
  if (updateShown || (!force && Date.now() - lastBuildCheck < 10_000)) return;
  lastBuildCheck = Date.now();
  try {
    const r = await fetch('/api/version', { cache: 'no-store' });
    if (!r.ok) return;
    const { build } = await r.json();
    if (!loadedBuild) { loadedBuild = build; return; }
    if (build !== loadedBuild) {
      updateShown = true;
      document.body.append(h('div', { class: 'update-bar', role: 'status' },
        h('span', null, 'Kit was updated.'),
        h('button', { type: 'button', class: 'btn small primary', onclick: () => location.reload() }, 'Reload'),
        h('button', { type: 'button', class: 'btn small', onclick: e => e.currentTarget.parentElement.remove() }, 'Later')));
    }
  } catch { /* offline or signed out: try again later */ }
}
checkBuild(true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkBuild(); });
window.addEventListener('hashchange', () => checkBuild());
