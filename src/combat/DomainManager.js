import { Vector3 } from 'three';
import { face, planar } from './CombatMath.js';
import { DomainEffects } from '../vfx/DomainEffects.js';
import { DOMAIN_VO_CONFIG } from '../audio/AudioManager.js';

const CUTSCENES=new Set(['OPENING','REVEAL','ZERO','BREAK','SEAL']);
const REVEAL_TIME=.45;
const ZERO_TIME=.80;
export const SEAL_TIME=1.95;
const GUARD_MAX=3.6;
const DURABILITY=[0,14,22];
const COUNTER_DURABILITY=[0,10,16];
const PERFECT_REACT_WINDOW=.45;
const SHRINE_SUPPRESS_TIME=2;
const BURNOUT_TIME=10;
const OPEN_SHRINE_TIME=10;
const FLOOR_REOPEN_DELAY=2;
const SHRINK_REACT_DELAY=6.5;
const VOID_STUN_COOLDOWN=4;
const VOID_STUN_LIMIT=3;

export class DomainManager {
  constructor(game) {
    this.game=game;
    this.effects=new DomainEffects(game.effects);
    this.reset();
  }

  reset() {
    this.state='BEFORE';
    this.phase=1;
    this.reactRound=1;
    this.phaseTwoAt=Infinity;
    this.round=this.elapsed=this.brainDamage=0;
    this.completedRounds=this.floorWait=0;
    this.carryOverMaintainDamage=0;
    this.firstBreach=false;
    this.voidStunCount=this.voidStunReadyAt=0;
    this.directWasArmored=false;
    this.sealFromShrine=false;
    this.reactClash=this.perfectReact=this.forcedCounter=false;
    this.guard=this.depleted=false;
    this.stamina=GUARD_MAX;
    this.maintenance=this.maintenanceMax;
    this.game.audio.stopDomainVo();
    this.game.audio.setReaction(false);
    this.engagement=0;
    this.failure='';
    this.game.player.burnoutTimer=0;
    this.game.world.setEnvironmentTheme('shinjuku');
    this.game.world.domain.crack(0);
    this.effects.guard(this.game.player.position,false,0);
  }

  get cinematic() { return CUTSCENES.has(this.state); }
  get sealDuration() { return SEAL_TIME; }
  get reacting() { return this.state==='DOMAIN_REACT_WINDOW'; }
  get reactionWindow() { return this.game.difficulty.domainReactWindow; }
  get reactionLeft() { return Math.max(0, this.reactionWindow-this.elapsed); }
  get maintenanceMax() {
    return this.game.difficulty.shrinkMaintainMax;
  }
  get timeScale() { return this.reacting ? .15 : 1; }
  get guardAvailable() { return this.state==='BURNOUT'||this.state==='SHRINE_OPEN'; }
  get shrineSuppressLeft() { return this.state==='SHRINE_OPEN' ? Math.max(0,SHRINE_SUPPRESS_TIME-this.elapsed) : 0; }
  get shrineSuppressed() { return this.state==='SHRINE_OPEN' && this.elapsed<SHRINE_SUPPRESS_TIME-1e-6; }
  get canOpen() { return this.state==='SHRINE_OPEN' ? !this.burned && !this.shrineSuppressed : ['BEFORE','DOMAIN_REACT_WINDOW','READY'].includes(this.state); }
  get canRepair() { return this.guardAvailable && this.burned; }
  get burnRemaining() { return this.game.player.burnoutTimer; }
  get shrineTimeLeft() { return Math.max(0,OPEN_SHRINE_TIME-this.elapsed); }
  get bossExposed() {
    const {boss,time}=this.game;
    return boss.stun>0 || boss.knockback.lengthSq()>.02 || time-boss.lastHeavyImpact<.8;
  }
  get inClash() { return this.state==='CLASH'; }
  get inUnlimitedVoid() { return this.inClash || this.state==='VOID_HIT'; }
  get tight() { return this.inClash && this.round===2; }
  get firstRoundFloor() { return Math.round(this.game.boss.maxHP*.20); }
  get interRoundFloor() { return Math.round(this.game.boss.maxHP*.12); }
  get interRound() { return this.completedRounds>=1 && ['BURNOUT','READY','DOMAIN_REACT_WINDOW'].includes(this.state); }
  get bossHpFloor() {
    if(this.game.practice)return 0;
    return !this.completedRounds ? this.firstRoundFloor : this.interRound ? this.interRoundFloor : 0;
  }
  get burned() { return this.burnRemaining>1e-6; }
  get until() { return (this.forcedCounter ? COUNTER_DURABILITY : DURABILITY)[this.round]; }
  get timeLeft() { return Math.max(0,this.until-this.elapsed); }
  get guardRatio() { return this.stamina/GUARD_MAX; }

