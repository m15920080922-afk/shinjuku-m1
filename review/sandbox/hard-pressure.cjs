const assert = require('node:assert/strict');
const { openGame } = require('./phase-bars.cjs');

module.exports = async function checkHardPressure(browser, url, exposeGame) {
  for (const [label, dashLeft, charges, dodgeCooldown, chantMax] of [
    ['剧情体验', 0, 2, .65, .35],
    ['新宿决战', 0, 2, .65, .35],
    ['人外魔境', 0, 2, .25, .25],
  ]) {
    const { page, frame, errors } = await openGame(browser, url, exposeGame, 1024, 580, false, label);
    try {
      const result = await frame.evaluate(() => {
        const { player, boss, domain, finale, difficulty, effects } = game;
        const random = Math.random;
        const reset = (distance = 2) => {
          game.resetBattle();
          game.practice = false;
          player.position.set(0, 0, distance);
          boss.position.set(0, 0, 0);
          player.hp -= 500;
        };
        const tapRct = () => game.performAction('rct');
        try {
          reset();
          player.begin('DASH');
          const dashFrames = Array.from({ length: 16 }, () => {
            const frame = [player.machine.phase, player.invulnerable];
            player.machine.advance(1, () => {});
            return frame;
          });

          reset();
          player.begin('DASH');
          const beforeDodgeEffects = effects.effects.length;
          const perfect = player.triggerPerfectDodge();
          const newDodgeEffects = effects.effects.length - beforeDodgeEffects;
          effects.prepareRender();
          const glowAtDodge = game.world.impactPass.uniforms.uDodgeGlow.value;
          effects.update(0, .12);
          effects.prepareRender();
          const dodgeFeedback = [glowAtDodge, game.world.impactPass.uniforms.uDodgeGlow.value, newDodgeEffects];
          const dodge = [perfect, player.recharge, player.charges, player.perfectDodgeCooldown];
          player.dashPerfectTriggered = false;
          dodge.push(player.triggerPerfectDodge());
          finale.chant(player.position.clone().setY(8));
          const cap = finale.chantBoostMax / finale.duration;

          reset();
          Math.random = () => .5;
          tapRct();
          const near = [boss.state, boss.rushStage, boss.rctPunishReadyAt, boss.ampTime, boss.ampReadyAt, player.rctActive];
          const longRange = (() => {
            reset(10);
            boss.decisionIn = 0;
            Math.random = () => .99;
            boss.stalk(1 / 60, player);
            const first = boss.state;
            boss.recover(0);
            boss.stalk(1 / 60, player);
            return [first, boss.state];
          })();
          if (!boss.hard) return { dashFrames, dodgeFeedback, dodge, cap, longRange, near: near.slice(0, 1) };

          reset();
          const hit = boss.rushStrike;
          const hitTimes = [];
          const telegraphCount = () => effects.effects.filter(({ object }) => object.name === 'amp-melee-telegraph').length;
          let ampBeats;
          boss.rushStrike = () => hitTimes.push(Number(boss.rushTime.toFixed(3)));
          try {
            const before = effects.effects.length;
            boss.start('DOMAIN_AMP_RUSH');
            const opening = effects.effects.length - before;
            boss.elapsed = .42;
            boss.rush(0, player);
            boss.rush(0, player);
            const first = telegraphCount();
            boss.rush(.184, player);
            const beforeFirst = hitTimes.length;
            boss.rush(.001, player);
            boss.rush(.135, player);
            const second = telegraphCount();
            boss.rush(.194, player);
            const beforeSecond = hitTimes.length;
            boss.rush(.001, player);
            boss.rush(.145, player);
            boss.rush(.326, player);
            ampBeats = { opening, first, second, beforeFirst, beforeSecond, hitTimes };
          } finally {
            boss.rushStrike = hit;
          }

          reset();
          Math.random = () => .5;
          tapRct();
          boss.updateFighter(.40);
          const untilChargeEnds = boss.rushStage;
          const hp = player.hp;
          const charges = player.rctCharges;
          player.updateStatus(.60);
          tapRct();
          const heal = [player.hp - hp, player.rctCharges === charges];
          boss.recover(0);
          player.rctCooldown = 0;
          game.time = 5.99;
          tapRct();
          const duringCooldown = [boss.state, boss.rctPunishReadyAt];
          player.rctCharges = 1;
          player.rctCooldown = 0;
          game.time = 6;
          tapRct();
          const readyAgain = [boss.state, boss.rctPunishReadyAt];

          reset();
          boss.ampReadyAt = 2;
          tapRct();
          const noAmp = [boss.state, boss.slashes.length];

          reset(6);
          player.burnoutTimer = 10;
          Math.random = () => .59;
          tapRct();
          const wind = [boss.state, boss.rctCross, boss.slashes.length, player.rctActive];
          boss.updateFighter(.42);
          const beforeCross = boss.slashes.length;
          boss.updateFighter(.01);
          const cross = [boss.state, boss.rctCross, boss.slashes.length, player.rctActive];
          reset(9.01);
          boss.decisionIn = .17;
          tapRct();
          const far = [boss.state, boss.rctPunishReadyAt, boss.decisionIn, player.rctActive];

          reset();
          boss.start('DOMAIN_AMP_RUSH');
          boss.rushStage = 'striking';
          const consecutive = [0, 1, 2].map(i => {
            if (i) player.updateStatus(.32);
            game.time = i * .32;
            boss.rushIndex = i;
            player.begin('DASH');
            player.dashActive = true;
            const aim = boss.position.clone().set(0, 0, 1);
            boss.aim.copy(aim);
            boss.rushStrike({ range: 2.5, damage: 75 }, player, aim);
            return [player.dashPerfectTriggered, player.charges, player.perfectDodgeTimer, Number(player.flow.toFixed(2))];
          });
          reset();
          player.begin('DASH');
          player.flow = 2.8;
          player.triggerPerfectDodge(undefined, 'melee');
          const cappedFlow = player.flow;
          reset();
          player.begin('DASH');
          player.triggerPerfectDodge(undefined, 'slash');
          const slashFlow = player.flow;
          const dodgeArt = (attack, chant) => {
            reset(2);
            domain.endDomains();
            player.begin('DASH');
            player.dashActive = true;
            if (chant) finale.state = 'CHANT';
            const arts = boss.endgameArts;
            if (attack === 'space') arts.forceSpaceSlash();
            else {
              arts.queueBlood();
              arts.update(0);
            }
            arts.update(arts.windup.duration);
            arts.update(1 / 60);
            return [player.dashPerfectTriggered, player.flow];
          };
          const artFlow = [dodgeArt('space', false), dodgeArt('blood', false), dodgeArt('blood', true)];

          const openingPunch = miss => {
            reset(miss ? 20 : 1.1);
            game.time = .1;
            Math.random = () => .99;
            boss.start('DOMAIN_AMP_RUSH');
            boss.rushStage = 'striking';
            player.triggerPerfectDodge();
            player.updateStatus(0);
            const ready = effects.effects.filter(({ object }) => object.name === 'armor-pierce-ready');
            player.begin('ATTACK_1');
            player.strike('ATTACK_1', { lunge: 0, active: 1, reach: 2, damage: 30 }, 0, true);
            if (miss) {
              player.position.z = 1.1;
              player.begin('ATTACK_1');
              player.strike('ATTACK_1', { lunge: 0, active: 1, reach: 2, damage: 30 }, 0, true);
            }
            effects.update(0);
            return [boss.state, boss.stun, player.perfectDodgeCounterUntil, effects.hitStop, ready.length,
              ready.every(({ object }) => !object.visible)];
          };
          const shockwave = effects.shockwave;
          const sparks = effects.sparks;
          const pierceFeedback = [];
          effects.shockwave = function (...args) {
            if (args[1] === 0xa8f4ff) pierceFeedback.push('shockwave');
            return shockwave.apply(this, args);
          };
          effects.sparks = function (...args) {
            if (args[1] === 0xd8fbff) pierceFeedback.push('sparks');
            return sparks.apply(this, args);
          };
          let pierce;
          try { pierce = [openingPunch(false), openingPunch(true)]; }
          finally {
            effects.shockwave = shockwave;
            effects.sparks = sparks;
          }
          reset(2);
          boss.endgameArts.forceSpaceSlash();
          boss.decisionIn = 0;
          Math.random = () => 0;
          boss.stalk(0, player);
          const chargingSlash = boss.state;
          boss.recover(0);
          player.position.z = 8;
          boss.stalk(0, player);
          const chargingBlink = [boss.state, boss.blinkFollowup];
          const duringRecovery = ['DISMANTLE', 'DOMAIN_AMP_RUSH'].map(state => {
            reset();
            boss.start(state);
            boss.emitted = boss.slashCount;
            boss.rushStage = 'striking';
            boss.rushHit = true;
            boss.readTechnique('red');
            return [boss.state, boss.readReadyAt];
          });

          const gates = ['practice', 'stun', 'airborne', 'void', 'guard', 'guardCounter', 'windup', 'followup', 'reaction', 'opening'].map(gate => {
            reset();
            if (gate === 'practice') game.practice = true;
            if (gate === 'stun') boss.stun = .22;
            if (gate === 'airborne') boss.airborne = true;
            if (gate === 'void') boss.voidStunUntil = 1;
            if (gate === 'guard') boss.guardUntil = 1;
            if (gate === 'guardCounter') boss.start('GUARD_COUNTER');
            if (gate === 'windup') boss.endgameArts.forceSpaceSlash();
            if (gate === 'followup') boss.followupRecoveryUntil = .25;
            if (gate === 'reaction') domain.react();
            if (gate === 'opening') domain.open(1, 'dual');
            const state = boss.state;
            tapRct();
            return [gate, boss.state === state, boss.rctPunishReadyAt];
          });

          reset();
          domain.endDomains();
          boss.turns = 4;
          boss.ampTime = 0;
          const arts = boss.endgameArts;
          arts.update(0);
          const firstWindup = arts.windup.duration;
          arts.update(firstWindup);
          const ready = arts.spaceReadyAt;
          game.time = ready - .01;
          arts.update(0);
          const early = arts.windup !== null;
          game.time = ready;
          arts.update(0);
          const secondWindup = arts.windup.duration;
          arts.update(secondWindup);
          return { dashFrames, dodgeFeedback, ampBeats, dodge, cap, longRange, near, untilChargeEnds, heal, duringCooldown, readyAgain, noAmp, wind, beforeCross, cross,
            far, consecutive, cappedFlow, slashFlow, artFlow, pierce, pierceFeedback, chargingSlash, chargingBlink, duringRecovery, gates,
            space: [firstWindup, ready, early, secondWindup, arts.spaceReadyAt - ready],
            phaseTwo: [boss.hp, finale.threshold], voidStun: [difficulty.voidStunChance, difficulty.voidStunDuration] };
        } finally { Math.random = random; game.resetBattle(); }
      });
      assert.deepEqual(result.dashFrames, [
        ...Array.from({ length: 2 }, () => ['STARTUP', true]),
        ...Array.from({ length: 10 }, () => ['ACTIVE', true]),
        ...Array.from({ length: 3 }, () => ['RECOVERY', false]),
        ['IDLE', false],
      ]);
      assert.deepEqual(result.dodgeFeedback, [1, .25, 0]);
      const [perfect, remainder, layers, cooldown, repeated] = result.dodge;
      assert.equal(perfect, true);
      assert.ok(Math.abs(remainder - dashLeft) < 1e-8);
      assert.deepEqual([layers, cooldown, repeated], [charges, dodgeCooldown, false]);
      assert.ok(Math.abs(result.cap - chantMax) < 1e-8);
      assert.deepEqual(result.longRange, ['DISMANTLE', 'BLINK_STEP']);
      if (label === '人外魔境') {
        assert.deepEqual(result.ampBeats, { opening: 1, first: 1, second: 2, beforeFirst: 0, beforeSecond: 1,
          hitTimes: [.185, .195, .326] });
        assert.deepEqual(result.near, ['DOMAIN_AMP_RUSH', 'charge', 6, 3.8, 3.4, true]);
        assert.equal(result.untilChargeEnds, 'charge');
        assert.deepEqual(result.heal, [165, true]);
        assert.deepEqual(result.duringCooldown, ['STALK_STRAFE', 6]);
        assert.deepEqual(result.readyAgain, ['DOMAIN_AMP_RUSH', 12]);
        assert.deepEqual(result.noAmp, ['DISMANTLE', 0]);
        assert.deepEqual(result.wind, ['DISMANTLE', true, 0, true]);
        assert.equal(result.beforeCross, 0);
        assert.deepEqual(result.cross, ['STALK_STRAFE', false, 2, true]);
        assert.deepEqual(result.far, ['STALK_STRAFE', 0, .17, true]);
        assert.deepEqual(result.consecutive, [[true, 2, .22, 1.2], [true, 2, .04, 2.08], [true, 2, .04, 2.96]]);
        assert.equal(result.cappedFlow, 3);
        assert.equal(result.slashFlow, 0);
        assert.deepEqual(result.artFlow, [[true, 1.2], [true, 0], [true, 1.2]]);
        assert.deepEqual(result.pierce, [['STALK_STRAFE', .12, 0, .055, 2, true], ['DOMAIN_AMP_RUSH', 0, 0, 0, 2, true]]);
        assert.deepEqual(result.pierceFeedback, ['shockwave', 'sparks']);
        assert.equal(result.chargingSlash, 'DISMANTLE');
        assert.deepEqual(result.chargingBlink, ['BLINK_STEP', 'DISMANTLE']);
        assert.deepEqual(result.duringRecovery, [['DISMANTLE', 0], ['DOMAIN_AMP_RUSH', 0]]);
        assert.ok(result.gates.every(([, same, at]) => same && at === 0), JSON.stringify(result.gates));
        assert.deepEqual(result.space, [.92, 8.5, false, .92, 8.5]);
        assert.deepEqual(result.phaseTwo, [2700, 486]);
        assert.deepEqual(result.voidStun, [.12, .70]);
      } else assert.deepEqual(result.near, ['STALK_STRAFE']);
      assert.deepEqual(await frame.evaluate(() => [origin, networkCalls]), ['null', []]);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ difficulty: label, ...result }));
    } finally { await page.close(); }
  }
};
