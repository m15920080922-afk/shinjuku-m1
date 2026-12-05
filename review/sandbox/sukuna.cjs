const assert = require('node:assert/strict');

const VIEWPORTS = [[1440, 900, false], [1024, 580, false], [844, 390, true], [667, 375, true]];

async function boot(page, url) {
  await page.goto(url);
  const frame = page.frames().find(candidate => candidate.parentFrame()) ?? page.mainFrame();
  await frame.waitForFunction(async () => {
    window.game = await window.__sandboxGame;
    return Boolean(game) && document.body.dataset.boot === 'ready' && document.querySelector('#boot-progress-wrap').hidden;
  });
  return frame;
}

async function ready(frame, playable) {
  await frame.waitForFunction(mode => game.state === 'COMBAT' && game.playable === mode && !game.transitioning, playable);
}

function finish(frame, options = {}) {
  return frame.evaluate(({ won = true, practice = false, invincible = false, noCooldown = false }) => {
    game.practice = practice;
    game.setDebugInvincible(invincible);
    game.setDebugNoCooldown(noCooldown);
    game.finish(won);
  }, options);
}

async function checkStorage(browser, url, mount, expose) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 580 } });
  try {
    await expose(page);
    const standalone = url + mount + 'index.html';
    let frame = await boot(page, standalone);
    const entry = () => frame.locator('#start-sukuna');
    const result = () => frame.locator('#play-sukuna-mode');
    const local = () => frame.evaluate(() => localStorage.getItem('shinjuku_sukuna_unlocked_v1'));

    assert.ok(await entry().isHidden());
    await page.keyboard.press('Shift+Digit9');
    assert.equal(await entry().textContent(), '宿傩篇 [DEBUG]');
    assert.ok(await entry().isVisible());
    await page.keyboard.press('Shift+Digit9');
    assert.ok(await entry().isHidden());
    await frame.locator('#start').click();
    await ready(frame, 'gojo');
    await finish(frame);
    assert.equal(await local(), null);
    assert.ok(await result().isHidden());
    await frame.locator('#result-title').click();
    await frame.getByRole('button', { name: '人外魔境', exact: true }).click();
    await frame.locator('#start').click();
    await ready(frame, 'gojo');
    for (const options of [{ won: false }, { practice: true }, { invincible: true }, { noCooldown: true }]) {
      await finish(frame, options);
      assert.equal(await local(), null);
      assert.ok(await result().isHidden());
      assert.ok(await frame.locator('#sukuna-unlock-banner').isHidden());
    }
    await frame.locator('#result-title').click();
    await frame.evaluate(() => game.setDebugNoCooldown(false));
    await frame.locator('#start').click();
    await ready(frame, 'gojo');
    // Seed the hard finale after the second domain. Its real finish path grants the unlock.
    await frame.evaluate(() => {
      const { boss, domain, finale } = game;
      domain.endDomains(true);
      boss.recover(90);
      game.applyAction('blue');
      for (let i = 0; i < 90 && finale.state !== 'CHANT'; i++) game.step(1 / 60);
      if (finale.state !== 'CHANT') throw new Error('Hard finale failed to start');
      game.audio.stopPurpleChantVoice();
      finale.advanceChant(finale.duration);
      game.applyAction('red');
    });
    await frame.waitForFunction(() => game.state === 'GAMEOVER' && game.finale.victory, null, { timeout: 60000 });
    assert.equal(await local(), '1');
    assert.ok(await result().isVisible());
    assert.ok(await frame.locator('#sukuna-unlock-banner').isVisible());
    await result().click();
    await ready(frame, 'sukuna');
    await finish(frame);
    assert.ok(await result().isHidden());
    assert.ok(await frame.locator('#continue-story').isHidden());
    frame = await boot(page, standalone);
    assert.equal(await entry().textContent(), '诅咒之王 · 宿傩篇');
    assert.ok(await entry().isVisible());
    console.log(JSON.stringify({ sukunaUnlock: 'hard victory persisted and survived reload', negativeCases: 5 }));
  } finally { await page.close(); }
}

