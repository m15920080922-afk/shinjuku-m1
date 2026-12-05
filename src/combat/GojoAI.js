import { MathUtils, Vector3 } from 'three';
import { circleIntersection, face, faceSmooth, flatDistance, lateral, planar, wrapAngle } from './CombatMath.js';
import { DIFFICULTY_PRESETS } from './Difficulty.js';
import { BLUE, RED, PURPLE } from '../vfx/EffectGeometry.js';

const BALANCE = new Map([
  [DIFFICULTY_PRESETS.easy, { hp: [1300, 1100], purpleCooldown: 14, guard: 0, read: 0 }],
  [DIFFICULTY_PRESETS.normal, { hp: [1700, 1500], purpleCooldown: 11, guard: .12, read: .20 }],
  [DIFFICULTY_PRESETS.hard, { hp: [2100, 1900], purpleCooldown: 9, guard: .20, read: .40 }],
]);

const COMBO = [
  { windup: .22, duration: .40, damage: 48, reach: 1.9, speed: 4.8 },
  { windup: .20, duration: .39, damage: 60, reach: 1.95, speed: 5.4 },
  { windup: .39, duration: .64, damage: 92, reach: 2.25, speed: 3.1 },
];
const CAST = {
  BLUE: { windup: .34, recovery: .22, clip: 'cast_blue', color: BLUE },
  RED: { windup: .42, recovery: .26, clip: 'cast_red', color: RED },
  PURPLE: { windup: .82, recovery: .45, clip: 'cast_purple', color: PURPLE },
};
const SHOTS = {
  RED: { speed: 48, range: 40, radius: .84, width: 1.15, damage: 95, blast: 3.7, push: 9, lift: 2.6, color: RED },
  PURPLE: { speed: 58, range: 44, radius: 1.03, width: 2.3, damage: 215, blast: 5.5, push: 18, lift: 3.4, color: PURPLE },
};
const BLUE_DURATION = 4.8;
const BLUE_READY_FOR_RED = 1.65;
const KNOCKBACK_SMASH = 140;

export class GojoAI {
  constructor(game, actor) {
    this.game = game;
    this.actor = actor;
    this.object = actor.object;
    this.position = this.object.position;
    this.shots = [];
    this.machine = { action: 'IDLE' };
    this.flow = 0;
  }

  reset() {
    this.clearMoves();
    this.balance = BALANCE.get(this.game.difficulty);
    this.position.set(0, 0, -2.5);
    this.object.rotation.set(0, 0, 0);
    this.actor.resetPose();
    this.hp = this.maxHP = this.balance.hp[0];
    this.phaseBar = 1;
    this.infinityEnabled = true;
    this.burnoutTimer = 0;
    this.domainGuarding = false;
    this.infinityRecovery = this.stun = this.stunLength = this.airSpeed = this.landPoise = 0;
    this.blockedHits = this.flow = this.blackFlashes = this.guardCooldown = this.readCooldown = 0;
    this.purpleCooldown = this.redCooldown = this.blueCooldown = 0;
    this.knockback = new Vector3();
    this.decisionIn = .20 * this.game.difficulty.aiCooldownMult;
    this.side = 1;
    this.movesChosen = 0;
  }

  get infinityActive() { return this.infinityEnabled && this.burnoutTimer <= 0 && this.infinityRecovery <= 0; }
  get floatingBlue() { return this.blueField; }

  enter(state) {
    this.state = state;
    this.elapsed = 0;
    this.machine.action = state === 'COMBO' || state === 'DEBUG_STRIKE' ? 'ATTACK_1' : 'IDLE';
  }

  toggleInfinity() {
    this.infinityEnabled = !this.infinityEnabled;
    this.infinityRecovery = this.blockedHits = 0;
    return this.infinityActive;
  }

  registerBlock() {
    if (++this.blockedHits < 12) return false;
    this.expose(.85);
    return true;
  }

  expose(duration) {
    this.infinityRecovery = Math.max(this.infinityRecovery, duration);
    this.blockedHits = 0;
  }

