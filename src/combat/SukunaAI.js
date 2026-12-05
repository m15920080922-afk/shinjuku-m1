import { Group, MathUtils, Quaternion, Vector3 } from 'three';
import { circleIntersection, face, faceSmooth, flatDistance, guardChance, lateral, planar, separateFighters, wrapAngle } from './CombatMath.js';
import { RED, BLACK_FLASH } from '../vfx/EffectGeometry.js';
import { PhaseTwoArts } from './PhaseTwoArts.js';
import { DIFFICULTY_PRESETS } from './Difficulty.js';

const STALK = 'STALK_STRAFE';
const SLASH = 'DISMANTLE';
const AMP = 'DOMAIN_AMP_RUSH';
const DEBUG_MELEE = 'DEBUG_MELEE';
const BLINK = 'BLINK_STEP';
const BACK = 'ARMORED_BACKSTEP';
const RED_COUNTER = 'RED_COUNTER';
const PURPLE_COUNTER = 'PURPLE_COUNTER';
const FOLLOWUP = 'RUSH_FOLLOWUP';
const FOLLOW_SLASH = 'FOLLOW_SLASH';
const FOLLOW_SMASH = 'FOLLOW_SMASH';
const GUARD_COUNTER = 'GUARD_COUNTER';
const CLOSE_HIT_RANGE = 3.3;
const CLOSE_HIT_WINDOW = 1.18;
const GUARD_BREAK_STUN = .45;
const TIGHT_AMP_FLOOR = .14;
const GUARD_COUNTER_WINDUP = .28;
const GUARD_COUNTER_RECOVERY = .28;
const WHEEL_HEAD_HEIGHT = .42;
const rushMoves = [
  { clip:'attack_1', wind:.185, end:.32, speed:26, range:1.96, damage:60, clash:43 },
  { clip:'attack_2', wind:.195, end:.34, speed:24, range:2.05, damage:75, clash:57 },
  { clip:'attack_3', wind:.326, end:.58, speed:22, range:2.33, damage:95, clash:87 },
];
export const RUSH_WINDUPS = rushMoves.map(move => move.wind);

export class SukunaAI {
  constructor(game, actor, wheel) {
    this.game = game;
    this.actor = actor;
    this.object = actor.object;
    this.position = this.object.position;
    this.wheel = wheel;
    this.wheelAnchor=actor.sockets.headTop;
    if(this.wheelAnchor){
      this.wheelMount=new Group();
      game.world.scene.add(this.wheelMount);
      this.wheelMount.add(wheel.group);
    }else this.object.add(wheel.group);
    this.endgameArts=new PhaseTwoArts(this);
    this.reset();
  }

  reset() {
    this.clearFinaleGaze();
    this.clearGuardCounterFlame();
    this.endgameArts.reset();
    this.lastHeavyImpact=-Infinity;
    this.position.set(0, 0, -2.5);
    this.object.rotation.set(0, 0, 0);
    this.actor.resetPose?.();
    this.phaseBar = 1;
    this.maxHP = this.game.difficulty.sukunaPhase1Hp;
    this.hp = this.maxHP;
    this.state = STALK;
    this.elapsed = 0;
    this.decisionIn = this.hard ? .22 : .58 * this.game.difficulty.aiCooldownMult;
    this.side = 1;
    this.stun = this.ampTime = this.adapt = this.turns = this.wheelAngle = this.wheelTime = 0;
    this.voidStunUntil = 0;
    this.wheelFrom = 0;
    this.wheelTurnStart = -1;
    this.knockback = new Vector3();
    this.slashes = [];
    this.history = 0;
    this.longSlash = false;
    this.closeHits = this.lastCloseHit = this.counterAt = 0;
    this.clearGuard();
    this.guardReadyAt = 0;
    this.guardLast = undefined;
    this.guardCounterReadyAt = 0;
    this.guardBreaking = false;
    this.guardBreakAt = -Infinity;
    this.ampReadyAt=0;
    this.rctPunishReadyAt=0;
    this.rctCross=false;
    this.poiseUntil=this.readReadyAt=this.followupRecoveryUntil=0;
    this.launchedUntil=-Infinity;
    this.airVel=0;
    this.airborne=false;
    this.airJuggleHits=0;
    this.landPoiseUntil=0;
    this.hitPoiseUntil=0;
    this.launchDustIn=0;
    this.blinkFollowup=null;
    this.wheel.group.visible = false;
    this.wheel.group.position.set(0, this.wheelMount ? WHEEL_HEAD_HEIGHT : 2.25, this.wheelMount ? 0 : -.22);
    this.wheel.group.rotation.set(0, 0, 0);
    this.wheel.darken(false);
  }

  get hard() { return this.game.difficulty === DIFFICULTY_PRESETS.hard; }
  get amplified() { return this.ampTime > 0; }
  get recoveringFromFollowup() { return this.game.time + 1e-6 < this.followupRecoveryUntil; }
  get tightGuardOpening() {
    return this.hard && this.game.domain?.tight && this.ampTime <= TIGHT_AMP_FLOOR + 1e-6 && this.game.time >= this.poiseUntil;
  }
  get rushArmored() {
    return this.game.difficulty.rushArmor === true && this.amplified && this.state === AMP && this.rushStage !== 'charge';
  }
  get armored() {
    if (this.guardBreaking || this.endgameArts.chantingBlood) return false;
    if (!this.hard) {
      return this.game.time < this.poiseUntil || this.rushArmored;
    }
    const yielding = this.tightGuardOpening && (this.guardCountering || this.game.time + 1e-6 < this.guardUntil);
    return (this.amplified && !yielding) || this.game.time < this.poiseUntil;
  }
  get guardCountering() { return this.state === GUARD_COUNTER; }
  get guardBreakAge() { return this.game.time - this.guardBreakAt; }
  get voidStunLeft() { return Math.max(0, this.voidStunUntil - this.game.time); }
  get blueFieldAllowed() {
    const {domain, finale} = this.game;
    return this.hp>0 && !domain.cinematic && !domain.reacting && domain.state!=='VOID_HIT' && !finale.cinematic && !finale.victory;
  }
  get inBlueField() {
    const field = this.game.player.floatingBlue;
    return field && this.blueFieldAllowed && flatDistance(this.position,field.point)<=4.5;
  }
  get blueAdvanceRate() { return this.inBlueField ? (this.armored ? .85 : .70) : 1; }

