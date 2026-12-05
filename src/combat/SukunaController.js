import { MathUtils, Vector3 } from 'three';
import { DIFFICULTY_PRESETS } from './Difficulty.js';
import { ActionStateMachine } from './ActionStateMachine.js';
import { circleIntersection, face, faceSmooth, flatDistance, lateral, planar, wrapAngle } from './CombatMath.js';

const RED = 0xe61938;
const INK = 0x601026;
const WORLD = 0xe9f6ff;
const COMBO_MS = 100;
export const SUKUNA_DASH_RECHARGE = 1.20;
export const SUKUNA_AMPLIFICATION = 5;
const PLAYER_HP = new Map([[DIFFICULTY_PRESETS.easy, 2400], [DIFFICULTY_PRESETS.normal, 2000], [DIFFICULTY_PRESETS.hard, 1800]]);
export const SUKUNA_ACTIONS = {
  ATTACK_1: { clip: 'attack_1', startup: 5, active: 4, recovery: 11, cancel: 8, damage: 48, reach: 1.82, lunge: .94 },
  ATTACK_2: { clip: 'attack_2', startup: 6, active: 5, recovery: 12, cancel: 10, damage: 58, reach: 1.94, lunge: 1.12 },
  ATTACK_3: { clip: 'attack_3', startup: 8, active: 6, recovery: 16, damage: 88, reach: 2.19, lunge: 1.47 },
  DASH: { clip: 'dash', startup: 0, active: 10, recovery: 4 },
  BLUE: { clip: 'dismantle_flick', startup: 9, active: 1, recovery: 19, cooldown: 3.2 },
  RED: { clip: 'dash', startup: 1, active: 11, recovery: 5, cooldown: 4.5 },
  BLOOD: { clip: 'dismantle_flick', startup: 14, active: 1, recovery: 16, cooldown: 5.5 },
  WORLD: { clip: 'domain_sign', startup: 28, active: 1, recovery: 20, cooldown: 8.5 },
};
const PROJECTILES = {
  BLUE: { color: RED, speed: 58, range: 30, damage: 49, radius: .58, smashWidth: .90 },
  BLOOD: { color: RED, speed: 75, range: 37, damage: 125, radius: .64, smashWidth: 1.15, blast: 2.5, shake: .14 },
  WORLD: { color: WORLD, speed: 95, range: 43, damage: 390, radius: .95, smashWidth: 2.35, blast: 4.8, shake: .26 },
};

export class SukunaController {
  constructor(game, actor, wheel) {
    this.game = game;
    this.actor = actor;
    this.object = actor.object;
    this.position = this.object.position;
    this.wheel = wheel;
    this.machine = new ActionStateMachine(SUKUNA_ACTIONS);
    this.cooldowns = {};
    this.projectiles = [];
  }

  reset() {
    this.actor.resetPose();
    this.position.set(0, 0, 2.95);
    this.object.rotation.set(0, Math.PI, 0);
    this.maxHP = this.hp = PLAYER_HP.get(this.game.difficulty);
    this.machine.clear();
    this.cooldowns = { BLUE: 0, RED: 0, PURPLE: 0 };
    this.charges = this.rctCharges = 2;
    this.recharge = this.rctRecharge = this.rctCooldown = this.rctBurstTime = 0;
    this.guard = 1;
    this.guarding = this.guardDepleted = this.forceBlack = false;
    this.guardAt = this.parriedAt = -Infinity;
    this.flashText = this.blackFlashes = this.blackCooldown = 0;
    this.perfectDodgeTimer = this.perfectDodgeCool = this.counterTime = 0;
    this.amplification = this.adapt = this.turns = this.wheelTime = this.wheelSpin = 0;
    this.moveSpeed = this.sprintTime = this.sprintDustIn = this.stun = this.stunLength = this.airSpeed = 0;
    this.knockback = new Vector3();
    this.pendingCombo = this.volley = this.chargeEffect = null;
    this.projectiles.length = 0;
    this.purpleCooldown = SUKUNA_ACTIONS.BLOOD.cooldown;
    this.wheel.group.visible = true;
    this.wheel.group.rotation.set(0, 0, 0);
    this.wheel.darken(false);
  }