  destroyFloatingBlue() {
    if (!this.blueField) return;
    this.blueField.remove();
    this.blueField = null;
    this.game.audio.stopFloatingBlueLoop('gojo-m2');
  }

  clearWindup() {
    const { effects } = this.game;
    if (this.windupEffect) effects.remove(this.windupEffect);
    this.windupEffect = null;
    this.purpleSound?.cancel();
    this.purpleSound = null;
  }

  clearMoves() {
    this.clearWindup();
    this.destroyFloatingBlue();
    for (const shot of this.shots) this.game.effects.remove(shot.object);
    this.shots.length = 0;
    this.enter('STALK');
  }

  cancelGuardCounter() {
    if (this.state !== 'DEBUG_STRIKE' && this.state !== 'AUTO_GUARD') return false;
    this.recover(.25);
    return true;
  }

  move(offset) {
    const before = this.position.clone();
    this.position.add(offset);
    this.game.world.arena.constrain(this.position, before);
  }

  moveToward(direction, distance, clearance = .74) {
    const player = this.game.player.position;
    const offset = direction.clone().multiplyScalar(distance);
    const from = this.position.clone().setY(0);
    const hit = circleIntersection(from, from.clone().add(offset), player.clone().setY(0), clearance);
    if (Number.isFinite(hit) && (hit > 0 || direction.dot(planar(from, player)) > 0)) offset.multiplyScalar(hit);
    this.move(offset);
  }

  updateLocomotion(dt, direction, speed) {
    const before = this.position.clone();
    this.moveToward(direction, speed * dt);
    const distance = flatDistance(before, this.position);
    const enemy = this.game.player.position;
    const moving = distance / dt > .6;
    const beforeYaw = this.object.rotation.y;
    if (moving) faceSmooth(this.object, before.clone().add(planar(before, this.position)), 18, dt);
    else faceSmooth(this.object, enemy, 18, dt);
    const moveSpeed = distance / dt;
    const bank = moving ? MathUtils.clamp(-wrapAngle(this.object.rotation.y - beforeYaw) / Math.max(dt, 1e-3) * .022, -.18, .18) : 0;
    const lean = moving ? MathUtils.clamp((moveSpeed / 9.8) * .17, .06, .22) : 0;
    const aimYaw = wrapAngle(Math.atan2(enemy.x - this.position.x, enemy.z - this.position.z) - this.object.rotation.y);
    this.actor.update(dt, moving ? 'run' : 'idle', undefined, 1, moveSpeed, aimYaw, lean, bank);
  }

  get speed() { return this.flow > 0 ? 1.18 : 1; }

  updateStatus(dt) {
    if (this.hp <= 0) return;
    this.infinityRecovery = Math.max(0, this.infinityRecovery - dt);
    this.landPoise = Math.max(0, this.landPoise - dt);
    this.guardCooldown = Math.max(0, this.guardCooldown - dt);
    this.readCooldown = Math.max(0, this.readCooldown - dt);
    this.purpleCooldown = Math.max(0, this.purpleCooldown - dt);
    this.blueCooldown = Math.max(0, this.blueCooldown - dt);
    this.redCooldown = Math.max(0, this.redCooldown - dt);
    if (this.flow > 0) {
      if (!this.game.sukunaFlow.atThreshold)
        this.hp = Math.min(this.maxHP, this.hp + Math.min(this.flow, dt) * this.game.difficulty.rctFlowRate * .45);
      this.flow = Math.max(0, this.flow - dt);
    }
  }

