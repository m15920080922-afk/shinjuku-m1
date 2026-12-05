const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');
const fs = require('node:fs');
const path = require('node:path');

const url = 'http://127.0.0.1:5418/';
const viewport = { width: 1440, height: 900 };
const root = path.resolve(__dirname, '../..');
const profile = () => fs.mkdtempSync(path.join(root, 'node_modules/.qa-m2-'));

async function open() {
  return chromium.launchPersistentContext(profile(), {
    executablePath: process.env.QA_CHROME, args: ['--enable-gpu', '--use-angle=d3d11'], viewport,
  });
}

async function load(page, errors, outside = []) {
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
  page.on('console', message => {
    if (message.type() === 'error' || /WebGL.*(?:INVALID|error)|Shader Error/i.test(message.text())) {
      errors.push(message.text());
      console.error(message.text());
    }
  });
  page.on('request', request => { if (!request.url().startsWith(url) && !request.url().startsWith('data:')) outside.push(request.url()); });
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#arena').width > 300 && !document.querySelector('#start').disabled);
  await page.evaluate(async () => {
    const entry = [...document.scripts].find(script => new URL(script.src || location.href).pathname === '/src/main.js');
    window.session = await (await import(entry.src)).game;
  });
}

const snap = (page, name) => page.screenshot({ path: path.join(__dirname, `${name}.png`) });
const when = (page, state) => page.waitForFunction(state => session.domain.state === state, state, { timeout: 32000 });
const omitVoice = (page, name) => page.route('**/assets/audio-part2.js', async route => {
  const response = await route.fetch();
  await route.fulfill({ status: response.status(), contentType: 'application/javascript', body: `${await response.text()}\ndelete window.__SHINJUKU_ASSETS__.audio[${JSON.stringify(name)}];` });
});
async function start(page) {
  await page.locator('#start').click();
  await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
}

module.exports = { open, load, snap, when, start, url, root, viewport, omitVoice };