  get state() { return this.machine.action === 'IDLE' ? 'STALK_STRAFE' : this.machine.action; }
  get amplified() { return this.amplification > 0; }
  get invulnerable() { return this.machine.action === 'DASH' && this.machine.phase === 'ACTIVE'; }
  get rctActive() { return this.rctBurstTime > 0; }
  get skyBlueTarget() {
    const flow = this.game.sukunaFlow;
    return flow.showdown && this.game.camera.locked && flow.skyBlue ? flow.skyBlue.point : null;
  }
  get rctChargeProgress() {
    return this.rctCharges === 2 ? 1 : 1 - this.rctRecharge / this.game.difficulty.rct.recharge;
  }

  buffer(input, stamp = performance.now(), comboWindow = COMBO_MS) {
    if (input !== 'blue' && input !== 'red') {
      this.machine.buffer(input, this.game.time);
      return;
    }
    const pending = this.pendingCombo;
    if (pending && input !== pending.input && stamp >= pending.stamp
      && stamp - pending.stamp <= Math.min(pending.comboWindow, comboWindow) && (this.game.sukunaFlow.canExecute || this.cooldowns.PURPLE <= 0)) {
      this.pendingCombo = null;
      this.game.applyAction('purple');
      return;
    }
    if (pending) this.machine.buffer(pending.input, this.game.time);
    this.pendingCombo = { input, stamp, comboWindow };
  }

  requestPurple() {
    this.pendingCombo = null;
    this.machine.buffer('purple', this.game.time);
  }

  movement() {
    const { camera, boss, touch, gamepad } = this.game;
    const axis = camera.locked ? planar(this.position, boss.position) : camera.forward;
    const f = Number(this.game.isHeld('moveForward')) - Number(this.game.isHeld('moveBackward')) + touch.moveY;
    const r = Number(this.game.isHeld('moveRight')) - Number(this.game.isHeld('moveLeft')) + touch.moveX;
    return axis.clone().multiplyScalar(f || r ? f : gamepad.moveY)
      .addScaledVector(lateral(axis), f || r ? r : gamepad.moveX).normalize();
  }

  move(offset) {
    const before = this.position.clone();
    this.position.add(offset);
    this.game.world.arena.constrain(this.position, before);
  }

  advanceToward(direction, distance, clearance) {
    const offset = direction.clone().multiplyScalar(distance);
    const boss = this.game.boss.position;
    const hit = circleIntersection(this.position, this.position.clone().add(offset), boss.clone().setY(0), clearance);
    if (Number.isFinite(hit) && (hit > 0 || direction.dot(planar(this.position, boss)) > 0)) offset.multiplyScalar(hit);
    this.move(offset);
  }

  aim() {
    const direction = this.game.camera.locked ? planar(this.position, this.game.boss.position) : this.game.camera.forward.clone();
    if (!direction.lengthSq()) direction.set(0, 0, 1).applyEuler(this.object.rotation);
    return direction;
  }

  resolve(input) {
    const { action, cancelPhase, phase } = this.machine;
    if (input === 'red' && this.amplified) return 'END_AMP';
    if (input === 'dash' && this.charges && (action === 'IDLE' || phase === 'RECOVERY')) return 'DASH';
    if (input === 'attack' && cancelPhase && (action === 'ATTACK_1' || action === 'ATTACK_2')) {
      return action === 'ATTACK_1' ? 'ATTACK_2' : 'ATTACK_3';
    }
    if (input === 'attack' && action === 'IDLE') return 'ATTACK_1';
    if (action !== 'IDLE' && phase !== 'RECOVERY' && !(action.startsWith('ATTACK_') && this.machine.hit)) return null;
    if (input === 'blue' && !this.cooldowns.BLUE) return 'BLUE';
    if (input === 'red' && !this.cooldowns.RED) return 'RED';
    if (input === 'purple' && !this.cooldowns.PURPLE) return this.turns >= 4 && !this.skyBlueTarget ? 'WORLD' : 'BLOOD';
    return null;
  }