  switchPhase() {
    const { player, effects, audio, camera } = this.game;
    this.phaseBar = 2;
    this.hp = this.maxHP = this.balance.hp[1];
    this.flow = 5;
    this.infinityEnabled = true;
    this.burnoutTimer = this.infinityRecovery = this.blockedHits = 0;
    this.domainGuarding = false;
    this.airSpeed = this.position.y = this.stun = 0;
    this.knockback.set(0, 0, 0);
    this.landPoise = .66;
    this.clearMoves();
    this.purpleCooldown = 2.8;
    this.recover(.66);
    const point = this.position.clone().setY(1.15);
    const distance = flatDistance(this.position, player.position);
    const away = planar(this.position, player.position);
    if (distance < 5 && away.lengthSq()) player.recoil(away, 9.5);
    effects.shockwave(point, BLUE, 5.6, .47, 3);
    effects.sparks(point, BLUE, 16, 1.8, .30);
    camera.impact(.28);
    audio.playBlueDash();
    this.game.announce('五条悟重整架势，咒力输出全面拉升！', 'gojo-phase-two');
  }

  receive(damage, direction, stun, push, lift = 0, source = '') {
    const { player, effects, audio, sukunaFlow } = this.game;
    if (this.hp <= 0 || this.game.debugInvincible || sukunaFlow.cinematic) return false;
    const canGuard = source === 'melee' && !player.amplified && !this.domainGuarding && !this.game.practice && !this.stun && !this.position.y
      && this.guardCooldown <= 0 && flatDistance(this.position, player.position) < 2.25
      && (this.state === 'STALK' || this.state === 'RECOVER' || this.state === 'WARP');
    if (canGuard && Math.random() < this.balance.guard) {
      if (this.applyDamage(Math.round(damage * .22), source)) return true;
      this.guardCooldown = 4.2 * this.game.difficulty.aiCooldownMult;
      this.clearWindup();
      this.enter('AUTO_GUARD');
      this.guardSlide = direction.clone().addScaledVector(lateral(direction), .82 * this.side).normalize();
      effects.autoGuardImpact(() => this.actor.hand().setY(1.2), direction);
      audio.playAutoGuard();
      this.game.announce('五条悟架开了体术，滑步拉开距离。', 'gojo-auto-guard');
      return false;
    }

    if (this.applyDamage(damage, source)) return true;
    this.actor.flashHit();
    if (this.landPoise > 0 && source !== 'parry') return true;
    const alreadyAirborne = this.position.y > 0 || this.airSpeed > 0;
    if (alreadyAirborne && source !== 'WORLD' && source !== 'parry') return true;
    this.clearWindup();
    this.enter('STUN');
    this.stun = this.stunLength = stun;
    this.knockback.copy(direction).multiplyScalar(push);
    this.airSpeed = Math.max(this.airSpeed, lift);
    return true;
  }

  applyDamage(damage, source) {
    const flow = this.game.sukunaFlow;
    const previous = this.hp;
    this.hp = Math.max(flow.threshold, this.hp - damage);
    return flow.onBossDamage(previous - this.hp, damage, source);
  }

  updateMomentum(dt) {
    const speedSq = this.knockback.lengthSq();
    if (speedSq > .01) {
      const offset = this.knockback.clone().multiplyScalar(dt);
      if (speedSq >= KNOCKBACK_SMASH) {
        // Test the intended end of this step so an intact pillar cannot stop its own collision.
        const ahead = this.position.clone().add(offset);
        const { effects, world, camera } = this.game;
        if (world.arena.smashRadius(ahead, .97, (p, d) => effects.smashPillar(p, d, BLUE, false))) camera.impact(.13);
      }
      this.move(offset);
      this.knockback.multiplyScalar(Math.exp(-7 * dt));
    }
    if (this.airSpeed || this.position.y > 0) {
      this.position.y = Math.max(0, this.position.y + this.airSpeed * dt);
      if (this.position.y > 0) this.airSpeed -= 25 * dt;
      else {
        this.airSpeed = 0;
        this.landPoise = .62;
      }
    }
  }

  recover(duration) {
    this.enter('RECOVER');
    this.recovery = duration;
    this.decisionIn = .14 * this.game.difficulty.aiCooldownMult;
  }

  startDebugStrike() {
    if (this.stun || this.hp <= 0) return;
    const enemy = this.game.player.position;
    this.moveToward(planar(this.position, enemy), Math.max(0, flatDistance(this.position, enemy) - 1.28));
    this.clearWindup();
    this.enter('DEBUG_STRIKE');
    this.blackStrike = this.struck = false;
  }