async function checkCombat(page, frame) {
  const arena = frame.locator('#arena');
  await arena.click({ position: { x: 400, y: 315 } });
  await page.keyboard.down('w');
  await frame.waitForFunction(() => game.player.position.z < 2.25 && game.player.sprintTime >= .25);
  await page.keyboard.up('w');
  await page.keyboard.press('Tab');
  assert.equal(await frame.evaluate(() => game.camera.locked), false);
  await page.keyboard.press('Tab');
  await arena.click({ position: { x: 400, y: 315 } });

  // Tick the same fixed-step combat path without rendering delays between timing assertions.
  const result = await frame.evaluate(() => {
    const { player, boss, effects, domain, finale } = game;
    game.practice = true;
    const events = [];
    const record = (target, method) => {
      const original = target[method];
      target[method] = function (...args) { events.push(method); return original.apply(this, args); };
      return () => { target[method] = original; };
    };
    const restore = [
      ...['afterimage', 'infinity', 'perfectDodge', 'projectileSlash'].map(method => record(effects, method)),
      ...['playSukunaDash', 'playDismantle', 'playPiercingBloodFire', 'playSpaceSlashFire', 'playSukunaGuard', 'playRctHeal'].map(method => record(game.audio, method)),
    ];
    const tick = (frames, each = () => {}) => {
      for (let i = 0; i < frames; i++) { game.step(1 / 60); each(); }
    };
    const solo = action => game.applyAction(action, performance.now() - 160);
    const close = () => {
      player.position.set(0, 0, 1);
      boss.position.set(0, 0, 0);
      boss.knockback.set(0, 0, 0);
    };
    const reset = () => { game.resetBattle(); close(); };
    const combo = (gap = 65, first = 'blue') => {
      const stamp = performance.now() - gap - 1;
      game.applyAction(first, stamp);
      game.applyAction(first === 'blue' ? 'red' : 'blue', stamp + gap);
    };

    reset();
    const moves = new Set();
    const previous = boss.hp;
    game.applyAction('melee');
    tick(7, () => moves.add(player.machine.action));
    game.applyAction('melee');
    tick(10, () => moves.add(player.machine.action));
    game.applyAction('melee');
    tick(26, () => moves.add(player.machine.action));
    const blockedMelee = [boss.hp === previous, player.adapt, [...moves].filter(move => move.startsWith('ATTACK_'))];

    reset();
    solo('blue');
    tick(35);
    const volley = [boss.hp === player.game.boss.maxHP, player.adapt,
      events.filter(name => name === 'playDismantle').length, player.cooldowns.BLUE > 2.5];

    reset();
    solo('red');
    tick(23);
    const ampOn = player.amplified && player.amplification < 5 && player.cooldowns.RED > 4;
    close();
    game.applyAction('melee');
    tick(10);
    const ampPiercing = [boss.hp < boss.maxHP, player.adapt, boss.infinityActive];
    tick(18);
    solo('red');
    tick(2);
    const ampOff = !player.amplified && player.cooldowns.RED > 0;
    player.setAmplification(true);
    const poiseHP = player.hp;
    player.receive(100, player.aim());
    const ampArmor = [Math.round(poiseHP - player.hp), player.stun];
    player.adapt = 98;
    player.advanceAdaptation(14);
    const paused = player.adapt === 98 && player.turns === 0;
    player.setAmplification(false);
    player.advanceAdaptation(14);
    const resumed = [player.turns, player.adapt];

    reset();
    boss.toggleInfinity();
    combo(65, 'red');
    tick(45);
    const blood = [events.includes('playPiercingBloodFire'), player.cooldowns.PURPLE > 4.7,
      player.cooldowns.BLUE === 0, player.cooldowns.RED === 0, boss.hp < boss.maxHP];

    reset();
    combo(101);
    tick(70);
    const separate = !player.cooldowns.PURPLE && player.cooldowns.BLUE > 0;

    reset();
    player.turns = 3;
    player.adapt = 86;
    game.applyAction('melee');
    tick(25);
    const fourth = player.turns === 4;
    close();
    const beforeWorld = boss.hp;
    combo();
    tick(59);
    const world = [fourth, events.includes('playSpaceSlashFire'), player.cooldowns.PURPLE > 7,
      beforeWorld - boss.hp >= 390, boss.position.y > 0, boss.infinityActive];

    reset();
    boss.toggleInfinity();
    player.forceBlack = true;
    game.applyAction('melee');
    tick(14);
    const black = [player.blackFlashes, player.flashText > 0, boss.maxHP - boss.hp > 90];

    reset();
    game.applyAction('dash');
    tick(1);
    const firstDash = [player.charges, player.recharge > 1.18, events.includes('afterimage'), events.includes('playSukunaDash')];
    const hp = player.hp;
    player.receive(125, player.aim());
    const dodge = [player.hp === hp, player.charges, player.perfectDodgeTimer > 0, player.counterTime > 0, events.includes('perfectDodge')];
    tick(15);
    game.applyAction('dash');
    tick(74);
    const recharge = player.charges === 2;

    reset();
    game.keys.add(game.keybinds.getCode('simpleDomain'));
    boss.startDebugStrike();
    tick(12);
    const parry = [player.hp === player.maxHP, game.time - player.parriedAt < .22, events.includes('playSukunaGuard')];
    tick(23);
    player.receive(100, player.aim());
    const guard = [player.guarding, player.maxHP - player.hp, player.guard < 1];
    game.keys.clear();
    tick(1);
    const beforeHeal = player.hp;
    game.applyAction('rct');
    tick(37);
    const rct = [player.rctCharges, player.hp > beforeHeal, events.includes('playRctHeal')];

    reset();
    game.applyAction('domain');
    const domainSlot = game.hud.narrationLine;
    game.applyAction('brainReset');
    const repairSlot = game.hud.narrationLine;
    reset();
    boss.toggleInfinity();
    boss.receive(boss.hp, player.aim(), .2, 0);
    const bars = [boss.phaseBar, boss.hp, boss.maxHP, domain.state, finale.state];
    restore.forEach(undo => undo());
    reset();
    game.practice = false;
    return { blockedMelee, volley, ampOn, ampPiercing, ampOff, ampArmor, paused, resumed,
      blood, separate, world, black, firstDash, dodge, recharge, parry, guard, rct, domainSlot, repairSlot, bars,
      clean: [player.turns, player.projectiles.length, player.charges, boss.infinityActive, player.wheel.group.visible] };
  });
  assert.deepEqual(result.blockedMelee, [true, 54, ['ATTACK_1', 'ATTACK_2', 'ATTACK_3']]);
  assert.deepEqual(result.volley, [true, 30, 3, true]);
  assert.equal(result.ampOn, true);
  assert.deepEqual(result.ampPiercing, [true, 0, false]);
  assert.equal(result.ampOff, true);
  assert.deepEqual(result.ampArmor, [70, 0]);
  assert.equal(result.paused, true);
  assert.deepEqual(result.resumed, [1, 12]);
  assert.deepEqual(result.blood, [true, true, true, true, true]);
  assert.equal(result.separate, true);
  assert.deepEqual(result.world, Array(6).fill(true));
  assert.deepEqual(result.black, [1, true, true]);
  assert.deepEqual(result.firstDash, [1, true, true, true]);
  assert.deepEqual(result.dodge, [true, 2, true, true, true]);
  assert.equal(result.recharge, true);
  assert.deepEqual(result.parry, [true, true, true]);
  assert.deepEqual(result.guard, [true, 40, true]);
  assert.deepEqual(result.rct, [1, true, true]);
  assert.match(result.domainSlot, /领域展开/);
  assert.equal(result.repairSlot, result.domainSlot);
  assert.deepEqual(result.bars, [1, 0, 1700, 'BEFORE', 'IDLE']);
  assert.deepEqual(result.clean, [0, 0, 2, true, true]);
  console.log(JSON.stringify({ sukunaCombat: result }));
}