  setAmplification(active) {
    this.amplification = active ? SUKUNA_AMPLIFICATION : 0;
    this.wheel.darken(active);
    this.game.announce(active ? '领域展延开启。法阵停止适应。' : '领域展延关闭。法阵恢复适应。', 'sukuna-amp');
  }

  begin(action) {
    const { audio, camera, effects } = this.game;
    if (action === 'END_AMP') {
      this.setAmplification(false);
      return;
    }
    this.machine.start(action);
    this.actionAim = this.aim();
    if (action === 'DASH') {
      const direction = this.movement();
      if (direction.lengthSq()) this.actionAim.copy(direction);
      if (!this.game.debugNoCooldown) {
        this.charges--;
        this.recharge ||= SUKUNA_DASH_RECHARGE;
      }
      effects.afterimage(this.actor, INK, .42, .27);
      camera.dash(.95, this.actionAim.dot(lateral(camera.forward)));
      audio.playSukunaDash('blink');
    } else if (action.startsWith('ATTACK_')) {
      audio.playSukunaSwing(Number(action.at(-1)) - 1);
    } else if (action === 'RED') {
      this.setAmplification(true);
      audio.play('amp');
      effects.shockwave(this.position, INK, 2.6, .25);
    } else if (action === 'BLOOD' || action === 'WORLD') {
      const definition = SUKUNA_ACTIONS[action];
      this.purpleCooldown = definition.cooldown;
      this.chargeEffect = effects.charge(this.actor.hand(), PROJECTILES[action].color,
        definition.startup / 60, .30, () => this.actor.hand());
      if (action === 'WORLD') audio.playSpaceSlashCharge(definition.startup / 60);
      else audio.playPiercingBloodCharge();
      this.game.boss.readTechnique(action);
    }
    if (!this.game.debugNoCooldown && SUKUNA_ACTIONS[action].cooldown) {
      this.cooldowns[action === 'WORLD' || action === 'BLOOD' ? 'PURPLE' : action] = SUKUNA_ACTIONS[action].cooldown;
    }
    if (action !== 'DASH') face(this.object, this.position.clone().add(this.actionAim));
  }

  updateFighter(dt) {
    this.moveSpeed = 0;
    if (this.airSpeed || this.position.y > 0) {
      this.position.y = Math.max(0, this.position.y + this.airSpeed * dt);
      this.airSpeed = this.position.y > 0 ? this.airSpeed - 26 * dt : 0;
    }
    if (this.knockback.lengthSq() > .02) {
      this.move(this.knockback.clone().multiplyScalar(dt));
      this.knockback.multiplyScalar(Math.exp(-9 * dt));
    }
    if (this.stun > 0 || this.position.y > 0) {
      this.stun = Math.max(0, this.stun - dt);
      this.actor.update(dt, 'hit_react', this.stunLength ? 1 - this.stun / this.stunLength : 1);
      return;
    }
    if (this.guarding) {
      faceSmooth(this.object, this.game.boss.position, 18, dt);
      this.actor.update(dt, 'Sukuna_Guard');
      return;
    }
    const pending = this.pendingCombo;
    if (pending && performance.now() - pending.stamp > pending.comboWindow) {
      this.pendingCombo = null;
      this.machine.buffer(pending.input, this.game.time);
    }
    const next = this.machine.consume(this.game.time, input => this.resolve(input));
    if (next) this.begin(next.action);
    const { action, frame } = this.machine;
    const definition = SUKUNA_ACTIONS[action];
    if (definition) {
      this.sprintTime = this.sprintDustIn = 0;
      const lean = action === 'DASH' || action === 'RED' ? .26 : 0;
      this.actor.update(dt, definition.clip, frame / (definition.startup + definition.active + definition.recovery), 1, undefined, 0, lean, 0);
      this.machine.advance(dt * 60, (move, frames, first) => this.active(action, move, frames, first));
      return;
    }

    const direction = this.movement();
    const moving = direction.lengthSq() > 0;
    this.sprintTime = moving ? Math.min(.32, this.sprintTime + dt) : Math.max(0, this.sprintTime - dt * 4);
    const before = this.position.clone();
    const speed = 9.8 * MathUtils.lerp(1, 1.14, MathUtils.smoothstep(this.sprintTime, .12, .32));
    if (moving) this.advanceToward(direction, speed * dt, .68);
    this.moveSpeed = this.position.distanceTo(before) / dt;
    const { boss, camera, effects } = this.game;
    let bank = 0;
    if (moving) {
      const beforeYaw = this.object.rotation.y;
      faceSmooth(this.object, this.position.clone().add(direction), 18, dt);
      bank = MathUtils.clamp(-wrapAngle(this.object.rotation.y - beforeYaw) / Math.max(dt, 1e-3) * .022, -.18, .18);
      if (this.moveSpeed > .6 && this.sprintTime >= .32 && (this.sprintDustIn -= dt) <= 0) {
        this.sprintDustIn = .15;
        effects.debris.burst(this.position.clone().setY(.06), 2, 2.2, direction.clone().negate(), .06);
      }
    } else {
      this.sprintDustIn = 0;
      if (camera.locked) faceSmooth(this.object, boss.position, 18, dt);
    }
    const aimYaw = camera.locked
      ? wrapAngle(Math.atan2(boss.position.x - this.position.x, boss.position.z - this.position.z) - this.object.rotation.y)
      : 0;
    const lean = moving ? MathUtils.clamp((this.moveSpeed / 9.8) * .17, .06, .22) : 0;
    this.actor.update(dt, moving && this.moveSpeed > .6 ? 'run' : 'idle', undefined, 1, this.moveSpeed, aimYaw, lean, bank);
  }