  readTechnique(kind) {
    if (kind !== 'BLOOD' || this.game.practice || this.readCooldown || this.stun || this.position.y > 0
      || (this.state !== 'STALK' && this.state !== 'RECOVER')
      || Math.random() >= this.balance.read) return false;
    this.readCooldown = 4.2 * this.game.difficulty.aiCooldownMult;
    this.startWarp('sidestep');
    return true;
  }

  startWarp(followup) {
    const { player, effects, audio } = this.game;
    this.enter('WARP');
    const axis = planar(this.position, player.position);
    const distance = flatDistance(this.position, player.position);
    const strafe = lateral(axis).multiplyScalar(this.side);
    const dodge = followup === 'sidestep';
    const vector = (dodge ? strafe.multiplyScalar(3.75)
      : strafe.multiplyScalar(1.75).addScaledVector(axis, followup === 'RED' && distance < 3.6 ? -.9 : Math.max(0, distance - 1.45)));
    this.warpVector = vector.clampLength(0, 9);
    this.warpFollowup = followup;
    this.warpOrigin = this.position.clone().setY(.95);
    effects.afterimage(this.actor, BLUE, .36, .27);
    audio.playBlueDash();
  }

  warp(dt) {
    const { player, effects } = this.game;
    const slide = .1167;
    const progress = Math.min(1, this.elapsed / slide);
    const previous = Math.min(1, Math.max(0, this.elapsed - dt) / slide);
    if (previous < 1) {
      this.moveToward(this.warpVector.clone().normalize(), this.warpVector.length() * (progress - previous));
      if (progress === 1) effects.warpTrail(this.warpOrigin, this.position.clone().setY(.95), BLUE, .11);
    }
    faceSmooth(this.object, this.position.clone().add(this.warpVector), 22, dt);
    this.actor.update(dt, 'dash', progress, 1, undefined, 0, .26, 0);
    if (this.elapsed < .18) return;
    if (this.warpFollowup === 'COMBO' && flatDistance(this.position, player.position) <= 3.4) this.startCombo();
    else if (this.warpFollowup === 'RED' && !this.redCooldown) this.startCast('RED');
    else this.recover(.10);
  }

  stalk(dt) {
    const { player, practice, difficulty } = this.game;
    const axis = planar(this.position, player.position);
    const distance = flatDistance(this.position, player.position);
    if (practice) {
      this.updateLocomotion(dt, axis, 0);
      return;
    }
    this.decisionIn -= dt * this.speed;
    if (this.decisionIn <= 0) {
      this.movesChosen++;
      this.side = this.movesChosen % 2 ? 1 : -1;
      if (this.movesChosen === 1) this.startWarp('COMBO');
      else if (this.blueField?.age >= BLUE_READY_FOR_RED && !this.redCooldown && distance < 16) {
        if (distance < 2.8) this.startWarp('RED');
        else this.startCast('RED');
      } else if (this.phaseBar === 2 && !this.purpleCooldown && distance < 23) this.startCast('PURPLE');
      else if (!this.blueCooldown && distance < 15 && (distance > 5.5 || this.movesChosen % 3 === 0)) this.startCast('BLUE');
      else if (distance <= 2.7) this.startCombo();
      else if (distance <= 5.5) this.startWarp('COMBO');
      else if (distance > 4.8 || this.movesChosen % 2 === 0) {
        this.startWarp(this.movesChosen % 3 === 0 && !this.redCooldown ? 'RED' : 'COMBO');
      } else if (!this.redCooldown) this.startCast('RED');
      if (this.state !== 'STALK') return;
      this.decisionIn = .20 * difficulty.aiCooldownMult;
    }
    const strafe = lateral(axis).multiplyScalar(this.side * (distance > 11 ? .45 : 1));
    const forward = MathUtils.clamp((distance - 3.3) * .52, -.88, 1.8);
    const direction = strafe.addScaledVector(axis, forward).normalize();
    this.updateLocomotion(dt, direction, 8.6 * this.speed / Math.sqrt(difficulty.aiCooldownMult));
  }