  enter(state) {
    this.state=state;
    this.elapsed=0;
  }

  say(text,event) { this.game.announce(text,`domain-${event}`); }

  clearMoves() {
    const {player,boss,effects}=this.game;
    player.pendingCombo=null;
    player.clearPurpleCharge();
    player.stopRct(true);
    if(player.rangedPurple)effects.remove(player.rangedPurple.object);
    player.rangedPurple=null;
    player.machine.clear();
    player.blackPose=false;
    player.localPurplePose=0;
    player.dashActive=false;
    player.perfectDodgeTimer=0;
    player.perfectDodgeCounterUntil=0;
    player.warpChaseBonusUntil=0;
    player.autoGuardSlide=null;
    player.autoGuardEscapeChain=false;
    player.stun=0;
    player.position.y=0;
    player.actor.clearHitFeedback();
    player.knockback.set(0,0,0);
    player.disperseBlue();
    player.blue=null;
    for(const shot of player.reds) effects.remove(shot.object);
    player.reds.length=0;
    boss.slashes.length=0;
    boss.endgameArts.interruptBlood();
    if(boss.hard || this.phase===1){
      boss.endgameArts.windup=null;
      boss.endgameArts.shots.length=0;
      this.game.audio.stopSpaceSlashCharge();
      this.game.audio.stopPiercingBloodCharge();
    }
    boss.knockback.set(0,0,0);
    boss.stun=boss.ampTime=0;
    boss.clearGuard();
    boss.guardBreaking=false;
    boss.guardBreakAt=-Infinity;
    boss.voidStunUntil=0;
    boss.launchedUntil=-Infinity;
    boss.airborne=false;
    boss.airVel=0;
    boss.position.y=0;
    boss.actor.clearHitFeedback();
    boss.ampReadyAt=0;
    boss.setAmpVisual(false);
    boss.recover(.43);
    effects.hitStop=0;
  }

  faceOff() {
    const {player,boss}=this.game;
    const p=player.position, b=boss.position;
    const direction=planar(p,b);
    if(direction.lengthSq()<.01)direction.set(0,0,-1);
    const center=p.clone().lerp(b,.5);
    if(center.length()>12) center.setLength(12);
    const gap=Math.min(8,Math.max(3.2,p.distanceTo(b)))*.5;
    p.copy(center).addScaledVector(direction,-gap);
    b.copy(center).addScaledVector(direction,gap);
    face(player.object,b);
    face(boss.object,p);
    this.axis=direction;
  }

  open(round, mode, destination='clash', options={}) {
    const continuesVoid=this.state==='VOID_HIT' && mode==='sukuna' && destination==='clash';
    if(!continuesVoid)this.voidStunCount=0;
    this.directWasArmored=destination==='direct' && this.game.boss.armored;
    this.reactClash=Boolean(options.reactClash);
    this.perfectReact=Boolean(options.perfectReact);
    this.forcedCounter=Boolean(options.forcedCounter);
    this.round=round;
    this.mode=mode;
    this.destination=destination;
    this.maintenance=this.maintenanceMax;
    if(destination!=='shrine')this.game.player.burnoutTimer=0;
    this.guard=false;
    this.effects.guard(this.game.player.position,false,0);
    this.clearMoves();
    this.faceOff();
    this.game.audio.setReaction(false);
    this.game.audio.playDomainVo(mode);
    this.game.triggerHaptic('ultimate');
    if(round===2 && destination!=='shrine') this.say('反转内外条件，将结界压缩至极限！','tighten');
    else this.say(mode==='dual'?'两人同时结印。领域展开。':mode==='gojo'?'五条悟展开无量空处。':'宿傩展开伏魔御厨子。','opening');
    this.enter('OPENING');
  }

  react(round=1) {
    this.game.boss.cancelGuardCounter();
    this.game.player.stopRct(true);
    this.reactRound=round;
    this.enter('DOMAIN_REACT_WINDOW');
    this.game.audio.setReaction(true);
    this.game.audio.play('heart');
  }

