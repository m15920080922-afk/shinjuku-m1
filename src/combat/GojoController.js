import { MathUtils, Vector3 } from 'three';
import { ActionStateMachine, STEP } from './ActionStateMachine.js';
import { circleIntersection, face, faceSmooth, flatDistance, guardChance, lateral, planar, separateFighters, wrapAngle } from './CombatMath.js';
import { BLUE, PURPLE, RED } from '../vfx/EffectGeometry.js';

export const RANGED_PURPLE_WINDUP_SEC = .48;
export const ACTIONS = {
  ATTACK_1: { clip: 'attack_1', startup: 6, active: 4, recovery: 11, cancel: 9, lunge: 1.55, damage: 34, reach: 1.72 },
  ATTACK_2: { clip: 'attack_2', startup: 7, active: 5, recovery: 13, cancel: 11, lunge: 1.85, damage: 42, reach: 1.88 },
  ATTACK_3: { clip: 'attack_3', startup: 9, active: 6, recovery: 18, lunge: 2.25, damage: 60, reach: 2.05 },
  DASH: { clip: 'dash', startup: 2, active: 10, recovery: 3, cooldown: .22 },
  WARP_CHASE: { clip: 'dash', startup: 1, active: 8, recovery: 1 },
  BLUE: { clip: 'cast_blue', startup: 9, active: 1, recovery: 5, cooldown: 7 },
  RED: { clip: 'cast_red', startup: 11, active: 1, recovery: 10, cooldown: 3.5 },
  PURPLE: { clip: 'cast_purple', startup: RANGED_PURPLE_WINDUP_SEC * 60, active: 1, recovery: 18, cooldown: 12, damage: 230 },
};
const MOVE_SPEED = 9.8;
const SPRINT_DELAY = .32;
const SPRINT_MULT = 1.14;
const DASH_BASE_DIST = 7.5;
const WARP_CHASE_MAX = 13.5;
const PERFECT_DODGE_SLOW = .22;
const PERFECT_DODGE_COOLDOWN = .65;
const PERFECT_DODGE_COUNTER = .75;
const PURPLE_COMBO_MS = 100;
const PURPLE_SPEED = 57;
const PURPLE_RANGE = 30;
const AUTO_GUARD_WINDOW = 2.2;
const AUTO_GUARD_POSE = .22;
const AUTO_GUARD_RECOIL = .40;
const AUTO_GUARD_ESCAPE = 1.65;
const GUARD_BREAK_FLARE = .16;
const BLUE_DURATION = 5.5;
const BLUE_PRESSURE_INTERVAL = .45;

export class GojoController {
  constructor(game, actor) {
    this.game = game;
    this.actor = actor;
    this.object = actor.object;
    this.position = this.object.position;
    this.machine = new ActionStateMachine(ACTIONS);
    this.reset();
  }

  reset() {
    this.game.audio.stopFloatingBlueLoop('gojo');
    this.stopRct();
    this.clearPurpleCharge();
    this.blackCooldown=0;
    this.blackFlashes=0;
    this.blackPose=false;
    this.localPurplePose=0;
    this.position.set(0, 0, 2.95);
    this.object.rotation.set(0, Math.PI, 0);
    this.actor.resetPose?.();
    this.maxHP = this.game.difficulty.gojoMaxHp;
    this.hp = this.maxHP;
    this.rctCharges = this.game.difficulty.rct.maxCharges;
    this.rctRecharge = this.rctCooldown = this.rctBurstTime = this.rctBurstRate = this.rctBurstLeft = this.rctVaporIn = 0;
    this.healing = false;
    this.burnoutTimer = 0;
    this.autoGuardAt = -Infinity;
    this.autoGuardWindowUntil = this.autoGuardMisses = 0;
    this.autoGuardLast = undefined;
    this.autoGuardEscapeChain = false;
    this.autoGuardSlide = null;
    this.flow = this.flashText = this.flowSpark = this.stun = 0;
    this.forceBlack = false;
    this.dashActive = false;
    this.machine.clear();
    this.pendingCombo = null;
    this.charges = 2;
    this.recharge = 0;
    this.dashDistance = DASH_BASE_DIST;
    this.warpChase = false;
    this.warpChaseBonusUntil = 0;
    this.warpChaseFinisher = false;
    this.warpChaseReadyAt = 0;
    this.perfectDodgeTimer = 0;
    this.lastDodgeSlowAt = -Infinity;
    this.dodgeStrikeBoost = false;
    this.perfectDodgeCooldown = 0;
    this.perfectDodgeCounterUntil = 0;
    this.pierceSparkAt = 0;
    this.dashPerfectTriggered = false;
    this.sprintTime = 0;
    this.sprintDustIn = 0;
    this.moveSpeed = 0;
    this.cooldowns = { DASH: 0, BLUE: 0, RED: 0, PURPLE: 0 };
    this.knockback = new Vector3();
    this.blue = null;
    this.chantFieldBlue = null;
    this.pendingSkyBlue = false;
    this.reds = [];
    this.rangedPurple = null;
  }

  get rctActive() { return this.rctBurstTime > 1e-6; }
  get rctChargeProgress() {
    const { maxCharges, recharge } = this.game.difficulty.rct;
    return this.rctCharges >= maxCharges ? 1 : MathUtils.clamp(1 - this.rctRecharge / recharge, 0, 1);
  }
  get rctReady() {
    const { domain, finale } = this.game;
    return this.hp > 0 && this.hp < this.maxHP - 1e-6 && this.rctCharges > 0 && this.rctCooldown <= 1e-6
      && !domain.cinematic && !domain.reacting && !finale.cinematic && !finale.victory;
  }
  get droppingInfinity() { return false; }
  get infinityActive() { return this.burnoutTimer <= 0; }
  get floatingBlue() { return this.blue?.sky ? this.chantFieldBlue : this.blue; }
  get invulnerable() {
    const { action, phase } = this.machine;
    return this.dashActive
      || (action === 'DASH' && (phase === 'STARTUP' || phase === 'ACTIVE'))
      || (action === 'WARP_CHASE' && phase === 'ACTIVE');
  }
  get autoGuardAge() { return this.game.time - this.autoGuardAt; }
  get recoveringPunch() { return this.machine.action.startsWith('ATTACK_') && this.machine.phase === 'RECOVERY'; }
  get speed() { return this.flow > 0 ? 1.15 : 1; }
  get cooldownRate() { return this.flow > 0 ? 1 / .65 : 1; }
  get techniqueCooldownRate() { return this.cooldownRate * (this.game.domain?.inUnlimitedVoid ? 1.25 : 1); }

