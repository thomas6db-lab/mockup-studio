/*
 * Links the extension to the page. net.js runs in the page's own world and can't read extension storage, so this script
 * posts the data rules and the on/off flag to it, and keeps a log of the JSON calls it reports for the Data panel.
 */
(function () {
  'use strict';
  if (globalThis.__mockupLog || !globalThis.chrome || !chrome.storage) return;
  var LOG = globalThis.__mockupLog = [];
  var STATE = 'ms:state:' + location.host, GUARD = 'ms:guard:' + location.host;

  function push() {
    chrome.storage.local.get(['ms:sites', STATE, GUARD], function (r) {
      var on = (r['ms:sites'] || []).indexOf(location.host) > -1;
      var guard = r[GUARD] || 'safe';
      // Also kept on the page, so net.js knows at the very start of the next load whether to step in.
      try { if (on) localStorage.setItem('mockupStudio', guard); else localStorage.removeItem('mockupStudio'); } catch (e) { /* storage blocked */ }
      window.postMessage({ __mockup: 'rules', enabled: on, guard: guard, rules: (r[STATE] && r[STATE].net) || [] }, '*');
    });
  }
  push();
  chrome.storage.onChanged.addListener(function (ch, area) {
    if (area === 'local' && (ch['ms:sites'] || ch[STATE] || ch[GUARD])) push();
  });

  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source !== window || !d || d.__mockup !== 'call' || !d.e) return;
    LOG.push(d.e);
    if (LOG.length > 100) LOG.shift();
    window.dispatchEvent(new CustomEvent('mockup-log', { detail: d.e.blocked ? 'blocked' : '' }));
  });
})();
