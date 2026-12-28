/* Galley feature module: pwa (see window.GalleyApp in js/app.js).
   Makes a self-hosted Galley (GitHub Pages or any static host) installable and usable offline:
   - registers sw.js?v=<build> (see sw.js), shows "Galley is ready to work offline" once, and a Reload notice
     when a new version is ready;
   - opens files the installed app was launched with (file_handlers in manifest.webmanifest);
   - turns a share to the installed app (share_target, ?share&title=…&text=…&url=…) into a new document;
   - adds "Install Galley as an app" to the commands, or a how-to sheet in Safari and on iPhone and iPad;
   - asks the browser, once there are documents, to keep Galley's storage when space runs low.
   Does nothing at all on claude.ai or when opened from file://.
   On localhost and 127.0.0.1 the service worker is used only with ?sw=1 in the address or
   localStorage 'galley.sw' set to '1', so people testing there never get stale copies; without that,
   a worker left over from earlier is removed. ?sw=0 turns it off on any host. */
(() => {
'use strict';
const A = window.GalleyApp, G = window.Galley;
if (!A || !G || A.ON_CLAUDE || window.claude?.use) return;
if (!/^https?:$/.test(location.protocol)) return;
const { store } = G;
const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search);
const LOCAL = /^(localhost|127(?:\.\d+){3}|\[::1\])$/.test(location.hostname) || location.hostname.endsWith('.localhost');
const SW_OK = 'serviceWorker' in navigator && window.isSecureContext;
const ua = navigator.userAgent;
const IOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const SAFARI = /Safari\//.test(ua) && !/Chrome\/|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR\/|Android/.test(ua);
const FIREFOX = /Firefox\/|FxiOS/.test(ua);
const standalone = () => matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;

/* The app has started once 'start' fires, or once the page has finished parsing and a view is showing:
   app.js starts synchronously off claude.ai, and its 'start' event can fire before this file has loaded. */
const started = new Promise(ok => {
  A.on('start', ok);
  const check = () => { if (document.body.dataset.mode) ok(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(check, 0), { once: true }); else setTimeout(check, 0);
});
const afterStart = fn => { started.then(() => { try { fn(); } catch (e) { console.error(e); } }); };

/* ───────────── styles ───────────── */
const css = document.createElement('style'); css.id = 'x-pwa-css';
css.textContent = `
.x-pwa-upd{position:fixed;bottom:calc(56px + env(safe-area-inset-bottom,0px));right:max(16px,env(safe-area-inset-right,0px));z-index:45;display:flex;align-items:center;gap:8px;max-width:min(440px,calc(100vw - 24px));padding:8px 6px 8px 16px;background:var(--pane);color:var(--ink);border:1px solid var(--rule);border-radius:12px;box-shadow:var(--shadow);font-size:14px;line-height:1.4}
.x-pwa-upd p{margin:0;flex:1 1 auto}
.x-pwa-upd .x{font-size:20px}
@media (max-width:600px){.x-pwa-upd{left:12px;right:12px;max-width:none}}
@media print{.x-pwa-upd{display:none!important}}
.x-pwa-steps{margin:0 0 16px;padding-left:22px;line-height:1.55}
.x-pwa-steps li{margin:0 0 6px}
.x-pwa-share{display:inline-block;width:15px;height:15px;vertical-align:-2px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
#xPwaS h3{font-size:14.5px;font-weight:600;margin:0 0 8px}`;
document.head.appendChild(css);

/* ───────────── theme colour follows Galley's own light/dark choice ───────────── */
const TC = { light: '#FFFFFF', dark: '#0E1720' };
function syncThemeColor() {
  const t = document.documentElement.dataset.theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => {
    if (!m.dataset.media) m.dataset.media = m.getAttribute('media') || '';
    if (t === 'light' || t === 'dark') { m.removeAttribute('media'); m.content = TC[t]; }
    else { if (m.dataset.media) m.setAttribute('media', m.dataset.media); m.content = /dark/.test(m.dataset.media) ? TC.dark : TC.light; }
  });
}
syncThemeColor();
new MutationObserver(syncThemeColor).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/* ───────────── service worker ───────────── */
/** One short code for this version of the app, from the ?v= stamps on its local scripts and styles. */
function buildOf(stamps) { let h = 0x811c9dc5; for (const c of stamps.join('.')) { h ^= c.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return stamps.length ? h.toString(16).padStart(8, '0') : 'dev'; }
const STAMP = /^(?:\.\/)?(?:js|css)\/[\w./-]+\?v=([0-9a-f]+)$/;
const domBuild = () => buildOf([...document.querySelectorAll('script[src],link[href]')].map(el => (el.getAttribute('src') || el.getAttribute('href') || '').match(STAMP)?.[1]).filter(Boolean));
const htmlBuild = html => buildOf([...html.matchAll(/\s(?:src|href)="((?:\.\/)?(?:js|css)\/[\w./-]+\?v=[0-9a-f]+)"/g)].map(m => m[1].match(STAMP)[1]));
const BUILD = domBuild();
const swURL = b => new URL('sw.js?v=' + b, location.href).href;
const buildOfWorker = w => { try { return new URL(w.scriptURL).searchParams.get('v'); } catch (e) { return null; } };

const wantSW = () => {
  if (q.get('sw') === '0') { store.set('galley.sw', '0'); return false; }
  if (q.get('sw') === '1') { if (store.get('galley.sw') === '0') store.set('galley.sw', ''); return true; }
  if (store.get('galley.sw') === '0') return false;
  return !LOCAL || store.get('galley.sw') === '1';
};

let reg = null, reloading = false, noticed = false;
async function dropSW() {
  const scope = new URL('./', location.href).href, mine = w => { try { return !!w && new URL(w.scriptURL).href.split('?')[0] === scope + 'sw.js'; } catch (e) { return false; } };
  try { for (const r of await navigator.serviceWorker.getRegistrations()) if (r.scope === scope && (mine(r.active) || mine(r.waiting) || mine(r.installing))) await r.unregister(); } catch (e) {}
  try { for (const k of await caches.keys()) if (k.startsWith('galley-')) await caches.delete(k); } catch (e) {}
}

/** A worker finished installing. If it is the version this page already runs, let it take over quietly;
    if it is newer, offer a reload. */
function waiting(w) {
  if (!w || !navigator.serviceWorker.controller) return;
  if (buildOfWorker(w) === BUILD) { w.postMessage({ type: 'skip-waiting' }); return; }
  showUpdate(w);
}
const tracked = new WeakSet();
function track(w, first) {
  if (!w || tracked.has(w)) return; tracked.add(w);
  w.addEventListener('statechange', () => {
    if (w.state === 'installed') waiting(w);
    if (w.state === 'activated' && first && store.get('galley.sw.ready') !== '1') {
      store.set('galley.sw.ready', '1');
      afterStart(() => A.toast('Galley is ready to work offline.', 3500));
    }
  });
}

async function registerSW(build) {
  const first = !navigator.serviceWorker.controller;
  reg = await navigator.serviceWorker.register(swURL(build), { scope: './', updateViaCache: 'none' });
  if (reg.waiting) waiting(reg.waiting);
  track(reg.installing, first);
  if (!tracked.has(reg)) { tracked.add(reg); const r = reg; r.addEventListener('updatefound', () => track(r.installing, first && !navigator.serviceWorker.controller)); }
  return reg;
}

/** Look for a newer deploy of index.html now and then (when the tab comes back, at most twice an hour). */
let lastCheck = Date.now();
async function checkForUpdate() {
  if (!reg || noticed || !navigator.onLine || Date.now() - lastCheck < 30 * 60 * 1000) return;
  lastCheck = Date.now();
  try {
    const r = await fetch(new URL('./', location.href).href, { cache: 'no-store' });
    if (!r.ok) return;
    const b = htmlBuild(await r.text());
    if (b !== 'dev' && b !== BUILD) await registerSW(b);
    else await reg.update();
  } catch (e) { /* offline: try again later */ }
}

/** Ask the worker to keep what this page loaded before the worker controlled it (KaTeX, fonts, libraries). */
function warm() {
  const sw = navigator.serviceWorker.controller; if (!sw) return;
  const urls = [...new Set(performance.getEntriesByType('resource').map(e => e.name).filter(u => /^https?:/.test(u)))];
  if (urls.length) sw.postMessage({ type: 'warm', urls });
}

if (SW_OK) {
  if (wantSW()) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) location.reload();
      setTimeout(warm, 1500);
    });
    const go = () => registerSW(BUILD).then(() => setTimeout(warm, 3000)).catch(err => console.warn('Galley: offline support is unavailable.', err));
    if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
    setInterval(() => { if (document.visibilityState === 'visible') checkForUpdate(); }, 31 * 60 * 1000);
  } else if (LOCAL || store.get('galley.sw') === '0') dropSW();
}

