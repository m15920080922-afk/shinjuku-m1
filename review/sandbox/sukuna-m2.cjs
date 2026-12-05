const assert = require('node:assert/strict');

const VIEWPORTS = [[1440, 900, false], [1024, 580, false]];
const DIFFICULTIES = ['剧情体验', '新宿决战', '人外魔境'];

async function open(browser, url, expose, { width = 1024, height = 580, mobile = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    const fetch = window.fetch;
    const open = XMLHttpRequest.prototype.open;
    window.m2Transport = [];
    window.fetch = (...args) => { m2Transport.push('fetch'); return fetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { m2Transport.push('xhr'); return open.apply(this, args); };
  });
  await expose(page);
  await page.goto(url);
  const frame = page.frames().find(item => item.parentFrame());
  await frame.evaluate(async () => { window.game = await window.__sandboxGame; });
  await frame.waitForFunction(() => game && document.body.dataset.boot === 'ready'
    && document.querySelector('#chapter-sukuna-cg').naturalWidth > 0);
  const tap = id => frame.locator('#' + id)[mobile ? 'tap' : 'click']();
  const select = name => frame.getByRole('button', { name, exact: true })[mobile ? 'tap' : 'click']();
  const debug = () => frame.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit9', shiftKey: true, bubbles: true }));
  });
  const started = mode => frame.waitForFunction(name => game.state === 'COMBAT' && game.playable === name && !game.transitioning, mode);
  const enter = async (name) => {
    await select(name);
    await debug();
    await tap('start-sukuna');
    await started('sukuna');
    await debug();
  };
  const transport = async () => {
    assert.deepEqual(await frame.evaluate(() => [origin, m2Transport]), ['null', []]);
    assert.deepEqual(errors, []);
  };
  return { page, frame, tap, started, enter, transport };
}

