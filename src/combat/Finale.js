import { MathUtils, Vector3 } from 'three';
import { face, flatDistance, lateral, planar, up } from './CombatMath.js';
import { FinaleEffects } from '../vfx/FinaleEffects.js';

const BLOOD_CUES=[1.35,4.15];
const VERSE_CUES=[.545,.615,.685,.823];
const CHARGE_TIME=.65;
const FLIGHT_TIME=.70;
const COLLISION=CHARGE_TIME+FLIGHT_TIME;
const INCANTATION_CUES=[0,.24,.50];
const INCANTATION_HIDE=1.18;
const NARRATED_SILENCE=.22;
const NARRATED_IMPACTS=[0,.055,.11];
const SHORT_IMPACTS=[.47,.525,.58];
const SHORT_EXPLOSION=.70;
const EXPLOSION=1.15;
const OVEREXPOSURE=1.75;
const AFTERMATH=3.60;
const FREEZE=4.80;

export class Finale {
  constructor(game){
    this.game=game;
    this.effects=new FinaleEffects(game.world,game.effects.debris);
    this.reset();
  }

  reset(){
    this.game.boss.clearFinaleGaze();
    this.effects.reset();
    this.state='IDLE';
    this.elapsed=this.stormAge=this.combatChantTime=0;
    this.thresholdHoldTime=this.chantBoost=this.chantBoostMax=this.chantBoostFlash=this.chantPenalty=0;
    this.duration=6.5;
    this.realizeDuration=0;
    this.bloodCue=this.verseCue=this.incantationCue=this.impactFrames=0;
    this.scorched=this.collided=this.exploded=this.silenced=this.closeup=this.redFired=false;
    this.breaksGuard=false;
  }

  get wantsSkyBlue(){return this.state==='CLIMAX_41S';}
  get threshold(){return Math.round(this.game.difficulty.sukunaPhase2Hp * this.game.difficulty.finaleHpRatio);}
  get executing(){return ['CLIMAX_41S','CHANT','READY'].includes(this.state);}
  get canDetonate(){return this.state==='READY';}
  get cinematic(){return this.state==='DESTRUCTION';}
  get victory(){return this.state==='VICTORY';}
  get hasStorm(){return ['CHANT','READY','DESTRUCTION'].includes(this.state);}
  get progress(){return Math.min(1,this.elapsed/this.duration);}
  get incantationVisible(){return this.cinematic && !this.collided && this.elapsed < INCANTATION_HIDE;}
  get collisionAt(){return COLLISION;}
  get silenceAt(){return this.collisionAt+this.realizeDuration;}
  get explosionAt(){return this.realizeDuration?this.silenceAt+NARRATED_SILENCE+.03:COLLISION+SHORT_EXPLOSION;}
  get expansionAge(){return this.elapsed-this.explosionAt;}
  get voiceProgress(){return this.realizeDuration?MathUtils.clamp((this.elapsed-this.collisionAt)/this.realizeDuration,0,1):0;}
  get gazeTarget(){return this.effects.singularity?.getWorldPosition(new Vector3()) ?? this.point;}
  get realizationCaption(){
    if(!this.cinematic||!this.collided||!this.realizeDuration||this.silenced)return '';
    return this.closeup?'宿傩明白，自己再也没有任何机会阻止「茈」的诞生。':'此刻，苍赫在宿傩眼前完成了交叠……';
  }
  get shake(){return this.exploded&&this.cinematic?2.1*(1-MathUtils.smoothstep(this.expansionAge,0,1.4))**1.5:0;}
  get whiteout(){
    const start=OVEREXPOSURE-EXPLOSION;
    if(!this.cinematic||this.expansionAge<start)return 0;
    return 1-MathUtils.smoothstep(this.expansionAge,start+.38,start+.38+.85);
  }
  get impact(){
    const time=this.realizeDuration?this.elapsed-this.silenceAt:this.elapsed-COLLISION;
    const cues=this.realizeDuration?NARRATED_IMPACTS:SHORT_IMPACTS;
    if(!this.cinematic||time<cues[0]||this.exploded)return 0;
    return time+1e-6>=cues[this.impactFrames]?1:2;
  }

  chant(point){
    this.point=point.clone();
    this.duration=Math.max(6.2,this.game.audio.getPurpleChantDuration());
    this.state='CHANT';
    this.elapsed=this.stormAge=this.combatChantTime=0;
    this.chantPenalty=0;
    this.chantBoost=this.chantBoostFlash=0;
    this.chantBoostMax=this.duration*(this.game.boss.hard ? .25 : .35);
    this.bloodCue=this.verseCue=0;
    this.effects.start(point);
    this.game.audio.playPurpleChantVoice();
  }

