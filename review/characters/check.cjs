const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.QA_PLAYWRIGHT || 'playwright');

const base = process.env.QA_SANDBOX || 'http://127.0.0.1:4173/sandbox/';
const visualOnly = process.argv.includes('--visual');
const output = process.env.QA_CHARACTER_CAPTURE || path.join(__dirname, visualOnly ? 'visual-review' : 'screenshots');

const sampleFPS = frame => frame.evaluate(() => new Promise(resolve => {
  let first, frames = 0;
  function sample(now) {
    first ??= now;
    if (now - first >= 1400) resolve({ fps: 1000 * frames / (now - first), profile: game.world.renderer.domElement.dataset.renderProfile });
    else { frames++; requestAnimationFrame(sample); }
  }
  requestAnimationFrame(sample);
}));

async function openGame(browser, viewport, mobile = false, broken = false) {
  const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  const errors = [], warnings = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
    if (message.type() === 'warning') warnings.push(message.text());
  });
  page.on('response', response => {
    if (response.headers()['access-control-allow-origin']) errors.push('Unexpected CORS response');
  });
  await page.addInitScript(() => {
    window.requests = [];
    const fetch = window.fetch;
    window.fetch = (...args) => { requests.push(`fetch ${args[0]}`); return fetch(...args); };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (...args) { requests.push(`xhr ${args[1]}`); return open.apply(this, args); };
  });
  await page.route('**/assets/index-*.js', async route => {
    const response = await route.fetch();
    const code = await response.text();
    const entry = /([\w$]+)\(\)\}\)\(\);\s*$/;
    assert.match(code, entry);
    await route.fulfill({ response, body: code.replace(entry, 'window.gameReady=$1()})();') });
  });
  if (broken) await page.route('**/assets/character-data.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nwindow.__SHINJUKU_ASSETS__.models.gojo='invalid';` });
  });
  await page.goto(base);
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  const frame = page.frames().find(candidate => candidate.parentFrame());
  await frame.waitForFunction(() => document.body.dataset.boot === 'ready');
  await frame.evaluate(async () => { window.game = await window.gameReady; });
  await frame.locator('#start').click();
  await frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning);
  assert.equal(await frame.evaluate(() => origin), 'null');
  return { page, frame, errors, warnings };
}