async function checkTechniques(session) {
  const { frame } = session;
  const result = await frame.evaluate(() => {
    game.paused = true;
    game.practice = true;
    const { player, boss, world, effects, audio, sukunaFlow } = game;
    const timeStep = 1 / 60;
    const reset = () => {
      game.resetBattle();
      game.paused = true;
      player.position.set(0, 0, 3);
      boss.position.set(0, 0, -3);
    };
    const tick = (n, callback) => {
      for (let i = 0; i < n; i++) {
        game.step(timeStep);
        effects.update(timeStep);
        callback?.();
      }
    };

    const poses = [];
    const playerUpdate = player.actor.update;
    const bossUpdate = boss.actor.update;
    let dust = 0;
    const burst = effects.debris.burst;
    effects.debris.burst = function (...args) { dust++; return burst.apply(this, args); };
    player.actor.update = function (...args) {
      if (args[1] === 'run' || args[1] === 'dash') poses.push(args);
      return playerUpdate.apply(this, args);
    };
    let aiPose;
    boss.actor.update = function (...args) {
      if (args[1] === 'run') aiPose = args;
      return bossUpdate.apply(this, args);
    };
    const movement = [];
    for (const locked of [true, false]) {
      for (const keys of [['moveForward'], ['moveBackward'], ['moveLeft'], ['moveRight'], ['moveForward', 'moveRight']]) {
        reset();
        game.camera.locked = locked;
        game.camera.forward.set(0, 0, -1);
        keys.forEach(action => game.keys.add(game.keybinds.getCode(action)));
        const prev = player.position.clone();
        poses.length = 0;
        tick(10);
        const travel = player.position.clone().sub(prev).normalize();
        const pose = poses.at(-1);
        const facing = travel.x * Math.sin(player.object.rotation.y) + travel.z * Math.cos(player.object.rotation.y);
        movement.push({ locked, keys, facing, args: pose?.length, speed: pose?.[4], aim: pose?.[5], lean: pose?.[6], bank: pose?.[7] });
      }
    }
    reset();
    game.keys.add(game.keybinds.getCode('moveRight'));
    tick(29);
    game.keys.clear();
    game.applyAction('dash');
    tick(5);
    const dashLean = poses.at(-1)?.[6];
    reset();
    game.applyAction('red', performance.now() - 160);
    tick(5);
    const rushLean = poses.at(-1)?.[6];
    reset();
    game.practice = false;
    tick(16);
    const aiMove = [aiPose?.length, aiPose?.[4], aiPose?.[5], aiPose?.[6], aiPose?.[7]];
    game.practice = true;
    player.actor.update = playerUpdate;
    boss.actor.update = bossUpdate;
    effects.debris.burst = burst;

    const arena = world.arena;
    const locatePillar = () => arena.pillars.reduce((nearest, pillar) =>
      pillar.cap.parent.position.lengthSq() < nearest.cap.parent.position.lengthSq() ? pillar : nearest);
    const place = (attacker, defender) => {
      const pillar = locatePillar();
      const center = pillar.cap.parent.position;
      attacker.position.set(center.x - 4.5, 0, center.z);
      defender.position.set(center.x + 3.4, 0, center.z);
      return pillar;
    };
    const cleanup = () => {
      player.clearMoves();
      boss.clearMoves();
      return !boss.floatingBlue && !audio.blueLoops.has('gojo-m2') && !boss.shots.length
        && !boss.windupEffect && !boss.purpleSound && !player.projectiles.length;
    };
    const smashCalls = [];
    const along = arena.smashAlong;
    const radius = arena.smashRadius;
    arena.smashAlong = function (from, to, dir, width, callback) {
      smashCalls.push(['along', width]);
      return along.call(this, from, to, dir, width, callback);
    };
    arena.smashRadius = function (center, width, callback) {
      smashCalls.push(['radius', width]);
      return radius.call(this, center, width, callback);
    };
    const results = [];
    for (const kind of ['BLUE', 'BLOOD', 'WORLD']) {
      reset();
      smashCalls.length = 0;
      const pillar = place(player, boss);
      player.fire(kind, player.position.clone().set(1, 0, 0), { fired: 0, adaptation: 0 });
      tick(26);
      results.push([kind, pillar.destroyed, [...new Set(smashCalls.map(entry => entry.join(':')))]]);
    }
    for (const kind of ['RED', 'LOCAL', 'PURPLE']) {
      reset();
      const pillar = place(boss, player);
      const hp = player.hp;
      if (kind === 'PURPLE') {
        sukunaFlow.enterPhaseTwo();
        boss.purpleCooldown = 0;
      }
      if (kind === 'LOCAL') {
        boss.spawnBlue(boss.position.clone().set(1, 0, 0));
        boss.floatingBlue.age = 1.85;
      }
      smashCalls.length = 0;
      boss.startCast(kind === 'LOCAL' ? 'RED' : kind);
      tick(90);
      results.push([kind, pillar.destroyed, [...new Set(smashCalls.map(entry => entry.join(':')))],
        player.hp < hp, !boss.floatingBlue, boss.infinityRecovery]);
    }
    reset();
    const pillar = locatePillar();
    const center = pillar.cap.parent.position;
    boss.position.set(center.x - .9, 0, center.z);
    boss.receive(23, player.position.clone().set(1, 0, 0), .46, 16, 6, 'WORLD');
    tick(1);
    const knockedPillar = pillar.destroyed;
    tick(40);
    const poise = boss.landPoise > 0 && boss.position.y === 0;

    reset();
    boss.spawnBlue(boss.position.clone().set(0, 0, 1));
    player.position.z += 3;
    player.fire('BLOOD', player.position.clone().set(0, 0, -1));
    tick(13);
    const sniper = [!boss.floatingBlue, !audio.blueLoops.has('gojo-m2'),
      game.hud.narrationLine.includes('穿血击碎'), boss.hp === boss.maxHP];

    reset();
    boss.spawnBlue(boss.position.clone().set(0, 0, 1));
    player.position.z += 3;
    player.fire('WORLD', player.position.clone().set(0, 0, -1));
    tick(13);
    const worldPierce = [!boss.floatingBlue, !audio.blueLoops.has('gojo-m2'), boss.hp < boss.maxHP];

    reset();
    const block = Array.from({ length: 12 }, () => boss.registerBlock());
    const overload = [block.slice(0, -1).every(value => !value), block.at(-1), boss.infinityRecovery];
    reset();
    sukunaFlow.enterPhaseTwo();
    const phase = [boss.phaseBar, boss.hp, boss.maxHP, boss.flow, boss.purpleCooldown];
    boss.purpleCooldown = 0;
    boss.startCast('PURPLE');
    const purpleCD = boss.purpleCooldown;
    tick(49);
    const purpleBefore = [boss.state, boss.shots.length];
    tick(1);
    const purpleAfter = [boss.state, boss.shots.length, boss.infinityRecovery, !boss.infinityActive];
    const cleared = cleanup();
    arena.smashAlong = along;
    arena.smashRadius = radius;
    reset();
    game.practice = false;
    game.paused = false;
    return { movement, dust, dashLean, rushLean, aiMove, results, knockedPillar, poise,
      sniper, worldPierce, overload, phase, purpleCD, purpleBefore, purpleAfter, cleared };
  });
  for (const move of result.movement) {
    assert.ok(move.facing > .90 && move.args === 8 && move.speed > .6 && move.lean > 0 && Math.abs(move.bank) <= .18, JSON.stringify(move));
    if (!move.locked) assert.equal(move.aim, 0);
  }
  assert.ok(result.movement.some(move => move.locked && Math.abs(move.aim) > 2));
  assert.ok(result.dust > 0);
  assert.deepEqual([result.dashLean, result.rushLean], [.26, .26]);
  assert.ok(result.aiMove[0] === 8 && result.aiMove[1] > .6 && result.aiMove[3] > 0, JSON.stringify(result.aiMove));
  const expected = [
    ['BLUE', 'along:0.9'], ['BLOOD', 'along:1.15', 'radius:2.5'], ['WORLD', 'along:2.35', 'radius:4.8'],
    ['RED', 'along:1.15', 'radius:3.7'], ['LOCAL', 'along:1.15', 'radius:5.2'], ['PURPLE', 'along:2.3', 'radius:5.5'],
  ];
  result.results.forEach(([kind, smashed, calls, damage], i) => {
    assert.deepEqual([kind, ...calls.filter(call => call !== 'radius:0.97')], expected[i]);
    assert.equal(smashed, true, kind);
    if (i >= 3) assert.equal(damage, true, kind);
  });
  assert.deepEqual([result.knockedPillar, result.poise], [true, true]);
  assert.deepEqual(result.sniper, [true, true, true, true]);
  assert.deepEqual(result.worldPierce, [true, true, true]);
  assert.deepEqual(result.overload, [true, true, .85]);
  assert.deepEqual(result.phase, [2, 1500, 1500, 5, 2.8]);
  assert.equal(result.purpleCD, 11);
  assert.deepEqual(result.purpleBefore, ['PURPLE', 0]);
  assert.deepEqual(result.purpleAfter, ['RECOVER', 1, 1.6, true]);
  assert.equal(result.cleared, true);
  console.log(JSON.stringify({ techniques: result }));
}

