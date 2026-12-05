const assert = require('node:assert/strict');
const { openGame } = require('./phase-bars.cjs');

const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

module.exports = async function checkLanding(browser, url, exposeGame) {
  for (const [label, landPoise, decision] of [['剧情体验',.95,.30],['新宿决战',1.45,.18],['人外魔境',2.10,.10]]) {
    const {page,frame,errors}=await openGame(browser,url,exposeGame,1024,580,false,label);
    try {
      const result=await frame.evaluate(() => {
        const {boss,player,domain,effects}=game;
        const step=1/60;
        const away=boss.position.clone().set(0,0,-1);
        const random=Math.random;
        const reset=()=>{
          game.resetBattle();
          game.practice=false;
          player.position.set(0,0,1.7);
          boss.position.set(0,0,-1.7);
          boss.guardReadyAt=boss.readReadyAt=Infinity;
          boss.recover(10);
        };
        const moveBoss=(dt=step)=>{
          game.time+=dt;
          boss.updateFighter(dt);
        };
        const receive=(source,damage=95,stun=.45)=>boss.receive(damage,away,stun,source);
        const land=()=>{
          while(boss.airborne && game.time<3)moveBoss();
        };
        Math.random=()=>.99;
        try {
          const flights=['purple','rangedPurple','red','black'].map(art=>{
            reset();
            receive(art);
            const initial=[boss.knockback.length(),boss.airVel,boss.launchedUntil,boss.airJuggleHits];
            land();
            const time=game.time;
            const after=[boss.stunLength,boss.landPoiseUntil-time,boss.decisionIn,boss.armored,boss.launchedUntil===-Infinity];
            const hp=boss.hp;
            const stun=boss.stun;
            receive('red');
            const pressure=[hp-boss.hp,boss.airborne,boss.stun===stun,player.canWarpChase()];
            const landingState=boss.state;
            const protectedUntil=boss.poiseUntil-time;
            while(boss.state===landingState && game.time-time<.65)moveBoss();
            return {art,initial,time,after,pressure,protectedUntil,reply:game.time-time,state:boss.state};
          });
          reset();
          receive('red');
          const firstWindow=boss.launchedUntil;
          for(let i=0;i<16;i++)moveBoss();
          // Isolate airborne juggling from the existing strong-hit armor.
          boss.poiseUntil=-Infinity;
          receive('punch',34,.12);
          const first=[boss.airJuggleHits,boss.airVel,boss.stun,boss.launchedUntil===firstWindow];
          moveBoss();
          const velocity=boss.airVel;
          receive('rangedPurple',230,.53);
          receive('punch',34,.12);
          const repeat=[boss.airJuggleHits,boss.airVel===velocity,boss.launchedUntil===firstWindow];
          land();
          receive('rangedPurple',230,.53);
          const pierce=[boss.airborne,boss.airJuggleHits,boss.airVel];
          reset();
          receive('red');
          land();
          game.time=Math.max(game.time,boss.hitPoiseUntil+step);
          boss.ampTime=1;
          const hp=boss.hp;
          receive('red');
          const amplifiedLanding=[+(hp-boss.hp).toFixed(2),boss.airborne,boss.armored];
          reset();
          const hard=game.difficulty.ampDuration?(()=>{
            boss.ampTime=game.difficulty.ampDuration;
            const hp=boss.hp;
            receive('red');
            return [+(hp-boss.hp).toFixed(2),boss.amplified,boss.armored,boss.airborne];
          })():null;
          let combo=null;
          if(game.difficulty.landPoise===1.45){
            reset();
            const original=boss.receive;
            const hits=[];
            boss.receive=function(damage,direction,stun,source){
              const hp=this.hp;
              const result=original.call(this,damage,direction,stun,source);
              hits.push({ action:player.machine.action, source, damage:hp-this.hp, airborne:boss.airborne, time:game.time });
              return result;
            };
            try {
              let chase=null, follow=false, landing=null, reply=null, descend=false;
              game.performAction('red');
              for(let i=0;i<120;i++){
                if(chase===null && boss.airborne && player.resolve('attack')==='WARP_CHASE'){
                  game.performAction('melee');
                  chase=game.time;
                }
                if(!follow && player.machine.action==='ATTACK_2' && player.machine.cancelPhase && player.machine.hit){
                  game.performAction('melee'); follow=true;
                }
                const inAir=boss.airborne;
                game.step(step);
                if(player.machine.action==='ATTACK_3' && boss.airVel<=-8.5)descend=true;
                if(inAir&&!boss.airborne)landing=game.time;
                if(landing!==null && boss.state!=='STALK_STRAFE'){
                  reply=[game.time,boss.state,boss.armored]; break;
                }
                effects.afterRender();
              }
              combo={hits,chase,follow,landing,reply,descend,cooldown:player.warpChaseReadyAt-chase,poise:boss.landPoiseUntil-landing,phase:domain.phase};
            } finally { delete boss.receive; }
          }
          return {flights,juggle:{first,repeat,pierce},amplifiedLanding,hard,combo};
        } finally { Math.random=random;game.resetBattle(); }
      });
      console.log(JSON.stringify({difficulty:label,...result}));
      for(const [index,flight] of result.flights.entries()){
        assert.deepEqual(flight.initial,[[26,5,.55,0],[26,5,.55,0],[24,4.6,.55,0],[20,4,.55,0]][index]);
        near(flight.time,[.42,.42,.38,.33][index],.04);
        near(flight.after[0],.12);
        near(flight.after[1],landPoise);
        near(flight.after[2],decision);
        assert.deepEqual(flight.after.slice(3),[true,true]);
        assert.deepEqual(flight.pressure,[95,false,true,false]);
        assert.ok(flight.protectedUntil>=landPoise-1e-6);
        assert.ok(flight.reply<=.12+decision+1/60 && flight.state!=='STALK_STRAFE',JSON.stringify(flight));
      }
      assert.deepEqual(result.juggle.first,[1,1.6,.20,true]);
      assert.equal(result.juggle.repeat[0],3);
      assert.deepEqual(result.juggle.repeat.slice(1),[true,true]);
      assert.deepEqual(result.juggle.pierce,[true,0,5]);
      assert.deepEqual(result.amplifiedLanding,[result.hard ? 58.9 : 95,false,true]);
      if(result.hard)assert.deepEqual(result.hard,[58.9,true,true,false]);
      if(result.combo){
        assert.deepEqual(result.combo.hits.map(h=>h.action),['RED','ATTACK_2','ATTACK_3']);
        assert.ok(result.combo.descend && result.combo.hits[2].airborne && result.combo.reply?.[2],JSON.stringify(result.combo));
        near(result.combo.cooldown,1.15,1/60+1e-6);
        near(result.combo.poise,1.45);
        const control=result.combo.reply[0]-result.combo.hits[0].time;
        assert.ok(control>=.75 && control<=.90,JSON.stringify(result.combo));
        near(result.combo.reply[0]-result.combo.landing,.25,.065);
      }
      assert.deepEqual(await frame.evaluate(()=>[origin,networkCalls]),['null',[]]);
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
};
