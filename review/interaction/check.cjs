const assert = require('node:assert/strict');
const path = require('node:path');
const { open, load, when, start, url } = require('../m2/browser.cjs');

const save = (page, name) => page.screenshot({ path: path.join(process.env.QA_SCREENSHOTS || __dirname, `${name}.png`) });
const state = (page, expected) => page.waitForFunction(expected => session.state === expected, expected);
const finale = (page, expected) => page.waitForFunction(expected => session.finale.state === expected, expected);

async function frozen(page, snapshot = () => ({
  time: session.time, domain: session.domain.elapsed, finale: session.finale.elapsed,
  reaction: session.domain.reactionLeft, music: session.audio.context.currentTime,
  player: session.player.position.toArray(), boss: session.boss.position.toArray(),
  camera: session.world.camera.position.toArray(),
})) {
  await page.waitForFunction(() => session.state === 'PAUSED' && session.audio.context.state === 'suspended');
  const before = await page.evaluate(snapshot);
  await page.waitForTimeout(350);
  assert.deepEqual(await page.evaluate(snapshot), before);
  assert.ok(await page.locator('#pause-menu').isVisible());
  assert.equal(await page.locator('#freeze').isVisible(), false);
  return before;
}

const inspected = () => ({
  theme: session.world.theme, hp: [session.player.hp, session.boss.hp],
  domain: session.domain.state, finale: session.finale.state, ai: session.boss.state,
  pillars: session.world.arena.pillars.filter(pillar => pillar.cap.parent.visible && !pillar.cut).length,
  city: session.world.arena.city.visible, street: session.world.arena.street.visible,
  scorched: Boolean(session.world.arena.scorched?.group.visible),
  context: session.audio.context?.state ?? null, music: !!session.audio.music,
  voices: session.audio.domainVo.length, chant: !!session.audio.purpleVoice,
});

async function returnToTitle(page){
  await page.evaluate(() => { window.lastContext = session.audio.context; });
  await page.locator('#return-to-title').click();
  await state(page, 'TITLE');
  await page.waitForFunction(() => lastContext.state === 'closed');
  const result = await page.evaluate(inspected);
  assert.deepEqual(result, {
    theme: 'shinjuku', hp: [1800, 2600], domain: 'BEFORE', finale: 'IDLE', ai: 'STALK_STRAFE',
    pillars: 8, city: true, street: true, scorched: false, context: null, music: false, voices: 0, chant: false,
  });
  assert.equal(await page.locator('#pause-menu').isVisible(), false);
  assert.equal(await page.locator('#cover').isVisible(), true);
  return result;
}