async function checkDifficulty(browser, url, expose, name, expected) {
  const session = await open(browser, url, expose);
  const { page, frame, tap, started } = session;
  try {
    await session.enter(name);
    const measured = await frame.evaluate(() => {
      const { boss, player, effects } = game;
      game.resetBattle();
      game.paused = true;
      const random = Math.random;
      const close = () => {
        boss.position.set(0, 0, -1);
        player.position.set(0, 0, 0);
      };
      const loop = n => {
        for (let i = 0; i < n; i++) {
          game.step(1 / 60);
          effects.update(1 / 60);
        }
      };
      close();
      const hp1 = boss.hp;
      const phaseOneOff = (boss.startCast('PURPLE'), boss.state === 'STALK');
      const readings = [];
      for (const roll of [.1, .3, .45]) {
        Math.random = () => roll;
        boss.enter('STALK');
        boss.readCooldown = 0;
        readings.push(boss.readTechnique('BLOOD'));
      }
      boss.enter('STALK');
      close();
      Math.random = () => .1;
      boss.receive(100, player.position.clone().set(0, 0, -1), .2, 2, 0, 'melee');
      const guard = [boss.state === 'AUTO_GUARD', hp1 - boss.hp];
      boss.enter('STALK');
      boss.readCooldown = 0;
      const worldRead = boss.readTechnique('WORLD');

      game.sukunaFlow.enterPhaseTwo();
      const hp2 = boss.hp;
      boss.purpleCooldown = 0;
      boss.startCast('PURPLE');
      const cd = boss.purpleCooldown;
      boss.clearWindup();
      boss.startCombo();
      close();
      boss.comboIndex = 2;
      boss.prepareComboStrike();
      loop(26);
      const black = [boss.blackFlashes > 0, boss.flow > 5, player.hp < player.maxHP];
      Math.random = random;

      game.resetBattle();
      game.paused = true;
      boss.spawnBlue(boss.position.clone().set(0, 0, 1));
      boss.startCast('RED');
      const active = [Boolean(boss.floatingBlue), Boolean(boss.windupEffect)];
      return { hp1, hp2, phaseOneOff, readings, guard, worldRead, cd, black, active };
    });
    assert.deepEqual(measured, expected);
    // Restart from the actual pause entry with both a live field and a charge effect.
    await frame.evaluate(() => { game.paused = false; game.openPause(); });
    await tap('reset-fight');
    await started('sukuna');
    const clean = () => frame.evaluate(() => {
      const { boss, player, audio, effects } = game;
      return [!boss.floatingBlue, !boss.shots.length, !boss.windupEffect, !audio.blueLoops.has('gojo-m2'),
        !player.projectiles.length, !effects.effects.some(effect => effect.object.name === 'sukuna-guard')];
    });
    assert.deepEqual(await clean(), Array(6).fill(true));
    await frame.evaluate(() => {
      const { boss, player } = game;
      boss.spawnBlue(boss.position.clone().set(0, 0, 1));
      boss.startCast('RED');
      player.receive(player.hp + 1, player.position.clone().set(0, 0, 1), true);
    });
    await frame.locator('#gameover[data-win=false]').waitFor();
    assert.deepEqual(await clean(), Array(6).fill(true));
    assert.equal(await frame.locator('#defeat-caption').textContent(), '五条悟胜出');
    console.log(JSON.stringify({ difficulty: name, ...measured, clean: true }));
    await session.transport();
  } finally { await page.close(); }
}