  get purpleAllowed() {
    const { domain, finale } = this.game;
    return this.infinityActive && !domain.burned && !domain.guard && !domain.reacting
      && !domain.cinematic && finale.state === 'IDLE';
  }

  get purpleReady() {
    return this.purpleAllowed && this.cooldowns.PURPLE <= 0
      && this.cooldowns.BLUE <= 0 && this.cooldowns.RED <= 0;
  }

  buffer(input, stamp = performance.now(), comboWindow = PURPLE_COMBO_MS) {
    if(this.game.domain?.guard)return;
    if (input !== 'blue' && input !== 'red') {
      this.machine.buffer(input, this.game.time);
      return;
    }
    const first = this.pendingCombo;
    if (input === 'blue' && this.game.finale?.wantsSkyBlue) {
      this.pendingCombo = null;
      this.pendingSkyBlue = true;
      return;
    }
    const gap = first ? stamp - first.stamp : Infinity;
    const inWindow = gap >= 0 && gap <= Math.min(comboWindow, first?.comboWindow ?? PURPLE_COMBO_MS);
    if (inWindow && first.command.input !== input && this.requestPurple(first)) return;
    const command = this.machine.buffer(input, this.game.time);
    if (!this.purpleAllowed || this.stun > 0) this.pendingCombo = null;
    else if (!inWindow || first.command.input !== input) this.pendingCombo = { command, stamp, comboWindow, started: false };
  }

  requestPurple(first = null) {
    if (!this.purpleAllowed || this.stun > 0 || this.cooldowns.PURPLE > 0) return false;
    const { machine, cooldowns } = this;
    const solo = first?.command.input.toUpperCase();
    const opening = first?.started && machine.action === solo && machine.phase === 'STARTUP';
    const buffered = first && !first.started && machine.queue.includes(first.command);
    if (!opening && (machine.action !== 'IDLE' || first && !buffered)) return false;
    if (cooldowns.BLUE > 0 && !(opening && solo === 'BLUE')) return false;
    if (cooldowns.RED > 0 && !(opening && solo === 'RED')) return false;
    if (opening) {
      // Both solo startups exceed the input window, even during Flow.
      // Only this cast's reservation and startup effects belong to the conversion.
      cooldowns[solo] = 0;
      if (first.effect) this.game.effects.remove(first.effect);
    }
    if (buffered) machine.queue.splice(machine.queue.indexOf(first.command), 1);
    this.pendingCombo = null;
    this.begin('PURPLE', opening ? first.redReadRoll : undefined);
    return true;
  }

  clearPurpleCharge(launch = false) {
    if (!this.purpleCharge) return;
    this.game.effects.remove(this.purpleCharge.effect);
    const { sound } = this.purpleCharge;
    if (launch) sound.launch();
    else sound.cancel?.();
    this.purpleCharge = null;
  }

  movement() {
    const axis = this.game.camera.locked ? planar(this.position, this.game.boss.position) : this.game.camera.forward;
    const touch = this.game.autoBattle.active ? null : this.game.touch;
    const f = Number(this.game.isHeld('moveForward')) - Number(this.game.isHeld('moveBackward')) + (touch?.moveY ?? 0);
    const r = Number(this.game.isHeld('moveRight')) - Number(this.game.isHeld('moveLeft')) + (touch?.moveX ?? 0);
    const x = f || r ? r : this.game.gamepad.moveX;
    const y = f || r ? f : this.game.gamepad.moveY;
    return axis.clone().multiplyScalar(y).addScaledVector(lateral(axis), x).normalize();
  }

  move(offset) {
    const before = this.position.clone();
    this.position.add(offset);
    this.game.world.arena.constrain(this.position, before);
  }

  canWarpChase() {
    const { boss, camera, domain, finale, time } = this.game;
    if (!this.infinityActive || !camera.locked || domain.guard || domain.cinematic || finale.cinematic || boss.hp <= 0) return false;
    if (time < this.warpChaseReadyAt) return false;
    const vulnerable = boss.airborne || time <= (boss.launchedUntil ?? -Infinity) || boss.voidStunLeft > 1e-6 || domain.state === 'VOID_HIT';
    if (!vulnerable) return false;
    const dist = flatDistance(this.position, boss.position);
    return dist > 2.15 && dist <= WARP_CHASE_MAX + 2.0;
  }

  resolve(input) {
    const { action, hit, phase, cancelPhase } = this.machine;
    const { boss, finale, time } = this.game;
    const attack = action.startsWith('ATTACK');
    const techRecovery = (action === 'RED' || action === 'BLUE') && phase === 'RECOVERY';
    const dashRecovery = action === 'DASH' && phase === 'RECOVERY';
    if (input === 'dash' && this.burnoutTimer <= 0 && this.charges > 0 && this.cooldowns.DASH <= 0
      && (action === 'IDLE' || (attack && (hit || phase === 'RECOVERY')) || techRecovery)) return 'DASH';
    if (input === 'attack') {
      if (cancelPhase && action === 'ATTACK_1') return 'ATTACK_2';
      if (cancelPhase && action === 'ATTACK_2') return 'ATTACK_3';
      if ((action === 'IDLE' || dashRecovery || techRecovery || (action === 'ATTACK_3' && hit && phase === 'RECOVERY'))
        && this.canWarpChase()) return 'WARP_CHASE';
      if (action === 'IDLE' || dashRecovery) {
        if (time <= this.warpChaseBonusUntil && flatDistance(this.position, boss.position) <= 3.1) return 'ATTACK_2';
        return 'ATTACK_1';
      }
    }
    if (input === 'blue' && this.infinityActive && (action === 'IDLE' || dashRecovery || attack && (hit || phase === 'RECOVERY'))
      && (finale.wantsSkyBlue || ((!this.blue?.sky || finale.state === 'CHANT') && this.cooldowns.BLUE <= 0))) return 'BLUE';
    if (input === 'red' && this.infinityActive && this.cooldowns.RED <= 0
      && (action === 'IDLE' || dashRecovery || (attack && hit && phase === 'RECOVERY')
        || (this.recoveringPunch && hit && (boss.guarding || boss.guardCountering)))) return 'RED';
    return null;
  }