  pullIntoBlue(point) {
    if (this.voidStunLeft > 0) return;
    const distance = flatDistance(this.position,point);
    this.move(planar(this.position,point).multiplyScalar(Math.min(.90, distance)));
    if (this.guardBreaking) return;
    this.endgameArts.interruptBlood();
    if (this.stun < .18) this.stun = this.stunLength = .18;
    if (this.state === SLASH && this.emitted === 0) this.recover();
  }
  get guardEligible() {
    const { domain, finale } = this.game;
    return this.hp > 0 && this.state === STALK && this.position.y <= .05 && (!this.armored || this.tightGuardOpening) && !this.guardBreaking
      && this.voidStunLeft <= 1e-6 && !this.endgameArts.windup && !domain.cinematic && !domain.reacting
      && domain.state !== 'VOID_HIT' && (finale.state === 'IDLE' || finale.canDetonate);
  }
  get guarding() { return this.game.time + 1e-6 < this.guardUntil && this.guardEligible; }

  clearGuard() {
    this.guardUntil = this.guardBlockedHits = 0;
  }

  tryGuard() {
    const { difficulty, domain, time } = this.game;
    if (!this.guardEligible || time + 1e-6 < this.guardReadyAt) return false;
    const { chance, duration, cooldown } = difficulty.sukunaGuard;
    this.guardLast = Math.random() < guardChance(chance - (this.inBlueField ? .18 : 0), this.guardLast);
    if (!this.guardLast) return false;
    if (!this.guarding) this.guardBlockedHits = 0;
    this.guardUntil = time + duration;
    this.guardReadyAt = time + cooldown * (domain.tight ? 1.25 : 1);
    face(this.object, this.game.player.position);
    return true;
  }

  tryGuardCounter(guarded = this.guarding) {
    if (!this.hard || !guarded || this.voidStunLeft > 1e-6 || this.game.finale.state !== 'IDLE') return false;
    const { time, domain, difficulty } = this.game;
    const { counterChance, counterCooldown, tightCounterCooldown } = difficulty.sukunaGuard;
    const followup = ++this.guardBlockedHits > 1;
    if (time + 1e-6 < this.guardCounterReadyAt || (!followup && Math.random() >= counterChance)) return false;
    this.guardCounterReadyAt = time + (domain.tight ? tightCounterCooldown : counterCooldown);
    this.start(GUARD_COUNTER, true);
    return true;
  }

  clearGuardCounterFlame() {
    if (this.guardCounterFlame) this.game.effects.remove(this.guardCounterFlame);
    this.guardCounterFlame = null;
  }

  cancelGuardCounter() {
    if (!this.guardCountering) return false;
    this.recover();
    this.actor.update(.05, 'idle');
    return true;
  }

  breakGuard() {
    const { effects, camera, audio, time } = this.game;
    this.clearGuard();
    this.guardBreaking = true;
    this.stun = this.stunLength = GUARD_BREAK_STUN;
    this.guardBreakAt = time;
    this.game.player.addRctEnergy(.20);
    this.game.player.addDashEnergy(1);
    effects.stop(.08);
    effects.sparks(this.actor.sockets.chest ? this.actor.chest(.28) : this.position.clone().setY(1.20), 0x9e2230, 8, .59, .16, .82).name = 'sukuna-guard-break';
    camera.impact(.13);
    audio.playSukunaGuardBreak();
    this.game.triggerHaptic('break');
  }

  alignWheel(){
    if(!this.wheelMount||!this.wheel.group.visible)return;
    this.wheelAnchor.getWorldPosition(this.wheelMount.position);
    this.wheelMount.rotation.y=this.object.rotation.y;
  }
  get canRush() { return this.game.domain?.tight || (this.amplified ? this.ampTime>1.82 : this.wheelTime>=this.ampReadyAt); }
  get spaceCharging() { return this.hard && this.endgameArts.windup?.attack?.name === 'space'; }

  finaleHeadPosition(heightOffset = 0) {
    const head = this.actor.bones?.head ?? this.actor.sockets.head;
    const point = head?.getWorldPosition(new Vector3()) ?? this.position.clone().add(new Vector3(0, 1.45, 0));
    point.y += heightOffset;
    return point;
  }

  clearFinaleGaze() {
    if (!this.finaleGaze) return;
    for (const { joint, base } of this.finaleGaze.joints) joint.quaternion.copy(base);
    this.finaleGaze = null;
  }

  layDefeated() {
    this.clearFinaleGaze();
    this.position.y = 0;
    this.actor.setDefeatedPose();
  }

  lookAtFinale(target, dt, poseProgress, closeup = false) {
    if (!this.finaleGaze) {
      const head = this.actor.bones?.head ?? this.actor.sockets.head;
      let torso = this.actor.bones?.torso;
      if (!torso && head) {
        for (let joint = head.parent; joint && joint !== this.object; joint = joint.parent) {
          if (joint.isBone && /chest|spine|torso/i.test(joint.name)) { torso = joint; break; }
        }
      }
      const joints = torso ? [[torso, .30], [head, .70]] : [[head, 1]];
      this.finaleGaze = { age: 0, joints: joints.filter(([joint]) => joint).map(([joint, weight]) => ({ joint, weight, base: joint.quaternion.clone() })) };
    }
    const gaze = this.finaleGaze;
    for (const { joint, base } of gaze.joints) joint.quaternion.copy(base);
    this.actor.update(dt, 'finale_look_up', poseProgress);

    const dx = target.x - this.position.x, dz = target.z - this.position.z;
    const distance = Math.hypot(dx, dz);
    const previous = MathUtils.smoothstep(gaze.age, 0, .25);
    const turn = MathUtils.smoothstep(gaze.age += dt, 0, .25);
    if (distance > .25) {
      const delta = Math.atan2(dx, dz) - this.object.rotation.y;
      const blend = closeup || previous >= 1 ? 1 : (turn - previous) / (1 - previous);
      this.object.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * blend;
    }

    const pitch = MathUtils.clamp(Math.atan2(Math.max(.2, target.y - this.finaleHeadPosition().y), Math.max(.6, distance)), .22, .95);
    const yaw = this.object.rotation.y;
    const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    for (const { joint, weight, base } of gaze.joints) {
      base.copy(joint.quaternion);
      // The character faces +Z: negative rotation around its right axis lifts the face.
      const parentAxis = right.clone().applyQuaternion(joint.parent.getWorldQuaternion(new Quaternion()).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(parentAxis, -pitch * weight * turn));
    }
  }