  active(action, move, frames, first) {
    if (action === 'DASH' || action === 'RED') {
      const before = this.position.clone().setY(.90);
      this.advanceToward(this.actionAim, 6.8 * frames / move.active, .72);
      const after = this.position.clone().setY(.90);
      if (before.distanceToSquared(after) > .002) this.game.effects.warpTrail(before, after, INK, .062);
    } else if (action.startsWith('ATTACK_')) {
      this.advanceToward(this.actionAim, move.lunge * frames / move.active, .72);
      if (!this.machine.hit && flatDistance(this.position, this.game.boss.position) <= move.reach
        && this.actionAim.dot(planar(this.position, this.game.boss.position)) > .42) {
        this.machine.hit = true;
        this.strike(action, move);
      }
    } else if (first && action === 'BLUE') {
      this.volley = { fired: 0, next: 0, adaptation: 0, direction: this.actionAim.clone() };
    } else if (first) {
      this.clearCharge(false);
      this.fire(action, this.actionAim, null, action === 'BLOOD' ? this.skyBlueTarget : null);
    }
  }

  clearCharge(interrupted) {
    if (!this.chargeEffect) return;
    this.game.effects.remove(this.chargeEffect);
    this.chargeEffect = null;
    if (interrupted) {
      this.game.audio.stopPiercingBloodCharge();
      this.game.audio.stopSpaceSlashCharge();
    }
  }

  strike(action, move) {
    const { boss, effects, audio, camera } = this.game;
    const index = Number(action.at(-1));
    const direction = planar(this.position, boss.position);
    const point = boss.position.clone().setY(1.17 + boss.position.y).addScaledVector(direction, -.33);
    if (boss.infinityActive && !this.amplified) {
      this.blocked(point, direction, 18);
      return;
    }
    const piercing = this.amplified && boss.infinityActive;
    const counter = this.counterTime > 0;
    const black = this.forceBlack || this.blackCooldown <= 0 && Math.random() < (counter ? .32 : .09);
    this.counterTime = 0;
    this.forceBlack = false;
    const heavy = index === 3 || black || counter || piercing;
    const damage = move.damage * (this.amplified ? 1.65 : 1) * (black ? 2.1 : counter ? 1.45 : 1);
    if (piercing) {
      boss.expose(2.2);
      this.game.announce('领域展延穿透了无下限。', 'sukuna-hit');
    }
    boss.receive(Math.round(damage), direction, heavy ? .30 : .18,
      black || index === 3 ? 12.5 : heavy ? 6.5 : 2.4, index === 3 ? 2 : 0, this.amplified ? 'amp-melee' : 'melee');
    effects.punch(point, direction, index, RED);
    audio.playSukunaPunch(index - 1, heavy);
    effects.stop(heavy ? .080 : .042);
    camera.impact(heavy ? .20 : .085);
    this.game.triggerHaptic(heavy ? 'heavy' : 'hit');
    if (black) {
      this.blackFlashes++;
      this.flashText = .7;
      this.blackCooldown = 2;
      effects.blackFlash(point);
      camera.blackFlash(point, this.position, boss.position);
      audio.play('black');
    }
  }

