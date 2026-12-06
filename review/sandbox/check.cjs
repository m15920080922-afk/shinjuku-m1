const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');
const { peakSec, durationSec } = require('../../src/audio/purple-timing.json');
const phaseBars = require('./phase-bars.cjs');

const dist = path.resolve(process.env.QA_DIST || path.resolve(__dirname, '../../dist'));
const mount = '/sandbox/test/dist/';
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
const missing = [];
const resultShots = path.resolve(process.env.QA_RESULT_SHOTS || path.join(__dirname, 'results-cg'));
const server = http.createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname === '/') {
    const child = `http://127.0.0.1:${server.address().port}${mount}index.html`;
    response.writeHead(200, { 'Content-Type': mime['.html'] });
    response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>html,body,iframe{display:block;width:100%;height:100%;border:0;margin:0}</style><iframe sandbox="allow-scripts" src="${child}"></iframe>`);
    return;
  }
  const file = path.resolve(dist, pathname.slice(mount.length));
  const contentType = mime[path.extname(file)];
  if (!pathname.startsWith(mount) || !file.startsWith(dist + path.sep) || !contentType) {
    missing.push(pathname);
    return response.writeHead(404).end();
  }
  try {
    const data = await fs.readFile(file);
    response.writeHead(200, { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff' }).end(data);
  } catch { missing.push(pathname); response.writeHead(404).end(); }
});

async function exposeGame(page) {
  await page.route('**/assets/index-*.js', async route => {
    const response = await route.fetch();
    const source = await response.text();
    const entry = /([\w$]+)\(\)\}\)\(\);\s*$/;
    assert.match(source, entry);
    await route.fulfill({ response, body: source.replace(entry, 'window.__sandboxGame=$1()})();') });
  });
}

async function fit(frame, selectors) {
  const boxes = await frame.evaluate(selectors => selectors.map(selector => {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    return { selector, x, y, width, height, viewport: [innerWidth, innerHeight] };
  }), selectors);
  for (const { selector, x, y, width, height, viewport } of boxes) {
    assert.ok(width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= viewport[0] + 1 && y + height <= viewport[1] + 1,
      `${selector} outside viewport: ${JSON.stringify({ x, y, width, height, viewport })}`);
  }
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    assert.ok(a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1,
      `${a.selector} overlaps ${b.selector}`);
  }
}

async function checkGamepad(browser, url, mode, width, height) {
  const mobile = mode === 'mobile';
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile });
  const errors = [], requests = new Set();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => {
    if (!response.url().startsWith('http')) return;
    if (response.status() !== 200 || response.headers()['access-control-allow-origin']) errors.push(response.url());
    requests.add(response.url());
  });
  await page.addInitScript(mode => {
    window.padProbe = { polls: 0, rumble: [], resets: 0, transports: [] };
    const fetch = window.fetch, open = XMLHttpRequest.prototype.open;
    window.fetch = (...args) => { padProbe.transports.push('fetch'); return fetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { padProbe.transports.push('xhr'); return open.apply(this, args); };
    window.mockPad = {
      index: 0, connected: false, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })),
      vibrationActuator: {
        playEffect(type, effect) { padProbe.rumble.push([type, effect]); return Promise.resolve(); },
        reset() { padProbe.resets++; return Promise.resolve(); },
      },
    };
    Object.defineProperty(navigator, 'getGamepads', {
      value() {
        padProbe.polls++;
        if (mode === 'denied') throw new DOMException('Gamepad permission denied', 'SecurityError');
        return [mockPad.connected ? mockPad : null];
      },
    });
  }, mode);
  try {
    await exposeGame(page);
    await page.goto(url);
    const child = page.locator('iframe');
    assert.equal(await child.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await child.getAttribute('allow'), null);
    const frame = page.frames().find(candidate => candidate.parentFrame());
    await frame.evaluate(async () => {
      window.game = await window.__sandboxGame;
      window.pollPad = (stamp = performance.now()) => game.gamepad.update(stamp, 1 / 60);
      window.padButton = (index, value) => {
        mockPad.buttons[index] = { value, pressed: value === 1 };
      };
      window.tapPad = (index, value = 1) => {
        padButton(index, value); pollPad();
        padButton(index, 0); pollPad();
      };
    });
    const ready = () => frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning);
    const tap = selector => frame.locator(selector)[mobile ? 'tap' : 'click']();
    assert.equal(await frame.locator('[data-bind-action]').count(), 14);
    if (mode === 'desktop') {
      const settings = await frame.evaluate(() => {
        const selected = () => document.querySelector('[data-key-device][aria-pressed=true]').dataset.keyDevice;
        const connection = connected => {
          mockPad.connected = connected;
          dispatchEvent(Object.assign(new Event(connected ? 'gamepadconnected' : 'gamepaddisconnected'), { gamepad: mockPad }));
        };
        game.keybindPanel.open();
        const initial = selected();
        connection(true);
        const detected = selected();
        const activatedByInput = game.gamepad.active;
        document.getElementById('pad-key-blue').focus();
        tapPad(2);
        tapPad(7, .65);
        const swaps = ['blue', 'red'].map(action => document.getElementById(`pad-key-${action}`).textContent);
        const keyboardBlue = game.keybinds.getCode('blue');
        document.querySelector('[data-key-device=keyboard]').click();
        connection(false);
        connection(true);
        const manuallyKept = selected();
        game.keybindPanel.close();
        game.keybindPanel.open();
        const reopened = selected();
        document.getElementById('reset-key-guide').click();
        const reset = document.getElementById('pad-key-blue').textContent;
        game.keybindPanel.close();
        connection(false);
        return { initial, detected, activatedByInput, swaps, keyboardBlue, manuallyKept, reopened, reset };
      });
      assert.deepEqual(settings, { initial: 'keyboard', detected: 'gamepad', activatedByInput: false, swaps: ['RT', 'RB'],
        keyboardBlue: 'KeyQ', manuallyKept: 'keyboard', reopened: 'gamepad', reset: 'RB' });
      const menu = await frame.evaluate(() => {
        mockPad.connected = true;
        window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: mockPad }));
        padButton(16, 1); pollPad();
        const guideIgnored = !game.gamepad.active;
        tapPad(13);
        const first = document.activeElement.id;
        const confirm = document.querySelector('#cover [data-key-label=confirm]').textContent;
        tapPad(13);
        const next = document.activeElement.id;
        tapPad(2);
        const opened = game.skillGuide.open;
        tapPad(0);
        const closed = !game.skillGuide.open;
        document.getElementById('start').focus();
        tapPad(2);
        return { guideIgnored, first, next, opened, closed, confirm };
      });
      assert.deepEqual(menu, { guideIgnored: true, first: 'start', next: 'title-skills', opened: true, closed: true, confirm: 'X' });
      await frame.locator('#gamepad-status').waitFor();
      await frame.locator('#cover .gamepad-menu-hint').waitFor({ state: 'hidden' });
    } else {
      await frame.evaluate(() => { mockPad.connected = true; padButton(2, 1); });
      await tap('#start');
    }
    await ready();
    if (mode === 'desktop') {
      assert.deepEqual(await frame.evaluate(() => [
        '#movement-keys', '[data-key-label=toggleLock]', '[data-key-label=melee]', '#dash-chip kbd',
        '#blue-chip kbd', '#red-chip kbd', '#purple-keys', '#domain-chip kbd',
        '#simple-chip kbd', '#repair-chip kbd', '#rct-chip kbd', '#domain-react kbd', '#skill-guide [data-purple-keys]',
      ].map(selector => document.querySelector(selector).textContent)), [
        'LS', 'RS', 'X', 'A', 'RB', 'RT', 'Y', 'B', 'LB', 'LT', '十字键↑', '[B]', 'Y / RB+RT',
      ]);
      const remap = await frame.evaluate(() => {
        const { gamepadBindings, hud } = game;
        const actions = [];
        const perform = game.performAction;
        gamepadBindings.bind('blue', 7);
        gamepadBindings.bind('simpleDomain', 10);
        hud.updateKeyLabels();
        game.performAction = (action, _stamp, comboWindow) => actions.push([action, comboWindow]);
        try {
          tapPad(7, .65);
          tapPad(5);
          padButton(10, 1); pollPad();
          const held = game.isHeld('simpleDomain');
          padButton(10, 0); pollPad();
          return [actions, held, game.isHeld('simpleDomain'), document.querySelector('#skill-guide [data-purple-keys]').textContent];
        } finally {
          game.performAction = perform;
          gamepadBindings.reset();
          hud.updateKeyLabels();
        }
      });
      assert.deepEqual(remap, [[['blue', 120], ['red', 120]], true, false, 'Y / RT+RB']);
    }
    if (mobile) {
      await fit(frame, ['#touch-stick', '#touch-pause', ...await frame.locator('[data-touch-action]').evaluateAll(nodes =>
        nodes.map(node => `[data-touch-action="${node.dataset.touchAction}"]`))]);
      const charges = await frame.evaluate(() => { game.player.hp -= 400; return game.player.rctCharges; });
      await tap('[data-touch-action=rct]');
      assert.equal(await frame.evaluate(() => game.player.rctCharges), charges - 1);
      assert.equal(await frame.evaluate(() => padProbe.polls), 0);
    } else if (mode === 'compact') {
      assert.equal(await frame.evaluate(() => padProbe.polls), 0);
    } else if (mode === 'denied') {
      await frame.evaluate(() => { game.practice = true; game.player.hp -= 400; });
      await page.keyboard.press('c');
      await frame.waitForFunction(() => game.player.rctCharges === 1);
      await frame.locator('#arena').click();
      await frame.waitForFunction(() => game.player.machine.action === 'ATTACK_1');
      assert.deepEqual(await frame.evaluate(() => [padProbe.polls, game.gamepad.unavailable]), [1, true]);
    } else {
      const input = await frame.evaluate(() => {
        const g = game, { player, boss, domain, camera } = g;
        g.practice = true;
        const fresh = () => {
          g.resetBattle();
          g.gamepad.stopHaptics();
          padProbe.rumble.length = 0;
        };
        const result = {};
        fresh();
        const position = player.position.clone();
        mockPad.axes[1] = -.9; pollPad();
        for (let i = 0; i < 4; i++) g.step(1 / 60);
        result.moves = position.distanceTo(player.position) > .3;
        mockPad.axes.fill(0);
        domain.enter('BURNOUT'); player.burnoutTimer = 5;
        mockPad.axes[0] = .8; padButton(4, 1); pollPad(); domain.guarded(1 / 60);
        result.lb = [domain.guard, g.gamepad.moveX, g.isHeld('simpleDomain')];
        padButton(4, 0); mockPad.axes.fill(0); pollPad(); domain.guarded(1 / 60);
        result.lb.push(domain.guard);
        fresh();
        tapPad(11); const yaw = camera.forward.clone();
        mockPad.axes[2] = .9; pollPad();
        result.camera = !camera.locked && yaw.distanceTo(camera.forward) > .02;
        const free = camera.forward.clone();
        mockPad.axes[2] = .12; pollPad();
        result.noDrift = free.equals(camera.forward);
        mockPad.axes.fill(0);
        fresh();
        const sequence = [];
        for (const [index, cut] of [[2, 9], [2, 11], [2, 0]]) {
          tapPad(index); g.step(1 / 60); sequence.push(player.machine.action);
          player.machine.frame = cut;
          player.machine.refreshPhase();
        }
        result.melee = sequence;
        fresh(); tapPad(0); g.step(1 / 60);
        result.dash = [player.machine.action, padProbe.rumble.at(-1)];
        fresh(); tapPad(5); g.step(1 / 60);
        result.blue = player.machine.action;
        fresh(); tapPad(7, .45); g.step(1 / 60);
        result.redBelow = player.machine.action;
        tapPad(7, .46); for (let i = 0; i < 12; i++) g.step(1 / 60);
        result.red = [player.machine.action, padProbe.rumble.at(-1)];
        fresh(); tapPad(3); result.y = player.machine.action;
        result.combo = [116, 124].map(gap => {
          fresh();
          const stamp = performance.now();
          padButton(5, 1); pollPad(stamp); g.step(1 / 60);
          padButton(7, .65); pollPad(stamp + gap);
          const action = player.machine.action;
          padButton(5, 0); padButton(7, 0); pollPad();
          return action;
        });
        fresh(); domain.react(1); tapPad(1);
        result.domain = [domain.mode, domain.perfectReact, padProbe.rumble.at(-1)];
        g.gamepad.stopHaptics();
        domain.advanceRealtime(3);
        result.perfectReact = padProbe.rumble.at(-1);
        fresh(); domain.enter('SHRINE_OPEN'); domain.round = 2; domain.elapsed = 1.99;
        tapPad(1); const held = domain.state;
        domain.elapsed = 2; tapPad(1);
        result.reopen = [held, domain.state, domain.forcedCounter];
        fresh(); domain.enter('BURNOUT'); player.burnoutTimer = 5;
        tapPad(6, .55); const notRepaired = domain.brainDamage;
        tapPad(6, .56);
        result.repair = [notRepaired, domain.brainDamage, player.burnoutTimer];
        fresh(); player.hp -= 400; tapPad(12);
        result.heal = [player.rctCharges, padProbe.rumble.at(-1)];
        fresh();
        player.machine.start('ATTACK_1');
        player.receive(34, player.position.clone().set(1, 0, 0), false, 'melee');
        result.hit = padProbe.rumble.at(-1);
        fresh(); boss.position.copy(player.position).z -= .9;
        const rng = Math.random; Math.random = () => 0;
        try { boss.receive(34, player.position.clone().set(1, 0, 0), .12, 'punch'); }
        finally { Math.random = rng; }
        result.parry = padProbe.rumble.at(-1);
        const bgm = g.audio.bgmEnabled;
        tapPad(8); const changed = g.audio.bgmEnabled !== bgm; tapPad(8);
        result.bgm = changed && g.audio.bgmEnabled === bgm;
        g.resetBattle();
        return result;
      });
      const effect = (strongMagnitude, weakMagnitude, duration) => ['dual-rumble', { strongMagnitude, weakMagnitude, duration }];
      assert.deepEqual(input, {
        moves: true, lb: [true, .8, true, false], camera: true, noDrift: true,
        melee: ['ATTACK_1','ATTACK_2','ATTACK_3'], dash: ['DASH', effect(.60,.45,135)],
        blue: 'BLUE', redBelow: 'IDLE', red: ['RED', effect(.88,.60,210)], y: 'PURPLE',
        combo: ['PURPLE', 'BLUE'], domain: ['dual', true, effect(1,.95,340)],
        perfectReact: effect(.60,.45,135),
        reopen: ['SHRINE_OPEN', 'OPENING', true], repair: [0, 1, 0],
        heal: [1, effect(.25,.15,120)], hit: effect(.30,.35,75), parry: effect(.15,.65,55), bgm: true,
      });
      await frame.evaluate(() => { mockPad.axes[0] = .12; mockPad.axes[1] = .12; window.walkStart = game.player.position.clone(); });
      await page.keyboard.down('w');
      await frame.waitForFunction(() => game.player.position.distanceTo(walkStart) > .45);
      await page.keyboard.up('w');
      assert.equal(await frame.evaluate(() => !game.gamepad.moveX && !game.gamepad.moveY), true);
      assert.equal(await frame.locator('#rct-chip kbd').textContent(), 'C');
      assert.equal(await frame.locator('#purple-keys').textContent(), 'Q+E');
      await frame.evaluate(() => {
        game.gamepad.stopHaptics(); padProbe.rumble.length = 0;
        game.triggerHaptic('ultimate'); game.triggerHaptic('heal');
        window.beforePause = padProbe.resets;
        tapPad(9);
      });
      await frame.locator('#pause-menu').waitFor();
      assert.equal(await frame.locator('#pause-menu [data-key-label=confirm]').textContent(), 'X');
      const stop = await frame.evaluate(() => {
        tapPad(13); const option = document.activeElement.id;
        tapPad(0);
        return [padProbe.rumble.length, padProbe.resets > beforePause, option];
      });
      assert.deepEqual(stop, [1, true, 'pause-controls']);
      await ready();
      const cleanup = await frame.evaluate(() => {
        game.gamepad.stopHaptics();
        game.triggerHaptic('heavy');
        let resets = padProbe.resets;
        dispatchEvent(new Event('blur'));
        const blur = padProbe.resets > resets;
        dispatchEvent(new Event('focus'));
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        resets = padProbe.resets;
        document.dispatchEvent(new Event('visibilitychange'));
        const hide = padProbe.resets > resets;
        delete document.hidden;
        resets = padProbe.resets;
        game.finish(true);
        const finish = padProbe.resets > resets;
        mockPad.connected = false;
        dispatchEvent(Object.assign(new Event('gamepaddisconnected'), { gamepad: mockPad }));
        const unplug = !game.gamepad.active && document.getElementById('gamepad-status').hidden;
        mockPad.connected = true;
        dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: mockPad }));
        const reconnect = !document.getElementById('gamepad-status').hidden;
        return [blur, hide, finish, unplug, reconnect];
      });
      assert.deepEqual(cleanup, [true, true, true, true, true]);
      await frame.evaluate(() => { tapPad(15); tapPad(0); });
      await frame.locator('#cover').waitFor();
      console.log(JSON.stringify({ input, stop, cleanup }));
    }
    assert.equal(await frame.locator('#gamepad-status').isVisible(), mode === 'desktop');
    const status = await frame.evaluate(() => ({
      origin, overflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      transports: padProbe.transports, polls: padProbe.polls,
    }));
    assert.equal(status.origin, 'null');
    assert.deepEqual(status.overflow, [0, 0]);
    assert.deepEqual(status.transports, []);
    assert.deepEqual(errors, []);
    const buildFiles = (await fs.readdir(dist, { recursive: true, withFileTypes: true })).filter(file => file.isFile());
    assert.equal(requests.size, 1 + buildFiles.length);
    if (mode === 'desktop' && width === 1440) {
      // The opaque sandbox has session-only bindings. A normal origin must survive a reload.
      await page.goto(new URL(mount + 'index.html', url).href);
      await page.evaluate(async () => {
        const instance = await window.__sandboxGame;
        instance.keybinds.bind('blue', 'KeyJ');
        instance.gamepadBindings.bind('blue', 7);
      });
      await page.reload();
      assert.deepEqual(await page.evaluate(async () => {
        const instance = await window.__sandboxGame;
        return [instance.keybinds.getCode('blue'), instance.gamepadBindings.getLabel('blue'), instance.gamepadBindings.getLabel('red')];
      }), ['KeyJ', 'RT', 'RB']);
    }
    console.log(JSON.stringify({ mode, width, height, status, errors }));
  } finally {
    await page.close();
  }
}

async function checkResultCG(browser, url, width, height, mobile) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  const requests = new Set();
  const suffix = `${width}x${height}`;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => errors.push(request.url()));
  page.on('response', response => {
    if (!response.url().startsWith('http')) return;
    if (response.status() !== 200 || response.headers()['access-control-allow-origin']) errors.push(response.url());
    requests.add(response.url());
  });
  await page.addInitScript(() => {
    window.transports = [];
    const fetch = window.fetch, open = XMLHttpRequest.prototype.open;
    window.fetch = (...args) => { transports.push('fetch'); return fetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { transports.push('xhr'); return open.apply(this, args); };
    window.overflow = [0, 0];
    const measure = () => {
      if (document.documentElement) {
        overflow[0] = Math.max(overflow[0], document.documentElement.scrollWidth - innerWidth);
        overflow[1] = Math.max(overflow[1], document.documentElement.scrollHeight - innerHeight);
      }
      requestAnimationFrame(measure);
    };
    requestAnimationFrame(measure);
  });
  try {
    await exposeGame(page);
    await page.goto(url);
    assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
    const frame = page.frames().find(candidate => candidate.parentFrame());
    const shot = async name => {
      await frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(resultShots, `${name}-${suffix}.png`) });
    };
    const tap = selector => frame.locator(selector)[mobile ? 'tap' : 'click']();
    const ready = () => frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning && game.audio.music);
    const debug = () => frame.locator('body').press('Shift+Digit9');
    const debugHidden = async () => {
      assert.equal(await frame.locator('#debug-badge').isHidden(), true);
      assert.equal(await frame.locator('#debug-panel').isHidden(), true);
    };
    const debugShown = async () => {
      assert.equal(await frame.locator('#debug-badge').isVisible(), true);
      assert.equal(await frame.locator('#debug-panel').isVisible(), true);
    };
    await frame.evaluate(async () => { window.game = await window.__sandboxGame; });
    await tap('#start');
    await ready();
    const persistentDebug = width !== 1440;
    if (persistentDebug) await debug();
    assert.equal(await frame.evaluate(() => game.debugEnabled), persistentDebug);
    if (!mobile && persistentDebug) await debugShown();
    await frame.evaluate(() => {
      const { player, boss, finale } = game;
      const point = boss.position.clone().lerp(player.position, .46).setY(7.6);
      finale.chant(point);
      finale.state = 'READY';
      player.blackFlashes = 3;
      game.domain.brainDamage = 2;
      game.performAction('red');
    });
    await frame.waitForFunction(() => game.finale.victory && game.victoryRendered);
    await fit(frame, ['#victory-cg', '#result', '#battle-summary', '#restart', '#continue-story', '#result-title']);
    const victory = await frame.evaluate(() => {
      const art = document.getElementById('victory-cg');
      return {
        ratio: Math.abs((art.clientWidth / art.clientHeight) - (art.naturalWidth / art.naturalHeight)),
        height: art.getBoundingClientRect().height, fit: getComputedStyle(art).objectFit,
        canvas: game.world.arena.scorched.group.visible && getComputedStyle(document.getElementById('arena')).visibility === 'visible',
        backdrop: getComputedStyle(document.getElementById('gameover')).backgroundImage,
      };
    });
    assert.ok(victory.ratio < .03 && victory.height <= height * .4 + 1 && victory.fit === 'contain', JSON.stringify(victory));
    assert.ok(victory.canvas && victory.backdrop.includes('rgba(0, 0, 0, 0.16)'));
    assert.equal(await frame.locator('#clear-black').textContent(), '3');
    assert.equal(await frame.locator('#clear-repairs').textContent(), '2');
    await debugHidden();
    await frame.waitForFunction(() => getComputedStyle(document.getElementById('victory-cg')).opacity === '1');
    await shot('victory');
    if (!mobile) {
      await debug();
      await debugShown();
    }
    await tap('#continue-story');
    assert.equal(await frame.locator('#gameover').isHidden(), true);
    await debugHidden();
    await fit(frame, ['#chapter-sukuna-cg', '#chapter-cg', '#chapter-title', '#return-to-fight']);
    await frame.waitForFunction(() => [...document.querySelectorAll('.chapter-spread img')].every(img =>
      img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === '1'));
    const chapter = await frame.evaluate(() => {
      const left = document.getElementById('chapter-sukuna-cg');
      const right = document.getElementById('chapter-cg');
      const area = (img, mode, x, y, points) => {
        const width = img.clientWidth, height = img.clientHeight;
        const scale = Math[mode](width / img.naturalWidth, height / img.naturalHeight);
        const offsetX = (width - img.naturalWidth * scale) * x;
        const offsetY = (height - img.naturalHeight * scale) * y;
        const visible = points.every(([px, py]) => {
          const onX = offsetX + px * scale, onY = offsetY + py * scale;
          return onX >= -.01 && onY >= -.01 && onX <= width + .01 && onY <= height + .01;
        });
        return { visible, width, height };
      };
      const leftStyle = getComputedStyle(left), rightStyle = getComputedStyle(right);
      return {
        oldText: /新宿 · 余韵|最后一道白光散去/.test(document.getElementById('chapter-ending').textContent),
        shared: right.src === document.getElementById('defeat-cg').src,
        leftSize: [left.naturalWidth, left.naturalHeight],
        fits: [leftStyle.objectFit, rightStyle.objectFit, rightStyle.objectPosition],
        wholeLeft: area(left, 'min', .5, .5, [[0, 0], [left.naturalWidth, left.naturalHeight]]).visible,
        rightFace: area(right, 'max', .82, .32, [[642, 70], [1092, 458]]).visible,
        gap: right.getBoundingClientRect().left - left.getBoundingClientRect().right,
        borders: [leftStyle.borderTopWidth, rightStyle.borderTopWidth],
        footer: document.querySelector('.chapter-footer').getBoundingClientRect().height,
      };
    });
    assert.deepEqual([chapter.oldText, chapter.shared, chapter.wholeLeft, chapter.rightFace], [false, true, true, true], JSON.stringify(chapter));
    assert.ok(chapter.leftSize[1] >= 800 && chapter.leftSize[1] <= 900);
    assert.deepEqual(chapter.fits, ['contain', 'cover', '82% 32%']);
    assert.deepEqual(chapter.borders, ['2px', '2px']);
    assert.ok(chapter.gap >= 10 && chapter.gap <= 12 && chapter.footer >= 48 && chapter.footer <= 56);
    await shot('chapter');
    if (!mobile) {
      await debug();
      await debugShown();
    }
    await tap('#return-to-fight');
    await ready();
    assert.deepEqual(await frame.evaluate(() => [game.debugEnabled, game.hud.resultDebug]), [persistentDebug, false]);
    if (!mobile && persistentDebug) await debugShown();
    else await debugHidden();
    if (width === 1440) {
      await frame.evaluate(() => game.finish(true));
      await tap('#result-title');
      await frame.locator('#cover').waitFor();
      await tap('#start');
      await ready();
    }

    await frame.evaluate(() => {
      game.beginDefeat = new Proxy(game.beginDefeat, {
        apply(method, receiver, args) {
          window.defeatStarted = performance.now();
          return Reflect.apply(method, receiver, args);
        },
      });
      const resultPanel = document.getElementById('gameover');
      new MutationObserver(function watch(_, observer) {
        if (resultPanel.hidden) return;
        window.defeatFinished = performance.now();
        observer.disconnect();
      }).observe(resultPanel, { attributes: true, attributeFilter: ['hidden'] });
      window.defeatContext = game.audio.context;
      game.player.blackFlashes = 2;
      game.domain.brainDamage = 1;
      game.audio.startFloatingBlueLoop('gojo');
      game.player.applyDamage(game.player.hp);
    });
    await frame.waitForFunction(() => game.state === 'DEFEAT_TRANSITION' && !game.audio.music && !game.audio.blueLoops.size);
    await frame.waitForFunction(() => game.state === 'GAMEOVER');
    await fit(frame, ['#result', '#defeat-caption', '#battle-summary', '#restart', '#result-title']);
    assert.equal(await frame.locator('#result').textContent(), '战败');
    assert.equal(await frame.locator('#clear-black').textContent(), '2');
    assert.equal(await frame.locator('#clear-repairs').textContent(), '1');
    const defeat = await frame.evaluate(() => {
      const art = document.getElementById('defeat-cg');
      const style = getComputedStyle(art);
      const scale = Math.max(innerWidth / art.naturalWidth, innerHeight / art.naturalHeight);
      const x = (innerWidth - art.naturalWidth * scale) * .78;
      const y = (innerHeight - art.naturalHeight * scale) * .35;
      // Bounds of the face on the 1280 × 720 source, from chin to brow.
      const face = [x + 642 * scale, y + 70 * scale, x + 1092 * scale, y + 458 * scale];
      const ui = [...document.querySelectorAll('#result,#defeat-caption,#battle-summary,.result-actions')];
      return {
        face, clear: ui.every(node => node.getBoundingClientRect().right < face[0]),
        fit: style.objectFit, position: style.objectPosition, filter: style.filter,
        delay: defeatFinished - defeatStarted,
      };
    });
    assert.ok(defeat.clear && defeat.face[0] >= 0 && defeat.face[1] >= 0 && defeat.face[2] <= width && defeat.face[3] <= height,
      JSON.stringify(defeat));
    assert.deepEqual([defeat.fit, defeat.position, defeat.filter], ['cover', '78% 35%', 'brightness(0.72)']);
    assert.ok(defeat.delay >= 340, JSON.stringify(defeat));
    await frame.waitForFunction(() => defeatContext.state === 'closed' && game.audio.context === null);
    await debugHidden();
    await shot('defeat');
    if (!mobile) {
      await debug();
      await debugShown();
    }
    await tap('#restart');
    await ready();
    assert.deepEqual(await frame.evaluate(() => [
      game.player.hp === game.player.maxHP, game.boss.hp === game.boss.maxHP, game.player.blackFlashes,
      game.domain.brainDamage, game.finale.state, game.audio.context !== defeatContext,
      game.audio.music.mute.gain.value, game.world.arena.scorched?.group.visible ?? false,
    ]), [true, true, 0, 0, 'IDLE', true, 1, false]);
    assert.deepEqual(await frame.evaluate(() => [origin, overflow, transports]), ['null', [0, 0], []]);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]), [width, height]);
    const files = (await fs.readdir(dist, { recursive: true, withFileTypes: true })).filter(file => file.isFile()).map(file =>
      url + mount + path.relative(dist, path.join(file.parentPath, file.name)).replaceAll('\\', '/'));
    assert.deepEqual([...requests].sort(), [`${url}/`, ...files].sort());
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ viewport: suffix, mobile, victory, defeat, chapter, errors }));
  } finally {
    await page.close();
  }
}

async function checkGuardBadgeLayout(frame) {
  const layout = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain, hud, camera, finale, touch, time } = game;
    const selectors = ['#infinity', '#auto-guard', '#guard-break', '#amp', '#hud-bgm', '#player-meter', '#boss-meter', '#flow', '#adaptation'];
    const read = () => selectors.map(selector => {
      const element = document.querySelector(selector);
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height, active: element.dataset.active, visibility: getComputedStyle(element).visibility };
    });
    const refresh = () => hud.update(player, boss, camera.locked, game.paused, domain, finale, game.practice, touch.active);
    const saved = [player.burnoutTimer, player.autoGuardAt, boss.guardBreakAt, boss.ampTime, domain.phase, player.flow];
    try {
      player.burnoutTimer = boss.ampTime = player.flow = 1;
      domain.phase = 2;
      player.autoGuardAt = boss.guardBreakAt = -Infinity;
      refresh();
      const idle = read();
      player.autoGuardAt = boss.guardBreakAt = time;
      refresh();
      const active = read();
      boss.ampTime = 0;
      player.autoGuardAt = time - .551;
      boss.guardBreakAt = time - .701;
      refresh();
      const faded = read();
      return { idle, active, faded, width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth };
    } finally {
      [player.burnoutTimer, player.autoGuardAt, boss.guardBreakAt, boss.ampTime, domain.phase, player.flow] = saved;
      refresh();
    }
  });
  const { idle, active, faded, width, height, overflow } = layout;
  const [infinity, parry, breach, amp] = active;
  assert.deepEqual([parry.active, breach.active, parry.visibility, breach.visibility], ['true', 'true', 'visible', 'visible']);
  assert.deepEqual([faded[1].active, faded[2].active], ['false', 'false']);
  const geometry = boxes => boxes.map(({ x, y, width, height }) => [x, y, width, height]);
  assert.deepEqual(geometry(active), geometry(idle));
  assert.deepEqual(geometry(faded), geometry(idle));
  const middle = box => box.y + box.height / 2;
  near(middle(infinity), middle(parry), 1);
  near(middle(breach), middle(amp), 1);
  assert.ok(parry.x >= infinity.x + infinity.width && amp.x >= breach.x + breach.width);
  assert.ok(overflow <= 0);
  for (const [index, box] of active.entries()) {
    assert.ok(box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify(layout));
    for (const other of active.slice(index + 1)) {
      assert.ok(box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y, JSON.stringify(layout));
    }
  }
  console.log(JSON.stringify({ guardBadgeLayout: [width, height], bgmShift: [0, 0], overflow }));
}

async function preparePurple(frame) {
  await frame.evaluate(async () => {
    const game = window.purpleGame = await window.__sandboxGame;
    game.domain.clearMoves();
    game.player.reset();
    game.boss.reset();
    game.domain.engagement = 0;
    game.camera.locked = true;
    window.purpleEvent = (code, type, timeStamp) => {
      const event = new KeyboardEvent(type, { code, bubbles: true, cancelable: true });
      if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      document.dispatchEvent(event);
      return event.timeStamp;
    };
  });
}

const near = (actual, expected, tolerance = .003) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
const sampleTracks = (frame, file) => frame.evaluate(file => probe.samples.filter(track => track.file === file), file);

async function checkCleanRed(frame, fire) {
  await preparePurple(frame);
  const before = (await sampleTracks(frame, 'sfx_gojo_red')).length;
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  await frame.evaluate(() => {
    const { audio } = window.purpleGame;
    window.sweepCalls = [];
    for (const method of ['synth', 'noiseLayer']) {
      const original = audio[method];
      audio[method] = function (...args) {
        sweepCalls.push(method);
        return original.apply(this, args);
      };
    }
  });
  await fire();
  await waitSample(frame, 'sfx_gojo_red', before + 1);
  await frame.waitForFunction(() => window.purpleGame.boss.hp === window.purpleGame.boss.maxHP - 95);
  assert.deepEqual(await frame.evaluate(() => sweepCalls), []);
  assert.equal((await sampleTracks(frame, 'sfx_gojo_red')).length, before + 1);
  const results = await frame.evaluate(() => {
    const { audio } = window.purpleGame;
    const { decoded, failed } = audio.battleSamples;
    const file = 'sfx_gojo_red';
    const buffer = decoded.get(file);
    decoded.delete(file);
    audio.playRedFire();
    audio.playRedImpact();
    const pending = sweepCalls.length;
    failed.add(file);
    audio.playRedFire();
    audio.playRedImpact();
    const fallback = sweepCalls.length;
    failed.delete(file);
    decoded.set(file, buffer);
    sweepCalls.length = 0;
    audio.playBlueDash();
    audio.startFloatingBlueLoop('gojo');
    audio.playRangedPurpleCharge(.48).launch();
    audio.playRangedPurpleImpact();
    audio.playHollowPurple();
    const otherSkills = [...sweepCalls];
    for (const method of ['synth', 'noiseLayer']) delete audio[method];
    return { pending, fallback, otherSkills };
  });
  assert.equal(results.pending, 0);
  assert.ok(results.fallback > 0);
  assert.deepEqual(results.otherSkills, []);
  console.log(JSON.stringify({ cleanRed: true, ...results }));
  await preparePurple(frame);
}

async function waitSample(frame, file, count = 1) {
  await frame.waitForFunction(([file, count]) => probe.samples.filter(track => track.file === file).length >= count, [file, count]);
  return (await sampleTracks(frame, file)).at(-1);
}

async function pauseSample(frame, key, group, returnToTitle = false) {
  await key('Escape');
  await frame.waitForFunction(() => probe.suspended);
  const state = () => frame.evaluate(() => {
    const { audio } = window.purpleGame;
    return [audio.context.currentTime, [...audio.battleSamples.active].map(track => track.group)];
  });
  const [time, groups] = await state();
  assert.equal(groups.includes(group), group !== 'sfx_blackflash_thunder', groups.join(','));
  await frame.page().waitForTimeout(120);
  near((await state())[0], time);
  if (returnToTitle) {
    await frame.locator('#return-to-title').click();
    await frame.waitForFunction(() => {
      const { audio } = window.purpleGame;
      return document.body.dataset.state === 'TITLE' && !audio.context && audio.battleSamples.active.size === 0;
    });
    assert.ok(await frame.evaluate(([file, offset]) => probe.sampleStops.some(track => track.file === file && track.offset === offset),
      group === 'purple-unlimited' ? ['sfx_purple_unlimited', peakSec - .03] : [group, 0]));
  } else {
    await key('Escape');
    await frame.waitForFunction(() => !probe.suspended && document.body.dataset.state === 'COMBAT');
  }
}

async function checkBattleSamples(frame, key) {
  const melee = () => frame.locator('#arena').click({ position: { x: 475, y: 410 } });
  const readyMelee = () => frame.evaluate(() => {
    const { player, boss } = window.purpleGame;
    boss.position.copy(player.position);
    boss.position.z -= 1.25;
    boss.guardReadyAt = Infinity;
    player.blackCooldown = 5;
  });
  await preparePurple(frame);
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  assert.equal(await frame.evaluate(() => probe.decodedSamples.length), 28);
  await readyMelee();
  const punchCount = (await sampleTracks(frame, 'sfx_punch')).length;
  await melee();
  const punch = await waitSample(frame, 'sfx_punch', punchCount + 1);
  assert.ok(punch.rate >= .95 && punch.rate <= 1.08);
  await preparePurple(frame);
  await readyMelee();
  await frame.evaluate(() => window.purpleGame.player.begin('ATTACK_3'));
  const heavy = await waitSample(frame, 'sfx_punch', punchCount + 2);
  assert.ok(heavy.rate >= .88 && heavy.rate <= .92);
  await preparePurple(frame);
  await readyMelee();
  await key('4');
  await melee();
  const arc = await waitSample(frame, 'sfx_blackflash_arc');
  const thunder = await waitSample(frame, 'sfx_blackflash_thunder');
  near(thunder.when - arc.when, .04);
  await pauseSample(frame, key, 'sfx_blackflash_thunder', true);
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await preparePurple(frame);
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  near(await frame.evaluate(() => window.purpleGame.audio.bgmDuckGain.gain.value), 1);

  await key('Space');
  near((await waitSample(frame, 'sfx_blue_dash')).bufferDuration, .34);
  await frame.evaluate(() => window.purpleGame.audio.playBlueDash());
  const dashNext = await waitSample(frame, 'sfx_blue_dash', 2);
  const dashStop = await frame.evaluate(() => probe.sampleStops.find(track => track.file === 'sfx_blue_dash'));
  near(dashStop.stopAt - dashNext.when, .03, .008);
  await preparePurple(frame);
  await key('q');
  await waitSample(frame, 'sfx_blue_orb');
  await frame.evaluate(() => window.purpleGame.audio.startFloatingBlueLoop('gojo'));
  const blue = await waitSample(frame, 'sfx_blue_orb', 2);
  const blueStop = await frame.evaluate(() => probe.sampleStops.find(track => track.file === 'sfx_blue_orb'));
  near(blueStop.stopAt - blue.when, .04, .008);
  await key('e');
  await waitSample(frame, 'sfx_gojo_red');
  const local = await waitSample(frame, 'sfx_purple_unlimited');
  near(local.offset, peakSec - .06);
  near(local.duration, 1.45);
  near(local.rate, 1.08);
  near(local.bufferDuration, durationSec);
  await preparePurple(frame);
  const stopped = await frame.evaluate(() => {
    const { player } = window.purpleGame;
    player.requestPurple();
    const start = probe.samples.at(-1);
    player.receive(18, player.position.clone().set(0, 0, 0));
    return [start, probe.sampleStops.at(-1), player.machine.action, player.rangedPurple];
  });
  near(stopped[0].offset, peakSec - .48);
  near(stopped[1].stopAt - stopped[0].when, .06, .008);
  assert.deepEqual(stopped.slice(2), ['IDLE', null]);
  await preparePurple(frame);
  await frame.evaluate(() => window.purpleGame.player.requestPurple());
  await key('Escape');
  await frame.waitForFunction(() => probe.suspended);
  assert.ok(await frame.evaluate(() => ![...window.purpleGame.audio.battleSamples.active].some(track => track.group === 'purple-charge' && !track.fading)));
  await key('Escape');
  await frame.waitForFunction(() => !probe.suspended);
  await preparePurple(frame);
  const sukunaSfx = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain, finale, audio } = game;
    const groups = [];
    const origPlay = audio.battleSamples.play.bind(audio.battleSamples);
    audio.battleSamples.play = (file, opts = {}) => {
      const track = origPlay(file, opts);
      if (track) groups.push([file, track.group, opts.rate ?? 1]);
      return track;
    };
    try {
      const s0 = groups.length;
      boss.start('DISMANTLE', true);
      boss.recover();
      boss.launchSlash(player.position.clone().sub(boss.position).setY(0).normalize(), player);
      audio.playShrineSlash(true);
      audio.playShrineSlash(false);
      player.burnoutTimer = 10;
      player.autoGuardAt = game.time;
      player.autoGuardMisses = 0;
      boss.updateSlashes(.5);
      const dismantle = groups.slice(s0);
      const s1 = groups.length;
      domain.phase = 2;
      boss.endgameArts.forceSpaceSlash();
      boss.endgameArts.update(2);
      const space = groups.slice(s1);
      const s2 = groups.length;
      const wasPractice = game.practice;
      game.practice = false;
      finale.state = 'CHANT';
      boss.endgameArts.queueBlood();
      boss.endgameArts.update(.02);
      const bloodBefore = probe.sampleStops.length;
      boss.endgameArts.interruptBlood();
      const bloodCancelled = probe.sampleStops.slice(bloodBefore).map(track => track.file);
      finale.state = 'IDLE';
      boss.endgameArts.queueBlood();
      boss.endgameArts.update(1);
      game.practice = wasPractice;
      const blood = groups.slice(s2);
      return { dismantle, space, bloodCancelled, blood };
    } finally {
      audio.battleSamples.play = origPlay;
      domain.reset();
      finale.reset();
    }
  });
  for (const keyName of ['sfx_sukuna_dismantle_charge', 'sfx_sukuna_dismantle'])
    assert.ok(sukunaSfx.dismantle.some(([file]) => file === keyName), JSON.stringify(sukunaSfx));
  assert.ok(sukunaSfx.dismantle.some(([, group]) => group === 'sukuna-shrine-slash'), JSON.stringify(sukunaSfx));
  assert.ok(sukunaSfx.dismantle.some(([, group]) => group === 'sukuna-dismantle-hit'), JSON.stringify(sukunaSfx));
  for (const keyName of ['sfx_sukuna_space_charge', 'sfx_sukuna_space_slash'])
    assert.ok(sukunaSfx.space.some(([file]) => file === keyName), JSON.stringify(sukunaSfx));
  assert.ok(sukunaSfx.space.some(([, group]) => group === 'sukuna-space-hit'), JSON.stringify(sukunaSfx));
  assert.ok(sukunaSfx.bloodCancelled.includes('sfx_sukuna_blood_charge'), JSON.stringify(sukunaSfx));
  for (const keyName of ['sfx_sukuna_blood_charge', 'sfx_sukuna_blood_fire'])
    assert.ok(sukunaSfx.blood.some(([file]) => file === keyName), JSON.stringify(sukunaSfx));
  assert.ok(sukunaSfx.blood.some(([, group]) => group === 'sukuna-blood-hit'), JSON.stringify(sukunaSfx));
  console.log(JSON.stringify({ battleSamples: { punch, heavy, arc, thunder, blue, local, cancelled: stopped[1], sukunaSfx: true } }));
  await preparePurple(frame);
}

async function checkDesktopPurple(frame, key) {
  for (const [first, second, action] of [['KeyQ', 'KeyE', 'BLUE'], ['KeyE', 'KeyQ', 'RED']]) {
    await preparePurple(frame);
    const started = await frame.evaluate(async ([first, second]) => {
      const { player } = window.purpleGame;
      const stamp = purpleEvent(first, 'keydown');
      purpleEvent(first, 'keyup');
      player.updateFighter(1 / 60);
      const single = player.machine.action;
      const initial = player.cooldowns[single];
      if (first === 'KeyQ') {
        purpleEvent('Space', 'keydown');
        purpleEvent('Space', 'keyup');
      }
      const at = first === 'KeyQ'
        ? await new Promise(resolve => setTimeout(() => resolve(purpleEvent(second, 'keydown')), 60))
        : purpleEvent(second, 'keydown', stamp + 60);
      purpleEvent(second, 'keyup');
      return { single, initial, gap: at - stamp, next: player.machine.action, cds: { ...player.cooldowns } };
    }, [first, second]);
    assert.equal(started.single, action);
    assert.equal(started.initial, action === 'BLUE' ? 7 : 3.5);
    assert.ok(started.gap >= 55 && started.gap <= 100, JSON.stringify(started));
    assert.equal(started.next, 'PURPLE', JSON.stringify(started));
    assert.deepEqual(started.cds, { DASH: 0, BLUE: 7, RED: 3.5, PURPLE: 12 });
    await frame.waitForFunction(() => window.purpleGame.boss.hp === window.purpleGame.boss.maxHP - 230);
    assert.deepEqual(await frame.evaluate(() => {
      const { player, boss } = window.purpleGame;
      return [player.blue, player.reds.length, Boolean(player.rangedPurple), boss.stun > 0];
    }), [null, 0, false, true]);
    const [windup, launch, impact] = (await sampleTracks(frame, 'sfx_purple_unlimited')).slice(-3);
    near(windup.offset, peakSec - .48);
    near(windup.duration, .48);
    near(launch.offset, peakSec);
    near(launch.duration, 1.5);
    assert.equal(launch.launched, true);
    near(impact.offset, peakSec);
    near(impact.duration, .45);
    near(impact.rate, .94);
    console.log(JSON.stringify({ combo: [first, second], gapMs: started.gap, damage: 230, cooldown: started.cds.PURPLE }));
  }
  await preparePurple(frame);
  await frame.evaluate(() => {
    const stamp = purpleEvent('KeyQ', 'keydown');
    purpleEvent('KeyQ', 'keyup');
    purpleEvent('KeyE', 'keydown', stamp + 101);
    purpleEvent('KeyE', 'keyup');
  });
  await frame.waitForFunction(() => Boolean(window.purpleGame.player.blue));
  assert.equal(await frame.evaluate(() => window.purpleGame.player.cooldowns.PURPLE), 0);
  await key('Escape');
  await frame.locator('#pause-controls').click();
  await frame.locator('#key-blue').click();
  await key('z');
  await frame.locator('#key-red').click();
  await key('x');
  assert.equal(await frame.locator('#purple-keys').textContent(), 'Z+X');
  assert.equal(await frame.locator('[data-bind-action]').count(), 14);
  assert.equal(await frame.locator('#key-rct').textContent(), 'C');
  assert.doesNotMatch(await frame.locator('#bind-rct').textContent(), /长按/);
  assert.match(await frame.locator('#bind-rct').textContent(), /点按快速回复生命（2 层充能）/);
  await frame.locator('#key-rct').click();
  await key('v');
  assert.equal(await frame.locator('#rct-chip kbd').textContent(), 'V');
  await frame.locator('#close-key-guide').click();
  await frame.locator('#resume-fight').click();
  await frame.locator('body[data-state=COMBAT]').waitFor({ state: 'attached' });
  await preparePurple(frame);
  await frame.evaluate(() => {
    const stamp = purpleEvent('KeyZ', 'keydown');
    purpleEvent('KeyZ', 'keyup');
    purpleEvent('KeyX', 'keydown', stamp + 60);
    purpleEvent('KeyX', 'keyup');
  });
  await frame.waitForFunction(() => window.purpleGame.boss.hp === window.purpleGame.boss.maxHP - 230);
  await frame.evaluate(() => {
    const {player}=window.purpleGame;
    player.machine.clear();player.stun=0;player.hp=player.maxHP-300;
  });
  await key('v');
  await frame.waitForFunction(() => {
    const {player}=window.purpleGame;
    return player.rctActive && player.rctCharges===1 && player.infinityActive && document.querySelector('#player-meter').dataset.healing==='true';
  });
  assert.match(await frame.locator('#rct-chip output').textContent(), /^1\/2/);
  await key('Escape');
  await frame.locator('#pause-controls').click();
  await frame.locator('#reset-key-guide').click();
  assert.equal(await frame.locator('#purple-keys').textContent(), 'Q+E');
  assert.equal(await frame.locator('#rct-chip kbd').textContent(), 'C');
  await frame.locator('#close-key-guide').click();
  await frame.locator('#resume-fight').click();
  await frame.locator('body[data-state=COMBAT]').waitFor({ state: 'attached' });
  await preparePurple(frame);
  const rules = await frame.evaluate(() => {
    const { player, domain } = window.purpleGame;
    const saved = domain.state;
    const blocked = ['DOMAIN_REACT_WINDOW', 'OPENING', 'ZERO', 'BREAK'].map(state => {
      domain.state = state;
      return player.requestPurple();
    });
    domain.state = 'BURNOUT';
    player.burnoutTimer = 1;
    blocked.push(player.requestPurple());
    player.burnoutTimer = 0;
    domain.state = 'CLASH';
    player.requestPurple();
    player.updateStatus(1);
    const cooldown = player.cooldowns.PURPLE;
    domain.state = saved;
    return { blocked, cooldown };
  });
  assert.deepEqual(rules, { blocked: [false, false, false, false, false], cooldown: 10.75 });
  await preparePurple(frame);
}

async function checkHardPurple(frame) {
  await frame.locator('#result-title').click();
  await frame.locator('#difficulty-options button').filter({ hasText: '人外魔境' }).click();
  await frame.locator('#start').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await preparePurple(frame);
  const result = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain } = game;
    domain.phase = 2;
    domain.state = 'SEALED';
    const random = Math.random;
    const read = (roll, redFirst) => {
      game.domain.clearMoves();
      player.reset();
      boss.reset();
      Math.random = () => roll;
      if (redFirst) {
        player.buffer('red', 0);
        player.updateFighter(1 / 60);
        player.buffer('blue', 60);
      } else player.requestPurple();
      return [boss.state, boss.readReadyAt > game.time];
    };
    try {
      const reads = [read(.54, false), read(.56, false), read(.51, true), read(.53, true), read(.56, true)];
      const hit = amplified => {
        game.domain.clearMoves();
        player.reset();
        boss.reset();
        boss.ampTime = amplified ? 2 : 0;
        Math.random = () => .9;
        player.requestPurple();
        player.castRangedPurple();
        for (let i = 0; player.rangedPurple && i < 40; i++) player.updateRangedPurple(1 / 60);
        return { damage: boss.maxHP - boss.hp, adapt: boss.adapt, stun: boss.stun };
      };
      return { reads, amplified: hit(true), plain: hit(false) };
    } finally { Math.random = random; }
  });
  assert.deepEqual(result.reads, [
    ['PURPLE_COUNTER', true], ['STALK_STRAFE', false], ['PURPLE_COUNTER', true],
    ['PURPLE_COUNTER', true], ['STALK_STRAFE', false],
  ]);
  assert.ok(Math.abs(result.amplified.damage - 230) < 1e-8);
  assert.equal(result.amplified.adapt, 0);
  assert.equal(result.amplified.stun, .53);
  assert.deepEqual(result.plain, { damage: 230, adapt: 21.6, stun: .53 });
  console.log(JSON.stringify({ hardRangedPurple: result }));
}

async function checkDashLanding(frame, key) {
  const captureDir = process.env.QA_DASH_CAPTURE;
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await frame.locator('#cover [data-render-quality]').selectOption('original');
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await frame.evaluate(capture => {
    const { boss, camera, effects, player, world } = window.purpleGame;
    // Keep both lateral landings in the open center lane with the normal chase camera.
    player.position.set(-3.75, 0, 0);
    boss.position.set(0, 0, -6);
    camera.locked = false;
    camera.forward.set(0, 0, -1);
    camera.initial = true;
    const render = world.render;
    let lastLanding;
    window.dashFrames = [];
    world.render = function (dt) {
      render.call(this, dt);
      const landings = effects.effects.filter(effect => effect.object.name === 'dash-landing');
      const [landing] = landings;
      if (!landing || landing === lastLanding || landing.age < .04) return;
      const [core, spiral] = landing.object.children;
      dashFrames.push({
        age: landing.age, duration: landing.duration, count: landings.length,
        position: landing.object.position.toArray(), player: player.position.toArray(),
        radius: core.geometry.parameters.radius, opacity: core.material.opacity,
        ribbons: spiral.children.length, bloom: world.bloom.enabled,
        lightPower: Math.max(...world.lights.map(slot => slot.light.intensity)),
        image: capture ? world.renderer.domElement.toDataURL() : null,
      });
      lastLanding = landing;
    };
  }, Boolean(captureDir));
  const keyboard = frame.page().keyboard;
  for (const [i, direction] of ['d', 'a'].entries()) {
    await keyboard.down(direction);
    await key('Space');
    await frame.waitForFunction(charges => window.purpleGame.player.charges === charges, 1 - i);
    await keyboard.up(direction);
    await frame.waitForFunction(count => dashFrames.length === count, i + 1);
    await frame.waitForFunction(() => window.purpleGame.player.cooldowns.DASH === 0);
  }
  await frame.waitForFunction(() => !window.purpleGame.effects.group.getObjectByName('dash-landing'));
  const frames = await frame.evaluate(() => {
    const { effects, player, world } = window.purpleGame;
    delete world.render;
    const expired = !effects.group.getObjectByName('dash-landing');
    // Create a residual effect to exercise replacement before its natural expiry.
    effects.dash(player.position);
    const previous = effects.group.getObjectByName('dash-landing');
    player.begin('DASH');
    return { expired, cleared: previous.parent === null, frames: dashFrames };
  });
  assert.ok(frames.expired && frames.cleared);
  for (const [i, { image, ...landing }] of frames.frames.entries()) {
    assert.ok(landing.age >= .04 && landing.age <= .09);
    assert.ok(landing.opacity > 0 && landing.opacity <= .18);
    assert.deepEqual([landing.duration, landing.count, landing.radius, landing.ribbons, landing.bloom, landing.lightPower], [.28, 1, .30, 3, true, 0]);
    near(landing.position[0], landing.player[0]);
    near(landing.position[2], landing.player[2]);
    if (captureDir) {
      assert.match(image, /^data:image\/png;base64,/);
      await fs.mkdir(captureDir, { recursive: true });
      await fs.writeFile(path.join(captureDir, `0${i + 1}-landing.png`), Buffer.from(image.split(',')[1], 'base64'));
    }
    console.log(JSON.stringify({ dashLanding: i + 1, ...landing }));
  }
}

async function checkAutoGuardRules(frame) {
  for (const [label, chance, cooldown, misses, openChance, openGuaranteed] of [
    ['剧情体验', .35, 1.4, 2],
    ['新宿决战', .35, .28, 2, .20, true],
    ['人外魔境', .30, .36, 3, .08, false],
  ]) {
    await frame.locator('#difficulty-options button').filter({ hasText: label }).click();
    const rules = await frame.evaluate(({ chance, cooldown, misses }) => {
      const game = window.purpleGame;
      const { player, boss, domain, finale, effects, difficulty } = game;
      const roll = Math.random;
      const direction = player.position.clone().set(0, 0, 1);
      const testHit = () => player.receive(60, direction, false, 'melee');
      const reset = () => {
        game.resetBattle();
        player.position.set(0, 0, .90);
        boss.position.set(0, 0, 0);
      };
      try {
        reset();
        domain.guard = difficulty.autoGuard.openChance !== undefined;
        Math.random = () => chance - .001;
        const queued = player.machine.buffer('attack', game.time);
        const below = testHit();
        const keptInput = player.machine.queue[0] === queued;
        const ratio = (player.maxHP - player.hp) / (60 * difficulty.damageMult);
        const noStun = player.stun;
        const immediatePush = player.position.distanceTo(boss.position) - .90;
        const hitStop = effects.hitStop;
        const pose = player.actor.clip;
        player.machine.queue.length = 0;
        player.updateFighter(1 / 60);
        const firstStep = player.position.distanceTo(boss.position) - .90;
        for (let i = 0; i < 14; i++) player.updateFighter(1 / 60);
        const push = player.position.distanceTo(boss.position) - .90;
        game.time = cooldown - .001;
        const beforeCooldown = testHit();
        const duringCooldownMisses = player.autoGuardMisses;
        player.stun = 0;
        game.time = cooldown;
        Math.random = () => 0;
        const afterCooldown = testHit();

        reset();
        domain.guard = true;
        Math.random = () => chance;
        const direct = testHit();
        game.time = .4;
        Math.random = () => chance + .179;
        const plus = testHit();
        game.time += cooldown;
        Math.random = () => Math.max(.15, chance - .18) + .001;
        const minus = testHit();

        reset();
        Math.random = () => 0;
        player.machine.start('ATTACK_1');
        player.machine.frame = 11;
        player.machine.refreshPhase();
        const recovery = testHit();
        const attackPreserved = player.machine.action === 'ATTACK_1' && player.machine.phase === 'RECOVERY';

        reset();
        domain.guard = true;
        player.stun = .10;
        player.updateFighter(.11);
        const releasedWithoutStun = player.stun === 0;
        const firstParry = testHit();
        const firstEscape = player.autoGuardSlide.escape;
        game.time = cooldown + .01;
        const secondParry = testHit();
        const secondEscape = player.autoGuardSlide.escape;
        const escapeDistance = player.autoGuardSlide.distance;

        reset();
        boss.start('DOMAIN_AMP_RUSH', true);
        boss.rushStage = 'striking';
        boss.rushTime = .18;
        boss.aim = direction.clone();
        boss.rush(1 / 60, player);
        const keptRush = boss.state === 'DOMAIN_AMP_RUSH';

        let brokeSmash = null;
        if (boss.hard) {
          reset();
          domain.guard = true;
          boss.start('RUSH_FOLLOWUP', true);
          boss.elapsed = .18;
          Math.random = () => .9;
          boss.followup(1 / 60, player);
          boss.elapsed = .42;
          Math.random = () => 0;
          boss.followup(1 / 60, player);
          brokeSmash = boss.state === 'STALK_STRAFE' && Number.isFinite(player.autoGuardAt);
        }

        reset();
        Math.random = () => .99;
        domain.guard = true;
        const failed = Array.from({ length: misses }, (_, i) => { game.time = i * .4; return testHit(); });
        game.time = 2.2;
        const guaranteed = testHit();
        const resetMisses = player.autoGuardMisses;

        reset();
        domain.guard = true;
        for (let i = 0; i < misses; i++) { game.time = i * .4; testHit(); }
        game.time = 2.201;
        const expired = testHit();

        Math.random = () => 0;
        const actionLocks = ['ATTACK_1', 'ACTIVE_PUNCH', 'BLUE', 'RED', 'PURPLE'].map(action => {
          reset();
          player.machine.start(action === 'ACTIVE_PUNCH' ? 'ATTACK_1' : action);
          if (action === 'ACTIVE_PUNCH') {
            player.machine.frame = 8;
            player.machine.refreshPhase();
          }
          return testHit();
        });
        const disabled = ['DOMAIN_REACT_WINDOW', 'OPENING', 'REVEAL', 'ZERO', 'BREAK', 'SEAL', 'FINALE'].map(state => {
          reset();
          if (state === 'FINALE') finale.state = 'CLIMAX_41S';
          else domain.state = state;
          return testHit();
        });

        const rangedDamage = [];
        const rangedParries = [];
        for (const attack of ['space', 'blood', 'dismantle']) {
          reset();
          domain.phase = 2;
          player.burnoutTimer = 10;
          if (attack === 'space') boss.endgameArts.forceSpaceSlash();
          if (attack === 'blood') boss.endgameArts.queueBlood();
          if (attack === 'dismantle') {
            boss.launchSlash(direction, player);
            boss.updateSlashes(.05);
          } else boss.endgameArts.update(2);
          rangedDamage.push((player.maxHP - player.hp) / difficulty.damageMult);
          rangedParries.push(Number.isFinite(player.autoGuardAt));
        }

        reset();
        boss.launchSlash(direction, player);
        boss.updateSlashes(.05);
        const infinity = [player.maxHP - player.hp, Number.isFinite(player.autoGuardAt)];

        reset();
        domain.guard = false;
        Math.random = () => .99;
        const openHits = Array.from({ length: misses + 1 }, (_, i) => { player.stun = 0; game.time = i * .4; return testHit(); });

        reset();
        domain.enter('BURNOUT');
        player.burnoutTimer = 10;
        domain.guarded(.50);
        const shrineDamage = player.maxHP - player.hp;
        game.keys.add('KeyF');
        domain.guarded(.50);
        const guardedShrineDamage = player.maxHP - player.hp - shrineDamage;
        return { config: difficulty.autoGuard, below, ratio, noStun, immediatePush, firstStep, push, hitStop, pose, keptInput, keptRush, brokeSmash, beforeCooldown, duringCooldownMisses,
          correction: [direct, plus, minus], recovery, attackPreserved, releasedWithoutStun, pair: [firstParry, firstEscape, secondParry, secondEscape, escapeDistance],
          afterCooldown, failed, guaranteed, resetMisses, expired, openHits, actionLocks, disabled, rangedDamage, rangedParries, infinity, shrineDamage,
          guardedShrineDamage, shrineParried: Number.isFinite(player.autoGuardAt) };
      } finally { Math.random = roll; game.resetBattle(); }
    }, { chance, cooldown, misses });
    assert.deepEqual(rules.config, { chance, cooldown, misses, ...(openChance === undefined ? {} : { openChance, openGuaranteed }) });
    assert.deepEqual([rules.below, rules.beforeCooldown, rules.afterCooldown, rules.guaranteed, rules.expired], ['parried', true, 'parried', 'parried', true]);
    assert.deepEqual(rules.failed, Array(misses).fill(true));
    assert.deepEqual(rules.openHits, [...Array(misses).fill(true), openGuaranteed === false ? true : 'parried']);
    assert.deepEqual([rules.duringCooldownMisses, rules.resetMisses, rules.noStun, rules.pose], [0, 0, 0, 'Gojo_AutoGuard']);
    assert.ok(rules.keptInput && rules.keptRush && rules.releasedWithoutStun);
    assert.equal(rules.attackPreserved, label !== '人外魔境');
    assert.equal(rules.recovery, label === '人外魔境' ? true : 'parried');
    assert.deepEqual(rules.correction, [true, 'parried', true]);
    assert.deepEqual(rules.pair, ['parried', false, 'parried', true, 1.65]);
    assert.equal(rules.brokeSmash, label === '人外魔境' ? true : null);
    near(rules.ratio, openChance === undefined ? .45 : .35);
    near(rules.immediatePush, 0);
    assert.ok(rules.firstStep > 0 && rules.firstStep < .4);
    near(rules.push, .4);
    near(rules.hitStop, .025);
    assert.ok([...rules.actionLocks, ...rules.disabled].every(hit => hit === true));
    rules.rangedDamage.forEach((damage, i) => near(damage, [260, 80, 36.75][i]));
    assert.deepEqual(rules.rangedParries, [false, false, true]);
    assert.deepEqual(rules.infinity, [0, false]);
    near(rules.shrineDamage, openChance === undefined ? 8 : openChance === .20 ? 17 : 30);
    assert.deepEqual([rules.guardedShrineDamage, rules.shrineParried], [0, false]);
    console.log(JSON.stringify({ autoGuardRules: label, ...rules }));
  }
}

async function checkAutoGuardBurnout(frame) {
  const keyboard = frame.page().keyboard;
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await checkAutoGuardRules(frame);
  await frame.locator('#cover [data-render-quality]').selectOption('original');
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  const parryCount = (await sampleTracks(frame, 'sfx_gojo_parry')).length;
  await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain, effects, world } = game;
    window.autoGuardTrial = { hits: [], render: null, slide: null, recovery: null, start: 0 };
    const attempt = player.tryAutoGuard;
    player.tryAutoGuard = function (...args) {
      // Three misses in the rush should guarantee the fourth eligible hit is parried.
      if (!autoGuardTrial.hits.length && domain.guard) {
        this.autoGuardMisses = 0;
        this.autoGuardWindowUntil = game.time + 2.2;
      }
      const roll = Math.random;
      Math.random = () => .99;
      try { return attempt.apply(this, args); } finally { Math.random = roll; }
    };
    const update = boss.updateFighter;
    boss.updateFighter = function (...args) {
      const roll = Math.random;
      Math.random = () => this.state === 'RUSH_FOLLOWUP' ? .9 : .1;
      try { return update.apply(this, args); } finally { Math.random = roll; }
    };
    const receive = player.receive;
    player.receive = function (damage, direction, heavy, source, comboEnd) {
      const before = { hp: this.hp, stun: this.stun, allowed: domain.guard, knockback: this.knockback.toArray(),
        separation: this.position.distanceTo(boss.position) };
      const hit = receive.call(this, damage, direction, heavy, source, comboEnd);
      if (source === 'melee') autoGuardTrial.hits.push({ hit, state: boss.state, damage, before, hp: this.hp, stun: this.stun,
        separation: this.position.distanceTo(boss.position), stop: effects.hitStop, knockback: this.knockback.toArray() });
      return hit;
    };
    const enter = domain.enter;
    domain.enter = function (state) {
      if (state === 'READY') autoGuardTrial.recovery = { hp: player.hp, infinity: player.infinityActive,
        repairs: domain.brainDamage, elapsed: game.time - autoGuardTrial.start };
      return enter.call(this, state);
    };
    const render = world.render;
    world.render = function (...args) {
      render.apply(this, args);
      if (!autoGuardTrial.slide && autoGuardTrial.render && !player.autoGuardSlide) {
        autoGuardTrial.slide = { gap: player.position.distanceTo(boss.position), radius: player.position.length(), limit: world.arena.radius - .36 };
      }
      const guard = effects.effects.find(({ object }) => object.name === 'auto-guard');
      if (!guard || autoGuardTrial.render || guard.age < .03) return;
      const newWhitePixels = measureGuardWhitePixels(world.renderer.domElement, guard.object, () => render.apply(this, args));
      const arms = player.actor.sockets.chest ? player.actor.chest(.30) : player.actor.hand('L', -.13).lerp(player.actor.hand('R', -.13), .5);
      autoGuardTrial.render = { duration: guard.duration, pose: player.actor.clip, bloom: world.bloom.enabled,
        luminance: Math.max(...guard.object.children.map(({ material }) => Math.max(...material.color.toArray()))),
        armsGap: arms.distanceTo(guard.object.position), overexposure: effects.invertFrames || game.finale.whiteout, newWhitePixels,
        overflow: document.documentElement.scrollWidth - innerWidth };
    };
    domain.round = 1;
    domain.shatter();
  });
  await keyboard.down('f');
  try {
    await frame.locator('#domain-status[data-state=BURNOUT]').waitFor();
    await frame.waitForFunction(() => window.purpleGame.domain.guard);
    await frame.evaluate(() => {
      const game = window.purpleGame;
      const { boss, player, world } = game;
      const edge = world.arena.radius - .36;
      player.position.set(0, 0, edge);
      boss.position.set(0, 0, edge - .90);
      boss.start('DOMAIN_AMP_RUSH', true);
      game.practice = false;
      autoGuardTrial.start = game.time - (10 - player.burnoutTimer);
    });
    await frame.locator('#auto-guard').waitFor();
    await fit(frame, ['#auto-guard', '#player-meter', '#boss-meter']);
    await frame.waitForFunction(() => autoGuardTrial.render && autoGuardTrial.slide);
  } finally { await keyboard.up('f'); }
  await frame.evaluate(() => {
    const { player, boss } = window.purpleGame;
    delete player.tryAutoGuard;
    delete boss.updateFighter;
  });
  // Use the opening created by the parry to strafe out of the line of ranged slashes.
  await keyboard.down('a');
  try {
    await frame.waitForFunction(() => autoGuardTrial.recovery || window.purpleGame.player.hp <= 0, undefined, { timeout: 45000 });
  } finally { await keyboard.up('a'); }
  const trial = await frame.evaluate(() => {
    const { player, domain, world } = window.purpleGame;
    delete player.receive;
    delete domain.enter;
    delete world.render;
    return autoGuardTrial;
  });
  const first = trial.hits.slice(0, 4);
  assert.deepEqual(first.map(hit => hit.hit), [true, true, true, 'parried']);
  assert.ok(first.every(hit => hit.before.allowed));
  const parry = first[3];
  assert.equal(parry.state, 'FOLLOW_SMASH');
  near((parry.before.hp - parry.hp) / (parry.damage * 1.32), .35);
  near(parry.separation - parry.before.separation, 0);
  assert.ok(trial.slide.gap - parry.separation >= 1.5 && trial.slide.gap - parry.separation <= 1.8
    && trial.slide.radius <= trial.slide.limit + .001, JSON.stringify(trial.slide));
  near(parry.stop, .045);
  assert.equal(parry.stun, parry.before.stun);
  assert.deepEqual(parry.knockback, parry.before.knockback);
  assert.ok(trial.render.duration <= .18 && trial.render.luminance < .92 && trial.render.bloom);
  assert.equal(trial.render.pose, 'Gojo_AutoGuard');
  near(trial.render.armsGap, .14, .04);
  assert.equal(trial.render.overexposure, 0);
  assert.ok(trial.render.newWhitePixels < 60, JSON.stringify(trial.render));
  assert.ok(trial.render.overflow <= 0);
  assert.ok(trial.recovery?.hp > 0 && trial.recovery.infinity, JSON.stringify(trial));
  assert.equal(trial.recovery.repairs, 0);
  near(trial.recovery.elapsed, 10, .05);
  const sound = (await sampleTracks(frame, 'sfx_gojo_parry')).at(parryCount);
  assert.ok(sound);
  assert.ok(sound.rate >= .95 - .001 && sound.rate <= 1.08 + .001);
  near(sound.duration, sound.bufferDuration);
  console.log(JSON.stringify({ autoGuardBurnout: { ...trial, hits: first, sound } }));
}

async function checkPracticeRoute(frame) {
  const locate = selector => frame.locator(selector);
  if (await locate('#result-title').isVisible()) await locate('#result-title').click();
  await locate('#practice').click();
  await locate('#cut.slashing').waitFor({ state: 'hidden' });
  await phaseBars.practiceExecution(frame);
}

async function checkRound32Rules(frame) {
  const result=await frame.evaluate(() => {
    const game=window.purpleGame, {player,boss,domain,finale}=game;
    const random=Math.random, practice=game.practice;
    const reset=()=>{game.resetBattle();game.practice=true;player.position.set(0,0,0);boss.position.set(0,0,7);player.direction=player.position.clone().set(0,0,1);};
    try {
      reset();
      boss.start('DISMANTLE',true);
      player.castBlue();
      const instant=[7-boss.position.z,boss.stun,boss.state];
      const point=player.floatingBlue.point;
      boss.position.copy(point).setY(0).x+=3;
      player.updateTechniques(.10,false);
      const pulled=3-boss.position.x;
      const speed= boss.blueAdvanceRate;
      boss.clearGuard(); boss.guardReadyAt=0; boss.guardLast=undefined;
      Math.random=()=>.25;
      const fieldLowersGuard=!boss.tryGuard();
      boss.position.x=15;
      boss.guardLast=undefined;
      const outOfFieldGuards=boss.tryGuard();
      boss.clearGuard();
      boss.position.copy(point).setY(0);
      player.floatingBlue.pressureIn=.45;
      const hp=boss.hp;
      player.updateTechniques(.44,true);
      const beforeTick=hp-boss.hp;
      player.updateTechniques(.01,true);
      const firstTick=hp-boss.hp;
      player.updateTechniques(.90,true);
      const thirdTick=hp-boss.hp;
      domain.round=2;domain.enter('CLASH');
      boss.start('DOMAIN_AMP_RUSH',true);boss.rushStage='advance';
      const protectedSpeed=boss.blueAdvanceRate;
      const gauge=domain.maintenance;
      const amp=boss.ampTime, poise=boss.poiseUntil;
      player.updateTechniques(.45,true);
      const armoredTick=[gauge-domain.maintenance,boss.stun,boss.state,boss.ampTime===amp,boss.poiseUntil===poise];

      const purple = [4.51,4.50].map(remaining=>{
        reset(); player.castBlue();
        boss.position.copy(player.floatingBlue.point).setY(0);
        player.floatingBlue.remaining=remaining;
        const hp=boss.hp;
        player.detonate();
        return hp-boss.hp;
      });
      reset(); player.castBlue();
      const start=player.position.clone().setY(1.43).addScaledVector(player.direction,.47);
      player.floatingBlue.point.copy(start).add(player.direction.clone().set(.60,0,.80).multiplyScalar(4));
      boss.position.copy(player.floatingBlue.point).setY(0);
      player.floatingBlue.remaining=4.3;
      player.castRed();
      const dot=player.reds[0].direction.dot(player.direction);
      const beforeRed=boss.hp;
      player.updateTechniques(.11,true);
      const redirected=!player.floatingBlue && beforeRed-boss.hp===225;
      player.machine.start('ATTACK_1');
      const locked=player.resolve('blue')===null;
      player.machine.hit=true;
      const hitCancel=player.resolve('blue');
      player.machine.hit=false; player.machine.frame=12; player.machine.refreshPhase();
      const recoveryCancel=player.resolve('blue');

      const wait=()=>{
        reset(); game.practice=false;
        domain.round=1;domain.completeRound();domain.ready('test');
        domain.tick(4.1);
        const afterFour=domain.state;
        domain.tick(2.39);
        const beforeReact=domain.state;
        domain.tick(.01);
        return [afterFour,beforeReact,domain.state,domain.reactRound];
      };
      const ready=wait();
      domain.pressG();
      const dual=[domain.state,domain.round,domain.mode];
      wait();
      domain.advanceRealtime(domain.reactionWindow+.01);
      const timeout=[domain.state,domain.round,domain.mode,domain.destination];
      domain.advanceRealtime(2.6);
      boss.receive(10000,boss.position.clone().set(0,0,1),0,'rangedPurple'); domain.tick(0);
      const seal=[domain.state,domain.completedRounds,boss.turns];
      return { instant,pulled,speed,fieldLowersGuard,outOfFieldGuards,beforeTick,firstTick,thirdTick,protectedSpeed,armoredTick,
        purple,dot,redirected,locked,hitCancel,recoveryCancel,ready,dual,timeout,seal };
    } finally {Math.random=random;game.practice=practice;game.resetBattle();}
  });
  near(result.instant[0],.90);
  assert.deepEqual(result.instant.slice(1),[.18,'STALK_STRAFE']);
  near(result.pulled,.5208);
  assert.deepEqual([result.speed,result.protectedSpeed,result.fieldLowersGuard,result.outOfFieldGuards],[.70,.85,true,true]);
  assert.deepEqual([result.beforeTick,result.firstTick,result.thirdTick],[0,14,42]);
  near(result.armoredTick[0],11.9);
  assert.deepEqual(result.armoredTick.slice(1),[0,'DOMAIN_AMP_RUSH',true,true]);
  assert.deepEqual(result.purple,[200,225]);
  near(result.dot,.80);
  assert.deepEqual([result.redirected,result.locked,result.hitCancel,result.recoveryCancel],[true,true,'BLUE','BLUE']);
  assert.deepEqual(result.ready,['READY','READY','DOMAIN_REACT_WINDOW',2]);
  assert.deepEqual(result.dual,['OPENING',2,'dual']);
  assert.deepEqual(result.timeout,['OPENING',2,'sukuna','shrine']);
  assert.deepEqual(result.seal,['SEAL',2,2]);
  console.log(JSON.stringify({ round32: result }));
}

async function checkRound33Rules(frame) {
  const result = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain, hud, camera, finale, touch } = game;
    const refresh = () => hud.update(player, boss, camera.locked, game.paused, domain, finale, game.practice, touch.active);
    const reset = () => { game.resetBattle(); game.practice = true; };
    try {
      // 1. 苍位移 0.22s 内冷连闪
      reset();
      player.begin('DASH');
      const dashCd = player.cooldowns.DASH;
      const dashRechargeNormal = player.recharge;
      player.machine.clear();
      player.updateStatus(.21);
      const blockedBefore32 = player.resolve('dash') === null;
      player.updateStatus(.011);
      const canChainDash = player.resolve('dash') === 'DASH';
      if (canChainDash) player.begin('DASH');
      const chargesAfterChain = player.charges;

      // 2. 常规反应窗对顶（elapsed = 0.60 > 0.45）：满耐久 14/22、清冷却补位移、宿傩 0.50s 硬直
      reset();
      player.cooldowns.DASH = .32; player.cooldowns.BLUE = 6; player.cooldowns.RED = 3;
      player.charges = 0; player.recharge = 1.2;
      domain.react(1);
      domain.elapsed = .60;
      domain.pressG();
      domain.advanceRealtime(2.6);
      const normalReactR1 = {
        state: domain.state, until: domain.until, stun: boss.stun, voidStun: boss.voidStunLeft,
        cds: [player.cooldowns.DASH, player.cooldowns.BLUE, player.cooldowns.RED], charges: player.charges,
      };

      // 3. 完美对印（elapsed <= 0.45）首轮 & 缩壳轮
      reset();
      domain.react(1);
      domain.elapsed = .45;
      domain.pressG();
      domain.advanceRealtime(2.6);
      const perfectR1 = {
        until: domain.until, voidStun: boss.voidStunLeft, stun: boss.stun,
        narration: hud.narrationLine,
      };
      reset();
      domain.react(2);
      domain.elapsed = .30;
      domain.pressG();
      domain.advanceRealtime(2.6);
      const perfectR2 = {
        until: domain.until, maintenance: domain.maintenance, max: domain.maintenanceMax,
        stun: boss.stun, narration: hud.narrationLine,
      };

      // 4. 错过反应窗 -> 御厨子 2.0s 必中压制锁 + 强行反开折损 10/16s
      const counterRounds = [1, 2].map(round => {
        reset();
        domain.react(round);
        domain.advanceRealtime(domain.reactionWindow + .01);
        domain.advanceRealtime(2.6);
        refresh();
        const lockAtStart = {
          state: domain.state, canOpen: domain.canOpen,
          chipText: document.querySelector('#domain-chip output').textContent,
          labelText: document.querySelector('#domain-label').textContent,
        };
        domain.pressG();
        const stayedInShrine = domain.state === 'SHRINE_OPEN';
        player.cooldowns.BLUE = 5; player.cooldowns.RED = 2.5; player.charges = 1;
        domain.tick(2.0);
        const unlockedAt2s = domain.canOpen;
        domain.pressG();
        domain.advanceRealtime(2.6);
        return {
          round, lockAtStart, stayedInShrine, unlockedAt2s,
          state: domain.state, until: domain.until, bossStun: boss.stun,
          keptCooldowns: player.cooldowns.BLUE === 5 && player.cooldowns.RED === 2.5 && player.charges === 1,
          narration: hud.narrationLine,
        };
      });

      // 5. 点按 C 2 层充能 0.60s 快奶：满血不耗层、不关无下限、熔断期可用、黑闪/破防返还
      reset();
      const fullTap = player.triggerRct();
      const fullCharges = player.rctCharges;
      player.applyDamage(500);
      const hp0 = player.hp;
      const tapOk = player.triggerRct();
      refresh();
      const healingAttr = document.querySelector('#player-meter').dataset.healing;
      const infinityDuring = player.infinityActive;
      const chipDuring = document.querySelector('#rct-chip output').textContent;
      player.updateStatus(.60);
      const healed = player.hp - hp0;
      const doneBurst = !player.rctActive;
      player.updateStatus(.25);
      player.burnoutTimer = 5; domain.enter('BURNOUT');
      const hpBurn = player.hp;
      const burnoutTap = player.triggerRct();
      player.updateStatus(.60);
      const burnoutHealed = player.hp - hpBurn;
      player.burnoutTimer = 0; domain.enter('BEFORE');
      const fullRecharge = game.difficulty.rct.recharge;
      player.rctCharges = 1; player.rctRecharge = fullRecharge;
      player.addRctEnergy(.35);
      const afterBlack = player.rctRecharge;
      player.rctCharges = 1; player.rctRecharge = fullRecharge;
      boss.breakGuard();
      const afterBreak = player.rctRecharge;
      return {
        dashCd, dashRechargeNormal, blockedBefore32, canChainDash, chargesAfterChain,
        normalReactR1, perfectR1, perfectR2, counterRounds,
        rct: { fullTap, fullCharges, tapOk, healingAttr, infinityDuring, chipDuring, healed, doneBurst, burnoutTap, burnoutHealed, afterBlack, afterBreak, fullRecharge },
      };
    } finally { game.resetBattle(); }
  });
  near(result.dashCd, .22);
  near(result.dashRechargeNormal, 1.10);
  assert.deepEqual([result.blockedBefore32, result.canChainDash, result.chargesAfterChain], [true, true, 0]);
  assert.deepEqual([result.normalReactR1.state, result.normalReactR1.until, result.normalReactR1.charges], ['CLASH', 14, 2]);
  assert.deepEqual(result.normalReactR1.cds, [0, 0, 0]);
  near(result.normalReactR1.stun, .50);
  assert.equal(result.normalReactR1.voidStun, 0);
  assert.equal(result.perfectR1.until, 14);
  near(result.perfectR1.voidStun, .85);
  assert.equal(result.perfectR1.narration, '完美对印！无量空处先手压制！');
  assert.deepEqual([result.perfectR2.until, result.perfectR2.maintenance, result.perfectR2.max], [22, 935, 1100]);
  near(result.perfectR2.stun, .50);
  assert.equal(result.perfectR2.narration, '完美对印！无量空处先手压制！');
  for (const [entry, expectedUntil] of [[result.counterRounds[0], 10], [result.counterRounds[1], 16]]) {
    assert.deepEqual([entry.lockAtStart.state, entry.lockAtStart.canOpen, entry.stayedInShrine, entry.unlockedAt2s], ['SHRINE_OPEN', false, true, true]);
    assert.equal(entry.lockAtStart.chipText, '必中压制 2.0s');
    assert.equal(entry.lockAtStart.labelText, '必中压制 2.0s');
    assert.deepEqual([entry.state, entry.until, entry.bossStun, entry.keptCooldowns], ['CLASH', expectedUntil, 0, true]);
    assert.equal(entry.narration, '在伏魔御厨子的斩击中强行反开结界——外壳承压加剧！');
  }
  const { rct } = result;
  assert.deepEqual([rct.fullTap, rct.fullCharges, rct.tapOk, rct.healingAttr, rct.infinityDuring, rct.doneBurst, rct.burnoutTap],
    [false, 2, true, 'true', true, true, true]);
  assert.match(rct.chipDuring, /^1\/2/);
  near(rct.healed, 250);
  near(rct.burnoutHealed, 250);
  near(rct.afterBlack, rct.fullRecharge * .65);
  near(rct.afterBreak, rct.fullRecharge * .80);
  console.log(JSON.stringify({ round33: result }));
}

async function checkSukunaGuardRules(frame) {
  for (const [label, preset] of [
    ['剧情体验', { chance: .42, duration: .38, cooldown: .18, reduction: .35 }],
    ['新宿决战', { chance: .36, duration: .38, cooldown: .18, reduction: .35 }],
    ['人外魔境', { chance: .52, duration: .38, cooldown: .12, reduction: .48, counterChance: .78, counterCooldown: 2.4, tightCounterCooldown: 3.2 }],
  ]) {
    await frame.locator('#difficulty-options button').filter({ hasText: label }).click();
    const result = await frame.evaluate(chance => {
      const game = window.purpleGame;
      const { player, boss, domain, effects, difficulty } = game;
      const direction = boss.position.clone().set(0, 0, -3);
      const fixedRoll = Math.random;
      const reset = (roll = 0) => {
        Math.random = fixedRoll;
        game.resetBattle();
        player.position.set(0, 0, 1);
        boss.position.set(0, 0, 0);
        boss.guardCounterReadyAt = Infinity;
        Math.random = () => roll;
      };
      const hit = (damage = 38, source = 'punch', stun = .12) => {
        const hp = boss.hp;
        const result = boss.receive(damage, direction, stun, source);
        return { damage: hp - boss.hp, result, guard: boss.guarding, stun: boss.stun };
      };
      try {
        reset(chance - .001);
        const first = hit();
        const duration = boss.guardUntil - game.time;
        const cooldown = boss.guardReadyAt - game.time;
        game.time = cooldown - .001;
        const stillCooling = hit();
        game.time = cooldown;
        boss.stun = 0;
        Math.random = () => 0;
        const beforeSecond = player.position.distanceTo(boss.position);
        const block = hit(46, 'punch', .27);
        const counter = boss.guardCountering;
        const gap = player.position.distanceTo(boss.position) - beforeSecond;
        const hitStop = effects.hitStop;
        game.time = boss.guardUntil + .001;
        boss.updateStatus(1 / 60);
        const expired = boss.guarding;

        reset(chance);
        const missedFirst = hit();
        game.time = .34;
        Math.random = () => chance + .179;
        const second = hit();
        game.time = boss.guardReadyAt;
        Math.random = () => chance - .179;
        const third = hit();
        game.time += .34;
        Math.random = () => 0;
        const fourth = hit();

        const breaks = [['red', 95, .45], ['black', 60, .32], ['purple', 200, .58], ['rangedPurple', 230, .53]].map(([source, damage, stun]) => {
          reset();
          hit();
          const readyAt = boss.guardReadyAt;
          const broken = hit(damage, source, stun);
          const push = boss.knockback.length();
          const breaking = boss.guardBreaking;
          const keepsCooldown = boss.guardReadyAt === readyAt;
          hit();
          return { ...broken, push, breaking, keepsCooldown, stunAfterFollowup: boss.stun };
        });

        reset();
        player.position.z = .50;
        hit();
        player.direction = direction.clone().normalize();
        const beforeBlue = boss.position.clone();
        player.castBlue();
        player.updateTechniques(.10, false);
        const blue = { guard: boss.guarding, breaking: boss.guardBreaking, pulled: boss.position.distanceTo(beforeBlue) };

        const disabled = ['stun', 'dismantle', 'windup', 'air', 'transition', 'finale'].map(state => {
          reset();
          if (state === 'stun') {
            hit();
            domain.enter('CLASH');
            domain.round = 1;
            domain.tryVoidStun();
          }
          if (state === 'dismantle') boss.start('DISMANTLE');
          if (state === 'windup') { domain.phase = 2; boss.endgameArts.forceSpaceSlash(); }
          if (state === 'air') boss.position.y = .40;
          if (state === 'transition') domain.enter('ZERO');
          if (state === 'finale') { domain.phase = 2; boss.hp = game.finale.threshold; game.finale.checkThreshold(true); }
          return hit();
        });

        const hard = boss.hard ? ['amplified', 'poise'].map(state => {
          reset();
          hit();
          if (state === 'amplified') boss.ampTime = 1;
          else boss.poiseUntil = 1;
          return { hit: hit(), red: hit(95, 'red'), broken: boss.guardBreaking };
        }) : [];

        reset();
        domain.round = 2;
        domain.enter('CLASH');
        domain.voidStunReadyAt = Infinity;
        boss.updateStatus(1 / 60);
        const before = domain.maintenance;
        const tightOpening = hit();
        const tightCooldown = boss.guardReadyAt;
        game.time = tightCooldown;
        const tightHit = hit(46);
        const spent = before - domain.maintenance;
        const tightBreak = hit(95, 'red');
        const tightFollowup = hit(95, 'red');
        return { config: difficulty.sukunaGuard, first, duration, cooldown, block, counter, gap, hitStop, expired, stillCooling,
          missedFirst, second, third, fourth, breaks, blue, disabled, hard, tightOpening, tightCooldown, tightHit,
          spent, tightBreak, tightFollowup };
      } finally { Math.random = fixedRoll; game.resetBattle(); }
    }, preset.chance);
    assert.deepEqual(result.config, preset);
    near(result.first.damage, 38 * (1 - preset.reduction));
    assert.deepEqual([result.first.guard, result.first.result, result.first.stun], [true, 'blocked', 0]);
    near(result.duration, preset.duration);
    near(result.cooldown, preset.cooldown);
    assert.deepEqual([result.block.result, result.block.stun], ['blocked', 0]);
    assert.equal(result.counter, false);
    near(result.block.damage, 46 * (1 - preset.reduction));
    near(result.gap, .35);
    near(result.hitStop, .025);
    assert.equal(result.expired, false);
    near(result.stillCooling.damage, 38);
    assert.deepEqual([result.stillCooling, result.missedFirst, result.second, result.third, result.fourth]
      .map(hit => hit.guard), [false, false, true, false, true]);
    for (const [index, broken] of result.breaks.entries()) {
      near(broken.damage, [95, 60, 200, 230][index] * 1.10);
      assert.deepEqual([broken.guard, broken.breaking, broken.keepsCooldown], [false, true, true]);
      near(broken.stun, .45);
      near(broken.stunAfterFollowup, .45);
      near(broken.push, 3);
    }
    assert.ok(result.blue.guard && !result.blue.breaking && result.blue.pulled > 0);
    assert.ok(result.disabled.every((hit, index) => !hit.guard && hit.damage === (index === 5 ? 0 : 38)), JSON.stringify(result.disabled));
    for (const [i, entry] of result.hard.entries()) {
      assert.deepEqual([entry.hit.damage, entry.hit.guard, entry.red.guard, entry.broken], [38, false, false, false]);
      near(entry.red.damage, i === 0 ? 58.9 : 95);
    }
    assert.equal(result.tightOpening.guard, true);
    near(result.tightCooldown, preset.cooldown * 1.25);
    near(result.spent, (38 + 46) * (1 - preset.reduction));
    near(result.tightBreak.damage, 104.5);
    near(result.tightFollowup.damage, 95);
    if (label === '人外魔境') {
      const combo = await frame.evaluate(() => {
        const game = window.purpleGame;
        const { boss, player } = game;
        const random = Math.random;
        const practice = game.practice;
        const receive = boss.receive;
        const attempt = boss.tryGuardCounter;
        try {
          game.practice = true;
          return [0, 3].map(flow => {
            game.resetBattle();
            boss.hp = 100;
            boss.position.set(0, 0, 0);
            player.position.set(0, 0, 1.1);
            player.blackCooldown = 5;
            player.flow = flow;
            Math.random = () => 0;
            const records = [];
            boss.tryGuardCounter = function (...args) {
              const draw = Math.random;
              Math.random = () => .99;
              try { return attempt.apply(this, args); } finally { Math.random = draw; }
            };
            boss.receive = function (...args) {
              const result = receive.apply(this, args);
              records.push([player.machine.action, result, game.time, boss.hp, boss.guardCountering]);
              return result;
            };
            game.performAction('melee');
            let sent = false;
            for (let i = 0; i < 40 && records.length < 2; i++) {
              if (records.length === 1 && player.machine.cancelPhase && !sent) {
                sent = true;
                game.performAction('melee');
              }
              game.step(1 / 60);
              game.effects.update(1 / 60);
            }
            return { flow, records };
          });
        } finally {
          delete boss.receive;
          delete boss.tryGuardCounter;
          game.practice = practice;
          Math.random = random;
          game.resetBattle();
        }
      });
      for (const { flow, records } of combo) {
        assert.deepEqual(records.map(([action, result, , hp, counter]) => [action, result, +hp.toFixed(2), counter]),
          [['ATTACK_1', 'blocked', 82.32, false], ['ATTACK_2', 'blocked', 60.48, true]]);
        near(records[1][2] - records[0][2], flow ? .199 : .225, .027);
      }
      console.log(JSON.stringify({ realMeleeCombo: combo }));
    }
    console.log(JSON.stringify({ sukunaGuardRules: label, ...result }));
  }
}

async function checkMeleeGuardRate(frame) {
  const results = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss } = game;
    const random = Math.random;
    const seed = 832619;
    const spacing = .35;
    try {
      return ['gojo', 'sukuna'].map(defender => {
        game.resetBattle();
        let state = seed;
        Math.random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
        boss.counterAt = Infinity;
        let blocked = 0;
        for (let i = 0; i < 20; i++) {
          game.time = i * spacing;
          boss.position.set(0, 0, 0);
          player.position.set(0, 0, .95);
          if (defender === 'gojo') {
            const hp = player.hp;
            player.stun = 0;
            boss.start('DEBUG_MELEE', true);
            boss.rushStage = 'striking';
            boss.rushTime = .18;
            boss.rush(1 / 60, player);
            if (player.hp >= hp) throw new Error('Gojo melee sample missed');
            if (player.autoGuardAt === game.time) blocked++;
          } else {
            const hp = boss.hp;
            const attack = `ATTACK_${i % 3 + 1}`;
            player.blackCooldown = 5;
            player.machine.start(attack);
            player.direction = player.position.clone().set(0, 0, -1);
            player.strike(attack, player.machine.definitions[attack], 1, false);
            if (boss.hp >= hp) throw new Error('Sukuna melee sample missed');
            if (boss.guardLast && boss.guardReadyAt > game.time) blocked++;
          }
        }
        return { defender, blocked, hits: 20 - blocked, rate: blocked / 20, spacing, seed };
      });
    } finally {
      Math.random = random;
      game.resetBattle();
    }
  });
  console.log(JSON.stringify({ meleeGuardRate: results }));
  assert.ok(results[0].rate >= .15 && results[0].rate <= .50 && results[1].rate >= .20 && results[1].rate <= .55, JSON.stringify(results));
}

async function checkSukunaGuardCombat(frame) {
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await checkSukunaGuardRules(frame);
  await frame.locator('#difficulty-options button').filter({ hasText: '新宿决战' }).click();
  await frame.locator('#cover [data-render-quality]').selectOption('original');
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  await checkMeleeGuardRate(frame);
  const melee = () => frame.locator('#arena').click({ position: { x: 475, y: 410 } });
  const sampleCount = await frame.evaluate(() => probe.samples.length);
  for (const next of ['attack', 'red']) {
    await frame.evaluate(next => {
      const game = window.purpleGame;
      const { player, boss, effects, world } = game;
      game.resetBattle();
      player.blackCooldown = 5;
      boss.position.copy(player.position).z -= 1.25;
      const decide = boss.tryGuard;
      const receive = boss.receive;
      const update = player.updateFighter;
      const hits = window.sukunaGuardHits = [];
      const render = world.render;
      const effectName = next === 'attack' ? 'sukuna-guard' : 'sukuna-guard-break';
      boss.tryGuard = function () {
        const roll = Math.random;
        Math.random = () => 0;
        try { return decide.call(this); } finally { Math.random = roll; }
      };
      boss.receive = function (damage, direction, stun, source) {
        const hp = this.hp;
        const guardPose = this.actor.clip;
        const result = receive.call(this, damage, direction, stun, source);
        const impact = effects.effects.find(({ object }) => object.name === effectName);
        hits.push({ source, damage: hp - this.hp, result, guard: this.guarding, stun: this.stun, breaking: this.guardBreaking,
          guardPose, hitStop: effects.hitStop, effect: impact && { duration: impact.duration,
            brightness: Math.max(...impact.object.children.map(({ material }) => Math.max(...material.color.toArray()))) } });
        return result;
      };
      let sent = false;
      player.updateFighter = function (...args) {
        const ready = this.recoveringPunch && (next === 'red' || game.time + .13 >= boss.guardReadyAt);
        if (hits.length === 1 && !sent && ready) {
          sent = true;
          if (next === 'attack') this.buffer('attack');
          else for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { code: 'KeyE', bubbles: true }));
        }
        return update.apply(this, args);
      };
      world.render = function (...args) {
        render.apply(this, args);
        const hit = hits[1];
        const impact = effects.effects.find(({ object }) => object.name === effectName);
        if (impact && hit && hit.newWhitePixels === undefined) {
          hit.newWhitePixels = measureGuardWhitePixels(world.renderer.domElement, impact.object, () => render.apply(this, args));
          hit.bloom = world.bloom.enabled;
          hit.flash = Math.max(effects.invertFrames, ...world.lights.map(({ light }) => light.intensity));
        }
      };
    }, next);
    try {
      await melee();
      await frame.waitForFunction(() => sukunaGuardHits.length === 2);
      await frame.waitForFunction(() => sukunaGuardHits[1].newWhitePixels !== undefined);
      const [first, followup] = await frame.evaluate(() => sukunaGuardHits);
      assert.ok(first.guard);
      near(first.damage, 22.1);
      assert.equal(followup.guardPose, 'Sukuna_Guard');
      if (next === 'attack') {
        assert.deepEqual([followup.source, followup.result, followup.stun, followup.guard], ['punch', 'blocked', 0, true]);
        near(followup.damage, 27.3);
        near(followup.hitStop, .025);
        assert.ok(followup.effect.duration <= .18 && followup.effect.brightness < .92);
        assert.ok(followup.bloom && followup.newWhitePixels < 60);
      } else {
        assert.deepEqual([followup.source, followup.breaking, followup.guard], ['red', true, false]);
        near(followup.damage, 104.5);
        near(followup.stun, .45);
        assert.ok(followup.effect.duration <= .18 && followup.effect.brightness < .92 && followup.bloom);
        assert.ok(followup.newWhitePixels < 60 && followup.flash > 0 && followup.flash < 25, JSON.stringify(followup));
        await frame.locator('#guard-break').waitFor();
        await fit(frame, ['#guard-break', '#player-meter', '#boss-meter']);
        assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await frame.waitForFunction(() => window.purpleGame.boss.actor.clip === 'Sukuna_GuardBreak');
      }
      console.log(JSON.stringify({ sukunaGuardCombat: next, first, followup }));
    } finally {
      await frame.evaluate(() => {
        const { boss, player, world } = window.purpleGame;
        delete boss.tryGuard;
        delete boss.receive;
        delete player.updateFighter;
        delete world.render;
      });
    }
  }
  const samples = await frame.evaluate(count => probe.samples.slice(count), sampleCount);
  const block = samples.find(sample => sample.file === 'sfx_sukuna_guard');
  const broken = samples.find(sample => sample.file === 'sfx_sukuna_guard_break');
  assert.ok(block?.rate >= .94 - .001 && block.rate <= 1.07 + .001);
  assert.ok(broken?.rate >= .97 - .001 && broken.rate <= 1.03 + .001);
  console.log(JSON.stringify({ sukunaGuardSounds: { block, broken } }));

  const feedback = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, effects, camera, world } = game;
    const calls = [];
    const methods = [[effects, 'blackFlash'], [effects, 'purple'], [camera, 'blackFlash'], [camera, 'impact'], [world, 'flare']];
    for (const [target, name] of methods) {
      const original = target[name];
      target[name] = function (...args) {
        calls.push([target === effects ? 'effect' : target === camera ? 'camera' : 'world', name, args[2], args[3]]);
        return original.apply(this, args);
      };
    }
    try {
      return ['black', 'local', 'ranged'].map(art => {
        game.resetBattle();
        player.position.set(0, 0, 1.45);
        boss.position.set(0, 0, 0);
        player.direction.set(0, 0, -1);
        boss.guardUntil = game.time + .38;
        const hp = boss.hp;
        if (art === 'local') player.castBlue();
        calls.length = 0;
        if (art === 'black') {
          player.forceBlack = true;
          game.performAction('melee');
          for (let i = 0; i < 20 && !boss.guardBreaking; i++) game.step(1 / 60);
        } else if (art === 'local') player.detonate();
        else {
          player.castRangedPurple();
          for (let i = 0; i < 8 && player.rangedPurple; i++) player.updateRangedPurple(1 / 60);
        }
        const flare = Math.max(...calls.filter(([target,,,duration]) => target === 'world' && (art !== 'local' || duration === .72)).map(([, , power]) => power));
        return { art, broken: boss.guardBreaking, damage: hp - boss.hp, inverted: effects.invertFrames > 0,
          visuals: calls.map(([target, name]) => `${target}.${name}`), flare };
      });
    } finally {
      for (const [target, name] of methods) delete target[name];
      game.resetBattle();
    }
  });
  assert.ok(feedback.every(({ broken, flare }) => broken && flare > 0 && flare < 60), JSON.stringify(feedback));
  assert.deepEqual(feedback.map(({ damage, inverted }) => [+damage.toFixed(2), inverted]), [[74.8, true], [220, true], [253, false]]);
  for (const [index, names] of [['effect.blackFlash', 'camera.blackFlash'], ['effect.purple', 'camera.impact'], ['effect.purple', 'camera.impact']].entries()) {
    assert.ok(names.every(name => feedback[index].visuals.includes(name)), JSON.stringify(feedback[index]));
  }
  console.log(JSON.stringify({ guardBreakFeedback: feedback }));
}

async function checkSukunaGuardClash(frame, key) {
  const locate = selector => frame.locator(selector);
  const waitState = state => frame.waitForFunction(state => window.purpleGame.domain.state === state, state);
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await locate('#cover [data-render-quality]').selectOption('fast');
  await locate('#start').click();
  await locate('#cut.slashing').waitFor({ state: 'hidden' });
  await key('6');
  await waitState('DOMAIN_REACT_WINDOW');
  await key('g');
  await waitState('CLASH');
  await key('6');
  await waitState('BURNOUT');
  await key('r');
  await key('g');
  await frame.waitForFunction(() => window.purpleGame.domain.tight);
  const result = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { boss, domain, effects, player } = game;
    const maintenanceStart = domain.maintenanceMax;
    const hpStart = boss.hp;
    const timeStart = game.time;
    const step = 1 / 60;
    const bossMoves = new Set();
    const received = [];
    const receive = boss.receive;
    const random = Math.random;
    let seed = 832619;
    // Fix the random stream while the full AI and normal attack entry points run at 60 Hz.
    Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    boss.receive = function (damage, direction, stun, source) {
      const before = domain.maintenance;
      const result = receive.call(this, damage, direction, stun, source);
      received.push({ source, result, spent: before - domain.maintenance });
      return result;
    };
    try {
      for (let i = 0; domain.tight && player.hp > 0 && i < 22 * 60; i++) {
        bossMoves.add(boss.state);
        const distance = boss.position.distanceTo(player.position);
        if (!player.stun && player.machine.action === 'IDLE') {
          if (player.purpleReady && distance < 10) game.performAction('purple');
          else if (player.cooldowns.RED <= 0 && distance < 9) game.performAction('red');
          else if (distance < 2.35 && !player.machine.queue.length) player.buffer('attack');
        }
        game.step(step);
        effects.update(step);
        effects.afterRender();
      }
      return { ai: !game.practice, state: domain.state, hp: player.hp, maintenanceStart, maintenance: domain.maintenance, elapsed: game.time - timeStart,
        bossHpLoss: hpStart - boss.hp, bossMoves: [...bossMoves], received };
    } finally {
      delete boss.receive;
      Math.random = random;
    }
  });
  assert.ok(result.ai && result.hp > 0 && result.bossMoves.includes('DOMAIN_AMP_RUSH'), JSON.stringify(result));
  assert.equal(result.maintenanceStart, 1100);
  assert.ok(['ZERO', 'REVEAL','CLASH'].includes(result.state), JSON.stringify(result));
  assert.ok(result.elapsed > 0 && result.elapsed <= 22.01);
  assert.ok(result.maintenance < 800 && result.received.some(hit => hit.source === 'rangedPurple'), JSON.stringify(result));
  if (result.state !== 'ZERO') await key('7');
  await frame.waitForFunction(() => window.purpleGame.domain.phase === 2);
  await key('8');
  await locate('#finale-status strong').filter({ hasText: '[Q]' }).waitFor();
  await key('q');
  await locate('#finale-status[data-ready=true]').waitFor();
  await key('e');
  await locate('body[data-state=GAMEOVER]').waitFor({ state: 'attached' });
  assert.equal(await locate('#result').textContent(), '也就是说，是五条悟赢了');
  console.log(JSON.stringify({ sukunaGuardClash: { ...result, phaseTwoVictory: true } }));
}

async function checkGuardCounter(frame) {
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await frame.locator('#difficulty-options button').filter({ hasText: '人外魔境' }).click();
  await frame.locator('#cover [data-render-quality]').selectOption('original');
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await frame.waitForFunction(() => window.purpleGame.audio.battleSamples.decoded.size === 28);
  const beforeAudio = await frame.evaluate(() => probe.samples.length);
  const checks = await frame.evaluate(() => {
    const game = window.purpleGame;
    const { player, boss, domain, effects, finale } = game;
    const step = 1 / 60;
    const draw = Math.random;
    const receive = player.receive;
    const incoming = boss.position.clone().set(0, 0, -3);
    const punch = () => boss.receive(38, incoming, .12, 'punch');
    const gap = () => player.position.distanceTo(boss.position);
    const protection = () => [boss.ampTime, boss.ampReadyAt, boss.poiseUntil];
    const status = () => ({ active: boss.guardCountering, flame: Boolean(effects.group.getObjectByName('sukuna-counter-flame')) });
    const tick = n => {
      for (let i = 0; i < n; i++) {
        game.step(step);
        effects.update(step);
        effects.afterRender();
      }
    };
    const prime = (tight = false) => {
      Math.random = draw;
      game.resetBattle();
      boss.position.set(0, 0, 0);
      player.position.set(0, 0, 1.20);
      player.blackCooldown = 6;
      if (tight) {
        domain.round = 2;
        domain.enter('CLASH');
        domain.voidStunReadyAt = Infinity;
        boss.updateStatus(step);
      }
      Math.random = () => 0;
    };
    const begin = (tight = false, chance = 0) => {
      prime(tight);
      const rolls = [0, chance];
      Math.random = () => rolls.shift() ?? 0;
      return punch();
    };
    try {
      const odds = [[false, .779], [false, .78], [true, .779], [true, .78]].map(([tight, chance]) => {
        prime(tight);
        const before = protection();
        const startGap = gap();
        const rolls = [0, chance];
        Math.random = () => rolls.shift() ?? 0;
        const result = punch();
        const first = { ...status(), guard: boss.guarding, result, displacement: gap() - startGap };
        let second = null;
        if (!first.active) {
          game.time += .31;
          const rolls = [0, .99];
          Math.random = () => rolls.shift() ?? .99;
          const beforeSecond = gap();
          const result = punch();
          second = { ...status(), result, displacement: gap() - beforeSecond };
        }
        const hp = boss.hp;
        const shieldLeft = boss.guarding;
        const sameFlame = boss.guardCounterFlame;
        const follow = punch();
        return { tight, chance, first, second, cooldown: boss.guardReadyAt - game.time, counterCooldown: boss.guardCounterReadyAt - game.time,
          shieldLeft, follow, damage: hp - boss.hp,
          oneFlame: sameFlame === boss.guardCounterFlame, before, after: protection() };
      });
      const forbidden = ['black', 'red', 'purple'].map(source => {
        begin(false, .99);
        boss.receive(90, incoming, .33, source);
        return { ...status(), broken: boss.guardBreaking };
      });

      const strikes = ['greed', 'stop', 'dash'].map(mode => {
        begin();
        const events = [];
        player.receive = function (damage, direction, heavy, source) {
          const hp = this.hp;
          const stun = this.stun;
          const action = this.machine.action;
          const infinity = this.infinityActive;
          const result = receive.call(this, damage, direction, heavy, source);
          events.push({ damage, source, result, action, infinity, lost: hp - this.hp, stunAdded: this.stun - stun, time: boss.elapsed });
          return result;
        };
        if (mode === 'greed') {
          tick(5);
          player.begin('ATTACK_3');
          tick(5);
        } else tick(10);
        const signal = { ...status(), pose: boss.actor.clip, playerHp: player.hp };
        if (mode === 'dash') player.buffer('dash');
        if (mode === 'stop') domain.guard = true;
        let counterEnd = 0;
        for (let i = 0; i < 40 && boss.guardCountering; i++) {
          counterEnd = boss.elapsed + step;
          tick(1);
        }
        const end = { ...status(), playerHp: player.hp };
        delete player.receive;
        return { mode, signal, events, end, counterEnd, protection: protection() };
      });

      const interrupts = [false, true].map(tight => {
        begin(tight);
        const hp = boss.hp;
        const playerHp = player.hp;
        game.performAction('red');
        for (let i = 0; i < 30 && boss.guardCountering; i++) tick(1);
        return { ...status(), tight, redDamage: hp - boss.hp, playerLoss: playerHp - player.hp, stun: boss.stun, broken: boss.guardBreaking };
      });

      const cancellations = ['reaction', 'opening', 'zero', 'void', 'finale', 'freeze', 'reset'].map(event => {
        begin();
        const before = status();
        if (event === 'reaction') domain.react();
        if (event === 'opening') domain.open(1, 'dual');
        if (event === 'zero') domain.zero();
        if (event === 'void') { domain.round = 1; domain.enter('CLASH'); domain.tryVoidStun(); }
        if (event === 'finale') { domain.phase = 2; boss.hp = finale.threshold; finale.checkThreshold(true); }
        if (event === 'freeze') game.setFrameFreeze(true);
        if (event === 'reset') game.resetBattle();
        return { event, before, after: status() };
      });
      const dense = [false, true].map(tight => {
        prime(tight);
        const triggers = [];
        let blocks = 0;
        for (let i = 0; i < 16 && triggers.length < 2; i++) {
          boss.position.set(0, 0, 0);
          player.position.set(0, 0, 1.2);
          const active = boss.guardCountering;
          if (punch() === 'blocked') blocks++;
          if (!active && boss.guardCountering) triggers.push({ time: game.time, readyAt: boss.guardCounterReadyAt });
          tick(21);
        }
        return { tight, blocks, triggers };
      });
      return { odds, forbidden, strikes, interrupts, cancellations, dense };
    } finally {
      delete player.receive;
      Math.random = draw;
      game.resetBattle();
    }
  });
  assert.deepEqual(checks.odds.map(({ first }) => first.active), [true, false, true, false]);
  for (const { tight, first, second, before, after, damage, shieldLeft, follow, oneFlame, cooldown, counterCooldown } of checks.odds) {
    assert.equal(first.result, 'blocked');
    near(first.displacement, first.active ? 0 : .35);
    if (second) assert.deepEqual(second, { active: true, flame: true, result: 'blocked', displacement: 0 });
    assert.deepEqual([shieldLeft, follow, oneFlame], [false, false, true]);
    near(cooldown, tight ? .15 : .12);
    near(counterCooldown, tight ? 3.2 : 2.4);
    near(damage, 38);
    assert.deepEqual(before, after);
  }
  for (const { tight, blocks, triggers } of checks.dense) {
    const counterCooldown = tight ? 3.2 : 2.4;
    assert.ok(blocks >= Math.floor(counterCooldown / .35) && triggers.length === 2, JSON.stringify({ tight, blocks, triggers }));
    near(triggers[0].readyAt - triggers[0].time, counterCooldown);
    assert.ok(triggers[1].time >= triggers[0].readyAt, JSON.stringify(triggers));
  }
  assert.ok(checks.forbidden.every(entry => entry.broken && !entry.active && !entry.flame));
  const [greed, stop, dash] = checks.strikes;
  for (const strike of checks.strikes) {
    assert.deepEqual(strike.signal, { active: true, flame: true, pose: 'Sukuna_GuardCounter', playerHp: 1600 });
    assert.ok(!strike.end.active && !strike.end.flame);
    assert.deepEqual(strike.protection, [0, 0, 0]);
  }
  assert.equal(greed.events.length, 1);
  assert.deepEqual([greed.events[0].action, greed.events[0].infinity, greed.events[0].result, greed.events[0].source], ['ATTACK_3', true, true, 'melee']);
  near(greed.events[0].time, .28, 1 / 60);
  near(greed.events[0].lost, 71.28);
  near(greed.events[0].stunAdded, .28);
  near(greed.counterEnd - greed.events[0].time, .28, 1 / 60);
  assert.equal(stop.events.length, 1);
  assert.deepEqual([stop.events[0].action, stop.events[0].result, stop.events[0].stunAdded], ['IDLE', 'parried', 0]);
  near(stop.events[0].lost, 24.948);
  assert.equal(dash.end.playerHp, 1600);
  assert.ok(checks.interrupts.every(entry => !entry.active && !entry.flame && entry.redDamage === 95 && entry.stun > .40
    && entry.playerLoss === 0 && !entry.broken), JSON.stringify(checks.interrupts));
  assert.ok(checks.cancellations.every(({ before, after }) => before.active && before.flame && !after.active && !after.flame));

  await frame.evaluate(() => {
    const { player, boss, world, effects } = window.purpleGame;
    boss.position.set(0, 0, 0);
    player.position.set(0, 0, 1.40);
    player.blackCooldown = 6;
    const decide = boss.tryGuard;
    boss.tryGuard = function () {
      const draw = Math.random;
      Math.random = () => 0;
      try { return decide.call(this); } finally { Math.random = draw; }
    };
    const counter = boss.tryGuardCounter;
    boss.tryGuardCounter = function () {
      const draw = Math.random;
      Math.random = () => 0;
      try { return counter.call(this); } finally { Math.random = draw; }
    };
    const render = world.render;
    window.guardCounterVisual = null;
    world.render = function (...args) {
      render.apply(this, args);
      const flame = effects.effects.find(({ object }) => object.name === 'sukuna-counter-flame');
      if (!flame || flame.age < .06 || guardCounterVisual) return;
      window.guardCounterVisual = { bloom: world.bloom.enabled, age: boss.elapsed,
        handError: flame.object.position.distanceTo(boss.actor.hand('R')),
        white: measureGuardWhitePixels(world.renderer.domElement, flame.object, () => render.apply(this, args)),
        overflow: document.documentElement.scrollWidth - innerWidth };
    };
  });
  await frame.locator('#arena').click({ position: { x: 475, y: 410 } });
  await frame.waitForFunction(() => window.guardCounterVisual);
  const visual = await frame.evaluate(() => {
    const { world, boss, effects } = window.purpleGame;
    delete world.render;
    delete boss.tryGuard;
    delete boss.tryGuardCounter;
    const visual = guardCounterVisual;
    // Use the real pause entry while the effect is present, independently of Playwright sampling time.
    if (!boss.guardCountering) boss.start('GUARD_COUNTER', true);
    window.purpleGame.openPause();
    return { ...visual, paused: window.purpleGame.state, active: boss.guardCountering,
      flame: Boolean(effects.group.getObjectByName('sukuna-counter-flame')) };
  });
  assert.ok(visual.bloom && visual.age < .28 && visual.white < 60 && visual.overflow <= 0);
  near(visual.handError, 0);
  assert.deepEqual([visual.paused, visual.active, visual.flame], ['PAUSED', false, false]);
  const samples = await frame.evaluate(before => probe.samples.slice(before), beforeAudio);
  assert.ok(samples.some(sample => sample.file === 'sfx_sukuna_swing' && Math.abs(sample.rate - 1.24) < .003 && sample.duration === .14));
  assert.ok(samples.some(sample => sample.file === 'sfx_sukuna_hit'));
  console.log(JSON.stringify({ guardCounter: checks, visual }));
}

async function checkDebugControls(frame, key) {
  await frame.evaluate(() => window.purpleGame.returnToTitle());
  await frame.locator('#difficulty-options button').filter({ hasText: '新宿决战' }).click();
  await frame.locator('#practice').click();
  await frame.locator('#cut.slashing').waitFor({ state: 'hidden' });
  await fit(frame, ['.debug', '#debug-badge', '#practice-hint']);
  assert.deepEqual(await frame.evaluate(() => {
    const untouched = ['F6', 'F7', 'F8', 'F9'].map(code => ({ code }));
    untouched.push({ code: 'Digit9', ctrlKey: true }, { code: 'Digit9', altKey: true }, { code: 'Digit9', metaKey: true });
    return untouched.map(init => document.dispatchEvent(new KeyboardEvent('keydown', { ...init, cancelable: true })));
  }), Array(7).fill(true));
  await key('1');
  await frame.waitForFunction(() => window.purpleGame.boss.rushStage === 'striking');
  await frame.evaluate(() => window.purpleGame.resetBattle());
  await key('Numpad2');
  await frame.waitForFunction(() => {
    const { boss, hud } = window.purpleGame;
    return boss.emitted === 3 && hud.narration.dataset.event === 'infinity';
  });
  await frame.waitForFunction(() => window.purpleGame.boss.state === 'STALK_STRAFE' && !window.purpleGame.boss.slashes.length);
  await key('3');
  await frame.waitForFunction(() => document.querySelector('#narration').textContent.includes('1/4'));
  await key('4');
  assert.ok(await frame.evaluate(() => window.purpleGame.player.forceBlack));
  await key('5');
  await frame.locator('#freeze').waitFor();
  await key('Numpad5');
  await frame.locator('#freeze').waitFor({ state: 'hidden' });
  await frame.evaluate(() => window.purpleGame.resetBattle());
  await key('9');
  await frame.waitForFunction(() => window.purpleGame.domain.phase === 1 && Math.abs(window.purpleGame.player.hp - 1566) < .01);

  await frame.evaluate(() => {
    const { player } = window.purpleGame;
    window.purpleGame.resetBattle();
    Object.assign(player.cooldowns, { DASH: .32, BLUE: 7, RED: 3.5, PURPLE: 12 });
    player.charges = 0;
    player.recharge = 1.4;
  });
  await key('Shift+Digit7');
  assert.equal(await frame.locator('#debug-no-cooldown').textContent(), '无 CD ON');
  const abilityStatus = () => frame.evaluate(() => {
    const { player } = window.purpleGame;
    return [player.charges, player.recharge, ...Object.values(player.cooldowns)];
  });
  assert.deepEqual(await abilityStatus(), [2, 0, 0, 0, 0, 0]);
  for (const [binding, action] of [['Space', 'DASH'], ['q', 'BLUE'], ['e', 'RED'], ['e', 'RED']]) {
    await key(binding);
    await frame.waitForFunction(action => window.purpleGame.player.machine.action === action, action);
    assert.deepEqual(await abilityStatus(), [2, 0, 0, 0, 0, 0]);
    await frame.waitForFunction(() => window.purpleGame.player.machine.action === 'IDLE');
  }
  await frame.evaluate(() => {
    for (const code of ['KeyQ', 'KeyE']) {
      for (const type of ['keydown', 'keyup']) document.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
    }
  });
  await frame.waitForFunction(() => window.purpleGame.player.machine.action === 'PURPLE');
  assert.deepEqual(await abilityStatus(), [2, 0, 0, 0, 0, 0]);
  await key('Shift+Digit9');
  await key('Shift+Digit7');
  await key('Shift+Digit8');
  assert.deepEqual(await frame.evaluate(() => {
    const { debugNoCooldown, boss } = window.purpleGame;
    return [debugNoCooldown, boss.state];
  }), [false, 'STALK_STRAFE']);
  await key('Shift+Digit9');
  await frame.evaluate(() => {
    const game = window.purpleGame;
    game.resetBattle();
    game.player.autoGuardLast = false;
    const decide = game.player.tryAutoGuard;
    game.player.tryAutoGuard = function (...args) {
      const random = Math.random;
      Math.random = () => 0;
      try { return decide.apply(this, args); } finally { Math.random = random; delete this.tryAutoGuard; }
    };
    game.player.autoGuardWindowUntil = game.time + 2.2;
  });
  await key('Shift+Digit8');
  await frame.locator('#auto-guard').waitFor();
  await frame.waitForFunction(() => window.purpleGame.boss.state === 'STALK_STRAFE');
  assert.deepEqual(await frame.evaluate(() => {
    const { player, boss } = window.purpleGame;
    return [+player.hp.toFixed(1), player.stun, boss.ampTime, boss.ampReadyAt, boss.state];
  }), [1775.7, 0, 0, 0, 'STALK_STRAFE']);
  await key('Shift+Digit6');
  assert.equal(await frame.locator('#debug-invincible').textContent(), '双方无敌 ON');
  await key('Shift+Digit6');
  assert.equal(await frame.locator('#debug-invincible').textContent(), '双方无敌 OFF');
  await key('Shift+Digit6');
  await frame.evaluate(() => {
    const { player } = window.purpleGame;
    const decide = player.tryAutoGuard;
    player.tryAutoGuard = function (...args) {
      const draw = Math.random;
      Math.random = () => .99;
      try { return decide.apply(this, args); } finally { Math.random = draw; delete this.tryAutoGuard; }
    };
  });
  await key('Shift+Digit8');
  await frame.waitForFunction(() => window.purpleGame.player.stun > 0);
  near(await frame.evaluate(() => window.purpleGame.player.hp), 1775.7);
  await frame.waitForFunction(() => window.purpleGame.player.stun === 0);
  await key('e');
  await frame.waitForFunction(() => window.purpleGame.boss.stun > 0);
  assert.equal(await frame.evaluate(() => window.purpleGame.boss.hp), 2100);
  await key('6');
  await frame.waitForFunction(() => window.purpleGame.domain.reacting);
  await key('6');
  await frame.waitForFunction(() => window.purpleGame.domain.inClash);
  await key('6');
  await frame.waitForFunction(() => window.purpleGame.domain.state === 'BURNOUT');
  await frame.waitForFunction(() => window.purpleGame.domain.elapsed >= .2);
  near(await frame.evaluate(() => window.purpleGame.player.hp), 1775.7);
  await key('7');
  await frame.waitForFunction(() => window.purpleGame.domain.phase === 2);
  assert.deepEqual(await frame.evaluate(() => {
    const {boss}=window.purpleGame;
    return [boss.hp,boss.maxHP,boss.phaseBar,...[...document.querySelectorAll('#boss-phases i')].map(pip=>pip.dataset.filled)];
  }),[1900,1900,2,'false','true']);
  await key('8');
  await frame.waitForFunction(() => window.purpleGame.finale.state === 'CLIMAX_41S');
  assert.equal(await frame.evaluate(() => window.purpleGame.boss.hp), 1900);
  await key('q');
  await frame.locator('#finale-status[data-ready=true]').waitFor();
  await key('e');
  assert.equal(await frame.evaluate(() => window.purpleGame.finale.state), 'READY');
  await key('Shift+Digit9');
  assert.equal(await frame.locator('#debug-invincible').textContent(), '双方无敌 OFF');
  await key('Shift+Digit6');
  assert.equal(await frame.locator('#debug-invincible').textContent(), '双方无敌 OFF');
  await key('Shift+Digit9');
  await key('0');
  await frame.waitForFunction(() => window.purpleGame.state === 'CHAPTER');
  console.log(JSON.stringify({ debugControls: '0–9, Numpad and Shift+6–9 passed' }));
}

async function exercise(browser, url, mobile) {
    const page = await browser.newPage(mobile
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
      : { viewport: { width: 1024, height: 580 } });
    try {
    const errors = [], responses = new Map();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(request.url() + ' ' + request.failure()?.errorText));
    page.on('response', response => {
      const resource = response.url();
      if (resource.startsWith('data:') || resource.startsWith('blob:')) return;
      if (!resource.startsWith(url + '/') || response.status() !== 200 || response.headers()['access-control-allow-origin']) errors.push(resource);
      responses.set(resource.slice(url.length), response.status());
    });
    await page.addInitScript(() => {
      window.probe = { fetches: [], xhr: [], tracks: [], samples: [], sampleStops: [], decodedSamples: [],
        resumes: [], suspended: false, shrineDraws: 0, view: [], overflow: [0, 0] };
      window.measureGuardWhitePixels = (canvas, object, render) => {
        const comparison = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true });
        const snapshot = () => {
          comparison.drawImage(canvas, 0, 0);
          return comparison.getImageData(0, 0, canvas.width, canvas.height).data;
        };
        const visible = snapshot();
        object.visible = false;
        render();
        const hidden = snapshot();
        object.visible = true;
        render();
        let count = 0;
        for (let i = 0; i < visible.length; i += 4) {
          if (Math.min(visible[i], visible[i + 1], visible[i + 2]) >= 245 && Math.min(hidden[i], hidden[i + 1], hidden[i + 2]) < 245)
            count++;
        }
        return count;
      };
      function measureCutin() {
        const { player } = window.purpleGame ?? {};
        if (player?.machine.action === 'PURPLE' || player?.rangedPurple ||
          document.querySelector('.domain-cutin-overlay:not([hidden])') && !document.querySelector('#domain-cutscene')?.hidden) {
          const root = document.documentElement;
          probe.overflow[0] = Math.max(probe.overflow[0], root.scrollWidth - innerWidth);
          probe.overflow[1] = Math.max(probe.overflow[1], root.scrollHeight - innerHeight);
        }
        requestAnimationFrame(measureCutin);
      }
      requestAnimationFrame(measureCutin);
      const resume = AudioContext.prototype.resume;
      AudioContext.prototype.resume = function () { probe.resumes.push(navigator.userActivation.isActive); return resume.call(this).then(() => { probe.suspended = false; }); };
      const suspend = AudioContext.prototype.suspend;
      AudioContext.prototype.suspend = function () { return suspend.call(this).then(() => { probe.suspended = true; }); };
      const uniforms = new WeakSet();
      const locateUniform = WebGL2RenderingContext.prototype.getUniformLocation;
      WebGL2RenderingContext.prototype.getUniformLocation = function (program, name) {
        const location = locateUniform.call(this, program, name);
        if (location && name === 'viewMatrix') uniforms.add(location);
        return location;
      };
      const matrix = WebGL2RenderingContext.prototype.uniformMatrix4fv;
      WebGL2RenderingContext.prototype.uniformMatrix4fv = function (location, transpose, values, ...args) {
        if (uniforms.has(location) && Math.abs(values[14]) > 2 && Math.abs(values[14]) < 18) probe.view = [...values.slice(12, 15)];
        return matrix.call(this, location, transpose, values, ...args);
      };
      const fetch = window.fetch;
      window.fetch = (...args) => { probe.fetches.push(String(args[0]?.url ?? args[0])); return fetch(...args); };
      const open = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (...args) { probe.xhr.push(args[1]); return open.apply(this, args); };
      const draw = WebGL2RenderingContext.prototype.drawElements;
      WebGL2RenderingContext.prototype.drawElements = function (mode, count, ...args) {
        if (count === 20856 || count === 13776) probe.shrineDraws++;
        return draw.call(this, mode, count, ...args);
      };
      const decoded = new WeakMap();
      const decode = BaseAudioContext.prototype.decodeAudioData;
      BaseAudioContext.prototype.decodeAudioData = function (bytes, ...args) {
        const file = Object.entries(window.__SHINJUKU_ASSETS__?.audio ?? {}).find(([, data]) =>
          Math.floor(data.length * .75) - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) === bytes.byteLength)?.[0];
        return decode.call(this, bytes, ...args).then(buffer => {
          if (file) decoded.set(buffer, file);
          if (file?.startsWith('sfx_')) probe.decodedSamples.push(file);
          return buffer;
        });
      };
      const start = AudioBufferSourceNode.prototype.start;
      const destinations = new WeakMap();
      const sourceTracks = new WeakMap();
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (destination, ...args) {
        destinations.set(this, destination);
        return connect.call(this, destination, ...args);
      };
      AudioBufferSourceNode.prototype.start = function (...args) {
        const file = decoded.get(this.buffer);
        const pan = destinations.get(destinations.get(this))?.pan?.value ?? null;
        if (file) probe.tracks.push([file, args[1] ?? 0, pan]);
        if (file === 'bgm_rainie_dj.mp3' && args[1] === 140) probe.climaxMusic = args[0];
        if (file?.startsWith('sfx_')) {
          const game = window.purpleGame;
          const destination = destinations.get(this);
          const track = { file, when: args[0], offset: args[1], duration: args[2], rate: this.playbackRate.value, loop: this.loop,
            filter: destination instanceof BiquadFilterNode ? destination.type : null, cutoff: destination.frequency?.value,
            bufferDuration: this.buffer.duration, launched: Boolean(game?.player.rangedPurple),
            exploded: Boolean(game?.finale.exploded), impactFrames: game?.finale.impactFrames };
          sourceTracks.set(this, track);
          probe.samples.push(track);
        }
        return start.apply(this, args);
      };
      const stop = AudioBufferSourceNode.prototype.stop;
      AudioBufferSourceNode.prototype.stop = function (stopAt, ...args) {
        const track = sourceTracks.get(this);
        if (track) probe.sampleStops.push({ file: track.file, offset: track.offset, stopAt });
        return stop.call(this, stopAt, ...args);
      };
    });
    let releasePack;
    const heldPack = new Promise(resolve => { releasePack = resolve; });
    await page.route('**/assets/character-data.js', async route => { await heldPack; await route.continue(); });
    await exposeGame(page);
    const child = page.waitForEvent('framenavigated', { predicate: frame => frame.url() === url + mount + 'index.html' });
    await page.goto(url, { waitUntil: 'commit' });
    const frame = await child;
    assert.equal(await frame.evaluate(() => window.origin), 'null');
    assert.equal(await frame.evaluate(() => { try { void localStorage.length; } catch (error) { return error.name; } }), 'SecurityError');
    const locate = selector => frame.locator(selector);
    const key = code => page.keyboard.press(code);
    const tap = selector => locate(selector)[mobile ? 'tap' : 'click']();
    await locate('#boot-progress-wrap').waitFor();
    for (const selector of ['#start','#title-controls','#cover [data-render-quality]']) assert.ok(await locate(selector).isDisabled());
    assert.match(await locate('#start').textContent(), /^加载中 \d{1,2}%\.\.\.$/);
    assert.ok(Number(await locate('#boot-progress').getAttribute('value')) < 100);
    releasePack();
    await locate('#cover').waitFor();
    await frame.waitForFunction(() => !document.querySelector('#start').disabled && document.querySelectorAll('.cutin-frame[data-loaded=true]').length === 2);
    await locate('#boot-progress-wrap').waitFor({ state: 'hidden' });
    assert.equal(await locate('#start').textContent(), '迎战');
    assert.ok(await locate('#standalone-tip').isVisible());
    const title = ['#game-title', '#start', '#cover .render-quality', '#cover-bgm',
      '#difficulty-options', '#difficulty-description', '.cover-quote', '#standalone-tip'];
    const fitBgm = async (selector, targets) => {
      const button = locate(selector);
      const box = await button.boundingBox();
      for (const text of ['BGM ON', 'BGM OFF']) {
        assert.equal(await button.textContent(), text);
        await fit(frame, targets);
        assert.ok(await button.evaluate(element => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return getComputedStyle(element).whiteSpace === 'nowrap' && range.getClientRects().length === 1
            && element.scrollWidth <= element.clientWidth && document.documentElement.scrollWidth <= innerWidth
            && document.documentElement.scrollHeight <= innerHeight;
        }));
        assert.deepEqual(await button.boundingBox(), box);
        await tap(selector);
      }
    };
    const coverLayout = async () => {
      await fitBgm('#cover-bgm', title);
      assert.ok(await frame.evaluate(() => {
        const rect = selector => document.querySelector(selector).getBoundingClientRect();
        return Math.abs(rect('#cover .render-quality').top - rect('#cover-bgm').top) < 5
          && rect('#difficulty-description').bottom <= rect('.cover-quote').top
          && rect('.cover-quote').bottom <= rect('#standalone-tip').top
          && document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight;
      }));
    };
    const state = name => locate(`body[data-state=${name}]`).waitFor({ state: 'attached' });
    if (mobile) {
      await locate('#rotate-guide').waitFor();
      assert.equal(await locate('#rotate-message').textContent(), '请将手机横屏游玩');
      for (const width of [667, 844]) {
        await page.setViewportSize({ width, height: width === 667 ? 375 : 390 });
        await locate('#rotate-guide').waitFor({ state: 'hidden' });
        await coverLayout();
      }
      assert.equal(await locate('#cover [data-render-quality]').inputValue(), 'fast');
      await locate('#cover [data-render-quality]').selectOption('original');
      await frame.waitForFunction(() => {
        const canvas = document.querySelector('#arena');
        return canvas.dataset.renderProfile === 'original' && canvas.width / canvas.clientWidth <= 1.5;
      });
      await locate('#cover [data-render-quality]').selectOption('fast');
      await tap('#start');
      await state('COMBAT');
      await locate('#cut.slashing').waitFor({ state: 'hidden' });
      await tap('#touch-pause');
      await state('PAUSED');
      await tap('#return-to-title');
      await state('TITLE');
    } else {
      for (const [width, height] of [[1024,580],[1440,900]]) {
        await page.setViewportSize({ width, height });
        await coverLayout();
      }
      await page.setViewportSize({ width: 1024, height: 580 });
      assert.equal(await locate('#touch-controls').isVisible(), false);
      assert.equal(await locate('#cover [data-render-quality]').inputValue(), 'auto');
      await tap('#title-controls');
      await tap('#key-dash');
      await key('n');
      assert.equal(await locate('#key-dash').textContent(), 'N');
      await tap('#reset-key-guide');
      await tap('#close-key-guide');
    }
    await locate('#cover [data-render-quality]').selectOption('fast');
    const bgmControls = async enabled => {
      for (const selector of ['#cover-bgm', '#hud-bgm', '#pause-bgm']) {
        assert.equal(await locate(selector).getAttribute('aria-pressed'), String(enabled));
        assert.equal(await locate(selector).textContent(), enabled ? 'BGM ON' : 'BGM OFF');
      }
    };
    await bgmControls(true);
    await tap('#cover-bgm');
    await bgmControls(false);
    await key('Shift+Digit9');
    await tap('#practice');
    await state('COMBAT');
    await locate('#cut.slashing').waitFor({ state: 'hidden' });
    assert.ok(await frame.evaluate(() => probe.resumes.includes(true)));
    await frame.evaluate(async () => { window.purpleGame = await window.__sandboxGame; });
    for (const [width, height] of mobile ? [[667, 375], [844, 390]] : [[1440, 900], [1024, 580]]) {
      await page.setViewportSize({ width, height });
      await frame.waitForFunction(([width, height]) => innerWidth === width && innerHeight === height, [width, height]);
      await checkGuardBadgeLayout(frame);
    }
    const muteAt = gain => frame.waitForFunction(gain => Math.abs(window.purpleGame.audio.music?.mute.gain.value - gain) < .001, gain);
    await muteAt(0);
    await tap('#hud-bgm');
    await bgmControls(true);
    await muteAt(1);
    assert.notEqual(await frame.evaluate(() => document.activeElement.id), 'hud-bgm');
    assert.notEqual(await frame.evaluate(() => window.purpleGame.player.machine.action), 'ATTACK_1');
    if (mobile) await tap('#touch-pause');
    else await key('Escape');
    await state('PAUSED');
    await tap('#pause-bgm');
    await bgmControls(false);
    await key('m');
    await bgmControls(true);
    await tap('#resume-fight');
    await state('COMBAT');
    await muteAt(1);
    if (mobile) {
      const touchTargets = ['#touch-stick', '#touch-pause', '#hud-bgm', '#player-meter', '#boss-meter', '#narration',
        ...['melee', 'dash', 'blue', 'red', 'purple', 'domain', 'simpleDomain', 'brainReset', 'rct'].map(action=>`[data-touch-action=${action}]`)];
      for (const width of [667, 844]) {
        await page.setViewportSize({ width, height: width === 667 ? 375 : 390 });
        await fitBgm('#hud-bgm', touchTargets);
        await preparePurple(frame);
        const purple = '[data-touch-action=purple]';
        await tap(purple);
        await frame.waitForFunction(() => window.purpleGame.boss.hp === window.purpleGame.boss.maxHP - 230);
        assert.match(await locate(purple + ' output').textContent(), /^1[01]\.\d+s$/);
      }
      await checkCleanRed(frame, () => tap('[data-touch-action=red]'));
      await preparePurple(frame);
      await locate('#arena').tap({ position: { x: 420, y: 185 } });
      await page.waitForTimeout(170);
      assert.equal(await locate('#combo').textContent(), '01–03');
      const cdp = await page.context().newCDPSession(page);
      const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
      const stick = await locate('#touch-stick').boundingBox();
      const attack = await locate('[data-touch-action=melee]').boundingBox();
      const before = await frame.evaluate(() => probe.view);
      await send('touchStart', [{ x: stick.x + stick.width * .82, y: stick.y + stick.height / 2, id: 1 }]);
      await frame.waitForFunction(before => probe.view.some((value, i) => Math.abs(value - before[i]) > .25), before);
      await send('touchStart', [{ x: stick.x + stick.width * .82, y: stick.y + stick.height / 2, id: 1 },
        { x: attack.x + attack.width / 2, y: attack.y + attack.height / 2, id: 2 }]);
      await frame.waitForFunction(() => document.querySelector('#combo').textContent === '01' &&
        document.querySelector('#touch-stick').style.getPropertyValue('--stick-x') !== '');
      await send('touchEnd', []);
      await frame.waitForFunction(() => !document.querySelector('#touch-stick').style.getPropertyValue('--stick-x'));
      await frame.evaluate(() => {
        const {player}=window.purpleGame;
        player.machine.clear();player.stun=0;player.hp=player.maxHP-300;
      });
      assert.equal(await locate('[data-touch-action=rct] output').textContent(), '2/2');
      await tap('[data-touch-action=rct]');
      await frame.waitForFunction(() => {
        const {player}=window.purpleGame;
        return player.rctActive && player.rctCharges===1 && player.infinityActive && document.querySelector('#player-meter').dataset.healing==='true';
      });
      assert.equal(await locate('[data-touch-action=rct] output').textContent(), '1/2');
      await frame.waitForFunction(() => {
        const {player}=window.purpleGame;
        return !player.rctActive && Math.abs(player.hp - (player.maxHP - 50)) < .5 && player.infinityActive;
      });
      await cdp.detach();
      await page.setViewportSize({ width: 390, height: 844 });
      await locate('#rotate-guide').waitFor();
      await frame.waitForFunction(() => probe.suspended);
      assert.equal(await locate('#touch-controls').isVisible(), false);
      await page.setViewportSize({ width: 844, height: 390 });
      await locate('#rotate-guide').waitFor({ state: 'hidden' });
      await state('COMBAT');
      await frame.waitForFunction(() => !probe.suspended);
    } else {
      assert.equal(await locate('#touch-controls').isVisible(), false);
      for (const [width, height] of [[1024, 580], [1440, 900]]) {
        await page.setViewportSize({ width, height });
        await fitBgm('#hud-bgm', ['#player-meter', '#boss-meter', '#hud-bgm']);
      }
      await page.setViewportSize({ width: 1024, height: 580 });
      const before = await frame.evaluate(() => probe.view);
      await page.keyboard.down('w');
      await frame.waitForFunction(before => probe.view.some((value, i) => Math.abs(value - before[i]) > .25), before);
      await page.keyboard.up('w');
      await locate('#arena').click({position:{x:475,y:410}});
      await frame.waitForFunction(() => document.querySelector('#combo').textContent === '01');
      await checkBattleSamples(frame, key);
      await checkCleanRed(frame, () => key('e'));
      await checkDesktopPurple(frame, key);
    }
    assert.equal(await frame.evaluate(() => probe.shrineDraws), 0);
    await key('6');
    await locate('#domain-react').waitFor();
    if (mobile) {
      assert.equal(await locate('[data-touch-action=domain]').getAttribute('data-guide'), 'true');
      await tap('[data-touch-action=domain]');
    } else await key('g');
    await locate('.domain-cutin-overlay[data-mode=dual]').waitFor();
    await locate('#domain-status[data-state=CLASH]').waitFor();
    await key('6');
    await locate('#domain-status[data-state=BURNOUT]').waitFor();
    await waitSample(frame, 'sfx_domain_shatter');
    if (mobile) assert.equal(await locate('[data-touch-action=purple]').getAttribute('data-locked'), 'true');
    await frame.waitForFunction(() => probe.shrineDraws > 0);
    if (mobile) {
      const guard = await locate('[data-touch-action=simpleDomain]').boundingBox();
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: guard.x + guard.width / 2, y: guard.y + guard.height / 2 }] });
      await frame.waitForFunction(() => document.querySelector('#simple-chip').dataset.guard === 'true');
      const parried = await frame.evaluate(() => {
        const { player, boss } = window.purpleGame;
        const direction = player.position.clone().sub(boss.position).setY(0).normalize();
        const roll = Math.random;
        Math.random = () => 0;
        try { return player.receive(60, direction, false, 'melee'); } finally { Math.random = roll; }
      });
      assert.equal(parried, 'parried');
      await locate('#auto-guard').waitFor();
      await fit(frame, ['#auto-guard', '#player-meter', '#boss-meter']);
      assert.ok(await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await frame.waitForFunction(() => document.querySelector('#simple-chip').dataset.guard === 'false');
      await cdp.detach();
    } else {
      await key('r');
      await key('g');
      await frame.waitForFunction(() => window.purpleGame.domain.tight);
      await frame.evaluate(() => {
        const { domain, audio } = window.purpleGame;
        const play = audio.playDomainShatter;
        window.shellShatterCues = [];
        audio.playDomainShatter = function (cue) {
          const track = play.call(this, cue);
          shellShatterCues.push([cue === true, Boolean(track)]);
          return track;
        };
        domain.recordDamage(domain.maintenance);
      });
      await frame.waitForFunction(() => window.purpleGame.domain.phase === 2);
      const cues = await frame.evaluate(() => {
        delete window.purpleGame.audio.playDomainShatter;
        return { cues: shellShatterCues, samples: probe.samples.filter(track => track.file === 'sfx_domain_shatter') };
      });
      assert.deepEqual(cues.cues, [[true, true], [false, true]], JSON.stringify(cues));
      assert.ok(cues.samples.some(track => Math.abs(track.duration - .40) < .001), JSON.stringify(cues));
    }
    console.log('Opaque-origin cover and combat passed. Dual domain and shrine rendered.');
    await tap('#hud-bgm');
    await bgmControls(false);
    await muteAt(0);
    await key('8');
    await locate('#finale-status strong').filter({ hasText: mobile ? '滞空苍' : '[Q]' }).waitFor();
    const purpleCD = await frame.evaluate(() => window.purpleGame.player.cooldowns.PURPLE);
    if (mobile) await tap('[data-touch-action=blue]');
    else await frame.evaluate(() => {
      const stamp = purpleEvent('KeyQ', 'keydown');
      purpleEvent('KeyE', 'keydown', stamp + 60);
      purpleEvent('KeyQ', 'keyup');
      purpleEvent('KeyE', 'keyup');
    });
    const bed = await waitSample(frame, 'sfx_blue_chant_bed');
    assert.equal(bed.loop, true);
    await frame.waitForFunction(() => window.purpleGame.audio.bgmDuckGain.gain.value < .3);
    if (!mobile) {
      await key('Escape');
      await frame.waitForFunction(() => probe.suspended);
      assert.ok(await frame.evaluate(() => !window.purpleGame.audio.chantBed));
      await key('Escape');
      await waitSample(frame, 'sfx_blue_chant_bed', 2);
    }
    await locate('#finale-status[data-ready=true]').waitFor();
    assert.ok(await frame.evaluate(before => {
      const { player } = window.purpleGame;
      return player.blue?.sky && player.cooldowns.PURPLE <= before && player.machine.action !== 'PURPLE';
    }, purpleCD));
    if (mobile) {
      assert.ok(await frame.evaluate(() => {
        const { boss, player } = window.purpleGame;
        const start = boss.position.clone();
        const draw = Math.random;
        boss.recover(99);
        boss.position.copy(player.position).z -= 1.2;
        Math.random = () => 0;
        try {
          boss.receive(38, start.clone().set(0, 0, -1), .12, 'punch');
          return boss.guarding;
        } finally {
          boss.position.copy(start);
          Math.random = draw;
        }
      }));
      await tap('[data-touch-action=red]');
    }
    else await key('e');
    await frame.waitForFunction(() => {
      const { audio, finale } = window.purpleGame;
      return finale.silenced && !audio.chantBed && audio.bgmDuckGain.gain.value >= .999;
    });
    const unlimited = await frame.waitForFunction(() => probe.samples.find(track =>
      track.file === 'sfx_purple_unlimited' && track.exploded));
    const boom = await unlimited.jsonValue();
    if (mobile) {
      await locate('#guard-break[data-active=true]').waitFor();
      await locate('#boss-meter').waitFor({ state: 'hidden' });
      await locate('#hud-bgm').waitFor({ state: 'hidden' });
      assert.deepEqual(await frame.evaluate(() => {
        const { boss, finale } = window.purpleGame;
        return [finale.breaksGuard, boss.stunLength, boss.guarding];
      }), [true, .45, false]);
    }
    near(boom.offset, peakSec - .03);
    near(boom.duration, boom.bufferDuration - boom.offset);
    assert.equal(boom.impactFrames, 3);
    await frame.waitForFunction(() => Number.isFinite(probe.climaxMusic));
    near(await frame.evaluate(() => probe.climaxMusic), boom.when);
    await muteAt(0);
    await key('m');
    await bgmControls(true);
    await muteAt(1);
    if (mobile) {
      await locate('body[data-state=GAMEOVER]').waitFor({ state: 'attached' });
      assert.equal(await locate('#result').textContent(), '也就是说，是五条悟赢了');
      assert.equal(await frame.evaluate(() => window.purpleGame.boss.hp), 0);
    } else {
      await pauseSample(frame, key, 'purple-unlimited');
      await pauseSample(frame, key, 'purple-unlimited', true);
      await checkRound32Rules(frame);
      await checkRound33Rules(frame);
      await checkPracticeRoute(frame);
      await checkHardPurple(frame);
      await checkDashLanding(frame, key);
      await checkAutoGuardBurnout(frame);
      await checkSukunaGuardCombat(frame);
      await checkSukunaGuardClash(frame, key);
      await checkGuardCounter(frame);
      await checkDebugControls(frame, key);
    }
    const probe = await frame.evaluate(() => window.probe);
    for (const file of ['vo_gojo_domain.mp3', 'vo_sukuna_domain.mp3', 'vo_purple_chant.mp3', 'vo_sukuna_realize.mp3']) {
      assert.ok(probe.tracks.some(([track]) => track === file), JSON.stringify(probe.tracks));
    }
    assert.ok(probe.tracks.some(([track, offset]) => track === 'bgm_rainie_dj.mp3' && offset === 140));
    assert.ok(probe.tracks.some(([track,,pan]) => track === 'vo_gojo_domain.mp3' && pan < 0));
    assert.ok(probe.tracks.some(([track,,pan]) => track === 'vo_sukuna_domain.mp3' && pan > 0));
    assert.deepEqual(probe.overflow, [0, 0]);
    assert.deepEqual(probe.fetches, []);
    assert.deepEqual(probe.xhr, []);
    const files = (await fs.readdir(dist, { recursive: true, withFileTypes: true })).filter(file => file.isFile()).map(file =>
      mount + path.relative(dist, path.join(file.parentPath, file.name)).replaceAll('\\', '/'));
    assert.deepEqual([...new Set(files.map(file => path.extname(file)))].sort(), ['.css', '.html', '.js']);
    assert.doesNotMatch(await fs.readFile(path.join(dist, 'index.html'), 'utf8'), /type=["']module["']|crossorigin|modulepreload/i);
    assert.deepEqual([...responses.keys()].sort(), ['/', ...files].sort());
    assert.deepEqual(missing, []);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ mobile, origin: 'null', samples: probe.samples.length, stops: probe.sampleStops.length,
      decoded: [...new Set(probe.decodedSamples)], tracks: probe.tracks, shrineDraws: probe.shrineDraws, overflow: probe.overflow,
      fetches: probe.fetches, xhr: probe.xhr, responses: Object.fromEntries(responses), errors }));
    } finally { await page.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROME, args: ['--enable-gpu', '--use-angle=d3d11'] });
  try {
    if (process.argv.includes('--sukuna-m3')) {
      await require('./sukuna-m3.cjs')(browser,url,exposeGame,fit);
    } else if (process.argv.includes('--sukuna-m2')) {
      await require('./sukuna-m2.cjs')(browser,url,exposeGame,fit);
    } else if (process.argv.includes('--sukuna')) {
      await require('./sukuna.cjs')(browser,url,mount,exposeGame,fit);
    } else if (process.argv.includes('--landing')) {
      await require('./landing.cjs')(browser,url,exposeGame);
    } else if (process.argv.includes('--auto-battle')) {
      await require('./auto-battle.cjs')(browser,url,exposeGame,fit);
    } else if (process.argv.includes('--hard-pressure')) {
      await require('./hard-pressure.cjs')(browser,url,exposeGame);
    } else if (process.argv.includes('--hard-batch')) {
      await require('./hard-batch.cjs')(browser,url,exposeGame);
    } else if (process.argv.includes('--phase-bars')) {
      await phaseBars(browser,url,exposeGame,fit);
    } else if (process.argv.includes('--gamepad')) {
      for (const [mode, width, height] of [['denied', 1024, 580], ['desktop', 1440, 900], ['mobile', 667, 375], ['mobile', 844, 390], ['compact', 844, 390]]) {
        await checkGamepad(browser, url, mode, width, height);
      }
    } else if (process.argv.includes('--results')) {
      await fs.mkdir(resultShots, { recursive: true });
      for (const [width, height, mobile] of [[1024, 580, false], [1440, 900, false], [667, 375, true], [844, 390, true]]) {
        await checkResultCG(browser, url, width, height, mobile);
      }
    } else {
      await exercise(browser, url, true);
      await exercise(browser, url, false);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
