/* Galley app: library, editor, pages, sheets. */
{
const G = window.Galley;
const { $, esc, debounce, store, FONTS, PAPER, SIZES, tex, RX, render, settings, paginate, toLatex, highlight, SNIPS, CMDS, GUIDE } = G;
const Lib = window.GalleyLib;
const Imp = window.GalleyImport;
const Exp = window.GalleyExport || null;
const Forms = window.GalleyForms || null;      // PDF forms (js/forms.js), kept in the library next to documents
const TEMPLATES = (window.GalleyTemplates && window.GalleyTemplates.length) ? window.GalleyTemplates
  : [{ id: 'blank', name: 'Blank', blurb: 'An empty article.', src: G.BLANK }, { id: 'catenary', name: 'Example: the hanging chain', blurb: 'A finished short paper that shows every feature working.', src: G.SAMPLE }];

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const modKey = e => IS_MAC ? e.metaKey : e.ctrlKey;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const ta = $('ta'), hl = $('hl'), mirror = $('mirror'), pop = $('pop'), slip = $('slip'), proof = $('proofp'), work = $('work'), edw = $('edw');
const state = { id: null, form: null, zoom: null, pages: 0, filter: 'all', tag: '', sort: 'recent', lineStarts: [0] };
let R = null;
/* Feature modules (js/x/*.js) plug in through window.GalleyApp: events, palette commands and export formats. */
const EXT = { on: {}, commands: [], formats: [] };
function emit(ev, ...a) { for (const f of EXT.on[ev] || []) { try { f(...a); } catch (e) { console.error(e); } } }

/* ───────────── small UI helpers ───────────── */
function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms); }
let lastFocus = null;
function openSheet(id, focusSel) {
  lastFocus = document.activeElement;
  const s = $(id); s.classList.add('show');
  document.querySelectorAll('body > header, body > main, body > footer, #lib').forEach(x => { x.inert = true; });
  const sheet = s.querySelector('.sheet'); sheet.setAttribute('aria-modal', 'true');
  requestAnimationFrame(() => { const f = focusSel ? s.querySelector(focusSel) : s.querySelector('input:not([type=checkbox]),button:not([data-close]),[tabindex]'); (f || s.querySelector('button'))?.focus(); });
}
function closeSheets(restore = true) {
  const open = document.querySelectorAll('.scrim.show'); open.forEach(s => s.classList.remove('show'));
  document.querySelectorAll('body > header, body > main, body > footer, #lib').forEach(x => { x.inert = false; });
  if (open.length && restore) { if (lastFocus && document.contains(lastFocus) && lastFocus.offsetParent !== null) lastFocus.focus({ preventScroll: true }); else if (document.body.dataset.mode === 'ed') ta.focus({ preventScroll: true }); }
  if ($('askS').classList.contains('show') === false && ask.res) { ask.res(false); ask.res = null; }
}
document.querySelectorAll('.scrim').forEach(s => s.addEventListener('mousedown', e => { if (e.target === s || e.target.closest('[data-close]')) closeSheets(); }));
// keep keyboard focus inside an open sheet
document.addEventListener('keydown', e => {
  if (e.key !== 'Tab') return; const s = document.querySelector('.scrim.show'); if (!s) return;
  const f = [...s.querySelectorAll('button:not([disabled]),input:not([disabled]),select,textarea,summary,[tabindex]:not([tabindex="-1"])')].filter(x => x.offsetParent !== null);
  if (!f.length) return; const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
/** An in-page confirmation. Resolves true or false. */
function ask({ title, body, yes = 'OK', danger = false }) {
  $('askT').textContent = title; $('askB').textContent = body || ''; $('askYes').textContent = yes;
  $('askYes').classList.toggle('danger', danger);
  openSheet('askS', '#askNo');
  return new Promise(res => { ask.res = res; });
}
$('askYes').onclick = () => { const r = ask.res; ask.res = null; closeSheets(); r && r(true); };
$('askNo').onclick = () => { const r = ask.res; ask.res = null; closeSheets(); r && r(false); };

const ago = t => {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 50) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} min ago`; if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = new Date(t), now = new Date();
  return d.toLocaleDateString(undefined, d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
};

/* ───────────── downloads ───────────── */
/* On claude.ai files go through the host's downloads capability. Anywhere else (a static host, GitHub
   Pages, a file opened locally) the browser saves them itself, through a temporary download link. */
const ON_CLAUDE = !!window.claude?.use;
let dl = null; const dlReady = ON_CLAUDE ? Promise.resolve(window.claude.use('downloads')).then(d => (dl = d)).catch(() => null) : Promise.resolve(null);
const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', zip: 'application/zip', md: 'text/markdown;charset=utf-8', html: 'text/html;charset=utf-8', txt: 'text/plain;charset=utf-8', tex: 'application/x-tex;charset=utf-8', json: 'application/json;charset=utf-8' };
function browserSave(filename, data) {
  const ext = (filename.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
  const type = MIME[ext] || (data instanceof Blob && data.type) || 'application/octet-stream';
  const blob = data instanceof Blob && data.type === type ? data : new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; a.rel = 'noopener'; a.hidden = true;
  document.body.appendChild(a);
  try { a.click(); }
  catch (e) { throw Object.assign(new Error('The download didn’t start. Try again.'), { code: 'failed' }); }
  finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
}
async function saveFile(filename, data) {
  if (!ON_CLAUDE) return browserSave(filename, data);
  await dlReady;
  if (!dl) throw Object.assign(new Error('Downloads aren’t available in this view. Open Galley on claude.ai in a browser to save files.'), { code: 'unavailable' });
  try { return await dl.save({ filename, data }); }
  catch (e) {
    const code = e && e.code;
    const msg = code === 'declined' ? 'Download cancelled.' : code === 'rate_limited' ? 'Another download is waiting for your answer. Try again in a moment.' : code === 'too_large' ? 'That file is too large to save here.' : code === 'host_unavailable' ? 'This app can’t save files. Open Galley in a browser or on a computer to download.' : 'The download didn’t go through. Try again.';
    throw Object.assign(new Error(msg), { code });
  }
}
const Folder = !ON_CLAUDE ? (window.GalleyFolder || null) : null;
const stem = () => (Exp && Exp.slug ? Exp.slug(Lib.entry(state.id)?.title || 'document') : 'document');

/* ───────────── library view ───────────── */
function showLibrary() {
  if (state.id) { flushSave(); Lib.lastOpened = null; }
  const leftForm = state.form;
  if (state.form) { closeForm(); Lib.lastOpened = null; }
  state.id = null; document.body.dataset.mode = 'lib'; closePop(); hideFind();
  document.title = 'Galley';
  drawLibrary(); $('libQ').value && $('libQ').focus();
  emit('library');
  // back from a form: keyboard focus lands on its card
  if (leftForm && !$('libQ').value) { const c = document.querySelector(`[data-open="${CSS.escape(leftForm)}"]`); if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: 'nearest' }); } }
}
/* A card thumbnail follows the document's look (Lib's "style|accent|font"): report, résumé and letter set
   their title left-aligned in their own way, in the accent colour, and Source Sans documents in a sans face. */
function miniLook(look) {
  const [style = '', accent = '', font = ''] = String(look || '').split('|');
  const S = settings({ style, accent, font });
  // h-sans: a report in Source Serif sets its title in Source Sans (the proof's --head)
  return { cls: 'st-' + S.style + (S.font === 'sans' ? ' f-sans' : S.style === 'report' && S.font === 'serif' ? ' h-sans' : ''), css: S.style === 'article' ? '' : `--acc:${S.accent}` };
}
function miniSheet(title, preview, cls = '', css = '') {
  return `<span class="mini ${cls}" aria-hidden="true"${css ? ` style="${css}"` : ''}><span class="mt" dir="auto">${esc(title)}</span>${preview != null ? `<span class="pv" dir="auto">${esc(preview)}</span>` : '<span class="ln"></span><span class="ln"></span><span class="ln s"></span><span class="ln h"></span><span class="ln"></span><span class="ln"></span><span class="ln s"></span>'}</span>`;
}
const PDF_CARD = Forms ? `<button class="tcard" data-act="pdf" title="Add a PDF that already has fields to fill in, like a tax or application form."><span class="mini newpdf" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M8.5 13h7M8.5 16.5h4.5"/></svg><b>PDF</b></span><span class="lb">Fill a PDF form</span></button>` : '';
function drawTemplates() {
  $('tplRow').innerHTML = TEMPLATES.map((t, k) => {
    const m = Lib.metaOf(t.src || '');
    const blank = t.id === 'blank', L = miniLook(m.look);
    return `<button class="tcard" data-t="${k}" title="${esc(t.blurb || '')}">${blank ? '<span class="mini blank" aria-hidden="true">+</span>' : miniSheet(m.title, null, L.cls, L.css)}<span class="lb">${esc(t.name)}</span></button>` + (blank ? PDF_CARD : '');
  }).join('');
  if (PDF_CARD && !TEMPLATES.some(t => t.id === 'blank')) $('tplRow').insertAdjacentHTML('afterbegin', PDF_CARD);
  // the viewer's own templates (Save as a template), after the built-in ones, each with a ⋯ menu
  $('tplRow').insertAdjacentHTML('beforeend', (Lib.templates ? Lib.templates() : []).map(e => {
    const L = miniLook(e.look), nm = e.tname || e.title;
    return `<div class="tcard ucard" data-id="${esc(e.id)}"><button class="open" data-ut="${esc(e.id)}" aria-label="New document from your template ${esc(nm)}">${miniSheet(e.title, null, L.cls, L.css).replace(/<\/span>$/, '<span class="utm" aria-hidden="true">Yours</span></span>')}<span class="lb">${esc(nm)}</span></button><button class="more" data-menu="${esc(e.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for template ${esc(nm)}">⋯</button></div>`;
  }).join(''));
  emit('templates');
}
const isForm = id => !!(Forms && typeof id === 'string' && Forms.entry(id));
const filledText = e => e.fields ? `${(e.filled || 0).toLocaleString()} of ${plural(e.fields, 'field', 'fields')} filled` : 'No fillable fields';
/** “2 documents and 1 PDF form” */
const itemsText = (docs, forms) => [docs ? plural(docs, 'document', 'documents') : '', forms ? plural(forms, 'PDF form', 'PDF forms') : ''].filter(Boolean).join(' and ') || 'Nothing';
const PDF_BADGE = '<span class="pdfb" aria-hidden="true">PDF</span>';
function formMini(e) {
  const t = Forms.thumbnail(e.id);
  // how much is filled, as a bar along the card's foot
  const done = e.fields ? Math.round(100 * Math.min(1, (e.filled || 0) / e.fields)) : 0;
  const st = ` style="--done:${done}%"`;
  if (t) return `<span class="mini pdfm" data-thumb="${esc(e.id)}"${st}><img src="${esc(t)}" alt="">${PDF_BADGE}</span>`;
  return `<span class="mini pdfm ph" data-thumb="${esc(e.id)}"${st} aria-hidden="true"><span class="pfl"></span><span class="pfb"></span><span class="pfl"></span><span class="pfb s"></span><span class="pfl"></span><span class="pfb"></span>${PDF_BADGE}</span>`;
}
function drawLibrary() {
  if (document.body.dataset.mode !== 'lib') return;
  const trash = state.filter === 'trash', formsOnly = state.filter === 'forms';
  const fCount = t => Forms ? Forms.count(t) : 0;
  $('cAll').textContent = (Lib.count(false) + fCount(false)) || ''; $('cTrash').textContent = (Lib.count(true) + fCount(true)) || '';
  $('cPin').textContent = (Lib.list().filter(e => e.pinned).length + (Forms ? Forms.list().filter(e => e.pinned).length : 0)) || '';
  $('cForms').textContent = fCount(false) || ''; document.querySelector('.lnk[data-f=forms]').hidden = !Forms;
  const tags = Lib.tags();
  $('tagList').innerHTML = tags.map(t => `<button class="lnk${state.filter === 'tag' && state.tag === t ? ' on' : ''}" data-f="tag" data-tag="${esc(t)}"${state.filter === 'tag' && state.tag === t ? ' aria-current="true"' : ''}><span>${esc(t)}</span></button>`).join('');
  document.querySelectorAll('.lside > .lnk').forEach(b => { const on = b.dataset.f === state.filter; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  $('libTitle').textContent = trash ? 'Trash' : state.filter === 'pinned' ? 'Pinned' : formsOnly ? 'PDF forms' : state.filter === 'tag' ? '#' + state.tag : 'Documents';
  $('tplSec').hidden = trash || state.filter !== 'all' || !!$('libQ').value.trim();
  // in PDF forms, the header's main button adds one
  const nb = $('newBtn'); const fb = formsOnly && !!Forms;
  nb.querySelector('.lg').textContent = fb ? 'Add a PDF form' : 'New document'; nb.querySelector('.sm').textContent = fb ? 'Add PDF' : 'New';
  const q = $('libQ').value;
  // documents and PDF forms share one grid, pinned first, then the most recently changed
  let list = formsOnly ? [] : Lib.list({ trashed: trash, q, tag: state.filter === 'tag' ? state.tag : '' });
  if (Forms && state.filter !== 'tag' && !/(^|\s)#\S/.test(q)) list = list.concat(Forms.list({ trashed: trash, q }));
  list.sort((a, b) => (!!b.pinned - !!a.pinned) || ((b.updated || 0) - (a.updated || 0)));
  if (state.filter === 'pinned') list = list.filter(e => e.pinned);
  // a template in the trash shows (and sorts by) its template name
  const nameOf = e => e.template ? e.tname || e.title : e.title;
  if (state.sort === 'title') list = list.slice().sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: 'base' }));
  $('docsH').textContent = trash ? 'In the trash' : q.trim() ? `Matching “${q.trim()}”` : state.filter === 'pinned' ? 'Pinned' : formsOnly ? 'PDF forms' : state.filter === 'tag' ? '#' + state.tag : 'Everything';
  document.querySelector('.lside .lnk.on')?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  const grid = $('docGrid');
  if (!list.length) {
    grid.innerHTML = q.trim() ? `<div class="lempty"><p>Nothing in your ${formsOnly ? 'PDF forms' : 'library'} mentions “${esc(q.trim())}”.</p><button class="tb" data-act="clearq">Clear search</button></div>`
      : trash ? `<div class="lempty"><p>The trash is empty. Documents and forms you delete stay here until you empty it.</p></div>`
      : state.filter === 'pinned' ? `<div class="lempty"><p>Pin a document or form from its ⋯ menu to keep it at the top.</p></div>`
      : formsOnly ? `<div class="lempty"><p>No PDF forms yet. Add a PDF that already has fields, like a tax return or a job application, and fill it in here.</p><button class="tb pri" data-act="pdf">Fill a PDF form</button></div>`
      : `<div class="lempty"><p>You have no documents yet. Pick a template above, take the two-minute tour, or bring in a file you already have.</p><button class="tb pri" data-act="tour">Take the tour</button><button class="tb" data-act="import">Import a file</button>${Forms ? '<button class="tb" data-act="pdf">Fill a PDF form</button>' : ''}</div>`;
    return;
  }
  grid.innerHTML = (trash ? `<div style="grid-column:1/-1"><button class="tb" data-act="empty">Empty trash</button></div>` : '') + list.map(e => e.kind === 'form'
    ? `<div class="dcard" data-id="${esc(e.id)}" data-kind="form">${e.pinned && !trash ? '<span class="pin">Pinned</span>' : ''}<button class="open" data-open="${esc(e.id)}" aria-label="Open ${esc(e.title)}, PDF form, ${esc(filledText(e))}">${formMini(e)}<span class="nm">${esc(e.title)}</span><span class="meta">${trash ? 'Deleted ' + ago(e.updated) : `Edited ${ago(e.updated)}, ${e.fields ? `${(e.filled || 0).toLocaleString()} of ${e.fields.toLocaleString()} filled` : 'no fields'}`}</span></button><button class="more" data-menu="${esc(e.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${esc(e.title)}">⋯</button></div>`
    : `<div class="dcard" data-id="${esc(e.id)}"${e.template ? ' data-kind="template"' : ''}>${e.pinned && !trash ? '<span class="pin">Pinned</span>' : ''}<button class="open" data-open="${esc(e.id)}" aria-label="Open ${e.template ? 'template ' : ''}${esc(nameOf(e))}">${(L => miniSheet(e.title, e.preview || '', L.cls, L.css))(miniLook(e.look))}<span class="nm">${esc(nameOf(e))}</span><span class="meta">${e.template ? 'Template, deleted ' + ago(e.updated) : trash ? 'Deleted ' + ago(e.updated) : 'Edited ' + ago(e.updated)}${e.words ? `, ${plural(e.words, 'word', 'words')}` : ''}</span></button><button class="more" data-menu="${esc(e.id)}" aria-haspopup="menu" aria-expanded="false" aria-label="More for ${e.template ? 'template ' : ''}${esc(nameOf(e))}">⋯</button></div>`).join('');
  watchThumbs(); emit('librarydrawn');
}

/* form thumbnails: page 1, drawn by pdf.js when a card comes into view, one at a time, then kept */
const thumbQ = [], thumbFailed = new Set(); let thumbBusy = false, thumbsOff = false;
const thumbIO = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(en => {
  if (!en.isIntersecting) return; thumbIO.unobserve(en.target);
  const id = en.target.dataset.thumb; if (id && !thumbQ.includes(id)) { thumbQ.push(id); pumpThumbs(); }
}), { root: $('lmain'), rootMargin: '200px 0px' }) : null;
// a landscape page is shown whole on the portrait card (cropping it would hide its left and right thirds)
document.addEventListener('load', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.parentElement && t.parentElement.classList.contains('pdfm')) t.classList.toggle('wide', t.naturalWidth > t.naturalHeight); }, true);
function watchThumbs() {
  if (!thumbIO || thumbsOff) return;
  thumbIO.disconnect();
  $('docGrid').querySelectorAll('.pdfm.ph[data-thumb]').forEach(el => { if (!thumbFailed.has(el.dataset.thumb)) thumbIO.observe(el); });
}
async function pumpThumbs() {
  if (thumbBusy || thumbsOff) return; thumbBusy = true;
  try {
    while (thumbQ.length && !thumbsOff) {
      const id = thumbQ.shift(); if (!Forms.entry(id) || thumbFailed.has(id)) continue;
      let url = null;
      try { url = await Forms.makeThumbnail(id); }
      catch (err) { if (err && err.code === 'lib') thumbsOff = true; else thumbFailed.add(id); }   // no pdf.js here: the neutral sheet stays
      if (!url) continue;
      document.querySelectorAll(`.pdfm.ph[data-thumb="${CSS.escape(id)}"]`).forEach(el => {
        const img = document.createElement('img'); img.alt = ''; img.src = url;
        const badge = document.createElement('span'); badge.className = 'pdfb'; badge.setAttribute('aria-hidden', 'true'); badge.textContent = 'PDF';
        el.classList.remove('ph'); el.removeAttribute('aria-hidden'); el.replaceChildren(img, badge);
      });
    }
  } finally { thumbBusy = false; }
}
function syncNote() {
  const s = Lib.status;
  const t = s === 'synced' ? '<b>Synced to your account.</b> Your documents are here on any device where you open Galley.'
    : s === 'connecting' ? 'Connecting to your account…'
    : s === 'offline' ? '<b>Can’t reach your account right now.</b> Changes are kept in this browser and will sync when it’s back.'
    : s === 'full' ? '<b>Your account’s storage is full.</b> Delete documents from the trash to make room.'
    : s === 'error' ? '<b>Syncing stopped.</b> Changes are kept in this browser. Reload to try again.'
    : !ON_CLAUDE && Folder && Folder.info.supported ? (Folder.info.state === 'ok' || Folder.info.state === 'copying' ? '<b>Saved in this browser</b> and copied to a folder.' : Folder.info.state === 'reconnect' || Folder.info.state === 'error' ? '<b>Saved in this browser.</b> Copying to the folder is paused.' : '<b>Saved in this browser.</b> Back up now and then, or keep a copy in a folder.')
    : '<b>Saved in this browser.</b> Back up now and then to keep a copy elsewhere.';
  $('syncNote').innerHTML = t; $('syncNote').dataset.s = s;
  if (['offline', 'full', 'error'].includes(s) && syncNote.last !== s) toast($('syncNote').textContent, 6000);
  syncNote.last = s;
}
$('lib').addEventListener('click', async e => {
  const t = e.target.closest('[data-t]'); if (t) return newFromTemplate(+t.dataset.t);
  const u = e.target.closest('[data-ut]'); if (u) return newFromTemplate(u.dataset.ut);
  const o = e.target.closest('[data-open]'); if (o) { if (state.filter === 'trash') return cardMenu(o.dataset.open, o); return isForm(o.dataset.open) ? openForm(o.dataset.open) : openDoc(o.dataset.open); }
  const m = e.target.closest('[data-menu]'); if (m) return cardMenu(m.dataset.menu, m);
  const f = e.target.closest('.lnk[data-f]'); if (f) { state.filter = f.dataset.f; state.tag = f.dataset.tag || ''; drawLibrary(); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'tour') { const k = TEMPLATES.findIndex(x => x.id === 'welcome'); newFromTemplate(k >= 0 ? k : 0); }
  if (a.dataset.act === 'import') $('fileIn').click();
  if (a.dataset.act === 'pdf') $('pdfIn').click();
  if (a.dataset.act === 'clearq') { $('libQ').value = ''; drawLibrary(); }
  if (a.dataset.act === 'empty') {
    const nd = Lib.count(true), nf = Forms ? Forms.count(true) : 0;
    const imgs = nd === 1 ? 'its images and history' : 'their images and history';
    const body = !nd ? `${itemsText(nd, nf)} will be deleted for good. This can’t be undone.`
      : !nf ? `${itemsText(nd, nf)} will be deleted for good, with ${imgs}. This can’t be undone.`
      : `${itemsText(nd, nf)} will be deleted for good. ${nd === 1 ? 'The document goes' : 'Documents go'} with ${imgs}. This can’t be undone.`;
    if (await ask({ title: 'Empty the trash?', body, yes: 'Delete for good', danger: true })) { Lib.emptyTrash(); Forms?.emptyTrash(); toast('Trash emptied.'); }
  }
});
$('libQ').addEventListener('input', debounce(drawLibrary, 120));
$('sortRecent').onclick = () => { state.sort = 'recent'; $('sortRecent').setAttribute('aria-pressed', 'true'); $('sortTitle').setAttribute('aria-pressed', 'false'); drawLibrary(); };
$('sortTitle').onclick = () => { state.sort = 'title'; $('sortTitle').setAttribute('aria-pressed', 'true'); $('sortRecent').setAttribute('aria-pressed', 'false'); drawLibrary(); };
$('newBtn').onclick = () => { if (state.filter === 'forms' && Forms) return $('pdfIn').click(); newFromTemplate(Math.max(0, TEMPLATES.findIndex(x => x.id === 'blank'))); };
$('homeBtn').onclick = showLibrary; $('backBtn').onclick = showLibrary;

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** k: a built-in template's index, or the id of one of the viewer's own templates (an independent copy, images too). */
function newFromTemplate(k) {
  const t = typeof k === 'string' ? null : TEMPLATES[k] || TEMPLATES[0];
  let id; try { id = t ? Lib.create(String(t.src || G.BLANK)) : Lib.fromTemplate(k); } catch (err) { toast(err.message, 6000); return; }
  openDoc(id, { fresh: true });
}