  blocked(point, direction, amount) {
    const { boss, effects, audio } = this.game;
    effects.infinity(point, direction);
    effects.sparks(point, 0x77ddff, 6, .6, .16);
    audio.play('infinity');
    const exposed = boss.registerBlock();
    this.game.announce(this.amplified ? '无下限弹开了斩击，法阵暂停适应。'
      : exposed ? '无下限暂时失效，趁隙攻击！' : '无下限弹开了斩击／体术，法阵正在适应。', 'sukuna-infinity');
    this.advanceAdaptation(amount);
  }

  advanceAdaptation(amount, ignoreAmp = false) {
    if (this.amplified && !ignoreAmp || this.turns >= 4 || amount <= 0) return;
    this.adapt += amount;
    const gained = Math.min(4 - this.turns, Math.floor((this.adapt + 1e-8) / 100));
    if (!gained) return;
    this.adapt = Math.max(0, this.adapt - gained * 100);
    this.turns += gained;
    if (this.turns === 4) this.adapt = 0;
    this.wheelFrom = this.wheel.group.rotation.y;
    this.wheelSpin = .32;
    this.game.audio.play('wheel');
    this.game.camera.impact(.065);
    this.game.announce(this.turns === 4 ? '魔虚罗四转。穿血进化为世界斩。' : `魔虚罗法阵转动（${this.turns}/4）。`, 'sukuna-wheel');
  }

  fire(kind, direction, volley = null, sky = null) {
    const { audio, camera } = this.game;
    const point = this.position.clone().setY(1.15);
    if (sky) direction = sky.clone().sub(point).normalize();
    point.addScaledVector(direction, .41);
    this.projectiles.push({ kind, direction, volley, distance: 0, point, sky: Boolean(sky) });
    if (kind === 'BLUE') audio.playDismantle(Boolean(volley.fired));
    else if (kind === 'WORLD') audio.playSpaceSlashFire();
    else audio.playPiercingBloodFire();
    camera.impact(kind === 'WORLD' ? .23 : .075);
  }

  clearMoves() {
    this.clearCharge(true);
    this.projectiles.length = this.machine.queue.length = 0;
    this.pendingCombo = this.volley = null;
  }