async function checkImages(browser, url, expose, fit, width, height, mobile) {
  const session = await open(browser, url, expose, { width, height, mobile });
  const { page, frame, tap, enter, started } = session;
  try {
    await enter('新宿决战');
    for (const [mode, won, naturalWidth, name] of [
      ['sukuna', true, 760, '两面宿傩胜出'], ['sukuna', false, 1326, '五条悟胜出'],
      ['gojo', true, 1326, '也就是说，是五条悟赢了'], ['gojo', false, 1280, '两面宿傩胜出'],
    ]) {
      if (mode === 'gojo' && await frame.evaluate(() => game.playable === 'sukuna')) {
        await tap('result-title');
        await tap('start');
        await started('gojo');
      }
      await frame.evaluate(result => game.finish(result), won);
      const nameSelector = won ? '#result' : '#defeat-caption';
      const visible = won ? '#victory-cg' : '#defeat-cg';
      const hidden = won ? '#defeat-cg' : '#victory-cg';
      assert.equal(await frame.locator(nameSelector).textContent(), name);
      assert.ok(await frame.locator(visible).isVisible());
      assert.ok(await frame.locator(hidden).isHidden());
      assert.equal(await frame.locator(visible).evaluate(async image => { await image.decode(); return image.naturalWidth; }), naturalWidth);
      await fit(frame, ['#result', '#battle-summary', '#restart', '#result-title',
        ...(won ? [visible] : ['#defeat-caption'])]);
      assert.deepEqual(await frame.evaluate(() => {
        const result = document.querySelector('#gameover');
        return [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight,
          result.scrollWidth - result.clientWidth, result.scrollHeight - result.clientHeight];
      }), [0, 0, 0, 0]);
    }
    await session.transport();
    console.log(JSON.stringify({ cgViewport: [width, height], mobile, cgCases: 4, requests: 'classic only' }));
  } finally { await page.close(); }
}