/* card menu */
const menu = $('cardMenu'); let menuFor = null;
function closeMenu() { if (!menu.hidden) { menu.hidden = true; document.querySelector(`[data-menu="${CSS.escape(menuFor || '')}"]`)?.setAttribute('aria-expanded', 'false'); menuFor = null; } }
function refocusCard(id) {
  requestAnimationFrame(() => { const el = document.querySelector(`[data-menu="${CSS.escape(id)}"]`) || document.querySelector('.dcard .open'); el?.focus(); });
}
function cardMenu(id, anchor) {
  if (menuFor === id && !menu.hidden) return closeMenu();
  closeMenu(); const form = isForm(id); const e = form ? Forms.entry(id) : Lib.entry(id); if (!e) return; menuFor = id;
  const items = e.trashed
    ? [['restore', 'Restore'], ['-'], ['purge', 'Delete for good', 'danger']]
    : e.template ? [['tnew', 'New document from it'], ['trename', 'Rename'], ['tedit', 'Edit template'], ['-'], ['tdel', 'Delete template', 'danger']]
    : form ? [['open', 'Open'], ['rename', 'Rename'], ['dup', 'Duplicate'], ['pin', e.pinned ? 'Unpin' : 'Pin to top'], ['dlfilled', 'Download filled PDF'], ['dlorig', 'Download original PDF'], ['-'], ['trash', 'Move to trash', 'danger']]
    : [['open', 'Open'], ['rename', 'Rename'], ['dup', 'Duplicate'], ['tpl', 'Save as a template'], ['pin', e.pinned ? 'Unpin' : 'Pin to top'], ['dlsrc', 'Download source (.md)'], ['-'], ['trash', 'Move to trash', 'danger']];
  menu.innerHTML = items.map(([k, l, c]) => k === '-' ? '<hr>' : `<button role="menuitem" data-mk="${k}"${c ? ` class="${c}"` : ''}>${l}</button>`).join('');
  menu.hidden = false; anchor.setAttribute('aria-expanded', 'true');
  const r = anchor.getBoundingClientRect(); const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + 'px';
  menu.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6) + 'px';
  menu.querySelector('button').focus();
}
menu.addEventListener('keydown', e => {
  const bs = [...menu.querySelectorAll('button')]; const i = bs.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
  if (e.key === 'Escape') { const f = menuFor; closeMenu(); document.querySelector(`[data-menu="${CSS.escape(f || '')}"]`)?.focus(); }
});
menu.addEventListener('focusout', e => { if (!menu.contains(e.relatedTarget)) setTimeout(() => { if (!menu.contains(document.activeElement)) closeMenu(); }, 0); });
document.addEventListener('mousedown', e => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest('[data-menu]')) closeMenu(); });
menu.addEventListener('click', async e => {
  const b = e.target.closest('[data-mk]'); if (!b) return; const id = menuFor; closeMenu();
  if (isForm(id)) return formMenu(id, b.dataset.mk);
  const d = Lib.get(id); if (!d) return;
  const k = b.dataset.mk;
  // the viewer's own templates
  if (k === 'tpl') { await saveAsTemplate(id); return refocusCard(id); }
  if (k === 'tnew') return newFromTemplate(id);
  if (k === 'tedit') return openDoc(id);
  if (k === 'trename') { const t = await askText('Rename template', d.tname || d.title); if (t != null && t.trim() && t.trim() !== d.tname) { Lib.renameTemplate(id, t.trim()); toast('Renamed.'); } return refocusCard(id); }
  if (k === 'tdel') {
    if (await ask({ title: `Delete the template “${d.tname || d.title}”?`, body: 'Documents you made from it stay as they are. The template can’t be brought back.', yes: 'Delete template', danger: true })) { Lib.purge(id); toast('Template deleted.'); }
    return requestAnimationFrame(() => (document.querySelector(`[data-menu="${CSS.escape(id)}"]`) || document.querySelector('#tplRow .tcard'))?.focus());
  }
  if (k === 'open') openDoc(id);
  if (k === 'rename') { const raw = (d.src.match(/^---\s*\n[\s\S]*?^title:\s*(.+)$/m) || [])[1]; const t = await askText('Rename document', raw ? raw.trim().replace(/^(["'])(.*)\1$/, '$2') : d.title); if (t != null && t.trim()) { Lib.save(id, setMetaIn(d.src, 'title', t.trim())); toast('Renamed.'); } }
  if (k === 'dup') { try { Lib.duplicate(id); toast('Duplicated.'); } catch (err) { toast(err.message, 5000); } }
  if (k === 'pin') Lib.pin(id, !d.pinned);
  refocusCard(id);
  if (k === 'dlsrc') { try { await saveFile((Exp ? Exp.slug(d.title) : 'document') + '.md', d.src); toast('Downloaded.'); } catch (err) { toast(err.message, 4000); } }
  if (k === 'trash') { Lib.trash(id); toast('Moved to the trash. You can restore it from there.', 3500); refocusCard(''); }
  if (k === 'restore') { Lib.restore(id); toast('Restored.'); }
  if (k === 'purge') { if (await ask({ title: `Delete “${d.template ? d.tname || d.title : d.title}” for good?`, body: 'It will be removed with its images and history. This can’t be undone.', yes: 'Delete for good', danger: true })) Lib.purge(id); }
});
/** Keep a document as one of the viewer's own templates, under a name they choose. Resolves the template's id, or null. */
async function saveAsTemplate(id) {
  if (id === state.id) flushSave();
  const d = Lib.get(id); if (!d || !Lib.saveAsTemplate) return null;
  const name = await askText('Name the template', d.title); if (name == null || !name.trim()) return null;
  try {
    const nm = name.trim().slice(0, 120), tid = Lib.saveAsTemplate(id, nm); toast(`Saved “${nm}” as a template. It’s under Start a new document.`, 3500);
    // it's drawn last in the row of templates, usually out of sight: scroll the row (only the row) to show it
    requestAnimationFrame(() => { const row = $('tplRow'), c = row.querySelector(`.ucard[data-id="${CSS.escape(tid)}"]`); if (!c) return; const dx = c.getBoundingClientRect().right - row.getBoundingClientRect().right; if (dx > 0) row.scrollLeft += dx + 8; });
    return tid;
  }
  catch (err) { toast(err.message, 6000); return null; }
}
async function formMenu(id, k) {
  const f = Forms.entry(id); if (!f) return;
  if (k === 'open') return openForm(id);
  if (k === 'rename') { const t = await askText('Rename form', f.title); if (t != null && t.trim() && t.trim() !== f.title) { Forms.rename(id, t.trim()); toast('Renamed.'); } }
  if (k === 'dup') { try { Forms.duplicate(id); toast('Duplicated.'); } catch (err) { toast(err.message, 5000); } }
  if (k === 'pin') Forms.pin(id, !f.pinned);
  refocusCard(id);
  if (k === 'dlfilled' || k === 'dlorig') await downloadForm(id, k === 'dlorig' ? 'orig' : 'filled', { say: m => toast(m, 6000) });
  if (k === 'trash') { Forms.trash(id); toast('Moved to the trash. You can restore it from there.', 3500); refocusCard(''); }
  if (k === 'restore') { Forms.restore(id); toast('Restored.'); }
  if (k === 'purge') { if (await ask({ title: `Delete “${f.title}” for good?`, body: 'The PDF and your answers will be removed. This can’t be undone.', yes: 'Delete for good', danger: true })) Forms.purge(id); }
}
function askText(title, value) {
  return new Promise(res => {
    $('askT').textContent = title; $('askB').innerHTML = `<input id="askIn" class="askin" aria-label="${esc(title)}">`; $('askYes').textContent = 'Save'; $('askYes').classList.remove('danger');
    const inp = $('askIn'); inp.value = value || '';
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('askYes').click(); } };
    openSheet('askS', '#askIn'); setTimeout(() => inp.select(), 30);
    ask.res = ok => res(ok ? inp.value : null);
  });
}
function setMetaIn(src, key, val) {
  const lines = src.split('\n');
  if (!/^---\s*$/.test(lines[0] || '')) return `---\n${key}: ${val}\n---\n\n` + src;
  let end = 1; while (end < lines.length && !/^(---|\.\.\.)\s*$/.test(lines[end])) end++;
  for (let k = 1; k < end; k++) if (new RegExp('^' + key + ':', 'i').test(lines[k])) { lines[k] = `${key}: ${val}`; return lines.join('\n'); }
  lines.splice(end, 0, `${key}: ${val}`); return lines.join('\n');
}

/* import, backup */
$('importBtn').onclick = () => $('fileIn').click();
$('restoreBtn').onclick = () => $('fileIn').click();
$('fileIn').addEventListener('change', async e => { const files = [...e.target.files]; e.target.value = ''; importFiles(files); });
$('pdfIn').addEventListener('change', async e => { const files = [...e.target.files]; e.target.value = ''; importFiles(files); });
const isPdfFile = f => !!f && (/\.pdf$/i.test(f.name || '') || f.type === 'application/pdf');
/** Documents, backups and PDF forms, from the file picker or a drop. One new item opens straight away. */
async function importFiles(files) {
  let made = 0, madeForms = 0, lastId = null, lastForm = null, restored = false; const notes = [];
  for (const f of files) {
    try {
      if (/\.(docx|odt|rtf|ipynb|zip)$/i.test(f.name || '')) toast(`Reading ${f.name}…`, 8000);
      if (isPdfFile(f)) {
        if (!Forms) throw new Error('The PDF form tools didn’t load. Reload Galley and try again.');
        toast(`Adding ${f.name || 'the PDF'}…`, 8000);
        lastForm = await Forms.add(f); madeForms++; continue;
      }
      const r = /\.galley\.md$/i.test(f.name || '') ? await readGalleySource(f) : await Imp.importFile(f);
      if (r.kind === 'backup') {
        const docs = Array.isArray(r.data.documents) ? r.data.documents : [];
        const c = Lib.backupCounts ? Lib.backupCounts({ ...r.data, documents: docs }) : { total: docs.length, fresh: docs.length };
        const fc = Forms && Array.isArray(r.data.forms) ? Forms.countNew(r.data.forms) : { total: 0, fresh: 0, skipped: 0 };
        // forms whose PDF lives only in a claude.ai account can't come back here
        const away = fc.skipped ? ` ${plural(fc.skipped, 'PDF form isn’t', 'PDF forms aren’t')} restored, because ${fc.skipped === 1 ? 'its PDF is' : 'their PDFs are'} kept in your claude.ai account. Open Galley on claude.ai to restore ${fc.skipped === 1 ? 'it' : 'them'}.` : '';
        if (!c.fresh && !fc.fresh) { toast(fc.skipped && !c.total && !fc.total ? away.trim() : 'Everything in that backup is already in your library, so nothing was added.' + away, 6000); continue; }
        const all = c.fresh === c.total && fc.fresh === fc.total;
        const body = (all ? `${itemsText(c.total, fc.total)} from ${f.name} will be added to your library. Nothing you have now is replaced.`
          : `${itemsText(c.fresh, fc.fresh)} of ${(c.total + fc.total).toLocaleString()} in ${f.name} ${c.fresh + fc.fresh === 1 ? 'is' : 'are'} new and will be added. The rest ${c.total + fc.total - c.fresh - fc.fresh === 1 ? 'is' : 'are'} already here. Nothing you have now is replaced.`) + away;
        if (await ask({ title: 'Restore this backup?', body, yes: 'Restore' })) {
          if (c.fresh) made += Lib.restoreBackup({ ...r.data, documents: docs });
          if (fc.fresh) { if (fc.fresh > 1) toast('Restoring PDF forms…', 8000); madeForms += await Forms.restoreItems(r.data.forms); }
          restored = true;   // a restore never opens one of its items
        }
      } else if (r.kind === 'docs') {   // a zip of documents
        if (r.cancelled) { clearTimeout(toast.t); $('toast').classList.remove('show'); }
        for (const d of r.docs) { lastId = await makeImported(d); made++; }
        if (r.note) notes.push(r.note);
      } else { lastId = await makeImported(r); made++; if (r.note) notes.push(r.note); }
    } catch (err) { toast(err.message, 6000); }
  }
  const note = notes.length ? ' ' + notes.join(' ') : '';
  if (!restored && made + madeForms === 1) {
    if (lastForm) { openForm(lastForm, { fresh: true }); toast(`Added “${Forms.entry(lastForm)?.title || 'the form'}” to your library.`, 3500); }
    else if (lastId) { openDoc(lastId); if (note) toast(note.trim(), 8000); else if ($('toast').textContent.startsWith('Reading ')) { clearTimeout(toast.t); $('toast').classList.remove('show'); } }
  } else if (made + madeForms) { toast(`${itemsText(made, madeForms)} added.${note}`, note ? 8000 : 2600); drawLibrary(); }
}
/** Make a document from an import result, with the images that came with it. Resolves its id. */
async function makeImported(r) {
  const id = Lib.create(r.src);
  if (r.images && r.images.length) {
    let src = r.src;
    for (const im of r.images) {
      try { const n = await Lib.putImage(id, im.name, im.blob, im.data); if (n !== im.name) src = src.split(`img:${im.name})`).join(`img:${n})`).split(`{${im.name}}`).join(`{${n}}`); }
      catch (err) { toast(err.message, 6000); break; }
    }
    if (src !== r.src) Lib.save(id, src);
  }
  return id;
}
/** A .galley.md file (as kept in a folder copy) is Galley source: open it exactly as it is. */
async function readGalleySource(f) {
  if (f.size > 5 * 1024 * 1024) throw new Error(`${f.name} is larger than 5 MB, which is more than a document can hold. Split it into smaller files.`);
  const src = (await f.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (/\u0000/.test(src.slice(0, 2000))) throw new Error(`${f.name} isn’t a text file, so Galley can’t open it.`);
  return { kind: 'doc', src, name: f.name };
}
$('lmain').addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); $('lmain').classList.add('drop'); } });
$('lmain').addEventListener('dragleave', e => { if (e.target === $('lmain')) $('lmain').classList.remove('drop'); });
$('lmain').addEventListener('drop', e => { $('lmain').classList.remove('drop'); if (e.dataTransfer.files.length) { e.preventDefault(); importFiles([...e.dataTransfer.files]); } });
$('backupBtn').onclick = async () => {
  toast('Preparing the backup…', 8000);
  let b; try { b = Lib.backupWithImages ? await Lib.backupWithImages() : Lib.backup(); } catch (err) { b = Lib.backup(); }
  // PDF forms go in too, each with its PDF, so a backup brings back everything
  if (Forms && Forms.count(false) + Forms.count(true)) {
    try { b.forms = await Forms.backupItems(); }
    catch (err) { toast('The PDF forms couldn’t be added to the backup, so it has your documents only. Try again in a moment.', 6000); }
    const lost = (b.forms || []).filter(x => !x.pdf && !x.asset).length;
    if (lost) toast(`${plural(lost, 'PDF form isn’t', 'PDF forms aren’t')} in this browser any more, so ${lost === 1 ? 'it' : 'they'} can’t go into the backup. Add ${lost === 1 ? 'it' : 'them'} again to keep ${lost === 1 ? 'it' : 'them'}.`, 7000);
  }
  const data = JSON.stringify(b, null, 1);
  const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  try { await saveFile(`galley-backup-${day}.json`, data); toast('Backup saved. Restore it any time from this screen.', 3500); }
  catch (err) { toast(err.code === 'unavailable' ? 'Downloads aren’t available in this view, so the backup can’t be saved. Open Galley on claude.ai in a browser to back up.' : err.message, 6000); }
};