  updateProjectiles(dt) {
    const { boss, effects, audio, camera, world, sukunaFlow } = this.game;
    const volley = this.volley;
    if (volley && (volley.next -= dt) <= 0) {
      const direction = volley.direction.clone().addScaledVector(lateral(volley.direction), [0, -.018, .018][volley.fired]).normalize();
      this.fire('BLUE', direction, volley);
      volley.next += .075;
      if (++volley.fired === 3) this.volley = null;
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const shot = this.projectiles[i];
      const { kind, point, direction } = shot;
      const attack = PROJECTILES[kind];
      const travel = Math.min(attack.speed * dt, attack.range - shot.distance);
      const to = point.clone().addScaledVector(direction, travel);
      const blocked = boss.infinityActive && kind !== 'WORLD';
      const hurtCenter = boss.position.clone().setY(shot.sky ? boss.position.y + 1.16 : point.y);
      const hit = boss.hp > 0 ? circleIntersection(point, to, hurtCenter, blocked ? 1.15 : attack.radius) : Infinity;
      const sky = shot.sky && sukunaFlow.skyBlue;
      const blue = sky || (kind !== 'BLUE' && boss.floatingBlue);
      const blueHit = blue ? circleIntersection(point, to, blue.point, 1.65) : Infinity;
      const sniped = Number.isFinite(blueHit) && blueHit <= hit;
      const contact = Number.isFinite(hit) && !(sniped && kind === 'BLOOD');
      const spent = shot.distance + travel >= attack.range - 1e-6;
      if (sniped) {
        const impact = point.clone().lerp(to, blueHit);
        if (sky) {
          sukunaFlow.destroySkyBlue(true);
          sukunaFlow.advanceBlueprint(22);
        } else {
          boss.destroyFloatingBlue(impact);
          effects.sparks(impact, 0x77ddff, 12, 1.1, .22);
          effects.sparks(impact, RED, 8, .8, .18);
        }
        if (kind === 'BLOOD') {
          to.copy(impact);
          audio.playPiercingBloodPop();
        }
        this.game.announce(sky ? '穿血击碎了高空「苍」！' : kind === 'BLOOD' ? '穿血击碎了滞空「苍」！' : '世界斩切开了滞空「苍」！', 'sukuna-blue-snipe');
      }
      if (contact) to.lerpVectors(point, to, hit);
      const smash = (p, d) => effects.smashPillar(p, d, attack.color, kind === 'WORLD');
      const smashed = world.arena.smashAlong(point, to, direction, attack.smashWidth, smash);
      const intercepted = sniped && kind === 'BLOOD';
      if (attack.blast && (contact || spent || intercepted) && !shot.sky) {
        world.arena.smashRadius(to, attack.blast, smash);
        camera.impact(attack.shake);
      } else if (smashed && kind === 'BLUE') camera.impact(.08);
      effects.projectileSlash(shot.distance ? point : this.actor.hand(), to, direction, attack.color, kind === 'WORLD');
      if (contact && blocked) {
        const amount = kind === 'BLUE' ? Math.min(10, 30 - shot.volley.adaptation) : 0;
        if (kind === 'BLUE' && !this.amplified) shot.volley.adaptation += amount;
        this.blocked(to, direction, amount);
      } else if (contact) {
        const heavy = kind !== 'BLUE';
        boss.receive(attack.damage, direction, heavy ? .47 : .19, kind === 'WORLD' ? 16 : heavy ? 5 : 2, kind === 'WORLD' ? 6 : 0, kind);
        effects.sparks(to, attack.color, heavy ? 14 : 6);
        effects.stop(heavy ? .095 : .028);
        if (kind === 'WORLD') audio.playSpaceSlashHit();
        else if (kind === 'BLOOD') audio.playPiercingBloodHit();
        else audio.playDismantleHit();
      }
      shot.distance += travel;
      if (contact || spent || intercepted) this.projectiles.splice(i, 1);
      else point.copy(to);
    }
  }

  triggerRct() {
    if (!this.rctCharges || this.rctCooldown > 0 || this.rctActive || this.hp <= 0 || this.hp >= this.maxHP) return;
    const { rct } = this.game.difficulty;
    if (!this.game.debugNoCooldown) {
      this.rctCharges--;
      this.rctRecharge ||= rct.recharge;
      this.rctCooldown = rct.cooldown;
    }
    this.rctBurstTime = rct.duration;
    // Steam uses the shared effect without running either mode's domain state machine.
    this.game.domain.effects.vapor(this.position.clone().setY(.86), 0xeef7fa, 10);
    this.game.audio.playRctHeal();
    this.game.triggerHaptic('heal');
  }

  stopRct() { this.rctBurstTime = 0; }

