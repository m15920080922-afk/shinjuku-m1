const assert=require('node:assert/strict');
const {open,load,start,url}=require('../m2/browser.cjs');

async function arrange(page,label){
  await page.locator('#difficulty-options').getByRole('button',{name:label}).click();
  await start(page);
  return page.evaluate(()=>{
    const {boss,player}=session;
    const original=Object.getPrototypeOf(boss).readTechnique.bind(boss);
    window.originalRead=original;
    boss.readTechnique=technique=>{
      const random=Math.random;
      try{Math.random=()=>.37;original(technique);}finally{Math.random=random;}
    };
    boss.recover(99);
    player.position.set(0,0,2.5);
    boss.position.set(0,0,-2.5);
    return boss.hp;
  });
}

async function testBase(page,label){
  const startHp=await arrange(page,label);
  await page.evaluate(()=>{
    const {boss}=session;
    const receive=boss.receive;
    boss.receive=function(...args){
      const result=receive.apply(this,args);
      if(args[3]==='red')window.initialRed=[this.hp,this.stun,this.knockback.length(),this.readReadyAt];
      return result;
    };
  });
  await page.keyboard.press('e');
  const hit=await page.waitForFunction(hp=>window.initialRed?.[0]<hp&&window.initialRed,startHp);
  const [hp,stun,knockback,readReadyAt]=await hit.jsonValue();
  await page.evaluate(()=>{delete session.boss.receive;delete window.initialRed;});
  assert.equal(startHp-hp,95);
  assert.ok(stun>0&&knockback>0);
  assert.equal(readReadyAt,0);
  if(label==='新宿决战'){
    await page.keyboard.press('Escape');
    const standard=await page.evaluate(()=>{
      const g=session, {boss:b,player:p,domain,finale}=g;
      const random=Math.random;
      Math.random=()=>.11;
      try {
        b.stun=0;
        b.poiseUntil=0;
        b.recover(0);
        window.originalRead('red');
        const read=[b.state,b.readReadyAt-g.time];
        b.start('DOMAIN_AMP_RUSH',true);
        b.rushStage='advance';
        const dir=p.position.clone().set(0,0,1);
        const hit=(damage,source)=>{
          const before=b.hp;
          b.receive(damage,dir,.45,source);
          return [before-b.hp,b.state,b.stun];
        };
        const red=hit(95,'red');
        const purple=hit(200,'purple');
        const poise=b.poiseUntil-g.time;
        b.start('DOMAIN_AMP_RUSH',true);
        b.rushStage='advance';
        const ranged=hit(230,'rangedPurple');
        const stillAmplified=b.amplified;
        b.start('DOMAIN_AMP_RUSH',true);
        b.rushStage='striking';b.rushIndex=2;b.rushTime=.58;b.rushHit=true;
        b.rush(1/60,p);
        const follow=b.state;

        domain.endDomains();
        const arts=b.endgameArts;
        b.position.set(0,0,0);
        p.position.set(0,0,4);
        finale.chant(p.position.clone().setY(7));
        const start=p.hp;
        const charge=()=>{ b.stun=0; arts.queueBlood(); arts.update(0); };
        charge();
        const wind=arts.windup?.remaining;
        hit(30,'punch');
        arts.update(.43);
        const interrupted=!arts.windup&&!arts.shots.length&&p.hp===start;
        charge();
        const activeInfinity=p.infinityActive;
        finale.elapsed=2;
        arts.update(.43);
        const chantDamage=start-p.hp;
        const setback=(2-finale.elapsed)/finale.duration;
        charge();
        p.dashActive=true;
        arts.update(.43);
        const evaded=start-p.hp===chantDamage&& Math.abs(finale.chantPenalty/finale.duration-.15)<.001;
        p.dashActive=false;
        p.blue={ point:p.position.clone().setY(7.6), sky:true, remove(){} };
        p.direction=dir.clone().negate();
        charge();
        p.castBlue();
        const blueInterrupted=!arts.windup && p.blue.sky && Boolean(p.floatingBlue);
        return {read,red,purple,poise,ranged,stillAmplified,follow,wind,interrupted,activeInfinity,chantDamage,setback,evaded,blueInterrupted};
      }finally{Math.random=random;}
    });
    assert.deepEqual(standard.read,['RED_COUNTER',6]);
    assert.deepEqual(standard.red,[80.75,'DOMAIN_AMP_RUSH',0]);
    assert.deepEqual(standard.purple,[170,'STALK_STRAFE',.45]);
    assert.ok(Math.abs(standard.poise-1.2)<.001);
    assert.deepEqual(standard.ranged,[230,'STALK_STRAFE',.45]);
    assert.equal(standard.stillAmplified,false);
    assert.equal(standard.follow,'RUSH_FOLLOWUP');
    assert.equal(standard.wind,.43);
    assert.equal(standard.interrupted&&standard.activeInfinity&&standard.evaded&&standard.blueInterrupted,true);
    assert.equal(standard.chantDamage,72);
    assert.ok(Math.abs(standard.setback-.15)<.001);
    console.log(JSON.stringify({normal:standard}));
  }else await page.keyboard.press('Escape');
  await page.locator('#return-to-title').click();
}