/* folder copy: off claude.ai, in Chrome and Edge on a computer (GalleyFolder in library.js) */
function drawFolder() {
  const i = Folder ? Folder.info : null; const box = $('folderBox');
  box.hidden = !i || !i.supported; if (box.hidden) return;
  const on = i.state !== 'off';
  $('folderBtn').hidden = on; $('folderHint').hidden = on; $('folderOn').hidden = !on;
  $('folderReconnect').hidden = i.state !== 'reconnect';
  const st = $('folderStat'); st.dataset.s = i.state;
  const b = document.createElement('b'); b.textContent = i.name || 'Folder';
  st.replaceChildren(b, i.state === 'copying' ? 'Copying to folder…' : i.state === 'ok' ? (i.skipped ? `Up to date, except ${plural(i.skipped, 'PDF form', 'PDF forms')} Galley couldn’t write. It tries again after your next change.` : 'Up to date.') : i.state === 'reconnect' ? 'Copying is paused until you reconnect the folder.' : i.error || '');
  st.classList.toggle('part', i.state === 'ok' && !!i.skipped);
  st.title = i.state === 'ok' && i.at ? 'Last copied ' + new Date(i.at).toLocaleTimeString() : '';
}
if (Folder) Folder.onChange(i => {
  const was = drawFolder.last; drawFolder.last = i.state;
  if (i.state === 'error' && was !== 'error') toast(i.error, 7000);
  if (i.state === 'reconnect' && was !== 'reconnect' && was) toast('Galley lost permission to save in the folder. Choose Reconnect folder to carry on.', 6000);
  const moveFocus = document.activeElement && document.activeElement.closest && document.activeElement.closest('#folderBox');
  drawFolder(); syncNote();
  if (moveFocus && document.activeElement && document.activeElement.offsetParent === null) (i.state === 'off' ? $('folderBtn') : $('folderStop')).focus();
});
$('folderBtn').onclick = async () => {
  try { if (await Folder.choose()) toast(`Copying your documents and PDF forms to “${Folder.info.name}”.`, 3500); }
  catch (err) { toast(err.message, 6000); }
  drawFolder(); if (Folder.info.state !== 'off') $('folderStop').focus();
};
$('folderReconnect').onclick = async () => {
  if (!(await Folder.reconnect())) toast('Galley wasn’t allowed to save in the folder. Reconnect and choose Allow, or stop copying.', 6000);
};
$('folderStop').onclick = async () => {
  await Folder.stop(); toast('Stopped copying. Files already in the folder stay there.', 3500); $('folderBtn').focus();
};

/* ───────────── open a document ───────────── */
function openDoc(id, { fresh = false } = {}) {
  const d = Lib.get(id); if (!d) { toast('That document is no longer here.'); return showLibrary(); }
  if (state.form) closeForm();
  if (state.id && state.id !== id) flushSave();
  state.id = id; Lib.lastOpened = id; document.body.dataset.mode = 'ed';
  closeMenu(); hideFind();
  G.setImageResolver(name => Lib.imageURL(state.id, name));
  G.setLooseImageResolver?.(stem => { const d = Lib.get(state.id); const k = d && Object.keys(d.images || {}).find(n => n.replace(/\.[^.]+$/, '') === stem); return k ? Lib.imageURL(state.id, k) : null; });
  // nothing from the last document survives: suggestions, preview, caches, find results
  closePop(); slip.classList.remove('show'); slipOff = -1; issueIdx = 0; F.list = []; F.i = -1; inputSeq++; cxyKey = '';
  ta.value = d.src; state.zoom = null; lastActive = -1;
  computeLines(); paintHL(); ta.scrollTop = 0; hl.scrollTop = 0; proof.scrollTop = 0;
  ta.setSelectionRange(0, 0);
  setSaveState('saved');
  rerender();
  let pos = null; try { pos = JSON.parse(store.get('galley.pos.' + id) || 'null'); } catch (e) {}
  if (pos && !fresh) { const n = ta.value.length; ta.setSelectionRange(Math.min(pos.s, n), Math.min(pos.e, n)); ta.scrollTop = pos.st || 0; hl.scrollTop = ta.scrollTop; proof.scrollTop = pos.pt || 0; markActive(true); }
  if (fresh) {
    // put the caret on the first body line, after front matter and title
    const p = ta.value.search(/\n\n(?![-%\\])[^\n]/); const at = p >= 0 ? p + 2 : 0;
    ta.focus({ preventScroll: true }); ta.setSelectionRange(at, at);
  } else if (innerWidth > 760) ta.focus({ preventScroll: true });
  hot(); emit('open', id);
}
addEventListener('pagehide', rememberPos);
proof.addEventListener('scroll', debounce(rememberPos, 400));

/* ───────────── open a PDF form ───────────── */
/* The form takes the work area (#formw); the header keeps back, title, save state, commands and Export. */
let formCtl = null, formSeq = 0;
function closeForm() {
  formSeq++;
  if (formCtl) { try { formCtl.close(); } catch (e) { console.error(e); } formCtl = null; }
  state.form = null; $('formw').textContent = ''; $('stForm').textContent = ''; $('stFormPage').textContent = '';
  $('titleIn').setAttribute('aria-label', 'Document title'); $('exportBtn').textContent = 'Export';
}
async function openForm(id, { fresh = false } = {}) {
  const e = Forms && Forms.entry(id);
  if (!e || e.trashed) { toast('That form is no longer here.'); return showLibrary(); }
  if (state.id) { flushSave(); rememberPos(); state.id = null; }
  if (state.form) closeForm();
  state.form = id; Lib.lastOpened = 'form:' + id; document.body.dataset.mode = 'form';
  closeMenu(); closePop(); hideFind(); slip.classList.remove('show');
  $('titleIn').value = e.title; $('titleIn').setAttribute('aria-label', 'Form title'); $('exportBtn').textContent = 'Download';
  document.title = e.title + ' – Galley';
  setFormSave('saved'); drawFormStat(); hot();
  const seq = ++formSeq;
  let c;
  try {
    c = await Forms.open(id, $('formw'), {
      toast: m => toast(m, m.length > 60 ? 6000 : 2600),
      onTitle: t => { if (state.form !== id) return; if (document.activeElement !== $('titleIn')) $('titleIn').value = t; document.title = t + ' – Galley'; },
      onState: st => { if (state.form !== id) return; setFormSave(st); drawFormStat(); },
      // the card shown when the form can't be opened
      onAction: k => { if (k === 'pdf') { showLibrary(); $('pdfIn').click(); } else showLibrary(); },
      onPage: (i, n) => { if (state.form === id) $('stFormPage').textContent = n > 1 ? `Page ${i} of ${n}` : ''; }
    });
  } catch (err) { if (seq === formSeq) toast(err.message, 6000); return; }
  if (seq !== formSeq || state.form !== id) { c.close(); return; }
  formCtl = c; drawFormStat();
  if (c.error) $('stFormPage').textContent = '';
  // a form just added: start at its first empty field (on a computer; a phone would throw up the keyboard)
  if (fresh && innerWidth > 760 && c.stats.fields && c.stats.filled < c.stats.fields) c.focusFirstEmpty();
}
function setFormSave(s) {
  const el = $('saveState'); el.classList.toggle('bad', s === 'error');
  const st = Forms ? Forms.status : 'local';
  // 'Saving…' isn't written in a form: answers save half a second after each change, and a status that
  // flips on every field would interrupt screen readers reading the next field's label
  if (s === 'saving') { if (el.classList.contains('bad')) el.textContent = ''; el.classList.remove('bad'); return; }
  const t = s === 'error' ? 'Not saved: this browser is out of room' : st === 'synced' ? 'Saved to your account' : st === 'offline' ? 'Saved here, will sync' : 'Saved';
  if (el.textContent !== t) el.textContent = t;
}
function drawFormStat() {
  if (!state.form) return;
  const s = formCtl ? formCtl.stats : null; const e = Forms.entry(state.form);
  if (formCtl && formCtl.error) { $('stForm').textContent = ''; $('stFormPage').textContent = ''; return; }
  $('stForm').textContent = s ? (s.fields ? `${s.filled} of ${plural(s.fields, 'field', 'fields')} filled` + (s.required ? (s.requiredEmpty ? ` · ${s.requiredEmpty} required left` : ' · every required field is filled') : '') : 'This PDF has no fillable fields')
    : e ? filledText(e) : '';
}
const formStem = id => { const t = Forms.entry(id)?.title || ''; const s = Exp && Exp.slug ? Exp.slug(t) : ''; return s && (s !== 'document' || /document/i.test(t)) ? s : 'form'; };
const FORM_FILES = { filled: 'filled', flat: 'flattened' };
/** Save a form as a PDF: 'filled' (fields stay fillable), 'flat' (answers printed in) or 'orig' (as it was added). */
async function downloadForm(id, kind, { say = () => {} } = {}) {
  if (!Forms.entry(id)) { say('That form is no longer here.'); return false; }
  if (formCtl && state.form === id) await formCtl.save();
  const file = kind === 'orig' ? formStem(id) + '.pdf' : `${formStem(id)}-${FORM_FILES[kind]}.pdf`;
  try {
    say(kind === 'flat' ? 'Printing your answers into the pages…' : kind === 'filled' ? 'Writing your answers into the PDF…' : 'Getting the original PDF…');
    const bytes = kind === 'orig' ? await Forms.originalBytes(id) : await Forms.filledBytes(id, { flatten: kind === 'flat', quiet: true, onStatus: m => say(m) });
    say(`Saving ${file}…`);
    await saveFile(file, bytes);
    const warn = (bytes.galleyWarnings || []).join(' ');
    say(`Saved ${file}.` + (warn ? ' ' + warn : ''), !!warn);
    return true;
  } catch (err) {
    // saveFile's own messages are written for the export sheet's text formats: say it for a PDF here
    const c = err && err.code;
    const m = c === 'unavailable' ? 'Downloads aren’t available in this view. To save the PDF, open Galley on claude.ai in a browser.'
      : c === 'declined' ? 'Download cancelled.'
      : c === 'too_large' ? 'This PDF is too large to save here. Open Galley in a browser on a computer to download it.'
      : c === 'rate_limited' || c === 'host_unavailable' ? err.message
      : c ? 'The PDF didn’t download. Try again.'
      : (err && err.message) || 'The PDF didn’t download. Try again.';
    say(m, true);
    return false;
  }
}

/* ───────────── saving ───────────── */
function setSaveState(s) {
  const el = $('saveState');
  el.classList.toggle('bad', s === 'failed');
  el.textContent = s === 'saving' ? 'Saving…' : s === 'failed' ? 'Not saved: this browser is out of room' : Lib.status === 'synced' ? 'Saved to your account' : Lib.status === 'offline' ? 'Saved here, will sync' : 'Saved';
}
let dirty = false;
let saveFailed = false;
function save() {
  if (!state.id) return; dirty = false;
  if (!Lib.entry(state.id)) { toast('This document was deleted in another tab or window, so these changes aren’t saved. Copy what you need, then go back to your documents.', 7000); return; } const ok = Lib.save(state.id, ta.value); setSaveState(ok ? 'saved' : 'failed');
  if (!ok && !saveFailed) toast('This browser is out of storage, so the latest changes aren’t saved. Back up your documents, then remove images or old documents.', 7000);
  saveFailed = !ok; rememberPos(); hot();
}
function rememberPos() { if (state.id) store.set('galley.pos.' + state.id, JSON.stringify({ s: ta.selectionStart, e: ta.selectionEnd, st: Math.round(ta.scrollTop), pt: Math.round(proof.scrollTop) })); }
const saveSoon = debounce(save, 500);
function flushSave() { if (state.id) save(); }
function saveVersion() {
  if (!state.id) return;
  // a title being edited counts: commit it first (its change event writes it into the text)
  if (document.activeElement === $('titleIn')) $('titleIn').blur();
  save(); Lib.snapshot(state.id, 'Saved version'); toast('Saved. A version was added to History.'); }
function hot() { window.claude?.hot?.snapshot?.(() => ({ id: state.id, src: state.id ? ta.value : null, form: state.form, mode: document.body.dataset.mode })); }
addEventListener('pagehide', flushSave);

addEventListener('storage', e => {
  if (!state.id || e.key !== 'galley.v2.doc.' + state.id || !e.newValue) return;
  let d; try { d = JSON.parse(e.newValue); } catch (err) { return; }
  if (d.src === ta.value) return;
  if (!dirty) { const p = ta.selectionStart; ta.value = d.src; computeLines(); paintHL(); rerender(); ta.setSelectionRange(Math.min(p, ta.value.length), Math.min(p, ta.value.length)); toast('Updated with changes made in another tab.'); }
  else toast('This document was also changed in another tab. The version you save last is kept; older text stays in History.', 6000);
});
Lib.onChange(what => {
  if (what === 'status') { syncNote(); if (state.id) setSaveState('saved'); }
  if (what === 'list') { if (document.body.dataset.mode === 'lib') drawLibrary(); }
  if (what && what.warn) toast(what.warn, 5000);
  if (what && what.remoteDoc && what.remoteDoc === state.id) {
    // another device changed the open document; take it only if we have nothing unsaved
    const d = Lib.get(state.id); if (d && d.src !== ta.value && !dirty) { const p = ta.selectionStart; ta.value = d.src; computeLines(); paintHL(); rerender(); ta.setSelectionRange(Math.min(p, ta.value.length), Math.min(p, ta.value.length)); toast('Updated with changes from another device.'); }
  }
});

/* ───────────── rendering ───────────── */
function paintHL() { hl.innerHTML = highlight(ta.value); hl.scrollTop = ta.scrollTop; }
function rerender() {
  if (!state.id) return;
  const keep = proof.scrollTop;
  try {
    R = render(ta.value);
    state.pages = paginate(R, $('pages'));
  } catch (e) {
    console.error(e);
    $('pages').innerHTML = `<div class="loading">This document couldn’t be set: ${esc(e.message)}. Undo your last change (${MOD}Z) and try again.</div>`;
    return;
  }
  proof.scrollTop = keep;
  applyZoom(); updateChrome(); markActive(true); updateSlip();
  emit('render', R);
}
let rTimer = 0;
function rerenderSoon() { clearTimeout(rTimer); const n = ta.value.length; rTimer = setTimeout(rerender, n < 20000 ? 140 : n < 80000 ? 350 : 700); }