  advanceRealtime(rawDt) {
    if(!this.reacting && this.state!=='OPENING')return;
    this.elapsed+=rawDt;
    if(this.reacting && this.reactionLeft<=1e-6)this.open(this.reactRound,'sukuna','shrine');
    else if(this.state==='OPENING' && this.elapsed>=DOMAIN_VO_CONFIG.cutsceneDuration) {
      if(this.destination==='shrine'){
        const {world,player,boss}=this.game;
        this.shrinePosition=world.domain.placeShrine(boss.position,this.axis);
        world.setEnvironmentTheme('malevolent_shrine');
        this.stamina=GUARD_MAX;
        this.guard=this.depleted=false;
        this.stormIn=this.steamIn=0;
        this.enter('SHRINE_OPEN');
        this.shrinePrompt();
      }else this.inside();
    }
  }

  inside() {
    const {world,player,boss}=this.game;
    world.domain.alignVoid(player.position,boss.position);
    world.setEnvironmentTheme('unlimited_void');
    const direct=this.destination==='direct';
    if(direct){
      this.enter('VOID_HIT');
      if(!this.directWasArmored && this.tryVoidStun())return;
    }
    this.enter('CLASH');
    if(this.round===2){
      this.maintenance=Math.max(0,this.maintenance-this.carryOverMaintainDamage);
      this.carryOverMaintainDamage=0;
    }
    this.scrapeIn=.29;
    this.foreshadow=false;
    boss.recover(.31);
    if(this.round===2){
      boss.ampTime=.30;
      boss.setAmpVisual(true);
    }
    if(this.reactClash){
      player.cooldowns.DASH=player.cooldowns.BLUE=player.cooldowns.RED=0;
      player.charges=2;
      player.recharge=0;
      if(this.perfectReact && this.round===1){
        boss.voidStunUntil=this.game.time+.85;
        boss.cancelGuardCounter();
        boss.clearGuard();
        boss.stun=0;
      }else{
        boss.stun=boss.stunLength=.50;
      }
      if(this.perfectReact && this.round===2){
        this.maintenance=Math.max(0,this.maintenance-Math.round(this.maintenanceMax*.15));
      }
    }
    if(this.perfectReact){
      this.game.triggerHaptic('break');
      this.say('完美对印！无量空处先手压制！','perfect-react');
    }
    else if(this.forcedCounter)this.say('在伏魔御厨子的斩击中强行反开结界——外壳承压加剧！','forced-counter');
    else if(this.round===2)this.say('反转内外条件，将结界压缩至极限！','tighten');
    else if(direct)this.say('信息过载未完全压制。宿傩展开结界反击。','direct-miss');
    else this.say('开放结界从外侧切割无量空处。','outer');
  }

  recordDamage(damage, canStun = true, overflow = 0) {
    if(this.tight)this.maintenance=Math.max(0,this.maintenance-damage);
    if(this.phase===1 && !this.game.practice && overflow>0){
      const cap=this.interRound ? .50 : this.inClash && this.round===1 && !this.completedRounds ? .35 : 0;
      if(cap)this.carryOverMaintainDamage=Math.min(this.maintenanceMax*cap,this.carryOverMaintainDamage+overflow);
    }
    if(canStun && this.inClash && damage>0)this.tryVoidStun();
    if(this.inClash)this.weakenFirstRound();
    else if(this.state==='SHRINE_OPEN')this.weakenFirstRound();
  }

  weakenFirstRound() {
    if(this.round!==1 || this.completedRounds || this.game.practice || this.game.boss.hp>this.firstRoundFloor)return;
    if(this.state==='SHRINE_OPEN'){
      this.elapsed=Math.max(this.elapsed,OPEN_SHRINE_TIME-1.8);
    }else if(this.state==='CLASH'){
      this.elapsed=Math.max(this.elapsed,this.until-1.2);
      if(!this.firstBreach){
        this.firstBreach=true;
        this.say('宿傩遭重创！领域结界剧烈崩塌！','heavy-breach');
      }
    }
  }

  resolveFirstBar() {
    const {boss,player}=this.game;
    if(this.phase!==1 || this.cinematic || player.hp<=0)return false;
    if(this.game.practice && boss.hp<=0){
      this.clearMoves();
      this.endDomains();
      return true;
    }
    if(this.tight && (boss.hp<=0 || this.maintenance<=0)){
      this.zero();
      return true;
    }
    if(this.state==='SHRINE_OPEN' && this.round===2 && boss.hp<=0){
      this.completeRound();
      this.seal(true);
      return true;
    }
    return false;
  }