async function checkDesktop({ page, frame, errors, warnings }) {
  await frame.addStyleTag({ content: '#freeze{display:none!important}#hud *{transition-duration:0s!important}' });
  console.log(JSON.stringify({ desktop: await sampleFPS(frame) }));
  const screenshot = async name => {
    await frame.waitForFunction(() => !game.drawFrozen);
    return page.screenshot({ path: path.join(output, name) });
  };
  const setup = await frame.evaluate(() => {
    const { player, boss } = game;
    game.paused = true;
    game.practice = true;
    const measure = (fighter, opponent) => {
      const { object, actor, position } = fighter;
      const { rig, skeleton, actions } = actor.rig;
      object.updateMatrixWorld(true);
      let mesh;
      rig.traverse(node => { if (node.isSkinnedMesh) mesh = node; });
      mesh.computeBoundingBox();
      const box = mesh.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      const target = opponent.position.clone().sub(position).setY(0).normalize();
      const facing = skeleton.Head.getWorldDirection(position.clone()).setY(0).normalize();
      const shoulders = skeleton.LeftArm.getWorldPosition(position.clone()).sub(skeleton.RightArm.getWorldPosition(position.clone()));
      const chest = shoulders.cross(position.clone().set(0,1,0)).setY(0).normalize();
      return { bones: Object.keys(skeleton).length, clips: [...new Set([...actions.values()].map(action => action.getClip().name))],
        firstTimes: [...actions.values()].map(action => Math.min(...action.getClip().tracks.map(track => track.times[0]))),
        material: [mesh.material.type, mesh.material.map.image.width, mesh.material.map.image.height, mesh.material.map.colorSpace,
          mesh.material.metalness, mesh.material.roughness, mesh.castShadow, mesh.receiveShadow, mesh.material.emissive.getHex(), mesh.material.side],
        feet: box.min.y - position.y, top: box.max.y - position.y, headFacing: facing.dot(target), chestFacing: chest.dot(target) };
    };
    window.stepScene = count => {
      for (let i = 0; i < count; i++) {
        game.domain.advanceRealtime(1 / 60);
        game.step(1 / 60);
        game.effects.update(1 / 60);
        game.effects.afterRender();
      }
    };
    window.arrange = (distance = 3) => {
      game.resetBattle();
      game.announce('', 'start');
      game.paused = true;
      game.practice = true;
      player.position.set(0, 0, distance / 2);
      boss.position.set(0, 0, -distance / 2);
      stepScene(10);
    };
    window.drawScene = (x, y, z, lookY = 1) => {
      game.camera.position.set(x, y, z);
      game.camera.look.set(0, lookY, 0);
      game.camera.initial = false;
      game.camera.roll = game.camera.shake = 0;
      game.flames.update(1 / 60, game.finale.cinematic || game.domain.cinematic && game.domain.state !== 'REVEAL');
      game.drawFrozen = true;
    };
    arrange();
    game.announce('最强与最强，在新宿的废墟之间相遇。', 'start');
    drawScene(4.05, 1.76, .64);
    return [measure(player,boss), measure(boss,player)];
  });
  await screenshot('01-face-off.png');
  assert.deepEqual(setup.map(actor => [actor.bones, actor.clips.length]), [[65, 9], [65, 8]]);
  for (const [index, actor] of setup.entries()) {
    assert.ok(actor.headFacing > .99 && actor.chestFacing > .75, JSON.stringify(actor));
    assert.ok(actor.firstTimes.every(time => time === 0));
    assert.ok(Math.abs(actor.feet) < .025 && actor.top > 1.60);
    assert.deepEqual(actor.material, ['MeshStandardMaterial', 1024, 1024, 'srgb', .05, index ? .82 : .90, true, true, 0, index ? 2 : 0]);
  }
  console.log(JSON.stringify({ setup }));

  const actions = await frame.evaluate(() => {
    const { player, boss } = game;
    const clip = fighter => fighter.actor.rig.action.getClip().name;
    const movement = [];
    arrange(6);
    game.keys.add('KeyD');
    player.updateFighter(1 / 60);
    boss.stalk(1 / 60, player);
    for (const fighter of [player, boss]) {
      const rig = fighter.actor.rig;
      const hips = rig.skeleton.Hips;
      for (let i = 0; i < 15; i++) fighter.actor.update(1 / 60, 'run', undefined, 1, 5.6);
      const fixed = hips.position.clone();
      const spread = [];
      const forward = fighter.object.getWorldDirection(hips.position.clone()).setY(0).normalize();
      let facing = 1;
      for (let i = 0; i < 40; i++) {
        fighter.actor.update(1 / 60, 'run', undefined, 1, 5.6);
        spread.push(hips.position.clone().sub(fixed).toArray());
        facing = Math.min(facing, rig.skeleton.Head.getWorldDirection(hips.position.clone()).setY(0).normalize().dot(forward));
      }
      movement.push({ clip: clip(fighter), horizontal: Math.max(...spread.flatMap(offset => [Math.abs(offset[0]), Math.abs(offset[1])])),
        bob: Math.max(...spread.map(offset => Math.abs(offset[2]))), facing });
    }
    const pausedAt = player.actor.rig.mixer.time;
    game.drawFrozen = false;
    drawScene(7.3, 3.05, .12);
    return { movement, pausedAt };
  });
  await screenshot('02-running.png');
  assert.ok(actions.movement.every(item => item.horizontal < .00001 && item.bob > .005 && item.facing > .97), JSON.stringify(actions));
  assert.equal(await frame.evaluate(() => game.player.actor.rig.mixer.time), actions.pausedAt);
  const frozen = await frame.evaluate(() => {
    arrange();
    game.effects.stop(.12);
    const a = game.player.actor.rig.mixer.time;
    stepScene(4);
    const hitStop = game.player.actor.rig.mixer.time === a;
    game.domain.zero();
    const z = [game.player, game.boss].map(fighter => fighter.actor.rig.mixer.time);
    stepScene(14);
    return [hitStop, ...[game.player, game.boss].map((fighter, i) => fighter.actor.rig.mixer.time === z[i])];
  });
  assert.deepEqual(frozen, [true, true, true]);
  const guard = await frame.evaluate(() => {
    const { player, boss, effects } = game;
    arrange(1.55);
    game.performAction('melee');
    const random = Math.random;
    Math.random = () => 0;
    player.blackCooldown = 4;
    try { stepScene(10); } finally { Math.random = random; }
    const first = player.actor.rig.action.getClip().name;
    const isBlocking = boss.guarding;
    if (!isBlocking) throw new Error('Expected actual first strike to be blocked');
    stepScene(6);
    drawScene(3.55, 1.9, .21, 1.12);
    return { first, guard: boss.actor.rig.action.getClip().name };
  });
  await screenshot('03-melee-guard.png');
  assert.deepEqual(guard, { first: 'Gojo_Attack1', guard: 'Sukuna_Guard' });
  const broken = await frame.evaluate(() => {
    const { boss, player } = game;
    game.performAction('red');
    for (let i = 0; i < 20 && !boss.guardBreaking; i++) stepScene(1);
    if (!boss.guardBreaking) throw new Error('Expected a Red guard break');
    stepScene(12);
    drawScene(4.4, 2.18, .8, 1.06);
    return boss.actor.rig.action.getClip().name;
  });
  await screenshot('04-guard-break.png');
  assert.equal(broken, 'Sukuna_GuardBreak');

  const parry = await frame.evaluate(() => {
    const { player, boss, domain, effects } = game;
    arrange(1.8);
    domain.enter('BURNOUT');
    player.burnoutTimer = 10;
    game.keys.add('KeyF');
    stepScene(3);
    const stance = player.actor.rig.action.getClip().name;
    const random = Math.random;
    Math.random = () => 0;
    let hit;
    try { hit = boss.rushStrike({ range: 2, damage: 60 }, player, boss.aim.copy(player.position).sub(boss.position).normalize()); }
    finally { Math.random = random; }
    stepScene(7);
    const spark = effects.group.getObjectByName('auto-guard');
    drawScene(-3.7, 1.95, -.33, 1.09);
    return { hit, stance, parry: player.actor.rig.action.getClip().name, gap: spark?.position.distanceTo(player.actor.chest(.30)) };
  });
  await screenshot('11-gojo-parry.png');
  assert.deepEqual([parry.hit, parry.stance, parry.parry], ['parried', 'Gojo_AutoGuard', 'Gojo_AutoGuard']);
  assert.ok(Math.abs(parry.gap - .14) < .045, JSON.stringify(parry));

  const dash = await frame.evaluate(() => {
    const { player, effects } = game;
    arrange(6);
    game.performAction('dash');
    stepScene(7);
    const ghosts = effects.effects.filter(({ object }) => {
      if (!object.isGroup || object === player.actor.object) return false;
      let skinned = false;
      object.traverse(node => { if (node.isSkinnedMesh && node.userData.sharedGeometry) skinned = true; });
      return skinned;
    }).length;
    drawScene(5.9, 2.6, 1.4);
    return { clip: player.actor.rig.action.getClip().name, ghosts };
  });
  await screenshot('10-dash-trails.png');
  assert.equal(dash.clip, 'Gojo_Blue');
  assert.ok(dash.ghosts > 0);
  const arts = await frame.evaluate(() => {
    const { player } = game;
    arrange(8);
    game.performAction('blue');
    for (let i = 0; i < 16 && !player.floatingBlue; i++) stepScene(1);
    drawScene(5.5, 2.75, 1.65);
    return { blue: player.actor.rig.action.getClip().name, floating: Boolean(player.floatingBlue) };
  });
  await screenshot('05-blue.png');
  assert.deepEqual([arts.blue, arts.floating], ['Gojo_Blue', true]);
  const purple = await frame.evaluate(() => {
    const { player } = game;
    arrange(8);
    game.performAction('purple');
    stepScene(22);
    const effect = player.purpleCharge.effect;
    const socket = effect.position.distanceTo(player.purpleOrigin());
    drawScene(6.8, 2.1, 2.5, 1.22);
    return { clip: player.actor.rig.action.getClip().name, socket };
  });
  await screenshot('06-ranged-purple.png');
  assert.equal(purple.clip, 'Gojo_Purple');
  assert.ok(purple.socket < .045);
  const wheel = await frame.evaluate(() => {
    const { boss, player, domain } = game;
    arrange(4.4);
    domain.open(1, 'dual');
    stepScene(24);
    drawScene(5.1, 2.6, .42);
    return [player.actor.rig.action.getClip().name, boss.actor.rig.action.getClip().name];
  });
  const domainShot = await screenshot('07-domain-signs.png');
  assert.deepEqual(wheel, ['Gojo_Domain', 'Sukuna_Domain']);
  const mounted = await frame.evaluate(() => {
    const { boss, domain } = game;
    arrange(3.2);
    domain.endDomains();
    boss.turn();
    stepScene(8);
    drawScene(4.7, 3.4, -.58, 1.3);
    boss.alignWheel();
    const head = boss.actor.sockets.headTop.getWorldPosition(boss.position.clone());
    const before = boss.wheel.group.getWorldPosition(boss.position.clone());
    boss.position.x += .75;
    boss.alignWheel();
    const after = boss.wheel.group.getWorldPosition(boss.position.clone());
    boss.position.x -= .75;
    return { anchor: boss.wheelAnchor.name, height: before.y - head.y, follow: after.x - before.x };
  });
  assert.ok(!(await screenshot('08-mahoraga-wheel.png')).equals(domainShot));
  assert.match(mounted.anchor, /HeadTop_End/);
  assert.ok(Math.abs(mounted.height - .42) < .025 && Math.abs(mounted.follow - .75) < .015, JSON.stringify(mounted));
  console.log(JSON.stringify({ actions, frozen, guard, broken, parry, dash, arts, purple, wheel: mounted }));
  await checkRuntime(frame, errors, warnings);
}