function plainTitle(t) { return (t || '').replace(/\$([^$]*)\$/g, '$1').replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1').replace(/[*_`\\{}]/g, '').trim(); }
function updateChrome() {
  const m = R.doc.meta; const title = plainTitle(m.title) || Lib.entry(state.id)?.title || 'Untitled';
  // the field shows the title as written, so math or commands in it survive an edit
  if (document.activeElement !== $('titleIn')) $('titleIn').value = rawTitle() || title;
  document.title = title + ' – Galley';
  // words of running text, counted the way the library card and History count them
  const words = Lib.words(ta.value);
  $('stWords').textContent = `${words.toLocaleString()} words`;
  $('stPages').textContent = `${state.pages} ${state.pages === 1 ? 'page' : 'pages'}`;
  const iss = R.cx.issues.filter((x, k, a) => a.findIndex(y => y.msg === x.msg && y.line === x.line) === k).sort((a, b) => a.line - b.line);
  R.iss = iss;
  const b = $('stIssues'); b.textContent = iss.length ? `${iss.length} ${iss.length === 1 ? 'issue' : 'issues'}` : 'No issues'; b.classList.toggle('bad', !!iss.length);
  $('issues').innerHTML = iss.length ? iss.map(x => `<button class="row" data-line="${x.line}"><span class="n">${x.line + 1}</span><span>${esc(x.msg)}</span></button>`).join('') : '<div class="empty">Every label, citation and formula resolves.</div>';
  queueMicrotask(() => emit('chrome', R));
  $('outline').innerHTML = R.num.heads.length ? R.num.heads.map(h => `<button class="row l${h.level}" data-line="${h.line}"><span class="n">${h.num || '·'}</span><span>${esc(plainTitle(h.text))}</span></button>`).join('') : '<div class="empty">Headings you write appear here.</div>';
}

/* line bookkeeping */
function computeLines() { const v = ta.value; const a = [0]; let i = -1; while ((i = v.indexOf('\n', i + 1)) !== -1) a.push(i + 1); state.lineStarts = a; }
function lineOf(pos) { const a = state.lineStarts; let lo = 0, hi = a.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (a[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; }
function posOfLine(l) { const a = state.lineStarts; return l < a.length ? a[Math.max(0, l)] : ta.value.length; }

let lastActive = -1;
function markActive(force) {
  if (!R) return;
  const pos = ta.selectionStart; const L = lineOf(pos);
  const col = pos - posOfLine(L);
  $('stPos').textContent = `Line ${L + 1}, column ${col + 1}`;
  if (L === lastActive && !force) return; lastActive = L;
  const pages = $('pages');
  pages.querySelectorAll('.on').forEach(e => e.classList.remove('on'));
  let best = null;
  pages.querySelectorAll('.pbody > [data-line]').forEach(e => { const a = +e.dataset.line, b = +e.dataset.end; if (a <= L && L <= b && !best) best = e; });
  if (best) {
    pages.querySelectorAll(`.pbody > [data-line="${best.dataset.line}"]`).forEach(e => e.classList.add('on'));
    if (document.activeElement === ta && work.dataset.view === 'split') {
      const r = best.getBoundingClientRect(), pr = proof.getBoundingClientRect();
      if (r.top < pr.top + 20 || r.bottom > pr.bottom - 20) proof.scrollBy({ top: r.top - pr.top - pr.height * 0.3, behavior: reduced() ? 'auto' : 'smooth' });
    }
  }
  const rows = [...$('outline').querySelectorAll('.row')]; rows.forEach(a => a.classList.remove('on'));
  const hs = rows.filter(a => +a.dataset.line <= L); if (hs.length) hs[hs.length - 1].classList.add('on');
}
let cxyKey = '', cxyVal = null;
function caretXY(pos) {
  const key = pos + ':' + ta.value.length + ':' + ta.clientWidth;
  if (key === cxyKey && cxyVal && mirror.dataset.v === String(inputSeq)) return { ...cxyVal, y: cxyVal.y0 - ta.scrollTop };
  mirror.textContent = ta.value.slice(0, pos);
  const s = document.createElement('span'); s.textContent = '\u200b'; mirror.appendChild(s);
  cxyKey = key; mirror.dataset.v = String(inputSeq); cxyVal = { x: s.offsetLeft, y0: s.offsetTop, h: s.offsetHeight || 22 };
  return { x: s.offsetLeft, y: s.offsetTop - ta.scrollTop, h: s.offsetHeight || 22 };
}
function revealPos(p) { const { y } = caretXY(p); if (y < 30 || y > ta.clientHeight - 60) { ta.scrollTop += y - ta.clientHeight * 0.3; hl.scrollTop = ta.scrollTop; } }
function jumpToLine(l, select) {
  if (work.dataset.view === 'proof') setView(innerWidth < 600 ? 'write' : 'split');
  const p = posOfLine(l); const e = ta.value.indexOf('\n', p);
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(p, select ? (e < 0 ? ta.value.length : e) : p);
  revealPos(p); markActive(true);
}

/* ───────────── editing primitives (keep native undo) ───────────── */
function replaceRange(a, b, text) {
  // in Pages view the source pane is display:none and the textarea can't take focus; show it off-screen for the
  // moment of the edit, so the edit lands in the text and its undo history (never in whatever field has focus)
  const ep = $('editp'), hidden = !ta.getClientRects().length, keep = hidden && ep.getAttribute('style');
  if (hidden) ep.style.cssText = 'display:block;position:fixed;left:-10000px;top:0;width:600px;height:400px';
  let ok = false;
  try {
    ta.focus({ preventScroll: true }); ta.setSelectionRange(a, b);
    if (document.activeElement === ta) try { ok = document.execCommand('insertText', false, text); } catch (e) {}
  } finally { if (hidden) { if (keep != null) ep.setAttribute('style', keep); else ep.removeAttribute('style'); } }
  if (!ok) { ta.setRangeText(text, a, b, 'end'); onInput(); return; }
  // Chrome can leave the caret one place early when a deletion empties the last line; put it where the text ends
  const e = a + text.length; if ((ta.selectionStart !== e || ta.selectionEnd !== e) && ta.value.slice(a, e) === text) ta.setSelectionRange(e, e);
}
/** Replace the whole text with out, touching only the part that changed (so undo selects just that part). Returns the changed range. */
function replaceAllText(out, quiet) {
  const v = ta.value; if (out === v) return null;
  const max = Math.min(v.length, out.length); let s = 0; while (s < max && v[s] === out[s]) s++;
  let e = 0; while (e < max - s && v[v.length - 1 - e] === out[out.length - 1 - e]) e++;
  (quiet ? editQuietly : replaceRange)(s, v.length - e, out.slice(s, out.length - e));
  return [s, out.length - e];
}
function insertSnippet(a, b, snip) {
  const i1 = snip.indexOf('‸'); const i2 = i1 >= 0 ? snip.indexOf('‸', i1 + 1) : -1;
  const s = snip.replace(/‸/g, ''); replaceRange(a, b, s);
  if (i1 >= 0) ta.setSelectionRange(a + i1, i2 >= 0 ? a + i2 - 1 : a + i1);
}
/** Insert a block snippet on its own lines at the caret. */
function insertBlock(snip) {
  const v = ta.value, p = ta.selectionStart, q = ta.selectionEnd;
  const ls = v.lastIndexOf('\n', p - 1) + 1; const lineTxt = v.slice(ls, (v.indexOf('\n', p) + 1 || v.length + 1) - 1);
  if (!lineTxt.trim()) {
    // on an empty line: keep a blank line between the block and the paragraph above
    const prevLine = ls > 0 ? v.slice(v.lastIndexOf('\n', ls - 2) + 1, ls - 1) : '';
    return insertSnippet(ls, Math.max(q, ls + lineTxt.length), (prevLine.trim() ? '\n' : '') + snip + (v.slice(ls + lineTxt.length, ls + lineTxt.length + 2) === '\n\n' ? '' : '\n'));
  }
  // otherwise put it after the paragraph the caret is in, so the paragraph stays whole
  const nb = v.slice(q).search(/\n[ \t]*\n/); const at = nb < 0 ? v.length : q + nb;
  insertSnippet(at, at, '\n\n' + snip + (nb < 0 ? '\n' : ''));
}
function wrapSel(l, r, ph = 'text') {
  const a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b);
  // emphasis: count the run of * or _ around the selection, so italic inside bold (***x***) is added to it
  // and taken away again, rather than the inner * of ** being read as italic and the bold lost
  if (sel && l === r && /^(\*{1,2}|_{1,2})$/.test(l)) {
    const v = ta.value, ch = l[0], one = l.length === 1;
    const on = run => run > 0 && (one ? run === 1 || run >= 3 : run >= 2);
    let lo = 0, ro = 0; while (a - lo - 1 >= 0 && v[a - lo - 1] === ch) lo++; while (b + ro < v.length && v[b + ro] === ch) ro++;
    let li = 0, ri = 0; while (li < sel.length && sel[li] === ch) li++; while (ri < sel.length - li && sel[sel.length - 1 - ri] === ch) ri++;
    const out = Math.min(lo, ro), inn = Math.min(li, ri);
    if (inn && !out) {
      if (on(inn)) { replaceRange(a, b, sel.slice(l.length, sel.length - r.length)); ta.setSelectionRange(a, b - l.length - r.length); }
      else { replaceRange(a, b, sel.slice(0, inn) + l + sel.slice(inn, sel.length - inn) + r + sel.slice(sel.length - inn)); ta.setSelectionRange(a, b + l.length + r.length); }
      return;
    }
    if (out) {
      if (on(out)) { replaceRange(a - l.length, b + r.length, sel); ta.setSelectionRange(a - l.length, b - l.length); }
      else { replaceRange(a, b, l + sel + r); ta.setSelectionRange(a + l.length, b + l.length); }
      return;
    }
  }
  if (sel.startsWith(l) && sel.endsWith(r) && sel.length >= l.length + r.length) { replaceRange(a, b, sel.slice(l.length, sel.length - r.length)); ta.setSelectionRange(a, b - l.length - r.length); return; }
  if (ta.value.slice(a - l.length, a) === l && ta.value.slice(b, b + r.length) === r && sel) { replaceRange(a - l.length, b + r.length, sel); ta.setSelectionRange(a - l.length, b - l.length); return; }
  const body = sel || ph;
  replaceRange(a, b, l + body + r); ta.setSelectionRange(a + l.length, a + l.length + body.length);
}
/** Apply fn to each selected line (whole lines). */
function mapLines(fn) {
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
  const ls = v.lastIndexOf('\n', a - 1) + 1; let le = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b); if (le < 0) le = v.length;
  const lines = v.slice(ls, le).split('\n'); const out = lines.map((l, i) => fn(l, i, lines)).join('\n');
  replaceRange(ls, le, out); ta.setSelectionRange(ls, ls + out.length);
}
function setHeading(level) {
  const a = ta.selectionStart, b = ta.selectionEnd, ls = ta.value.lastIndexOf('\n', a - 1) + 1;
  const old = (ta.value.slice(ls).match(/^#{1,6}[ \t]+/) || [''])[0].length, nw = level ? level + 1 : 0;
  mapLines(l => { const t = l.replace(/^#{1,6}[ \t]+/, ''); return level ? '#'.repeat(level) + ' ' + t : t; });
  // keep the caret on the same character of the heading text
  if (a === b) { const p = Math.max(ls + nw, a - old + nw); ta.setSelectionRange(p, p); }
  else { const e = ta.selectionEnd; ta.setSelectionRange(e, e); }
}
function toggleList(kind) {
  const re = /^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/;
  const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd; const ls = v.lastIndexOf('\n', a - 1) + 1; let le = v.indexOf('\n', b); if (le < 0) le = v.length;
  const lines = v.slice(ls, le).split('\n').filter(l => l.trim());
  const is = { ul: /^\s*[-*+]\s+(?!\[)/, ol: /^\s*\d+[.)]\s+/, task: /^\s*[-*+]\s+\[[ xX]\]\s+/ }[kind];
  const all = lines.length && lines.every(l => is.test(l));
  let n = 0;
  mapLines(l => {
    if (!l.trim()) return l; const m = l.match(re); const ind = m ? m[1] : (l.match(/^\s*/)[0]); const body = m ? l.slice(m[0].length) : l.trimStart();
    if (all) return ind + body;
    n++; return ind + (kind === 'ul' ? '- ' : kind === 'ol' ? `${n}. ` : '- [ ] ') + body;
  });
  const e = ta.selectionEnd; ta.setSelectionRange(e, e);
}
function insertLink() {
  const a = ta.selectionStart, b = ta.selectionEnd, sel = ta.value.slice(a, b);
  if (/^https?:\/\/\S+$/.test(sel)) return insertSnippet(a, b, `[‸link text‸](${sel})`);
  insertSnippet(a, b, `[${sel || 'link text'}](‸https://‸)`);
}

/* ───────────── toolbar ───────────── */
const ENVS = ['theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'proof', 'note'];
const TOOLS = [
  ['sel:heading'],
  ['b', 'B', 'Bold', `${MOD}B`, () => wrapSel('**', '**', 'bold text')],
  ['i', 'I', 'Italic', `${MOD}I`, () => wrapSel('*', '*', 'italic text')],
  ['', 'U̲', 'Underline', '', () => wrapSel('\\underline{', '}', 'text')],
  ['', 'S̶', 'Strikethrough', '', () => wrapSel('~~', '~~', 'text')],
  ['', '{ }', 'Inline code', `${MOD}E`, () => wrapSel('`', '`', 'code')],
  ['', 'Link', 'Link', '', insertLink],
  ['|'],
  ['m', 'x²', 'Inline math', `${MOD}M`, () => wrapSel('$', '$', 'x^2')],
  ['', '(1)', 'Numbered equation', '', () => insertBlock('$$\n‸E = mc^2‸\n$$ {#eq:label}')],
  ['|'],
  ['bl', '•', 'Bulleted list', `${MOD}⇧8`, () => toggleList('ul')],
  ['', '1.', 'Numbered list', `${MOD}⇧7`, () => toggleList('ol')],
  ['', '☐', 'Task list', '', () => toggleList('task')],
  ['', '“', 'Quote', '', () => mapLines(l => /^>\s?/.test(l) ? l.replace(/^>\s?/, '') : '> ' + l)],
  ['|'],
  ['', 'Table', 'Table', '', () => insertBlock(SNIPS.find(s => s.k === 'Table').s)],
  ['', 'Image', 'Image from a file', '', () => $('imgIn').click()],
  ['', 'Plot', 'Plot a function', '', () => insertBlock(SNIPS.find(s => s.k === 'Plot').s)],
  ['|'],
  ['', 'Note', 'Footnote', '', () => { const a = ta.selectionStart, b = ta.selectionEnd; insertSnippet(b, b, '^[‸Footnote text.‸]'); }],
  ['', 'Cite', 'Citation', '', () => { const p = ta.selectionEnd; const pre = /[^\s(\[]/.test(ta.value[p - 1] || ' ') ? ' [@' : '[@'; replaceRange(p, p, pre); checkTrigger(); }],
  ['', 'Ref', 'Cross-reference', '', () => { const p = ta.selectionEnd; const pre = /\S/.test(ta.value[p - 1] || ' ') ? ' @' : '@'; replaceRange(p, p, pre); checkTrigger(); }],
  ['sel:env'],
  ['|'],
  ['', '↶', 'Undo', `${MOD}Z`, () => { ta.focus(); document.execCommand('undo'); }],
  ['', '↷', 'Redo', IS_MAC ? '⌘⇧Z' : 'Ctrl+Y', () => { ta.focus(); document.execCommand('redo'); }],
  ['', 'Find', 'Find and replace', `${MOD}F`, () => showFind()],
];
function drawTools() {
  $('tools').innerHTML = TOOLS.map((t, k) => {
    if (t[0] === '|') return '<span class="sep" role="separator"></span>';
    if (t[0] === 'sel:heading') return `<select id="hSel" aria-label="Text style" title="Text style"><option value="0">Paragraph</option><option value="1">Section</option><option value="2">Subsection</option><option value="3">Subsubsection</option></select>`;
    if (t[0] === 'sel:env') return `<select id="envSel" aria-label="Insert a theorem-like block" title="Theorem, definition, proof…"><option value="">Theorem…</option>${ENVS.map(e => `<option value="${e}">${e[0].toUpperCase() + e.slice(1)}</option>`).join('')}</select>`;
    return `<button type="button" data-tool="${k}" class="${t[0]}" title="${esc(t[2])}${t[3] ? ` (${esc(t[3])})` : ''}" aria-label="${esc(t[2])}">${esc(t[1])}</button>`;
  }).join('');
  $('hSel').onchange = e => { setHeading(+e.target.value); };
  $('envSel').onchange = e => {
    const k = e.target.value; e.target.value = ''; if (!k) return;
    const lab = { theorem: 'thm', lemma: 'lem', corollary: 'cor', proposition: 'prop', definition: 'def', example: 'ex', remark: 'rem' }[k];
    const head = `::: ${k}${lab ? ` {#${lab}:‸label‸}` : ''}\n`;
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    if (a === b) return insertBlock(`${head}${lab ? 'Statement.' : '‸Text.‸'}\n:::`);
    // with a selection: wrap the selected lines in place instead of copying them
    const ls = v.lastIndexOf('\n', a - 1) + 1; let le = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b); if (le < 0) le = v.length;
    const before = ls > 0 && v.slice(v.lastIndexOf('\n', ls - 2) + 1, ls - 1).trim() ? '\n' : '';
    const nextLine = le < v.length ? v.slice(le + 1, (v.indexOf('\n', le + 1) + 1 || v.length + 1) - 1) : '';
    insertSnippet(ls, le, `${before}${head}${v.slice(ls, le).replace(/^\n+|\n+$/g, '')}\n:::${nextLine.trim() ? '\n' : ''}`);
  };
}
$('tools').addEventListener('mousedown', e => { if (e.target.closest('button[data-tool]')) e.preventDefault(); });
// a mouse wheel scrolls the toolbar sideways when it is wider than its strip (the rest of its buttons are off to the right)
$('tools').addEventListener('wheel', e => {
  const t = e.currentTarget; if (e.ctrlKey || t.scrollWidth <= t.clientWidth + 1 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  e.preventDefault(); t.scrollLeft += e.deltaY;
}, { passive: false });
$('tools').addEventListener('click', e => { const b = e.target.closest('button[data-tool]'); if (b) { ta.focus({ preventScroll: true }); TOOLS[+b.dataset.tool][4](); } });
function syncToolState() {
  const v = ta.value, p = ta.selectionStart; const ls = v.lastIndexOf('\n', p - 1) + 1; const m = v.slice(ls, ls + 8).match(/^(#{1,3})\s/);
  const h = $('hSel'); if (h && document.activeElement !== h) h.value = m ? String(m[1].length) : '0';
}

/* ───────────── completion popup ───────────── */
const P = { open: false, items: [], idx: 0, from: 0, kind: '' };
function closePop() { P.open = false; pop.classList.remove('show'); ta.removeAttribute('aria-activedescendant'); }
function fuzzy(list, q, key) {
  q = q.toLowerCase(); if (!q) return list.slice();
  const a = [], b = [];
  list.forEach(it => { const k = key(it).toLowerCase(); if (k.startsWith(q)) a.push(it); else if (k.includes(q)) b.push(it); });
  return a.concat(b);
}
const texKnown = new Map();
function isTexCommand(w) {
  if (!w || !window.katex) return false;
  if (!texKnown.has(w)) { let ok = false; try { katex.renderToString('\\' + w, { throwOnError: true }); ok = true; } catch (e) {} texKnown.set(w, ok); }
  return texKnown.get(w);
}
function inMathAt(pos) {
  const L = lineOf(pos); const line = ta.value.slice(posOfLine(L), pos);
  return !!mathAt(pos) || (line.replace(/\\\$/g, '').split('$').length - 1) % 2 === 1 || !!(R && R.num.maths.find(b => b.line <= L && L <= b.end)) || inDisplayText(L);
}
/** Inside a $$ … $$ block by the text alone (the last render may not know about a block just typed). */
function inDisplayText(L) {
  const a = state.lineStarts, v = ta.value; let open = false;
  for (let k = 0; k < L; k++) { const l = v.slice(a[k], (a[k + 1] || v.length + 1) - 1); if (/^\s*\$\$(\s*\{[^}]*\})?\s*$/.test(l)) open = !open; }
  return open;
}
function checkTrigger() {
  // Preferences can turn the suggestion lists off
  if (store.get('galley.pref.suggest') === '0') return closePop();
  const pos = ta.selectionStart; if (pos !== ta.selectionEnd) return closePop();
  const ls = posOfLine(lineOf(pos)); const line = ta.value.slice(ls, pos); let m;
  if ((m = line.match(/^\s*\/([\w -]{0,24})$/))) {
    const q = m[1];
    return openPop('slash', pos - q.length - 1, fuzzy(SNIPS, q, s => s.k + ' ' + s.tags).map(s => ({ label: s.k, hint: s.s ? s.s.split('\n')[0].replace(/‸/g, '') : 'choose a file', icon: s.icon, snip: s })));
  }
  const openCite = line.lastIndexOf('[@'); const citeM = openCite >= 0 && !line.slice(openCite).includes(']') ? line.slice(openCite).match(/@([\w:.-]*)$/) : null;
  if ((m = citeM) && R) {
    const keys = Object.keys(R.doc.bib);
    // the citation machine (js/x/cite.js) adds a last row that finds a new source and cites it here
    const add = window.GalleyApp.addSource ? [{ label: 'Add a source…', sub: 'Find it by DOI, ISBN, URL or title, or fill it in', hint: '', icon: '+', addSource: true }] : [];
    if (!keys.length) return openPop('bib', pos - m[1].length, add.length ? add : [{ label: 'Add a reference entry first', sub: 'Type /Reference entry on its own line, then cite it here.', hint: '', noop: true }]);
    return openPop('bib', pos - m[1].length, fuzzy(keys, m[1], k => k + ' ' + R.doc.bib[k].text).map(k => ({ label: k, hint: '', ins: k, sub: R.doc.bib[k].text.replace(/[*_]/g, '').slice(0, 70) })).concat(add));
  }
  if ((m = line.match(/(?:^|[\s(\[~])@([a-z]*:?[\w.-]*)$/)) && R) {
    const labs = Object.entries(R.num.labels);
    if (!labs.length) return openPop('ref', pos - m[1].length, [{ label: 'Nothing is labelled yet', sub: 'Add a label like {#sec:intro} after a heading, then refer to it here.', hint: '', noop: true }]);
    return openPop('ref', pos - m[1].length, fuzzy(labs, m[1], ([k, L]) => k + ' ' + (L.text || '')).map(([k, L]) => ({ label: k, hint: L.eq ? `(${L.num})` : `${L.kind} ${L.num}`, ins: k, sub: L.text ? plainTitle(L.text).slice(0, 60) : '' })));
  }
  if ((m = line.match(/\\([a-zA-Z]{1,24})$/))) {
    const q = m[1].toLowerCase(); const inMath = inMathAt(pos);
    // rows for the other mode rank lower; in math, text-only rows (\begin{itemize}) show only when their name starts with what was typed
    const score = c => {
      const k = c.k.toLowerCase(), other = !!c.t === !!inMath;
      if (other && inMath && !k.startsWith(q)) return 9;
      return (k.startsWith(q) ? 0 : k.includes(q) ? 4 : 9) + (other ? 2 : 0) + (k === q ? -1 : 0);
    };
    const list = CMDS.filter(c => score(c) < 9).sort((x, y) => score(x) - score(y) || x.k.length - y.k.length);
    return openPop('cmd', pos - q.length - 1, list.slice(0, 60).map(c => ({ label: '\\' + c.k, hint: c.t ? c.p : '', glyph: c.t ? '' : c.p, snip: { s: c.s } })));
  }
  closePop();
}
function openPop(kind, from, items) {
  if (!items.length) return closePop();
  Object.assign(P, { open: true, kind, from, items, idx: 0, nav: false });
  const head = kind === 'slash' ? 'Insert a block' : kind === 'ref' ? 'Refer to' : kind === 'bib' ? 'Cite' : 'Commands';
  pop.innerHTML = `<div class="hd2">${head}<span class="kh">↑↓ to choose, Enter to insert</span></div>` + items.map((it, k) => `<div class="it${k ? '' : ' on'}" role="option" id="po${k}" aria-selected="${!k}" data-k="${k}"><span class="gl">${it.glyph ? tex(it.glyph, false, null) : ''}</span><span class="lb">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span><span class="ht">${esc(it.hint || '')}</span></div>`).join('');
  pop.querySelectorAll('.gl').forEach((g, k) => { if (!items[k].glyph) g.textContent = items[k].icon || (kind === 'ref' ? '@' : kind === 'bib' ? '[1]' : ''); });
  ta.setAttribute('aria-activedescendant', 'po0'); pop.setAttribute('aria-label', head);
  pop.classList.add('show'); positionPop(caretXY(ta.selectionStart));
  slip.classList.remove('show');
}
function positionPop(c) {
  const w = Math.min(380, edw.clientWidth - 24);
  pop.style.left = Math.max(12, Math.min(c.x, edw.clientWidth - w - 12)) + 'px';
  const below = c.y + c.h + 6;
  pop.style.top = (below + pop.offsetHeight > edw.clientHeight - 10 ? Math.max(8, c.y - pop.offsetHeight - 6) : below) + 'px';
}
function movePop(d) {
  P.idx = (P.idx + d + P.items.length) % P.items.length;
  pop.querySelectorAll('.it').forEach((e, k) => { e.classList.toggle('on', k === P.idx); e.setAttribute('aria-selected', String(k === P.idx)); });
  ta.setAttribute('aria-activedescendant', 'po' + P.idx);
  pop.querySelector('.it.on')?.scrollIntoView({ block: 'nearest' });
}
function acceptPop(k = P.idx) {
  const it = P.items[k]; if (!it) return; let end = ta.selectionStart; closePop();
  // the rest of the key under the caret is replaced too, but not a full stop or colon after it ("[@kn|." keeps the ".")
  if (P.kind !== 'slash') end += (ta.value.slice(end).match(P.kind === 'cmd' ? /^[a-zA-Z]*/ : /^(?:[\w:.-]*\w)?/) || [''])[0].length;
  if (it.noop) return;
  if (it.addSource) { window.GalleyApp.addSource({ from: P.from, to: end, query: ta.value.slice(P.from, end) }); return; }
  if (it.snip && it.snip.s === null) { replaceRange(P.from, end, ''); $('imgIn').click(); return; }
  // the inserted text fires input, which would reopen the list on the finished word: close it again
  if (it.snip) { insertSnippet(P.from, end, it.snip.s); if (it.snip.s === '@') checkTrigger(); else { closePop(); updateSlip(); } return; }
  if (P.kind === 'bib') { const after = ta.value[end] === ']' ? '' : ']'; replaceRange(P.from, end, it.ins + after); closePop(); updateSlip(); return; }
  replaceRange(P.from, end, it.ins); closePop(); updateSlip();
}
pop.addEventListener('mousedown', e => { const it = e.target.closest('.it'); if (it) { e.preventDefault(); acceptPop(+it.dataset.k); } });

/* math under the caret */
function mathAt(pos) {
  const v = ta.value; const L = lineOf(pos); const ls = posOfLine(L); let le = v.indexOf('\n', pos); if (le < 0) le = v.length;
  const line = v.slice(ls, le), c = pos - ls;
  const re = /\$(?!\s)((?:[^$\\\n]|\\.)+?)(?<!\s)\$(?!\d)/g; let m;
  while ((m = re.exec(line))) { if (m[0].startsWith('$$')) continue; if (c > m.index && c < m.index + m[0].length) return { tex: m[1], display: false, at: ls + m.index }; }
  if (R) { const b = R.num.maths.find(b => b.line <= L && L <= b.end); if (b) return { tex: b.tex, display: true, at: posOfLine(b.end) }; }
  return null;
}
let slipOff = -1;
function updateSlip() {
  if (P.open || document.activeElement !== ta || ta.selectionStart !== ta.selectionEnd || slipOff === ta.selectionStart) { slip.classList.remove('show'); return; }
  slipOff = -1;
  const m = mathAt(ta.selectionStart);
  if (!m || !m.tex.trim()) { slip.classList.remove('show'); return; }
  const cx = R ? { macros: R.cx.macros, mkey: R.cx.mkey, issue: () => {} } : null;
  slip.innerHTML = tex(m.tex, m.display, cx);
  const c = caretXY(m.display ? m.at : ta.selectionStart); const c2 = caretXY(ta.selectionStart);
  slip.classList.add('show');
  const top = (m.display ? c.y : c2.y) + c2.h + 8;
  slip.style.top = (top + slip.offsetHeight > edw.clientHeight - 8 ? Math.max(6, c2.y - slip.offsetHeight - 8) : top) + 'px';
  slip.style.left = Math.max(16, Math.min(m.display ? 30 : c2.x - 24, edw.clientWidth - slip.offsetWidth - 16)) + 'px';
}

/* ───────────── input & keys ───────────── */
let composing = false;
ta.addEventListener('compositionstart', () => { composing = true; });
ta.addEventListener('compositionend', () => { composing = false; onInput(); });
let inputSeq = 0;
function onInput() {
  inputSeq++; dirty = true; computeLines(); paintHL(); rerenderSoon(); setSaveState('saving'); saveSoon();
  if (!composing) { checkTrigger(); updateSlip(); }
  if (findOpen()) countMatches();
  emit('input');
}
ta.addEventListener('input', onInput);
ta.addEventListener('scroll', () => { hl.scrollTop = ta.scrollTop; if (P.open) { const c = caretXY(ta.selectionStart); if (c.y < 0 || c.y > ta.clientHeight) closePop(); else positionPop(c); } if (slip.classList.contains('show')) updateSlip(); });
document.addEventListener('selectionchange', () => { if (document.activeElement === ta) { markActive(); updateSlip(); syncToolState(); } });
ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) { closePop(); slip.classList.remove('show'); } }, 150));

ta.addEventListener('keydown', e => {
  if (e.isComposing || composing || e.keyCode === 229) return;
  const mod = modKey(e); const k = e.key.toLowerCase();
  if (P.open) {
    if (e.key === 'ArrowDown') { e.preventDefault(); P.nav = true; return movePop(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); P.nav = true; return movePop(-1); }
    if (e.key === 'Tab') { e.preventDefault(); return acceptPop(); }
    if (e.key === 'Enter') {
      // a finished word followed by Enter means a new line, not "pick the suggestion"
      const typed = ta.value.slice(P.from, ta.selectionStart).replace(/^\\/, '');
      const it = P.items[P.idx]; const key = it && (it.ins || (it.label || '').replace(/^\\/, ''));
      // in math, a command KaTeX already knows (\sec, \coth…) is finished too, even when the list offers a longer one
      const known = P.kind === 'cmd' && !P.nav && key !== typed && isTexCommand(typed) && inMathAt(ta.selectionStart);
      if (it && it.noop) closePop(); // a hint row ("Nothing is labelled yet") never eats the new line
      else if (P.kind !== 'slash' && !P.nav && it && (key === typed || known)) {
        // a finished citation key: close the bracket too, then start the new line
        const p = ta.selectionStart, open = P.kind === 'bib' && !/^[^[\]\n]*\]/.test(ta.value.slice(p));
        closePop(); if (open) replaceRange(p, p, ']');
      }
      else { e.preventDefault(); return acceptPop(); }
    }
    if (e.key === 'Escape') { e.preventDefault(); return closePop(); }
  } else if (e.key === 'Escape' && slip.classList.contains('show')) { e.preventDefault(); slipOff = ta.selectionStart; slip.classList.remove('show'); return; }
  if (mod && !e.shiftKey && k === 'b') { e.preventDefault(); return wrapSel('**', '**', 'bold text'); }
  if (mod && !e.shiftKey && k === 'i') { e.preventDefault(); return wrapSel('*', '*', 'italic text'); }
  if (mod && !e.shiftKey && k === 'm') { e.preventDefault(); return wrapSel('$', '$', 'x'); }
  if (mod && !e.shiftKey && k === 'e') { e.preventDefault(); return wrapSel('`', '`', 'code'); }
  if (mod && e.shiftKey && (e.code === 'Digit8')) { e.preventDefault(); return toggleList('ul'); }
  if (mod && e.shiftKey && (e.code === 'Digit7')) { e.preventDefault(); return toggleList('ol'); }
  // (on Windows, AltGr is Ctrl+Alt: AltGr+0 types } on German keyboards and must stay a character)
  if (mod && e.altKey && /^Digit[0-3]$/.test(e.code) && !e.getModifierState?.('AltGraph') && (IS_MAC || /^\d$/.test(e.key))) { e.preventDefault(); return setHeading(+e.code.slice(5)); }
  if (mod && k === 's') { e.preventDefault(); return saveVersion(); }
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
  if (!mod && a !== b && ['*', '$', '`', '_', '=', '~'].includes(e.key) && !v.slice(a, b).includes('\n')) { e.preventDefault(); return wrapSel(e.key === '=' ? '==' : e.key === '~' ? '~~' : e.key, e.key === '=' ? '==' : e.key === '~' ? '~~' : e.key); }
  if (e.key === 'Tab' && !mod && !e.altKey) {
    // a selection that ends at the start of a line does not include that line
    const bb = b > a && v[b - 1] === '\n' ? b - 1 : b;
    const ls = v.lastIndexOf('\n', a - 1) + 1; const le0 = v.indexOf('\n', bb); const le = le0 < 0 ? v.length : le0;
    const block = v.slice(ls, le); const multi = block.includes('\n'); const isList = RX.list.test(block);
    // in a table row, Tab and Shift+Tab move between cells
    if (!multi && isTableRow(block)) { e.preventDefault(); return tableTab(ls, le, a, e.shiftKey ? -1 : 1); }
    if (!multi && !isList && !e.shiftKey && a === b) return; // let Tab move focus out of the editor when it would do nothing useful
    if (e.shiftKey) {
      const lines = block.split('\n'); let removedFirst = 0, removed = 0;
      const nb = lines.map((l, i) => { const n = (l.match(/^ {1,2}/) || [''])[0].length; if (i === 0) removedFirst = n; removed += n; return l.slice(n); }).join('\n');
      if (!removed) { if (multi || a !== b || isList) e.preventDefault(); return; } // nothing to outdent on a plain line: Shift+Tab moves focus back
      e.preventDefault();
      replaceRange(ls, le, nb); ta.setSelectionRange(Math.max(ls, a - removedFirst), Math.max(ls, b - removed)); return;
    }
    e.preventDefault();
    const nb = block.replace(/^/gm, '  '); const nLines = block.split('\n').length;
    replaceRange(ls, le, nb); ta.setSelectionRange(a === ls && a !== b ? ls : a + 2, b + 2 * nLines); return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !mod && a === b) {
    const ls = v.lastIndexOf('\n', a - 1) + 1; const line = v.slice(ls, a); let m;
    const lineEnd = v.indexOf('\n', a) < 0 ? v.length : v.indexOf('\n', a);
    const L = lineOf(a), within = kinds => !!(R && R.doc && (function f(bs) { return bs.some(x => kinds.includes(x.t) && x.line < L && L <= x.end || (x.blocks && f(x.blocks))); })(R.doc.blocks));
    const inCode = within(['code', 'math', 'plot']);
    // \begin{env} closes itself everywhere but in code (inside $$ … $$ too, for aligned, cases, matrices)
    if ((m = line.match(/\\begin\{([a-zA-Z]+\*?)\}(\[[^\]]*\]|\{[^}]*\})*\s*$/)) && a === lineEnd && !within(['code', 'plot'])) {
      const env = m[1]; const rest = v.slice(a); const opens = (rest.match(new RegExp('\\\\begin\\{' + env.replace('*', '\\*') + '\\}', 'g')) || []).length, closes = (rest.match(new RegExp('\\\\end\\{' + env.replace('*', '\\*') + '\\}', 'g')) || []).length;
      if (closes <= opens) { e.preventDefault(); const ind = line.match(/^\s*/)[0]; replaceRange(a, a, `\n${ind}  \n${ind}\\end{${env}}`); const p = a + ind.length + 3; ta.setSelectionRange(p, p); return; }
    }
    const prev = ls > 0 ? v.slice(v.lastIndexOf('\n', ls - 2) + 1, ls - 1) : '';
    if (!inCode && (m = line.match(/^(\s*)([-*+]|(\d+)([.)]))\s+(\[[ xX]\]\s+)?(.*)$/)) && (!m[3] || RX.list.test(prev) || +m[3] === 1)) {
      e.preventDefault();
      if (!m[6].trim() && a === lineEnd) { if (m[1].length >= 2) { replaceRange(ls, ls + 2, ''); ta.setSelectionRange(a - 2, a - 2); return; } replaceRange(ls, a, ''); return; }
      const mk = m[3] ? (+m[3] + 1) + m[4] : m[2];
      return replaceRange(a, a, '\n' + m[1] + mk + ' ' + (m[5] ? '[ ] ' : ''));
    }
    if (!inCode && (m = line.match(/^(\s*>\s?)(.*)$/))) { e.preventDefault(); if (!m[2].trim() && a === lineEnd) return replaceRange(ls, a, ''); return replaceRange(a, a, '\n' + m[1]); }
    if (!inCode && (m = line.match(/^(\s+)\S/)) && !/^\s*\|/.test(line)) { e.preventDefault(); return replaceRange(a, a, '\n' + m[1]); }
  }
});
const isTableRow = l => /^\s*\|/.test(l);
const isTableRule = l => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l);
/** Cells of the table row ls..le: [from, to] between pipes, with the content range [cs, ce]. */
function rowCells(ls, le) {
  const v = ta.value, ps = []; for (let i = ls; i < le; i++) if (v[i] === '|' && v[i - 1] !== '\\') ps.push(i);
  const cells = [];
  for (let k = 0; k < ps.length; k++) {
    const from = ps[k] + 1, to = k + 1 < ps.length ? ps[k + 1] : le;
    if (k + 1 === ps.length && !v.slice(from, to).trim()) break; // nothing after the closing pipe
    const t = v.slice(from, to); const cs = from + (t.length - t.trimStart().length), ce = to - (t.length - t.trimEnd().length);
    cells.push({ from, to, cs, ce });
  }
  return cells;
}
function selectCell(c) { if (c.cs < c.ce) ta.setSelectionRange(c.cs, c.ce); else { const p = Math.min(c.from + 1, c.to); ta.setSelectionRange(p, p); } revealPos(ta.selectionStart); }
function lineAround(pos) { const v = ta.value; const s = v.lastIndexOf('\n', pos - 1) + 1; let e = v.indexOf('\n', pos); if (e < 0) e = v.length; return [s, e]; }
/** Tab: next cell, then the next row (past the rule under the header), adding a row at the end. Shift+Tab: back. */
function tableTab(ls, le, a, dir) {
  const v = ta.value, cells = rowCells(ls, le);
  let i = -1; cells.forEach((c, k) => { if (c.from <= a) i = k; });
  const t = i + dir;
  if (t >= 0 && t < cells.length) return selectCell(cells[t]);
  // move to the next or previous row, skipping the |---| rule
  let [s, e] = [ls, le];
  for (;;) {
    if (dir > 0 ? e >= v.length : s === 0) break;
    [s, e] = dir > 0 ? lineAround(e + 1) : lineAround(s - 1);
    const l = v.slice(s, e);
    if (!isTableRow(l) && !isTableRule(l)) break;
    if (isTableRule(l)) continue;
    const cs = rowCells(s, e); if (cs.length) return selectCell(dir > 0 ? cs[0] : cs[cs.length - 1]);
  }
  if (dir < 0) return;
  const cols = Math.max(1, cells.length); replaceRange(le, le, '\n|' + '  |'.repeat(cols)); ta.setSelectionRange(le + 3, le + 3);
}

/* smart paste: rich text from Word, Google Docs or the web, and images */
ta.addEventListener('paste', e => {
  const cd = e.clipboardData; if (!cd) return;
  const f = [...(cd.files || [])].find(x => /^image\//.test(x.type)); if (f) { e.preventDefault(); addImage(f); return; }
  const html = cd.getData('text/html'); const plain = cd.getData('text/plain');
  if (html && Imp.richEnough(html) && !pasteRaw) {
    const md = Imp.fromHTML(html);
    if (md && md.trim()) { e.preventDefault(); const a = ta.selectionStart, b = ta.selectionEnd; const v = ta.value; const multi = /\n\s*\n/.test(md.trim()) || /^(#|[-*]\s|\d+\.\s|>|\||!\[)/m.test(md);
      const pre = multi && a > 0 && v.slice(Math.max(0, a - 2), a) !== '\n\n' ? (v[a - 1] === '\n' ? '\n' : '\n\n') : ''; const post = multi && b < v.length && v.slice(b, b + 2) !== '\n\n' ? (v[b] === '\n' ? '\n' : '\n\n') : '';
      replaceRange(a, b, pre + md.trim() + post); toast(`Converted the formatting. Press ${MOD}Z to undo, or paste with ${IS_MAC ? '⇧⌘V' : 'Ctrl+Shift+V'} for plain text.`, 4000); return; }
  }
  if (plain && /\\documentclass|\\begin\{document\}/.test(plain) && !ta.value.trim().replace(/^---[\s\S]*?---/, '').trim()) {
    e.preventDefault(); replaceRange(0, ta.value.length, Imp.fromTex(plain)); toast('Imported the LaTeX document.');
  }
});
let pasteRaw = false;
document.addEventListener('keydown', e => { if (modKey(e) && e.shiftKey && e.key.toLowerCase() === 'v') { pasteRaw = true; setTimeout(() => { pasteRaw = false; }, 400); } }, true);

/* title field */
function rawTitle() { const t = R && R.doc.meta.title; return typeof t === 'string' ? t.trim() : ''; }
function titleShown() { if (state.form) return Forms.entry(state.form)?.title || 'Untitled form'; return rawTitle() || plainTitle(R?.doc.meta.title) || Lib.entry(state.id)?.title || 'Untitled'; }
// Enter and Escape leave the field (in Pages view the text can't take focus, so just blur it)
const leaveTitle = () => { ta.focus({ preventScroll: true }); if (document.activeElement === $('titleIn')) $('titleIn').blur(); };
$('titleIn').addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); leaveTitle(); } if (e.key === 'Escape') { e.preventDefault(); $('titleIn').value = titleShown(); leaveTitle(); } });
$('titleIn').addEventListener('change', () => {
  if (state.form) {
    const t = $('titleIn').value.trim().replace(/\s+/g, ' ');
    if (!t) { $('titleIn').value = titleShown(); return; }
    if (t !== titleShown()) { Forms.rename(state.form, t); document.title = t + ' – Galley'; }
    return;
  }
  const t = $('titleIn').value.trim(); if (!state.id) return;
  if (!t) { $('titleIn').value = titleShown(); return; } // an empty title isn't saved; put the current one back
  if (t === rawTitle()) return;
  setMeta('title', t.replace(/\n/g, ' ')); clearTimeout(rTimer); rerender(); $('titleIn').blur();
});

/* ───────────── pages interactions ───────────── */
$('pages').addEventListener('click', e => {
  const to = e.target.closest('[data-to]');
  if (to) {
    e.preventDefault();
    const t = $('pages').querySelector(`[id="${CSS.escape(to.dataset.to)}"]`);
    if (t) { t.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }); t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); }
    return;
  }
  const a = e.target.closest('a[href]'); if (a) return;
  if (String(getSelection())) return;
  const el = e.target.closest('[data-line]');
  if (el) jumpToLine(+el.dataset.line, false);
});
$('rail').addEventListener('click', e => { const a = e.target.closest('[data-line]'); if (!a) return; jumpToLine(+a.dataset.line, false); if (innerWidth <= 900) setRail(false); });
let issueIdx = 0;
$('stIssues').addEventListener('click', () => {
  if (!R || !R.iss.length) return toast('No issues: every label, citation and formula resolves.');
  const x = R.iss[issueIdx++ % R.iss.length]; jumpToLine(x.line, true); toast(x.msg, 4000);
});