  startCombo() {
    this.enter('COMBO');
    this.comboIndex = 0;
    this.prepareComboStrike();
  }

  prepareComboStrike() {
    this.struck = false;
    this.machine.action = 'ATTACK_' + (this.comboIndex + 1);
    this.blackStrike = this.comboIndex === 2 && this.phaseBar === 2 && Math.random() < .32;
    this.game.audio.playGojoSwing(this.comboIndex);
    if (this.comboIndex === 2) {
      const hand = () => this.actor.hand('R');
      this.windupEffect = this.game.effects.charge(hand(), this.blackStrike ? 0xff2944 : 0xf5f7ff, COMBO[2].windup, .27, hand);
    }
  }

  combo(dt) {
    const { player } = this.game;
    const move = COMBO[this.comboIndex];
    const axis = planar(this.position, player.position);
    const enemy = player.position;
    faceSmooth(this.object, enemy, this.elapsed < move.windup * .74 ? 23 : 8, dt);
    if (!this.struck) this.moveToward(axis, move.speed * dt * this.speed, .82);
    const clip = this.blackStrike ? 'black_flash' : 'attack_' + (this.comboIndex + 1);
    this.actor.update(dt, clip, Math.min(1, this.elapsed / move.duration), 1, undefined, 0, .08, 0);
    if (!this.struck && this.elapsed >= move.windup) {
      this.struck = true;
      this.clearWindup();
      if (flatDistance(this.position, enemy) <= move.reach && enemy.y < 1.5) this.hitCombo(move.damage, this.comboIndex, axis);
      if (this.state !== 'COMBO') return;
    }
    if (this.elapsed < move.duration) return;
    if (++this.comboIndex < COMBO.length && flatDistance(this.position, enemy) < 4.5) {
      this.elapsed = 0;
      this.prepareComboStrike();
    } else this.recover(.26 * this.game.difficulty.aiCooldownMult);
  }

  hitCombo(damage, index, axis) {
    const { player, audio, effects, camera, difficulty } = this.game;
    const point = player.position.clone().add(new Vector3(0, 1.10, 0));
    const heavy = index === 2;
    effects.punch(point, axis, index, BLUE);
    const strike = player.receive(damage * difficulty.damageMult * (this.blackStrike ? 1.45 : 1), axis, heavy, { breakWorldArmor: this.blackStrike });
    if (!strike) return;
    effects.stop(heavy ? .064 : .040);
    audio.playPunch(index);
    camera.impact(heavy ? .16 : .075);
    if (this.blackStrike) {
      this.blackFlashes++;
      this.flow = 6;
      effects.blackFlash(point);
      camera.blackFlash(point, player.position, this.position);
      audio.play('black');
      this.game.announce('黑闪！五条悟进入心流。', 'gojo-black-flash');
    }
  }

  startCast(kind) {
    if (kind === 'PURPLE' && (this.phaseBar !== 2 || this.purpleCooldown > 0)) return;
    this.enter(kind);
    const { audio, effects } = this.game;
    const { windup, color } = CAST[kind];
    if (kind === 'PURPLE') {
      this.purpleCooldown = this.balance.purpleCooldown;
      this.windupEffect = effects.rangedPurpleCharge(() => this.actor.hand('R'), windup);
      this.purpleSound = audio.playRangedPurpleCharge(windup);
      this.game.announce('五条悟正在凝聚虚式「茈」！', 'gojo-purple-charge');
    } else {
      const follow = () => this.actor.hand(kind === 'RED' ? 'R' : 'L');
      this.windupEffect = effects.charge(follow(), color, windup, kind === 'RED' ? .37 : .26, follow);
      if (kind === 'RED') {
        this.redCooldown = 2.8;
        this.game.announce('五条悟正在蓄力「赫」。', 'gojo-red-charge');
      } else this.blueCooldown = 6.8;
    }
  }

