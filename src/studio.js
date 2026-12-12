/*
 * Mockup Studio, the part you see: a dock with tools and one panel. Runs only on sites switched on in the popup.
 *
 * Nothing is ever written to the site. Changes are a list of "mods" kept in this browser, per site, and put back after
 * every reload and whenever the site redraws itself.
 *
 *   click tools   text, image, style, blur, hide, copy, insert
 *   panels        data (what the site's API returns), look (colours, font, zoom), save (versions, file, start over)
 *
 * To add a click tool: add a line to TOOLS, a case in act(), and optionally a panel in PANELS_UI.
 * To add a component: add its text to config.js, its shape to buildBlock() and its place to WHERE.
 * No innerHTML and no inline style attributes are used, so it also works on sites with a strict security policy.
 */
(function () {
  'use strict';
  if (globalThis.__mockupStarted || !globalThis.chrome || !chrome.storage) return;
  globalThis.__mockupStarted = true;
  chrome.storage.local.get('ms:sites', (r) => { if ((r['ms:sites'] || []).indexOf(location.host) > -1) start(); });

  function start() {
    const CFG = globalThis.MOCKUP_CONFIG;
    const HOST_ID = 'mockup-studio', FX_ID = 'mockup-studio-look';
    const K_STATE = 'ms:state:' + location.host, K_SAVED = 'ms:saved:' + location.host, K_GUARD = 'ms:guard:' + location.host, K_OPEN = 'ms:open';
    const store = (o) => { try { chrome.storage.local.set(o, () => { if (chrome.runtime.lastError) notify('This browser’s storage is full. Remove an image or a saved version.'); }); } catch (e) { notify('The extension was updated. Reload this page.'); } };

    // ================= helpers =================
    function h(tag, a, kids) {
      const e = document.createElement(tag);
      for (const k in a || {}) {
        const v = a[k];
        if (v == null || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
        else if (k === 'value' || k === 'checked' || k === 'selected') e[k] = v;
        else e.setAttribute(k, v === true ? '' : v);
      }
      (kids || []).forEach((c) => { if (c) e.append(c); });
      return e;
    }
    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const here = () => location.pathname;
    const onPage = (p) => p === '*' || p === here();
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const short = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    const ICONS = {
      text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
      image: 'M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15 9h.01',
      style: 'M12 3c3 4 6 7 6 10a6 6 0 0 1-12 0c0-3 3-6 6-10z',
      blur: 'M4 4h5v5H4z M15 4h5v5h-5z M9.5 9.5h5v5h-5z M4 15h5v5H4z M15 15h5v5h-5z',
      hide: 'M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6z M4 4l16 16',
      copy: 'M8 8h11v11H8z M5 16V5h11',
      insert: 'M12 5v14 M5 12h14',
      data: 'M5 6c0-1.5 3-3 7-3s7 1.5 7 3-3 3-7 3-7-1.5-7-3z M5 6v12c0 1.5 3 3 7 3s7-1.5 7-3V6 M5 12c0 1.5 3 3 7 3s7-1.5 7-3',
      look: 'M12 3a9 9 0 1 0 0 18z M12 3a9 9 0 0 1 0 18',
      save: 'M5 4h11l3 3v13H5z M8 4v5h7V4 M8 20v-6h8v6',
      undo: 'M9 8h6a5 5 0 0 1 0 10H8 M9 4L5 8l4 4',
      redo: 'M15 8H9a5 5 0 0 0 0 10h7 M15 4l4 4-4 4',
      swap: 'M4 8h14 M14 4l4 4-4 4 M20 16H6 M10 12l-4 4 4 4',
      close: 'M6 6l12 12 M18 6L6 18'
    };
    function icon(name) {
      const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
      const a = { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
      for (const k in a) s.setAttribute(k, a[k]);
      p.setAttribute('d', ICONS[name]); s.append(p);
      return s;
    }

    // ================= state and undo =================
    // els: [{p: path, page, d: {css}, hide, img: data URL, lbl}]     text: [{from, to, mode: one|same|contains, p, i, page}]
    // blocks: [{id, type, f: fields, p: path, where, page}]          copies: [{id, p, page, lbl}]
    // net: data rules, see net.js                                    look: see config.js      mask: hide emails and phones
    const blank = () => ({ els: [], text: [], blocks: [], copies: [], net: [], look: {}, mask: false });
    let S = blank(), hist = [], at = 0, versions = {}, guard = 'safe', textVer = 0, needReload = false;

    const persist = () => store({ [K_STATE]: S });
    function commit() {
      hist = hist.slice(0, at + 1); hist.push(JSON.stringify(S)); if (hist.length > 60) hist.shift(); at = hist.length - 1;
      refresh();
    }
    function refresh() { textVer++; persist(); applyAll(); renderPanel(); renderDock(); }
    function step(n) {
      if (!hist[at + n]) return;
      at += n;
      const net = JSON.stringify(S.net);
      S = JSON.parse(hist[at]);
      if (JSON.stringify(S.net) !== net) needReload = true;
      refresh();
    }
    function reloadPage() { persist(); store({ [K_OPEN]: view }); setTimeout(() => location.reload(), 150); }
    function load(state) { S = Object.assign(blank(), state); commit(); reloadPage(); }

    // ================= finding elements again =================
    // A path survives reloads and skips what we added ourselves: [anchor or null, [tag, index among same-tag siblings], …]
    const isOurs = (n) => n.hasAttribute('data-mockup-add') || n.id === HOST_ID || n.id === FX_ID;
    function anchorOf(el) {
      const one = (sel) => (document.querySelectorAll(sel).length === 1 ? sel : null);
      const add = el.getAttribute('data-mockup-add'), test = el.getAttribute('data-testid');
      if (add) return '[data-mockup-add="' + add + '"]';
      if (el.id && /^[A-Za-z][\w-]{2,}$/.test(el.id) && !/\d{3,}/.test(el.id) && one('#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id);
      return test ? one('[data-testid="' + CSS.escape(test) + '"]') : null;
    }
    function pathOf(el) {
      const steps = [];
      for (let n = el; n && n !== document.body && n.parentElement; n = n.parentElement) {
        const a = anchorOf(n);
        if (a) return [a].concat(steps);
        steps.unshift([n.localName, Array.from(n.parentElement.children).filter((c) => c.localName === n.localName && !isOurs(c)).indexOf(n)]);
      }
      return [null].concat(steps);
    }
    function resolve(path) {
      let el = null;
      try { el = path[0] === null ? document.body : document.querySelector(path[0]); } catch (e) { return null; }
      for (let i = 1; i < path.length && el; i++) el = Array.from(el.children).filter((c) => c.localName === path[i][0] && !isOurs(c))[path[i][1]] || null;
      return el;
    }
    const label = (el) => { const t = short(el.getAttribute('aria-label') || el.getAttribute('alt') || el.innerText, 36); return el.localName + (t ? ' “' + t + '”' : ''); };
    function entryFor(el, create) {
      const p = pathOf(el), k = JSON.stringify(p);
      let x = S.els.find((e) => e.page === here() && JSON.stringify(e.p) === k);
      if (!x && create) { x = { p: p, page: here(), d: {}, hide: false, lbl: label(el) }; S.els.push(x); }
      return x;
    }
    const prune = () => { S.els = S.els.filter((x) => x.hide || x.img || Object.keys(x.d).length); };

    // ================= components =================
    const NAMES = { banner: 'Banner', card: 'Card', number: 'Number', badge: 'Badge', toast: 'Toast', dialog: 'Dialog' };
    const WHERE = { banner: 'prepend', card: 'after', number: 'after', badge: 'append', toast: null, dialog: null }; // null = floats over the page
    function buildBlock(type, f) {
      const T = (tag, cls, txt) => (txt ? h(tag, { class: cls, text: txt }) : null);
      const box = (cls, kids) => h('div', { class: 'mks ' + cls }, kids);
      switch (type) {
        case 'banner': return box('mks-banner', [T('span', '', f.text), T('u', '', f.cta)]);
        case 'card': return box('mks-card', [T('div', 'mks-h', f.title), T('div', 'mks-p', f.body), T('span', 'mks-btn', f.cta)]);
        case 'number': return box('mks-card', [T('div', 'mks-p', f.label), T('div', 'mks-v', f.value), T('div', 'mks-d', f.change)]);
        case 'badge': return h('span', { class: 'mks mks-badge', text: f.text });
        case 'toast': return box('mks-toast', [T('span', '', f.text)]);
        case 'dialog': return box('mks-scrim', [h('div', { class: 'mks-card mks-dialog' }, [T('div', 'mks-h', f.title), T('div', 'mks-p', f.body), h('div', { class: 'mks-row' }, [T('span', 'mks-btn mks-ghost', f.cancel), T('span', 'mks-btn', f.ok)])])]);
      }
      return null;
    }
    const PAGE_CSS = `
.mks,.mks *{box-sizing:border-box;font-family:inherit}
.mks{font-size:14px;line-height:1.45;color:inherit;margin:12px 0}
.mks-card{border:1px solid color-mix(in srgb,currentColor 16%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);border-radius:12px;padding:14px 16px}
.mks-h{font-weight:600;font-size:15px;margin-bottom:4px}.mks-p{opacity:.78}
.mks-v{font-size:30px;font-weight:600;line-height:1.2}.mks-d{font-size:12.5px;color:#15803d;font-weight:500}
.mks-btn{display:inline-block;margin-top:10px;padding:7px 12px;border-radius:8px;background:${CFG.accent};color:#fff;font-weight:500;font-size:13px}
.mks-btn.mks-ghost{background:transparent;color:inherit;border:1px solid color-mix(in srgb,currentColor 25%,transparent)}
.mks-row{display:flex;gap:8px;justify-content:flex-end}
.mks-banner{display:flex;gap:12px;align-items:center;justify-content:center;padding:10px 16px;border-radius:10px;font-weight:500;background:${CFG.accent};color:#fff}
.mks-badge{display:inline-block;margin:0 6px;padding:1px 8px;border-radius:99px;background:${CFG.accent};color:#fff;font-size:11.5px;font-weight:600;vertical-align:middle}
.mks-toast{position:fixed;right:20px;bottom:24px;z-index:2147482950;margin:0;padding:12px 16px;border-radius:10px;background:#18181b;color:#fff;box-shadow:0 12px 40px rgba(0,0,0,.35)}
.mks-scrim{position:fixed;inset:0;z-index:2147482900;margin:0;display:grid;place-items:center;background:rgba(0,0,0,.45)}
.mks-dialog{width:min(420px,90vw);background:Canvas;color:CanvasText;box-shadow:0 30px 80px rgba(0,0,0,.4)}`;

    // ================= applying mods =================
    const pageSheet = new CSSStyleSheet();
    let fx = null;
    function applyStyles() {
      let css = PAGE_CSS;
      S.els.forEach((x, i) => {
        if (!onPage(x.page)) return;
        const d = Object.keys(x.d).map((k) => k + ':' + x.d[k] + ' !important');
        if (x.hide) d.push('display:none !important');
        if (d.length) css += '[data-mockup="' + i + '"]{' + d.join(';') + '}';
      });
      const t = S.look;
      if (t.font) css += 'html body,html body :not(svg,svg *,i,[class*="icon" i]){font-family:' + t.font + ' !important}';
      if (t.zoom && t.zoom !== 100) css += 'body{zoom:' + t.zoom / 100 + ' !important}';
      pageSheet.replaceSync(css);
      const f = [], hue = (t.hue || 0) + (t.dark ? 180 : 0);
      if (t.dark) f.push('invert(1)');
      if (hue) f.push('hue-rotate(' + hue + 'deg)');
      if (t.sat != null && t.sat !== 100) f.push('saturate(' + t.sat + '%)');
      if (t.con != null && t.con !== 100) f.push('contrast(' + t.con + '%)');
      if (t.gray) f.push('grayscale(' + t.gray + '%)');
      if (t.sepia) f.push('sepia(' + t.sepia + '%)');
      fx.style.backdropFilter = f.join(' ') || 'none';
    }
    const origImg = new Map(); // img -> what it showed before we swapped it
    function applyEls() {
      const want = new Map();
      S.els.forEach((x, i) => { const el = onPage(x.page) && resolve(x.p); if (el) want.set(el, i); });
      document.querySelectorAll('[data-mockup]').forEach((n) => { if (!want.has(n) && !n.closest('[data-mockup-add]')) n.removeAttribute('data-mockup'); });
      want.forEach((i, el) => { if (el.getAttribute('data-mockup') !== String(i)) el.setAttribute('data-mockup', i); });
      origImg.forEach((o, el) => {
        if (want.has(el) && S.els[want.get(el)].img) return;
        ['src', 'srcset'].forEach((k) => (o[k] == null ? el.removeAttribute(k) : el.setAttribute(k, o[k])));
        o.sources.forEach((s) => (s.media == null ? s.n.removeAttribute('media') : s.n.setAttribute('media', s.media)));
        origImg.delete(el);
      });
      want.forEach((i, el) => {
        const img = S.els[i].img;
        if (!img || el.localName !== 'img') return;
        if (!origImg.has(el)) {
          const pic = el.closest('picture');
          origImg.set(el, { src: el.getAttribute('src'), srcset: el.getAttribute('srcset'), sources: pic ? Array.from(pic.querySelectorAll('source')).map((n) => ({ n: n, media: n.getAttribute('media') })) : [] });
          origImg.get(el).sources.forEach((s) => s.n.setAttribute('media', 'not all'));
        }
        if (el.hasAttribute('srcset')) el.removeAttribute('srcset');
        if (el.getAttribute('src') !== img) el.setAttribute('src', img);
      });
    }

    // Every text node we changed is remembered with its own wording, so undo works without a reload.
    const seen = new WeakMap(); // text node -> {orig, shown, ver}
    const textKids = (el) => Array.from(el.childNodes).filter((n) => n.nodeType === 3);
    function textNodes(el) {
      const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if ((n.nodeValue.trim() || seen.has(n)) && !n.parentElement.closest('script,style,noscript,textarea')) out.push(n);
      return out;
    }
    const MASKS = [[/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'name@example.com'], [/\+\d[\d\s().-]{7,}\d/g, '+00 000 00 00 00']];
    function applyText() {
      const rules = S.text.filter((r) => onPage(r.page)), spots = new Map(), ver = textVer + here();
      if (!rules.length && !S.mask && !applyText.used) return;
      applyText.used = true;
      rules.forEach((r) => { if (r.mode === 'one') { const el = resolve(r.p); r._n = el ? textKids(el)[r.i] : null; if (r._n) spots.set(r._n, true); } });
      textNodes(document.body).forEach((n) => {
        if (editing && editing.el.contains(n)) return;
        const st = seen.get(n), v = n.nodeValue;
        if (st && st.shown === v && st.ver === ver && !spots.has(n)) return;
        const orig = st && st.shown === v ? st.orig : v;
        let nv = orig;
        rules.forEach((r) => {
          if (r.mode === 'contains') nv = nv.split(r.from).join(r.to);
          else if (nv.trim() === r.from && (r.mode === 'same' || r._n === n)) nv = nv.replace(r.from, () => r.to);
        });
        if (S.mask) MASKS.forEach((m) => { nv = nv.replace(m[0], m[1]); });
        if (nv !== v) n.nodeValue = nv;
        if (nv !== orig || st) seen.set(n, { orig: orig, shown: nv, ver: ver });
      });
      rules.forEach((r) => delete r._n);
    }
    function applyAdded() {
      const keep = new Set(), find = (id) => document.querySelector('[data-mockup-add="' + id + '"]');
      let added = false;
      S.copies.forEach((c) => {
        if (!onPage(c.page)) return;
        keep.add(c.id);
        const src = !find(c.id) && resolve(c.p);
        if (!src) return;
        const n = src.cloneNode(true);
        [n].concat(Array.from(n.querySelectorAll('[id]'))).forEach((x) => x.removeAttribute('id'));
        n.setAttribute('data-mockup-add', c.id); src.after(n); added = true;
      });
      S.blocks.forEach((b) => {
        if (!onPage(b.page)) return;
        keep.add(b.id);
        if (find(b.id)) return;
        const a = b.p ? resolve(b.p) : document.body, n = a && buildBlock(b.type, b.f);
        if (!n) return;
        n.setAttribute('data-mockup-add', b.id); a[b.p ? b.where : 'append'](n); added = true;
      });
      document.querySelectorAll('[data-mockup-add]').forEach((n) => { if (!keep.has(n.getAttribute('data-mockup-add'))) n.remove(); });
      return added;
    }
    let lastPage = here(), timer = 0;
    function applyAll() {
      applyText();
      if (applyAdded()) applyText(); // copies and components can carry edits of their own
      applyEls(); applyStyles();
      if (lastPage !== here()) { lastPage = here(); sel = null; renderPanel(); renderDock(); }
    }
    const schedule = () => { clearTimeout(timer); timer = setTimeout(applyAll, 100); };

    // ================= the studio itself =================
    let host, wrap, dock, panel, hoverBox, selBox, toastEl;
    let view = 'home', open = false, tool = null, hidden = false, leftSide = false;
    let hov = null, below = [], sel = null, editing = null, scope = 'one';
    let draft = { type: 'card', f: clone(CFG.components.card) };

    const UI_CSS = `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
.root{--a:${CFG.accent};--bg:#fff;--ink:#18181b;--soft:#f4f4f5;--mut:#62626b;--line:rgba(24,24,27,.16);position:fixed;inset:0;pointer-events:none;color:var(--ink);font-size:13px;line-height:1.45}
@media (prefers-color-scheme:dark){.root{--bg:#1c1c20;--ink:#f4f4f5;--soft:#2b2b31;--mut:#a9a9b3;--line:rgba(255,255,255,.2);color-scheme:dark}}
button{font:inherit;color:inherit;cursor:pointer}
:focus-visible{outline:2px solid var(--a);outline-offset:1px}
.dock{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;gap:2px;align-items:center;padding:6px;border-radius:14px;background:#18181b;color:#f4f4f5;box-shadow:0 12px 40px rgba(0,0,0,.4);pointer-events:auto;max-width:calc(100vw - 16px);overflow-x:auto}
.dock button{display:grid;justify-items:center;gap:1px;min-width:46px;padding:5px 6px 4px;border:0;border-radius:9px;background:transparent;font-size:10.5px;flex:none}
.dock button:hover{background:rgba(255,255,255,.12)}.dock button.on{background:var(--a);color:#fff}.dock button:disabled{opacity:.35;cursor:default}
.dock i{width:1px;height:26px;background:rgba(255,255,255,.2);margin:0 4px;flex:none}
.panel{position:fixed;right:12px;top:12px;max-height:calc(100vh - 100px);width:310px;display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);border-radius:14px;box-shadow:0 16px 50px rgba(0,0,0,.28);pointer-events:auto;overflow:hidden}
.panel.left{right:auto;left:12px}.panel[hidden]{display:none}
.head{display:flex;align-items:center;gap:2px;padding:10px 10px 10px 14px;border-bottom:1px solid var(--line)}.head b{flex:1;font-size:14px;font-weight:600}
.head button{border:0;background:transparent;padding:5px;display:grid;border-radius:6px;color:var(--mut)}.head button:hover{background:var(--soft)}
.body{padding:12px 14px 16px;overflow:auto;display:flex;flex-direction:column;gap:10px}.body>*{flex:none}
p{margin:0;color:var(--mut);font-size:12.5px}h3{margin:6px 0 0;font-size:12.5px;font-weight:600}
.row{display:flex;gap:8px;align-items:center}.row>label{flex:0 0 86px;color:var(--mut);font-size:12.5px}.row>*{min-width:0}.check{display:flex;gap:8px;align-items:flex-start}
input[type=text],input[type=search],textarea,select{width:100%;font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:7px;background:var(--bg);color:var(--ink)}
textarea{resize:vertical;min-height:56px}input[type=range]{width:100%;accent-color:var(--a)}input[type=checkbox]{accent-color:var(--a);margin:3px 0 0}input[type=color]{width:40px;height:28px;padding:0;border:1px solid var(--line);border-radius:6px}input[type=file]{font-size:12px;width:100%}
.b{padding:6px 11px;border-radius:7px;border:1px solid var(--line);background:var(--bg);font-size:12.5px}.b:hover,.b.on{background:var(--soft)}.b.on{border-color:var(--a)}.b.main{background:var(--a);border-color:var(--a);color:#fff}
.wrap{display:flex;flex-wrap:wrap;gap:6px}
.item{display:flex;gap:8px;align-items:center;justify-content:space-between;padding:6px 8px;border:1px solid var(--line);border-radius:8px;font-size:12.5px}.item>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item>div{display:flex;gap:4px;flex:none}.item .b{padding:2px 7px;font-size:12px}
.list{display:grid;gap:4px;max-height:170px;overflow:auto}.list.tall{max-height:260px}
.call{display:flex;gap:6px;padding:5px 7px;border:1px solid var(--line);border-radius:7px;background:transparent;font:11.5px ui-monospace,Menlo,Consolas,monospace;text-align:left}.call.on{border-color:var(--a);background:var(--soft)}.call span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl}
.field{display:grid;gap:2px}.field label{font:11px ui-monospace,Menlo,Consolas,monospace;color:var(--mut);overflow-wrap:anywhere}
.box{position:fixed;display:none;border:2px solid var(--a);border-radius:4px;background:color-mix(in srgb,var(--a) 10%,transparent)}.box.sel{border-style:dashed;background:none}
.toast{position:fixed;left:50%;top:16px;transform:translateX(-50%);padding:8px 14px;border-radius:9px;background:#18181b;color:#fff;opacity:0;transition:opacity .2s}.toast.on{opacity:1}
@media (prefers-reduced-motion:reduce){.toast{transition:none}}`;

    function mount() {
      [HOST_ID, FX_ID].forEach((id) => { const o = document.getElementById(id); if (o) o.remove(); });
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat([pageSheet]);
      fx = h('div', { id: FX_ID, 'aria-hidden': 'true' });
      Object.assign(fx.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483000' });
      host = h('div', { id: HOST_ID });
      Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483600' });
      document.documentElement.append(fx, host);
      const root = host.attachShadow({ mode: 'open' }), css = new CSSStyleSheet();
      css.replaceSync(UI_CSS); root.adoptedStyleSheets = [css];
      hoverBox = h('div', { class: 'box' }); selBox = h('div', { class: 'box sel' });
      dock = h('div', { class: 'dock', role: 'toolbar', 'aria-label': CFG.name });
      panel = h('div', { class: 'panel', role: 'region', 'aria-label': CFG.name + ' panel' });
      toastEl = h('div', { class: 'toast', role: 'status' });
      wrap = h('div', { class: 'root' }, [hoverBox, selBox, panel, dock, toastEl]); root.append(wrap);
      // Keys typed in the studio never reach the site's own shortcuts.
      ['keydown', 'keyup', 'keypress'].forEach((n) => wrap.addEventListener(n, (e) => e.stopPropagation()));
      renderDock(); renderPanel();
    }
    function notify(msg) { if (!toastEl) return; toastEl.textContent = msg; toastEl.classList.add('on'); clearTimeout(notify.t); notify.t = setTimeout(() => toastEl.classList.remove('on'), 2400); }
    function setHidden(on) { if (on) setTool(null); hidden = on; host.style.display = on ? 'none' : ''; }

    const TOOLS = [['text', 'Text'], ['image', 'Image'], ['style', 'Style'], ['blur', 'Blur'], ['hide', 'Hide'], ['copy', 'Copy'], ['insert', 'Insert']];
    const PANELS = [['data', 'Data'], ['look', 'Look'], ['save', 'Save']];
    function renderDock() {
      if (!dock) return;
      const btn = (ic, name, fn, on, off) => h('button', { type: 'button', class: on ? 'on' : '', 'aria-pressed': on ? 'true' : 'false', disabled: off, onclick: fn }, [icon(ic), name]);
      dock.replaceChildren(
        ...TOOLS.map((t) => btn(t[0], t[1], () => setTool(tool === t[0] ? null : t[0]), tool === t[0])), h('i'),
        ...PANELS.map((t) => btn(t[0], t[1], () => { const same = open && view === t[0]; setTool(null); view = t[0]; open = !same; renderPanel(); renderDock(); }, open && view === t[0])), h('i'),
        btn('undo', 'Undo', () => step(-1), false, at <= 0), btn('redo', 'Redo', () => step(1), false, at >= hist.length - 1),
        btn('hide', 'Close', () => { notify(''); setHidden(true); })
      );
      dock.lastChild.replaceChild(icon('close'), dock.lastChild.firstChild);
      dock.lastChild.title = 'Hide the studio. Alt+Shift+C or the toolbar button brings it back.';
    }

    // ---------- panels ----------
    const P = (t) => h('p', { text: t });
    const H = (t) => h('h3', { text: t });
    const B = (t, fn, cls) => h('button', { type: 'button', class: 'b ' + (cls || ''), text: t, onclick: fn });
    const Row = (t, ctl) => { ctl.id = 'f' + uid(); return h('div', { class: 'row' }, [h('label', { text: t, for: ctl.id }), ctl]); };
    const Wrap = (kids) => h('div', { class: 'wrap' }, kids);
    const Item = (t, btns) => h('div', { class: 'item' }, [h('span', { text: t, title: t }), h('div', {}, btns)]);
    const Select = (opts, cur, fn) => h('select', { onchange: (e) => fn(e.target.value) }, opts.map((o) => h('option', { value: o[0], text: o[1], selected: String(o[0]) === String(cur == null ? '' : cur) })));
    const Check = (t, on, fn) => h('label', { class: 'check' }, [h('input', { type: 'checkbox', checked: on, onchange: (e) => fn(e.target.checked) }), h('span', { text: t })]);
    const listOf = (b, title, arr, name, undoIt) => { const a = arr.filter((x) => onPage(x.page)); if (a.length) b.append(H(title)); a.forEach((x) => b.append(Item(name(x), [B('Undo', () => { undoIt(x); prune(); commit(); })]))); };
    const drop = (arr, x) => arr.splice(arr.indexOf(x), 1);

    function renderPanel() {
      if (!panel) return;
      panel.hidden = !open;
      panel.className = 'panel' + (leftSide ? ' left' : '');
      if (!open) { drawSel(); return; }
      const old = panel.querySelector('.body'), keep = old && renderPanel.last === view ? old.scrollTop : 0;
      const a = old && wrap.getRootNode().activeElement, key = a && a.getAttribute('data-k'), list = old && old.querySelector('.tall'), top = list ? list.scrollTop : 0;
      const b = h('div', { class: 'body' }), title = (TOOLS.concat(PANELS).find((t) => t[0] === view) || [0, CFG.name])[1];
      panel.replaceChildren(h('div', { class: 'head' }, [h('b', { text: title }),
        h('button', { type: 'button', title: 'Move to the other side', 'aria-label': 'Move to the other side', onclick: () => { leftSide = !leftSide; renderPanel(); } }, [icon('swap')]),
        h('button', { type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => { open = false; setTool(null); } }, [icon('close')])]), b);
      PANELS_UI[view](b);
      if (key) { const n = b.querySelector('[data-k="' + CSS.escape(key) + '"]'); if (n) n.focus(); } 
      if (top && b.querySelector('.tall')) b.querySelector('.tall').scrollTop = top;
      b.scrollTop = keep; renderPanel.last = view;
      drawSel();
    }

    const PANELS_UI = {
      home(b) {
        b.append(P('Pick a tool below, then click something on the page. Your changes stay in this browser. The site itself is not changed.'),
          P('Text: click and retype. Data: change what the site loads. Look: recolour the whole page. Save: keep versions.'),
          H('Taking a screenshot'), P('Click the Mockup Studio button in the toolbar, then Save screenshot. The studio is left out of the picture.'),
          H('Keys'), P('Alt+Shift+C hides or shows the studio. Esc leaves a tool. ↑ and ↓ pick the element around or inside the one you point at.'));
      },
      text(b) {
        b.append(P('Click text on the page and retype it. Enter keeps it, Esc cancels.'),
          Row('Change', Select([['one', 'Only the one I click'], ['same', 'Same text on this page'], ['all', 'Same text on every page']], scope, (v) => { scope = v; })));
        const f = h('input', { type: 'text' }), t = h('input', { type: 'text' });
        b.append(H('Find and replace on every page'), Row('Find', f), Row('Replace by', t), B('Replace', () => {
          if (!f.value) { f.focus(); return; }
          S.text.push({ from: f.value, to: t.value, mode: 'contains', page: '*' }); commit();
        }, 'main'), H('Privacy'), Check('Replace email addresses and phone numbers starting with +', S.mask, (v) => { S.mask = v; commit(); }));
        listOf(b, 'Changed', S.text, (r) => short(r.from, 18) + ' → ' + short(r.to, 18), (r) => drop(S.text, r));
      },
      image(b) {
        if (!sel || !sel.isConnected || sel.localName !== 'img') b.append(P('Click an image on the page, then choose one of your own.'));
        else {
          const target = sel;
          b.append(P('Choose the image to show instead. It stays on your computer.'), h('input', { type: 'file', accept: 'image/*', 'aria-label': 'New image', onchange: (e) => swapImage(target, e.target.files[0]) }));
        }
        listOf(b, 'Replaced', S.els.filter((x) => x.img), (x) => x.lbl, (x) => { delete x.img; });
      },
      style(b) {
        if (!sel || !sel.isConnected) { b.append(P('Click an element on the page to restyle it.')); return; }
        const el = sel, cs = getComputedStyle(el), cur = (entryFor(el) || { d: {} }).d;
        const set = (k, v, done) => {
          const x = entryFor(el, true);
          if (v === '') delete x.d[k]; else x.d[k] = v;
          if (done) { prune(); commit(); } else { applyEls(); applyStyles(); }
        };
        const color = (t, k) => Row(t, h('input', { type: 'color', value: cur[k] || toHex(cs.getPropertyValue(k)), oninput: (e) => set(k, e.target.value), onchange: (e) => set(k, e.target.value, true) }));
        const range = (t, k, min, max, st, u) => Row(t, h('input', { type: 'range', min: min, max: max, step: st, value: parseFloat(cur[k] || cs.getPropertyValue(k)) || 0, oninput: (e) => set(k, e.target.value + u), onchange: (e) => set(k, e.target.value + u, true) }));
        b.append(P(label(el)), color('Text colour', 'color'), color('Background', 'background-color'), range('Text size', 'font-size', 8, 80, 1, 'px'),
          Row('Weight', Select([['', 'Unchanged'], ['400', 'Normal'], ['500', 'Medium'], ['700', 'Bold']], cur['font-weight'], (v) => set('font-weight', v, true))),
          Row('Align', Select([['', 'Unchanged'], ['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], cur['text-align'], (v) => set('text-align', v, true))),
          range('Corners', 'border-radius', 0, 48, 1, 'px'), range('Padding', 'padding', 0, 64, 1, 'px'), range('Opacity', 'opacity', 0, 1, 0.05, ''),
          Row('Shadow', Select([['', 'Unchanged'], ['none', 'None'], ['0 1px 3px rgba(0,0,0,.2)', 'Soft'], ['0 8px 24px rgba(0,0,0,.25)', 'Strong']], cur['box-shadow'], (v) => set('box-shadow', v, true))),
          B('Reset this element', () => { const x = entryFor(el); if (x) { x.d = {}; prune(); commit(); } }));
      },
      blur(b) {
        b.append(P('Click anything private to blur it. Click it again to make it sharp.'), P('Blurred text can sometimes be guessed. For real secrets, use Text or Hide.'));
        listOf(b, 'Blurred', S.els.filter((x) => x.d.filter), (x) => x.lbl, (x) => { delete x.d.filter; });
      },
      hide(b) { b.append(P('Click anything to remove it from view.')); listOf(b, 'Hidden', S.els.filter((x) => x.hide), (x) => x.lbl, (x) => { x.hide = false; }); },
      copy(b) { b.append(P('Click an element to repeat it: an extra table row, a second card. Then change its text with the Text tool.')); listOf(b, 'Copies', S.copies, (x) => x.lbl, (x) => drop(S.copies, x)); },
      insert(b) {
        b.append(Wrap(Object.keys(NAMES).map((t) => B(NAMES[t], () => { draft = { type: t, f: clone(CFG.components[t]) }; renderPanel(); }, draft.type === t ? 'on' : ''))));
        Object.keys(draft.f).forEach((k) => b.append(Row(k[0].toUpperCase() + k.slice(1), h('input', { type: 'text', value: draft.f[k], oninput: (e) => { draft.f[k] = e.target.value; } }))));
        if (WHERE[draft.type]) b.append(P('Now click the place on the page where it should go.'));
        else b.append(B('Add to the page', () => addBlock(null), 'main'));
        listOf(b, 'Added', S.blocks, (x) => NAMES[x.type] + ': ' + Object.values(x.f)[0], (x) => drop(S.blocks, x));
      },
      data: dataPanel,
      look(b) {
        const t = S.look;
        const range = (name, k, min, max, def) => {
          const set = (e) => { const v = Number(e.target.value); if (v === def) delete t[k]; else t[k] = v; };
          return Row(name, h('input', { type: 'range', min: min, max: max, step: 5, value: t[k] == null ? def : t[k], oninput: (e) => { set(e); applyStyles(); }, onchange: (e) => { set(e); commit(); } }));
        };
        b.append(Wrap(Object.keys(CFG.looks).map((n) => B(n, () => { S.look = clone(CFG.looks[n]); commit(); }, JSON.stringify(t) === JSON.stringify(CFG.looks[n]) ? 'on' : '')).concat([B('Reset', () => { S.look = {}; commit(); })])),
          range('Shift colours', 'hue', -180, 180, 0), range('Saturation', 'sat', 0, 200, 100), range('Contrast', 'con', 60, 140, 100), range('Zoom', 'zoom', 50, 150, 100),
          Row('Font', Select([['', 'Site’s own']].concat(Object.keys(CFG.fonts).map((n) => [CFG.fonts[n], n])), t.font, (v) => { if (v) t.font = v; else delete t.font; commit(); })),
          P('Dark flips every colour, photos included.'));
      },
      save(b) {
        const name = h('input', { type: 'text', placeholder: 'For example: Empty account', 'aria-label': 'Name of this version' });
        b.append(P('Changes are kept by themselves. Save a version to switch between several, such as before and after.'), name, B('Save version', () => {
          const n = name.value.trim(); if (!n) { name.focus(); return; }
          versions[n] = JSON.stringify(S); store({ [K_SAVED]: versions }); renderPanel(); notify('Saved “' + n + '”');
        }, 'main'));
        Object.keys(versions).forEach((n) => b.append(Item(n, [B('Load', () => load(JSON.parse(versions[n]))), B('Delete', () => { delete versions[n]; store({ [K_SAVED]: versions }); renderPanel(); })])));
        b.append(H('Share'), B('Download as file', () => {
          const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' })), download: 'mockup-' + location.hostname + '.json' });
          a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        }), Row('Open a file', h('input', { type: 'file', accept: '.json,application/json', onchange: async (e) => {
          try {
            const o = JSON.parse(await e.target.files[0].text());
            if (!['els', 'text', 'blocks', 'copies', 'net'].every((k) => Array.isArray(o[k]))) throw new Error('not a mock-up');
            load(o);
          } catch (x) { notify('That is not a Mockup Studio file'); }
        } })), H('Start over'), Wrap([
          B('Clear this page', () => { ['els', 'text', 'blocks', 'copies'].forEach((k) => { S[k] = S[k].filter((x) => x.page !== here()); }); commit(); }),
          B('Clear this site', () => load(blank()))]));
      }
    };

    // ---------- data ----------
    let call = null, filter = '';
    const bare = (u) => u.split(/[?#]/)[0];
    const pathname = (u) => { try { return new URL(u).pathname; } catch (e) { return u; } };
    function fields(json) {
      const out = [];
      (function go(v, p) {
        if (out.length > 2000) return;
        if (v && typeof v === 'object') Object.keys(v).forEach((k) => { if (!/[.[\]*]/.test(k) && k) go(v[k], p.concat(k)); });
        else if (p.length) out.push([p.join('.'), v]);
      })(json, []);
      return out;
    }
    function addRule(r) {
      const match = bare(call.url);
      S.net = S.net.filter((x) => !(x.match === match && x.op === r.op && x.from === r.from));
      S.net.push(Object.assign({ on: true, match: match, exact: true }, r)); needReload = true; commit();
    }
    function dataPanel(b) {
      const calls = (globalThis.__mockupLog || []).slice().reverse().filter((c, i, a) => a.findIndex((x) => x.url === c.url && x.method === c.method) === i);
      if (needReload) b.append(B('Reload to show the new data', reloadPage, 'main'));
      b.append(P(calls.length ? 'Pick what the site loaded, then change the values. The site draws them itself.' : 'Nothing loaded yet. Reload the page or click around on the site. Some sites send finished pages instead of data; use the Text tool there.'));
      b.append(h('div', { class: 'list' }, calls.map((c) => h('button', { type: 'button', class: 'call' + (call && call.url === c.url && call.method === c.method ? ' on' : ''), title: c.method + ' ' + c.url, onclick: () => { call = c; filter = ''; renderPanel(); } }, [h('span', { text: '‎' + pathname(c.url) }), String(c.blocked ? 'stopped' : c.mocked ? 'changed' : c.status)]))));
      if (call && !call.blocked) {
        b.append(H('Show this as'), Wrap([
          B('Empty', () => addRule({ op: 'empty' })), B('20 items', () => addRule({ op: 'fill', to: 20 })),
          B('Slow', () => addRule({ op: 'delay', ms: 4000 })), B('Error', () => addRule({ op: 'fail', to: 500 }))]));
        let all = null;
        try { all = fields(JSON.parse(call.preview)); } catch (e) { b.append(P('This one is too large to edit here.')); }
        if (all) {
          const list = h('div', { class: 'list tall' });
          const draw = () => {
            const q = filter.toLowerCase(), hits = all.filter((f) => !q || (f[0] + ' ' + f[1]).toLowerCase().indexOf(q) > -1);
            list.replaceChildren(...hits.slice(0, 80).map((f) => {
              const id = 'v' + uid(), rule = S.net.find((r) => r.op === 'set' && r.match === bare(call.url) && r.from === f[0]);
              let shown = f[1]; if (rule) { try { shown = JSON.parse(rule.to); } catch (e) { shown = rule.to; } }
              return h('div', { class: 'field' }, [h('label', { for: id, text: f[0] }), h('input', { id: id, 'data-k': f[0], type: 'text', value: shown === null ? '' : String(shown), onchange: (e) => {
                const v = e.target.value; let to = JSON.stringify(v);
                if (typeof f[1] === 'number' && v.trim() && isFinite(v)) to = String(Number(v));
                else if (typeof f[1] === 'boolean' && /^(true|false)$/.test(v.trim())) to = v.trim();
                setTimeout(() => addRule({ op: 'set', from: f[0], to: to }), 0); // after Tab has moved on to the next field
              } })]);
            }));
            if (hits.length > 80) list.append(P((hits.length - 80) + ' more. Search to narrow it down.'));
            if (!hits.length) list.append(P('No values found.'));
          };
          b.append(H('Values'), h('input', { type: 'search', placeholder: 'Search values', 'aria-label': 'Search values', value: filter, oninput: (e) => { filter = e.target.value; draw(); } }), list); draw();
        }
      }
      if (S.net.length) b.append(H('Changes'));
      const say = { set: (r) => r.from + ' = ' + r.to, replace: (r) => r.from + ' → ' + r.to, empty: () => 'Empty', fill: (r) => r.to + ' items', delay: () => 'Slow', fail: () => 'Error' };
      S.net.forEach((r) => b.append(Item((say[r.op] || (() => r.op))(r) + '  ·  ' + pathname(r.match), [B(r.on === false ? 'Off' : 'On', () => { r.on = r.on === false; needReload = true; commit(); }), B('Undo', () => { drop(S.net, r); needReload = true; commit(); })])));
      b.append(H('Protect the real data'), Row('Stop saves', Select([['safe', 'Edits and deletes'], ['strict', 'Everything sent'], ['off', 'Off']], guard, (v) => { guard = v; store({ [K_GUARD]: v }); renderPanel(); })),
        P({ safe: 'PUT, PATCH and DELETE calls are stopped. Sites that save with POST can still save.', strict: 'POST calls are stopped too. Some sites also load with POST and will stop working.', off: 'Careful: if you save on the site, your made-up data can end up in the real account.' }[guard]));
    }

    // ================= clicking on the page =================
    const fromUI = (e) => e.target === host;
    const EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend', 'submit'];
    function setTool(t) {
      if (editing) editing.el.blur();
      if (t !== tool) sel = null;
      tool = t; hov = null; below = []; drawBox(hoverBox, null);
      const f = t ? 'addEventListener' : 'removeEventListener';
      window[f]('pointermove', onMove, true); window[f]('keydown', onKey, true); EVENTS.forEach((n) => window[f](n, onEvent, true));
      if (t) { view = t; open = true; }
      renderPanel(); renderDock();
    }
    function drawBox(box, el) {
      if (!el || !el.isConnected) { box.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      Object.assign(box.style, { display: 'block', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    }
    const drawSel = () => drawBox(selBox, open && (view === 'style' || view === 'image') ? sel : null);
    const pickable = (el) => (tool === 'image' && el.localName !== 'img' ? el.querySelector('img') : el);
    function onMove(e) { if (editing) return; hov = fromUI(e) ? null : e.target; below = []; drawBox(hoverBox, hov); }
    function onKey(e) {
      if (editing || fromUI(e)) return;
      if (e.key === 'Escape') setTool(null);
      else if (e.key === 'ArrowUp' && hov && hov.parentElement && hov !== document.body) { below.push(hov); hov = hov.parentElement; }
      else if (e.key === 'ArrowDown' && below.length) hov = below.pop();
      else return;
      e.preventDefault(); e.stopPropagation(); drawBox(hoverBox, hov);
    }
    function onEvent(e) {
      if (fromUI(e) || (editing && editing.el.contains(e.target))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === 'click') act(e, hov && hov.isConnected ? hov : e.target);
    }
    function act(e, el) {
      if (el === document.documentElement) return;
      if (tool === 'text') startEdit(e, el);
      else if (tool === 'style') { sel = el; renderPanel(); }
      else if (tool === 'image') { sel = pickable(el); if (!sel) notify('No image there'); renderPanel(); }
      else if (tool === 'blur') { const x = entryFor(el, true); if (x.d.filter) delete x.d.filter; else x.d.filter = 'blur(7px)'; prune(); commit(); }
      else if (tool === 'hide') { entryFor(el, true).hide = true; hov = null; drawBox(hoverBox, null); commit(); }
      else if (tool === 'copy') { if (el === document.body) return; S.copies.push({ id: uid(), p: pathOf(el), page: here(), lbl: label(el) }); commit(); }
      else if (tool === 'insert' && WHERE[draft.type]) addBlock(el);
    }
    function addBlock(el) {
      S.blocks.push({ id: uid(), type: draft.type, f: clone(draft.f), p: el ? pathOf(el) : null, where: el === document.body ? 'prepend' : WHERE[draft.type], page: here() }); commit();
    }
    async function swapImage(el, file) {
      if (!file) return;
      try {
        const bmp = await createImageBitmap(file), k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height));
        const c = h('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        el.addEventListener('error', () => notify('This site does not allow other images'), { once: true });
        entryFor(el, true).img = c.toDataURL('image/webp', 0.85); commit();
      } catch (e) { notify('That image could not be opened'); }
    }
    function toHex(c) {
      const m = String(c).match(/[\d.]+/g) || [0, 0, 0];
      return m.length > 3 && Number(m[3]) === 0 ? '#ffffff' : '#' + m.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
    }

    // ---------- retyping text in place ----------
    function startEdit(e, el) {
      if (editing) editing.el.blur();
      const r = document.caretRangeFromPoint(e.clientX, e.clientY);
      let node = r && r.startContainer.nodeType === 3 && el.contains(r.startContainer) ? r.startContainer : textNodes(el)[0];
      if (!node || !node.nodeValue.trim()) { notify('No text there'); return; }
      const t = node.parentElement;
      editing = { el: t, had: t.getAttribute('contenteditable'), brs: new Set(t.querySelectorAll('br')), parts: textNodes(t).map((n) => ({ n: n, v: n.nodeValue, box: n.parentElement, next: n.nextSibling, p: pathOf(n.parentElement), i: textKids(n.parentElement).indexOf(n) })) };
      t.setAttribute('contenteditable', 'plaintext-only');
      t.addEventListener('keydown', onEditKey, true); t.addEventListener('keyup', stop, true); t.addEventListener('blur', endEdit);
      t.focus();
      const g = document.createRange(), s = getSelection(); g.selectNodeContents(node); s.removeAllRanges(); s.addRange(g);
      drawBox(hoverBox, null);
    }
    function stop(e) { e.stopPropagation(); if (e.key === ' ') e.preventDefault(); } // a space would press a button
    function onEditKey(e) {
      e.stopPropagation();
      if (e.key === ' ' && editing.el.closest('button,summary')) { e.preventDefault(); document.execCommand('insertText', false, ' '); } // buttons swallow spaces
      if (e.key === 'Escape') editing.cancel = true;
      if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); editing.el.blur(); }
    }
    function endEdit() {
      const ed = editing; if (!ed) return;
      editing = null;
      ed.el.removeEventListener('keydown', onEditKey, true); ed.el.removeEventListener('keyup', stop, true); ed.el.removeEventListener('blur', endEdit);
      if (ed.had == null) ed.el.removeAttribute('contenteditable'); else ed.el.setAttribute('contenteditable', ed.had);
      // Read what was typed, put the site's own text nodes back, and let applyText() draw the change as a mod.
      const own = new Set(ed.parts.map((x) => x.n)); let changed = false;
      ed.parts.forEach((x) => {
        const cur = x.n.isConnected ? x.n : textKids(x.box).find((n) => !own.has(n));
        const now = cur ? cur.nodeValue.replace(/ /g, ' ') : '';
        if (cur !== x.n && x.box.isConnected) { if (cur) cur.replaceWith(x.n); else x.box.insertBefore(x.n, x.next && x.next.parentNode === x.box ? x.next : null); }
        if (x.n.nodeValue !== x.v) x.n.nodeValue = x.v;
        const from = x.v.trim(), to = now.trim();
        if (ed.cancel || !from || from === to) return;
        S.text.push({ from: from, to: to, mode: scope === 'one' ? 'one' : 'same', p: x.p, i: x.i, page: scope === 'all' ? '*' : here() }); changed = true;
      });
      ed.el.querySelectorAll('br').forEach((n) => { if (!ed.brs.has(n)) n.remove(); });
      if (changed) commit();
    }

    // ================= start =================
    window.addEventListener('keydown', (e) => { if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && e.code === 'KeyC') { e.preventDefault(); setHidden(!hidden); } }, true);
    window.addEventListener('scroll', () => { drawBox(hoverBox, hov); drawSel(); }, true);
    window.addEventListener('mockup-log', (e) => {
      if (e.detail === 'blocked') notify('Stopped a save to the real site');
      const a = wrap && wrap.getRootNode().activeElement;
      if (wrap && open && view === 'data' && !(a && /INPUT|SELECT/.test(a.tagName))) { clearTimeout(mount.t); mount.t = setTimeout(renderPanel, 200); }
    });
    // The popup hides the studio for a screenshot, or shows it again.
    chrome.runtime.onMessage.addListener((m, from, reply) => {
      if (m.ms === 'toggle') { setHidden(!hidden); reply(true); }
      else if (m.ms === 'shot') { host.style.display = m.on || hidden ? 'none' : ''; setTimeout(() => reply(true), 120); return true; }
    });

    chrome.storage.local.get([K_STATE, K_SAVED, K_GUARD, K_OPEN], (r) => {
      S = Object.assign(blank(), r[K_STATE]); versions = r[K_SAVED] || {}; guard = r[K_GUARD] || 'safe';
      hist = [JSON.stringify(S)];
      if (r[K_OPEN]) { open = true; if (PANELS.some((p) => p[0] === r[K_OPEN])) view = r[K_OPEN]; chrome.storage.local.remove(K_OPEN); } else open = !r[K_STATE];
      mount(); applyAll();
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['src', 'srcset'] });
      window.addEventListener('popstate', schedule);
    });
  }
})();
