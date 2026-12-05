const assert = require('node:assert/strict');
const { openGame } = require('./phase-bars.cjs');

module.exports = async function checkAutoBattle(browser, url, exposeGame, fit) {
  const { page, frame, errors } = await openGame(browser, url, exposeGame, 1024, 580, false);
  try {
    const coverButton = frame.locator('#start-auto-battle');
    const toggle = frame.locator('#debug-auto-battle');
    await frame.evaluate(() => game.returnToTitle());
    assert.equal(await coverButton.isVisible(), false);
    await frame.locator('body').press('Shift+Digit9');
    assert.equal(await coverButton.isVisible(), true);
    await fit(frame, ['#start', '#title-skills', '#title-controls', '#practice', '#start-auto-battle', '#standalone-tip']);
    await coverButton.click();
    await frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning);
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
    await fit(frame, ['.debug', '#debug-badge']);
    assert.deepEqual(await frame.evaluate(() => [
      game.autoBattle.style, game.practice, game.debugInvincible, game.debugNoCooldown, game.camera.locked,
      document.querySelectorAll('[data-bind-action]').length,
    ]), ['standard', false, false, false, true, 14]);

    await frame.waitForFunction(() => game.boss.hp < game.boss.maxHP);
    await frame.locator('body').press('Escape');
    const pausedAt = await frame.evaluate(() => game.time);
    await page.waitForTimeout(150);
    assert.deepEqual(await frame.evaluate(() => [game.state, game.time, game.autoBattle.active]), ['PAUSED', pausedAt, true]);
    await frame.locator('#resume-fight').click();
    await frame.waitForFunction(() => game.state === 'COMBAT');
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    assert.deepEqual(await frame.evaluate(() => {
      const { autoBattle, player } = game;
      player.machine.clear();
      game.performAction('melee');
      return [autoBattle.active, autoBattle.move, autoBattle.guard, player.machine.queue.at(-1)?.input];
    }), [false, null, false, 'attack']);

    await toggle.click();
    await frame.locator('body').press('Shift+Digit9');
    assert.equal(await toggle.isVisible(), false);
    assert.equal(await frame.evaluate(() => game.autoBattle.active), false);
    await frame.evaluate(() => game.returnToTitle());
    await frame.locator('body').press('Shift+Digit9');
    await coverButton.click();
    await frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning);
    const result = await frame.evaluate(async () => {
      let seed = 832619;
      Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
      const requestFrame = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = () => 0;
      await new Promise(resolve => requestFrame(resolve));
      let now = game.lastFrame;
      Object.defineProperty(performance, 'now', { value: () => now });
      game.world.render = () => {};
      game.audio.getPurpleChantElapsed = () => null;
      game.audio.getSukunaRealizeElapsed = () => null;
      let space = 0;
      const arts = game.boss.endgameArts;
      const fire = arts.fire.bind(arts);
      arts.fire = (attack, ...args) => {
        if (attack.name === 'space') space++;
        return fire(attack, ...args);
      };
      for (let tick = 0; tick < 60 * 150 && game.state === 'COMBAT'; tick++) {
        now += 1000 / 60;
        game.frame(now);
      }
      return {
        state: game.state, victory: game.finale.victory, round: game.domain.round, phase: game.domain.phase,
        space, time: game.time, hp: game.player.hp, autoBattle: game.autoBattle.active, origin, networkCalls,
        overflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      };
    });
    assert.ok(result.victory && result.state === 'GAMEOVER' && result.round === 2 && result.phase === 2 && result.space >= 1,
      JSON.stringify(result));
    assert.equal(result.autoBattle, false);
    assert.deepEqual([result.origin, result.networkCalls, result.overflow, errors], ['null', [], [0, 0], []]);
    console.log(JSON.stringify({ autoBattle: result, pauseAndTakeover: true }));
  } finally {
    await page.close();
  }

  for (const [width, height, mobile] of [[1440, 900, false], [667, 375, true], [844, 390, true]]) {
    const { page, frame, errors } = await openGame(browser, url, exposeGame, width, height, mobile);
    try {
      await frame.evaluate(() => game.returnToTitle());
      await frame.locator('body').press('Shift+Digit9');
      assert.equal(await frame.locator('#start-auto-battle').isVisible(), !mobile);
      if (!mobile) await fit(frame, ['#start', '#title-skills', '#title-controls', '#practice', '#start-auto-battle', '#standalone-tip']);
      assert.deepEqual(await frame.evaluate(() => [
        document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight,
      ]), [0, 0]);
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
};