/* the update notice */
function showUpdate(w) {
  if (noticed) return; noticed = true;
  let el = $('xPwaUpd');
  if (!el) {
    document.body.insertAdjacentHTML('beforeend', `<div class="x-pwa-upd" id="xPwaUpd" role="region" aria-label="Update"><p role="status" id="xPwaMsg"></p><button class="tb pri" type="button" id="xPwaReload">Reload</button><button class="x" type="button" id="xPwaLater" aria-label="Dismiss" title="Dismiss">×</button></div>`);
    el = $('xPwaUpd');
    setTimeout(() => { $('xPwaMsg').textContent = 'A new version of Galley is ready.'; }, 150);
    $('xPwaLater').onclick = () => { el.hidden = true; };
  }
  el.hidden = false;
  $('xPwaReload').onclick = async () => {
    $('xPwaReload').disabled = true;
    try { if (typeof A.flushSave === 'function') await A.flushSave(); } catch (e) {}
    const target = reg?.waiting || w;
    if (target && target.state === 'installed') { reloading = true; target.postMessage({ type: 'skip-waiting' }); setTimeout(() => location.reload(), 3000); }
    else location.reload();
  };
}

/* ───────────── files the installed app was opened with ───────────── */
if ('launchQueue' in window && window.launchQueue?.setConsumer) {
  window.launchQueue.setConsumer(async params => {
    const handles = params?.files || []; if (!handles.length) return;
    let files = [];
    try { files = (await Promise.all(handles.map(h => h.kind === 'file' ? h.getFile() : null))).filter(Boolean); }
    catch (e) { afterStart(() => A.toast('Galley couldn’t read that file. Try Import instead.', 5000)); return; }
    if (files.length) afterStart(() => A.importFiles(files));
  });
}