  updateStatus(dt) {
    for (const skill of Object.keys(this.cooldowns)) this.cooldowns[skill] = Math.max(0, this.cooldowns[skill] - dt);
    if (this.amplified) {
      if (this.amplification <= dt + 1e-8) this.setAmplification(false);
      else this.amplification -= dt;
    }
    if (this.charges < 2 && (this.recharge -= dt) <= 1e-8) {
      this.charges++;
      this.recharge = this.charges < 2 ? this.recharge + SUKUNA_DASH_RECHARGE : 0;
    }
    const { rct } = this.game.difficulty;
    this.rctCooldown = Math.max(0, this.rctCooldown - dt);
    if (this.rctCharges < 2 && (this.rctRecharge -= dt) <= 1e-8) {
      this.rctCharges++;
      this.rctRecharge = this.rctCharges < 2 ? this.rctRecharge + rct.recharge : 0;
    }
    if (this.rctActive) {
      const step = Math.min(dt, this.rctBurstTime);
      this.hp = Math.min(this.maxHP, this.hp + rct.heal * step / rct.duration);
      this.rctBurstTime -= step;
      if (this.hp >= this.maxHP) this.stopRct();
    }
    const held = this.game.isHeld('simpleDomain');
    if (!held) this.guardDepleted = false;
    const guarding = held && !this.guardDepleted && this.stun <= 0 && this.guard > 0
      && (this.machine.action === 'IDLE' || this.machine.phase === 'RECOVERY');
    if (guarding && !this.guarding) {
      this.guardAt = this.game.time;
      this.machine.start('IDLE');
    }
    this.guarding = guarding;
    this.guard = MathUtils.clamp(this.guard + dt * (guarding ? -.34 : held ? 0 : .48), 0, 1);
    if (this.guard <= 0) {
      this.guardDepleted = true;
      this.guarding = false;
    }
    this.flashText = Math.max(0, this.flashText - dt);
    this.blackCooldown = Math.max(0, this.blackCooldown - dt);
    this.perfectDodgeCool = Math.max(0, this.perfectDodgeCool - dt);
    this.counterTime = Math.max(0, this.counterTime - dt);
    this.wheelTime += dt;
    if (!this.amplified || this.game.sukunaFlow.atThreshold) this.wheelSpin = Math.max(0, this.wheelSpin - dt);
    this.wheel.group.position.y = (this.game.sukunaBoss.wheelMount ? .42 : 2.25) + Math.sin(this.wheelTime * 2.6) * .024;
    if (this.turns) this.wheel.group.rotation.y = MathUtils.lerp(this.wheelFrom, -this.turns * Math.PI / 4,
      MathUtils.smoothstep(.32 - this.wheelSpin, 0, .32));
  }

  recoil(direction, push, lift = 0) {
    this.knockback.copy(direction).multiplyScalar(push);
    this.airSpeed = Math.max(this.airSpeed, lift);
  }

  receive(damage, direction, heavy = false, { push = heavy ? 7 : 3.5, lift = 0, pressure = false, breakWorldArmor = heavy } = {}) {
    const { audio, boss, camera, effects, sukunaFlow } = this.game;
    if (this.invulnerable) {
      if (!this.perfectDodgeCool) {
        this.perfectDodgeCool = .65;
        this.perfectDodgeTimer = .22;
        this.counterTime = .75;
        this.advanceAdaptation(28);
        sukunaFlow.advanceBlueprint(18);
        this.charges = Math.min(2, this.charges + 1);
        if (this.charges === 2) this.recharge = 0;
        effects.perfectDodge(this.position.clone().setY(1.1));
        audio.playPerfectDodge();
        this.game.announce('极闪！瞬步重击强化。', 'sukuna-dodge');
      }
      return false;
    }
    if (this.game.debugInvincible) return false;
    if (!pressure && this.guarding && this.game.time - this.guardAt <= .22) {
      this.guardAt = -Infinity;
      this.parriedAt = this.game.time;
      this.advanceAdaptation(30);
      sukunaFlow.advanceBlueprint(20);
      boss.expose(2.2);
      boss.receive(45, direction.clone().negate(), .32, 7, 0, 'parry');
      audio.playSukunaGuard();
      effects.shockwave(this.position.clone().setY(1), RED, 2, .20);
      effects.stop(.075);
      camera.impact(.16);
      this.game.announce('精防弹反！', 'sukuna-parry');
      this.game.triggerHaptic('parry');
      return false;
    }
    this.hp = Math.max(0, this.hp - damage * (this.amplified ? .70 : 1) * (this.guarding ? .40 : 1));
    this.advanceAdaptation(pressure ? 10 : 22);
    if (pressure) return true;
    this.actor.flashHit();
    const worldArmor = !breakWorldArmor && this.machine.action === 'WORLD' && this.machine.phase === 'STARTUP';
    if (this.guarding) {
      this.guard = Math.max(0, this.guard - .20);
      audio.playSukunaGuard();
    } else if (!worldArmor && (heavy || !this.amplified)) {
      this.clearCharge(true);
      this.machine.start('IDLE');
      this.stun = this.stunLength = heavy ? .34 : .20;
      this.recoil(direction, push, lift);
    }
    return true;
  }
}