  advanceChant(rawDt){
    if(this.state!=='CHANT')return;
    const {audio,player}=this.game;
    const voiced=audio.getPurpleChantElapsed();
    this.elapsed=Math.min(this.duration,voiced==null?this.elapsed+rawDt:Math.max(this.elapsed,voiced-this.chantPenalty+this.chantBoost));
    while(this.progress>=VERSE_CUES[this.verseCue]){
      this.verseCue++;
      audio.play('chant-accent');
    }
    if(this.elapsed>=this.duration){
      this.state='READY';
      player.cooldowns.RED=0;
    }
  }

  disruptChant(){
    if(this.state!=='CHANT')return;
    const setback=Math.min(this.elapsed,this.duration*.15);
    this.chantPenalty+=setback;
    this.elapsed-=setback;
  }

  accelerateChant(damage,source){
    if(this.state!=='CHANT'||source==='bluePressure'||damage<=0)return;
    const gain=Math.min(.45,damage*.0022,this.chantBoostMax-this.chantBoost);
    if(gain<=0)return;
    this.chantBoost+=gain;
    const voiced=this.game.audio.getPurpleChantElapsed();
    const clock=voiced==null ? this.elapsed+gain : voiced-this.chantPenalty+this.chantBoost;
    this.elapsed=Math.min(this.duration,Math.max(this.elapsed,clock));
    this.chantBoostFlash=.25;
  }

  fire(){
    if(!this.canDetonate || this.game.debugInvincible)return;
    const {game}=this;
    this.breaksGuard=game.boss.guarding;
    this.state='DESTRUCTION';
    this.elapsed=0;
    this.redFired=false;
    this.incantationCue=0;
    this.realizeDuration=game.audio.getSukunaRealizeDuration();
    this.direction=planar(game.player.position,game.boss.position);
    if(this.direction.lengthSq()<.01)this.direction.set(0,0,-1);
    this.side=lateral(this.direction);
    game.keys.clear();
    game.domain.clearMoves();
    game.effects.clearTransient();
    const skyDist=flatDistance(game.player.position,this.point);
    if(skyDist<2.4){
      const forward=skyDist>.15?planar(game.player.position,this.point):this.direction;
      this.point.set(game.player.position.x+forward.x*3.6,this.point.y,game.player.position.z+forward.z*3.6);
      this.effects.moveBlue(this.point);
    }
    this.skyDir=planar(game.player.position,this.point);
    if(this.skyDir.lengthSq()<.01)this.skyDir.copy(this.direction);
    this.skySide=lateral(this.skyDir);
    face(game.player.object,this.point);
    game.player.actor.update(.016,'idle');
    game.player.actor.aimSkyRed(this.point,.22,0);
    this.effects.beginCharge(game.player.actor.hand('R',-.42));
    game.camera.initial=true;
    game.audio.stopPurpleChantVoice();
    if(this.realizeDuration)game.audio.holdClimaxMusic();
    game.audio.play('chant-accent');
    this.incantationCue=1;
  }

  checkThreshold(force = false,dt = 0){
    const {game}=this;
    if(this.state!=='IDLE'||game.domain.phase!==2)return;
    if(!force&&game.boss.hp>this.threshold){
      this.thresholdHoldTime=0;
      return;
    }
    this.thresholdHoldTime+=dt;
    if(!force&&!game.practice&&game.difficulty.phaseTwoMinimum&&!game.boss.endgameArts.spaceFired&&this.thresholdHoldTime<5-1e-6)return;
    game.player.stopRct(true);
    game.boss.cancelGuardCounter();
    game.boss.clearGuard();
    this.state='CLIMAX_41S';
    game.player.cooldowns.BLUE=0;
    game.announce(key => `终局。按 ${key('blue')} 部署高空「苍」。`,'domain-climax');
  }

  update(dt){
    const {game}=this;
    this.checkThreshold(false,dt);
    this.chantBoostFlash=Math.max(0,this.chantBoostFlash-dt);
    if(this.state==='CHANT'||this.state==='READY'){
      if(this.state==='CHANT'){
        this.combatChantTime+=dt;
        while(this.combatChantTime>=BLOOD_CUES[this.bloodCue]){
          this.bloodCue++;
          if(!game.practice)game.boss.endgameArts.queueBlood();
        }
      }
      this.stormAge+=dt;
      this.effects.storm(this.stormAge);
    }else if(this.cinematic)this.direct(dt);
  }