$('pages').addEventListener('galley:relayout', () => { clearTimeout(rTimer); rTimer = setTimeout(rerender, 60); });
/* zoom */
function fitZoom() { const S = R ? settings(R.doc.meta) : { paper: 'letter' }; return Math.max(0.3, Math.min(1.25, (proof.clientWidth - 48) / PAPER[S.paper].w)); }
function applyZoom() { $('pages').style.zoom = state.zoom ?? fitZoom(); $('zFit').textContent = state.zoom == null ? 'Fit' : Math.round(state.zoom * 100) + '%'; }
$('zFit').onclick = () => { state.zoom = state.zoom == null ? 1 : null; applyZoom(); };
$('zIn').onclick = () => { state.zoom = Math.min(2, (state.zoom ?? fitZoom()) * 1.15); applyZoom(); };
$('zOut').onclick = () => { state.zoom = Math.max(0.25, (state.zoom ?? fitZoom()) / 1.15); applyZoom(); };
proof.addEventListener('wheel', e => { if (!e.ctrlKey || !state.id) return; e.preventDefault(); const z0 = state.zoom ?? fitZoom(); state.zoom = Math.max(0.25, Math.min(2, z0 * Math.exp(-e.deltaY / 300))); applyZoom(); }, { passive: false });
let lastFit = 0;
const roProof = new ResizeObserver(() => { if (state.zoom == null && state.id) { const z = fitZoom(); if (Math.abs(z - lastFit) > 0.01) { lastFit = z; requestAnimationFrame(applyZoom); } } });
roProof.observe(proof);

