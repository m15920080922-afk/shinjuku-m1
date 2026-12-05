const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { openGame } = require('./phase-bars.cjs');

const SEEDS = Array.from({ length: 20 }, (_, index) => 832619 + index * 104729);
const CASES = [['expert', false], ['expert', true], ['standard', false], ['masher', false]];
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2 : null;
};
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

module.exports = async function hardBatch(browser, url, exposeGame) {
  const { page, frame, errors } = await openGame(browser, url, exposeGame, 1024, 580, false, '人外魔境');
  const rows = [];
  try {
    await frame.evaluate(async () => {
      const raf = requestAnimationFrame;
      window.requestAnimationFrame = () => 0;
      await new Promise(resolve => raf(resolve));
      await game.audio.context?.suspend();
      game.world.render = () => {};
      game.audio.getPurpleChantElapsed = () => null;
      game.audio.getSukunaRealizeElapsed = () => null;
    });
    for (const [style, zeroBlack] of CASES) {
      for (const seed of SEEDS) {
        const row = await frame.evaluate(({ style, zeroBlack, seed }) => {
          const { autoBattle: bot, player, boss, domain, finale } = game;
          let randomState = seed;
          let virtualTime = 0;
          const random = Math.random;
          const update = bot.update;
          const step = game.step;
          const dodge = player.triggerPerfectDodge;
          const strike = player.strike;
          const recover = boss.recover;
          const receive = boss.receive;
          const naturalDelays = [];
          const metrics = { effectiveSeconds: 0, flowSeconds: 0, burnoutDamage: 0, dodges: 0, minHp: player.maxHP, pierces: 0 };
          Math.random = () => (randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0) / 4294967296;
          Object.defineProperty(performance, 'now', { configurable: true, value: () => virtualTime });
          try {
            game.resetBattle();
            game.state = 'COMBAT';
            game.hud.state('COMBAT');
            game.practice = false;
            bot.start(style);
            player.triggerPerfectDodge = function (...args) {
              const success = dodge.apply(this, args);
              if (success) metrics.dodges++;
              return success;
            };
            if (zeroBlack) player.strike = function (...args) {
              const cooldown = this.blackCooldown;
              this.blackCooldown = Infinity;
              try { return strike.apply(this, args); }
              finally { this.blackCooldown = cooldown; }
            };
            boss.recover = function (delay) {
              const value = recover.call(this, delay);
              if (delay == null) naturalDelays.push(this.decisionIn);
              return value;
            };
            boss.receive = function (...args) {
              const armored = this.armored;
              const before = this.state;
              const value = receive.apply(this, args);
              if (args[4]?.pierce && armored && before === 'DOMAIN_AMP_RUSH' && this.state !== before) metrics.pierces++;
              return value;
            };
            game.step = function (dt) {
              const effective = !domain.cinematic && !finale.cinematic && player.hp > 0;
              const burned = domain.burned;
              const hp = player.hp;
              if (effective) {
                metrics.effectiveSeconds += dt;
                if (player.flow > 0) metrics.flowSeconds += dt;
              }
              step.call(this, dt);
              if (burned) metrics.burnoutDamage += Math.max(0, hp - player.hp);
              metrics.minHp = Math.min(metrics.minHp, player.hp);
            };
            if (style !== 'standard') bot.update = function () {
              const act = action => game.applyAction(action);
              const distance = Math.hypot(boss.position.x - player.position.x, boss.position.z - player.position.z);
              this.guard = false;
              this.move = null;
              if (style === 'masher') {
                this.move = 'moveForward';
                act('melee');
                if (player.hp < .40 * player.maxHP && distance <= 5.5) act('rct');
                return;
              }

              if (domain.reacting) { act('domain'); return; }
              if (domain.cinematic || finale.cinematic) return;
              if (domain.guardAvailable) {
                this.guard = domain.stamina >= .9 || domain.guard && domain.stamina > .07;
                this.move = 'moveBackward';
                if (domain.canRepair && (domain.round === 1 || player.hp < .58 * player.maxHP)) act('brainReset');
                if (player.rctReady && player.hp < player.maxHP - game.difficulty.rct.heal && distance > 9) act('rct');
                return;
              }
              if (domain.state === 'READY') { act('domain'); return; }
              if (finale.canDetonate) { act('red'); return; }
              if (finale.wantsSkyBlue) { act('blue'); return; }

              const machine = player.machine;
              const idle = machine.action === 'IDLE';
              const attacking = machine.action.startsWith('ATTACK_');
              const canDash = !player.stun && player.resolve('dash') === 'DASH';
              const wind = [.185, .195, .326][boss.rushIndex];
              const rushThreat = boss.state === 'DOMAIN_AMP_RUSH' && boss.rushStage === 'striking'
                && !boss.rushHit && wind - boss.rushTime <= .085 && distance <= 3.5;
              const arts = boss.endgameArts;
              const spaceThreat = arts.windup?.attack.name === 'space'
                && arts.windup.remaining + distance / 95 <= .105;
              if ((rushThreat || spaceThreat) && canDash) {
                this.move = rushThreat && distance > 1.55 ? 'moveForward' : 'moveRight';
                act('dash');
                return;
              }
              if (finale.state === 'CHANT') {
                this.move = distance < 6 ? 'moveBackward' : 'moveRight';
                return;
              }
              if (spaceThreat || arts.shots.some(shot => shot.attack.name === 'space')) {
                this.move = 'moveRight';
                if (!idle) return;
              }
              if (player.perfectDodgeCounterUntil > game.time) {
                this.move = 'moveForward';
                if (distance < 3.7) act('melee');
                return;
              }
              if (player.rctReady && player.hp < .72 * player.maxHP) {
                if (distance > 9) act('rct');
                else if (distance < 5.5 && canDash && !boss.amplified) {
                  this.move = 'moveBackward';
                  act('dash');
                  return;
                } else if (!boss.amplified && !domain.inClash) {
                  this.move = 'moveBackward';
                  return;
                }
              }
              if (player.purpleReady && idle && distance < 13 && distance > 2.4) act('purple');
              else if (player.floatingBlue && player.floatingBlue.remaining < 4.8 && !player.cooldowns.RED
                && distance < 8 && !boss.rushArmored) act('red');
              else if (boss.amplified && !domain.inClash && distance < 6) this.move = 'moveRight';
              else if (attacking && machine.cancelPhase && distance < 3.1) act('melee');
              else if (idle && !player.cooldowns.BLUE && !player.floatingBlue && distance < 5) act('blue');
              else if (idle && distance < 3.2) act('melee');
              else if (idle) this.move ??= 'moveForward';
            };
            for (let tick = 0; tick < 60 * 200 && game.state === 'COMBAT'; tick++) {
              virtualTime += 1000 / 60;
              game.frame(virtualTime);
            }
            return { seed, style, zeroBlack, won: game.state === 'GAMEOVER' && finale.victory,
              timeout: game.state === 'COMBAT', ...metrics, blackFlashes: player.blackFlashes,
              phase: domain.phase, finalHp: player.hp, bossHp: boss.hp, naturalDelays };
          } finally {
            Math.random = random;
            delete performance.now;
            bot.update = update;
            game.step = step;
            player.triggerPerfectDodge = dodge;
            player.strike = strike;
            boss.recover = recover;
            boss.receive = receive;
          }
        }, { style, zeroBlack, seed });
        rows.push(row);
        console.log(JSON.stringify({ ...row, naturalDelays: row.naturalDelays.length }));
      }
    }
    assert.deepEqual(await frame.evaluate(() => [origin, networkCalls]), ['null', []]);
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
  const summary = CASES.map(([style, zeroBlack]) => {
    const runs = rows.filter(row => row.style === style && row.zeroBlack === zeroBlack);
    const wins = runs.filter(row => row.won);
    return { style, zeroBlack, wins: wins.length, count: runs.length, winRate: wins.length / runs.length,
      minHpMedian: median(runs.map(row => row.minHp)),
      effectiveSecondsMedian: median(runs.map(row => row.effectiveSeconds)),
      dodgesMedian: median(runs.map(row => row.dodges)),
      piercesMedian: median(runs.map(row => row.pierces)),
      flowCoverage: runs.reduce((sum, row) => sum + row.flowSeconds, 0) / runs.reduce((sum, row) => sum + row.effectiveSeconds, 0),
      burnoutDamageMedian: median(runs.map(row => row.burnoutDamage)),
      naturalDecisionDelayMean: mean(runs.flatMap(row => row.naturalDelays)),
      blackFlashesMedian: median(runs.map(row => row.blackFlashes)),
      winBlackFlashesMedian: median(wins.map(row => row.blackFlashes)),
      timeouts: runs.filter(row => row.timeout).length };
  });
  const [expert, noBlack, standard, masher] = summary;
  const checks = {
    expertWinRate: expert.winRate >= .90,
    zeroBlackLoss: expert.wins - noBlack.wins <= 2,
    standardWinRange: standard.winRate >= .30 && standard.winRate <= .70,
    standardBlackFlashes: standard.winBlackFlashesMedian !== null && standard.winBlackFlashesMedian <= 2,
    masherLoses: masher.wins === 0,
    expertFlowCoverage: expert.flowCoverage >= .40 && expert.flowCoverage <= .80,
    decisionDelay: summary.every(row => row.naturalDecisionDelayMean <= .22),
  };
  const report = { seeds: SEEDS, summary, checks };
  if (process.env.QA_HARD_BATCH_REPORT) await fs.writeFile(process.env.QA_HARD_BATCH_REPORT, JSON.stringify({ ...report, rows }, null, 2));
  console.log(JSON.stringify(report, null, 2));
};

if (require.main === module) {
  process.argv.push('--hard-batch');
  require('./check.cjs');
}