(async () => {
  const browser = await open();
  const errors = [], outside = [];
  try {
    const page = browser.pages()[0];
    await load(page, errors, outside);
    await page.evaluate(() => {
      window.musicOffsets = [];
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        if (this.loop && this.buffer?.duration > 140) musicOffsets.push(args[1] ?? 0);
        return original.apply(this, args);
      };
    });
    const guide = page.locator('#key-guide');
    await page.locator('#title-controls').click();
    assert.equal(await guide.isVisible(), true);
    const hero = await page.locator('#game-title').boundingBox();
    const guideBox = await guide.boundingBox();
    assert.ok(hero.x + hero.width < guideBox.x);
    assert.deepEqual(await guide.locator('kbd').allTextContents(), ['W A S D','Tab','鼠标左键','Space','Q','E','G','F（长按）','R','Esc','M']);
    await save(page, 'title-controls');
    await page.keyboard.press('Escape');
    assert.equal(await guide.isVisible(), false);
    await page.locator('#title-controls').click();
    await page.mouse.click(20, 25);
    assert.equal(await guide.isVisible(), false);
    await page.locator('#title-controls').click();
    await page.locator('#close-key-guide').click();
    assert.equal(await guide.isVisible(), false);

    await page.keyboard.press('Shift+Digit9');
    await start(page);
    await page.waitForFunction(() => session.audio.music);
    assert.deepEqual(await page.evaluate(() => musicOffsets), [0]);
    assert.deepEqual(await page.locator('.abilities:not(.domain-abilities) kbd').allTextContents(), ['左键','SPACE','Q','E']);
    await page.locator('#arena').click({ button: 'right', position: { x: 720, y: 450 } });
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => session.player.cooldowns.RED), 0);
    await page.keyboard.press('e');
    const redCooldown = await page.waitForFunction(() => session.player.cooldowns.RED || false);
    assert.ok(Math.abs(await redCooldown.jsonValue() - 3.5) < .15);
    await page.setViewportSize({ width: 800, height: 500 });
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('.abilities:not(.domain-abilities) .ability')].every(chip => chip.scrollWidth <= chip.clientWidth && getComputedStyle(chip).whiteSpace === 'nowrap')));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('m');
    await page.waitForFunction(() => session.audio.music.mute.gain.value === 0);
    await page.keyboard.press('m');
    await page.waitForFunction(() => session.audio.music.mute.gain.value === 1);
    await page.keyboard.press('5');
    assert.equal(await page.locator('#freeze').isVisible(), true);
    assert.equal(await page.locator('#pause-menu').isVisible(), false);
    await page.keyboard.press('5');

    await page.keyboard.press('6');
    await when(page, 'DOMAIN_REACT_WINDOW');
    await page.keyboard.press('Escape');
    const reaction = await frozen(page);
    assert.ok(reaction.reaction > 0 && reaction.reaction <= 1.5);
    await page.locator('#pause-controls').click();
    assert.equal(await guide.isVisible(), true);
    await page.keyboard.press('Escape');
    assert.equal(await guide.isVisible(), false);
    assert.equal(await page.locator('#pause-menu').isVisible(), true);
    await page.keyboard.press('Escape');
    await state(page, 'COMBAT');
    await page.keyboard.press('g');
    await page.waitForFunction(() => session.domain.state === 'OPENING' && session.audio.domainVo.length === 2);
    await page.evaluate(() => { window.voices = session.audio.domainVo.map(voice => voice.source); });
    await page.keyboard.press('Escape');
    await frozen(page);
    await save(page, 'pause-menu');
    assert.ok(await page.evaluate(() => session.audio.domainVo.every((voice, i) => voice.source === voices[i])));
    await page.locator('#resume-fight').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && session.audio.context.state === 'running');
    await when(page, 'CLASH');
    await page.keyboard.press('Escape');
    await frozen(page);
    const health = await page.evaluate(() => {
      const { boss, domain } = session;
      const direction = boss.position.clone().set(0, 0, 0);
      boss.receive(boss.hp - 1690, direction, 0, 'punch');
      const at = boss.hp;
      boss.receive(95, direction, 0, 'red');
      return [domain.phase, at, boss.hp];
    });
    assert.deepEqual(health, [1, 1690, 1595]);
    await returnToTitle(page);
    await start(page);
    await page.waitForFunction(() => session.audio.music && session.audio.context !== lastContext);
    assert.equal(await page.locator('#player-hp').textContent(), '1800 / 1800');
    assert.equal(await page.locator('#boss-hp').textContent(), '2600 / 2600');
    await page.evaluate(() => {
      Object.defineProperty(document, 'pointerLockElement', {configurable: true, value: document.getElementById('arena')});
      document.dispatchEvent(new Event('pointerlockchange'));
      delete document.pointerLockElement;
      document.dispatchEvent(new Event('pointerlockchange'));
      document.dispatchEvent(new KeyboardEvent('keydown', {code:'Escape', cancelable:true}));
    });
    await frozen(page);
    await page.evaluate(() => { window.lastContext = session.audio.context; });
    await page.locator('#reset-fight').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning && session.audio.context !== lastContext);
    assert.equal(await page.evaluate(() => lastContext.state), 'closed');
    assert.equal(await page.evaluate(() => session.domain.state), 'BEFORE');
    await page.keyboard.press('Escape');
    await returnToTitle(page);

    await page.locator('#practice').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning && session.audio.purpleChantBuffer);
    await page.keyboard.press('8');
    await finale(page, 'CLIMAX_41S');
    assert.equal(await page.locator('#narration').textContent(), '终局阶段：按 [Q] 在高空部署「苍」！');
    await page.keyboard.press('q');
    await page.waitForFunction(() => session.finale.state === 'CHANT' && session.finale.progress > .04);
    assert.match(await page.locator('#narration').textContent(), /^茈发动前的41秒内/);
    await page.evaluate(() => { window.chantVoice = session.audio.purpleVoice.source; });
    await page.keyboard.press('Escape');
    await frozen(page);
    assert.ok(await page.evaluate(() => session.audio.purpleVoice.source === chantVoice));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => session.finale.progress > .51);
    assert.equal(await page.locator('#narration').textContent(), '九綱、偏光、烏と声明、表裏の間！');
    await finale(page, 'READY');
    assert.equal(await page.locator('#narration').textContent(), '吟唱完毕！立即按 [E] 发射「赫」引爆无限制茈！');
    assert.equal(await page.locator('#finale-status output').textContent(), '100%');
    assert.equal(await page.locator('#red-chip').getAttribute('data-finale-ready'), 'true');
    assert.equal(await page.locator('#narration').evaluate(el => getComputedStyle(el).borderColor), 'rgb(255, 46, 76)');
    await save(page, 'finale-ready');
    await page.locator('#arena').click({ button: 'right', position: { x: 720, y: 450 } });
    assert.equal(await page.evaluate(() => session.finale.state), 'READY');
    await page.keyboard.press('e');
    await finale(page, 'DESTRUCTION');
    assert.equal(await page.locator('#red-chip').getAttribute('data-finale-ready'), 'false');
    assert.equal(await page.locator('#narration').isVisible(), false);
    await page.waitForFunction(() => session.finale.scorched);
    assert.equal(await page.evaluate(() => musicOffsets.at(-1)), 140);
    await page.keyboard.press('Escape');
    await frozen(page);
    assert.equal(await page.evaluate(() => session.world.arena.city.visible), false);
    const reset = await returnToTitle(page);
    await start(page);
    await page.waitForFunction(() => session.audio.music && session.audio.context !== lastContext);
    assert.equal(await page.evaluate(() => session.audio.domainVo.length), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(outside.filter(request => !request.startsWith('blob:' + url)), []);
    console.log(JSON.stringify({ reactionLeft: reaction.reaction, reset, controls: true, music: true, pausedDomainVoice: true, pausedChant: true, simulatedPointerLockExit: true, finaleCue: true, redKeyboardOnly: true, health }, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