  begin(action, redReadRoll) {
    const { boss, effects, audio, debugNoCooldown, time } = this.game;
    this.blackPose = false;
    this.localPurplePose = 0;
    this.warpChaseFinisher = action === 'ATTACK_2' && this.machine.action === 'WARP_CHASE'
      || action === 'ATTACK_3' && this.machine.action === 'ATTACK_2' && this.warpChaseFinisher;
    this.machine.start(action);
    if (!debugNoCooldown && ACTIONS[action].cooldown && !(action === 'BLUE' && this.game.finale.wantsSkyBlue)) this.cooldowns[action] = ACTIONS[action].cooldown;
    const towardBoss = planar(this.position, boss.position);
    const aim = this.game.camera.locked ? towardBoss : new Vector3(0, 0, 1).applyEuler(this.object.rotation);
    const inputDir = action === 'DASH' ? this.movement() : aim;
    this.direction = inputDir.lengthSq() >= .01 ? inputDir : aim.clone();
    face(this.object, this.position.clone().add(this.direction));
    if (action === 'WARP_CHASE') {
      this.autoGuardSlide = null;
      this.dashPerfectTriggered = false;
      this.warpChase = true;
      this.warpChaseReadyAt = time + 1.15;
      this.warpChaseBonusUntil = time + .85;
      if (towardBoss.lengthSq() > .01) this.direction.copy(towardBoss);
      face(this.object, boss.position);
      const dist = flatDistance(this.position, boss.position);
      const dashStart = this.position.clone();
      this.dashEnd = this.position.clone().addScaledVector(this.direction, MathUtils.clamp(dist - 1.38, 1.0, WARP_CHASE_MAX));
      this.game.world.arena.constrain(this.dashEnd, dashStart);
      this.dashGhosts = 0;
      effects.clearDashLanding();
      const endY = Math.max(1.08, boss.position.y * .78 + 1.08);
      effects.warpChaseTrail(dashStart.clone().setY(dashStart.y + 1.08), this.dashEnd.clone().setY(endY));
      effects.colorSplit(.016);
      this.game.camera.dash(1.65, 0);
      audio.playBlueDash();
      this.game.triggerHaptic('break');
      this.game.announce('苍·瞬移追击！', 'chase');
    } else if (action === 'DASH') {
      this.autoGuardSlide = null;
      this.dashPerfectTriggered = false;
      this.warpChase = false;
      const dist = flatDistance(this.position, boss.position);
      const align = towardBoss.lengthSq() > .01 ? this.direction.dot(towardBoss) : 0;
      if (this.game.camera.locked && align >= .55 && dist > 1.55 && dist <= 8.8 && boss.hp > 0) {
        this.dashDistance = MathUtils.clamp(dist - 1.45, 1.2, DASH_BASE_DIST);
      } else {
        this.dashDistance = DASH_BASE_DIST;
      }
      if (!debugNoCooldown) {
        this.charges--;
        if (this.recharge <= 0) this.recharge = this.game.difficulty.dashRecharge;
      }
      const dashStart = this.position.clone();
      this.dashEnd = this.position.clone();
      for (let i = 0; i < ACTIONS.DASH.active; i++) {
        const before = this.dashEnd.clone();
        this.dashEnd.addScaledVector(this.direction, this.dashDistance / ACTIONS.DASH.active);
        this.game.world.arena.constrain(this.dashEnd, before);
      }
      this.dashGhosts = 0;
      effects.clearDashLanding();
      const sideSign = towardBoss.lengthSq() > .01 ? MathUtils.clamp(this.direction.dot(lateral(towardBoss)), -1, 1) : 0;
      effects.warpTrail(dashStart.setY(1.08), this.dashEnd.clone().setY(1.08), BLUE, .065);
      effects.speedBurst(.58);
      this.game.camera.dash(1, sideSign);
      audio.playBlueDash();
      this.game.triggerHaptic('break');
    }
    if (action === 'RED') {
      const redReadRoll = boss.readTechnique('red');
      const effect = effects.charge(this.actor.hand(), RED, .25, .19, () => this.machine.action === 'RED' && this.machine.phase === 'STARTUP' ? this.actor.hand() : null);
      if (this.pendingCombo?.started) Object.assign(this.pendingCombo, { redReadRoll, effect });
    } else if (action === 'PURPLE') {
      if (!debugNoCooldown) {
        this.cooldowns.BLUE = ACTIONS.BLUE.cooldown;
        this.cooldowns.RED = ACTIONS.RED.cooldown;
      }
      boss.readTechnique('rangedPurple', redReadRoll);
      const effect = effects.rangedPurpleCharge(() => this.purpleOrigin(), ACTIONS.PURPLE.startup / 60, Boolean(this.actor.rig));
      this.purpleCharge = { effect, sound: audio.playRangedPurpleCharge(RANGED_PURPLE_WINDUP_SEC) };
    }
  }

  updateStatus(dt) {
    const flowTime=Math.min(dt,this.flow);
    const activeTime=Math.max(0,dt-this.burnoutTimer);
    const {rctFlowRate}=this.game.difficulty;
    const boostedTime=Math.max(0,flowTime-(dt-activeTime));
    const heal=rctFlowRate*boostedTime;
    this.healing=this.hp>0&&this.hp<this.maxHP&&heal>0;
    if(this.healing)this.hp=Math.min(this.maxHP,this.hp+heal);
    this.updateRct(dt);
    this.blackCooldown=Math.max(0,this.blackCooldown-dt);
    this.perfectDodgeCooldown=Math.max(0,this.perfectDodgeCooldown-dt);
    this.flow = Math.max(0, this.flow - dt);
    this.flashText = Math.max(0, this.flashText - dt);
    this.burnoutTimer = Math.max(0, this.burnoutTimer - dt);
    const cooldownDt = dt * this.cooldownRate;
    const techniqueDt = dt * this.techniqueCooldownRate;
    for (const key of Object.keys(this.cooldowns)) {
      const remaining = this.cooldowns[key] - (key === 'DASH' ? cooldownDt : techniqueDt);
      this.cooldowns[key] = remaining > 1e-6 ? remaining : 0;
    }
    if (this.charges < 2) {
      this.recharge -= cooldownDt;
      if (this.recharge <= 1e-6) {
        this.charges++;
        this.recharge = this.charges < 2 ? this.recharge + this.game.difficulty.dashRecharge : 0;
      }
    }
    if (this.flow > 0) {
      this.flowSpark -= dt;
      if (this.flowSpark <= 0) {
        for (const side of ['L', 'R']) this.game.effects.lightning(this.actor.hand(side), 2, .24, .10);
        this.flowSpark = .12;
      }
    }
    const { boss, time, effects } = this.game;
    if (boss.hard && this.perfectDodgeCounterUntil > time && time >= this.pierceSparkAt) {
      this.pierceSparkAt += .07;
      for (const side of ['L', 'R']) {
        effects.pierceReady(() => this.perfectDodgeCounterUntil > this.game.time ? this.actor.hand(side) : null, side);
      }
    }
  }