  tryVoidStun() {
    const {boss,player,difficulty,time,finale}=this.game;
    if(this.phase!==1 || !this.inUnlimitedVoid || finale.cinematic || player.hp<=0 || boss.hp<=0 || boss.armored
      || this.voidStunCount>=VOID_STUN_LIMIT || time+1e-6<this.voidStunReadyAt)return false;
    // Space out failed rolls too, so multihit combos cannot roll every hit.
    this.voidStunReadyAt=time+VOID_STUN_COOLDOWN;
    if(Math.random()>=difficulty.voidStunChance)return false;
    this.voidStunCount++;
    boss.voidStunUntil=time+difficulty.voidStunDuration;
    boss.cancelGuardCounter();
    boss.clearGuard();
    this.say('无量空处命中。宿傩短暂定身。','void-stun');
    return true;
  }

  shrinePrompt() {
    this.say(key => {
      const defense=`长按 ${key('simpleDomain')} 防御`;
      if(this.burned)return `伏魔御厨子展开。按 ${key('brainReset')} 提前修复，或${defense}撑到领域结束。`;
      return `伏魔御厨子展开。${defense}，或按 ${key('domain')} 反开领域。`;
    },'shrine-open');
  }

  completeRound() {
    while(this.completedRounds < this.round){
      this.completedRounds++;
      this.game.boss.turn();
    }
  }

  ready(event) {
    this.enter('READY');
    this.say(key => `术式已恢复。${key('domain')} 先手展开缩壳结界。`,event);
  }

  shatter() {
    const {world,player,boss,audio,camera}=this.game;
    const away=planar(player.position,boss.position);
    if(away.lengthSq()<.01)away.copy(this.axis);
    this.clearMoves();
    this.shrinePosition=world.domain.placeShrine(boss.position,away);
    world.setEnvironmentTheme('malevolent_shrine');
    this.effects.shatter();
    this.effects.slashStorm(player.position,29);
    this.completeRound();
    player.burnoutTimer=BURNOUT_TIME;
    this.stamina=GUARD_MAX;
    this.guard=this.depleted=false;
    this.stormIn=.03;
    this.steamIn=0;
    this.enter('REVEAL');
    audio.play('shatter');
    this.game.triggerHaptic('ultimate');
    camera.impact(.28);
    this.say('外壳碎裂。伏魔御厨子的斩击落下。','shatter');
  }

  guarded(dt) {
    const {player,audio}=this.game;
    const held=this.game.isHeld('simpleDomain');
    if(!held)this.depleted=false;
    const active=held && !this.depleted && this.stamina>0;
    if(active){
      if(!this.guard){
        player.machine.clear();
        player.knockback.set(0,0,0);
        audio.play('guard');
      }
      this.stamina=Math.max(0,this.stamina-dt);
      if(this.stamina<=1e-6)this.depleted=true;
    }else if(!held)this.stamina=Math.min(GUARD_MAX,this.stamina+dt*.62);
    this.guard=active;
    this.effects.guard(player.position,active,this.elapsed);
    if(!active)player.applyDamage(this.game.difficulty.shrineDps*dt);
    this.steamIn-=dt;
    if(this.steamIn<=0){
      this.effects.vapor(player.position.clone().setY(.82));
      this.steamIn=.25;
    }
  }

  repair() {
    if(!this.canRepair || (this.game.debugInvincible && this.brainDamage>=3))return;
    const {player,effects,audio}=this.game;
    this.guard=false;
    this.effects.guard(player.position,false,0);
    effects.neuralFlash=.15;
    audio.play('heart');
    if(this.brainDamage>=3){
      this.failure='脑损伤 · 败北';
      player.applyDamage(player.hp);
      this.say('大脑已经无法再次修复。','brain-fail');
      return;
    }
    this.brainDamage++;
    player.applyDamage(this.game.difficulty.repairHp);
    player.burnoutTimer=0;
    player.cooldowns.DASH=player.cooldowns.BLUE=player.cooldowns.RED=0;
    player.charges=2;
    player.recharge=0;
    player.stun=0;
    player.position.y=0;
    player.actor.clearHitFeedback();
    player.knockback.set(0,0,0);
    if(this.state==='SHRINE_OPEN')this.shrinePrompt();
    else this.ready('repair');
  }