async function checkDuel(browser, url, expose, difficulty, hp, seed) {
  const session = await open(browser, url, expose);
  const { page, frame } = session;
  try {
    await session.enter(difficulty);
    const result = await frame.evaluate(({ seed, expectedHP }) => {
      // Run the production fixed-step battle using only playable actions and held movement.
      // A seed and a paused renderer make the input policy repeatable across machines.
      game.resetBattle();
      game.paused = true;
      const { player, boss, effects, sukunaFlow: flow } = game;
      const originalRandom = Math.random;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const states = new Set();
      const phase2 = [];
      const health = [boss.hp, player.hp];
      const worldHits = [];
      let views = [];
      let rct = 0;
      let requestedMeleeAt = -1;
      let requestedRedAt = -1;
      let bossPhase = 1;
      let lastAttack = '';
      let guardSamples = 0;
      let fourTurnsAt;
      let execution;
      const stages = new Set();
      const receive = boss.receive;
      boss.receive = function (...args) {
        const hit = receive.apply(this, args);
        if (args[5] === 'WORLD') worldHits.push([hit, this.hp, this.phaseBar, this.infinityActive]);
        return hit;
      };
      const key = action => player.game.keybinds.getCode(action);
      const solo = action => game.applyAction(action, performance.now() - 160);
      try {
        for (let i = 0; i < 18000 && !flow.victory && player.hp > 0; i++) {
          const now = game.time;
          stages.add(flow.state);
          if (flow.reacting) game.applyAction('domain');
          if (flow.canExecute) {
            if (expectedHP[0] === 2100) {
              const stamp = performance.now();
              game.applyAction('blue', stamp);
              game.applyAction('red', stamp + 65);
              execution = 'Q+E';
            } else {
              game.applyAction('domain');
              execution = 'G';
            }
          }
          if (player.turns === 4 && fourTurnsAt === undefined) fourTurnsAt = [now, flow.atThreshold];
          const distance = Math.hypot(player.position.x - boss.position.x, player.position.z - boss.position.z);
          const skill = player.machine.action;
          const free = skill === 'IDLE' && player.stun <= 0 && player.position.y === 0;
          const recovery = player.machine.phase === 'RECOVERY';
          states.add(boss.state);
          if (boss.phaseBar !== bossPhase) {
            phase2.push([boss.hp, boss.maxHP, boss.flow > 0, player.hp]);
            bossPhase = boss.phaseBar;
          }
          if (i % 1200 === 0) views.push([Math.round(now), Math.round(boss.hp), Math.round(player.hp), player.turns, Math.floor(player.adapt), boss.state]);

          const combatStep = boss.state === 'COMBO' ? boss.comboIndex : -1;
          const parryAt = [.22, .20, .39][combatStep] ?? Infinity;
          const parryWindow = !boss.struck && boss.elapsed >= parryAt - .13 && boss.elapsed < parryAt
            && distance < 3.25 && (free || recovery);
          const shot = boss.shots.find(item => {
            const offset = player.position.clone().setY(item.position.y).sub(item.position);
            return offset.length() < 5.1 && offset.dot(item.direction) >= -.20
              && Math.abs(offset.x * item.direction.z - offset.z * item.direction.x) < 1.35;
          });
          const shotDodge = Boolean(shot) && (free || recovery) && player.charges > 0;
          const farmWheel = player.turns < 4;
          const finishing = flow.atThreshold && flow.canExecute;
          const survey = now < 10 || (flow.phase === 2 && !flow.atThreshold && (!states.has('RED') || !states.has('PURPLE')));
          game.keys.clear();
          if (shotDodge) {
            game.keys.add(key('moveLeft'));
            game.applyAction('dash');
          } else if (parryWindow || !boss.struck && combatStep >= 0 && player.guarding && boss.elapsed < parryAt + .025) {
            game.keys.add(key('simpleDomain'));
            guardSamples++;
          } else if (survey) {
            game.keys.add(key(distance < 5.6 ? 'moveBackward' : distance > 9 ? 'moveForward' : 'moveRight'));
          } else if (finishing) {
            game.keys.add(key(distance < 3.4 ? 'moveBackward' : 'moveLeft'));
          } else if (free && player.cooldowns.PURPLE <= 0 && !farmWheel && distance < 28
              && (boss.infinityActive || boss.phaseBar === 2 || distance > 3)) {
            game.applyAction('purple');
          } else if (free && player.rctCharges && !player.rctActive && player.hp < player.maxHP - 270 && player.rctCooldown <= 0) {
            game.applyAction('rct');
            rct++;
          } else if (free && !farmWheel && boss.infinityActive && !player.amplified && !player.cooldowns.RED
              && distance >= .65 && distance < 5.4 && now - requestedRedAt > .25) {
            solo('red');
            requestedRedAt = now;
          } else if (distance < 2.85 && ((free && now - requestedMeleeAt > .24)
              || player.machine.cancelPhase && (skill === 'ATTACK_1' || skill === 'ATTACK_2') && skill !== lastAttack)) {
            game.applyAction('melee');
            requestedMeleeAt = now;
            lastAttack = skill;
          } else if (free && player.cooldowns.BLUE <= 0 && distance >= 2.85 && distance < 17
              && (boss.infinityActive && farmWheel || !boss.infinityActive)
              && !player.pendingCombo && !player.machine.queue.some(command => command.input === 'blue')) {
            solo('blue');
          } else if (distance > 1.32) game.keys.add(key('moveForward'));

          flow.advanceRealtime(1 / 60);
          game.step(1 / 60);
          effects.update(1 / 60);
        }
      } finally {
        Math.random = originalRandom;
        boss.receive = receive;
        game.keys.clear();
        game.paused = false;
      }
      return { health, expectedHP, defeated: flow.victory && boss.hp <= 0, hp: Math.round(player.hp), bossHP: Math.round(boss.hp), phase2, stages: [...stages], execution, fourTurnsAt,
        turns: player.turns, states: [...states], worldHits, rct, guardSamples, parry: Number.isFinite(player.parriedAt),
        time: game.time, flags: [game.practice, game.debugEnabled, game.debugNoCooldown, game.debugInvincible], views };
    }, { seed, expectedHP: hp });
    console.log(JSON.stringify({ duel: difficulty, ...result }));
    assert.equal(result.health[0], hp[0]);
    assert.deepEqual(result.flags, [false, false, false, false]);
    assert.equal(result.defeated, true, difficulty);
    assert.ok(result.phase2[0][0] === hp[1] && result.phase2[0][1] === hp[1] && result.phase2[0][2], difficulty);
    assert.equal(result.turns, 4);
    assert.ok(result.states.includes('WARP') && result.states.includes('BLUE') && result.states.includes('RED')
      && result.states.includes('COMBO') && result.states.includes('PURPLE'), JSON.stringify(result.states));
    assert.ok(['CLASH', 'SHRINE_DOMINATE', 'SEAL', 'PHASE2'].every(stage => result.stages.includes(stage)));
    assert.equal(result.execution, hp[0] === 2100 ? 'Q+E' : 'G');
    await frame.locator('#gameover[data-win=true]').waitFor();
    assert.equal(await frame.locator('#result').textContent(), '两面宿傩胜出');
    await session.transport();
  } finally { await page.close(); }
}

module.exports = async (browser, url, expose, fit) => {
  const session = await open(browser, url, expose);
  try {
    await session.enter(DIFFICULTIES[1]);
    await checkTechniques(session);
    await session.transport();
  } finally { await session.page.close(); }
  for (const [width, height, mobile] of VIEWPORTS) await checkImages(browser, url, expose, fit, width, height, mobile);
  for (const [index, hp1, hp2, cd, read] of [[0, 1300, 1100, 14, [false, false, false]],
    [1, 1700, 1500, 11, [true, false, false]], [2, 2100, 1900, 9, [true, true, false]]]) {
    await checkDifficulty(browser, url, expose, DIFFICULTIES[index], {
      hp1, hp2, cd, phaseOneOff: true, readings: read, guard: index ? [true, 22] : [false, 100], worldRead: false,
      black: [true, true, true], active: [true, true],
    });
  }
  await checkDuel(browser, url, expose, DIFFICULTIES[1], [1700, 1500], 182311);
  await checkDuel(browser, url, expose, DIFFICULTIES[2], [2100, 1900], 491244);
};
