// Minimal hash router.

const routes = [];
let mountEl = null;
let cleanup = null;
let onChange = null;
let lastPath = '';

export function route(pattern, view) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ re, keys, view, pattern });
}

export function navigate(hash) {
  if (location.hash === hash) render(); else location.hash = hash;
}

export function current() { return location.hash.slice(1) || '/'; }

/** quiet: redraw in place (progress arrived from the account) with no fade or entrance animations. */
export function render({ quiet = false } = {}) {
  const path = current();
  if (typeof cleanup === 'function') { try { cleanup(); } catch (e) { console.error(e); } }
  cleanup = null;
  mountEl.replaceChildren();
  mountEl.className = '';
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) {
      const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
      try {
        cleanup = r.view(mountEl, params) ?? null;
        // Gentle fade-in between screens. Between steps of the same lesson only the content
        // fades, so the header stays put.
        const unitOf = (p) => p.match(/^\/lesson\/([^/]+)\//)?.[1];
        if (quiet) mountEl.classList.add('quiet');
        else mountEl.classList.add(unitOf(path) && unitOf(path) === unitOf(lastPath) ? 'view-step' : 'view-enter');
      } catch (e) {
        console.error(e);
        mountEl.textContent = `Something went wrong: ${e.message}`;
      }
      lastPath = path;
      onChange?.(r.pattern, params);
      window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = '#/';
}

export function start(el, { changed } = {}) {
  mountEl = el;
  onChange = changed;
  el.addEventListener('animationend', (e) => {
    if (e.target === el) el.classList.remove('view-enter');
    if (e.target.parentElement === el && el.classList.contains('view-step')) el.classList.remove('view-step');
  });
  addEventListener('hashchange', render);
  render();
}