  direct(dt){
    const {game}=this;
    this.elapsed+=dt;
    while(this.incantationCue<INCANTATION_CUES.length && this.elapsed+1e-6>=INCANTATION_CUES[this.incantationCue]){
      game.audio.play('chant-accent');
      this.incantationCue++;
    }
    if(this.elapsed<CHARGE_TIME-1e-6){
      const chargeT=MathUtils.clamp(this.elapsed/CHARGE_TIME,0,1);
      this.stormAge+=dt;
      this.effects.storm(this.stormAge);
      face(game.player.object,this.point);
      game.player.actor.update(dt,'idle');
      game.player.actor.aimSkyRed(this.point,MathUtils.smoothstep(chargeT,0,.44),0);
      this.effects.updateCharge(game.player.actor.hand('R',-.42),chargeT);
      return;
    }
    if(this.elapsed<this.collisionAt-1e-6){
      if(!this.redFired){
        this.redFired=true;
        game.camera.initial=true;
        face(game.player.object,this.point);
        game.player.actor.update(dt,'idle');
        game.player.actor.aimSkyRed(this.point,1,0);
        this.effects.launch(game.player.actor.hand('R',-.42),this.realizeDuration>0);
        game.audio.playRedFire({ finale: true });
        game.triggerHaptic('heavy');
        game.camera.impact(.20);
        game.effects.colorSplit(.016);
        game.effects.speedBurst(.72);
      }
      const flightT=MathUtils.clamp((this.elapsed-CHARGE_TIME)/FLIGHT_TIME,0,1);
      const recoil=Math.exp(-flightT*7.5)*Math.sin(Math.min(1,flightT*4.2)*Math.PI);
      this.stormAge+=dt;
      this.effects.storm(this.stormAge);
      this.effects.chase(flightT);
      game.player.actor.update(dt,'idle');
      game.player.actor.aimSkyRed(this.point,1,recoil);
      return;
    }
    if(!this.collided){
      this.collided=true;
      game.camera.initial=true;
      game.camera.impact(.18);
      if(this.realizeDuration){
        this.elapsed=this.collisionAt;
        if(!game.audio.playSukunaRealizeVoice()){
          this.realizeDuration=0;
          this.elapsed=COLLISION;
        }
      }
      if(!this.realizeDuration)game.audio.triggerSingularitySilence(.24);
    }
    if(game.player.actor.rig && !this.exploded){
      const progress=(this.elapsed-this.collisionAt)/(this.explosionAt-this.collisionAt);
      game.player.actor.update(dt,'cast_purple',Math.max(0,Math.min(.95,progress)));
    }
    if(this.realizeDuration&&!this.silenced){
      const voiceTime=Math.min(this.realizeDuration,game.audio.getSukunaRealizeElapsed()??this.elapsed-this.collisionAt);
      this.elapsed=this.collisionAt+voiceTime;
      const progress=this.voiceProgress;
      const closeup=progress>=.45;
      if(closeup&&!this.closeup)game.camera.initial=true;
      this.closeup=closeup;
      const collapse=closeup?.48+.52*MathUtils.smoothstep(progress,.45,1):.48*progress/.45;
      this.stormAge+=dt;
      this.effects.storm(this.stormAge,collapse);
      this.effects.converge(collapse,voiceTime);
      game.boss.lookAtFinale(this.gazeTarget,dt,MathUtils.smoothstep(progress,.45,.76),closeup);
      if(voiceTime>=this.realizeDuration){
        this.silenced=true;
        game.audio.stopSukunaRealizeVoice();
        game.audio.triggerSingularitySilence(NARRATED_SILENCE);
      }
      return;
    }
    if(this.elapsed>=this.explosionAt && this.impactFrames<SHORT_IMPACTS.length)this.elapsed=this.explosionAt-.001;
    const age=this.expansionAge;
    if(age<0){
      if(this.realizeDuration)return;
      const collapse=MathUtils.clamp((this.elapsed-COLLISION)/SHORT_IMPACTS[0],0,1);
      this.stormAge+=dt;
      this.effects.storm(this.stormAge,collapse);
      this.effects.converge(collapse);
      game.boss.lookAtFinale(this.gazeTarget,dt,collapse);
      return;
    }
    if(!this.exploded){
      this.exploded=true;
      game.camera.snapFov=true;
      game.audio.playUnlimitedPurpleBoom();
      game.triggerHaptic('ultimate');
      this.effects.explode();
      if(this.breaksGuard)game.boss.breakGuard();
    }
    if(this.breaksGuard && game.boss.guardBreaking)game.boss.updateFighter(dt);
    this.effects.expansion(age);
    if(age>=OVEREXPOSURE-EXPLOSION&&!this.scorched){
      this.scorched=true;
      const {boss,world}=game;
      boss.hp=0;
      boss.wheel.group.visible=false;
      boss.layDefeated();
      world.scorch(this.point,boss.position);
    }
    if(this.scorched){
      game.world.arena.scorched.update(age-(OVEREXPOSURE-EXPLOSION),game.world.renderer.domElement.height);
      game.player.actor.update(dt*.32,'idle');
    }
    if(age>=FREEZE-EXPLOSION){
      this.elapsed=FREEZE+(this.explosionAt-EXPLOSION);
      this.state='VICTORY';
      this.effects.reset();
      game.finish(true);
    }
  }

