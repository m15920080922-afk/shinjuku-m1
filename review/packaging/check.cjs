const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { _electron } = require(process.env.QA_PLAYWRIGHT || 'playwright');

(async () => {
  const exe = path.resolve(process.argv[2]);
  const dist = path.join(path.dirname(exe), 'resources', 'app', 'dist');
  const files = fs.readdirSync(dist, { recursive: true, withFileTypes: true }).filter(file => file.isFile());
  assert.ok(files.every(file => /\.(?:html|css|js)$/.test(file.name)));
  const env = { ...process.env, PATH: path.join(process.env.SystemRoot, 'System32') };
  delete env.ELECTRON_RUN_AS_NODE;
  const launch = () => _electron.launch({
    executablePath: exe,
    args: ['--user-data-dir=' + path.join(path.dirname(path.dirname(exe)), 'test profile')],
    cwd: process.env.SystemRoot, env,
  });
  const app = await launch();
  let port;
  try {
    const page = await app.firstWindow();
    const errors = [], outside = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', request => {
      if (!/^((blob:)?http:\/\/127\.0\.0\.1:|data:)/.test(request.url())) outside.push(request.url());
    });
    await page.waitForFunction(() => !document.querySelector('#practice').disabled);
    port = Number(new URL(page.url()).port);
    const runtime = await app.evaluate(({app}) => ({ name: app.name, version: process.versions.electron, browser: process.versions.chrome, packaged: app.isPackaged }));
    assert.ok(runtime.packaged && runtime.name === '人外魔境 · 新宿决战');
    assert.equal(await page.evaluate(() => typeof require), 'undefined');
    const media = await page.evaluate(async () => {
      const { audio, draco, models } = window.__SHINJUKU_ASSETS__;
      const offline = new OfflineAudioContext(1, 44100, 44100);
      const decode = name => offline.decodeAudioData(Uint8Array.from(atob(audio[name]), char => char.charCodeAt(0)).buffer);
      const decoded = await decode('vo_purple_chant.mp3');
      const voice = await decode('vo_sukuna_realize.mp3');
      return { seconds: decoded.duration, realizationSeconds:voice.duration, dracoJs:draco.includes('DracoDecoderModule'), shrine:!!models.shrine };
    });
    assert.ok(media.seconds > 6.8 && media.seconds < 7 && media.dracoJs && media.shrine);
    assert.ok(media.realizationSeconds > 6.2 && media.realizationSeconds < 6.4);
    const preset = page.locator('#cover [data-render-quality]');
    const resolution = () => page.locator('#arena').evaluate(canvas => [canvas.width, canvas.height]);
    assert.equal(await preset.inputValue(), 'auto');
    await preset.selectOption('original');
    await page.locator('#arena[data-render-profile="original"]').waitFor();
    const original = await resolution();
    await preset.selectOption('fast');
    await page.locator('#arena[data-render-profile="fast"]').waitFor();
    const fast = await resolution();
    assert.ok(fast[0] * fast[1] < original[0] * original[1] * .65);
    assert.equal(await page.locator('#debug-badge').isVisible(), false);
    await page.keyboard.press('Shift+Digit9');
    await page.locator('#practice').click();
    await page.waitForFunction(() => document.body.dataset.state === 'COMBAT');
    await page.waitForTimeout(375);
    assert.equal(await page.locator('#player-hp').textContent(), '1800 / 1800');
    assert.equal(await page.locator('#boss-hp').textContent(), '2600 / 2600');
    await page.keyboard.press('Escape');
    await page.locator('#pause-controls').click();
    await page.locator('#key-red').click();
    await page.locator('#key-red').click({button:'right'});
    assert.equal(await page.locator('#key-red').textContent(), '鼠标右键');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#pause-menu [data-render-quality]').inputValue(), 'fast');
    await page.locator('#resume-fight').click();
    await page.waitForFunction(() => document.body.dataset.state === 'COMBAT');
    await page.keyboard.press('8');
    await page.waitForFunction(() => document.querySelector('#finale-status strong').textContent.includes('[Q]'));
    await page.keyboard.press('q');
    await page.waitForFunction(() => document.querySelector('#finale-status').dataset.ready === 'true');
    assert.match(await page.locator('#narration').textContent(), /\[右键\]/);
    await page.locator('#arena').click({button:'right',position:{x:500,y:350}});
    await page.waitForFunction(() => document.body.dataset.state === 'GAMEOVER', null, { timeout: 30000 });
    assert.equal(await page.locator('#result').textContent(), '也就是说，是五条悟赢了');
    assert.equal(await page.locator('#result-title').textContent(), '返回主菜单');
    await page.locator('#restart').click();
    await page.waitForFunction(() => document.body.dataset.state === 'COMBAT');
    assert.equal(await page.locator('#boss-hp').textContent(), '2600 / 2600');
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    console.log(JSON.stringify({ runtime, port, media, resolution: {original, fast}, outsideRequests: outside.length, errors: errors.length, wonAndRestarted: true }, null, 2));
  } finally { await app.close(); }
  await assert.rejects(fetch('http://127.0.0.1:' + port + '/'));
  console.log('Closing the desktop window shuts down its local server.');
  const reopened = await launch();
  try {
    const page = await reopened.firstWindow();
    await page.locator('#title-controls').click();
    assert.equal(await page.locator('#key-red').textContent(), '鼠标右键');
    console.log(`Keybind survived app restart (${port} → ${new URL(page.url()).port}).`);
  } finally { await reopened.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
