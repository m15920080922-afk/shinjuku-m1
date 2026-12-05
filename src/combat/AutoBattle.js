import { RUSH_WINDUPS } from './SukunaAI.js';

export class AutoBattle {
  constructor(game) {
    this.game = game;
    this.stop();
  }

  start(style = 'standard') {
    this.stop();
    this.style = style;
  }

  stop() {
    this.style = null;
    this.move = null;
    this.guard = false;
    this.lastInput = -1;
    this.wasIdle = false;
    this.idleSince = 0;
    this.retreat = null;
  }

  get active() { return this.style !== null; }

  isHeld(action) {
    return action === 'simpleDomain' ? this.guard : action === this.move;
  }

  update() {
    const { game, style } = this;
    const { player, boss, domain, finale, time } = game;
    const fast = style === 'fast';
    const health = player.hp / player.maxHP;
    const act = action => game.applyAction(action);
    const strike = action => {
      this.move = null;
      act(action);
      this.lastInput = time;
    };

    if (domain.reacting && domain.reactionLeft < (fast ? 1.40 : .90)) act('domain');
    this.guard = false;
    if (domain.state === 'BURNOUT') {
      if (domain.round === 1 && (fast ? domain.elapsed > 2.8 : health < 1050 / 1800)) act('brainReset');
      else this.guard = domain.stamina >= .9 || (domain.guard && domain.stamina > .07);
    } else if (domain.state === 'READY' && domain.elapsed > .55) act('domain');

    if (style === 'cautious' && domain.phase === 2 && finale.state === 'IDLE' && health < 1000 / 1800 && !this.retreat) {
      this.retreat = { until: time + 23, target: player.hp + 170 };
    }
    if (player.rctReady && (health < 1250 / 1800 || (domain.state === 'READY' && health < 1450 / 1800))) act('rct');

    if (domain.cinematic || domain.reacting || domain.guardAvailable || finale.cinematic || player.hp <= 0) {
      this.move = domain.guardAvailable && !domain.guard ? 'moveRight' : null;
      return;
    }

    const { action, phase, hit, cancelPhase } = player.machine;
    const idle = action === 'IDLE';
    if (idle && !this.wasIdle) this.idleSince = time;
    this.wasIdle = idle;
    const attack = action.startsWith('ATTACK_');
    const dx = boss.position.x - player.position.x;
    const dz = boss.position.z - player.position.z;
    const distance = Math.hypot(dx, dz);
    const wind = RUSH_WINDUPS[boss.rushIndex];
    const evading = boss.state === 'DOMAIN_AMP_RUSH' && boss.rushStage === 'striking'
      && !boss.rushHit && boss.rushTime >= wind - .10 && distance < 3.75;
    const dodgingArt = boss.endgameArts.windup?.remaining < .17;
    const canCancel = idle || attack && (hit || phase === 'RECOVERY') || action === 'RED' && phase === 'RECOVERY';
    if ((evading || dodgingArt) && canCancel && player.charges && !player.cooldowns.DASH && !player.stun) {
      this.move = 'moveRight';
      act('dash');
      return;
    }
    if (finale.state === 'CHANT') {
      this.move = distance < 6 ? 'moveBackward' : 'moveRight';
      return;
    }
    if (finale.state === 'IDLE' && this.retreat && time < this.retreat.until && player.hp < this.retreat.target) {
      this.move = distance < 8 ? 'moveBackward' : 'moveRight';
      return;
    }

    const response = domain.inClash ? .08 : fast ? .045 : .28;
    const readySince = fast || domain.inClash ? this.lastInput : Math.max(this.lastInput, this.idleSince);
    if (idle && !player.stun && time - readySince > response) {
      const blue = player.floatingBlue;
      const bx = blue ? blue.point.x - player.position.x : 0;
      const bz = blue ? blue.point.z - player.position.z : 0;
      const blueAligned = blue && (bx * dx + bz * dz) / (distance * Math.hypot(bx, bz)) > .82;
      if (finale.canDetonate) strike('red');
      else if (finale.wantsSkyBlue) strike('blue');
      else if (player.purpleReady && distance > 2.7 && distance < 14) strike('purple');
      else if (player.infinityActive && !player.cooldowns.BLUE && !blue && distance < 5.2) strike('blue');
      else if (player.infinityActive && !player.cooldowns.RED
        && (blueAligned && blue.remaining <= 4.45 || !blue && (player.cooldowns.BLUE > 1.6 || distance > 6.4))) strike('red');
      else if (!fast && domain.phase === 2 && health < 1150 / 1800 && (boss.amplified || player.charges < 2)) {
        this.move = distance < 6 ? 'moveBackward' : 'moveRight';
      } else if (distance < 2.45) strike('melee');
      else this.move = 'moveForward';
    } else if (attack && cancelPhase && action !== 'ATTACK_3' && distance < 3.1 && time - this.lastInput > .045) {
      act('melee');
      this.lastInput = time;
    } else if (!fast && idle) this.move = distance > 3.2 ? 'moveForward' : 'moveRight';
  }
}
