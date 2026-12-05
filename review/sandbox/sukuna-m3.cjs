const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const VIEWS = [[1440, 900], [1024, 580]];
const DIFFICULTIES = [['剧情体验', 2400, 1300, 1100], ['新宿决战', 2000, 1700, 1500], ['人外魔境', 1800, 2100, 1900]];
const JAPANESE = ['龍鱗', '反発', '番の流星'];
const GOJO_VERSES = ['位相', '波羅蜜', '光之柱'];

async function open(browser, url, expose, width, height, name) {
  const page = await browser.newPage({ viewport: { width, height } });
  const errors = [];
  const requests = new Set();
  page.on('request', request => requests.add(new URL(request.url()).pathname));
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    window.transports = [];
    const fetch = window.fetch;
    const open = XMLHttpRequest.prototype.open;
    window.fetch = (...args) => { transports.push('fetch'); return fetch(...args); };
    XMLHttpRequest.prototype.open = function (...args) { transports.push('xhr'); return open.apply(this, args); };
  });
  await expose(page);
  await page.goto(url);
  const frame = page.frames().find(item => item.parentFrame());
  await frame.evaluate(async () => { window.game = await window.__sandboxGame; });
  await frame.waitForFunction(() => document.body.dataset.boot === 'ready'
    && document.querySelector('#chapter-sukuna-cg').naturalWidth === 760);
  const tap = selector => frame.locator(selector).click();
  const key = (code, shiftKey = false) => frame.evaluate(({ code, shiftKey }) => {
    document.dispatchEvent(new KeyboardEvent('keydown', { code, shiftKey, bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keyup', { code, shiftKey, bubbles: true }));
  }, { code, shiftKey });
  await frame.getByRole('button', { name, exact: true }).click();
  await key('Digit9', true);
  await tap('#start-sukuna');
  await frame.waitForFunction(() => game.playable === 'sukuna' && game.state === 'COMBAT' && !game.transitioning);
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  return { page, frame, tap, key, errors, requests };
}

async function verifyFormula(frame) {
  const cases = await frame.evaluate(() => {
    const { player, boss, sukunaFlow: flow, effects, portraits, world } = game;
    const dir = player.position.clone().set(0, 0, 1);
    const reset = () => { game.resetBattle(); game.paused = true; game.practice = false; };
    const run = (n, after) => {
      for (let i = 0; i < n; i++) {
        flow.advanceRealtime(1 / 60);
        game.step(1 / 60);
        effects.update(1 / 60);
        after?.();
      }
    };
    reset();
    const initial = [player.maxHP, boss.hp, boss.phaseBar, flow.state];
    game.time = 9.98;
    run(2);
    const reaction = [flow.reacting, flow.timeScale];
    player.charges = 0;
    player.recharge = 1;
    flow.advanceRealtime(.2);
    game.applyAction('domain');
    const perfect = [flow.state, flow.perfect, flow.shell, player.charges, player.recharge];
    run(151);
    const clash = [flow.state, world.theme, boss.stun > 0, flow.shell];
    const beforeHit = flow.shell;
    boss.receive(200, dir, .2, 0);
    const hurtShell = beforeHit - flow.shell;
    run(48);
    const adaptClash = player.adapt;

    let portraitOrder;
    const capture = portraits.capture;
    portraits.capture = function (left, right, options) {
      portraitOrder = [left === boss.actor, right === player.actor, options.shrine, options.swapSides];
      return capture.call(this, left, right, options);
    };
    const shrineWasVisible = world.domain.shrine.visible;
    boss.hp = Math.floor(boss.maxHP * .14);
    run(1);
    const shrine = [flow.state, world.theme, boss.burnoutTimer, boss.infinityActive,
      world.domain.shrine.visible, shrineWasVisible];
    const shrineBossHP = boss.hp;
    let shrineGuard = false;
    run(71, () => { shrineGuard ||= boss.domainGuarding; });
    const drained = boss.hp < shrineBossHP;
    boss.receive(10000, dir, .3, 0);
    run(1);
    const seal = [flow.state, world.theme, boss.domainGuarding];
    run(117);
    const phase2 = [flow.state, boss.phaseBar, boss.hp, boss.maxHP, boss.infinityActive, boss.burnoutTimer];
    portraits.capture = capture;

    const floor = flow.threshold;
    player.turns = player.adapt = 0;
    player.setAmplification(true);
    boss.receive(100000, dir, .3, 0);
    const safeHP = boss.hp;
    let maxWait = 0;
    while (!flow.showdown && maxWait < 300) { run(1); maxWait++; }
    const ready = [flow.showdown, player.turns, boss.hp, Math.round(flow.thresholdAge * 100) / 100];
    let natural = 0;
    while (!flow.canExecute && natural < 440) { flow.advanceBlueprint(15 / 60); natural++; }
    const progressed = [flow.canExecute, natural, flow.blueprint, flow.stopsCombat, flow.skyBlue.point.y];
    game.debugInvincible = true;
    game.applyAction('domain');
    const godGuard = flow.canExecute && !flow.executing;
    game.debugInvincible = false;

    reset();
    boss.hp = boss.maxHP * .67;
    run(1);
    flow.advanceRealtime(flow.reactionWindow + .01);
    const timeout = [flow.state, player.hp < player.maxHP, player.hp > 0];
    run(73);
    const timeoutOpen = [flow.state, flow.perfect];
    reset();
    boss.hp = 0;
    run(1);
    const noSkip = [flow.state, flow.phase];

    reset();
    const beforeRepair = player.hp;
    player.charges = 0;
    player.cooldowns.BLUE = player.cooldowns.RED = player.cooldowns.PURPLE = 1;
    game.applyAction('brainReset');
    const repaired = [Math.round(beforeRepair - player.hp), player.charges, player.recharge,
      ...Object.values(player.cooldowns), flow.brainDamage, effects.neuralFlash > 0];
    game.applyAction('brainReset');
    game.applyAction('brainReset');
    const third = [flow.brainDamage, player.hp > 0];
    game.applyAction('brainReset');
    const fourth = [flow.brainDamage, player.hp];
    reset();

    const startHP = player.hp;
    player.machine.start('DASH');
    player.receive(100, dir);
    const dodge = [player.adapt, player.hp === startHP];
    reset();
    player.guarding = true;
    player.guardAt = game.time;
    player.receive(100, dir);
    const parry = [player.adapt, boss.maxHP - boss.hp, boss.infinityRecovery, player.hp === player.maxHP];
    reset();
    player.receive(23, dir, false, { pressure: true });
    player.receive(23, dir);
    const hits = player.adapt;
    player.setAmplification(true);
    player.receive(23, dir, true);
    const pausedAdapt = player.adapt === hits;
    reset();
    player.machine.start('ATTACK_1');
    player.machine.hit = true;
    const hitCancels = ['blue', 'red', 'purple'].map(action => player.resolve(action));
    player.machine.start('ATTACK_3');
    player.machine.phase = 'RECOVERY';
    player.turns = 4;
    const recoveryCancels = ['blue', 'red', 'purple'].map(action => player.resolve(action));
    player.machine.start('WORLD');
    player.receive(35, dir, false);
    player.receive(50, dir, true, { breakWorldArmor: false });
    const armor = player.machine.action === 'WORLD' && player.stun === 0;
    player.receive(50, dir, true, { breakWorldArmor: true });
    const armorBreak = player.machine.action === 'IDLE' && player.stun > 0;

    reset();
    flow.debugWorld();
    game.practice = true;
    boss.enter('STALK');
    const toBoss = boss.position.clone().sub(player.position).normalize();
    const pinnedHP = boss.hp;
    boss.receive(90, toBoss, .11, 0);
    const hitCredit = [flow.blueprint, boss.hp === pinnedHP];
    player.machine.start('DASH');
    player.receive(70, toBoss);
    const dodgeCredit = flow.blueprint;
    player.machine.start('IDLE');
    player.guarding = true;
    player.guardAt = game.time;
    player.receive(70, toBoss);
    const parryCredit = flow.blueprint;
    player.guarding = false;
    game.camera.locked = true;
    game.applyAction('purple');
    let bloodStarted = false;
    let snipeSteps = 0;
    while (flow.skyBlue && snipeSteps++ < 90) run(1, () => { bloodStarted ||= player.machine.action === 'BLOOD'; });
    const skySnipe = [bloodStarted, !flow.skyBlue, flow.blueprint - parryCredit - snipeSteps * .25];
    reset();
    game.paused = false;
    return { initial, reaction, perfect, clash, hurtShell, adaptClash, shrine, shrineGuard, drained, portraitOrder,
      seal, phase2, floor, safeHP, ready, progressed, godGuard, maxWait, timeout, timeoutOpen, noSkip,
      repaired, third, fourth, dodge, parry, hits, pausedAdapt, hitCancels, recoveryCancels, armor, armorBreak,
      hitCredit, dodgeCredit, parryCredit, skySnipe };
  });
  assert.deepEqual(cases.initial, [2000, 1700, 1, 'BEFORE']);
  assert.deepEqual(cases.reaction, [true, .15]);
  assert.deepEqual(cases.perfect, ['OPENING', true, 85, 2, 0]);
  assert.deepEqual(cases.clash.slice(0, 3), ['CLASH', 'unlimited_void', true]);
  assert.ok(cases.clash[3] <= 85 && cases.hurtShell >= 15 && cases.adaptClash > 0);
  assert.deepEqual(cases.shrine.slice(0, 5), ['SHRINE_DOMINATE', 'malevolent_shrine', 7.5, false, true]);
  assert.deepEqual([cases.shrineGuard, cases.drained], [true, true]);
  assert.deepEqual(cases.portraitOrder, [true, true, true, true]);
  assert.deepEqual(cases.seal, ['SEAL', 'shinjuku', false]);
  assert.deepEqual(cases.phase2, ['PHASE2', 2, 1500, 1500, true, 0]);
  assert.deepEqual([cases.floor, cases.safeHP, cases.godGuard], [300, 300, true]);
  assert.deepEqual(cases.ready.slice(0, 3), [true, 4, 300]);
  assert.ok(cases.ready[3] > 3 && cases.ready[3] < 4 && cases.maxWait < 240);
  assert.deepEqual(cases.progressed, [true, 400, 100, false, 7.4]);
  assert.deepEqual(cases.timeout, ['VOID_STUN', true, true]);
  assert.deepEqual(cases.timeoutOpen, ['OPENING', false]);
  assert.deepEqual(cases.noSkip, ['OPENING', 1]);
  assert.deepEqual(cases.repaired, [95, 2, 0, 0, 0, 0, 1, true]);
  assert.deepEqual(cases.third, [3, true]);
  assert.deepEqual(cases.fourth, [4, 0]);
  assert.deepEqual(cases.dodge, [28, true]);
  assert.deepEqual(cases.parry, [30, 45, 2.2, true]);
  assert.deepEqual([cases.hits, cases.pausedAdapt, cases.armor, cases.armorBreak], [32, true, true, true]);
  assert.deepEqual(cases.hitCancels, ['BLUE', 'RED', 'BLOOD']);
  assert.deepEqual(cases.recoveryCancels, ['BLUE', 'RED', 'WORLD']);
  assert.deepEqual(cases.hitCredit, [8, true]);
  assert.deepEqual([cases.dodgeCredit, cases.parryCredit], [26, 46]);
  assert.deepEqual(cases.skySnipe, [true, true, 22]);
  console.log(JSON.stringify({ domainAndBalance: cases }));
}

async function verifyCutin(frame, fit, swapped) {
  await frame.waitForFunction(() => game.audio.domainVo.length === 2);
  const [left, right] = swapped ? ['sukuna', 'gojo'] : ['gojo', 'sukuna'];
  const voices = await frame.evaluate(() => game.audio.domainVo.map(({ name, pan }) => [name, pan.pan.value]));
  const panByName = Object.fromEntries(voices);
  assert.ok(panByName[left] < -.69 && panByName[right] > .69, JSON.stringify(voices));
  await frame.locator('.domain-cutin-overlay[data-active=true][data-reveal=true][data-flash=false]').waitFor();
  await frame.waitForFunction(swapped => (swapped ? game.sukunaFlow : game.domain).elapsed >= 1.48, swapped);
  await fit(frame, [`.cutin-${left} b`, `.cutin-${right} b`, `.cutin-${left} strong`, `.cutin-${right} strong`]);
  const layout = await frame.evaluate(({ left, right }) => {
    const panel = name => document.querySelector('.cutin-' + name);
    const box = element => element.getBoundingClientRect();
    const imageDirection = name => Math.sign(new DOMMatrix(getComputedStyle(panel(name).querySelector('img')).transform).a);
    const center = element => box(element).x + box(element).width / 2;
    return [panel(left).offsetLeft < panel(right).offsetLeft, imageDirection(left), imageDirection(right),
      center(panel(left).querySelector('b')) < center(panel(left).querySelector('strong')),
      center(panel(right).querySelector('b')) > center(panel(right).querySelector('strong'))];
  }, { left, right });
  assert.deepEqual(layout, [true, 1, swapped ? 1 : -1, true, true]);
}

async function verifySeal(frame, fit, swapped) {
  await frame.waitForFunction(swapped => (swapped ? game.sukunaFlow : game.domain).elapsed >= .86, swapped);
  const [left, right] = swapped ? ['sukuna', 'gojo'] : ['gojo', 'sukuna'];
  await fit(frame, [`.seal-${left}`]);
  await fit(frame, [`.seal-${right}`]);
  const layout = await frame.evaluate(({ left, right }) => {
    const a = document.querySelector('.seal-' + left);
    const b = document.querySelector('.seal-' + right);
    const aligned = (panel, edge) => ['figcaption', '.seal-stamp'].every(selector => {
      const styles = getComputedStyle(panel.querySelector(selector));
      return styles[edge] === (matchMedia('(max-width:700px),(max-height:450px)').matches ? '8px' : '11px');
    });
    return [b.offsetLeft >= a.offsetLeft + a.offsetWidth, aligned(a, 'left'), aligned(b, 'right'),
      ...window.portraitYaws.slice(-2).map(Math.sign)];
  }, { left, right });
  assert.deepEqual(layout, [true, true, true, swapped ? -1 : 1, swapped ? 1 : -1]);
}

async function verifySkillPalette(frame, sukuna) {
  const palette = await frame.evaluate(() => {
    const color = (selector, property = 'color') => getComputedStyle(document.querySelector(selector))[property];
    const samples = {};
    const set = {
      '#blue-chip': { cooling: 'false' },
      '#purple-chip': { ready: 'true', upgraded: 'true', cooling: 'false' },
      '#simple-chip': { guard: 'true' },
      '#rct-chip': { active: 'true' },
      '#red-chip': { amplifying: 'true' },
    };
    const previous = [];
    for (const [selector, values] of Object.entries(set)) {
      const chip = document.querySelector(selector);
      for (const [key, value] of Object.entries(values)) {
        previous.push([chip, key, chip.dataset[key]]);
        chip.dataset[key] = value;
      }
    }
    try {
      samples.ready = color('#blue-chip output');
      samples.progress = color('#blue-chip i');
      samples.power = [color('#purple-chip', 'backgroundColor'), color('#purple-chip', 'borderTopColor'),
        color('#purple-chip output'), color('#purple-chip i')];
      samples.guard = [color('#simple-chip'), color('#simple-chip', 'borderTopColor')];
      samples.rct = color('#rct-chip', 'borderTopColor');
      samples.amp = color('#red-chip', 'borderTopColor');
      document.querySelector('#blue-chip').dataset.cooling = 'true';
      const purple = document.querySelector('#purple-chip');
      purple.dataset.ready = 'false';
      purple.dataset.cooling = 'true';
      samples.cooling = [color('#blue-chip output'), color('#purple-chip output')];
    } finally {
      for (const [chip, key, value] of previous) {
        if (value === undefined) delete chip.dataset[key];
        else chip.dataset[key] = value;
      }
    }
    return samples;
  });
  assert.deepEqual(palette.cooling, ['rgb(155, 157, 163)', 'rgb(155, 157, 163)']);
  if (sukuna) {
    assert.equal(palette.ready, 'rgb(255, 107, 124)');
    assert.equal(palette.progress, 'rgb(255, 53, 75)');
    assert.deepEqual(palette.power, ['rgb(29, 6, 12)', 'rgb(255, 43, 71)', 'rgb(255, 230, 234)', 'rgb(255, 43, 71)']);
    assert.deepEqual(palette.guard, ['rgb(255, 227, 231)', 'rgb(255, 82, 104)']);
    assert.equal(palette.rct, 'rgb(255, 122, 138)');
    assert.equal(palette.amp, 'rgb(255, 53, 75)');
  } else {
    assert.equal(palette.ready, 'rgb(175, 243, 255)');
    assert.equal(palette.progress, 'rgb(175, 243, 255)');
    assert.deepEqual(palette.power.slice(1), ['rgb(213, 168, 255)', 'rgb(225, 199, 255)', 'rgb(225, 199, 255)']);
    assert.deepEqual(palette.guard, ['rgb(232, 252, 255)', 'rgb(180, 248, 255)']);
    assert.equal(palette.rct, 'rgb(175, 243, 255)');
    assert.equal(palette.amp, 'rgb(92, 97, 108)');
  }
}

async function trackWaistDisposal(frame) {
  const resources = await frame.evaluate(() => {
    const { waist } = game.sukunaFlow;
    const halves = [waist.lower, waist.upper];
    const materials = halves.flatMap(half => [...half.materials.values()]);
    const original = halves.flatMap(half => [...half.materials.keys()]);
    const active = materials.every(material => material.clippingPlanes?.length === 1 && material.clipShadows)
      && original.every(material => !material.clippingPlanes?.length) && !game.gojoBoss.object.visible;
    const disposables = [...materials, waist.capGeometry, waist.rimGeometry, waist.ink, waist.rim, waist.shadow.geometry, waist.shadow.material];
    const skeletons = halves.flatMap(half => [...half.skeletons]);
    window.waistDisposals = 0;
    for (const resource of disposables) resource.addEventListener('dispose', () => window.waistDisposals++);
    for (const skeleton of skeletons) {
      const dispose = skeleton.dispose;
      skeleton.dispose = function () { window.waistDisposals++; return dispose.call(this); };
    }
    return { active, count: disposables.length + skeletons.length, skeletons: skeletons.length };
  });
  assert.ok(resources.active && resources.skeletons > 1);
  return resources.count;
}

async function verifyWaistCleanup(frame, count) {
  assert.deepEqual(await frame.evaluate(() => [
    game.gojoBoss.object.visible, game.boss.object.visible, game.sukunaFlow.waist,
    game.world.scene.children.filter(child => child.name.startsWith('world-waist-')).length,
    game.effects.effects.some(effect => effect.object.name === 'world-rift-scar'),
    Boolean(game.world.arena.scorched?.group.visible), window.waistDisposals,
  ]), [true, true, null, 0, false, false, count]);
}

async function verifyView(browser, url, expose, fit, width, height, index) {
  const [difficulty, playerHP, gojoHP, secondHP] = DIFFICULTIES[index % DIFFICULTIES.length];
  const session = await open(browser, url, expose, width, height, difficulty);
  const { page, frame, tap, key, errors, requests } = session;
  try {
    const texts = selector => frame.locator(selector).allTextContents();
    const stage = name => frame.waitForFunction(value => game.sukunaFlow.state === value, name);
    const domainShots = process.env.QA_DOMAIN_SIDE_SHOTS && width === 1440
      ? path.resolve(process.env.QA_DOMAIN_SIDE_SHOTS) : null;
    const domainShot = async name => {
      if (domainShots) await page.screenshot({ path: path.join(domainShots, name + '.png') });
    };
    if (domainShots) await fs.mkdir(domainShots, { recursive: true });
    await frame.evaluate(() => {
      window.portraitYaws = [];
      const prepare = game.portraits.prepareClone;
      game.portraits.prepareClone = function (...args) {
        const clone = prepare.apply(this, args);
        portraitYaws.push(clone.copy.rotation.y);
        return clone;
      };
    });
    assert.deepEqual(await frame.evaluate(() => [game.player.maxHP, game.boss.maxHP]), [playerHP, gojoHP]);
    await verifySkillPalette(frame, true);
    await frame.evaluate(() => { game.time = 10; });
    await stage('REACT');
    await frame.locator('#domain-react').waitFor();
    await fit(frame, ['.fighter.player', '.fighter.boss', '#domain-react', '.controls']);
    assert.equal(await frame.locator('[data-react-call]').textContent(), '五条悟正在结印！');
    await key('Digit6');
    await stage('OPENING');
    await frame.locator('.domain-cutin-overlay').waitFor();
    assert.equal(await frame.locator('.domain-cutin-overlay').getAttribute('data-mode'), 'dual');
    await verifyCutin(frame, fit, true);
    assert.ok(await frame.evaluate(() => {
      const { player, boss, world } = game;
      return player.position.clone().project(world.camera).x < boss.position.clone().project(world.camera).x;
    }));
    await domainShot('sukuna-cutin');
    await key('Digit6');
    await stage('CLASH');
    await frame.locator('#domain-status[data-state=CLASH]').waitFor();
    await fit(frame, ['.fighter.player', '.fighter.boss', '#domain-status', '#hud-bgm', '.controls']);
    assert.match(await frame.locator('#domain-label').textContent(), /外部切碎无量空处/);
    await key('Digit6');
    await stage('SHRINE_DOMINATE');
    assert.equal(await frame.evaluate(() => game.world.theme), 'malevolent_shrine');
    await key('Digit6');
    await stage('SEAL');
    await verifySeal(frame, fit, true);
    await domainShot('sukuna-seal');
    assert.deepEqual(await texts('.seal-panel figcaption'), ['五条悟', '两面宿傩']);
    await key('Digit6');
    await stage('PHASE2');
    assert.deepEqual(await frame.evaluate(() => [game.boss.maxHP, game.boss.phaseBar]), [secondHP, 2]);
    const threshold = Math.round(secondHP * .2);
    await key('Digit8');
    await frame.locator('#hud[data-sukuna-flow=WORLD_SHOWDOWN]').waitFor({ state: 'attached' });
    assert.match(await frame.locator('#finale-status strong').textContent(), /蓝本解析/);
    await fit(frame, ['.fighter.player', '.fighter.boss', '#finale-status', '#hud-bgm', '.controls']);
    const live = await frame.evaluate(() => ({ time: game.time, player: game.player.position.toArray(), height: game.sukunaFlow.skyBlue.point.y }));
    assert.equal(live.height, 7.4);
    await frame.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true })));
    await frame.waitForFunction(t => game.time >= t + .30, live.time);
    await frame.evaluate(() => document.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', bubbles: true })));
    assert.ok(await frame.evaluate(start => game.player.position.distanceTo(game.player.position.clone().fromArray(start)) > .2, live.player));
    await key('Digit8');
    await frame.locator('#finale-status[data-ready=true]').waitFor();
    assert.equal(await frame.locator('#boss-hp').textContent(), '世界斩 · 斩杀就绪');
    await fit(frame, ['.fighter.player', '.fighter.boss', '#finale-status', '#hud-bgm', '.controls']);
    assert.equal(await frame.evaluate(() => game.boss.hp), threshold);
    const shotDir = process.env.QA_RIFT_SHOTS && path.resolve(process.env.QA_RIFT_SHOTS);
    const shots = shotDir && width === 1440 ? [
      [.64, '01-sukuna'], [1.44, '02-gojo'], [2.20, '03-wide'],
      [2.76, '04-silence'], [3.13, '04b-windup'], [3.20, '05-rift'], [3.31, '05b-waist-split'], [3.49, '06-cleave-after-flash'],
      [3.75, '06b-slide'], [4.04, '06c-fall'], [4.30, '06d-land'],
      [5.62, '07-two-shot'], [7.19, '08-fade'],
    ] : [];
    if (shotDir) await fs.mkdir(shotDir, { recursive: true });
    if (shots.length) await page.screenshot({ path: path.join(shotDir, '00-world-slash-skill.png') });
    await frame.evaluate((shots) => {
      window.riftShots = shots;
      window.riftShotIndex = 0;
      window.riftHold = false;
      const readFrozen = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(game), 'frozen').get;
      Object.defineProperty(game, 'frozen', { get() { return window.riftHold || readFrozen.call(this); } });
      window.riftTelemetry = { flares: [], impacts: [], white: [], blackouts: [], silence: [], scars: [], groundRings: 0, halves: [] };
      // Read real render-facing values across the execution without relying on screenshot timing.
      window.verseProgress = [];
      const { flow, hud, world, audio } = { flow: game.sukunaFlow, hud: game.hud, world: game.world, audio: game.audio };
      const flare = world.flare;
      world.flare = function (point, color, power, duration) {
        if (flow.executing) riftTelemetry.flares.push([flow.worldAge, power]);
        return flare.call(this, point, color, power, duration);
      };
      const silence = audio.triggerSingularitySilence;
      audio.triggerSingularitySilence = function (duration) {
        if (flow.executing) riftTelemetry.silence.push([flow.worldAge, duration]);
        return silence.call(this, duration);
      };
      const { effects, player, boss } = game;
      const tickWorld = flow.tickWorld;
      const rig = player.actor.rig;
      const { Head, LeftFoot, RightFoot, RightArm, RightForeArm } = rig.skeleton;
      const vector = player.position.clone();
      const feet = [vector.clone(), vector.clone()];
      const arm = [RightArm.quaternion.clone(), RightForeArm.quaternion.clone()];
      const motion = riftTelemetry.motion = { stages: [], rootTravel: 0, minFacing: 1, footStep: 0, armStep: 0 };
      let root;
      flow.tickWorld = function (dt) {
        root ??= player.position.clone();
        tickWorld.call(this, dt);
        if (!flow.executing) return;
        const age = flow.worldAge;
        const yaw = player.object.rotation.y;
        motion.rootTravel = Math.max(motion.rootTravel, root.distanceTo(player.position));
        motion.minFacing = Math.min(motion.minFacing, vector.set(Math.sin(yaw), 0, Math.cos(yaw)).dot(flow.worldAxis));
        const milestone = [.02, 1.90, 2.53, 2.55, 3.10, 3.20, 3.63, 4.20, 4.25, 5.50][motion.stages.length];
        if (age >= milestone - 1e-8) {
          motion.stages.push([rig.action.getClip().name, rig.progress ?? null]);
        }
        for (const [i, foot] of [LeftFoot, RightFoot].entries()) {
          foot.getWorldPosition(vector);
          if (age >= 2.60 && age <= 3.62) motion.footStep = Math.max(motion.footStep, feet[i].distanceTo(vector));
          feet[i].copy(vector);
        }
        for (const [i, bone] of [RightArm, RightForeArm].entries()) {
          if (age >= 2.60 && age <= 3.62) motion.armStep = Math.max(motion.armStep, arm[i].angleTo(bone.quaternion));
          arm[i].copy(bone.quaternion);
        }
        if (age >= 5.5) {
          motion.headDip = Head.quaternion.angleTo(rig.riftHeadBase);
        }
      };
      const telegraph = effects.worldRiftTelegraph;
      effects.worldRiftTelegraph = function (center, axis, duration) {
        const line = telegraph.call(this, center, axis, duration);
        const path = line.children[0].geometry.attributes.position;
        const lane = center.clone().set(1, 0, 0).applyQuaternion(line.quaternion);
        riftTelemetry.telegraph = [center.y, center.distanceTo(boss.position.clone().setY(1.06)),
          lane.dot(axis), (path.getX(2) - path.getX(0)) * Math.hypot(lane.x, lane.z), duration];
        return line;
      };
      const cleave = effects.worldCleave;
      effects.worldCleave = function (origin, target, axis) {
        const wave = cleave.call(this, origin, target, axis);
        const band = wave.children[0].geometry.attributes.position;
        riftTelemetry.crescent = [origin.clone().sub(player.position).dot(axis), origin.y,
          band.getX(band.count - 1) - band.getX(0), band.count / 2, band.getZ(40), wave.children.length];
        return wave;
      };
      const scar = effects.slashTrace;
      effects.slashTrace = function (from, to, axis, ...args) {
        if (flow.executing) riftTelemetry.scars.push([from.distanceTo(to), axis.dot(flow.worldAxis)]);
        return scar.call(this, from, to, axis, ...args);
      };
      const wave = effects.shockwave;
      effects.shockwave = function (point, ...args) {
        if (flow.executing && point.y < 1) riftTelemetry.groundRings++;
        return wave.call(this, point, ...args);
      };
      const update = hud.updateSukunaFlow;
      const before = game.world.arena.pillars.filter(pillar => pillar.destroyed).length;
      window.executionPillarsBefore = before;
      hud.updateSukunaFlow = function (...args) {
        const result = update.apply(this, args);
        if (flow.executing || flow.victory) {
          const words = [...this.finaleIncantation.children].filter(word => !word.hidden).map(word => word.textContent);
          const count = words.length;
          if (flow.executing && !flow.riftSilenced && count && !verseProgress.some(row => row.count === count)) {
            verseProgress.push({ count, words, at: flow.worldAge });
          }
          if (flow.slashed && !window.m3Slash) window.m3Slash = { hp: game.boss.hp, at: flow.worldAge };
          if (flow.fallen && !window.m3Down) window.m3Down = { hp: boss.hp, at: flow.worldAge,
            originalHidden: !boss.object.visible, halves: Boolean(flow.waist), defeated: boss.actor.rig.defeated };
          if (flow.executing) {
            const nextReading = [3.28, 3.45, 3.80, 4.04, 4.30, 5.5][riftTelemetry.halves.length];
            if (flow.waist && flow.worldAge >= nextReading) {
              const { lower, upper, origin, shadow } = flow.waist;
              riftTelemetry.halves.push({
                at: flow.worldAge, separation: upper.pivot.position.distanceTo(lower.pivot.position),
                upperY: upper.pivot.position.y, tilt: upper.pivot.quaternion.angleTo(upper.pivot.quaternion.clone().identity()),
                lowerOffset: lower.pivot.position.distanceTo(origin), shadows: shadow.visible && shadow.receiveShadow,
                planesAttached: [lower, upper].every(half => Math.abs(half.plane.distanceToPoint(half.pivot.position)) < 1e-5),
              });
            }
            if (flow.comicFlash && !riftTelemetry.impacts.includes(flow.impactCount)) riftTelemetry.impacts.push(flow.impactCount);
            if (flow.whiteout > 0) riftTelemetry.white.push([flow.worldAge, flow.whiteout]);
            if (flow.blackout > 0) riftTelemetry.blackouts.push([flow.worldAge, flow.blackout]);
            if (flow.crossedWaist && !flow.skyBlue) riftTelemetry.destroyedBlue ??= flow.worldAge;
            if (flow.scorched) riftTelemetry.travel = flow.cleaveDistance;
            if (flow.worldAge >= 5.5 && riftTelemetry.lookingAtGojo === undefined) {
              const { player, boss } = game;
              const headForward = player.actor.sockets.head.getWorldDirection(player.position.clone()).setY(0).normalize();
              const toGojo = boss.position.clone().sub(player.position).setY(0).normalize();
              riftTelemetry.lookingAtGojo = headForward.dot(toGojo);
            }
            const checkpoint = riftShots[riftShotIndex];
            if (checkpoint && flow.worldAge >= checkpoint[0] - 1e-8 && !window.riftHold) {
              window.riftHold = true;
              window.riftShotName = checkpoint[1];
              riftShotIndex++;
            }
          }
        }
        return result;
      };
    }, shots);
    await frame.evaluate(() => { game.player.cooldowns.PURPLE = 9; });
    if (width === 1440) await key('KeyG');
    else await frame.evaluate(() => {
      const start = performance.now();
      for (const [code, at] of [['KeyQ', start], ['KeyE', start + 65]]) {
        const event = new KeyboardEvent('keydown', { code, bubbles: true });
        Object.defineProperty(event, 'timeStamp', { value: at });
        document.dispatchEvent(event);
      }
    });
    if (shots.length) {
      for (const [, name] of shots) {
        await frame.waitForFunction(label => window.riftShotName === label && window.riftHold, name);
        if (name === '03-wide') {
          assert.deepEqual(await texts('#finale-incantation b'), JAPANESE);
          await fit(frame, ['#finale-incantation']);
        }
        if (name === '05-rift') {
          await fit(frame, ['#finale-blast-title']);
          assert.equal(await frame.locator('#finale-blast-title').textContent(), '世界斩');
        }
        if (name === '07-two-shot') {
          await fit(frame, ['#narration']);
          assert.equal(await frame.locator('#narration').textContent(), '值得敬佩，五条悟，恐怕我一辈子都不会忘了你吧');
          assert.equal(await frame.evaluate(() => game.world.arena.scorched.group.visible), true);
        }
        await page.screenshot({ path: path.join(shotDir, name + '.png') });
        await frame.evaluate(() => { window.riftHold = false; game.lastFrame = undefined; });
      }
    } else {
      await frame.locator('#finale-incantation b:nth-child(3)').waitFor();
      assert.deepEqual(await texts('#finale-incantation b'), JAPANESE);
      await fit(frame, ['#finale-incantation']);
      await frame.locator('#finale-blast-title').waitFor();
      await fit(frame, ['#finale-blast-title']);
      assert.equal(await frame.locator('#finale-blast-title').textContent(), '世界斩');
    }
    await frame.locator('#gameover[data-win=true]').waitFor();
    await frame.waitForFunction(() => game.victoryRendered);
    assert.equal(await frame.locator('#result').textContent(), '两面宿傩胜出');
    assert.equal(await frame.locator('#victory-cg').evaluate(async image => { await image.decode(); return image.naturalWidth; }), 760);
    const timeline = await frame.evaluate(() => {
      const { world, sukunaFlow: flow, player, boss } = game;
      const shot = flow.shot(player.position, boss.position);
      return {
        verses: verseProgress, slash: m3Slash, down: m3Down, finish: flow.worldAge,
        destroyed: world.arena.pillars.filter(pillar => pillar.destroyed).length - executionPillarsBefore,
        result: {
          waistVisible: [flow.waist.lower.pivot, flow.waist.upper.pivot].every(pivot => pivot.parent === world.scene && pivot.visible),
          upperY: flow.waist.upper.pivot.position.y,
          originalHidden: !boss.object.visible,
          scorch: world.arena.scorched.group.visible,
          scars: game.effects.effects.filter(effect => effect.object.name === 'world-rift-scar').length,
          cameraError: world.camera.position.distanceTo(shot.position),
          lookError: game.camera.look.distanceTo(shot.look),
        },
        telemetry: riftTelemetry,
      };
    });
    assert.deepEqual(timeline.verses.map(row => row.words), [JAPANESE.slice(0, 1), JAPANESE.slice(0, 2), JAPANESE]);
    const phases = [.15, .95, 1.75];
    timeline.verses.forEach((row, i) => assert.ok(Math.abs(row.at - phases[i]) < .13));
    assert.equal(timeline.slash.hp, threshold);
    assert.ok(Math.abs(timeline.slash.at - 3.20) < .13);
    assert.equal(timeline.down.hp, 0);
    assert.ok(timeline.down.originalHidden && timeline.down.halves && !timeline.down.defeated && Math.abs(timeline.down.at - 4.25) < .05);
    assert.ok(timeline.destroyed > 0 && Math.abs(timeline.finish - 7.6) < .05);
    const telemetry = timeline.telemetry;
    assert.deepEqual(telemetry.impacts, [1, 2, 3]);
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-4, `${actual} != ${expected}`);
    telemetry.telegraph.forEach((value, index) => near(value, [1.06, 0, 0, 36, .40][index]));
    telemetry.crescent.forEach((value, index) => near(value, [.75, 1.08, 18, 41, 2.6, 3][index]));
    assert.equal(telemetry.scars.length, 3);
    for (const [length, alongAxis] of telemetry.scars) { near(length, 22); near(alongAxis, 0); }
    near(telemetry.travel, 26);
    const { motion } = telemetry;
    const clips = motion.stages.map(([clip]) => clip);
    assert.deepEqual(clips, [
      'Sukuna_Domain', 'Sukuna_Domain', 'Sukuna_Domain',
      'Sukuna_Dismantle', 'Sukuna_Dismantle', 'Sukuna_Dismantle', 'Sukuna_Dismantle', 'Sukuna_Dismantle',
      'Sukuna_Idle', 'Sukuna_Idle',
    ]);
    const playback = motion.stages.map(([, progress]) => progress);
    assert.ok(playback[0] > .18 && playback[2] > .85 && playback[2] < .86);
    near(playback[3], .06);
    assert.ok(playback[4] > .32 && playback[4] < .34 && playback[5] > .50 && playback[5] < .56);
    near(playback[6], 1);
    near(playback[7], 1);
    near(motion.rootTravel, 0);
    near(motion.minFacing, 1);
    assert.ok(motion.footStep < .012 && motion.armStep < .50, JSON.stringify(motion));
    near(motion.headDip, .12);
    const [cut, delay, slide, fall, land, aftermath] = telemetry.halves;
    assert.ok(cut.separation < .005 && delay.separation < .005);
    assert.ok(slide.separation > .20 && slide.separation < .35 && fall.upperY < slide.upperY);
    near(land.upperY, .16);
    near(land.tilt, 94 * Math.PI / 180);
    near(aftermath.lowerOffset, 0);
    assert.ok(aftermath.shadows && telemetry.halves.every(reading => reading.planesAttached));
    assert.equal(telemetry.groundRings, 0);
    assert.ok(telemetry.destroyedBlue >= 3.25 - 1e-8 && telemetry.destroyedBlue <= 3.30);
    assert.ok(telemetry.lookingAtGojo > .8, JSON.stringify(telemetry));
    assert.ok(telemetry.silence.length === 1 && Math.abs(telemetry.silence[0][0] - 2.55) < .05 && telemetry.silence[0][1] === .40);
    assert.ok(telemetry.flares.every(([t, power]) => power <= (t < 1.75 ? 28 : 42)));
    assert.ok(telemetry.white.length > 0 && telemetry.white.every(([t, opacity]) => t >= 3.28 && t <= 3.55 && opacity <= .14));
    assert.ok(telemetry.blackouts.length > 0 && telemetry.blackouts.every(([t, alpha]) => t >= 6.85 && alpha <= 1));
    const { result } = timeline;
    assert.ok(result.waistVisible && result.originalHidden && result.scorch && result.scars === 3, JSON.stringify(result));
    near(result.upperY, .16);
    assert.ok(result.cameraError < .03 && result.lookError < .03, JSON.stringify(result));
    await frame.locator('#victory-cg').evaluate(image => Promise.all(image.getAnimations().map(animation => animation.finished)));
    await fit(frame, ['#victory-cg', '#result', '#battle-summary', '#restart', '#result-title']);
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `09-victory-${width}.png`) });
    assert.deepEqual(await texts('#finale-incantation b'), GOJO_VERSES);
    const disposals = await trackWaistDisposal(frame);
    const restart = width === 1440;
    await tap(restart ? '#restart' : '#result-title');
    if (restart) await frame.waitForFunction(() => game.state === 'COMBAT' && game.playable === 'sukuna' && !game.transitioning);
    await verifyWaistCleanup(frame, disposals);
    if (restart) {
      await key('Escape');
      await frame.locator('#pause-menu[open]').waitFor();
      await tap('#return-to-title');
    }
    assert.equal(await frame.locator('#finale-blast-title').textContent(), '虚式「茈」');
    assert.ok(await frame.locator('#sukuna-final-fade').isHidden());
    assert.equal(await frame.evaluate(() => game.world.arena.scorched.group.visible), false);
    await tap('#start');
    await frame.waitForFunction(() => game.playable === 'gojo' && game.state === 'COMBAT' && !game.transitioning);
    await verifySkillPalette(frame, false);
    await key('Digit6');
    await frame.locator('#domain-react').waitFor();
    await key('Digit6');
    await verifyCutin(frame, fit, false);
    await domainShot('gojo-cutin');
    await frame.waitForFunction(() => game.domain.inClash);
    await key('Digit7');
    await frame.locator('.domain-zero').waitFor();
    await frame.locator('.domain-seal[data-branch=zero]').waitFor();
    await verifySeal(frame, fit, false);
    await domainShot('gojo-seal');
    assert.deepEqual(await texts('#finale-incantation b'), GOJO_VERSES);
    assert.deepEqual(await frame.evaluate(() => [origin, transports, Math.max(0, document.documentElement.scrollWidth - innerWidth),
      Math.max(0, document.documentElement.scrollHeight - innerHeight)]), ['null', [], 0, 0]);
    assert.deepEqual(errors, []);
    assert.ok([...requests].every(path => path === '/' || /\.(?:js|html|css)$/.test(path)));
    console.log(JSON.stringify({ viewport: [width, height], difficulty, slash: timeline.slash, down: timeline.down,
      finish: timeline.finish, destroyed: timeline.destroyed, flares: telemetry.flares, impacts: telemetry.impacts, motion,
      result, exit: restart ? 'restart' : 'title', disposed: disposals }));
  } finally { await page.close(); }
}