/* views */
function setView(v) {
  work.dataset.view = v;
  [['vWrite', 'write'], ['vSplit', 'split'], ['vProof', 'proof']].forEach(([id, k]) => $(id).setAttribute('aria-pressed', String(k === v)));
  store.set('galley.view', v);
  requestAnimationFrame(applyZoom);
}
$('vWrite').onclick = () => setView('write'); $('vSplit').onclick = () => setView('split'); $('vProof').onclick = () => setView('proof');
function setRail(on) { work.classList.toggle('rail', on); $('railBtn').setAttribute('aria-pressed', String(on)); store.set('galley.rail', on ? '1' : '0'); requestAnimationFrame(applyZoom); }
$('railBtn').onclick = () => setRail(!work.classList.contains('rail'));

/* ───────────── find & replace ───────────── */
const F = { list: [], i: -1 };
const findOpen = () => !$('findBar').hidden;
function showFind(replace) {
  // the find bar sits above the source, which Pages view hides
  if (work.dataset.view === 'proof') setView(innerWidth < 600 ? 'write' : 'split');
  $('findBar').hidden = false;
  const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  if (sel && !sel.includes('\n')) $('fIn').value = sel;
  (replace ? $('rIn') : $('fIn')).focus(); $('fIn').select(); countMatches(true);
}
function hideFind() { $('findBar').hidden = true; clearFindMark(); }
/* The textarea doesn't draw its selection while focus is in the find field, so the current match is
   marked in the highlight layer underneath (its text is the source, character for character). */
