/*
 * Mockup Studio, data side. Runs in the page's own JavaScript world, between the site's front end and its API. It can
 * rewrite JSON responses, slow calls down, make them fail, and stop the page from sending saves. The site then draws
 * the changed data with its own components. Does nothing on sites that are not switched on.
 *
 * Rule: { on, match, exact, op, from, to, ms }
 *   match   part of the URL, or a pattern with *. With exact: the full URL without its query.
 *   op      set      `from` is a path (items.0.title or items.*.title), `to` the new value (JSON or text)
 *           replace  values equal to / containing `from` become `to`, anywhere in the JSON
 *           empty    lists become [] (all of them, or the one at path `from`)
 *           fill     lists are padded to `to` items by repeating what is there
 *           delay    wait `ms` before answering
 *           fail     answer with status `to` (default 500)
 * fetch handles every op. XMLHttpRequest handles set, replace, empty and fill.
 *
 * Guard, so a mock-up can't end up in real data:
 *   safe     PUT, PATCH and DELETE are not sent (default)
 *   strict   POST is not sent either (sites that also read with POST, such as GraphQL, will stop loading)
 *   off      nothing is stopped
 * It covers fetch and XMLHttpRequest, not form posts, beacons or WebSockets.
 */
(function () {
  'use strict';
  if (window.__mockupNet) return;
  window.__mockupNet = true;

  var rules = [], enabled = false, ready = false, waiting = [];
  var origFetch = window.fetch;
  var XO = window.XMLHttpRequest;
  // fetch is only wrapped on sites that are switched on. Elsewhere Chrome would blame the extension for the site's own
  // failed calls.
  var guard = 'off', wanted = false;
  try { var flag = localStorage.getItem('mockupStudio'); wanted = !!flag; guard = flag || 'off'; } catch (e) { /* storage blocked */ }
  function blocked(method) {
    if (guard === 'safe') return /^(PUT|PATCH|DELETE)$/.test(method);
    return guard === 'strict' && /^(PUT|PATCH|DELETE|POST)$/.test(method);
  }

  function release() { if (ready) return; ready = true; waiting.splice(0).forEach(function (f) { f(); }); }
  setTimeout(release, 400);
  function gate() { return ready ? null : new Promise(function (r) { waiting.push(r); }); }

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window || !d || d.__mockup !== 'rules') return;
    rules = Array.isArray(d.rules) ? d.rules : [];
    enabled = !!d.enabled;
    guard = enabled ? d.guard || 'safe' : 'off';
    if (enabled) install(); else uninstall();
    release();
  });

  // ---------- matching ----------
  function abs(u) { try { return new URL(u, location.href).href; } catch (e) { return String(u); } }
  function hit(r, url) {
    if (r.on === false || !r.match) return false;
    if (r.exact) return url.split(/[?#]/)[0] === r.match;
    var m = String(r.match), u = url.toLowerCase();
    if (m.indexOf('*') > -1) {
      var re = new RegExp(m.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*'));
      return re.test(u);
    }
    return u.indexOf(m.toLowerCase()) > -1;
  }
  var isTransform = function (r) { return r.op === 'replace' || r.op === 'set' || r.op === 'empty' || r.op === 'fill'; };

  // ---------- JSON rewriting ----------
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function parseTo(s) { try { return JSON.parse(s); } catch (e) { return s; } }
  function numeric(s) { return s !== '' && s != null && isFinite(Number(s)); }

  function mapValues(v, fn) {
    if (Array.isArray(v)) return v.map(function (x) { return mapValues(x, fn); });
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = mapValues(v[k], fn); }); return o; }
    return fn(v);
  }
  function tokens(path) {
    var out = [];
    String(path).replace(/\[(\d+|\*)\]/g, '.$1').split('.').forEach(function (t) { if (t !== '') out.push(t); });
    return out;
  }
  // Walks `path`, calls fn(parent, key) on every node it names ('*' fans out over arrays and objects).
  function eachAt(root, path, fn) {
    var t = tokens(path);
    (function go(node, i) {
      if (node == null || typeof node !== 'object') return;
      if (i === t.length - 1) {
        if (t[i] === '*') Object.keys(node).forEach(function (k) { fn(node, k); });
        else fn(node, t[i]);
        return;
      }
      if (t[i] === '*') Object.keys(node).forEach(function (k) { go(node[k], i + 1); });
      else go(node[t[i]], i + 1);
    })(root, 0);
  }
  function emptyAll(v) {
    if (Array.isArray(v)) return [];
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = emptyAll(v[k]); }); return o; }
    return v;
  }
  function pad(arr, n) {
    if (!arr.length || arr.length >= n) return arr;
    var out = arr.slice();
    for (var i = arr.length; i < n; i++) {
      var c = clone(arr[i % arr.length]);
      if (c && typeof c === 'object' && !Array.isArray(c) && c.id != null) c.id = typeof c.id === 'number' ? c.id + i * 1000003 : String(c.id) + '-' + i;
      out.push(c);
    }
    return out;
  }
  function padAll(v, n) {
    if (Array.isArray(v)) return pad(v.map(function (x) { return padAll(x, n); }), n);
    if (v && typeof v === 'object') { var o = {}; Object.keys(v).forEach(function (k) { o[k] = padAll(v[k], n); }); return o; }
    return v;
  }
  function transform(json, rs) {
    var out = json;
    rs.forEach(function (r) {
      if (r.op === 'replace' && r.from !== '' && r.from != null) {
        var from = String(r.from), to = r.to == null ? '' : String(r.to);
        out = mapValues(out, function (v) {
          if (typeof v === 'string') return v.indexOf(from) > -1 ? v.split(from).join(to) : v;
          if (typeof v === 'number' && numeric(from) && v === Number(from)) return numeric(to) ? Number(to) : to;
          return v;
        });
      } else if (r.op === 'set' && r.from) {
        var val = parseTo(r.to);
        eachAt(out, r.from, function (parent, key) { if (key in parent) parent[key] = clone(val); }); // existing fields only
      } else if (r.op === 'empty') {
        if (r.from) eachAt(out, r.from, function (parent, key) { if (Array.isArray(parent[key])) parent[key] = []; });
        else out = emptyAll(out);
      } else if (r.op === 'fill') {
        var n = Math.max(1, parseInt(r.to, 10) || 12);
        if (r.from) eachAt(out, r.from, function (parent, key) { if (Array.isArray(parent[key])) parent[key] = pad(parent[key], n); });
        else out = padAll(out, n);
      }
    });
    return out;
  }

  // ---------- log, read by the Data panel ----------
  function log(url, method, status, ms, text, mocked, stopped) {
    try {
      window.postMessage({ __mockup: 'call', e: { url: url, method: method, status: status, ms: ms, mocked: !!mocked, blocked: !!stopped, size: text ? text.length : 0, preview: text ? text.slice(0, 200000) : '' } }, '*');
    } catch (e) { /* never break the site for a log */ }
  }

  // ---------- fetch ----------
  var wrappedFetch = function (input, init) {
    var args = arguments, self = this;
    var g = gate();
    return g ? g.then(go) : go();
    function go() {
      var url = abs(typeof input === 'string' ? input : (input && input.url) || String(input));
      var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (blocked(method)) { log(url, method, 'stopped', 0, '', false, true); return Promise.reject(new TypeError('Save stopped by Mockup Studio')); }
      if (!enabled) return origFetch.apply(self, args);
      var rs = rules.filter(function (r) { return hit(r, url); });
      var fail = rs.filter(function (r) { return r.op === 'fail'; })[0];
      var wait = rs.filter(function (r) { return r.op === 'delay'; }).reduce(function (a, r) { return a + (Number(r.ms) || 0); }, 0);
      var tr = rs.filter(isTransform);
      var t0 = Date.now();
      function run() {
        if (fail) {
          var code = parseInt(fail.to, 10) || 500;
          log(url, method, code, Date.now() - t0, '{"error":"Mocked failure"}', true);
          return Promise.resolve(new Response(JSON.stringify({ error: 'Mocked failure', message: 'Failure simulated by Mockup Studio' }), { status: code, headers: { 'content-type': 'application/json' } }));
        }
        return origFetch.apply(self, args).then(function (res) {
          var ct = res.headers.get('content-type') || '';
          if (!/json/i.test(ct) || [101, 204, 205, 304].indexOf(res.status) > -1) return res;
          return res.clone().text().then(function (txt) {
            var out = res, mocked = wait > 0;
            if (tr.length) {
              try {
                var next = JSON.stringify(transform(JSON.parse(txt), tr));
                if (next !== txt) {
                  var h = new Headers(res.headers); h.delete('content-length'); h.delete('content-encoding');
                  out = new Response(next, { status: res.status, statusText: res.statusText, headers: h });
                  try { Object.defineProperty(out, 'url', { value: res.url }); } catch (e) { /* read-only in some builds */ }
                  txt = next; mocked = true;
                }
              } catch (e) { /* not JSON after all: leave it */ }
            }
            log(url, method, res.status, Date.now() - t0, txt, mocked);
            return out;
          }, function () { return res; });
        });
      }
      return wait ? new Promise(function (r) { setTimeout(r, wait); }).then(run) : run();
    }
  };

  // ---------- XMLHttpRequest: rewrite what the site reads back ----------
  var saved = null;
  function installXhr() {
    if (saved || !XO || !XO.prototype) return;
    var P = XO.prototype;
    var text = Object.getOwnPropertyDescriptor(P, 'responseText'), resp = Object.getOwnPropertyDescriptor(P, 'response');
    if (!text || !text.get || !resp || !resp.get) return;
    var orig = saved = { open: P.open, send: P.send, text: text, resp: resp };
    P.open = function (m, u) {
      try { this.__mockup = { m: String(m).toUpperCase(), u: abs(u) }; } catch (e) { /* ignore */ }
      return orig.open.apply(this, arguments);
    };
    P.send = function () {
      var x = this, m = x.__mockup;
      if (!m || !blocked(m.m)) return orig.send.apply(x, arguments);
      log(m.u, m.m, 'stopped', 0, '', false, true);
      setTimeout(function () { x.dispatchEvent(new ProgressEvent('error')); x.dispatchEvent(new ProgressEvent('loadend')); }, 0);
    };
    function rulesFor(x) {
      var m = x.__mockup;
      if (!enabled || !m || x.readyState !== 4) return null;
      return rules.filter(function (r) { return isTransform(r) && hit(r, m.u); });
    }
    Object.defineProperty(P, 'responseText', {
      configurable: true, enumerable: true,
      get: function () {
        var t = text.get.call(this), rs = rulesFor(this), m = this.__mockup;
        if (!rs || typeof t !== 'string' || !/json/i.test(this.getResponseHeader('content-type') || '')) return t;
        if (m.t === undefined) {
          try { m.t = rs.length ? JSON.stringify(transform(JSON.parse(t), rs)) : t; } catch (e) { m.t = t; }
          log(m.u, m.m, this.status, 0, m.t, m.t !== t);
        }
        return m.t;
      }
    });
    Object.defineProperty(P, 'response', {
      configurable: true, enumerable: true,
      get: function () {
        var rs = rulesFor(this), m = this.__mockup;
        if (rs && (this.responseType === '' || this.responseType === 'text')) return this.responseText;
        var r = resp.get.call(this);
        if (!rs || this.responseType !== 'json') return r;
        if (m.j === undefined) {
          try { m.j = r && typeof r === 'object' && rs.length ? transform(clone(r), rs) : r; } catch (e) { m.j = r; }
          try { log(m.u, m.m, this.status, 0, JSON.stringify(m.j), m.j !== r); } catch (e) { /* ignore */ }
        }
        return m.j;
      }
    });
  }
  function uninstallXhr() {
    if (!saved) return;
    XO.prototype.open = saved.open; XO.prototype.send = saved.send;
    Object.defineProperty(XO.prototype, 'responseText', saved.text);
    Object.defineProperty(XO.prototype, 'response', saved.resp);
    saved = null;
  }

  function install() { if (window.fetch !== wrappedFetch) window.fetch = wrappedFetch; installXhr(); }
  function uninstall() { if (window.fetch === wrappedFetch) window.fetch = origFetch; uninstallXhr(); }
  if (wanted) install();
})();