  zero() {
    if(this.phase===2||['ZERO','BREAK','SEAL'].includes(this.state))return;
    const {world,player,boss,audio}=this.game;
    this.guard=false;
    this.effects.guard(player.position,false,0);
    player.burnoutTimer=0;
    this.round=2;
    this.completeRound();
    this.maintenance=0;
    this.clearMoves();
    this.game.effects.clearTransient();
    audio.stopDomainVo();
    audio.setReaction(false);
    if(world.theme!=='unlimited_void'){
      this.faceOff();
      world.domain.alignVoid(player.position,boss.position);
      world.setEnvironmentTheme('unlimited_void');
    }
    world.domain.crack(.48);
    this.enter('ZERO');
    if(player.actor.rig)player.actor.update(.12,'domain_sign',.92);
    if(boss.actor.rig)boss.actor.update(.12,'hit_react',.25);
    audio.play('heart');
    audio.playDomainShatter(true);
    this.game.triggerHaptic('ultimate');
    this.say('宿傩的术式修复慢了 0.01 秒，无量空处命中！','zero');
  }

  breakShadow() {
    const {boss,world,camera,audio}=this.game;
    this.effects.shadowBreak(boss.wheel.group,boss.position,world.camera);
    world.domain.crack(1);
    camera.impact(.38);
    audio.play('wheel-break');
    audio.playDomainShatter();
    this.game.triggerHaptic('ultimate');
    this.enter('BREAK');
  }

  seal(shrine = false) {
    const {world,player,boss,audio,camera}=this.game;
    this.sealFromShrine=Boolean(shrine);
    if(shrine){
      this.guard=false;
      this.effects.guard(player.position,false,0);
      this.clearMoves();
    }
    world.setEnvironmentTheme('shinjuku');
    this.enter('SEAL');
    this.game.portraits.capture(player.actor,boss.actor,{shrine:this.sealFromShrine});
    audio.play('heart');
    camera.impact(.11);
    this.say(shrine?'连续展开领域，双方大脑均达极限——领域封禁！':'大脑已达极限——双方均无法再次展开领域！','seal');
  }

  endDomains(forceFinale = false) {
    if(this.phase===2&&!forceFinale)return;
    const {boss,finale,difficulty,debugInvincible}=this.game;
    this.phase=2;
    this.phaseTwoAt=this.game.time;
    this.enter('SEALED');
    boss.wheel.group.visible=true;
    boss.recover(.42);
    boss.phaseBar=2;
    boss.maxHP=difficulty.sukunaPhase2Hp;
    boss.hp=forceFinale && !debugInvincible ? finale.threshold : boss.maxHP;
    if(!forceFinale){
      this.say('领域封禁。宿傩以反转术式重整态势。','sealed-recovery');
    }
    finale.checkThreshold(forceFinale);
  }

  pressG() {
    if(this.state==='BEFORE'){
      const exposed=this.bossExposed;
      this.open(1,exposed?'gojo':'dual',exposed?'direct':'clash');
    }
    else if(this.reacting){
      this.open(this.reactRound,'dual','clash',{reactClash:true,perfectReact:this.elapsed<=PERFECT_REACT_WINDOW+1e-6});
    }
    else if(this.state==='SHRINE_OPEN' && this.canOpen)this.open(this.round,'gojo','clash',{forcedCounter:true});
    else if(this.state==='READY')this.open(2,'gojo');
    else if(this.phase===2)this.say('双方均无法再次展开领域。','sealed');
  }

  advance() {
    if(this.state==='BEFORE')this.react();
    else if(this.state==='CLASH')this.shatter();
    else if(this.reacting||this.state==='READY'||this.state==='SHRINE_OPEN')this.pressG();
  }