function clearFindMark() { hl.querySelectorAll('mark.fm').forEach(m => m.replaceWith(...m.childNodes)); hl.normalize(); }
function markFind(a, b) {
  clearFindMark();
  const w = document.createTreeWalker(hl, NodeFilter.SHOW_TEXT); let pos = 0, n; const parts = [];
  while ((n = w.nextNode()) && pos < b) {
    const len = n.data.length, s0 = Math.max(a, pos) - pos, e0 = Math.min(b, pos + len) - pos;
    if (e0 > s0) parts.push([n, s0, e0]);
    pos += len;
  }
  parts.forEach(([t, s0, e0]) => {
    if (e0 < t.data.length) t.splitText(e0);
    const mid = s0 ? t.splitText(s0) : t, m = document.createElement('mark');
    m.className = 'fm'; mid.replaceWith(m); m.appendChild(mid);
  });
}
ta.addEventListener('focus', clearFindMark);
function findRe() {
  const q = $('fIn').value; if (!q) return null;
  // m: ^ and $ match at line starts and ends, as in other editors
  try { return new RegExp($('fRe').checked ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gm' + ($('fCase').checked ? '' : 'i')); }
  catch (e) { return 'bad'; }
}
function countMatches(jump) {
  const re = findRe(); F.list = []; F.i = -1;
  if (re === 'bad') { $('fCount').textContent = 'Check the pattern'; return; }
  if (!re) { $('fCount').textContent = ''; return; }
  let m; while ((m = re.exec(ta.value)) && F.list.length < 5000) { if (!m[0].length) { re.lastIndex++; continue; } F.list.push([m.index, m.index + m[0].length]); }
  const p = ta.selectionStart; F.i = F.list.findIndex(([a]) => a >= p); if (F.i < 0 && F.list.length) F.i = 0;
  $('fCount').textContent = F.list.length ? `${F.i + 1} of ${F.list.length}` : 'No matches';
  if (jump && F.list.length) selectMatch();
}
function selectMatch() { const [a, b] = F.list[F.i]; ta.setSelectionRange(a, b); revealPos(a); if (document.activeElement !== ta) markFind(a, b); $('fCount').textContent = `${F.i + 1} of ${F.list.length}`; markActive(); }
function step(d) { if (!F.list.length) countMatches(); if (!F.list.length) return; F.i = (F.i + d + F.list.length) % F.list.length; selectMatch(); }
$('fIn').addEventListener('input', () => countMatches(true));
$('fCase').onchange = $('fRe').onchange = () => countMatches(true);
$('fIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); } if (e.key === 'Escape') { hideFind(); ta.focus(); } });
$('rIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('rOne').click(); } if (e.key === 'Escape') { hideFind(); ta.focus(); } });
$('fNext').onclick = () => step(1); $('fPrev').onclick = () => step(-1);
$('fClose').onclick = () => { hideFind(); ta.focus(); };
/** The replacement for a regex match m, with $1, $<name>, $& and $$ filled in as String.replace would. */
function expandRepl(r, m) {
  return r.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/g, (all, t, name) => {
    if (t === '$') return '$'; if (t === '&') return m[0];
    if (t === '`') return m.input.slice(0, m.index); if (t === "'") return m.input.slice(m.index + m[0].length);
    if (name !== undefined) return m.groups ? (m.groups[name] ?? '') : all;
    let n = +t; if (t.length === 2 && n >= m.length) { n = +t[0]; if (n > 0 && n < m.length) return (m[n] ?? '') + t[1]; return all; }
    return n > 0 && n < m.length ? (m[n] ?? '') : all;
  });
}
/** What replaces the match at a, matched again in place so anchors and lookarounds still see their context. */
function replacement(a) {
  const r = $('rIn').value; if (!$('fRe').checked) return r;
  const re = findRe(); if (!re || re === 'bad') return r; re.lastIndex = a; const m = re.exec(ta.value);
  return m && m.index === a ? expandRepl(r, m) : r;
}
$('rOne').onclick = () => {
  if (!F.list.length) countMatches(); if (!F.list.length || F.i < 0) return;
  const [a, b] = F.list[F.i]; const rep = replacement(a);
  replaceRange(a, b, rep); ta.setSelectionRange(a + rep.length, a + rep.length); countMatches(); if (F.list.length) { F.i = Math.max(0, F.list.findIndex(([x]) => x >= a + rep.length)); selectMatch(); }
};
$('rAll').onclick = () => {
  const re = findRe(); if (!re || re === 'bad') return;
  // the same matches the counter shows (empty matches are skipped), replaced in one undoable step
  const v = ta.value, r = $('rIn').value, isRe = $('fRe').checked; let out = '', last = 0, n = 0, m;
  // where the caret goes: the same place in the new text (after the replacement, if it sat in a match)
  const c0 = ta.selectionStart; let c1 = null;
  re.lastIndex = 0;
  while ((m = re.exec(v))) {
    if (!m[0].length) { re.lastIndex++; continue; }
    out += v.slice(last, m.index); if (c1 == null && c0 < m.index) c1 = out.length - (m.index - c0);
    out += isRe ? expandRepl(r, m) : r; if (c1 == null && c0 < m.index + m[0].length) c1 = out.length;
    last = m.index + m[0].length; n++;
  }
  if (!n) { $('fCount').textContent = 'No matches'; return; }
  if (c1 == null) c1 = out.length + (c0 - last);
  // keep the scroll where it was, collapse the selection (so the next keystroke can't replace a span of new text),
  // and leave focus in the text so ⌘Z undoes it at once
  replaceAllText(out + v.slice(last), true); ta.setSelectionRange(c1, c1); ta.focus({ preventScroll: true }); countMatches(); toast(`Replaced ${n} ${n === 1 ? 'match' : 'matches'}. ${MOD}Z undoes it.`);
};

/* ───────────── help, setup ───────────── */
const KEYS = [['/', 'Insert a block (at the start of a line)'], ['\\', 'LaTeX commands and symbols'], ['@', 'Refer to a label'], ['[@', 'Cite a reference'], [`${MOD}K`, 'All commands'], [`${MOD}F`, 'Find and replace'], [`${MOD}B`, 'Bold'], [`${MOD}I`, 'Italic'], [`${MOD}M`, 'Inline math'], [`${MOD}E`, 'Inline code'], [`${MOD}⇧8 / ${MOD}⇧7`, 'Bulleted / numbered list'], [`${MOD}${IS_MAC ? '⌥' : 'Alt+'}1–3`, 'Section heading levels'], [`${MOD}S`, 'Save a version to History'], ['Tab', 'Indent a list, or next table cell'], [`${MOD}⇧V`, 'Paste without converting'], ['Click a page', 'Jump to its source']];
$('keyList').innerHTML = KEYS.map(([k, t]) => `<div><kbd>${esc(k)}</kbd>${esc(t)}</div>`).join('');
$('guideRows').innerHTML = GUIDE.map(([a, b, c]) => `<tr><td>${esc(a)}</td><td>${b ? `<code>${esc(b)}</code>` : '<span class="mutetext">Use the LaTeX form</span>'}</td><td>${c ? `<code>${esc(c)}</code>` : ''}</td></tr>`).join('');
const openGuide = () => openSheet('guideS', '[data-close]');
$('stHelp').onclick = openGuide;

/** Replace a range without moving the caret, the scroll position or the focus (used for settings). */
function editQuietly(a, b, text) {
  const s = ta.selectionStart, e = ta.selectionEnd, st = ta.scrollTop, act = document.activeElement;
  // an open sheet makes the editor inert, and an inert textarea can't take the edit as an undoable step
  // (the fallback would wipe the undo history), so lift that for the moment of the edit
  const inert = [...document.querySelectorAll('[inert]')].filter(x => x.contains(ta)); inert.forEach(x => { x.inert = false; });
  try { replaceRange(a, b, text); } finally { inert.forEach(x => { x.inert = true; }); }
  const d = text.length - (b - a); const fix = p => p >= b ? p + d : p > a ? a : p;
  ta.setSelectionRange(fix(s), fix(e)); ta.scrollTop = st; hl.scrollTop = st;
  if (act && act !== ta && document.contains(act)) { act.focus({ preventScroll: true }); closePop(); slip.classList.remove('show'); }
}
function setMeta(key, val) {
  const v = ta.value; const lines = v.split('\n');
  if (!/^---\s*$/.test(lines[0] || '')) { editQuietly(0, 0, `---\n${key}: ${val}\n---\n\n`); return; }
  let end = 1; while (end < lines.length && !/^(---|\.\.\.)\s*$/.test(lines[end])) end++;
  computeLines();
  for (let k = 1; k < end; k++) if (new RegExp('^' + key + ':', 'i').test(lines[k])) { const a = posOfLine(k); editQuietly(a, a + lines[k].length, `${key}: ${val}`); return; }
  const a = posOfLine(end); editQuietly(a, a, `${key}: ${val}\n`);
}
/* [label, front-matter key, options(S) [[value, label HTML]], current value from settings()]. A key the
   document leaves out shows its style's default (a résumé with no margins: line shows Tight). */
const SETUP = [
  ['Style', 'style', () => Object.entries(G.STYLES).map(([k, st]) => [k, esc(st.label)]), S => S.style],
  // a custom accent: #RRGGBB (settings() has checked it, so it is safe in the attribute) gets a pressed button of its own
  ['Accent', 'accent', S => Object.entries(G.ACCENTS).map(([k, c]) => [k, `<span class="sw" style="background:${c}"></span>${esc(k[0].toUpperCase() + k.slice(1))}`])
    .concat(S.accentName === 'custom' ? [[S.accent, `<span class="sw" style="background:${S.accent}"></span>Custom`]] : []), S => S.accentName === 'custom' ? S.accent : S.accentName],
  ['Typeface', 'font', () => Object.entries(FONTS).map(([k, f]) => [k, f.label]), S => S.font],
  ['Paper', 'paper', () => Object.entries(PAPER).map(([k, p]) => [k, p.label]), S => S.paper],
  ['Columns', 'columns', () => [[1, 'One'], [2, 'Two']], S => S.cols],
  ['Type size', 'fontsize', () => Object.keys(SIZES).map(k => [k, k]), S => S.size],
  ['Margins', 'margins', () => [['tight', 'Tight'], ['narrow', 'Narrow'], ['normal', 'Normal'], ['wide', 'Wide']], S => S.margins || 'normal'],
  ['Line spacing', 'spacing', () => [['single', 'Single'], ['1.5', '1.5'], ['double', 'Double']], S => S.spacing || 'single'],
  ['Page numbers', 'pagenumbers', () => [['bottom', 'Bottom'], ['none', 'None']], S => S.pagenumbers || 'bottom'],
  // lang: a few common languages, the document's own if it is another, and More… (js/x/lang.js opens a picker for it)
  ['Language', 'lang', S => {
    const L = G.LANGS || {}, nm = k => L[k] ? `<span lang="${k}">${esc(L[k].name)}</span>` : esc(k);
    const lg = S.lang && G.langOf ? G.langOf({ lang: S.lang }) : null, own = lg && lg.key && L[lg.key] ? lg.key : S.lang;
    const rows = ['en', 'fr', 'de', 'es'].map(k => [k, nm(k)]);
    if (S.lang && !['en', 'fr', 'de', 'es'].includes(S.lang)) rows.push([S.lang, own !== S.lang ? `${nm(own)} (${esc(S.lang)})` : nm(own)]);
    return rows.concat([['more', 'More…']]);
  }, S => S.lang || 'en'],
  // citestyle: how citations and the reference list are written (core's CITESTYLES); the label names the full style
  ['Citations', 'citestyle', () => Object.entries(G.CITESTYLES || {}).map(([k, c]) => [k, `<span title="${esc(c.label)}">${esc(c.short || c.label)}</span>`]), S => S.citestyle || 'numeric'],
];
function drawSetup() {
  const S = R ? settings(R.doc.meta) : settings({});
  // the accent colours headings and rules only in the modern styles: say so under it in an article
  const hinted = key => key === 'accent' && S.style === 'article';
  const hint = key => hinted(key) ? '<p class="sethint" id="setHint">The accent shows in the Report, Résumé and Letter styles.</p>' : '';
  $('setForm').innerHTML = SETUP.map(([label, key, opts, cur]) => `<label>${label}</label><div class="seg" role="group" aria-label="${label}"${hinted(key) ? ' aria-describedby="setHint"' : ''}>${opts(S).map(([v, t]) => `<button data-k="${key}" data-v="${v}" aria-pressed="${String(v) === String(cur(S))}">${t}</button>`).join('')}</div>${hint(key)}`).join('')
    + `<label>Appearance</label><div class="seg" role="group" aria-label="Appearance">${[['', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => `<button data-theme="${v}" aria-pressed="${(store.get('galley.theme') || '') === v}">${t}</button>`).join('')}</div>`;
}
$('setForm').addEventListener('click', e => {
  const th = e.target.closest('button[data-theme]'); if (th) { setTheme(th.dataset.theme); drawSetup(); $('setForm').querySelector(`[data-theme="${th.dataset.theme}"]`)?.focus(); return; }
  const b = e.target.closest('button[data-k]'); if (!b) return; setMeta(b.dataset.k, b.dataset.v); clearTimeout(rTimer); rerender(); drawSetup(); $('setForm').querySelector(`[data-k="${b.dataset.k}"][data-v="${b.dataset.v}"]`)?.focus();
});
const openSetup = () => { drawSetup(); openSheet('setupS', '[aria-pressed=true]'); };
$('stSetup').onclick = openSetup;
function setTheme(v) { if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; store.set('galley.theme', v); }

/* ───────────── export ───────────── */
const FORMATS = [
  ['pdf', 'PDF', '.pdf', 'The pages exactly as you see them, ready to print or send.'],
  ['docx', 'Word', '.docx', 'Editable in Word, Pages or Google Docs. Math becomes pictures.'],
  ['tex', 'LaTeX', '.zip', 'main.tex plus images, ready for Overleaf or pdflatex.'],
  ['md', 'Markdown', '.md', 'Portable text for GitHub, Obsidian or any notes app.'],
  ['html', 'Web page', '.html', 'A single file that opens in any browser and prints cleanly.'],
  ['txt', 'Plain text', '.txt', 'Just the words, with math written as TeX.'],
  ['src', 'Galley source', '.md', 'What you typed, to keep or open in Galley again.'],
];
const FLAT_LOCKED = 'This PDF’s security settings don’t allow flattening here. Download the filled PDF instead.';
const FORM_FORMATS = [
  ['filled', 'Filled PDF', '.pdf', 'Your answers in the form’s fields, which stay editable in any PDF app.'],
  ['flat', 'Flattened PDF', '.pdf', 'Your answers printed into the pages, so they can’t be changed. Best for sending.'],
  ['orig', 'Original PDF', '.pdf', 'The PDF as you added it, without your answers.'],
];
function drawExport() {
  const form = !!state.form;
  // a form locked with an owner password can't be flattened here (pdf.js writes it, encrypted as it was)
  const secured = form && !!Forms.entry(state.form)?.secured;
  $('fmtGrid').innerHTML = form
    ? FORM_FORMATS.map(([k, n, x, d]) => k === 'flat' && secured
      ? `<button class="fmt" data-fx="${k}" aria-disabled="true"><span class="fn">${n}<span class="fx">${x}</span></span><span class="fd">${esc(FLAT_LOCKED)}</span></button>`
      : `<button class="fmt" data-fx="${k}"><span class="fn">${n}<span class="fx">${x}</span></span><span class="fd">${d}</span></button>`).join('')
    // Galley source stays last, after the formats feature modules add
    : FORMATS.filter(f => f[0] !== 'src').concat(EXT.formats.map(f => [f.key, f.name, f.ext, f.desc]), FORMATS.filter(f => f[0] === 'src')).map(([k, n, x, d]) => `<button class="fmt" data-ex="${k}"><span class="fn">${n}<span class="fx">${x}</span></span><span class="fd">${d}</span></button>`).join('');
  $('eT').textContent = form ? 'Download this form' : 'Export';
  $('copyBox').hidden = form;
  // a flattened PDF can't be fixed later: say when required fields are still empty (downloads stay open)
  const warn = $('expWarn'); warn.textContent = ''; warn.hidden = true;
  const left = form && formCtl && !formCtl.error ? formCtl.stats.requiredEmpty : 0;
  if (left) {
    const p = document.createElement('p'); p.textContent = `${left === 1 ? '1 required field is' : `${left.toLocaleString()} required fields are`} still empty. You can download now, or go back and fill ${left === 1 ? 'it' : 'them'} in first.`;
    const go = document.createElement('button'); go.className = 'tb'; go.type = 'button'; go.textContent = 'Go to it';
    go.onclick = () => { closeSheets(false); setTimeout(() => formCtl && formCtl.focusFirstEmpty({ required: true }), 0); };
    warn.append(p, go); warn.hidden = false;
  }
  $('expState').textContent = ''; $('expState').classList.remove('bad');
  if (!form) drawCopy();
}
let copyFmt = 'tex';
function textFor(fmt) {
  if (fmt === 'tex') return toLatex(ta.value);
  if (fmt === 'md') return Exp ? Exp.toMarkdown(ta.value, R) : ta.value;
  if (fmt === 'txt') return Exp ? Exp.toText(R, $('pages')) : $('pages').innerText;
  return ta.value;
}
function drawCopy() {
  document.querySelectorAll('[data-cf]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.cf === copyFmt)));
  if (!$('copyBox').open) return;
  let out = ''; try { out = textFor(copyFmt); } catch (e) { out = 'Couldn’t make this format: ' + e.message; }
  $('expOut').textContent = out; $('expMsg').textContent = `${out.split('\n').length.toLocaleString()} lines`;
}
$('copyBox').addEventListener('toggle', drawCopy);
$('copyFmts').addEventListener('click', e => { const b = e.target.closest('[data-cf]'); if (b) { copyFmt = b.dataset.cf; drawCopy(); } });
$('expCopy').onclick = async () => {
  try { await navigator.clipboard.writeText($('expOut').textContent); $('expMsg').textContent = 'Copied.'; }
  catch (e) { const r = document.createRange(); r.selectNodeContents($('expOut')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); $('expMsg').textContent = `Copying was blocked here, so the text is selected: press ${MOD}C.`; }
};
$('fmtGrid').addEventListener('click', async e => {
  const fb = e.target.closest('[data-fx]');
  if (fb && state.form) {
    if (fb.getAttribute('aria-busy') === 'true') return;
    if (fb.getAttribute('aria-disabled') === 'true') { $('expState').textContent = FLAT_LOCKED; $('expState').classList.add('bad'); return; }
    const st = $('expState'); fb.setAttribute('aria-busy', 'true');
    try { await downloadForm(state.form, fb.dataset.fx, { say: (m, bad) => { st.textContent = m; st.classList.toggle('bad', !!bad); } }); }
    finally { fb.removeAttribute('aria-busy'); }
    return;
  }
  const b = e.target.closest('[data-ex]'); if (!b || !R || b.getAttribute('aria-busy') === 'true') return;   // one export of a format at a time
  const k = b.dataset.ex; const st = $('expState'); st.classList.remove('bad');
  const name = stem(); const S = settings(R.doc.meta);
  const imageBlob = n => Lib.imageBlob(state.id, n);
  b.setAttribute('aria-busy', 'true');
  try {
    if (!Exp && !['src', 'tex'].includes(k)) throw new Error('The export tools didn’t load. Reload Galley and try again.');
    let file, data;
    if (k === 'src') { file = name + '.md'; data = ta.value; }
    else if (k === 'md') { st.textContent = 'Preparing Markdown…'; const r = await Exp.toMarkdownBundle(ta.value, R, { imageBlob }); file = name + (r.name === 'zip' ? '-Markdown.zip' : '.md'); data = r.data; }
    else if (k === 'txt') { file = name + '.txt'; data = Exp.toText(R, $('pages')); }
    else if (k === 'html') { file = name + '.html'; data = Exp.toHTMLFile($('pages'), { title: Lib.entry(state.id)?.title || 'Document', paper: S.paper, lang: R.doc.meta.lang, dir: R.doc.meta.dir }); }
    else if (k === 'tex') { st.textContent = 'Packing main.tex and images…'; data = Exp ? await Exp.toTexBundle(ta.value, { imageBlob }) : toLatex(ta.value); file = name + (Exp ? '-LaTeX.zip' : '.txt'); }
    else if (k === 'pdf') { st.textContent = 'Drawing pages…'; data = await Exp.toPDF($('pages'), { paper: S.paper, title: Lib.entry(state.id)?.title, onProgress: (i, n) => { st.textContent = `Drawing page ${i} of ${n}…`; } }); file = name + '.pdf'; }
    else if (k === 'docx') { st.textContent = 'Building the Word document…'; data = await Exp.toDocx(ta.value, R, { imageBlob, onProgress: (i, n) => { st.textContent = `Setting formulas ${i} of ${n}…`; } }); file = name + '.docx'; }
    else { const f = EXT.formats.find(x => x.key === k); if (!f) throw new Error('That format isn’t available.'); ({ file, data } = await f.run({ name, S, R, src: ta.value, pages: $('pages'), imageBlob, say: m => { st.textContent = m; }, title: Lib.entry(state.id)?.title || 'Document' })); }
    st.textContent = `Saving ${file}…`;
    await saveFile(file, data);
    st.textContent = `Saved ${file}.`;
  } catch (err) {
    const textual = ['src', 'md', 'tex', 'txt'].includes(k);
    // text formats can still be copied from the box below when the file can't be saved
    const copyHint = textual && (err.code === 'unavailable' || err.code === 'failed' || (err.code && !['declined', 'rate_limited'].includes(err.code))) ? ' Or copy the text below.' : '';
    st.textContent = err.code === 'unavailable' && !textual ? `Downloads aren’t available in this view. To save the ${{ pdf: 'PDF', docx: 'Word', html: 'web page' }[k] || 'exported'} file, open Galley on claude.ai in a browser.` : (err.message || 'That export didn’t work.') + copyHint;
    st.classList.add('bad');
    if (err.code === 'unavailable' && ['src', 'md', 'tex', 'txt'].includes(k)) { copyFmt = k === 'src' ? 'src' : k; $('copyBox').open = true; drawCopy(); }
  } finally { b.removeAttribute('aria-busy'); }
});
const openExport = () => { drawExport(); openSheet('expS', '.fmt'); };
$('exportBtn').onclick = openExport;

/* ───────────── history ───────────── */
let histList = [], histSel = -1;
async function openHistory() {
  if (!state.id) return;
  openSheet('histS', '#snapBtn'); histSel = -1; $('hPrev').textContent = 'Choose a version to see it here.'; $('hRestore').disabled = true; $('hNote').textContent = '';
  const local = Lib.versions(state.id); drawHist(local);
  const remote = await Lib.remoteVersions(state.id);
  if (remote.length) { const seen = new Set(local.map(v => v.at)); drawHist(local.concat(remote.filter(v => !seen.has(v.at))).sort((a, b) => b.at - a.at)); }
  emit('history');
}
function drawHist(list) {
  histList = list;
  $('hList').innerHTML = list.length ? list.map((v, i) => `<button role="option" aria-selected="${i === histSel}" data-h="${i}">${esc(v.label || (v.auto ? 'Autosaved' : 'Version'))}<small>${new Date(v.at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}, ${Lib.words(v.src).toLocaleString()} words</small></button>`).join('')
    : '<div class="empty" style="padding:10px">No versions yet. Galley keeps one every ten minutes while you write, and when you press Save a version.</div>';
}
$('hList').addEventListener('click', e => {
  const b = e.target.closest('[data-h]'); if (!b) return; histSel = +b.dataset.h; const v = histList[histSel];
  $('hList').querySelectorAll('[data-h]').forEach(x => x.setAttribute('aria-selected', String(+x.dataset.h === histSel)));
  $('hPrev').textContent = v.src; $('hRestore').disabled = v.src === ta.value;
  $('hNote').textContent = v.src === ta.value ? 'This is the same as what you have now.' : '';
  emit('histselect', v);
});
$('hRestore').onclick = () => {
  const v = histList[histSel]; if (!v) return;
  save(); Lib.snapshot(state.id, 'Before restoring'); // save first, so the snapshot has the last few keystrokes too
  closeSheets(); const ch = replaceAllText(v.src); const p = ch ? ch[0] : 0; ta.setSelectionRange(p, p); revealPos(p);
  toast(`Restored. The text you had is saved in History, and ${MOD}Z undoes this.`, 4000);
};
$('snapBtn').onclick = () => { save(); Lib.snapshot(state.id, 'Saved version'); openHistory(); toast('Version saved.'); };
$('stHist').onclick = openHistory;

/* ───────────── command palette ───────────── */
let palItems = [], palIdx = 0;
function actions() {
  const inDoc = document.body.dataset.mode === 'ed', inForm = document.body.dataset.mode === 'form' && !!state.form;
  const A = [
    ['New document', 'File', () => newFromTemplate(Math.max(0, TEMPLATES.findIndex(x => x.id === 'blank')))],
    ...TEMPLATES.map((t, k) => [`New from template: ${t.name}`, 'File', () => newFromTemplate(k)]),
    ...(Forms ? [['Fill a PDF form', 'File', () => $('pdfIn').click()]] : []),
    // [label, group, run, shortcut, more words to find it by]
    [inForm ? 'Back to your documents' : 'Open another document', 'File', showLibrary, undefined, 'library home close'],
    ['Import a file', 'File', () => { showLibrary(); $('fileIn').click(); }],
    ['Back up everything', 'File', () => $('backupBtn').click()],
  ];
  const D = [];
  if (inForm) {
    const id = state.form; const dl = k => downloadForm(id, k, { say: (m, bad) => toast(m, bad ? 6000 : 3000) });
    D.push(
      ['Next empty field', 'Form', () => formCtl && formCtl.focusFirstEmpty(), IS_MAC ? '⌥N' : 'Alt N'],
      ['Clear all fields', 'Form', async () => {
        if (!formCtl || !formCtl.stats.filled) return toast('Every field is already empty.');
        const k = formCtl.stats.filled;
        if (await ask({ title: k === 1 ? 'Clear your 1 answer?' : `Clear all ${plural(k, 'answer', 'answers')}?`, body: k === 1 ? 'The answer in this form will be removed.' : `The ${plural(k, 'answer', 'answers')} in this form will be removed.`, yes: k === 1 ? 'Clear it' : 'Clear all', danger: true })) { formCtl.clearAll(); toast(k === 1 ? 'The answer is cleared.' : 'Every answer is cleared.'); }
      }],
      ['Download filled PDF', 'Export', () => dl('filled')],
      ['Download flattened PDF', 'Export', () => dl('flat')],
      ['Download original PDF', 'Export', () => dl('orig')],
      ['Download…', 'Export', openExport],
      ['Rename this form', 'File', () => { $('titleIn').focus(); $('titleIn').select(); }],
      ['Duplicate this form', 'File', () => { formCtl && formCtl.save(); const nid = Forms.duplicate(id); if (nid) { openForm(nid); toast('Duplicated. This is the copy.'); } }],
      ['Move this form to the trash', 'File', () => { showLibrary(); Forms.trash(id); toast('Moved to the trash. You can restore it from there.', 3500); }],
      ['Zoom to fit', 'View', () => formCtl && formCtl.zoom('fit')],
    );
  }
  if (inDoc) D.push(
    ['Duplicate this document', 'File', () => { flushSave(); const id = Lib.duplicate(state.id); if (id) openDoc(id); }],
    ['Move this document to the trash', 'File', () => { const id = state.id; showLibrary(); Lib.trash(id); toast('Moved to the trash.'); }],
    ['Export…', 'Export', openExport],
    ['Version history', 'File', openHistory],
    ['Save a version now', 'File', saveVersion, `${MOD}S`],
    ['Find and replace', 'Edit', () => showFind(true), `${MOD}F`],
    ['Page setup', 'Layout', openSetup],
    ['Syntax help', 'Help', openGuide],
    ['Show or hide the outline', 'View', () => setRail(!work.classList.contains('rail'))],
    ['Write only', 'View', () => setView('write')], ['Side by side', 'View', () => setView('split')], ['Pages only', 'View', () => setView('proof')],
    ['Zoom to fit', 'View', () => { state.zoom = null; applyZoom(); }],
    ['Two columns', 'Layout', () => { setMeta('columns', 2); rerender(); }], ['One column', 'Layout', () => { setMeta('columns', 1); rerender(); }],
    ...Object.entries(FONTS).map(([k, f]) => [`Typeface: ${f.label}`, 'Layout', () => { setMeta('font', k); rerender(); }]),
    ['Insert an image', 'Insert', () => $('imgIn').click()],
    // a feature module can list snippets it offers its own palette row for (GalleyApp.ownSnips: js/x/insert.js has Table and Matrix)
    ...SNIPS.filter(s => s.s && !(window.GalleyApp.ownSnips || []).includes(s.k)).map(s => [`Insert ${s.k.toLowerCase()}`, 'Insert', () => insertBlock(s.s)]),
    ...(R ? R.num.heads.map(h => [`Go to ${h.num ? h.num + ' ' : ''}${plainTitle(h.text)}`, 'Heading', () => jumpToLine(h.line, false)]) : []),
  );
  A.unshift(...D);
  A.push(['Appearance: match the system', 'View', () => setTheme('')], ['Appearance: light', 'View', () => setTheme('light')], ['Appearance: dark', 'View', () => setTheme('dark')]);
  for (const f of EXT.commands) { try { A.push(...(f({ inDoc, inForm, inLib: document.body.dataset.mode === 'lib' }) || [])); } catch (e) { console.error(e); } }
  return A;
}
function tokenMatch(list, q, key) {
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean); if (!toks.length) return list.slice();
  return list.map(it => { const words = key(it).toLowerCase().split(/[^\p{L}\p{N}.]+/u); let sc = 0; for (const t of toks) { const i = words.findIndex(w => w.startsWith(t)); if (i < 0) { if (!key(it).toLowerCase().includes(t)) return null; sc += 3; } else sc += i; } return [sc, it]; }).filter(Boolean).sort((x, y) => x[0] - y[0]).map(x => x[1]);
}
function drawPal() {
  const q = $('palIn').value; palItems = tokenMatch(actions(), q, a => a[0] + ' ' + a[1] + (a[4] ? ' ' + a[4] : '')); palIdx = 0;
  $('palList').innerHTML = palItems.slice(0, 80).map((a, k) => `<div class="it${k ? '' : ' on'}" role="option" id="pa${k}" aria-selected="${!k}" data-k="${k}"><span>${esc(a[0])}</span><span>${a[3] ? `<span class="sc">${esc(a[3])}</span> ` : ''}${esc(a[1])}</span></div>`).join('') || `<div class="empty" style="padding:12px">Nothing matches. ${document.body.dataset.mode === 'ed' ? 'Try “equation”, “export” or a heading.' : document.body.dataset.mode === 'form' ? 'Try “download”, “clear” or “next”.' : 'Try “new”, “import” or a template name.'}</div>`;
  $('palIn').setAttribute('aria-activedescendant', palItems.length ? 'pa0' : '');
}
function runPal(k) { const a = palItems[k]; closeSheets(!a || document.body.dataset.mode === 'form'); if (a) { if (document.body.dataset.mode === 'ed') ta.focus({ preventScroll: true }); a[2](); } }
function openPal() { $('palIn').placeholder = document.body.dataset.mode === 'ed' ? 'Find a command, block or heading' : 'Find a command'; openSheet('palS', '#palIn'); $('palIn').value = ''; drawPal(); }
$('palBtn').onclick = openPal;
$('palIn').addEventListener('input', drawPal);
$('palIn').addEventListener('keydown', e => {
  const its = $('palList').querySelectorAll('.it');
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && its.length) { e.preventDefault(); palIdx = (palIdx + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % its.length; its.forEach((x, k) => { x.classList.toggle('on', k === palIdx); x.setAttribute('aria-selected', String(k === palIdx)); }); its[palIdx]?.scrollIntoView({ block: 'nearest' }); $('palIn').setAttribute('aria-activedescendant', 'pa' + palIdx); }
  if (e.key === 'Enter') { e.preventDefault(); runPal(palIdx); }
});
$('palList').addEventListener('mousemove', e => { const it = e.target.closest('.it'); if (!it || +it.dataset.k === palIdx) return; palIdx = +it.dataset.k; $('palList').querySelectorAll('.it').forEach((x, k) => { x.classList.toggle('on', k === palIdx); x.setAttribute('aria-selected', String(k === palIdx)); }); });
$('palList').addEventListener('mousedown', e => { const it = e.target.closest('.it'); if (it) { e.preventDefault(); runPal(+it.dataset.k); } });

document.addEventListener('keydown', e => {
  const mod = modKey(e); const k = e.key.toLowerCase();
  if (mod && k === 'k' && !e.shiftKey) { e.preventDefault(); if ($('palS').classList.contains('show')) closeSheets(); else { closeSheets(false); openPal(); } return; }
  // Escape the editor already used (closing a suggestion list or a preview), or one that ends an IME composition, does nothing more
  if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
    if (!menu.hidden) return; if (document.body.dataset.mode === 'ed' && innerWidth <= 900 && work.classList.contains('rail')) { setRail(false); return; }
    if (document.querySelector('.scrim.show')) { e.preventDefault(); closeSheets(); return; }
    if (findOpen() && document.body.dataset.mode === 'ed') { hideFind(); ta.focus(); }
    // in a form: Escape in a field moves focus to the pages (so a screen reader keeps its place). Like the
    // document editor, Escape never leaves: the back button and the command palette do.
    if (document.body.dataset.mode === 'form' && e.target !== $('titleIn') && !$('formw').querySelector('.gf-confirm:not([hidden])')) {
      const f = document.activeElement;
      if (f && f.closest && f.closest('#formw .gf-layer')) { e.preventDefault(); const d = $('formw').querySelector('.gf-desk'); (d || f).focus({ preventScroll: true }); if (!d) f.blur(); }
      return;
    }
  }
  // Save a version from anywhere in the editor (the title, find bar or pages), and never open the browser's own Save dialog
  if (mod && k === 's' && !e.shiftKey && !e.altKey && !e.defaultPrevented) {
    e.preventDefault();
    if (document.body.dataset.mode === 'ed') saveVersion();
    else if (document.body.dataset.mode === 'form' && formCtl) formCtl.save().then(() => toast('Saved. Your answers are kept as you type.'));
    return;
  }
  if (document.body.dataset.mode === 'ed' && mod && k === 'f' && !document.querySelector('.scrim.show')) { e.preventDefault(); showFind(e.altKey); }
  if (document.body.dataset.mode === 'lib' && e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.querySelector('.scrim.show')) { e.preventDefault(); $('libQ').focus(); }
});

/* ───────────── images ───────────── */
function addImage(file) {
  if (!file || !/^image\//.test(file.type)) return toast('Only image files can go into a figure.');
  if (!state.id) return;
  const name = (file.name && file.name !== 'image.png' ? file.name : `image-${Date.now().toString(36)}.png`).replace(/[^\w.-]+/g, '-').toLowerCase();
  const id = state.id;
  const done = async (blob, url) => {
    try {
      toast('Adding the image…');
      const n = await Lib.putImage(id, name, blob, url);
      if (state.id !== id) return;
      insertBlock(`![‸Caption‸](img:${n}){#fig:${n.replace(/\.\w+$/, '').replace(/[^\w-]/g, '-')} width=70%}`);
      rerender(); toast('Image added. Write its caption where the text is selected.', 3000);
    } catch (err) { toast(err.message, 5000); }
  };
  const rd = new FileReader();
  rd.onload = () => {
    if (file.type === 'image/svg+xml' || file.size < 350000) return done(file, rd.result);
    const im = new Image();
    im.onload = () => { const s = Math.min(1, 1600 / Math.max(im.width, im.height)); const c = document.createElement('canvas'); c.width = Math.round(im.width * s); c.height = Math.round(im.height * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'; const url = c.toDataURL(type, 0.88); c.toBlob(b => done(b || file, url), type, 0.88); };
    im.onerror = () => toast('That image couldn’t be read.'); im.src = rd.result;
  };
  rd.readAsDataURL(file);
}
$('imgIn').addEventListener('change', e => { addImage(e.target.files[0]); e.target.value = ''; });
const ep = $('editp');
ep.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); ep.classList.add('drop'); } });
ep.addEventListener('dragleave', e => { if (!ep.contains(e.relatedTarget)) ep.classList.remove('drop'); });
ep.addEventListener('drop', e => {
  ep.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (!f) return; e.preventDefault();
  if (isPdfFile(f)) return importFiles([f]);   // a PDF becomes a form in the library, and opens
  if (/^image\//.test(f.type)) return addImage(f);
  if (/\.zip$/i.test(f.name || '')) return toast('To import a zip of documents, drop it on your documents screen.', 5000);
  if (/\.(docx|odt|rtf|ipynb)$/i.test(f.name || '')) toast(`Reading ${f.name}…`, 8000);
  const id = state.id;
  Imp.importFile(f).then(async r => {
    if (state.id !== id) return;
    if (r.kind === 'backup') { toast('Restore backups from your documents screen.', 4000); return; }
    // BibTeX joins the document's references, skipping keys it already has
    if (r.kind === 'bib' && Imp.mergeBib) {
      const m = Imp.mergeBib(ta.value, r.bib);
      if (!m.added) { toast(`Every reference in ${f.name} is already in this document.`, 4000); return; }
      replaceRange(m.at, m.at, m.text);
      toast(`Added ${plural(m.added, 'reference', 'references')}${m.skipped ? ` (${m.skipped.toLocaleString()} already here)` : ''}. Cite ${m.added === 1 ? 'it' : 'them'} with [@key].${r.note ? ' ' + r.note : ''}`, r.note ? 8000 : 5000); return;
    }
    if (r.kind !== 'doc' && r.kind !== 'bib') return;
    let src = r.src.replace(/^---[\s\S]*?\n---\s*\n/, '').replace(/‸/g, '');
    // a label this document already has (the same CSV dropped twice) gets a number, so both can be referred to
    const hasLabel = (k, l) => new RegExp(`#${k}:${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w:.-])`).test(ta.value);
    src = src.replace(/\{#(tbl|fig|eq|sec|lst):([\w:.-]+)/g, (m, k, l) => { let n = l, i = 2; while (hasLabel(k, n)) n = `${l}-${i++}`; return `{#${k}:${n}`; });
    for (const im of r.images || []) {   // its images join this document's, renamed if a name is taken
      const n = await Lib.putImage(id, im.name, im.blob, im.data);
      if (n !== im.name) src = src.split(`img:${im.name})`).join(`img:${n})`);
    }
    if (state.id !== id) return;
    insertBlock(src.trim());
    toast(`Inserted ${f.name}.${r.note ? ' ' + r.note : ''}`, r.note ? 8000 : 2600);
  }).catch(err => toast(err.message, 5000));
});

// a PDF dropped on an open form is added to the library and opened too
const fw = $('formw');
fw.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); fw.classList.add('drop'); } });
fw.addEventListener('dragleave', e => { if (!fw.contains(e.relatedTarget)) fw.classList.remove('drop'); });
fw.addEventListener('drop', e => {
  fw.classList.remove('drop'); const fs = [...e.dataTransfer.files]; if (!fs.length) return; e.preventDefault();
  const pdfs = fs.filter(isPdfFile); if (!pdfs.length) return toast('Only PDF forms can be dropped here. To bring in a document, drop it on your documents screen.', 5000);
  importFiles(pdfs);
});

