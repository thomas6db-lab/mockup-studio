// Toolbar popup: switches the studio on or off for the current site, and saves a screenshot without the studio in it.
(async function () {
  'use strict';
  const $ = (id) => document.getElementById(id), CFG = globalThis.MOCKUP_CONFIG;
  document.documentElement.style.setProperty('--a', CFG.accent);
  $('name').textContent = CFG.name;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let site = null;
  try { const u = new URL(tab.url); if (/^https?:$/.test(u.protocol)) site = u.host; } catch (e) { /* no access to this tab */ }
  let sites = (await chrome.storage.local.get('ms:sites'))['ms:sites'] || [];
  const on = sites.includes(site);

  $('note').textContent = !site ? 'Open a website first.' : on ? 'On for ' + site : 'Off for ' + site + '. Turning it on reloads the page.';
  $('toggle').hidden = !site;
  $('toggle').textContent = on ? 'Turn off' : 'Turn on';
  $('toggle').className = on ? '' : 'main';
  $('shot').hidden = $('show').hidden = !on;
  $('shot').className = 'main';

  const send = (m) => chrome.tabs.sendMessage(tab.id, m).catch(() => null); // null: the page was not reloaded yet
  $('toggle').onclick = async () => {
    sites = on ? sites.filter((s) => s !== site) : sites.concat(site);
    await chrome.storage.local.set({ 'ms:sites': sites });
    await chrome.tabs.reload(tab.id); window.close();
  };
  $('show').onclick = async () => { await send({ ms: 'toggle' }); window.close(); };
  $('shot').onclick = async () => {
    try {
      await send({ ms: 'shot', on: true });
      const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const a = document.createElement('a');
      a.href = url; a.download = 'screenshot-' + site.replace(/[^\w.-]/g, '-') + '-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.png';
      a.click(); $('note').textContent = 'Screenshot saved in your downloads.';
    } catch (e) { $('note').textContent = 'Chrome does not allow a screenshot here.'; }
    await send({ ms: 'shot', on: false });
  };
  let sure = false;
  $('clear').onclick = async () => {
    if (!sure) { sure = true; $('clear').textContent = 'Click again to erase. This can’t be undone.'; return; }
    const all = Object.keys(await chrome.storage.local.get(null)).filter((k) => k !== 'ms:sites');
    await chrome.storage.local.remove(all);
    $('clear').textContent = 'Erased. Reload your pages.';
  };
})();