async function testHard(page){
  const startHp=await arrange(page,'人外魔境');
  await page.keyboard.press('e');
  await page.waitForFunction(()=>session.boss.state==='RED_COUNTER');
  await page.waitForFunction(()=>session.boss.state==='DOMAIN_AMP_RUSH'&&session.boss.rushStage==='advance');
  const dodge=await page.evaluate(()=>({x:session.boss.position.x,ghosts:session.boss.ghostIndex,cooldown:session.player.cooldowns.RED}));
  assert.ok(Math.abs(dodge.x)>3 && dodge.ghosts>=3 && dodge.cooldown<=3.5);
  assert.equal(await page.evaluate(()=>session.boss.hp),startHp);
  await page.keyboard.press('Escape');
  const mechanics=await page.evaluate(()=>{
    const g=session, {boss:b,player:p,domain}=g;
    b.readTechnique=window.originalRead;
    const random=Math.random;
    const setRange=distance=>{
      p.position.set(0,0,2.5);b.position.set(0,0,2.5-distance);
    };
    const hit=(amount,source)=>{
      const before=b.hp;
      b.receive(amount,b.position.clone().set(0,0,16),.45,source);
      return before-b.hp;
    };
    try{
      const armorDamage=[hit(95,'red'),hit(200,'purple'),hit(30,'punch'),hit(30,'black')];
      const armor=[b.state,b.stun,b.knockback.length()];
      const ampWindow=b.ampReadyAt-b.wheelTime-b.ampTime;
      b.ampTime=0;
      const normalRed=hit(95,'red');
      const poise=[b.stun,b.poiseUntil-g.time];
      b.start('DISMANTLE',true);
      const nextRed=hit(95,'red');
      const protectedAttack=[b.state,b.stun,b.knockback.length()];
      const lockedUntil=b.readReadyAt;
      b.readTechnique('blue');
      const sharedCooldown=b.state==='DISMANTLE'&&b.readReadyAt===lockedUntil;
      b.readReadyAt=0;
      setRange(5);
      b.readTechnique('blue');
      const holdAmpWindow=b.state==='DISMANTLE'&&!b.amplified;

      Math.random=()=>.25;
      b.readReadyAt=0;
      b.ampReadyAt=b.wheelTime;
      setRange(5);
      p.direction=p.position.clone().set(0,0,-1);
      p.castBlue();
      const closeBlue=b.state;
      const readCooldown=b.readReadyAt-g.time;
      b.position.x += 2.2;
      const shielded=b.position.clone();
      p.updateTechniques(1/60,false);
      const residualPull=shielded.distanceTo(b.position);
      const blueResidual= residualPull>0 && residualPull<=6.2*.25/60+.0001 && p.blue.neutralized;
      setRange(9);
      b.readReadyAt=0;
      b.ampTime=0;
      b.readTechnique('blue');
      const farBlood=b.endgameArts.shots[0]?.attack.name;
      b.endgameArts.update(.01);
      const travelsBeforeSeal=b.endgameArts.shots[0]?.distance>0;
      b.readReadyAt=0;
      const crossRolls=[.54,.55];
      Math.random=()=>crossRolls.shift()??.55;
      b.readTechnique('blue');
      const farCross=b.slashes.length;
      b.endgameArts.update(.22);
      const farBloodDispelled=!p.blue;

      b.airborne=false;
      b.position.y=b.airVel=0;
      b.start('DOMAIN_AMP_RUSH',true);
      b.rushStage='striking';b.rushIndex=2;b.rushTime=.58;b.rushHit=true;
      Math.random=()=>.479;
      b.rush(1/60,p);
      const follow=b.state;
      b.updateFighter(.17);
      const held=b.state===follow;
      b.updateFighter(.01);
      b.updateFighter(.10);
      const crossFollow=b.slashes.length-farCross;
      const windows=[];
      const verifyRecovery=()=>{
        const deadline=b.followupRecoveryUntil;
        const now=g.time;
        windows.push(deadline-now);
        g.time=deadline-.01;
        Math.random=()=>0;
        b.readReadyAt=0;
        b.readTechnique('red');
        b.updateFighter(.24);
        if(b.state!=='STALK_STRAFE')throw Error('follow-up recovery interrupted');
        g.time=deadline;
        b.updateFighter(.01);
        if(b.state==='STALK_STRAFE')throw Error('follow-up recovery did not end');
        g.time=now;
        b.followupRecoveryUntil=0;
      };
      verifyRecovery();
      Math.random=()=>.75;
      setRange(2);
      b.start('RUSH_FOLLOWUP');
      b.updateFighter(.18);
      const hp=p.hp;
      b.updateFighter(.41);
      const telegraph=p.hp===hp;
      b.updateFighter(.01);
      const smash=hp-p.hp;
      b.updateFighter(.24);
      verifyRecovery();

      domain.endDomains();
      b.ampTime=0;
      b.adapt=0;
      b.turns=0;
      b.adaptation('dismantle');
      const adaptSlash=b.adapt;
      b.readReadyAt=Infinity;
      p.cooldowns.BLUE=0;
      p.castBlue();
      p.stun=0;
      p.updateTechniques(.01,false);
      const adaptBlue=b.adapt-adaptSlash;
      b.turns=4;
      b.stun=0;
      b.endgameArts.update(0);
      const spaceWind=b.endgameArts.windup?.remaining;
      b.endgameArts.update(.92);
      const spaceCooldown=b.endgameArts.spaceReadyAt-g.time;
      for(const rng of [0,.99999]){
        Math.random=()=>rng;b.recover();
        if(b.decisionIn<.10||b.decisionIn>.22)throw Error('decision interval');
      }
      return {armorDamage,armor,normalRed,poise,nextRed,protectedAttack,sharedCooldown,ampWindow,holdAmpWindow,closeBlue,blueResidual,residualPull,farBlood,
        travelsBeforeSeal,farBloodDispelled,farCross,follow,held,crossFollow,telegraph,smash,adaptSlash,adaptBlue,spaceWind,spaceCooldown,readCooldown,windows};
    }finally{Math.random=random;}
  });
  assert.deepEqual(mechanics.armorDamage.map(x=>+x.toFixed(2)),[58.9,124,30,30]);
  assert.deepEqual(mechanics.armor,['DOMAIN_AMP_RUSH',0,0]);
  assert.equal(mechanics.normalRed,95);
  assert.equal(mechanics.nextRed,95);
  assert.deepEqual(mechanics.protectedAttack,['DISMANTLE',0,0]);
  assert.ok(Math.abs(mechanics.poise[1]-2.8)<.001);
  assert.equal(mechanics.closeBlue,'DOMAIN_AMP_RUSH');
  assert.equal(mechanics.farBlood,'blood');
  assert.equal(mechanics.farCross,2);
  assert.equal(mechanics.follow,'RUSH_FOLLOWUP');
  assert.equal(mechanics.crossFollow,2);
  for(const key of ['sharedCooldown','holdAmpWindow','blueResidual','travelsBeforeSeal','farBloodDispelled','held','telegraph'])assert.equal(mechanics[key],true,key);
  assert.ok(Math.abs(mechanics.ampWindow+.4)<.001);
  assert.ok(Math.abs(mechanics.smash-135*1.32)<.001);
  assert.ok(Math.abs(mechanics.readCooldown-3)<.001);
  assert.deepEqual(mechanics.windows.map(x=>+x.toFixed(2)),[.25,.25]);
  assert.ok(Math.abs(mechanics.adaptSlash-29.7)<.001 && Math.abs(mechanics.adaptBlue-21.6)<.001);
  assert.equal(mechanics.spaceWind,.92);
  assert.ok(Math.abs(mechanics.spaceCooldown-8.5)<.001);
  await page.locator('#return-to-title').click();
  await start(page);
  await page.evaluate(()=>session.finish(false));
  await page.locator('#result-title').click();
  assert.equal(await page.evaluate(()=>session.state),'TITLE');
  assert.equal(await page.evaluate(()=>session.audio.context),null);
  console.log(JSON.stringify({dodge,...mechanics}));
}

(async()=>{
  const browser=await open(),errors=[],outside=[];
  try{
    const page=browser.pages()[0];
    await load(page,errors,outside);
    for(const label of ['剧情体验','新宿决战'])await testBase(page,label);
    await testHard(page);
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside.filter(req=>!req.startsWith('blob:'+url)),[]);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