  cast(dt) {
    const kind = this.state;
    const { player } = this.game;
    const { windup, clip, recovery } = CAST[kind];
    const axis = planar(this.position, player.position);
    const towardBlue = kind === 'RED' && this.blueField?.age >= BLUE_READY_FOR_RED
      && axis.dot(planar(this.position, this.blueField.point)) >= .20
      && flatDistance(this.position, this.blueField.point) <= 14;
    const target = towardBlue ? this.blueField.point : player.position.clone().add(new Vector3(0, 1.15, 0));
    faceSmooth(this.object, target, 18, dt);
    this.actor.update(dt, clip, Math.min(.94, .94 * this.elapsed / windup), 1, undefined, 0, .06, 0);
    if (this.elapsed + 1e-8 < windup) return;
    if (kind === 'BLUE') this.spawnBlue(axis);
    else {
      this.launch(kind, target);
      if (kind === 'PURPLE') this.expose(1.6);
    }
    this.clearWindup();
    this.recover(recovery);
  }

  updateFighter(dt) {
    this.updateMomentum(dt);
    if (this.stun > 0 || this.position.y > 0) {
      this.stun = Math.max(0, this.stun - dt);
      this.actor.update(dt, 'hit_react', this.stunLength ? 1 - this.stun / this.stunLength : 1);
      return;
    }
    if (this.domainGuarding) {
      faceSmooth(this.object, this.game.player.position, 18, dt);
      this.actor.update(dt, 'simple_domain', .72);
      return;
    }
    this.elapsed += dt * (this.state === 'COMBO' || this.state === 'STALK' ? this.speed : 1);
    if (this.state === 'STALK') this.stalk(dt);
    else if (this.state === 'WARP') this.warp(dt);
    else if (this.state === 'COMBO') this.combo(dt);
    else if (CAST[this.state]) this.cast(dt);
    else if (this.state === 'AUTO_GUARD') {
      this.moveToward(this.guardSlide, Math.max(0, .26 - this.elapsed) * 34 * dt);
      faceSmooth(this.object, this.game.player.position, 18, dt);
      this.actor.update(dt, 'Gojo_AutoGuard', Math.min(1, this.elapsed / .27));
      if (this.elapsed >= .27) this.recover(.22);
    } else if (this.state === 'DEBUG_STRIKE') {
      const { player } = this.game;
      face(this.object, player.position);
      this.actor.update(dt, 'attack_1', Math.min(1, this.elapsed / .24));
      if (!this.struck && this.elapsed >= .18 - 1e-8) {
        this.struck = true;
        if (flatDistance(this.position, player.position) < 2) this.hitCombo(125, 0, planar(this.position, player.position));
      }
      if (this.state === 'DEBUG_STRIKE' && this.elapsed >= .34) this.recover(.27);
    } else {
      faceSmooth(this.object, this.game.player.position, 18, dt);
      this.actor.update(dt, 'idle');
      if (this.state === 'STUN' || this.elapsed >= this.recovery) this.enter('STALK');
    }
  }

  spawnBlue(axis) {
    const { player, effects, audio } = this.game;
    this.destroyFloatingBlue();
    const distance = MathUtils.clamp(flatDistance(this.position, player.position), 2.25, 8);
    const point = this.position.clone().addScaledVector(axis, distance).setY(1.65);
    this.blueField = { point, age: 0, pulseIn: .50, remove: effects.blue(point, BLUE_DURATION, .62) };
    audio.startFloatingBlueLoop('gojo-m2');
    this.game.announce('术式顺转「苍」。小心引力牵引。', 'gojo-blue');
  }

  updateBlue(dt) {
    const field = this.floatingBlue;
    if (!field) return;
    const { player, effects, audio, difficulty } = this.game;
    field.age += dt;
    const distance = flatDistance(field.point, player.position);
    const toward = planar(player.position, field.point);
    if (distance < 8.2 && !player.invulnerable) {
      const pull = MathUtils.clamp((distance - .62) * 2.0, 0, 6.8) * (player.amplified ? .24 : 1);
      player.move(toward.clone().multiplyScalar(pull * dt));
    }
    field.pulseIn -= dt;
    if (field.pulseIn <= 1e-8) {
      field.pulseIn += .50;
      if (distance < 3.8 && player.receive(19 * difficulty.damageMult, toward, false, { pressure: true })) {
        effects.bluePressure(player.position, field.point);
        audio.playBluePressure();
      }
    }
    effects.debris.attract(field.point, 6.2, 13, true, dt);
    if (field.age >= BLUE_DURATION - 1e-8) this.destroyFloatingBlue();
  }