  move(offset) {
    const before = this.position.clone();
    this.position.add(offset);
    this.game.world.arena.constrain(this.position, before);
  }

  updateStatus(dt) {
    const amplified = this.amplified;
    this.ampTime = Math.max(0, this.ampTime - dt);
    if (this.game.domain?.tight) this.ampTime = Math.max(TIGHT_AMP_FLOOR, this.ampTime);
    if (amplified !== this.amplified) this.setAmpVisual(this.amplified);
    if (this.guardUntil && !this.guarding) this.clearGuard();
    this.wheelTime += dt;
    if (this.amplified) this.wheelTurnStart += dt;
    this.wheel.group.visible = this.game.domain?.phase === 2;
    this.wheel.group.position.y = (this.wheelMount ? WHEEL_HEAD_HEIGHT : 2.25) + Math.sin(this.wheelTime * 2.6) * .024;
    const t = this.wheelTime - this.wheelTurnStart;
    if (t < .32) {
      const spin = MathUtils.smoothstep(t, 0, .24) + .07 * Math.sin(MathUtils.smoothstep(t, .12, .32) * Math.PI);
      this.wheel.group.rotation.y = MathUtils.lerp(this.wheelFrom, this.wheelAngle, spin);
    } else this.wheel.group.rotation.y = this.wheelAngle;
  }

  setAmpVisual(paused) {
    this.wheel.darken(paused);
  }

  adaptation(source) {
    return this.advanceAdaptation(this.game.difficulty.adaptation[source]);
  }

  advanceAdaptation(amount, ignoreAmp = false) {
    if (this.game.domain?.phase !== 2 || (!ignoreAmp && this.amplified) || this.turns >= 4) return false;
    this.adapt += amount;
    if (this.adapt < 100) return false;
    this.adapt -= 100;
    this.turn();
    return true;
  }

  turn() {
    if (this.turns >= 4) return;
    this.turns++;
    this.wheelFrom = this.wheel.group.rotation.y;
    this.wheelTurnStart = this.wheelTime;
    this.wheelAngle = -this.turns * Math.PI / 4;
    if (this.game.domain?.phase === 2) {
      this.game.camera.impact(.065);
      this.game.audio.play('wheel');
      this.game.announce(`法阵转动了！（${this.turns}/4）`, 'wheel');
    } else this.game.audio.play('wheel-echo');
  }

  start(state, force = false) {
    const { player, effects, audio } = this.game;
    this.clearGuardCounterFlame();
    this.clearGuard();
    this.rctCross = false;
    this.state = state;
    this.elapsed = 0;
    face(this.object, player.position);
    if (force) { this.stun = 0; this.guardBreaking = false; this.knockback.set(0, 0, 0); }
    if (state === GUARD_COUNTER) {
      this.aim = planar(this.position, player.position);
      if (this.aim.lengthSq() < .01) this.aim.set(0, 0, 1).applyEuler(this.object.rotation);
      this.guardCounterFlame = effects.guardCounterFlame(() => this.actor.hand('R'), this.aim);
      effects.telegraphFlash(() => this.actor.hand('R'), 0xffa64d);
    } else if (state === SLASH) {
      this.aim = planar(this.position, player.position);
      this.slashCount = force || Math.random() < .56 ? 3 : 2;
      this.emitted = 0;
      audio.playDismantleCharge();
      effects.charge(this.actor.hand(), BLACK_FLASH, .52, .26, () => this.state === SLASH && this.emitted === 0 ? this.actor.hand() : null);
      effects.telegraphFlash(() => this.actor.hand(), 0xff4c66);
    } else if (state === AMP || state === DEBUG_MELEE) {
      if (state === AMP && (!this.amplified || force && !this.hard)) {
        this.ampTime=this.game.difficulty.ampDuration??4.5;
        this.ampReadyAt=this.wheelTime+(this.game.difficulty.ampReopenDelay??5.38);
      }
      this.rushStage = state === AMP ? 'charge' : 'advance';
      this.rushTime = 0;
      this.rushIndex = 0;
      this.rushHit = false;
      if (state === AMP) {
        effects.telegraphFlash(() => this.state === AMP ? this.actor.hand('R') : null, 0xff5a6e);
        this.setAmpVisual(true);
        if (!this.game.domain?.tight) this.game.announce('领域展延。宿傩直取无下限。', 'amp');
        audio.play('amp');
      } else this.aim = planar(this.position, player.position);
    } else if (state === BLINK || state === BACK) {
      this.aim = planar(this.position,player.position);
      const dist = flatDistance(this.position, player.position);
      if (state === BACK) {
        this.aim.negate().addScaledVector(lateral(this.aim),this.side*.32).normalize();
        this.blinkFollowup = null;
      } else {
        const flank = dist < 7.2 ? .32 : .16;
        this.aim.addScaledVector(lateral(this.aim), this.side * flank).normalize();
        this.blinkFollowup = !this.spaceCharging && this.canRush && Math.random() < .72 ? AMP : SLASH;
      }
      const stepDist = state === BACK ? 3.8 : Math.min(7.8, Math.max(1.6, dist - 2.05));
      const previewEnd = this.position.clone().addScaledVector(this.aim, stepDist);
      this.game.world.arena.constrain(previewEnd, this.position);
      effects.warpTrail(this.position.clone().setY(1.08), previewEnd.setY(1.08), RED, .07);
      if (state === BLINK) effects.speedBurst(.38);
      this.ghostIndex=0;
      audio.playSukunaDash(state === BACK ? 'back' : 'blink');
    }
  }