async function checkVisuals({ page, frame, errors, warnings }) {
  await frame.addStyleTag({ content: '#freeze{display:none!important}' });
  await frame.evaluate(() => {
    const { player, boss } = game;
    game.resetBattle();
    game.paused = game.practice = true;
    player.position.set(0, 0, 3.3);
    boss.position.set(0, 0, -2.7);
    game.hud.announce('  ', 'start');
    window.advanceScene = frames => {
      for(let i=0;i<frames;i++){
        game.domain.advanceRealtime(1/60);
        game.step(1/60);
        game.effects.update(1/60);
        game.effects.afterRender();
      }
    };
    window.captureView = async (x, y, z, focus = 1.05) => {
      game.camera.position.set(x, y, z);
      game.camera.look.set(0, focus, 0);
      game.camera.initial = false;
      game.camera.roll = game.camera.shake = 0;
      game.flames.update(1/60, game.domain.cinematic);
      game.drawFrozen = true;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    };
    game.keys.add('KeyW');
    advanceScene(13);
    game.keys.clear();
    return captureView(4.5, 2.05, 1.65);
  });
  assert.equal(await frame.locator('#narration').isVisible(), false);
  const idle = await frame.evaluate(() => {
    const caption = document.querySelector('#narration');
    const cards = getComputedStyle(document.querySelector('.domain-cutin-overlay'));
    return { text: caption.textContent, box: caption.getBoundingClientRect().height, cards: [cards.visibility,cards.opacity], clip: game.player.actor.rig.action.getClip().name };
  });
  assert.deepEqual(idle, { text: '  ', box: 0, cards: ['hidden','0'], clip: 'Gojo_Run' });
  const runPNG = await page.screenshot({ path: path.join(output, '01-running-no-subtitle.png') });

  await frame.evaluate(() => { game.performAction('domain'); advanceScene(1); });
  const cutin = frame.locator('.domain-cutin-overlay');
  const visibility = () => cutin.evaluate(element => {
    const style = getComputedStyle(element);
    return [style.visibility, style.opacity];
  });
  assert.deepEqual(await visibility(), ['hidden','0']);
  await frame.evaluate(() => {
    advanceScene(92);
    game.hud.updateCutscene(game.domain);
    game.hud.afterRender();
    game.hud.afterRender();
    return captureView(5.8, 2.23, .41);
  });
  assert.deepEqual(await visibility(), ['visible','1']);
  assert.equal(await cutin.getAttribute('data-mode'), 'dual');
  assert.equal(await cutin.getAttribute('data-reveal'), 'true');
  assert.equal(await frame.locator('#narration').isVisible(), true);
  const layout = await cutin.evaluate(element => [...element.children].map(card => {
    const {left, right, top, bottom} = card.getBoundingClientRect();
    return [card.offsetLeft, card.offsetLeft+card.offsetWidth, top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth];
  }));
  assert.ok(layout.every(box => box[2]) && layout[0][1] < layout[1][0], JSON.stringify(layout));
  const domainPNG = await page.screenshot({ path: path.join(output, '03-domain-cutin.png') });
  await frame.evaluate(() => { game.domain.advanceRealtime(2.482-game.domain.elapsed); });
  assert.deepEqual(await visibility(), ['hidden','0']);

  const wheel = await frame.evaluate(async () => {
    const { player, boss, world, domain } = game;
    domain.zero();
    advanceScene(150);
    player.position.set(0, 0, 1.5);
    boss.position.set(0, 0, -1.5);
    const anchor = boss.wheelAnchor, model = boss.wheel.group;
    const scratch = boss.position.clone();
    boss.alignWheel();
    const center = model.getWorldPosition(scratch.clone());
    const original = anchor.scale.clone(), originalRotation = anchor.quaternion.clone();
    anchor.scale.set(.4, 1.9, .7);
    anchor.rotateZ(.5);
    boss.position.x += .6;
    boss.alignWheel();
    const moved = model.getWorldPosition(scratch.clone());
    const head = anchor.getWorldPosition(scratch.clone());
    const size = model.getWorldScale(scratch.clone()).toArray();
    const up = scratch.clone().set(0,1,0).applyQuaternion(model.getWorldQuaternion(boss.object.quaternion.clone())).toArray();
    anchor.scale.copy(original);
    anchor.quaternion.copy(originalRotation);
    boss.position.x -= .6;
    await captureView(4.15, 3.15, -.47, 1.34);
    const point = model.getWorldPosition(scratch.clone()).project(world.camera);
    return { phase: domain.phase, state: domain.state, turns: boss.turns, visible: model.visible, size, up,
      parentInScene: boss.wheelMount.parent === world.scene,
      offset: moved.sub(head).toArray(), follow: head.x-center.x, point: [(point.x+1)*innerWidth/2,(1-point.y)*innerHeight/2] };
  });
  assert.ok(wheel.phase === 2 && wheel.state === 'SEALED' && wheel.turns >= 2 && wheel.visible && wheel.parentInScene, JSON.stringify(wheel));
  assert.deepEqual(wheel.size, [1,1,1]);
  assert.deepEqual(wheel.up, [0,1,0]);
  assert.ok(Math.abs(wheel.offset[0])<.0001 && wheel.offset[1]>=.35 && wheel.offset[1]<=.45 && Math.abs(wheel.offset[2])<.0001, JSON.stringify(wheel));
  assert.ok(Math.abs(wheel.follow-.6)<.001, JSON.stringify(wheel));
  const wheelPNG = await page.screenshot({ path: path.join(output, '02-mahoraga-wheel.png') });
  assert.ok(!wheelPNG.equals(domainPNG) && !wheelPNG.equals(runPNG) && !domainPNG.equals(runPNG), 'A capture duplicated an earlier frame');
  const gold = await frame.evaluate(async ({ png, point: [x,y] }) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const ctx = new OffscreenCanvas(image.width,image.height).getContext('2d');
    ctx.drawImage(image,0,0);
    const pixels = ctx.getImageData(Math.round(x)-85,Math.round(y)-38,170,76).data;
    let count=0;
    for(let i=0;i<pixels.length;i+=4){
      const [red,green,blue]=pixels.subarray(i,i+3);
      if(red>130 && green>80 && red>green*1.08 && green>blue*1.5)count++;
    }
    return count;
  }, { png: wheelPNG.toString('base64'), point: wheel.point });
  assert.ok(gold>40, JSON.stringify({ ...wheel, gold }));
  console.log(JSON.stringify({ idle, layout, wheel, gold }));
  await checkRuntime(frame, errors, warnings);
}