  tick(dt) {
    const {player,boss,world,audio}=this.game;
    if(this.resolveFirstBar())return;
    if(!this.reacting && this.state!=='OPENING')this.elapsed+=dt;
    const needsSecondRound=!this.game.practice && this.interRound && boss.hp<=this.interRoundFloor && player.hp>0;
    if(needsSecondRound && !this.reacting) {
      this.floorWait+=dt;
      if(this.floorWait>=FLOOR_REOPEN_DELAY-1e-6){
        this.floorWait=0;
        this.react(2);
        return;
      }
    }else this.floorWait=0;
    switch(this.state){
      case 'BEFORE':
        this.engagement+=dt;
        if(!this.game.practice && player.hp>0 && ((!this.bossExposed && (this.engagement>=12-1e-6 || boss.hp<=boss.maxHP*.68))
          || boss.hp<=this.firstRoundFloor)) this.react();
        break;
      case 'VOID_HIT':
        if(boss.voidStunLeft<=1e-6)this.open(this.round,'sukuna');
        break;
      case 'CLASH':
        this.weakenFirstRound();
        if(this.elapsed>=this.until-1e-6){this.shatter();break;}
        world.domain.crack(this.elapsed/this.until);
        this.scrapeIn-=dt;
        if(this.scrapeIn<=0){
          this.scrapeIn=.16+Math.random()*.13;
          audio.playShrineSlash(true);
        }
        if(!this.foreshadow && this.elapsed>=this.until*.68){
          audio.play('wheel-echo');
          this.foreshadow=true;
        }
        break;
      case 'REVEAL':
        if(this.elapsed>=REVEAL_TIME-1e-6){
          this.enter('BURNOUT');
          boss.recover(.60);
          this.say(key => `术式熔断。长按 ${key('simpleDomain')} 展开简易领域，或按 ${key('brainReset')} 提前修复。`,'burnout');
        }
        break;
      case 'SHRINE_OPEN':
        this.weakenFirstRound();
        if(this.shrineTimeLeft<=1e-6){
          this.completeRound();
          this.guard=false;
          this.effects.guard(player.position,false,0);
          if(this.burned)this.enter('BURNOUT');
          else this.ready('shrine-end');
        }else this.guarded(dt);
        break;
      case 'BURNOUT':
        if(this.burned)this.guarded(dt);
        else {
          this.guard=false;
          this.effects.guard(player.position,false,0);
          this.ready('natural-repair');
        }
        break;
      case 'READY': if(!needsSecondRound && !this.game.practice && !this.bossExposed && player.hp>0 && this.elapsed>=SHRINK_REACT_DELAY-1e-6)this.react(2); break;
      case 'ZERO': if(this.elapsed>=ZERO_TIME-1e-6)this.breakShadow(); break;
      case 'BREAK': if(this.elapsed>=.35-1e-6)this.seal(); break;
      case 'SEAL': if(this.elapsed>=SEAL_TIME-1e-6)this.endDomains(); break;
    }
    if(this.guardAvailable||this.state==='READY'){
      this.stormIn-=dt;
      if(this.stormIn<=0){
        this.stormIn=this.guardAvailable ? .16 : .24;
        this.effects.slashStorm(player.position,this.guardAvailable?22:12);
        if(this.guardAvailable&&!this.guard)audio.playShrineSlash(false);
      }
    }
  }

  pose(dt) {
    const {player,boss}=this.game;
    if(this.state==='OPENING'){
      const progress=Math.min(1,.22+this.elapsed/DOMAIN_VO_CONFIG.cutsceneDuration*.88);
      if(this.mode!=='sukuna')player.actor.update(dt*.23,'domain_sign',progress);
      if(this.mode!=='gojo')boss.actor.update(dt*.23,'domain_sign',progress);
    } else if(this.state==='ZERO'){
      if(!player.actor.rig)player.actor.update(dt*.08,'domain_sign',.92);
      if(!boss.actor.rig)boss.actor.update(dt*.08,'hit_react',.22+this.elapsed*.08);
    } else if(this.state==='REVEAL'){
      player.actor.update(dt,'hit_react',.29);
      boss.actor.update(dt,'domain_sign',.81);
    }
  }

  shot(player,boss) {
    const finale=this.game.finale.shot();
    if(finale)return finale;
    if((!this.cinematic && !this.reacting) || this.state==='SEAL')return null;
    const direction=planar(player,boss);
    if(direction.lengthSq()<.01)direction.set(0,0,-1);
    const side=new Vector3(-direction.z,0,direction.x);
    const center=player.clone().lerp(boss,.5);
    if(this.reacting)return {
      position:boss.clone().addScaledVector(direction,-4.8).addScaledVector(side,1.45).setY(1.95),
      look:boss.clone().setY(1.32),fov:47,
    };
    if(this.state==='OPENING')return {
      position:center.clone().addScaledVector(side,7.2-Math.min(1,this.elapsed)*.48).addScaledVector(direction,-1.05).setY(2.10),
      look:center.setY(2.10),fov:48,
    };
    if(this.state==='REVEAL'){
      const axis=planar(center,this.shrinePosition);
      return {position:center.clone().addScaledVector(axis,-9.4).addScaledVector(side,2.5).setY(1.68),
        look:this.shrinePosition.clone().setY(5.35),fov:60};
    }
    if(this.state==='ZERO'||this.state==='BREAK')return {
      position:boss.clone().addScaledVector(direction,-2.78).addScaledVector(side,.68).setY(1.58),
      look:boss.clone().setY(1.48),fov:34,
    };
    return null;
  }
}
