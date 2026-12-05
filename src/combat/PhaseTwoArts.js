import { Mesh, Vector3 } from 'three';
import { circleIntersection, planar } from './CombatMath.js';
import { luminous, ribbon, up } from '../vfx/EffectGeometry.js';

// These attacks have their own clock and never replace a rush, volley or AI decision.
const SPACE={name:'space',speed:95,range:43,radius:.83,damage:260,color:0xe9f6ff};
const BLOOD={name:'blood',wind:.43,speed:70,range:37,radius:.58,damage:80,color:0xe61938};

export class PhaseTwoArts {
  constructor(boss){
    this.boss=boss;
    this.reset();
  }

  reset(){
    this.boss?.game?.audio?.stopSpaceSlashCharge();
    this.boss?.game?.audio?.stopPiercingBloodCharge();
    this.bloodQueued=0;
    this.spaceUsed=false;
    this.spaceFired=false;
    this.spaceReadyAt=0;
    this.breakoutAirTime=0;
    this.windup=null;
    this.shots=[];
  }

  queueBlood(){this.bloodQueued++;}

  get chantingBlood(){return this.windup?.chant===true;}
  get breakoutCasting(){return this.windup?.breakout===true;}

  interruptBlood(){
    if(!this.chantingBlood)return;
    this.boss.game.audio.stopPiercingBloodCharge();
    this.boss.game.effects.remove(this.windup.effect);
    this.windup=null;
  }

  forceSpaceSlash(){
    if(this.boss.game.domain.phase===2)this.spaceUsed=true;
    this.begin(SPACE);
  }

  begin(attack, breakout=false){
    const {boss}=this;
    const {player,effects,audio,finale}=boss.game;
    boss.cancelGuardCounter();
    boss.clearGuard();
    const wind=attack===SPACE?boss.game.difficulty.spaceWindup:attack.wind;
    const chant=attack===BLOOD&&finale.state==='CHANT';
    if(chant)boss.recover(0);
    this.windup={attack,chant,breakout,duration:wind,remaining:wind,direction:planar(boss.position,player.position)};
    if(this.windup.direction.lengthSq()<.01)this.windup.direction.set(0,0,1).applyEuler(boss.object.rotation);
    const point=boss.actor.hand();
    this.windup.effect=effects.charge(point,attack.color,wind,.32,()=>boss.actor.hand());
    if(attack===SPACE)audio.playSpaceSlashCharge(wind);
    else audio.playPiercingBloodCharge();
    boss.game.announce(breakout?'绝命突围。宿傩正在咏唱空间斩！':attack===SPACE?'魔虚罗四转。宿傩开始咏唱。':'四十一秒。宿傩将血液压缩于指尖。',`domain-${attack.name}`);
  }

  counterBlood(){
    const {boss}=this;
    const blue=boss.game.player.floatingBlue;
    if(!blue || blue.sky)return;
    const direction=blue.point.clone().sub(boss.position.clone().setY(1.18)).normalize();
    this.fire(BLOOD,direction,false,blue);
  }

  fire(attack,direction,chant=false,blue=null){
    const {boss}=this, {audio,camera,time}=boss.game;
    const point=boss.position.clone().setY(1.18).addScaledVector(direction,.42);
    this.shots.push({attack,direction,point,chant,blue,distance:0});
    if(attack===SPACE)audio.playSpaceSlashFire();
    else audio.playPiercingBloodFire();
    camera.impact(attack===SPACE?.19:.10);
    if(attack===SPACE&&boss.game.domain.phase===2){
      this.spaceFired=true;
      this.spaceReadyAt=time+(boss.game.difficulty.spaceCooldown ?? 0);
    }
  }

