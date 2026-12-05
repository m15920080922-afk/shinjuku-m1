const { app, BrowserWindow, dialog, ipcMain, Menu, session } = require('electron');
const http = require('node:http');
const fs = require('node:fs/promises');
const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const path = require('node:path');

const game = path.join(__dirname, 'dist');
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.glb': 'model/gltf-binary',
};
let server, window, contentSecurityPolicy;

async function serve(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  let file;
  try {
    const name = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    file = name === '/' ? path.join(game, 'index.html') : path.resolve(game, '.' + name);
  } catch {
    res.writeHead(400).end();
    return;
  }
  const type = mime[path.extname(file)];
  if (!file.startsWith(game + path.sep) || !type) {
    res.writeHead(404).end();
    return;
  }

  try {
    const data = await fs.readFile(file);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': contentSecurityPolicy,
    }).end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
}

async function start() {
  const html = (await fs.readFile(path.join(game, 'index.html'), 'utf8')).replace(/\r\n?/g, '\n');
  const inlineHashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, code]) =>
    `'sha256-${createHash('sha256').update(code).digest('base64')}'`);
  contentSecurityPolicy = `default-src 'self'; script-src 'self' ${inlineHashes.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'`;
  server = http.createServer(serve);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}/`;
  // The local HTTP origin changes on each launch, so also keep bindings under userData.
  const settingsDir = app.getPath('userData');
  const bindingsFile = path.join(settingsDir, 'shinjuku_keybinds_v1.json');
  ipcMain.on('keybinds:load', event => {
    let saved = null;
    if (event.senderFrame?.url === url) {
      try { saved = readFileSync(bindingsFile, 'utf8'); }
      catch { /* First launch or unavailable settings. */ }
    }
    event.returnValue = saved;
  });
  ipcMain.on('keybinds:save', (event, json) => {
    if (event.senderFrame?.url !== url || typeof json !== 'string' || Buffer.byteLength(json) > 4096) {
      event.returnValue = false;
      return;
    }
    try {
      mkdirSync(settingsDir, { recursive: true });
      writeFileSync(bindingsFile + '.tmp', json);
      renameSync(bindingsFile + '.tmp', bindingsFile);
      event.returnValue = true;
    } catch { event.returnValue = false; }
  });
  const local = target => target.startsWith(url) || target.startsWith('blob:' + url) || target.startsWith('data:');
  const gameSession = session.fromPartition('shinjuku');
  gameSession.webRequest.onBeforeRequest((request, respond) => respond({ cancel: !local(request.url) }));
  gameSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));

  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    title: '人外魔境 · 新宿决战', width: 1440, height: 900, minWidth: 800, minHeight: 500,
    backgroundColor: '#07080b', show: false,
    webPreferences: { session: gameSession, preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => { window = null; });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, target) => {
    if (!target.startsWith(url)) event.preventDefault();
  });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.key !== 'F11' || input.type !== 'keyDown' || input.isAutoRepeat) return;
    event.preventDefault();
    window?.setFullScreen(!window.isFullScreen());
  });
  await window.loadURL(url);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    server?.close();
    server?.closeAllConnections();
  });
  app.whenReady().then(start).catch(error => {
    dialog.showErrorBox('新宿决战无法启动', `请完整解压后再启动游戏。\n\n${error.message}`);
    app.quit();
  });
}