/* ───────────── PDF form events ───────────── */
if (Forms) Forms.onChange(what => {
  if (what === 'list') {
    if (document.body.dataset.mode === 'lib') drawLibrary();
    if (state.form && !Forms.entry(state.form)) { toast('This form was deleted in another tab or on another device.', 5000); showLibrary(); return; }
    if (state.form) drawFormStat();
  }
  if (what === 'status' && state.form && $('saveState').textContent !== 'Saving…') setFormSave('saved');
  if (what && what.warn) toast(what.warn, 6000);
  if (what && what.remoteForm && document.body.dataset.mode === 'lib') drawLibrary();
});


/* ───────────── feature module API ───────────── */
window.GalleyApp = {
  G, Lib, Imp, Exp, Forms, TEMPLATES, FORMATS, MOD, IS_MAC, ON_CLAUDE, modKey, reduced,
  ta, hl, proof, work, state, get R() { return R; }, get formCtl() { return formCtl; },
  get mode() { return document.body.dataset.mode; },
  /** on('render'|'input'|'open'|'library'|'librarydrawn'|'templates'|'chrome'|'history'|'histselect'|'start', fn) */
  on(ev, fn) { (EXT.on[ev] = EXT.on[ev] || []).push(fn); if (ev === 'start' && EXT.started) setTimeout(() => { try { fn(); } catch (e) { console.error(e); } }, 0); },
  /** fn({inDoc, inForm, inLib}) returns palette rows: [label, group, run, shortcut?, keywords?] */
  commands(fn) { EXT.commands.push(fn); },
  /** {key, name, ext, desc, run({name, S, R, src, pages, imageBlob, say, title}) -> {file, data}} */
  addFormat(f) { EXT.formats.push(f); },
  /** rows [[keys, what it does]] added to the keyboard shortcuts list in Syntax help */
  addKeys(rows) { KEYS.push(...rows); $('keyList').innerHTML = KEYS.map(([k, t]) => `<div><kbd>${esc(k)}</kbd>${esc(t)}</div>`).join(''); },
  toast, ask, askText, openSheet, closeSheets, saveFile, browserSave,
  replaceRange, replaceAllText, insertSnippet, insertBlock, wrapSel, mapLines, setMeta, editQuietly,
  rerender, rerenderSoon, onInput, computeLines, paintHL, lineOf, posOfLine, jumpToLine, revealPos, caretXY, markActive, lineAround,
  openDoc, showLibrary, drawLibrary, drawTemplates, newFromTemplate, saveAsTemplate, importFiles, openExport, openHistory, openSetup, openPal,
  save, flushSave, saveVersion, setView, setRail, applyZoom, setTheme, plainTitle, titleShown, closePop,
  get histList() { return histList; }, get histSel() { return histSel; },
  /** forget the cached caret position (call after the editor's font, size, spacing or padding change) */ resetCaret() { cxyKey = ''; cxyVal = null; },
  inMathAt, mathAt, checkTrigger, TOOLS, drawTools, toggleList, setHeading, showFind, hideFind, updateChrome,
};

/* ───────────── boot ───────────── */
function start(data) {
  setTheme(store.get('galley.theme') || '');
  drawTools(); drawTemplates();
  const w = innerWidth;
  let v0 = store.get('galley.view') || (w < 760 ? 'write' : 'split'); if (w < 600 && v0 === 'split') v0 = 'write';
  setView(v0);
  setRail(w > 900 && (store.get('galley.rail') ? store.get('galley.rail') === '1' : w >= 1360));
  matchMedia('(max-width:600px)').addEventListener?.('change', m => { if (m.matches && work.dataset.view === 'split') setView('write'); });
  $('palBtn').querySelector('kbd').textContent = MOD + 'K';
  Lib.migrateV1();
  // claude.ai-only parts (sharing) have nothing to do anywhere else
  if (!ON_CLAUDE) document.querySelectorAll('claude-share').forEach(x => { x.hidden = true; });
  Lib.init(); Forms?.init(); syncNote(); drawFolder(); Folder?.init();
  const liveForm = f => !!(f && Forms && Forms.entry(f) && !Forms.entry(f).trashed);
  const id = (data && data.mode === 'ed' && data.id && Lib.entry(data.id)) ? data.id : data && data.mode === 'form' ? null : Lib.lastOpened;
  const form = data && data.mode === 'form' && liveForm(data.form) ? data.form : !id && liveForm(Lib.lastForm) ? Lib.lastForm : null;
  if (id) {
    openDoc(id);
    if (data && data.id === id && typeof data.src === 'string' && data.src !== ta.value) { ta.value = data.src; onInput(); }
  } else if (form) openForm(form);
  else showLibrary();
  if (!window.katex) $('pages').innerHTML = '<div class="loading">The math typesetter didn’t load. Check the connection and reload.</div>';
  if (document.fonts) { document.fonts.ready.then(() => state.id && rerender()); let ft; document.fonts.addEventListener?.('loadingdone', () => { clearTimeout(ft); ft = setTimeout(() => state.id && rerender(), 250); }); }
  hot();
  // feature modules load after this file: tell them the app has started once every script has run
  const go = () => { if (EXT.started) return; EXT.started = true; emit('start'); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true }); else setTimeout(go, 0);
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
