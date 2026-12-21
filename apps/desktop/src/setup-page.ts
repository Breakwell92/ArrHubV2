// The first-run window: use a server that is already running, or install one on this computer, then
// optionally hand over to the web UI's own screens for an existing qBittorrent and the *arr import.
// One self-contained page, loaded as a data: URL, talking to the main process through
// window.arrhub (preload.cts). Everything else, including settings, is the server's web UI.

const style = `
  :root { color-scheme: light dark; --muted: #6b7280; --accent: #2563eb; --border: #d4d4d8; --bad: #dc2626; --good: #16a34a; }
  @media (prefers-color-scheme: dark) { :root { --border: #3f3f46; --muted: #a1a1aa; } body { background: #18181b; color: #f4f4f5; } }
  * { box-sizing: border-box; }
  body { font: 14px/1.5 system-ui, sans-serif; margin: 0; padding: 32px; }
  main { max-width: 520px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 0 0 8px; }
  p { margin: 0 0 12px; }
  .muted { color: var(--muted); }
  .card { border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin: 16px 0; }
  button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: inherit; cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button:disabled { opacity: .5; cursor: default; }
  input { font: inherit; width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: transparent; color: inherit; margin-bottom: 8px; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .message { white-space: pre-wrap; margin-top: 8px; }
  .bad { color: var(--bad); } .good { color: var(--good); }
  ul { padding-left: 18px; margin: 0 0 8px; }
  [hidden] { display: none !important; }
`;

const body = `
<main>
  <h1>Set up ArrHub</h1>
  <p class="muted">This app is a window onto an ArrHub server. Choose where that server runs.</p>

  <section id="choose">
    <div class="card">
      <h2>Use a server that's already running</h2>
      <p class="muted">On this computer or another one, such as a home server.</p>
      <button id="choose-remote" class="primary">Use a server</button>
    </div>
    <div class="card">
      <h2>Install ArrHub on this computer</h2>
      <p id="install-summary" class="muted"></p>
      <button id="choose-install" class="primary">Install</button>
    </div>
  </section>

  <section id="remote" hidden>
    <div class="card">
      <h2>Server address</h2>
      <input id="url" type="url" spellcheck="false" autocomplete="off">
      <div class="row">
        <button id="check" class="primary">Connect</button>
        <button class="back">Back</button>
      </div>
      <p id="remote-message" class="message"></p>
    </div>
  </section>

  <section id="install" hidden>
    <div class="card">
      <h2>Install ArrHub on this computer</h2>
      <div id="install-steps"></div>
      <div id="media" hidden>
        <p>Folders ArrHub may put films and series in. Use test folders, not your real library, while trying it out. You can add more later by running the installer again.</p>
        <ul id="media-list"></ul>
        <p><button id="add-media">Add a folder…</button></p>
      </div>
      <div class="row">
        <button id="start-install" class="primary">Install</button>
        <button class="back">Back</button>
      </div>
      <p id="install-message" class="message"></p>
    </div>
  </section>

  <section id="adopt" hidden>
    <p class="good" id="ready"></p>
    <div class="card">
      <h2>Already use qBittorrent, Radarr or Sonarr?</h2>
      <p class="muted">ArrHub can use the qBittorrent you have, and copy your films, series and indexers from Radarr, Sonarr and Prowlarr. The import only reads from them and changes nothing there.</p>
      <div class="row">
        <button data-page="downloadClient">Connect qBittorrent</button>
        <button data-page="arrImport">Import from Radarr, Sonarr and Prowlarr</button>
      </div>
    </div>
    <button data-page="home" class="primary">Open ArrHub</button>
  </section>
</main>`;

const script = `
const api = window.arrhub;
const $ = (id) => document.getElementById(id);
const show = (id) => { for (const s of document.querySelectorAll('section')) s.hidden = s.id !== id; };
const say = (el, text, kind) => { el.textContent = text; el.className = 'message ' + (kind || ''); };
const busy = (on, ...buttons) => { for (const b of buttons) b.disabled = on; };
const stepNames = { finding: 'Finding the latest release', downloading: 'Downloading', unpacking: 'Unpacking', installing: 'Installing', done: 'Done' };
const media = [];
let info;

const ready = (url) => { $('ready').textContent = 'ArrHub is ready at ' + url + '.'; show('adopt'); };

(async () => {
  info = await api.info();
  $('url').value = info.serverUrl || info.defaultUrl;
  if (info.install.supported) {
    $('install-summary').textContent = info.install.kind === 'process'
      ? 'Downloads the latest release from GitHub, checks it, and runs it for you while this app is open. No administrator rights needed.'
      : 'Downloads the latest release from GitHub, checks it, and installs it as a service that runs on its own. Asks for the administrator password.';
    if (info.install.kind === 'linux-service') $('media').hidden = false;
  } else {
    $('install-summary').textContent = info.install.reason;
    $('choose-install').disabled = true;
  }
})();

$('choose-remote').onclick = () => { show('remote'); $('url').focus(); };
$('choose-install').onclick = () => show('install');
for (const b of document.querySelectorAll('.back')) b.onclick = () => show('choose');

$('check').onclick = async () => {
  busy(true, $('check'));
  say($('remote-message'), 'Checking…');
  const result = await api.useServer($('url').value);
  busy(false, $('check'));
  if (result.ok) ready(result.url);
  else say($('remote-message'), result.message, 'bad');
};
$('url').onkeydown = (e) => { if (e.key === 'Enter') $('check').click(); };

$('add-media').onclick = async () => {
  const folder = await api.pickFolder();
  if (!folder || media.includes(folder)) return;
  media.push(folder);
  const li = document.createElement('li');
  li.textContent = folder;
  $('media-list').append(li);
};

api.onProgress((p) => {
  const name = stepNames[p.step] || p.step;
  say($('install-message'), p.percent === undefined ? name + '…' : name + '… ' + p.percent + '%');
});
$('start-install').onclick = async () => {
  busy(true, $('start-install'), $('add-media'), ...document.querySelectorAll('.back'));
  const result = await api.install({ mediaFolders: media });
  busy(false, $('start-install'), $('add-media'), ...document.querySelectorAll('.back'));
  if (result.ok) ready(result.url);
  else say($('install-message'), result.message, 'bad');
};

for (const b of document.querySelectorAll('[data-page]')) b.onclick = () => api.finish(b.dataset.page);
`;

const csp = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

export const setupPageHtml = () => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Set up ArrHub</title>
<style>${style}</style>
</head>
<body>${body}
<script>${script}</script>
</body>
</html>`;

/** Shown in the main window when the server doesn't answer. It tries again on its own. */
export const unreachablePageHtml = (serverUrl: string, retrySeconds = 5) => {
  const safe = serverUrl.replace(/[&<>"']/g, (char) => `&#${String(char.charCodeAt(0))};`);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta http-equiv="refresh" content="${String(retrySeconds)};url=${safe}">
<title>ArrHub isn't answering</title>
<style>${style}</style>
</head>
<body><main>
  <h1>ArrHub isn't answering</h1>
  <p>Nothing answers at <code>${safe}</code>. Trying again every ${String(retrySeconds)} seconds.</p>
  <p class="muted">If the server runs on this computer, start it from the tray icon. To use another server, choose Change server in the tray icon's menu.</p>
</main></body>
</html>`;
};