  launch(direction, horizSpeed, verticalVel) {
    const dir = direction.clone().setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1).applyEuler(this.object.rotation);
    dir.normalize();
    this.knockback.copy(dir).multiplyScalar(horizSpeed);
    this.airVel = Math.max(this.airVel, verticalVel);
    this.airborne = true;
    this.airJuggleHits = 0;
    this.launchDustIn = 0;
    this.launchedUntil = this.game.time + .55;
    this.stun = this.stunLength = Math.max(this.stun, .30);
  }

  updateFighter(dt) {
    if (this.voidStunLeft > 1e-6) {
      if (this.position.y > 0) this.position.y = Math.max(0, this.position.y - 6 * dt);
      this.airborne = false;
      this.airVel = 0;
      this.actor.update(dt, 'hit_react', .30);
      return;
    }
    const { player, effects, camera, difficulty, time } = this.game;
    if (this.knockback.lengthSq() > .02) {
      const step = this.knockback.clone().multiplyScalar(dt);
      const before = this.position.clone();
      if (this.airborne && this.knockback.lengthSq() >= 180) {
        const probe = before.clone().add(step);
        if (this.game.world.arena.smashRadius(probe, .85, (p, d) => effects.smashPillar(p, d, 0xd8dee9, false))) {
          camera.impact(.20);
          this.knockback.multiplyScalar(.72);
        }
      }
      this.move(step);
      if (this.airborne) {
        const expected = step.length();
        const moved = Math.hypot(this.position.x - before.x, this.position.z - before.z);
        if (expected > .05 && moved < expected * .42) {
          effects.sparks(this.position.clone().setY(Math.max(.8, this.position.y + .9)), 0xd8dee9, 9, 1.3, .22);
          effects.debris.burst(this.position.clone().setY(Math.max(.4, this.position.y + .4)), 6, 5.2, null, .12);
          camera.impact(.14);
          this.knockback.multiplyScalar(.32);
        }
        this.knockback.multiplyScalar(Math.exp(-2.8 * dt));
      } else {
        this.knockback.multiplyScalar(Math.exp(-6.7 * dt));
      }
    }
    if (this.airborne || this.position.y > 1e-4) {
      this.position.y += this.airVel * dt;
      this.airVel -= 24 * dt;
      if (this.knockback.lengthSq() > 16) {
        this.launchDustIn -= dt;
        if (this.launchDustIn <= 0) {
          this.launchDustIn = .085;
          effects.debris.burst(this.position.clone().setY(.08), 3, 3.2, this.knockback.clone().normalize().negate(), .08);
        }
      }
      if (this.position.y <= 1e-6) {
        this.position.y = 0;
        const landed = this.airborne;
        const slam = landed && this.airVel < -3;
        this.airborne = false;
        this.airVel = 0;
        this.launchedUntil = -Infinity;
        if (landed) {
          this.landPoiseUntil = time + difficulty.landPoise;
          this.poiseUntil = Math.max(this.poiseUntil, this.landPoiseUntil);
          if (this.state === STALK) this.decisionIn = Math.min(this.decisionIn, this.hard ? .10 : difficulty === DIFFICULTY_PRESETS.normal ? .18 : .30);
        }
        if (slam) {
          effects.groundSlam(this.position);
          camera.impact(.15);
          this.stun = this.stunLength = .12;
        }
      } else {
        this.stun = Math.max(this.stun - dt, .08);
        const pitch = -MathUtils.clamp(.46 + this.airVel * .045, .28, .72);
        this.actor.update(dt, 'hit_react', .35, 1, undefined, 0, pitch, 0);
        return;
      }
    }
    if (this.guarding) {
      this.stun = Math.max(0, this.stun - dt);
      face(this.object, player.position);
      this.actor.update(dt, 'Sukuna_Guard');
      return;
    }
    if (this.stun > 0) {
      this.stun = Math.max(0, this.stun - dt);
      this.actor.update(dt, this.guardBreaking ? 'Sukuna_GuardBreak' : 'hit_react', 1 - this.stun / this.stunLength);
      if (this.stun === 0) this.guardBreaking = false;
      return;
    }
    if (this.endgameArts.chantingBlood || this.endgameArts.breakoutCasting) {
      face(this.object, player.position);
      this.actor.update(dt, 'cast_red', 1 - this.endgameArts.windup.remaining / this.endgameArts.windup.duration);
      return;
    }
    if (this.game.practice && !this.game.debugBossAttack && this.state === STALK) {
      this.actor.update(dt, 'idle');
      return;
    }
    this.elapsed += dt;
    if (this.state === GUARD_COUNTER) this.guardCounter(dt, player);
    else if (this.state === STALK) this.stalk(dt, player);
    else if (this.state === SLASH) this.dismantle(dt, player);
    else if (this.state === AMP || this.state === DEBUG_MELEE) this.rush(dt, player);
    else if (this.state === RED_COUNTER || this.state === PURPLE_COUNTER) this.counterRed(dt, player);
    else if (this.state === FOLLOWUP || this.state === FOLLOW_SLASH || this.state === FOLLOW_SMASH) this.followup(dt, player);
    else this.blink(dt, player);
  }

  reactToPlayerRct() {
    const { player, domain, finale, practice, time } = this.game;
    if (!this.hard || practice || this.hp <= 0 || this.state !== STALK || this.stun > 0 || this.airborne
      || this.voidStunLeft > 1e-6 || this.guarding || this.guardCountering || this.recoveringFromFollowup
      || this.endgameArts.windup || domain.cinematic || domain.reacting || domain.state === 'VOID_HIT'
      || finale.cinematic || time < this.rctPunishReadyAt) return;

    const distance = flatDistance(this.position, player.position);
    if (distance > 9) return;
    this.rctPunishReadyAt = time + 6;
    this.decisionIn = 0;
    if (distance <= 5.5) this.start(this.canRush ? AMP : SLASH);
    else {
      this.start(SLASH);
      this.rctCross = true;
    }
  }

  readTechnique(technique, redReadRoll) {
    const {player,domain,finale,practice,time,difficulty}=this.game;
    if ((this.state === SLASH && this.emitted >= this.slashCount)
      || (this.state === AMP && this.rushStage === 'striking' && this.rushHit)) return;
    if((!this.hard && (technique!=='red'||!difficulty.redReadChance)) || practice || this.guarding || this.guardCountering || this.stun>0 || this.voidStunLeft>1e-6 || domain.cinematic || domain.reacting || domain.state==='VOID_HIT'
      || finale.cinematic || this.endgameArts.windup || this.state===FOLLOW_SMASH || this.recoveringFromFollowup) return;
    const purple=technique==='rangedPurple';
    const purpleChance=difficulty.purpleReadChance ?? .45;
    if(purple && redReadRoll!==undefined){
      // Reuse the opening Red's roll so a converted cast offers only one read.
      if(this.state===RED_COUNTER){
        if(redReadRoll<purpleChance){
          this.state=PURPLE_COUNTER;
          this.aim.copy(lateral(planar(this.position,player.position))).multiplyScalar(this.side);
        }else{
          this.readReadyAt=time;
          this.recover();
        }
      }else if(redReadRoll<purpleChance && time>=this.readReadyAt){
        this.readReadyAt=time+difficulty.readCooldown;
        this.start(PURPLE_COUNTER);
        this.aim=lateral(planar(this.position,player.position)).multiplyScalar(this.side);
        this.ghostIndex=0;
      }
      return;
    }
    if(time<this.readReadyAt)return;
    const closeBlue=technique==='blue' && flatDistance(this.position,player.position)<=7;
    if(closeBlue&&!this.canRush)return;
    const roll=Math.random();
    if(roll>=(purple?purpleChance:technique==='red'?difficulty.redReadChance:.55))return roll;
    this.readReadyAt=time+difficulty.readCooldown;
    if(technique==='red' || purple){
      this.start(purple ? PURPLE_COUNTER : RED_COUNTER);
      this.aim=planar(this.position,player.position);
      if(purple)this.aim.copy(lateral(this.aim)).multiplyScalar(this.side);
      else this.aim.addScaledVector(lateral(this.aim),this.side*2.15).normalize();
      this.ghostIndex=0;
    }else if(!closeBlue){
      if(Math.random()<.5)this.endgameArts.counterBlood();
      else this.crossSlashes(player);
      this.start(BLINK);
    }else this.start(AMP,true);
    return roll;
  }

  counterRed(dt, player) {
    if(this.state===PURPLE_COUNTER){
      if(this.elapsed<.24)return;
      if(this.elapsed>=.49){this.recover();return;}
      this.readSidestep(dt,.24,24);
      return;
    }
    if(this.elapsed<.08)return;
    if(this.elapsed>=.27){
      if(!this.hard){this.recover();return;}
      if(!this.canRush){
        this.start(BLINK);
        return;
      }
      this.start(AMP,true);
      this.rushStage='advance';
      this.aim=planar(this.position,player.position);
      return;
    }
    this.readSidestep(dt,.08,34);
  }

  readSidestep(dt, start, speed) {
    this.move(this.aim.clone().multiplyScalar(speed*dt));
    this.actor.update(dt,'dash',.23+(this.elapsed-start)*3.4);
    if(this.elapsed>=start+this.ghostIndex*.038){
      if(this.ghostIndex===0)this.game.audio.playSukunaDash('sidestep');
      this.game.effects.afterimage(this.actor,RED);
      this.ghostIndex++;
    }
  }

  neutralize() {
    const {effects,audio}=this.game;
    const point=this.position.clone().setY(1.1);
    effects.shockwave(point,0x791426,1.4,.22);
    effects.lightning(point,5,1.18,.17);
    audio.play('wheel-echo');
    this.game.announce('展延中和了术式。','amp-neutralize');
  }

  stalk(dt, player) {
    const direction = planar(this.position, player.position);
    const distance = flatDistance(this.position, player.position);
    const givingGround = player.autoGuardSlide?.escape && player.autoGuardSlide.nearby;
    const rate = this.hard && distance > 6.5 ? 11.8 : distance > 8 ? 10.2 : distance > 4.0 ? 8.2 : distance < 1.35 ? -2.2 : 4.8;
    const motion = direction.clone().multiplyScalar(rate).addScaledVector(lateral(direction), this.side * (distance < 9 ? 3.8 : 1.4));
    const start = this.position.clone();
    if (!givingGround) this.move(motion.clone().multiplyScalar(dt * this.blueAdvanceRate));
    const actualSpeed = this.position.distanceTo(start) / Math.max(dt, 1e-4);
    const running = !givingGround && actualSpeed > .75;
    let bank = 0;
    if (running && motion.lengthSq() > 1e-4) {
      const beforeYaw = this.object.rotation.y;
      faceSmooth(this.object, this.position.clone().add(motion), 17, dt);
      const yawDelta = wrapAngle(this.object.rotation.y - beforeYaw);
      bank = MathUtils.clamp(-yawDelta / Math.max(dt, 1e-3) * .022, -.16, .16);
    } else faceSmooth(this.object, player.position, 18, dt);
    const aimYaw = wrapAngle(Math.atan2(player.position.x - this.position.x, player.position.z - this.position.z) - this.object.rotation.y);
    const lean = running ? MathUtils.clamp((actualSpeed / 9.5) * .16, .05, .20) : 0;
    this.actor.update(dt, running ? 'run' : 'idle', undefined, 1, actualSpeed, aimYaw, lean, bank);
    this.decisionIn -= dt;
    if (this.decisionIn <= 0 && !this.recoveringFromFollowup && !givingGround) {
      if (distance > (this.hard ? 5.8 : 6.8)) {
        const useBlink = this.longSlash || Math.random() < (this.hard ? .62 : .72);
        this.start(useBlink ? BLINK : SLASH);
        this.longSlash = !useBlink;
      } else if (distance >= 3.2 && Math.random() < (this.hard ? .50 : .42)) {
        this.start(BLINK);
      } else {
        const amp = distance <= 6 ? .82 : .53;
        this.start(!this.spaceCharging && this.canRush && (this.hard ? Math.random()<.72 : this.game.domain?.tight || Math.random()<amp) ? AMP : SLASH);
      }
      this.history++;
      if (Math.random() < .5) this.side *= -1;
    }
  }

  recover(delay) {
    if (this.state === SLASH) this.game.audio.stopDismantleCharge();
    this.clearGuardCounterFlame();
    this.rctCross = false;
    this.state = STALK;
    this.elapsed = 0;
    const fast = this.game.domain?.inClash || (this.game.domain?.phase === 2 && this.hp <= this.maxHP*.5);
    this.decisionIn = this.hard && delay==null ? .10+Math.random()*.12
      : (delay ?? (fast ? .18+Math.random()*.22 : .25+Math.random()*.28)) * this.game.difficulty.aiCooldownMult;
  }

  blink(dt, player) {
    const retreats=this.state===BACK;
    const duration=retreats ? .20 : .21;
    const distance=flatDistance(this.position,player.position);
    if(this.elapsed<duration) {
      const moveStep = retreats ? 19 * dt : Math.min(38 * dt, Math.max(0, distance - 2.05));
      this.move(this.aim.clone().multiplyScalar(moveStep));
      this.actor.update(dt,'dash',Math.min(.85,.12+this.elapsed/duration*.68), 1, undefined, 0, .26, 0);
      if(this.elapsed>.03+this.ghostIndex*.042 && this.ghostIndex<4) {
        this.game.effects.afterimage(this.actor, RED, .24, .18);
        this.ghostIndex++;
      }
    } else if (!retreats && !this.game.practice && this.blinkFollowup) {
      const next = this.blinkFollowup === AMP && (!this.canRush || this.spaceCharging) ? SLASH : this.blinkFollowup;
      this.blinkFollowup = null;
      this.start(next);
      if (next === AMP) this.elapsed = .18;
    } else this.recover();
  }

  dismantle(dt, player) {
    const time = this.elapsed;
    const trigger = .43 + this.emitted * .17;
    if (this.emitted < this.slashCount && (this.emitted===0?time<.23:time<trigger-.091)) {
      this.aim=planar(this.position,player.position);
      const spread=this.emitted===0?0:(this.emitted===1?-.059:.076)*this.side;
      this.aim.addScaledVector(lateral(this.aim),spread).normalize();
    }
    face(this.object, this.position.clone().add(this.aim));
    const progress = this.emitted===0 ? Math.min(.88,time/.43*.88) : this.emitted<this.slashCount ? .58+MathUtils.clamp((time-trigger+.17)/.17,0,1)*.34 : Math.min(1,.86+(time-trigger+.17)*.81);
    this.actor.update(dt, 'dismantle_flick', progress);
    if (this.emitted < this.slashCount && time + 1e-6 >= trigger) {
      if (this.rctCross) {
        this.game.audio.stopDismantleCharge();
        this.crossSlashes(player);
        this.recover();
        return;
      }
      this.launchSlash(this.aim,player);
      this.emitted++;
      if (this.emitted < this.slashCount) {
        const expected=this.emitted;
        this.game.effects.charge(this.actor.hand(), BLACK_FLASH, .16, .15, () => this.state===SLASH && this.emitted===expected ? this.actor.hand() : null);
      }
    }
    if (time >= .60 + (this.slashCount - 1) * .17) this.recover();
  }

  launchSlash(direction, player, cross = false) {
    const point=this.position.clone().addScaledVector(direction,.45).setY(1.13);
    this.slashes.push({point,trace:this.actor.rig ? this.actor.hand() : point.clone(),direction:direction.clone(),age:0,
      aimDistance:flatDistance(point,player.position),passed:false});
    this.game.audio.playDismantle(cross);
  }

  crossSlashes(player) {
    const direction=planar(this.position,player.position);
    const side=lateral(direction);
    for(const sign of [-1,1])this.launchSlash(direction.clone().addScaledVector(side,sign*.084).normalize(),player,true);
  }

  rush(dt, player) {
    const { effects } = this.game;
    const direction = planar(this.position, player.position);
    if (this.rushStage === 'charge') {
      face(this.object, player.position);
      this.actor.update(dt, 'domain_sign', Math.min(1, this.elapsed / .42));
      if (this.elapsed + 1e-6 >= .42) {
        this.rushStage = 'advance';
        this.rushTime = 0;
        this.aim = direction;
      }
      return;
    }
    this.rushTime += dt;
    const advanceRate = this.state === AMP ? this.blueAdvanceRate : 1;
    const distance = flatDistance(this.position, player.position);
    if (this.rushStage === 'advance') {
      this.move(this.aim.clone().multiplyScalar(Math.min(31 * dt * advanceRate, Math.max(0, distance - .95))));
      this.actor.update(dt, 'dash', .23 + Math.min(.41, this.rushTime));
      if (distance < 2.23 || this.rushTime >= .33 || direction.dot(this.aim) < -.1) {
        this.rushStage = 'striking';
        this.rushTime = 0;
        this.aim = direction;
        face(this.object, player.position);
        if (this.state === AMP) {
          effects.meleeTelegraph(() => this.state === AMP && this.rushIndex === 0 ? this.actor.hand('R') : null);
        }
      }
      return;
    }
    const move=rushMoves[this.rushIndex];
    if (this.rushTime<=move.wind-.065) this.aim=direction;
    face(this.object,this.position.clone().add(this.aim));
    if (!this.rushHit) {
      const velocity=this.rushIndex===2 && this.rushTime<.22 ? move.speed*.40 : move.speed;
      this.move(this.aim.clone().multiplyScalar(Math.min(velocity*dt*advanceRate,Math.max(0,distance-.87))));
    }
    const progress=this.rushTime<=move.wind ? this.rushTime/move.wind*.32 : .32+(this.rushTime-move.wind)/(move.end-move.wind)*.68;
    this.actor.update(dt,move.clip,Math.min(1,progress));
    if (!this.rushHit && this.rushTime + 1e-6 >= move.wind) {
      this.rushHit = true;
      if (this.rushStrike(move,player,planar(this.position,player.position)) === 'parried'
        && (this.rushIndex === rushMoves.length - 1 || this.game.domain.guard)) {
        this.recover();
        return;
      }
    }
    if (this.rushTime >= move.end-1e-6) {
      this.rushIndex++;
      if (this.state === DEBUG_MELEE || this.rushIndex >= rushMoves.length) {
        if(this.state === AMP && Math.random()<(this.game.difficulty.rushFollowupChance ?? 0))this.start(FOLLOWUP);
        else this.recover();
        return;
      }
      this.rushTime = 0;
      this.rushHit = false;
      this.aim = direction;
      face(this.object, player.position);
      if (this.rushIndex === 1) {
        effects.meleeTelegraph(() => this.state === AMP && this.rushIndex === 1 ? this.actor.hand('L') : null);
      } else {
        effects.charge(this.actor.hand(), RED, .27, .23, () => this.state === AMP && this.rushIndex === 2 && !this.rushHit ? this.actor.hand() : null);
      }
    }
  }

  followup(dt, player) {
    const {effects,audio,camera}=this.game;
    face(this.object,player.position);
    if(this.state===FOLLOWUP){
      this.actor.update(dt,'attack_3',1);
      if(this.elapsed+1e-6<.18)return;
      this.start(Math.random()<.5?FOLLOW_SLASH:FOLLOW_SMASH);
      this.rushHit=false;
      if(this.state===FOLLOW_SMASH){
        audio.play('amp');
        effects.charge(this.actor.hand(),BLACK_FLASH,.42,.52);
        effects.telegraphFlash(() => this.actor.hand(), 0xff5a6e);
      }
    }else if(this.state===FOLLOW_SLASH){
      this.actor.update(dt,'dismantle_flick',Math.min(1,this.elapsed/.16));
      if(this.elapsed<.10)this.move(planar(player.position,this.position).multiplyScalar(9*dt));
      else{
        this.crossSlashes(player);
        this.finishFollowup();
      }
    }else{
      this.actor.update(dt,'attack_3',this.elapsed<.42?this.elapsed/.42*.32:Math.min(1,.32+(this.elapsed-.42)*3));
      if(!this.rushHit && this.elapsed+1e-6>=.42){
        this.rushHit=true;
        const point=this.position.clone().setY(.13);
        const hit=flatDistance(this.position,player.position)<=3.6
          && player.receive(135,planar(this.position,player.position),true,'melee',true);
        if(hit==='parried'){
          this.finishFollowup();
          return;
        }
        effects.shockwave(point,0x9c1830,3.6,.32);
        effects.sparks(point,0x8d1025,16,3.4,.28);
        audio.playSukunaPunch(2, true);
        if(hit){
          effects.stop(.08);
          camera.impact(.31);
        }
      }
      if(this.elapsed>=.65)this.finishFollowup();
    }
  }

  finishFollowup() {
    this.state = STALK;
    this.elapsed = this.decisionIn = 0;
    this.followupRecoveryUntil = this.game.time + .25;
  }

  rushStrike(move, player, direction) {
    const { effects, camera, audio } = this.game;
    const point = this.actor.rig ? this.actor.hand(this.rushIndex === 1 ? 'L' : 'R') : this.position.clone().addScaledVector(this.aim, .88).setY(1.03);
    const clash=this.game.domain?.inClash;
    const inRange=flatDistance(this.position,player.position)<=move.range && this.aim.dot(direction)>=.23;
    const comboEnd = this.state === AMP && this.rushIndex === rushMoves.length - 1;
    const hit=inRange && player.receive(clash ? move.clash : move.damage, direction, !clash && comboEnd, 'melee', comboEnd);
    if (hit === 'parried') return hit;
    effects.punch(point, this.aim, this.rushIndex, 0x952333);
    audio.playSukunaSwing(this.rushIndex);
    if (!inRange) {
      if (player.invulnerable && flatDistance(this.position, player.position) <= move.range + .75) {
        player.triggerPerfectDodge(player.position.clone().setY(1.12), 'melee');
      }
      return;
    }
    if (!hit) {
      this.game.announce('苍位移让过了宿傩的展延重击。', 'dodge');
      return;
    }
    const heavy=this.rushIndex===2;
    effects.stop(heavy ? .080 : .045);
    effects.colorSplit(.014);
    effects.sparks(point, 0xdfadb2, 8, 1.04, .23);
    camera.impact(heavy ? .25 : .145);
    audio.playSukunaPunch(this.rushIndex, false);
    if (this.state === DEBUG_MELEE) this.game.announce('宿傩的调试体术命中。', 'debug-melee');
    else this.game.announce('领域展延穿透了无下限。', 'amp');
  }

  guardCounter(dt, player) {
    const { audio, camera, effects } = this.game;
    const total = GUARD_COUNTER_WINDUP + GUARD_COUNTER_RECOVERY;
    if (this.elapsed <= .18) {
      const direction = planar(this.position, player.position);
      if (direction.lengthSq() > .01) this.aim.copy(direction);
    }
    face(this.object, this.position.clone().add(this.aim));
    this.actor.update(dt, 'Sukuna_GuardCounter', Math.min(1, this.elapsed / total));
    if (this.elapsed + 1e-6 >= GUARD_COUNTER_WINDUP && this.elapsed - dt + 1e-6 < GUARD_COUNTER_WINDUP) {
      this.clearGuardCounterFlame();
      const distance = flatDistance(this.position, player.position);
      this.move(this.aim.clone().multiplyScalar(Math.min(.44, Math.max(0, distance - .84))));
      audio.playGuardCounterSwing();
      const direction = planar(this.position, player.position);
      if (flatDistance(this.position, player.position) <= 1.68 && this.aim.dot(direction) >= .62
        && player.receive(rushMoves[0].damage * .90, direction, false, 'melee') === true) {
        effects.sparks(player.position.clone().setY(1.13), 0x982037, 5, .48, .14, .81);
        effects.stop(.035);
        camera.impact(.15);
        audio.playGuardCounterHit();
      }
    }
    if (this.elapsed + 1e-6 >= total) this.recover(0);
  }

  updateSlashes(dt) {
    const { player, effects, world } = this.game;
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      const slash = this.slashes[i];
      const from = slash.point;
      const to = from.clone().addScaledVector(slash.direction, 55 * dt);
      const intercept = player.infinityActive ? 1.15 : .60;
      const time = circleIntersection(from, to, player.position.clone().setY(1.13), intercept);
      const touched = Number.isFinite(time);
      const stopped = touched && !player.invulnerable;
      if (stopped) to.lerpVectors(from, to, time);
      world.arena.cutAlong(from, to, slash.direction, (point, direction) => effects.cutPillar(point, direction));
      slash.age += dt;
      const spent = slash.age >= 1.17 || Math.hypot(to.x, to.z) > 37;
      if (stopped || spent || slash.trace.distanceToSquared(to) > 4.6) {
        effects.slashTrace(slash.trace.clone(), to.clone(), slash.direction);
        if (Math.random() < .48) effects.debris.burst(to.clone().setY(.09), 2, 3.5, lateral(slash.direction), .07);
        slash.trace.copy(to);
      }
      if (stopped) {
        this.slashes.splice(i, 1);
        if (player.infinityActive) {
          effects.infinity(to, slash.direction);
          this.game.audio.play('infinity');
          const wheelNote=this.game.domain?.phase!==2?'':this.amplified?'法阵仍在停转。':'魔虚罗开始适应。';
          this.game.announce(`解停在了无下限之外。${wheelNote}`, 'infinity');
          this.adaptation('dismantle');
        } else if (player.receive(105, slash.direction, false, 'dismantle') === true) {
          this.game.audio.playDismantleHit();
        }
      } else {
        if (touched && player.invulnerable) player.triggerPerfectDodge(from.clone().lerp(to, time), 'slash');
        if (!slash.passed && (touched || slash.age * 55 > slash.aimDistance + 1.15)) {
          slash.passed = true;
          this.game.announce(this.game.domain?.phase===2?'斩击擦身而过。魔虚罗没有取得适应。':'斩击擦身而过。', 'dodge');
        }
        if (spent) this.slashes.splice(i, 1);
        else from.copy(to);
      }
    }
  }

  applyDamage(damage, source) {
    const {domain,finale,debugInvincible}=this.game;
    const minHp=domain.phase===2 ? finale.threshold : domain.bossHpFloor;
    const overflow=Math.max(0,damage-Math.max(0,this.hp-minHp));
    if(!debugInvincible){
      this.hp=Math.max(minHp,this.hp-damage);
      finale.accelerateChant(damage,source);
    }
    domain.recordDamage(damage,source!=='bluePressure',debugInvincible ? 0 : overflow);
    finale.checkThreshold();
  }

  receive(damage, direction, stun, source, { pierce = false } = {}) {
    const { audio, difficulty, domain, effects, finale, player, time } = this.game;
    if(this.hp<=0 || finale.cinematic || finale.victory)return false;
    if (source === 'bluePressure') {
      if (!this.blueFieldAllowed) return false;
      if (this.amplified) damage *= difficulty.ampTechniqueDamageMult ?? 1;
      this.applyDamage(damage,source);
      return false;
    }
    const ranged=source==='rangedPurple';
    const strong=source==='red'||source==='purple'||source==='black'||ranged;
    const technique=source==='red'||source==='purple'||source==='blue'||ranged;
    const punch = source === 'punch';
    const breaksPierce = this.hard && pierce && (punch || source === 'black');
    const close = flatDistance(this.position, player.position) < CLOSE_HIT_RANGE;
    const guarding = this.guarding;
    const blocked = punch && close && this.tryGuard();
    const counterGuard = blocked && this.guarding;
    const armored=this.armored;
    const breaksArmor = ranged || breaksPierce || (difficulty.rushArmor && (source === 'black' || source === 'purple'));
    const guardBreak = guarding && strong;
    if (strong || (this.guardUntil && (!this.guarding || punch && !blocked))) this.clearGuard();
    if(strong&&(!armored||breaksArmor))this.lastHeavyImpact=time;
    const landingArmorOnly = !this.hard && !this.rushArmored && time < this.landPoiseUntil
      && this.poiseUntil <= this.landPoiseUntil && time >= this.hitPoiseUntil;
    if(armored && this.amplified && technique && !ranged && !landingArmorOnly && difficulty.ampTechniqueDamageMult){
      damage*=difficulty.ampTechniqueDamageMult;
      this.neutralize();
    }
    if (blocked) damage *= 1 - difficulty.sukunaGuard.reduction;
    if (guardBreak) damage *= 1.10;
    this.applyDamage(damage,source);
    const turned = technique && this.adaptation(ranged ? 'purple' : source);
    if (blocked) {
      const away = planar(player.position, this.position);
      if (away.lengthSq() < .01) away.set(0, 0, -1).applyEuler(this.object.rotation);
      const point = this.actor.sockets.chest ? this.actor.chest(.30) : this.position.clone().addScaledVector(away, -.46).setY(1.24);
      if (!this.tryGuardCounter(counterGuard)) separateFighters(this, player, away, .35);
      effects.guardImpact(point, away, this.actor.sockets.chest ? () => this.actor.chest(.30) : undefined);
      effects.stop(.025);
      this.actor.flashHit(.04, 0x000000, 0, .025);
      audio.playSukunaGuard();
      this.game.triggerHaptic('parry');
      return 'blocked';
    }
    const flashColor = source === 'black' ? 0xff4060 : source === 'purple' || source === 'rangedPurple' ? 0xd8a8ff : source === 'red' ? 0xff8090 : 0xffffff;
    this.actor.flashHit(strong ? .085 : .055, flashColor, strong ? 1.15 : .88, armored && !breaksArmor ? .024 : strong ? .058 : .038);
    // The chase's A2 gets the same single lift while strong-hit armor is still active.
    const chaseLift = !this.hard && punch && player.warpChaseFinisher && player.machine.action === 'ATTACK_2';
    if(this.airborne && ++this.airJuggleHits === 1 && (!armored || breaksArmor || chaseLift))
      this.airVel = Math.max(this.airVel, 1.6);
    if(this.endgameArts.breakoutCasting || armored&&!breaksArmor)return turned;
    if (ranged && this.amplified) {
      this.ampTime=0;
      this.setAmpVisual(false);
    }
    if(stun>0)this.endgameArts.interruptBlood();
    if (punch && this.guardCountering && this.elapsed + 1e-6 < GUARD_COUNTER_WINDUP) return turned;
    if (breaksPierce && armored) {
      const point = this.actor.sockets.chest ? this.actor.chest(.30) : this.position.clone().setY(this.position.y + 1.16);
      effects.armorPierce(point);
    }
    if (difficulty.poiseDuration && strong) {
      this.hitPoiseUntil = Math.max(this.hitPoiseUntil, time + difficulty.poiseDuration);
      this.poiseUntil = Math.max(this.poiseUntil, this.hitPoiseUntil);
    }
    if ((punch || source==='black') && close) {
      this.closeHits=time-this.lastCloseHit<=CLOSE_HIT_WINDOW?this.closeHits+1:1;
      this.lastCloseHit=time;
      if(!guardBreak && !this.guardBreaking && this.closeHits>4 && time>=this.counterAt && !this.recoveringFromFollowup && !(this.hard && strong) && Math.random()<.65){
        this.closeHits=0;
        this.counterAt=time+2.4;
        this.start(!this.canRush || Math.random()<.63 ? BACK : AMP,true);
        return turned;
      }
    }
    if(this.state===BACK && punch) return turned;
    const isHeavyLaunch = strong && !guardBreak && !this.airborne && (ranged || time >= this.landPoiseUntil);
    if (isHeavyLaunch) {
      const horiz = source === 'purple' || ranged ? 26 : source === 'red' ? 24 : 20;
      const vert = source === 'purple' || ranged ? 5.0 : source === 'red' ? 4.6 : 4.0;
      this.launch(direction, horiz, vert);
    } else {
      this.knockback.copy(direction);
      if (this.airborne) this.knockback.multiplyScalar(.65);
    }
    if (!(this.state === AMP && punch && !breaksPierce && damage < 68)) {
      if (!this.guardBreaking || stun > this.stun) this.stun = this.stunLength = Math.max(stun, isHeavyLaunch ? .30 : this.airborne ? .20 : 0);
      this.recover();
    }
    if (guardBreak) this.breakGuard();
    return turned;
  }
}