  addDashEnergy(ratio) {
    if (this.charges >= 2 || ratio <= 0) return;
    const recharge = this.game.difficulty.dashRecharge;
    this.recharge -= recharge * ratio;
    while (this.charges < 2 && this.recharge <= 1e-6) {
      this.charges++;
      this.recharge = this.charges < 2 ? this.recharge + recharge : 0;
    }
  }

  triggerPerfectDodge(point = this.position.clone().setY(1.1), threat = 'melee') {
    const { audio, camera, difficulty, domain, effects, finale, time } = this.game;
    if (this.dashPerfectTriggered || this.perfectDodgeCooldown > 1e-6 || domain.cinematic || domain.reacting || finale.cinematic) return false;
    this.dashPerfectTriggered = true;
    this.perfectDodgeCooldown = difficulty.perfectDodgeCooldown ?? PERFECT_DODGE_COOLDOWN;
    const fullSlow = !this.game.boss.hard || time - this.lastDodgeSlowAt >= 1;
    this.perfectDodgeTimer = fullSlow ? PERFECT_DODGE_SLOW : .04;
    if (fullSlow) this.lastDodgeSlowAt = time;
    this.perfectDodgeCounterUntil = time + PERFECT_DODGE_COUNTER;
    this.pierceSparkAt = time;
    this.addDashEnergy(difficulty.perfectDodgeRefund ?? 1);
    const flowGain = difficulty.perfectDodgeFlow ?? 0;
    if (flowGain && threat !== 'slash' && this.flow < 3) this.flow = Math.min(3, this.flow + flowGain);
    this.cooldowns.DASH = 0;
    effects.perfectDodge(point, { edgeGlow: true });
    camera.dash(1.45, 0);
    audio.playPerfectDodge();
    this.game.announce('极闪！苍位移充能返还，瞬影反击就绪。', 'perfect-dodge');
    return true;
  }

  addRctEnergy(ratio) {
    const { maxCharges, recharge } = this.game.difficulty.rct;
    if (this.rctCharges >= maxCharges || ratio <= 0) return;
    this.rctRecharge -= recharge * ratio;
    while (this.rctCharges < maxCharges && this.rctRecharge <= 1e-6) {
      this.rctCharges++;
      this.rctRecharge = this.rctCharges < maxCharges ? this.rctRecharge + recharge : 0;
    }
  }

  stopRct() {
    this.rctBurstTime = this.rctBurstRate = this.rctBurstLeft = 0;
    this.game.audio.stopRctLoop?.();
  }

  triggerRct() {
    if (!this.rctReady) return false;
    const { audio, debugNoCooldown, difficulty, domain } = this.game;
    const { heal, duration, cooldown, recharge } = difficulty.rct;
    if (!debugNoCooldown) {
      this.rctCharges--;
      if (this.rctRecharge <= 1e-6) this.rctRecharge = recharge;
      this.rctCooldown = cooldown;
    }
    this.rctBurstTime = duration;
    this.rctBurstLeft = heal;
    this.rctBurstRate = heal / duration;
    this.rctVaporIn = .16;
    this.healing = true;
    domain.effects.vapor(this.position.clone().setY(.86), 0xeef7fa, 10);
    audio.playRctHeal();
    this.game.triggerHaptic('heal');
    this.game.boss.reactToPlayerRct?.();
    return true;
  }

  updateRct(dt) {
    const { difficulty, domain } = this.game;
    const { maxCharges, recharge } = difficulty.rct;
    this.rctCooldown = Math.max(0, this.rctCooldown - dt);
    if (this.rctCharges < maxCharges) {
      this.rctRecharge -= dt;
      while (this.rctCharges < maxCharges && this.rctRecharge <= 1e-6) {
        this.rctCharges++;
        this.rctRecharge = this.rctCharges < maxCharges ? this.rctRecharge + recharge : 0;
      }
    } else this.rctRecharge = 0;
    if (this.rctBurstTime <= 1e-6 || this.hp <= 0) return;
    const step = Math.min(dt, this.rctBurstTime);
    const gain = this.rctBurstTime - step <= 1e-6 ? this.rctBurstLeft : Math.min(this.rctBurstLeft, this.rctBurstRate * step);
    this.rctBurstTime = Math.max(0, this.rctBurstTime - step);
    this.rctBurstLeft = Math.max(0, this.rctBurstLeft - gain);
    if (this.hp < this.maxHP) {
      this.hp = Math.min(this.maxHP, this.hp + gain);
      this.healing = true;
    }
    if ((this.rctVaporIn -= step) <= 0) {
      this.rctVaporIn += .16;
      domain.effects.vapor(this.position.clone().setY(.82), 0xeaf5f8, 6);
    }
    if (this.rctBurstTime <= 1e-6 || this.rctBurstLeft <= 1e-6 || this.hp >= this.maxHP - 1e-6) {
      this.rctBurstTime = this.rctBurstRate = this.rctBurstLeft = 0;
    }
  }