/* ───────────── text shared to the installed app ───────────── */
const shareKeys = ['title', 'text', 'url'];
if (q.has('share') || (shareKeys.some(k => q.has(k)) && [...q.keys()].every(k => shareKeys.includes(k) || k === 'share'))) {
  const one = s => String(s || '').replace(/\s+/g, ' ').trim();
  const title = one(q.get('title')).slice(0, 200), url = one(q.get('url')), text = String(q.get('text') || '').replace(/\r\n?/g, '\n').trim();
  const clean = () => { const u = new URL(location.href); ['share', ...shareKeys].forEach(k => u.searchParams.delete(k)); history.replaceState(history.state, '', u.pathname + (u.searchParams.toString() ? '?' + u.searchParams : '') + u.hash); };
  clean();
  if (title || text || url) afterStart(() => {
    // shared text is plain text: “$5 or $10” stays money rather than becoming maths
    const plain = s => s.replace(/\$/g, '\\$');
    const body = [plain(text), url && !text.includes(url) ? `<${url}>` : ''].filter(Boolean).join('\n\n');
    const src = `---\ntitle: ${plain(title) || 'Shared note'}\ndate: today\n---\n\n${body}\n`;
    try { const id = A.Lib.create(src); A.openDoc(id, { fresh: true }); A.toast('Made a new document from what you shared.', 3500); }
    catch (err) { A.toast(err.message, 6000); }
  });
}

/* ───────────── keep the library when the browser runs short of space ───────────── */
let persistAsked = false;
async function persist() {
  if (persistAsked || FIREFOX || !navigator.storage?.persist) return;   // Firefox would ask with a prompt: not quiet
  try { if (!A.Lib.count || A.Lib.count() < 1) return; } catch (e) { return; }
  persistAsked = true;
  try { if (!(await navigator.storage.persisted())) await navigator.storage.persist(); } catch (e) {}
}
afterStart(() => setTimeout(persist, 4000));
A.on('open', () => setTimeout(persist, 4000));

/* ───────────── install ───────────── */
let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; });
addEventListener('appinstalled', () => { installEvent = null; A.toast('Galley is installed. Open it from your apps.', 4000); });

async function install() {
  if (installEvent) {
    const e = installEvent; installEvent = null;
    try { await e.prompt(); await e.userChoice; } catch (err) { A.toast('The browser didn’t offer to install Galley. Try again from its menu.', 5000); }
    return;
  }
  openHowTo();
}
const SHARE_ICO = '<svg class="x-pwa-share" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>';
function openHowTo() {
  if (!$('xPwaS')) {
    document.body.insertAdjacentHTML('beforeend', `<div class="scrim" id="xPwaS"><div class="sheet small" role="dialog" aria-labelledby="xPwaT"><header><h2 id="xPwaT">Install Galley as an app</h2><button class="x" data-close aria-label="Close">×</button></header><div class="body" id="xPwaB"></div></div></div>`);
    $('xPwaS').addEventListener('mousedown', e => { if (e.target === $('xPwaS') || e.target.closest('[data-close]')) A.closeSheets(); });
    $('xPwaS').addEventListener('click', e => { if (e.target.closest('[data-close]')) A.closeSheets(); });
  }
  const ios = `<h3>On iPhone and iPad</h3><ol class="x-pwa-steps"><li>Tap Share ${SHARE_ICO} in the toolbar.</li><li>Tap Add to Home Screen. You may need to scroll down to find it.</li><li>Tap Add.</li></ol>`;
  const mac = `<h3>In Safari on a Mac</h3><ol class="x-pwa-steps"><li>Choose File, then Add to Dock.</li><li>Select Add.</li></ol>`;
  $('xPwaB').innerHTML = (IOS ? ios + mac : mac + ios)
    + `<p class="note">Galley then opens in its own window and works without a connection. The app keeps its own library, separate from the one in ${IOS ? 'the browser' : 'Safari'}. To bring your documents across, use Back up everything here, then Restore a backup in the app.</p>`
    + `<div class="row end"><button class="tb pri" type="button" data-close>Done</button></div>`;
  A.openSheet('xPwaS', '.row.end button');
}

A.commands(() => {
  if (standalone()) return [];
  if (installEvent) return [['Install Galley as an app', 'File', install, '', 'pwa offline desktop home screen dock add']];
  if (IOS || SAFARI) return [['Install Galley as an app', 'File', openHowTo, '', 'pwa offline home screen dock add to home screen']];
  return [];
});
})();
