const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const report = {};
const origin = 'http://127.0.0.1:5417';

async function arrange(page, player, boss) {
  await page.evaluate(([player, boss]) => {
    const game = window.session;
    game.effects.reset();
    game.world.arena.reset();
    game.player.reset();
    game.boss.reset();
    game.keys.clear();
    game.player.position.set(player[0], 0, player[1]);
    game.boss.position.set(boss[0], 0, boss[1]);
    game.boss.decisionIn = 99;
    game.camera.initial = true;
  }, [player, boss]);
}

async function combatChecks(page) {
  await arrange(page, [0, 3], [0, -3]);
  await page.keyboard.press('2');
  await page.waitForFunction(() => session.boss.adapt === 22);
  assert.equal(await page.evaluate(() => session.player.hp), 1000);
  assert.equal(await page.locator('#narration').getAttribute('data-event'), 'infinity');
  report.infinity = { hp: 1000, adaptation: 22 };

  await arrange(page, [-7.5, -.6], [-7.5, -8.6]);
  await page.keyboard.press('2');
  await page.waitForFunction(() => session.world.arena.pillars[0].cut);
  await page.waitForFunction(() => session.world.arena.pillars[0].age >= 1);
  const pillar = await page.evaluate(() => {
    const p = session.world.arena.pillars[0];
    return { offset: p.cap.position.length(), fallenY: p.cap.position.y, rubbles: session.effects.debris.mesh.count };
  });
  assert.ok(pillar.fallenY < 1.2 && pillar.rubbles >= 70);
  report.pillar = pillar;

  await arrange(page, [0, 3], [0, -4]);
  await page.keyboard.press('2');
  await page.waitForFunction(() => session.boss.elapsed > .24);
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => session.player.dashGhosts === 4);
  await page.keyboard.up('KeyD');
  await page.waitForFunction(() => document.querySelector('#narration').dataset.event === 'dodge');
  assert.equal(await page.evaluate(() => session.boss.adapt), 0);
  report.dashDodge = { adaptation: 0, ghosts: 4 };

  await page.keyboard.press('3');
  await page.waitForFunction(() => Math.abs(session.boss.wheel.group.rotation.z + Math.PI / 4) < .001);
  assert.equal(await page.locator('#adaptation i[data-filled="true"]').count(), 1);
  report.wheel = { steps: 1, rotation: 45 };

  await arrange(page, [0, 2.1], [0, -.75]);
  await page.keyboard.press('1');
  await page.waitForFunction(() => document.querySelector('#adaptation output').textContent === 'PAUSED');
  assert.equal(await page.evaluate(() => session.boss.wheel.group.children[0].material.color.getHex()), 0x16161b);
  await page.waitForFunction(() => session.player.hp === 750);
  report.ampStrike = { darkWheel: true, damage: [110, 140] };

  await arrange(page, [0, 3], [0, -3]);
  await page.keyboard.press('1');
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelector('#narration').dataset.event === 'infinity');
  assert.equal(await page.evaluate(() => session.boss.adapt), 0);
  await page.waitForFunction(() => !session.boss.amplified);
  assert.equal(await page.evaluate(() => session.boss.wheel.group.children[0].material.color.getHex()), 0xd4af37);
  report.ampAdaptation = { blockedWhilePaused: true, resumed: true };
}

async function specialChecks(page) {
  await arrange(page, [0, 1.2], [0, -.25]);
  await page.evaluate(() => {
    session.player.hp = 730;
    const render = session.world.render.bind(session.world);
    window.invertRenders = 0;
    session.world.render = dt => {
      if (session.world.impactPass.uniforms.uInvert.value === 1) invertRenders++;
      render(dt);
    };
  });
  await page.keyboard.press('4');
  await page.mouse.click(720, 460);
  await page.waitForFunction(() => window.invertRenders === 2 && session.player.flow > 0);
  const black = await page.evaluate(() => ({ hp: session.player.hp, enemy: session.boss.hp, invertRenders, timeRemaining: session.player.flow }));
  assert.ok(black.hp === 850 && black.enemy === 1562 && black.timeRemaining > 7.6);
  assert.equal(await page.locator('#black-flash').isVisible(), true);
  report.blackFlash = black;

  await page.keyboard.press('5');
  const frozen = await page.evaluate(() => [session.time, session.player.position.x, session.boss.position.z, session.camera.orbit]);
  await page.mouse.move(800, 470);
  await page.mouse.down();
  await page.mouse.move(870, 468, { steps: 5 });
  await page.mouse.up();
  const orbit = await page.evaluate(() => [session.time, session.player.position.x, session.boss.position.z, session.camera.orbit]);
  assert.deepEqual(frozen.slice(0, 3), orbit.slice(0, 3));
  assert.notEqual(frozen[3], orbit[3]);
  await page.keyboard.press('5');
  await page.waitForFunction(frozenTime => session.time > frozenTime, frozen[0]);
  report.freeze = { actorsAndClockFrozen: true, drag: true, resumed: true };

  await arrange(page, [0, 2.8], [0, -2.5]);
  await page.keyboard.press('Q');
  await page.waitForFunction(() => session.player.blue && session.player.machine.action === 'IDLE');
  await page.screenshot({ path: path.join(__dirname, '03-blue.png') });
  await page.keyboard.press('E');
  await page.waitForFunction(() => session.boss.hp === 1320 && !session.player.blue);
  assert.equal(await page.locator('#narration').getAttribute('data-event'), 'purple');
  await page.waitForFunction(() => session.effects.invertFrames === 0);
  await page.screenshot({ path: path.join(__dirname, '04-purple.png') });
  report.purple = { damage: 280, blueConsumed: true, redConsumed: true };

  await arrange(page, [0, 2.4], [0, -2.8]);
  await page.keyboard.press('E');
  await page.waitForFunction(() => session.boss.hp === 1505);
  assert.equal(await page.evaluate(() => session.boss.adapt), 16);
  report.standaloneRed = { damage: 95, adaptation: 16 };
}