async function checkSandbox(browser, url, expose, fit, width, height, mobile) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    window.transports = [];
    const fetch = window.fetch;
    const open = XMLHttpRequest.prototype.open;
    window.fetch = (...args) => { transports.push('fetch'); return fetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { transports.push('xhr'); return open.apply(this, args); };
  });
  try {
    await expose(page);
    const frame = await boot(page, url);
    const tap = selector => frame.locator(selector)[mobile ? 'tap' : 'click']();
    const overflow = selector => frame.evaluate(name => {
      const element = document.querySelector(name);
      return [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight,
        Math.max(0, element.scrollWidth - element.clientWidth), Math.max(0, element.scrollHeight - element.clientHeight)];
    }, selector);
    assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await frame.evaluate(() => {
      try { return localStorage.length; } catch (error) { return error.name; }
    }), 'SecurityError');
    assert.equal(await frame.evaluate(() => game.touch.active), mobile);
    assert.ok(await frame.locator('#start-sukuna').isHidden());
    const guide = frame.locator('#skill-guide .skill-columns');
    const guideContent = await guide.textContent();
    if (mobile) {
      await frame.evaluate(() => game.toggleDebug());
      assert.ok(await frame.locator('#start-sukuna').isHidden());
      await frame.evaluate(() => game.toggleDebug());
    }
    if (width === 1440) {
      await frame.locator('#start').focus();
      await page.keyboard.press('Shift+Digit9');
      assert.equal(await frame.evaluate(() => game.debugEnabled), true);
      await tap('#start-sukuna');
      await ready(frame, 'sukuna');
      await checkCombat(page, frame);
      await page.keyboard.press('Escape');
      await tap('#reset-fight');
      await ready(frame, 'sukuna');
      await page.keyboard.press('Escape');
      await tap('#return-to-title');
      assert.deepEqual(await frame.evaluate(() => [
        game.playable, game.player === game.gojoPlayer, game.boss === game.sukunaBoss,
        game.player.position.z, game.boss.position.z, game.actors.wheel.group.visible,
        document.querySelector('#dash-chip span').textContent,
      ]), ['gojo', true, true, 1.55, -1.62, false, '苍']);
      await page.keyboard.press('Shift+Digit9');
      assert.ok(await frame.locator('#start-sukuna').isHidden());
    }
    await frame.getByRole('button', { name: '人外魔境', exact: true })[mobile ? 'tap' : 'click']();
    await tap('#start');
    await ready(frame, 'gojo');
    await finish(frame);
    assert.ok(await frame.evaluate(() => game.sukunaUnlocked && game.justUnlockedSukuna));
    for (const selector of ['#sukuna-unlock-banner', '#play-sukuna-mode'])
      assert.equal(await frame.locator(selector).isVisible(), !mobile);
    if (mobile) {
      await frame.locator('#play-sukuna-mode').evaluate(button => button.click());
      assert.deepEqual(await frame.evaluate(() => [game.state, game.transitioning]), ['GAMEOVER', false]);
    }
    await fit(frame, ['#result', '#battle-summary', '#restart', '#continue-story', '#result-title',
      ...(mobile ? [] : ['#sukuna-unlock-banner', '#play-sukuna-mode'])]);
    assert.deepEqual(await overflow('#gameover'), [0, 0, 0, 0]);
    await tap('#result-title');
    assert.equal(await frame.locator('#start-sukuna').isVisible(), !mobile);
    await fit(frame, ['#game-title', '#start', '#title-skills', ...(mobile ? [] : ['#title-controls', '#start-sukuna']), '#cover-bgm',
      '#cover .render-quality', '#difficulty-options', '#difficulty-description', '.cover-quote', '#standalone-tip']);
    assert.deepEqual(await overflow('#cover'), [0, 0, 0, 0]);
    await tap('#title-skills');
    await fit(frame, ['#skill-guide']);
    assert.equal(await guide.textContent(), guideContent);
    assert.doesNotMatch(guideContent, /宿傩篇|诅咒之王|彩蛋|世界斩/);
    await tap('#close-skill-guide');
    if (mobile) {
      await frame.locator('#start-sukuna').evaluate(button => button.click());
      assert.deepEqual(await frame.evaluate(() => [game.state, game.transitioning]), ['TITLE', false]);
      await frame.evaluate(() => game.start(false, 'sukuna'));
      await ready(frame, 'gojo');
      assert.deepEqual(await frame.locator('.fighter h2').allTextContents(), ['五条悟', '两面宿傩']);
      assert.equal(await frame.locator('[data-touch-action="purple"]').getAttribute('aria-label'), '远程虚式·茈');
      await fit(frame, ['.fighter.player', '.fighter.boss', '#touch-stick', '#touch-skills', '#touch-pause']);
      await tap('[data-touch-action="dash"]');
      await frame.waitForFunction(() => game.player.charges < 2);
      await tap('#touch-pause');
      await tap('#resume-fight');
      await ready(frame, 'gojo');
      assert.deepEqual(await overflow('#hud'), [0, 0, 0, 0]);
      assert.deepEqual(await frame.evaluate(() => [origin, transports]), ['null', []]);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ viewport: [width, height], mobile, playable: 'gojo', easterEggVisible: false, origin: 'null', transports: 0 }));
      return;
    }
    await tap('#start-sukuna');
    await frame.waitForFunction(() => game.state === 'COMBAT' && game.playable === 'sukuna');
    assert.deepEqual(await frame.evaluate(() => {
      const labels = selector => [...document.querySelectorAll(selector)].map(element => element.textContent);
      return [labels('.fighter h2'), game.player.position.z, Math.abs(game.boss.position.z + 2.5) < .35, game.player.actor === game.actors.sukuna,
        getComputedStyle(document.querySelector('#player-meter span')).backgroundColor,
        getComputedStyle(document.querySelector('#boss-meter .health-fill')).backgroundImage.includes('175, 243, 255')];
    }), [['两面宿傩', '五条悟'], 2.95, true, true, 'rgb(255, 53, 75)', true]);
    await ready(frame, 'sukuna');
    const hudBoxes = ['.fighter.player', '.fighter.boss', '#narration', '.controls'];
    await fit(frame, hudBoxes);
    await frame.evaluate(() => {
      game.player.turns = 3;
      game.player.adapt = 96;
      game.player.advanceAdaptation(4);
      game.player.setAmplification(true);
    });
    await frame.locator('#red-chip[data-amplifying=true]').waitFor({ state: 'attached' });
    assert.match(await frame.locator('#adaptation').textContent(), /4\/4 PAUSED/);
    assert.match(await frame.locator('#red-chip output').textContent(), /再按关闭/);
    assert.equal(await frame.locator('#purple-chip span').textContent(), '世界斩');
    await fit(frame, hudBoxes);
    await page.keyboard.press('Escape');
    await tap('#resume-fight');
    await ready(frame, 'sukuna');
    assert.deepEqual(await overflow('#hud'), [0, 0, 0, 0]);
    assert.deepEqual(await frame.evaluate(() => [origin, transports]), ['null', []]);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ sukunaViewport: [width, height], mobile, origin: 'null', transports: 0 }));
  } finally { await page.close(); }
}

module.exports = async (browser, url, mount, expose, fit) => {
  await checkStorage(browser, url, mount, expose);
  for (const [width, height, mobile] of VIEWPORTS) await checkSandbox(browser, url, expose, fit, width, height, mobile);
};