  update(dt){
    const {boss}=this, g=boss.game;
    if(boss.hp<=0||g.player.hp<=0)return;
    if(g.domain.phase!==2&&!this.windup&&!this.shots.length)return;
    const breakout=!g.practice&&g.domain.phase===2&&g.difficulty.phaseTwoMinimum&&!this.spaceFired&&boss.hp<=g.finale.threshold;
    if(breakout){
      boss.advanceAdaptation(dt*45,true);
      const inAir=boss.airborne||boss.position.y>.05;
      this.breakoutAirTime=inAir ? this.breakoutAirTime+dt : 0;
      if(boss.turns>=4&&!this.windup&&(!inAir||this.breakoutAirTime>=.6-1e-6)){
        boss.position.y=boss.airVel=0;
        boss.airborne=false;
        boss.launchedUntil=-Infinity;
        boss.knockback.set(0,0,0);
        boss.stun=boss.voidStunUntil=0;
        boss.guardBreaking=false;
        boss.guardBreakAt=-Infinity;
        boss.ampTime=0;
        boss.setAmpVisual(false);
        boss.recover(.3);
        boss.poiseUntil=Math.max(boss.poiseUntil,g.time+g.difficulty.spaceWindup+.3);
        this.spaceUsed=true;
        this.begin(SPACE,true);
      }
    }else if(!g.practice&&g.domain.phase===2&&!this.windup&&!boss.stun&&boss.voidStunLeft<=1e-6
      &&!boss.recoveringFromFollowup&&!boss.guardBreaking&&!boss.guardCountering){
      if(this.bloodQueued>0){
        this.bloodQueued--;
        this.begin(BLOOD);
      }else if((g.difficulty.spaceCooldown?g.time>=this.spaceReadyAt:!this.spaceUsed)&&boss.turns>=4&&!boss.amplified){
        this.spaceUsed=true;
        this.begin(SPACE);
      }
    }
    if(this.windup && (this.windup.remaining-=dt)<=1e-6){
      const {attack,direction,chant}=this.windup;
      this.fire(attack,direction,chant);
      this.windup=null;
    }
    for(let i=this.shots.length-1;i>=0;i--){
      const shot=this.shots[i], {attack,direction,point}=shot;
      const travel=attack.speed*dt;
      const to=point.clone().addScaledVector(direction,travel);
      const {player,effects}=g;
      const chantHit=shot.chant&&g.finale.state==='CHANT';
      const blocked=attack===BLOOD&&player.infinityActive&&!chantHit;
      const target=shot.blue ? player.floatingBlue===shot.blue&&shot.blue.point : player.position.clone().setY(1.18);
      const hit=target?circleIntersection(point,to,target,blocked&&!shot.blue?1.15:attack.radius):Infinity;
      const contact=Number.isFinite(hit)&&(shot.blue||!player.invulnerable);
      if (Number.isFinite(hit) && !shot.blue && player.invulnerable) {
        player.triggerPerfectDodge(point.clone().lerp(to, hit), blocked ? 'slash' : 'art');
      }
      if(contact)to.lerpVectors(point,to,hit);
      const origin=shot.distance===0&&boss.actor.rig?boss.actor.hand():point;
      const line=[origin.clone(),origin.clone().lerp(to,.55),to.clone()];
      const axis=attack===SPACE?new Vector3(direction.z,0,-direction.x):up;
      const blade=new Mesh(ribbon(line,attack===SPACE?.16:.052,axis),luminous(attack.color,1.85,.89));
      effects.track(blade,.13,(object,t)=>{object.material.opacity=.89*(1-t);});
      if(attack===SPACE)g.world.arena.smashAlong(point,to,direction,1.35,(p,d)=>effects.smashPillar(p,d,0xe9f6ff,false));
      if(contact){
        if(shot.blue){
          player.disperseBlue();
          effects.sparks(to,attack.color,8,1.1,.19);
          g.audio.playPiercingBloodPop();
          g.announce('穿血击散了滞空苍。','domain-blood-blue');
        }else if(blocked){
          effects.infinity(to,direction);
          g.audio.play('infinity');
          boss.adaptation('blood');
          g.announce('穿血被无下限拦住。','domain-blood-guard');
        }else if(player.receive(attack.damage,direction,true)){
          if(chantHit)g.finale.disruptChant();
          effects.sparks(to,attack.color,11,1.68,.27);
          g.camera.impact(attack===SPACE?.38:.24);
          if(attack===SPACE){
            g.audio.playSpaceSlashHit();
            g.triggerHaptic('heavy');
          }
          else g.audio.playPiercingBloodHit();
          g.announce(attack===SPACE?'空间斩切开了无下限。':'穿血命中。',`domain-${attack.name}-hit`);
        }
      }
      point.copy(to);
      shot.distance+=travel;
      if(contact||shot.distance>=attack.range)this.shots.splice(i,1);
    }
  }
}