async function comboChecks(page) {
  await arrange(page, [0, 1.05], [0, 0]);
  await page.evaluate(() => { window.originalRandom = Math.random; Math.random = () => .66; });
  try {
    await page.mouse.click(720, 450);
    await page.waitForFunction(() => session.player.machine.action === 'ATTACK_1' && session.player.machine.frame >= 8);
    await page.mouse.click(720, 450);
    await page.waitForFunction(() => session.player.machine.action === 'ATTACK_2' && session.player.machine.frame >= 9);
    await page.mouse.click(720, 450);
    await page.waitForFunction(() => session.boss.hp === 1448);
    report.combo = { hitDamage: [38, 46, 68], finalHp: 1448, buffered: true };

    await arrange(page, [0, 1.05], [0, 0]);
    await page.mouse.click(720, 450);
    await page.waitForFunction(() => session.player.machine.hit && session.player.machine.action === 'ATTACK_1');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => session.player.machine.action === 'DASH');
    report.dashCancel = { afterMeleeHit: true };
  } finally { await page.evaluate(() => { Math.random = window.originalRandom; }); }
}

async function replayCheck(page) {
  await arrange(page, [0, 1.1], [0, 0]);
  await page.evaluate(() => { session.boss.hp = 38; });
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => document.querySelector('#lock').textContent === '锁定 OFF');
  await page.keyboard.press('Tab');
  await page.waitForFunction(() => document.querySelector('#lock').textContent === '锁定 ON');
  await page.mouse.click(720, 450);
  await page.waitForFunction(() => session.state === 'GAMEOVER');
  assert.match(await page.locator('#result').textContent(), /胜利/);
  await page.locator('#restart').click();
  await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
  assert.deepEqual(await page.evaluate(() => [session.player.hp, session.boss.hp, session.boss.turns]), [1000, 1600, 0]);
  report.replay = { lockToggle: true, gameover: true, resetHealthAndWheel: true };
}

async function staticCheck(browser) {
  const mount = '/releases/shinjuku/m1/';
  const dist = path.join(__dirname, '../dist');
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const suffix = url.pathname.slice(mount.length) || 'index.html';
    const file = path.resolve(dist, suffix);
    if (!url.pathname.startsWith(mount) || !file.startsWith(dist + path.sep) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${server.address().port}${mount}`;
  const page = await browser.newPage();
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (!response.ok()) errors.push(`${response.status()} ${response.url()}`); });
  page.on('request', request => requests.push(request.url()));
  try {
    await page.goto(address);
    await page.locator('#start').click();
    await page.waitForFunction(() => document.body.dataset.state === 'COMBAT' && !document.querySelector('#hud').hidden);
    assert.deepEqual(errors, []);
    assert.ok(requests.every(url => url.startsWith(address) || url.startsWith('data:')));
    report.dist = { mount, requestCount: requests.length, browserErrors: errors, allRequestsUnderMount: true };
  } finally { await page.close(); server.close(); }
}

(async () => {
  const profile = fs.mkdtempSync(path.join(__dirname, '../node_modules/.qa-game-'));
  const browser = await chromium.launchPersistentContext(profile, { executablePath: process.env.QA_CHROME, args: ['--enable-gpu', '--use-angle=d3d11'], viewport: { width: 1440, height: 900 } });
  try {
    const page = browser.pages()[0];
    const errors = [];
    const outside = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('request', request => { if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) outside.push(request.url()); });
    await page.goto(origin);
    await page.waitForFunction(() => !document.querySelector('#start').disabled && document.querySelector('canvas').width >= 1440);
    await page.evaluate(async () => {
      const entry = [...document.scripts].find(script => new URL(script.src || location.href).pathname === '/src/main.js');
      window.session = await (await import(entry.src)).game;
    });
    const before = await page.evaluate(() => session.world.camera.position.x);
    await page.waitForFunction(before => Math.abs(session.world.camera.position.x - before) > .025, before);
    await page.locator('#start').click();
    await page.waitForFunction(() => document.querySelector('#cut').classList.contains('slashing'));
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
    assert.equal(await page.evaluate(() => session.audio.context.state), 'running');
    report.intro = { orbit: true, cut: true, audioContext: 'running' };

    await combatChecks(page);
    await specialChecks(page);
    await comboChecks(page);
    await replayCheck(page);
    assert.deepEqual(errors, []);
    assert.deepEqual(outside, []);
    report.browserErrors = errors;
    report.externalRequests = outside;
    await staticCheck(browser);
    fs.writeFileSync(path.join(__dirname, 'combat-results.json'), JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error, report); process.exitCode = 1; });