async function verifyInterrupted(browser, url, expose) {
  const { page, frame, tap, key, errors } = await open(browser, url, expose, 1024, 580, '新宿决战');
  try {
    for (const [age, button, state, playable] of [
      [4.0, '#reset-fight', 'COMBAT', 'sukuna'],
      [5.5, '#return-to-title', 'TITLE', 'gojo'],
    ]) {
      await key('Digit8');
      await key('Digit8');
      await key('KeyG');
      await frame.waitForFunction(age => game.sukunaFlow.worldAge >= age, age);
      await key('Escape');
      await frame.locator('#pause-menu[open]').waitFor();
      const disposals = await trackWaistDisposal(frame);
      await tap(button);
      await frame.waitForFunction(({ state, playable }) => game.state === state && game.playable === playable && !game.transitioning, { state, playable });
      await verifyWaistCleanup(frame, disposals);
      console.log(JSON.stringify({ interruptedAt: age, action: button, disposed: disposals, restored: true }));
    }
    await tap('#start');
    await frame.waitForFunction(() => game.playable === 'gojo' && game.state === 'COMBAT' && !game.transitioning);
    assert.ok(await frame.evaluate(() => game.player.object.visible
      && game.player.actor.rig.materials.every(material => !material.clippingPlanes?.length)));
    await key('Digit8');
    await frame.locator('#finale-status strong').filter({ hasText: '[Q]' }).waitFor();
    await key('KeyQ');
    await frame.locator('#finale-status[data-ready=true]').waitFor();
    await key('KeyE');
    await frame.locator('#gameover[data-win=true]').waitFor();
    assert.equal(await frame.locator('#result').textContent(), '也就是说，是五条悟赢了');
    console.log(JSON.stringify({ gojoAfterInterrupt: 'Digit8 victory', visible: true }));
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

module.exports = async (browser, url, expose, fit) => {
  const session = await open(browser, url, expose, 1024, 580, '新宿决战');
  try {
    await session.key('Digit9', true);
    await verifyFormula(session.frame);
    assert.deepEqual(session.errors, []);
  } finally { await session.page.close(); }
  for (const [index, [width, height]] of VIEWS.entries())
    await verifyView(browser, url, expose, fit, width, height, index);
  await verifyInterrupted(browser, url, expose);
};
