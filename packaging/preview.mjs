import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const mount = '/works/test-entry/';
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const sandbox = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<link rel="icon" href="data:,"><title>新宿决战 · 沙盒试玩</title>
<style>html,body,iframe{width:100%;height:100%;margin:0}body{overflow:hidden;background:#0a0a0c}iframe{display:block;border:0}</style>
<iframe title="新宿决战" sandbox="allow-scripts" allow="gamepad *" src="${mount}"></iframe></html>`;

try {
  await readFile(resolve(dist, 'index.html'));
} catch {
  console.error('Production files are missing. Run npm run build from the project folder first.');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
  if (pathname === '/') {
    response.writeHead(302, { Location: mount }).end();
    return;
  }
  if (pathname === '/sandbox/' || pathname === '/sandbox') {
    response.writeHead(200, { 'Content-Type': mime['.html'] }).end(sandbox);
    return;
  }
  if (!pathname.startsWith(mount)) {
    response.writeHead(pathname === '/favicon.ico' ? 204 : 404).end();
    return;
  }
  const file = resolve(dist, pathname.slice(mount.length) || 'index.html');
  const type = mime[extname(file)];
  if (!file.startsWith(dist + sep) || !type) {
    response.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(file);
    response.writeHead(200, { 'Content-Type': type }).end(data);
  } catch {
    response.writeHead(404).end();
  }
});

server.once('error', error => {
  if (error.code !== 'EADDRINUSE') throw error;
  server.listen(0, '127.0.0.1');
});
server.once('listening', () => {
  const url = `http://127.0.0.1:${server.address().port}`;
  console.log(`Play:    ${url}/\nSandbox: ${url}/sandbox/\nPress Ctrl+C to stop.`);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url + '/'], { stdio: 'ignore', windowsHide: true });
    browser.on('error', () => console.log('Open the Play link above in your browser.'));
    browser.unref();
  }
});
server.listen(4173, '127.0.0.1');