  afterRender(){
    if(this.impact===1)this.impactFrames++;
  }

  shot(){
    if(!this.cinematic&&!this.victory)return null;
    const {point,direction,side}=this;
    const skyDir=this.skyDir??direction;
    const skySide=this.skySide??side;
    const t=this.expansionAge+EXPLOSION;
    const p=this.game.player.position;
    if(!this.collided){
      if(!this.redFired){
        const chargeT=MathUtils.clamp(this.elapsed/CHARGE_TIME,0,1);
        const position=p.clone()
          .addScaledVector(skyDir,MathUtils.lerp(2.45,2.15,chargeT))
          .addScaledVector(skySide,MathUtils.lerp(1.85,1.58,chargeT))
          .setY(MathUtils.lerp(1.18,1.08,chargeT));
        const look=p.clone()
          .addScaledVector(skyDir,.28)
          .addScaledVector(skySide,-.05)
          .setY(MathUtils.lerp(1.58,1.88,chargeT));
        return {position,look,fov:MathUtils.lerp(48,43,chargeT)};
      }
      const flightT=MathUtils.clamp((this.elapsed-CHARGE_TIME)/FLIGHT_TIME,0,1);
      const ease=MathUtils.smoothstep(flightT,0,1);
      const redPos=this.effects.red?.position ?? point;
      const anchor=p.clone().lerp(point,.22*ease);
      const position=anchor
        .addScaledVector(skyDir,MathUtils.lerp(-2.35,-3.35,ease))
        .addScaledVector(skySide,MathUtils.lerp(2.25,2.95,ease))
        .setY(MathUtils.lerp(1.18,2.65,ease));
      const look=redPos.clone().lerp(point,MathUtils.smoothstep(flightT,.38,1));
      return {position,look,fov:MathUtils.lerp(49,57,ease)};
    }
    if(!this.exploded&&this.closeup){
      const {boss,world}=this.game;
      const target=this.gazeTarget;
      const forward=target.clone().sub(boss.position).setY(0);
      const distance=forward.length();
      if(distance>.25)forward.divideScalar(distance);
      else forward.set(Math.sin(boss.object.rotation.y),0,Math.cos(boss.object.rotation.y));
      const face=boss.finaleHeadPosition(.09);
      const angle=MathUtils.degToRad(40);
      const position=boss.position.clone().addScaledVector(forward.applyAxisAngle(up,angle),Math.max(1.58,distance*.40)).setY(face.y-.32);
      const towardFace=face.sub(position).normalize();
      const towardSky=target.clone().sub(position).normalize();
      const view=towardFace.clone().lerp(towardSky,.47).normalize();
      const right=view.clone().cross(up).normalize();
      const viewUp=right.clone().cross(view);
      const aspect=world.camera.aspect;
      const extent=Math.max(...[towardFace,towardSky].map(ray=>
        Math.max(Math.abs(ray.dot(right))/aspect,Math.abs(ray.dot(viewUp)))/ray.dot(view)));
      const fov=MathUtils.clamp(MathUtils.radToDeg(2*Math.atan(extent/.83)),58,112);
      return {position,look:position.clone().add(view),fov};
    }
    if(!this.exploded)return {
      position:point.clone().addScaledVector(skyDir,-4.6).addScaledVector(skySide,2.1).setY(5.35),
      look:point.clone(),fov:46,
    };
    if(t<3.11)return {
      position:point.clone().addScaledVector(direction,-24).addScaledVector(side,18).setY(23.5),
      look:point.clone().setY(4.85),fov:72,
    };
    const progress=MathUtils.smoothstep(t,3.11,FREEZE);
    const focus=p.clone().lerp(this.game.boss.position,.29).setY(.75);
    const height=MathUtils.lerp(9.6,4.8,progress);
    const angle=.65+progress*.58;
    const distance=MathUtils.lerp(13.2,8.25,progress);
    const position=focus.clone().addScaledVector(direction,-Math.cos(angle)*distance).addScaledVector(side,Math.sin(angle)*distance).setY(height);
    const look=focus.clone().addScaledVector(direction,.56).setY(MathUtils.lerp(.80,1.14,MathUtils.smoothstep(t,AFTERMATH,FREEZE)));
    return {position,look,fov:MathUtils.lerp(56,48,progress)};
  }
}