async function checkRuntime(frame, errors, warnings, fallback = false) {
  const runtime = await frame.evaluate(() => ({ origin, overflow: document.documentElement.scrollWidth - innerWidth, requests }));
  assert.deepEqual(runtime, { origin: 'null', overflow: 0, requests: [] });
  assert.deepEqual(errors, []);
  if (fallback) assert.ok(warnings.some(warning => /GLB fallback \(gojo\)/.test(warning)));
  else assert.ok(warnings.every(warning => !/GLB fallback|WebGL.*(?:INVALID|error)/i.test(warning)), warnings.join('\n'));
  console.log(JSON.stringify(runtime));
}

(async () => {
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ executablePath: process.env.QA_CHROME, args: ['--enable-gpu', '--use-angle=d3d11'] });
  try {
    const desktop = await openGame(browser, { width: 1024, height: 580 });
    if (visualOnly) { await checkVisuals(desktop); return; }
    await checkDesktop(desktop);
    await desktop.page.close();
    for (const width of [667, 844]) {
      const mobile = await openGame(browser, { width, height: width === 667 ? 375 : 390 }, true);
      await mobile.frame.locator('#touch-controls').waitFor();
      const performance = await sampleFPS(mobile.frame);
      await mobile.page.screenshot({ path: path.join(output, `09-mobile-${width}.png`) });
      await checkRuntime(mobile.frame, mobile.errors, mobile.warnings);
      console.log(JSON.stringify({ mobile: width, ...performance }));
      await mobile.page.close();
    }
    const fallback = await openGame(browser, { width: 1024, height: 580 }, false, true);
    assert.equal(await fallback.frame.evaluate(() => Boolean(game.player.actor.bones && game.boss.actor.rig)), true);
    await checkRuntime(fallback.frame, fallback.errors, fallback.warnings, true);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
