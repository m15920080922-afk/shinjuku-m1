const assert = require('node:assert/strict');
const { stat } = require('node:fs/promises');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');

const artifact = resolve(__dirname, '../../release/shinjuku-m1-standalone.html');
const url = pathToFileURL(artifact).href;

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROME, args: ['--enable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const external = [];
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const target = request.url();
      if (target !== url && !/^(?:blob|data):/.test(target)) external.push(target);
    });
    await page.goto(url);
    await page.waitForFunction(() => document.body.dataset.boot === 'ready' && !document.querySelector('#start').disabled);
    assert.equal(await page.locator('#start').textContent(), '迎战');
    assert.equal(await page.locator('#boot-fill').evaluate(el => el.style.width), '100%');
    assert.ok(await page.locator('#cover').isVisible());
    assert.ok(await page.locator('#arena').evaluate(canvas => canvas.width > 300 && Boolean(canvas.getContext('webgl2'))));
    assert.equal(await page.locator('script[src], link[rel="stylesheet"]').count(), 0);
    await page.locator('#start').click();
    await page.waitForFunction(() => document.body.dataset.state === 'COMBAT');
    assert.ok(await page.locator('#player-meter').isVisible());

    const decoded = await page.evaluate(async () => {
      const bank = window.__SHINJUKU_ASSETS__;
      const context = new OfflineAudioContext(1, 1, 44100);
      const audio = [];
      for (const [name, encoded] of Object.entries(bank.audio)) {
        const buffer = await context.decodeAudioData(Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
        if (buffer.duration <= 0) throw new Error(`Empty audio: ${name}`);
        audio.push(name);
      }
      const cg = {};
      for (const name of ['victoryCG', 'defeatCG', 'chapterSukunaCG']) {
        const image = new Image();
        image.src = bank.images[name];
        await image.decode();
        cg[name] = [image.naturalWidth, image.naturalHeight];
      }
      return { audio, cg };
    });
    assert.ok(decoded.audio.includes('bgm_rainie_dj.mp3') && decoded.audio.includes('sfx_gojo_swing'));
    assert.ok(Object.values(decoded.cg).every(([width, height]) => width > 0 && height > 0));
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ url, boot: 100, combat: true, audio: decoded.audio.length, cg: decoded.cg,
      bytes: (await stat(artifact)).size, external, errors }));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
