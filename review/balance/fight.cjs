const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { open, load, start } = require('../m2/browser.cjs');

async function fight(page, style) {
  await page.evaluate(style => {
    const game = session;
    const { player, boss, domain, finale } = game;
    let previous, lastBossHP = boss.maxHP, sealedAt;
    window.run = { style, stages: [], minHP: player.maxHP, rounds: 0, damageEvents: 0, dash: 0, hits: {}, space: [], rctSeconds: 0, pressureTicks: 0, phaseTwoSeconds: null, cinematicSeconds: 0 };
    let rng = 832619;
    Math.random = () => (rng=(Math.imul(rng,1664525)+1013904223)>>>0)/4294967296;
    const fireArt = boss.endgameArts.fire.bind(boss.endgameArts);
    boss.endgameArts.fire = (attack,...args) => {
      if (attack.name === 'space') run.space.push(game.time);
      return fireArt(attack,...args);
    };
    const receive = boss.receive.bind(boss);
    boss.receive = (damage, direction, stun, source) => {
      if (source === 'bluePressure') run.pressureTicks++;
      return receive(damage,direction,stun,source);
    };
    const applyAction = game.applyAction.bind(game);
    game.applyAction = (action, ...args) => {
      if (action === 'dash') run.dash++;
      if (action === 'rct') run.rctCasts = (run.rctCasts || 0) + 1;
      return applyAction(action, ...args);
    };
    game.autoBattle.start(style);
    const step = game.step.bind(game);
    game.step = dt => {
      const state = `${domain.state}/${finale.state}`;
      if (state !== previous) {
        run.stages.push({ state, time: +game.time.toFixed(2), player: +player.hp.toFixed(1), boss: boss.hp });
        previous = state;
        if (domain.state === 'CLASH') run.rounds++;
      }
      if (domain.cinematic || finale.cinematic) run.cinematicSeconds += dt;
      if (domain.phase === 2) sealedAt ??= game.time;
      if (sealedAt !== undefined && finale.state !== 'IDLE') run.phaseTwoSeconds ??= game.time - sealedAt;
      const hp = player.hp;
      step(dt);
      if (player.rctActive) run.rctSeconds += dt;
      run.minHP = Math.min(run.minHP, player.hp);
      if (player.hp < hp - 1) run.damageEvents++;
      if (boss.hp < lastBossHP) {
        const difference = lastBossHP - boss.hp;
        run.hits[difference] = (run.hits[difference] || 0) + 1;
      }
      lastBossHP = boss.hp;
    };
  }, style);
  await page.waitForFunction(() => session.state === 'GAMEOVER', null, { timeout: 260000 });
  return page.evaluate(() => ({ ...run, time: session.time, operationSeconds: session.time - run.cinematicSeconds, player: session.player.hp,
    boss: session.boss.hp, turns: session.boss.turns, win: session.finale.victory, practice: session.practice }));
}

(async () => {
  const browser = await open();
  const errors = [], outside = [];
  try {
    const page = browser.pages()[0];
    await load(page, errors, outside);
    await start(page);
    const style = process.argv.includes('--cautious') ? 'cautious' : process.argv.includes('--fast') ? 'fast' : 'standard';
    const result = await fight(page, style);
    console.log(JSON.stringify(result, null, 2));
    assert.equal(result.practice, false);
    assert.equal(result.win, true);
    assert.ok(result.rounds >= 2 && result.damageEvents > 0);
    assert.ok(result.phaseTwoSeconds > 0 && result.turns === 4 && result.space.length > 0);
    if (style === 'standard') assert.ok(result.pressureTicks > 0);
    assert.deepEqual(errors, []);
    if (style === 'standard') {
      await page.screenshot({ path: path.join(__dirname, 'victory.png') });
      fs.writeFileSync(path.join(__dirname, 'fight-results.json'), JSON.stringify(result, null, 2));
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
