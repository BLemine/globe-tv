// Installing, updating and going offline.
const $ = id => document.getElementById(id);

export function setupApp({ idle }) {
  if (window.GLOBE_TV || !('serviceWorker' in navigator) || !window.isSecureContext) return; // the single-file copy can't be installed
  updates();
  install();
  const online = () => notice(navigator.onLine ? null : 'You’re offline. Channels won’t play.');
  addEventListener('online', online); addEventListener('offline', online);
  if (!navigator.onLine) online();
  // An installed app can stay open for days, and the channel list changes daily.
  const opened = Date.now();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && navigator.onLine && Date.now() - opened > 12 * 36e5 && idle()) location.reload(); });
}

function notice(text, label, action) {
  const n = $('notice'), [span, button] = n.children;
  n.hidden = !text; span.textContent = text ?? ''; button.hidden = !label; button.textContent = label ?? ''; button.onclick = action ?? null;
}

async function updates() {
  const sw = navigator.serviceWorker;
  let accepted = false;
  sw.addEventListener('controllerchange', () => { if (accepted) location.reload(); });
  try {
    const reg = await sw.register('sw.js');
    // Never reload by itself: someone may be watching.
    const ready = () => { if (reg.waiting && sw.controller) notice('A new version is ready.', 'Update', () => { accepted = true; reg.waiting?.postMessage('update'); }); };
    ready();
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') ready(); }); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  } catch (e) { console.info('Globe TV: no offline copy', e); }
}

function install() {
  const button = $('install');
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return;
  let prompt = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; button.hidden = false; });
  addEventListener('appinstalled', () => { button.hidden = true; prompt = null; });
  // Safari has no install prompt, so show the way through its own menus.
  const safari = /^Apple/.test(navigator.vendor), touch = navigator.maxTouchPoints > 0; // Macs report 0
  if (safari) button.hidden = false;
  button.onclick = async () => {
    if (prompt) { const p = prompt; prompt = null; p.prompt(); await p.userChoice; button.hidden = true; return; }
    const steps = touch ? ['Tap the Share button in your browser.', 'Choose Add to Home Screen. You may need to scroll or tap More.', 'Tap Add.'] : ['In Safari’s menu bar, open the File menu.', 'Choose Add to Dock.', 'Click Add.'];
    $('howsteps').replaceChildren(...steps.map(s => Object.assign(document.createElement('li'), { textContent: s })));
    $('howto').showModal();
  };
}