  updateFighter(dt) {
    this.dashActive = false;
    const { boss, domain, finale, time } = this.game;
    const guardPose = this.autoGuardAge < AUTO_GUARD_POSE && !domain.reacting && finale.state === 'IDLE';
    const guardProgress = this.autoGuardAge / AUTO_GUARD_POSE;
    const slide = this.autoGuardSlide;
    if (slide) {
      const next = Math.max(0, slide.remaining - dt / slide.duration);
      const travel = slide.distance * (slide.remaining ** 2 - next ** 2);
      if (slide.nearby) separateFighters(this, boss, slide.away, travel, travel);
      else this.move(slide.away.clone().multiplyScalar(travel));
      slide.remaining = next;
      if (!next) this.autoGuardSlide = null;
    }
    if (this.machine.action === 'PURPLE' && !this.purpleAllowed) {
      this.clearPurpleCharge();
      this.machine.start('IDLE');
    }
    if (domain.guard) {
      this.position.y = Math.max(0, this.position.y - 12 * dt);
      face(this.object,boss.position);
      this.actor.update(dt, guardPose ? 'Gojo_AutoGuard' : 'simple_domain', guardPose ? guardProgress : .72);
      this.stun = Math.max(0, this.stun - dt);
      return;
    }
    if (this.position.y > 0 && this.machine.action !== 'WARP_CHASE' && !(this.machine.action.startsWith('ATTACK') && boss.airborne)) {
      this.position.y = Math.max(0, this.position.y - 9.5 * dt);
    }
    if (this.knockback.lengthSq() > .02) {
      this.move(this.knockback.clone().multiplyScalar(dt));
      this.knockback.multiplyScalar(Math.exp(-8 * dt));
    }
    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      this.actor.update(dt, 'hit_react', 1 - this.stun / this.stunLength);
      return;
    }
    this.localPurplePose = Math.max(0, this.localPurplePose - dt);
    const skyCast = this.pendingSkyBlue && this.game.finale.wantsSkyBlue && this.resolve('blue');
    const next = skyCast ? { action: skyCast } : this.machine.consume(time, input => this.resolve(input));
    if (next) {
      if (this.pendingCombo && this.pendingCombo.command === next.command) this.pendingCombo.started = true;
      else this.pendingCombo = null;
      this.begin(next.action);
    }
    if (this.machine.action === 'IDLE') {
      const direction = this.movement();
      const moving = direction.lengthSq() > 0;
      const start = this.position.clone();
      let bank = 0;
      if (moving) {
        this.sprintTime = Math.min(SPRINT_DELAY + .2, this.sprintTime + dt);
        const sprint = MathUtils.lerp(1, SPRINT_MULT, MathUtils.smoothstep(this.sprintTime, .12, SPRINT_DELAY));
        const speed = MOVE_SPEED * this.speed * sprint;
        const offset = direction.clone().multiplyScalar(speed * dt);
        if (flatDistance(this.position.clone().add(offset), boss.position) > .68) this.move(offset);
        if (this.sprintTime >= SPRINT_DELAY) {
          this.sprintDustIn -= dt;
          if (this.sprintDustIn <= 0) {
            this.sprintDustIn = .15;
            this.game.effects.debris.burst(this.position.clone().setY(.06), 2, 2.2, direction.clone().negate(), .06);
          }
        }
      } else {
        this.sprintTime = Math.max(0, this.sprintTime - dt * 4);
        this.sprintDustIn = 0;
      }
      this.moveSpeed = this.position.distanceTo(start) / Math.max(dt, 1e-4);
      if (guardPose || this.localPurplePose > 0) {
        face(this.object, boss.position);
        if (guardPose) this.actor.update(dt, 'Gojo_AutoGuard', guardProgress);
        else this.actor.update(dt, 'cast_purple', 1 - this.localPurplePose / .36);
        return;
      }
      if (moving) {
        const beforeYaw = this.object.rotation.y;
        faceSmooth(this.object, this.position.clone().add(direction), 18, dt);
        const yawDelta = wrapAngle(this.object.rotation.y - beforeYaw);
        bank = MathUtils.clamp(-yawDelta / Math.max(dt, 1e-3) * .022, -.18, .18);
      } else if (this.game.camera.locked) faceSmooth(this.object, boss.position, 18, dt);
      const aimYaw = this.game.camera.locked
        ? wrapAngle(Math.atan2(boss.position.x - this.position.x, boss.position.z - this.position.z) - this.object.rotation.y)
        : 0;
      const lean = moving ? MathUtils.clamp((this.moveSpeed / MOVE_SPEED) * .17, .06, .22) : 0;
      this.actor.update(dt, moving && this.moveSpeed > .6 ? 'run' : 'idle', undefined, this.speed, this.moveSpeed, aimYaw, lean, bank);
      return;
    }
    this.sprintTime = 0;
    this.moveSpeed = 0;
    const name = this.machine.action;
    const definition = ACTIONS[name];
    const frames = dt * 60 * (name === 'PURPLE' ? 1 : this.speed);
    const progress = Math.min(1, (this.machine.frame + frames) / (definition.startup + definition.active + definition.recovery));
    if (guardPose && this.recoveringPunch) this.actor.update(dt, 'Gojo_AutoGuard', guardProgress);
    else if (this.localPurplePose > 0) this.actor.update(dt, 'cast_purple', 1 - this.localPurplePose / .36);
    else this.actor.update(dt, this.blackPose ? 'black_flash' : definition.clip, progress, this.speed, undefined, 0, name === 'DASH' || name === 'WARP_CHASE' ? .26 : 0, 0);
    this.machine.advance(frames, (data, activeFrames, first) => this.active(name, data, activeFrames, first));
  }

  active(name, definition, activeFrames, first) {
    if (name === 'WARP_CHASE') {
      const { boss, effects } = this.game;
      this.dashActive = true;
      let progress = (this.machine.frame - definition.startup) / definition.active;
      progress = Math.min(1, progress);
      const toBoss = planar(this.position, boss.position);
      const dist = flatDistance(this.position, boss.position);
      if (toBoss.lengthSq() > .01) this.direction.copy(toBoss);
      const remainingFrames = Math.max(1, definition.startup + definition.active - this.machine.frame + activeFrames);
      const step = Math.max(0, dist - 1.32) * Math.min(1, activeFrames / remainingFrames);
      this.move(this.direction.clone().multiplyScalar(step));
      const targetY = boss.position.y > .15 ? boss.position.y * .78 : 0;
      this.position.y = MathUtils.lerp(this.position.y, targetY, Math.min(1, progress * 1.35));
      face(this.object, boss.position);
      if (this.dashGhosts < 6 && progress >= .08 + this.dashGhosts * .15) {
        effects.afterimage(this.actor, BLUE, .18, .22);
        this.dashGhosts++;
      }
      if (progress === 1) {
        this.warpChase = false;
        effects.dash(this.position.clone().add(new Vector3(0, 1.05, 0)));
        effects.shockwave(this.position.clone().add(new Vector3(0, .95, 0)), BLUE, 2.2, .22, 2);
        if (boss.airborne || boss.knockback.lengthSq() > 16) {
          boss.knockback.multiplyScalar(.22);
          if (boss.airborne) boss.airVel = Math.max(boss.airVel, 1.4);
        }
        face(this.object, boss.position);
        this.begin('ATTACK_2');
      }
    } else if (name === 'DASH') {
      const { boss, effects } = this.game;
      this.dashActive = true;
      let progress = (this.machine.frame - definition.startup) / definition.active;
      progress = Math.min(1, progress);
      this.move(this.direction.clone().multiplyScalar(this.dashDistance * activeFrames / definition.active));
      if (this.dashGhosts < 4 && progress >= .12 + this.dashGhosts * .23) {
        effects.afterimage(this.actor, BLUE, .09, .15);
        this.dashGhosts++;
      }
      if (progress === 1) {
        effects.dash(this.position.clone().setY(1.05));
        if (this.game.camera.locked) face(this.object, boss.position);
      }
    } else if (name === 'BLUE') {
      if (first) this.castBlue();
    } else if (name === 'RED') {
      if (first) this.castRed();
    } else if (name === 'PURPLE') {
      if (first) this.castRangedPurple();
    } else this.strike(name, definition, activeFrames, first);
  }

  strike(name, action, activeFrames, first) {
    const { boss, effects, camera, audio, time } = this.game;
    const index = Number(name.at(-1)) - 1;
    if (boss.hard && first) {
      this.dodgeStrikeBoost = this.perfectDodgeCounterUntil > 0 && time <= this.perfectDodgeCounterUntil;
      if (this.dodgeStrikeBoost) this.perfectDodgeCounterUntil = 0;
    }
    const counterBoost = boss.hard ? this.dodgeStrikeBoost : time <= this.perfectDodgeCounterUntil;
    const chaseBoost = time <= this.warpChaseBonusUntil;
    const boosted = counterBoost || chaseBoost;
    const distance = flatDistance(this.position, boss.position);
    const lungeBoost = boosted ? Math.min(2.8, action.lunge + 1.15) : action.lunge;
    const lunge = Math.min(lungeBoost * activeFrames / action.active, Math.max(0, distance - .83));
    this.move(this.direction.clone().multiplyScalar(lunge));
    if (first) {
      const origin = this.actor.rig ? this.actor.hand(index === 1 ? 'L' : 'R') : this.position.clone().addScaledVector(this.direction, .71).setY(this.position.y + 1.15);
      effects.punch(origin, this.direction, index);
      audio.playGojoSwing(index);
    }
    const toward = planar(this.position, boss.position);
    if (this.machine.hit || flatDistance(this.position, boss.position) > action.reach + (boosted ? .32 : 0) || this.direction.dot(toward) < .30) return;
    this.machine.hit = true;
    if (counterBoost && !boss.hard) this.perfectDodgeCounterUntil = 0;
    if (chaseBoost) this.warpChaseBonusUntil = 0;
    const contact = this.position.clone().lerp(boss.position, .68).add(new Vector3(0, 1.16, 0));
    const black = this.forceBlack || (this.blackCooldown<=1e-6 && Math.random() < (this.flow > 0 ? .075 : .015));
    const knock = toward.multiplyScalar(index === 2 ? 12.5 : index === 1 ? 2.6 : 1.6);
    const armored=boss.armored;
    const breakingGuard = black && boss.guarding;
    const damage = Math.round(action.damage * (chaseBoost ? 1.25 : counterBoost ? 1.2 : 1) * (black ? 2 : 1));
    const hit = boss.receive(damage, knock, black ? .32 : index === 2 ? .27 : .12, black ? 'black' : 'punch', { pierce: counterBoost });
    if (index === 2 && boss.airborne && (chaseBoost || this.warpChaseFinisher)) boss.airVel = Math.min(boss.airVel, -8.5);
    if (black) {
      this.blackPose = Boolean(this.actor.rig);
      if (this.blackPose) this.actor.update(.06, 'black_flash', .53);
      this.forceBlack = false;
      this.blackCooldown=1.2;
      this.blackFlashes++;
      this.hp = Math.min(this.maxHP, this.hp + Math.round(this.maxHP * this.game.difficulty.blackHealRatio));
      this.addRctEnergy(.35);
      this.addDashEnergy(1);
      this.flow = 8;
      this.flashText = .45;
      effects.blackFlash(this.actor.rig ? this.actor.hand(index === 1 ? 'L' : 'R') : contact, breakingGuard ? GUARD_BREAK_FLARE : 1);
      effects.speedBurst(.82);
      camera.blackFlash(contact, this.position, boss.position);
      audio.play('black');
      this.game.triggerHaptic('ultimate');
      this.game.announce('黑閃。五条悟找回了反转术式的输出。', 'black');
    } else if (hit !== 'blocked') {
      if (index === 2) this.addDashEnergy(.35);
      effects.sparks(contact, 0x8ad3ff, boosted ? 12 : 7, index === 2 || boosted ? 1.25 : .76);
      if (!armored || (counterBoost && boss.hard)) effects.stop(boosted ? .055 : .035);
      if (index === 2 || boosted) {
        effects.colorSplit(.015);
        effects.speedBurst(.52);
      }
      camera.impact(boosted ? .14 : .08);
      camera.kick(toward, index === 2 || boosted ? .26 : .10);
      audio.playPunch(index);
      this.game.triggerHaptic('hit');
    }
  }

  castBlue() {
    const { boss, effects, audio, finale } = this.game;
    const sky=finale.wantsSkyBlue;
    if(this.blue?.sky && finale.state!=='CHANT')return;
    const distance = MathUtils.clamp(flatDistance(this.position, boss.position), 1.55, 6);
    const point = this.position.clone().addScaledVector(this.direction, distance).setY(1.8);
    this.disperseBlue();
    if(sky)point.y=7.6;
    const duration=sky?Infinity:BLUE_DURATION;
    if (this.actor.rig) effects.charge(this.actor.hand('L'), BLUE, .15, .14, () => this.actor.hand('L'));
    const field = { point, remaining:duration, pressureIn:BLUE_PRESSURE_INTERVAL, remove:sky?()=>{}:effects.blue(point,duration,this.actor.rig ? .42 : 1), sky };
    if(this.blue?.sky)this.chantFieldBlue=field;
    else this.blue=field;
    if(sky){
      this.pendingSkyBlue=false;
      finale.chant(point);
      return;
    }
    boss.readTechnique('blue');
    if (boss.blueFieldAllowed && !boss.armored && flatDistance(point,boss.position)<=6.5) boss.pullIntoBlue(point);
    audio.startFloatingBlueLoop('gojo');
    this.game.announce('术式顺转「苍」。引力在半空凝成一点。', 'blue');
  }

  castRed() {
    const { effects, audio, boss } = this.game;
    const start = this.position.clone().addScaledVector(this.direction, .47).setY(this.position.y + 1.43);
    const target = this.game.camera.locked ? boss.position.clone().add(new Vector3(0, 1.24, 0)) : start.clone().add(this.direction);
    const field = this.floatingBlue;
    if (field) {
      const toBlue = field.point.clone().sub(start);
      if (toBlue.length() > .1 && this.direction.dot(toBlue.clone().normalize()) >= .78) target.copy(field.point);
    }
    const direction = target.clone().sub(start).normalize();
    const lifetime=1.16;
    const origin = this.actor.rig ? this.actor.hand() : start;
    const object = effects.red(origin, lifetime + .02, boss.guarding ? GUARD_BREAK_FLARE : 1);
    this.reds.push({ object, position: start, offset: origin.clone().sub(start), direction, age: 0, lifetime });
    audio.playRedFire();
    this.game.triggerHaptic('heavy');
  }

  purpleOrigin() {
    return this.actor.hand().addScaledVector(this.direction, .28);
  }

  castRangedPurple() {
    const { boss, camera, effects } = this.game;
    const origin = this.purpleOrigin();
    const start = this.actor.rig ? this.position.clone().addScaledVector(this.direction, .54).setY(1.24) : origin;
    const direction = this.direction.clone();
    if (camera.locked) direction.lerp(planar(start, boss.position), .12).normalize();
    const object = effects.rangedPurple(origin, direction, PURPLE_RANGE / PURPLE_SPEED + .05, boss.guarding ? GUARD_BREAK_FLARE : 1);
    this.rangedPurple = { object, position: start, offset: origin.clone().sub(start), direction, remaining: PURPLE_RANGE, trailIn: 0 };
    this.clearPurpleCharge(true);
  }

  updateRangedPurple(dt) {
    const shot = this.rangedPurple;
    if (!shot) return;
    const { boss, effects, camera, audio } = this.game;
    const from = shot.position;
    const travel = Math.min(shot.remaining, PURPLE_SPEED * dt);
    const to = from.clone().addScaledVector(shot.direction, travel);
    const hit = circleIntersection(from, to, boss.position.clone().add(new Vector3(0, 1.16, 0)), .99);
    const sweepTo = Number.isFinite(hit) ? from.clone().lerp(to, hit) : to;
    if (this.game.world.arena.smashAlong(from, sweepTo, shot.direction, 2.2, (p, d) => effects.smashPillar(p, d, PURPLE, true))) {
      camera.impact(.18);
    }
    if (Number.isFinite(hit)) {
      const contact = sweepTo;
      const breakingGuard = boss.guarding;
      boss.receive(ACTIONS.PURPLE.damage, shot.direction.clone().multiplyScalar(19), .53, 'rangedPurple');
      this.game.world.arena.smashRadius(contact, 5.5, (p, d) => effects.smashPillar(p, d, PURPLE, true));
      effects.purple(contact, false, false, breakingGuard ? GUARD_BREAK_FLARE : 1);
      camera.impact(.34);
      effects.stop(.07);
      audio.playRangedPurpleImpact();
      this.game.triggerHaptic('ultimate');
    } else {
      from.copy(to);
      shot.remaining -= travel;
      shot.object.position.copy(to).addScaledVector(shot.offset, Math.max(0, 1 - (PURPLE_RANGE - shot.remaining) / 3.5));
      shot.trailIn -= dt;
      if (shot.trailIn <= 0) {
        const ground = to.clone().setY(.13);
        effects.world.flare(ground, PURPLE, 47, .15);
        effects.sparks(ground, PURPLE, 3, .85, .15);
        effects.debris.displace(ground, 2.1, 3);
        shot.trailIn = .067;
      }
      if (shot.remaining > 1e-6) return;
    }
    effects.remove(shot.object);
    this.rangedPurple = null;
  }

  updateTechniques(dt, fightersFrozen) {
    const { boss, effects, world } = this.game;
    this.updateRangedPurple(dt);
    const field = this.floatingBlue;
    if (field) {
      const { point } = field;
      const distance = flatDistance(point, boss.position);
      const force = MathUtils.clamp((distance - .52) * 2.1, 0, 6.2) * (boss.armored ? .25 : boss.amplified ? .5 : 1);
      if (boss.blueFieldAllowed && boss.voidStunLeft <= 1e-6 && !fightersFrozen && distance < 9) {
        if(!boss.endgameArts.breakoutCasting)boss.move(planar(boss.position, point).multiplyScalar(dt * force));
        if(boss.hard && boss.amplified && !field.neutralized){
          field.neutralized=true;
          boss.neutralize();
        }
        if(!boss.amplified && this.game.domain.phase===2 && !field.adapted){
          field.adapted=true;
          boss.adaptation('blue');
        }
      }
      if (boss.blueFieldAllowed && distance <= 4) {
        field.pressureIn = (field.pressureIn ?? BLUE_PRESSURE_INTERVAL) - Math.min(dt,field.remaining);
        while(field.pressureIn <= 1e-6) {
          field.pressureIn += BLUE_PRESSURE_INTERVAL;
          boss.receive(14, null, 0, 'bluePressure');
          effects.bluePressure(boss.position, point);
          this.game.audio.playBluePressure();
        }
      } else {
        field.pressureIn = BLUE_PRESSURE_INTERVAL;
      }
      effects.debris.attract(point, 6.2, 13, true, dt);
      field.remaining -= dt;
      if (field.remaining <= 1e-6) this.disperseBlue();
    }
    if (this.machine.action === 'DASH' || this.machine.action === 'WARP_CHASE') effects.debris.attract(this.dashEnd.clone().setY(.6), 10, 22, false, dt);
    for (let i = this.reds.length - 1; i >= 0; i--) {
      const shot = this.reds[i];
      const from = shot.position;
      const to = from.clone().addScaledVector(shot.direction, 48 * dt);
      const tBlue = this.floatingBlue ? circleIntersection(from, to, this.floatingBlue.point, 1.8) : Infinity;
      const tBoss = circleIntersection(from, to, boss.position.clone().add(new Vector3(0, 1.13, 0)), .87);
      const redEnd = Number.isFinite(tBlue) && tBlue <= tBoss ? from.clone().lerp(to, tBlue)
        : Number.isFinite(tBoss) ? from.clone().lerp(to, tBoss) : to;
      if (world.arena.smashAlong(from, redEnd, shot.direction, 1.15, (p, d) => effects.smashPillar(p, d, RED, false))) {
        this.game.camera.impact(.15);
      }
      shot.age += dt;
      if (Number.isFinite(tBlue) && tBlue <= tBoss) {
        this.detonate();
      }
      else if (Number.isFinite(tBoss)) this.redHit(from.clone().lerp(to, tBoss), shot.direction);
      else if (shot.age < shot.lifetime && Math.hypot(to.x, to.z) < world.arena.radius + 6) {
        from.copy(to);
        shot.object.position.copy(to).addScaledVector(shot.offset, Math.max(0, 1 - shot.age / .075));
        continue;
      }
      effects.remove(shot.object);
      this.reds.splice(i, 1);
    }
  }

  redHit(contact, direction) {
    const { boss, effects, camera } = this.game;
    this.game.audio.playRedImpact();
    const armored=boss.armored;
    const breakingGuard = boss.guarding;
    const turned = boss.receive(95, direction.clone().setY(0).normalize().multiplyScalar(16), .45, 'red');
    effects.shockwave(contact.clone().setY(.15), RED, 4.8, .37);
    effects.sparks(contact, RED, 11, 2.1, .28);
    effects.world.flare(contact, RED, 127 * (breakingGuard ? GUARD_BREAK_FLARE : 1), .34);
    effects.debris.displace(contact, 5.4, 7.5);
    this.game.world.arena.smashRadius(contact, 4.2, (p, d) => effects.smashPillar(p, d, RED, false));
    effects.colorSplit(.018);
    effects.speedBurst(.62);
    camera.impact(.22);
    if (!turned && !armored) this.game.announce('术式反转「赫」。斥力把宿傩掀离了地面。', 'red');
  }

  disperseBlue() {
    const field = this.floatingBlue;
    if (!field) return;
    field.remove();
    if (this.blue?.sky) this.chantFieldBlue = null;
    else this.blue = null;
    this.game.audio.stopFloatingBlueLoop('gojo');
  }

  detonate() {
    const { boss, effects, camera, audio } = this.game;
    const { point, remaining } = this.floatingBlue;
    const charged = BLUE_DURATION - remaining >= 1 - 1e-6;
    if (this.actor.rig) this.localPurplePose = .36;
    this.disperseBlue();
    const hit=point.distanceTo(boss.position.clone().setY(1.05))<=8;
    const armored=hit&&boss.armored;
    const breakingGuard = hit && boss.guarding;
    if (hit) boss.receive(charged ? 225 : 200, planar(point, boss.position).multiplyScalar(20), .58, 'purple');
    this.game.world.arena.smashRadius(point, 8.5, (p, d) => effects.smashPillar(p, d, PURPLE, true));
    effects.purple(point,!armored || breakingGuard,true,breakingGuard ? GUARD_BREAK_FLARE : 1);
    camera.impact(.45);
    audio.playHollowPurple();
    this.game.triggerHaptic('break');
    if(!armored)this.game.announce(charged ? '引力蓄满。虚式「茈」。' : '顺转与反转彼此冲突。虚式「茈」。', 'purple');
  }

  applyDamage(damage) {
    const {autoBattle,debugEnabled,debugInvincible,finale}=this.game;
    const minimumHP=this.hp>0 && debugEnabled && !autoBattle.active && (finale.state==='CHANT'||finale.canDetonate) ? 1 : 0;
    if (!debugInvincible) this.hp = Math.max(minimumHP, this.hp - damage);
    if (this.hp === 0) this.stopRct();
    this.healing=false;
  }

  tryAutoGuard(damage, direction, source, comboEnd) {
    const { audio, boss, difficulty, domain, effects, finale, time } = this.game;
    const { chance, openChance, cooldown, misses, openGuaranteed } = difficulty.autoGuard;
    const field = domain.guard || openChance === undefined;
    const guaranteed = field || Boolean(openGuaranteed);
    if (!field && !openChance) return false;
    if (this.hp <= 0 || this.autoGuardAge < cooldown - 1e-6 || domain.cinematic || domain.reacting
      || finale.state !== 'IDLE' || (this.machine.action !== 'IDLE' && !(this.recoveringPunch && !boss.hard))
      || (this.stun > 0 && !domain.guard)) return false;

    if (!this.autoGuardMisses || time > this.autoGuardWindowUntil + 1e-6) {
      this.autoGuardMisses = 0;
      this.autoGuardWindowUntil = time + AUTO_GUARD_WINDOW;
    }
    const probability = field ? guardChance(chance, this.autoGuardLast) : openChance;
    if (!guaranteed) this.autoGuardMisses = 0;
    if ((!guaranteed || this.autoGuardMisses < misses) && Math.random() >= probability) {
      if (field) this.autoGuardLast = false;
      if (guaranteed) this.autoGuardMisses++;
      return false;
    }

    const burnout = domain.burned || domain.guard;
    const escape = burnout && (comboEnd || (this.autoGuardEscapeChain && this.autoGuardAge <= AUTO_GUARD_WINDOW));
    this.autoGuardEscapeChain = burnout && !escape;
    if (field) this.autoGuardLast = true;
    this.autoGuardAt = time;
    this.autoGuardMisses = 0;
    this.applyDamage(damage * difficulty.damageMult * (burnout ? .35 : .45));
    const away = direction.lengthSq() > .01 ? direction.clone().normalize() : new Vector3(0, 0, -1).applyEuler(this.object.rotation);
    this.autoGuardSlide = {
      away, remaining: 1, escape, distance: escape ? AUTO_GUARD_ESCAPE : AUTO_GUARD_RECOIL,
      duration: escape ? AUTO_GUARD_POSE : .12, nearby: source === 'melee' && flatDistance(this.position, boss.position) <= 3.6,
    };
    face(this.object, this.position.clone().sub(away));
    this.actor.update(STEP, 'Gojo_AutoGuard', .20);
    effects.autoGuardImpact(() => this.actor.sockets.chest ? this.actor.chest(.30) : this.actor.hand('L', -.13).lerp(this.actor.hand('R', -.13), .5), away);
    effects.stop(escape ? .045 : .025);
    this.game.camera.kick(away, escape ? .20 : .12);
    audio.playAutoGuard();
    this.game.triggerHaptic('parry');
    return true;
  }

  receive(damage, direction, heavy = damage >= 140, source, comboEnd = false) {
    if (this.invulnerable) {
      this.triggerPerfectDodge(this.position.clone().setY(1.12), source === 'dismantle' ? 'slash' : 'melee');
      return false;
    }
    if ((source === 'melee' || source === 'dismantle') && this.tryAutoGuard(damage, direction, source, comboEnd)) return 'parried';
    this.autoGuardEscapeChain = false;
    this.autoGuardSlide = null;
    this.pendingCombo = null;
    this.clearPurpleCharge();
    this.applyDamage(damage * this.game.difficulty.damageMult);
    const queue = this.machine.queue;
    this.machine.clear();
    this.machine.queue = queue;
    this.stun = this.stunLength = .28;
    this.knockback.copy(direction).multiplyScalar(heavy ? 10 : 6.5);
    this.actor.flashHit(heavy ? .085 : .06, 0xffcfd8, heavy ? 1.05 : .85, heavy ? .055 : .038);
    if (source === 'melee' || source === 'dismantle') this.game.triggerHaptic(source === 'melee' ? 'hit' : 'heavy');
    return true;
  }
}
