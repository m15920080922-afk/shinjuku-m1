import { MathUtils, Vector3 } from 'three';
import { DOMAIN_VO_CONFIG } from '../audio/AudioManager.js';
import { worldCrescentTravel } from '../vfx/VFXManager.js';
import { face, lateral, planar } from './CombatMath.js';
import { WaistBisection } from './WaistBisection.js';

const SHELL_SECONDS = 14;
const SHRINE_SECONDS = 7.5;
const SEAL_SECONDS = 1.95;
const VOID_STUN_SECONDS = 1.2;
const VERSES = [.15, .95, 1.75];
const RIFT_SILENCE = 2.55;
const IMPACTS = [2.95, 3.03, 3.11];
const WORLD_CUT = 3.20;
const WORLD_SWING = WORLD_CUT - .08;
const WORLD_RECOVERY = WORLD_CUT + .42;
const WAIST_CUT = WORLD_CUT + .05;
const WORLD_DOWN = 4.25;
const WORLD_FADE = 6.85;
const WORLD_DURATION = 7.60;
const SKY_HEIGHT = 7.4;

export class SukunaBattleFlow {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    if (this.game.playable === 'sukuna') this.releaseStage();
    else this.clearWaistBisection();
    this.state = 'BEFORE';
    this.finaleState = 'IDLE';
    this.mode = 'dual';
    this.sealFromShrine = true;
    this.elapsed = this.worldAge = this.brainDamage = this.thresholdAge = this.thresholdRate = 0;
    this.shell = 100;
    this.chargeVfx = null;
    this.shrinePosition = null;
    this.perfect = false;
    this.verseCount = this.impactCount = this.blueprint = this.scorchAge = 0;
    this.skyBlue = null;
    this.cleaveOrigin = null;
    this.cleaveDistance = 0;
    this.crossedWaist = this.scorched = this.slashed = this.fallen = this.riftSilenced = this.comicFlash = false;
  }

  get phase() { return this.state === 'PHASE2' ? 2 : 1; }
  get threshold() { return this.phase === 2 ? Math.round(this.game.boss.maxHP * .20) : 0; }
  get atThreshold() { return this.phase === 2 && this.game.boss.hp <= this.threshold; }
  get reacting() { return this.state === 'REACT'; }
  get reactionWindow() { return this.game.difficulty.domainReactWindow; }
  get reactionLeft() { return Math.max(0, this.reactionWindow - this.elapsed); }
  get timeScale() { return this.reacting ? .15 : 1; }
  get inClash() { return this.state === 'CLASH'; }
  get sealDuration() { return SEAL_SECONDS; }
  get shrineLeft() { return Math.max(0, SHRINE_SECONDS - this.elapsed); }
  get showdown() { return this.finaleState === 'WORLD_SHOWDOWN'; }
  get canExecute() { return this.finaleState === 'WORLD_READY'; }
  get executing() { return this.finaleState === 'WORLD_EXECUTION'; }
  get victory() { return this.finaleState === 'VICTORY'; }
  get cinematic() { return ['VOID_STUN', 'OPENING', 'SEAL'].includes(this.state) || this.executing; }
  get stopsCombat() { return this.reacting || this.cinematic || this.victory; }
  get whiteout() {
    if (!this.executing || this.worldAge < 3.28 || this.worldAge >= 3.55) return 0;
    const age = (this.worldAge - 3.28) / .27;
    return .14 * Math.sin(Math.PI * age) ** 3.2;
  }
  get blackout() { return this.executing ? MathUtils.smoothstep(this.worldAge, WORLD_FADE, WORLD_DURATION) : 0; }
  get slashTitleVisible() { return this.executing && this.worldAge >= IMPACTS[0] && this.worldAge < 4.06; }
  get worldCaption() {
    if (this.showdown) return this.skyBlue ? '五条悟升起高空「苍」企图决胜！交锋／极闪／精防加速解析世界斩蓝本！'
      : '高空「苍」已碎。继续交锋，完成世界斩蓝本解析！';
    if (!this.executing) return '';
    if (this.worldAge >= RIFT_SILENCE && this.worldAge < IMPACTS[0]) return '斩断的不是你……而是这个世界本身。';
    if (this.worldAge >= 4.55) return '值得敬佩，五条悟，恐怕我一辈子都不会忘了你吧';
    return '';
  }

  enter(state) {
    this.state = state;
    this.elapsed = 0;
  }

  releaseStage(keepScorch = false) {
    const { audio, effects, world, domain, boss } = this.game;
    this.destroySkyBlue();
    audio.setReaction(false);
    audio.stopDomainVo();
    audio.stopSpaceSlashCharge();
    if (this.chargeVfx) effects.remove(this.chargeVfx);
    this.chargeVfx = null;
    if (!keepScorch) {
      this.clearWaistBisection();
      world.bloom.strength = .85;
      world.setEnvironmentTheme('shinjuku');
      world.arena.setIntact(true);
    }
    world.domain.crack(0);
    domain.effects.guard(boss.position, false, 0);
    boss.domainGuarding = false;
    boss.burnoutTimer = 0;
  }

  clearFighters() {
    const { player, boss, gamepad } = this.game;
    player.clearMoves();
    player.machine.clear();
    player.guarding = false;
    player.stopRct();
    boss.clearMoves();
    this.game.keys.clear();
    gamepad.clearInput();
  }

  faceOff(gap, centerLimit = Infinity) {
    const { player, boss } = this.game;
    const toward = planar(player.position, boss.position);
    if (toward.lengthSq() < .01) toward.set(0, 0, -1);
    const center = player.position.clone().lerp(boss.position, .5).setY(0);
    const radius = this.game.world.arena.radius;
    const shift = center.clone().clampLength(0, Math.min(centerLimit, radius - gap - 2));
    player.position.copy(shift).addScaledVector(toward, -gap);
    boss.position.copy(shift).addScaledVector(toward, gap);
    for (const fighter of [player, boss]) {
      fighter.knockback.set(0, 0, 0);
      fighter.airSpeed = fighter.stun = 0;
    }
    face(player.object, boss.position);
    face(boss.object, player.position);
    return toward;
  }

  react() {
    const { audio, boss } = this.game;
    this.clearFighters();
    this.enter('REACT');
    audio.setReaction(true);
    audio.play('heart');
    boss.actor.update(1 / 60, 'domain_sign', .24);
    this.game.camera.initial = true;
  }

  advanceRealtime(rawDt) {
    if (!this.reacting) return;
    this.elapsed += rawDt;
    const { player, boss, audio } = this.game;
    if (this.reactionLeft > 1e-8) {
      boss.actor.update(Math.min(.05, rawDt) * .15, 'domain_sign', .24 + .63 * this.elapsed / this.reactionWindow);
      return;
    }
    audio.setReaction(false);
    if (!this.game.debugInvincible) player.hp = Math.max(1, player.hp - Math.round(70 * this.game.difficulty.damageMult));
    this.enter('VOID_STUN');
    boss.actor.update(1 / 60, 'domain_sign', .9);
    player.actor.flashHit(.15, 0x86adff, 1.15, .045);
    this.game.announce('无量空处命中。宿傩在定身结束后强制反开领域。', 'domain-sukuna-miss');
  }

  pressG() {
    if (this.canExecute) return this.triggerWorldExecution();
    if (this.state === 'BEFORE' || this.reacting) return this.open(this.reacting && this.elapsed <= .45);
    if (this.phase === 2 && !this.executing) this.game.announce('双方领域已封禁。', 'domain-sukuna-closed');
    return false;
  }

  open(perfect = false) {
    const { player, audio, camera } = this.game;
    this.clearFighters();
    this.faceOff(2.35);
    this.perfect = perfect;
    this.shell = perfect ? 85 : 100;
    if (perfect) {
      player.charges = 2;
      player.recharge = 0;
    }
    this.enter('OPENING');
    audio.setReaction(false);
    void audio.playDomainVo('dual', true);
    camera.initial = true;
    this.game.triggerHaptic('ultimate');
    this.game.announce(perfect ? '完美对印！外壳先行削去 15%。' : '双方结印。领域展开。', 'domain-sukuna-opening');
    return true;
  }

  startClash() {
    const { world, player, boss } = this.game;
    this.enter('CLASH');
    this.stormIn = 0;
    world.setEnvironmentTheme('unlimited_void');
    world.domain.alignVoid(boss.position, player.position);
    world.domain.crack(1 - this.shell / 100);
    if (this.perfect) {
      boss.enter('STUN');
      boss.stun = boss.stunLength = .7;
    }
    this.game.announce('伏魔御厨子从外部切割无量空处。命中五条悟可加速破壳。', 'domain-sukuna-clash');
  }

  onBossDamage(damage, attempted = damage, source = '') {
    if (this.inClash) this.shell = Math.max(0, this.shell - damage * .075);
    if (attempted > 0 && source !== 'parry') this.advanceBlueprint(8);
    return this.game.boss.hp <= 0;
  }

  advanceBlueprint(amount) {
    if (!this.showdown) return;
    this.blueprint = Math.min(100, this.blueprint + amount);
    if (this.blueprint >= 100 - 1e-8) {
      this.blueprint = 100;
      this.finaleState = 'WORLD_READY';
      this.game.announce('', 'domain-sukuna-world-ready');
    }
  }

  raiseSkyBlue(point) {
    this.skyBlue = { point, object: this.game.effects.worldSkyBlue(point) };
  }

  destroySkyBlue(shatter = false) {
    if (!this.skyBlue) return false;
    const { effects, world } = this.game;
    const { point, object } = this.skyBlue;
    effects.remove(object);
    this.skyBlue = null;
    if (shatter) {
      effects.sparks(point, 0x58b7e9, 28, 4.1, .58, 4.2);
      effects.sparks(point, 0xd81230, 16, 3.3, .48, 3.1);
      effects.shockwave(point, 0x4da8d7, 4.6, .45, 1);
      world.flare(point, 0x75b5df, this.executing ? 3.2 : 8, .18);
    }
    return true;
  }

  startShowdown() {
    const { player, boss, audio } = this.game;
    this.finaleState = 'WORLD_SHOWDOWN';
    this.blueprint = 0;
    boss.destroyFloatingBlue();
    this.raiseSkyBlue(boss.position.clone().lerp(player.position, .46).setY(SKY_HEIGHT));
    audio.playBlueDash();
    this.game.announce('', 'domain-sukuna-world-showdown');
  }

  shatter() {
    const { world, player, boss, audio, camera, domain } = this.game;
    const toward = planar(player.position, boss.position);
    if (toward.lengthSq() < .01) toward.set(0, 0, -1);
    this.clearFighters();
    world.domain.crack(1);
    this.shrinePosition = world.domain.placeShrine(player.position, toward.negate()).clone();
    world.setEnvironmentTheme('malevolent_shrine');
    domain.effects.shatter();
    domain.effects.slashStorm(boss.position, 26);
    boss.burnoutTimer = SHRINE_SECONDS;
    this.stormIn = this.shrineDamageIn = .24;
    this.revealLeft = .68;
    this.enter('SHRINE_DOMINATE');
    audio.play('shatter');
    camera.impact(.30);
    this.game.triggerHaptic('ultimate');
    this.game.announce('无量空处破碎。伏魔御厨子落下必中斩击！', 'domain-sukuna-shrine');
  }

  seal() {
    const { player, boss, audio, camera, portraits } = this.game;
    this.clearFighters();
    this.releaseStage();
    this.enter('SEAL');
    portraits.capture(boss.actor, player.actor, { shrine: true, swapSides: true });
    audio.play('heart');
    camera.impact(.11);
    this.game.announce('双方大脑已达极限。领域封禁！', 'domain-sukuna-seal');
  }

  enterPhaseTwo() {
    if (this.phase === 2) return;
    const { boss, player, camera } = this.game;
    this.releaseStage();
    this.enter('PHASE2');
    if (player.amplified) player.setAmplification(false);
    boss.switchPhase();
    camera.initial = true;
  }

  repair() {
    const { player, audio, effects } = this.game;
    if (this.cinematic || this.victory) return false;
    this.brainDamage++;
    player.hp = this.brainDamage >= 4 ? 0 : Math.max(0, player.hp - this.game.difficulty.repairHp);
    audio.play('heart');
    effects.neuralFlash = .15;
    if (player.hp <= 0) {
      this.game.announce('脑损伤超过极限。', 'domain-sukuna-repair-fail');
      return false;
    }
    for (const key of ['BLUE', 'RED', 'PURPLE']) player.cooldowns[key] = 0;
    player.charges = 2;
    player.recharge = 0;
    this.game.announce(`烧脑重置。脑损伤 ${this.brainDamage}/3。`, 'domain-sukuna-repair');
    return true;
  }

  prepareThreshold(dt) {
    const { boss, player } = this.game;
    if (this.thresholdAge === 0 && player.turns < 4) {
      const missing = 100 * (4 - player.turns) - player.adapt;
      this.thresholdRate = Math.max(55, missing / 3.85);
      this.game.announce('五条悟已抵达处决线。魔虚罗正在加速适应。', 'domain-sukuna-threshold');
    }
    this.thresholdAge += dt;
    boss.flow = 0;
    if (player.turns < 4) player.advanceAdaptation(this.thresholdAge >= 4.5 ? 400 : dt * this.thresholdRate, true);
    if (player.turns >= 4) this.startShowdown();
  }

  debugAdvance() {
    if (this.state === 'BEFORE' || this.reacting || this.state === 'VOID_STUN') this.open(this.reacting);
    else if (this.state === 'OPENING') this.startClash();
    else if (this.inClash) this.shatter();
    else if (this.state === 'SHRINE_DOMINATE') this.seal();
    else if (this.state === 'SEAL') this.enterPhaseTwo();
  }

  debugWorld() {
    if (this.executing || this.victory || this.canExecute) return;
    if (this.showdown) { this.advanceBlueprint(100); return; }
    this.enterPhaseTwo();
    this.game.boss.hp = this.threshold;
    this.game.player.advanceAdaptation(400, true);
    this.prepareThreshold(1 / 60);
  }

  triggerWorldExecution() {
    if (!this.canExecute) return false;
    if (this.game.debugInvincible) {
      this.game.announce('请先按 [Shift+6] 关闭双方无敌。', 'domain-sukuna-invincible');
      return false;
    }
    const { player, audio, effects, camera, world } = this.game;
    const hadSkyBlue = Boolean(this.skyBlue);
    this.destroySkyBlue();
    this.clearFighters();
    effects.clearTransient();
    player.flashText = 0;
    this.worldAxis = this.faceOff(2.2, 2.5);
    if (hadSkyBlue) this.raiseSkyBlue(player.position.clone().lerp(this.game.boss.position, .50).setY(SKY_HEIGHT));
    this.finaleState = 'WORLD_EXECUTION';
    this.worldAge = this.verseCount = this.impactCount = 0;
    this.game.announce('', 'domain-sukuna-world');
    camera.locked = true;
    camera.initial = true;
    audio.triggerDuck(-18, WORLD_DURATION, .45);
    audio.duckWorldRiftMusic(WORLD_DURATION);
    const palm = () => player.actor.hand('R');
    this.chargeVfx = effects.worldRiftCharge(palm, RIFT_SILENCE);
    const rim = player.position.clone().addScaledVector(lateral(this.worldAxis), -1.7).addScaledVector(this.worldAxis, .68).setY(2.26);
    world.flare(rim, 0xb8102b, 4.6, .98);
    return true;
  }

  cutWorld() {
    const { player, boss, audio, effects, camera } = this.game;
    this.slashed = true;
    this.comicFlash = false;
    this.cleaveOrigin = player.position.clone().setY(1.08).addScaledVector(this.worldAxis, .75);
    effects.worldCleave(this.cleaveOrigin, boss.position.clone(), this.worldAxis);
    camera.initial = true;
    camera.impact(.22);
    audio.playSpaceSlashFire(false);
    this.game.triggerHaptic('ultimate');
  }

  createWaistBisection() {
    const { world, boss, domain, effects } = this.game;
    this.waist = new WaistBisection(world.scene, boss, this.worldAxis);
    domain.effects.vapor(this.waist.origin, 0x481522, 4);
    effects.sparks(this.waist.origin, 0x721629, 4, .32, .26, .9);
  }

  clearWaistBisection() {
    this.waist?.dispose();
    this.waist = null;
    const { gojoBoss, boss } = this.game;
    if (gojoBoss?.object) gojoBoss.object.visible = true;
    if (boss?.object) boss.object.visible = true;
  }

  sweepWorld(age) {
    const { world, boss, player, effects, audio } = this.game;
    const side = lateral(this.worldAxis);
    const smash = (point, direction) => effects.smashPillar(point, direction, 0xd81230, true, true);
    const distance = worldCrescentTravel(age);
    if (distance > this.cleaveDistance) {
      for (const lane of [-6, 0, 6]) {
        const start = this.cleaveOrigin.clone().addScaledVector(side, lane);
        const end = start.clone().addScaledVector(this.worldAxis, distance);
        start.addScaledVector(this.worldAxis, this.cleaveDistance);
        world.arena.smashAlong(start, end, this.worldAxis, 3.3, smash);
      }
      this.cleaveDistance = distance;
    }
    if (!this.crossedWaist && age >= .05 - 1e-8) {
      this.crossedWaist = true;
      this.createWaistBisection();
      this.destroySkyBlue(true);
      world.arena.smashRadius(boss.position, 4.0, smash);
      audio.playSpaceSlashHit();
    }
    if (age >= .34) {
      world.scorch(boss.position, player.position, true);
      this.scorched = true;
      this.waist.shadow.visible = true;
    }
  }

  tickWorld(dt) {
    const { world, player, boss, audio, effects, camera } = this.game;
    this.worldAge += dt;
    const t = this.worldAge;
    face(player.object, boss.position);
    if (this.verseCount < VERSES.length && t >= VERSES[this.verseCount] - 1e-8) {
      this.verseCount++;
      audio.play('chant-accent');
      camera.impact(.045);
      if (this.verseCount === 1) {
        audio.playSpaceSlashCharge(2.40);
        effects.lightning(player.actor.hand('R'), 3, .28, .23, 0xb8102b, 1.07);
      } else if (this.verseCount === 2) {
        const rim = boss.position.clone().addScaledVector(lateral(this.worldAxis), -1.72).addScaledVector(this.worldAxis, .85).setY(2.2);
        world.flare(rim, 0x8cc5e8, 4.8, .68);
      } else effects.colorSplit(.009);
    }
    if (t < WORLD_DOWN - 1e-8) {
      if (t < RIFT_SILENCE - 1e-8) {
        player.actor.update(dt, 'domain_sign', MathUtils.lerp(.18, .86, t / RIFT_SILENCE));
      } else if (t < WORLD_SWING) {
        const windup = MathUtils.clamp((t - RIFT_SILENCE) / (WORLD_SWING - RIFT_SILENCE), 0, 1);
        player.actor.update(dt, 'dismantle_flick', MathUtils.lerp(.06, .34, windup));
      } else {
        const swing = MathUtils.clamp((t - WORLD_SWING) / (WORLD_RECOVERY - WORLD_SWING), 0, 1);
        player.actor.update(dt, 'dismantle_flick', MathUtils.lerp(.34, 1, 1 - (1 - swing) ** 2));
      }
      if (!this.crossedWaist) {
        boss.actor.update(dt, 'Gojo_AutoGuard', .54);
        boss.actor.rig?.poseRiftBrace(this.worldAxis.clone().negate(), MathUtils.smoothstep(t, IMPACTS[0], WAIST_CUT));
      }
    }
    if (!this.riftSilenced && t >= RIFT_SILENCE - 1e-8) {
      this.riftSilenced = true;
      audio.triggerSingularitySilence(.40);
      audio.duckWorldRiftMusic(WORLD_DURATION - RIFT_SILENCE);
      audio.stopSpaceSlashCharge();
      effects.remove(this.chargeVfx);
      this.chargeVfx = null;
      effects.worldRiftTelegraph(boss.position.clone().setY(1.06), this.worldAxis, .40);
    }
    if (this.impactCount < IMPACTS.length && t >= IMPACTS[this.impactCount] - 1e-8) {
      if (this.impactCount === 0) audio.endWorldRiftSilence();
      this.impactCount++;
      this.comicFlash = true;
      camera.impact(.08);
    }
    if (!this.slashed && t >= WORLD_CUT - 1e-8) this.cutWorld();
    if (this.slashed && !this.scorched) this.sweepWorld(t - WORLD_CUT);
    if (this.waist && !this.fallen) {
      const age = Math.max(0, t - WAIST_CUT);
      this.waist.update(age);
      if (age >= .43 - 1e-8 && age < .43 + dt - 1e-8) {
        this.game.domain.effects.vapor(this.waist.upper.pivot.position, 0x511325, 4);
      }
    }
    if (!this.fallen && t >= WORLD_DOWN - 1e-8) {
      this.fallen = true;
      boss.hp = 0;
      const ground = this.waist.upper.pivot.position.clone().setY(.07);
      effects.debris.displace(ground, 1.48, 3.5);
      effects.debris.burst(ground, 7, 2.2, new Vector3(0, 1, 0), .055);
      this.game.domain.effects.vapor(ground, 0x534044, 6);
      audio.play('waist-land');
      camera.impact(.11);
      camera.initial = true;
    }
    if (this.fallen) {
      player.actor.update(dt * .45, 'idle');
      player.actor.rig?.lookDownSlightly(MathUtils.smoothstep(t, WORLD_DOWN, WORLD_DOWN + .44));
    }
    if (this.scorched) {
      this.scorchAge += dt * (this.fallen ? .28 : 1);
      world.arena.scorched.update(this.scorchAge, world.renderer.domElement.height);
    }
    if (t >= WORLD_DURATION - 1e-8) {
      this.finaleState = 'VICTORY';
      this.game.finish(true);
    }
  }

  tick(dt) {
    const { player, boss, world, domain, audio } = this.game;
    if (this.executing) { this.tickWorld(dt); return; }
    if (this.reacting || this.canExecute || this.victory) return;
    this.elapsed += dt;
    if (this.state === 'BEFORE') {
      if (boss.hp <= 0) this.open();
      else if (!this.game.practice && (this.game.time >= 10 || boss.hp <= boss.maxHP * .68)) this.react();
    } else if (this.state === 'VOID_STUN') {
      player.actor.update(dt, 'hit_react', Math.min(1, this.elapsed / VOID_STUN_SECONDS));
      if (this.elapsed >= VOID_STUN_SECONDS - 1e-8) this.open();
    } else if (this.state === 'OPENING') {
      const length = DOMAIN_VO_CONFIG.cutsceneDuration;
      const progress = Math.min(1, .22 + this.elapsed / length * .88);
      player.actor.update(dt * .23, 'domain_sign', progress);
      boss.actor.update(dt * .23, 'domain_sign', progress);
      if (this.elapsed >= length - 1e-8) this.startClash();
    } else if (this.inClash) {
      this.shell = Math.max(0, this.shell - dt * 100 / SHELL_SECONDS);
      player.advanceAdaptation(dt * 5.5);
      world.domain.crack(1 - this.shell / 100);
      if ((this.stormIn -= dt) <= 0) {
        this.stormIn += .70;
        domain.effects.slashStorm(boss.position, 6);
        audio.playShrineSlash(true);
      }
      if (this.shell <= 1e-8 || boss.hp <= boss.maxHP * .15) this.shatter();
    } else if (this.state === 'SHRINE_DOMINATE') {
      boss.burnoutTimer = this.shrineLeft;
      boss.domainGuarding = this.elapsed % 2.15 >= .85 && this.elapsed % 2.15 < 1.63;
      domain.effects.guard(boss.position, boss.domainGuarding, this.elapsed);
      if ((this.stormIn -= dt) <= 0) {
        this.stormIn += .54;
        domain.effects.slashStorm(boss.position, boss.domainGuarding ? 8 : 15);
        audio.playShrineSlash(false);
      }
      if ((this.shrineDamageIn -= dt) <= 1e-8) {
        this.shrineDamageIn += .25;
        if (!this.game.debugInvincible) boss.applyDamage(boss.domainGuarding ? 10 : 28);
      }
      if (this.shrineLeft <= 1e-8 || boss.hp <= 0 && this.elapsed >= this.revealLeft) this.seal();
    } else if (this.state === 'SEAL') {
      if (this.elapsed >= SEAL_SECONDS - 1e-8) this.enterPhaseTwo();
    } else if (this.showdown) this.advanceBlueprint(dt * 15);
    else if (this.atThreshold) this.prepareThreshold(dt);
  }

  prepareRender() {
    if (this.executing) this.game.world.bloom.strength = this.slashed ? .10 : .13;
  }

  afterRender() { this.comicFlash = false; }

  shot(player, boss) {
    const axis = planar(player, boss);
    if (axis.lengthSq() < .01) axis.set(0, 0, -1);
    const side = lateral(axis);
    const center = player.clone().lerp(boss, .5).setY(1.60);
    if (this.executing || this.victory) {
      const age = this.victory ? WORLD_FADE : this.worldAge;
      if (age < VERSES[1]) {
        const orbit = .82 + age * .18;
        return {
          position: player.clone().addScaledVector(axis, 3.6 * Math.cos(orbit))
            .addScaledVector(side, 3.6 * Math.sin(orbit)).setY(1.72),
          look: player.clone().addScaledVector(axis, .13).setY(1.37), fov: 38,
        };
      }
      if (age < VERSES[2]) {
        const orbit = .78 + (age - VERSES[1]) * .25;
        return {
          position: boss.clone().addScaledVector(axis, -3.8 * Math.cos(orbit))
            .addScaledVector(side, 3.8 * Math.sin(orbit)).setY(1.68),
          look: boss.clone().addScaledVector(axis, -.12).setY(1.37), fov: 40,
        };
      }
      if (age < RIFT_SILENCE) return {
        position: center.clone().addScaledVector(side, 10.3).addScaledVector(axis, -2.2).setY(2.32),
        look: center.clone().setY(this.skyBlue ? 3.20 : 1.55), fov: 57,
      };
      if (age < WORLD_CUT - .14) return {
        position: center.clone().addScaledVector(side, 4.8).addScaledVector(axis, -7.7).setY(2.60),
        look: boss.clone().addScaledVector(axis, -1.15).setY(1.32), fov: 47,
      };
      if (!this.fallen) {
        const dolly = .13 * worldCrescentTravel(age - WORLD_CUT);
        const close = MathUtils.smoothstep(age, 3.56, 4.10);
        return {
          position: center.clone().addScaledVector(side, 6.8 - 2.7 * close)
            .addScaledVector(axis, -10.4 + dolly + .85 * close).setY(8.6 - 4.85 * close),
          look: boss.clone().addScaledVector(axis, (1.8 + dolly) * (1 - close)).setY(2.1 - 1.17 * close),
          fov: 56,
        };
      }
      const drift = MathUtils.smoothstep(age, WORLD_DOWN, WORLD_FADE);
      const orbit = MathUtils.degToRad(13 - 7 * drift);
      const distance = 6.1 + 1.45 * drift;
      return {
        position: boss.clone().addScaledVector(side, -Math.cos(orbit) * distance)
          .addScaledVector(axis, Math.sin(orbit) * distance).setY(1.39 + .25 * drift),
        look: boss.clone().lerp(player, .34).addScaledVector(this.waist.slide, .31).setY(.70 + .13 * drift), fov: 48,
      };
    }
    if (this.reacting || this.state === 'VOID_STUN') return {
      position: boss.clone().addScaledVector(axis, -4.2).addScaledVector(side, 1.35).setY(1.91),
      look: boss.clone().setY(1.42), fov: 43,
    };
    if (this.state === 'OPENING') return {
      position: center.clone().addScaledVector(side, 7.3 - Math.min(1, this.elapsed) * .55).setY(2.10),
      look: center, fov: 52,
    };
    if (this.state === 'SHRINE_DOMINATE' && this.elapsed < this.revealLeft) return {
      position: center.clone().addScaledVector(axis, 7.9).addScaledVector(side, 2.35).setY(1.94),
      look: this.shrinePosition.clone().setY(4.6), fov: 60,
    };
    return null;
  }
}