  launch(kind, target) {
    const { effects, audio, camera } = this.game;
    const shot = SHOTS[kind];
    const from = this.position.clone().setY(1.37);
    const direction = target.clone().sub(from).normalize();
    const origin = from.addScaledVector(direction, .56);
    const lifetime = shot.range / shot.speed + .06;
    const object = kind === 'RED' ? effects.red(origin, lifetime) : effects.rangedPurple(origin, direction, lifetime);
    this.shots.push({ kind, object, position: origin, direction, remaining: shot.range });
    if (kind === 'RED') audio.playRedFire();
    else {
      this.purpleSound?.launch();
      this.purpleSound = null;
    }
    camera.impact(kind === 'RED' ? .13 : .21);
  }

  detonateBlue(point) {
    this.destroyFloatingBlue();
    const { player, world, effects, audio, camera, difficulty } = this.game;
    if (flatDistance(point, player.position) <= 5.2) {
      player.receive(165 * difficulty.damageMult, planar(point, player.position), true, { push: 12, lift: 3 });
    }
    world.arena.smashRadius(point, 5.2, (p, d) => effects.smashPillar(p, d, PURPLE, true));
    effects.purple(point, false, true);
    effects.stop(.085);
    audio.playHollowPurple();
    camera.impact(.39);
    this.expose(1.1);
    this.game.announce('苍赫交叠。局部虚式「茈」！', 'gojo-local-purple');
  }

  updateProjectiles(dt) {
    this.updateBlue(dt);
    const { player, world, effects, audio, camera, difficulty } = this.game;
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const { kind, object, position, direction } = this.shots[i];
      const shot = this.shots[i];
      const spec = SHOTS[kind];
      const rangedPurple = kind === 'PURPLE';
      const distance = Math.min(spec.speed * dt, shot.remaining);
      const to = position.clone().addScaledVector(direction, distance);
      const field = !rangedPurple && this.floatingBlue;
      const tBlue = field && field.age >= BLUE_READY_FOR_RED ? circleIntersection(position, to, field.point, 1.65) : Infinity;
      const tPlayer = circleIntersection(position, to, player.position.clone().add(new Vector3(0, 1.13, 0)), spec.radius);
      const combine = Number.isFinite(tBlue) && tBlue <= tPlayer;
      const hit = Math.min(tBlue, tPlayer);
      const contact = Number.isFinite(hit);
      if (contact) to.lerpVectors(position, to, hit);
      const smash = (p, d) => effects.smashPillar(p, d, spec.color, rangedPurple);
      if (world.arena.smashAlong(position, to, direction, spec.width, smash)) camera.impact(rangedPurple ? .19 : .13);
      shot.remaining -= distance;
      if (combine) this.detonateBlue(field.point);
      else if (contact) {
        const away = direction.clone().setY(0).normalize();
        const dealt = player.receive(spec.damage * difficulty.damageMult, away, true, { push: spec.push, lift: spec.lift });
        world.arena.smashRadius(to, spec.blast, smash);
        if (rangedPurple) {
          effects.purple(to, false, false);
          audio.playRangedPurpleImpact();
        } else {
          effects.shockwave(to, RED, 4.6, .38);
          effects.sparks(to, RED, 11, 2.1, .28);
          audio.playRedImpact();
        }
        if (dealt) effects.stop(.065);
        camera.impact(rangedPurple ? .32 : .22);
      }
      if (contact || shot.remaining <= 1e-6) {
        effects.remove(object);
        this.shots.splice(i, 1);
      } else {
        position.copy(to);
        object.position.copy(to);
      }
    }
  }
}
