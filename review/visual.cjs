const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');
const path = require('node:path');
const fs = require('node:fs');

const measure = (page, duration) => page.evaluate(ms => new Promise(resolve => {
  const start = performance.now();
  let previous = start;
  const times = [];
  function count(now) {
    times.push(now - previous);
    previous = now;
    if (now - start >= ms) {
      times.shift();
      const sorted = [...times].sort((a, b) => a - b);
      resolve({ fps: times.length * 1000 / times.reduce((a, b) => a + b, 0), p95FrameMs: sorted[Math.floor(.95 * sorted.length)], sampleMs: now - start });
    } else requestAnimationFrame(count);
  }
  requestAnimationFrame(count);
}), duration);

(async () => {
  const profile = fs.mkdtempSync(path.join(__dirname, '../node_modules/.qa-chromium-'));
  const browser = await chromium.launchPersistentContext(profile, { executablePath: process.env.QA_CHROME, args: ['--enable-gpu', '--use-angle=d3d11'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  try {
    const page = browser.pages()[0];
    page.on('pageerror', error => console.error('PAGE', error));
    page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') console.log(message.type(), message.text()); });
    await page.goto('http://127.0.0.1:5417/');
    await page.waitForFunction(() => !document.querySelector('#start').disabled && Boolean(document.querySelector('canvas').width >= 1400));
    await page.evaluate(async () => {
      const entry = [...document.scripts].find(script => new URL(script.src || location.href).pathname === '/src/main.js');
      window.session = await (await import(entry.src)).game;
    });
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(__dirname, '01-title.png') });
    const renderer = await page.evaluate(() => {
      const gl = session.world.renderer.getContext();
      const extension = gl.getExtension('WEBGL_debug_renderer_info');
      return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'unavailable';
    });
    await page.locator('#start').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
    await page.evaluate(() => { session.boss.decisionIn = 99; });
    const baseline = await measure(page, 2300);
    await page.screenshot({ path: path.join(__dirname, '02-combat.png') });
    await page.keyboard.press('Q');
    await page.waitForFunction(() => session.player.blue && session.player.machine.action === 'IDLE');
    const take = measure(page, 4700);
    await page.keyboard.press('2');
    await page.waitForTimeout(290);
    await page.keyboard.press('E');
    await page.waitForTimeout(1400);
    await page.keyboard.press('1');
    const active = await take;
    fs.writeFileSync(path.join(__dirname, 'performance.json'), JSON.stringify({ renderer, viewport: [1440, 900], deviceScaleFactor: 1, baseline, active }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
