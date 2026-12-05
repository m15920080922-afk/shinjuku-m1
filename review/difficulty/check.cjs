const assert = require('node:assert/strict');
const { open, load, start, when, url } = require('../m2/browser.cjs');

const presets = [
  { label:'剧情体验', hp:[2400,1400], secondHp:1300, damage:50, shrine:16, repair:40, rct:[320,.60,.80,2,11], flow:36, flash:288, dash:.95, react:2.2, maintenance:700, ai:1.35, wind:1.35, repeat:0, threshold:286, adaptation:[22,22,16,10,14] },
  { label:'新宿决战', hp:[1800,2100], secondHp:1900, damage:90, shrine:34, repair:95, rct:[250,.60,.80,2,13], flow:24, flash:162, dash:1.10, react:1.5, maintenance:1100, ai:1, wind:1.25, repeat:20, threshold:475, adaptation:[26,26,20,14,18] },
  { label:'人外魔境', hp:[1600,2900], secondHp:2700, damage:132, shrine:60, repair:150, rct:[165,.60,1.40,2,18], flow:14, flash:88, dash:1.50, react:1, maintenance:1500, ai:.72, wind:.92, repeat:8.5, threshold:486, adaptation:[29.7,29.7,21.6,21.6,21.6] },
];
const press = (page, key) => page.keyboard.press(key);
const stable = page => page.waitForFunction(() => session.state==='COMBAT'&&!session.transitioning);
const closeTo = (actual, expected) => assert.ok(Math.abs(actual-expected)<.001, `${actual} ≠ ${expected}`);

async function checkDefaults(page) {
  assert.equal(await page.locator('#debug-badge').isVisible(), false);
  assert.equal(await page.locator('#practice').isVisible(), false);
  assert.equal(await page.locator('#difficulty-options [aria-pressed="true"]').textContent(),'新宿决战');
  await page.locator('#title-controls').click();
  assert.doesNotMatch(await page.locator('#key-guide').textContent(), /右键|RMB|F9/);
  await press(page,'Escape');
  await start(page);
  const disabled = await page.evaluate(() => {
    const before=[session.boss.state,session.boss.hp];
    for (const code of [...Array.from({length:10},(_,i)=>'Digit'+i),'Numpad5','Numpad7']) {
      document.dispatchEvent(new KeyboardEvent('keydown',{code,cancelable:true}));
    }
    return !session.debugEnabled && session.state==='COMBAT' && !session.paused && !session.player.forceBlack
      && session.domain.state==='BEFORE' && session.boss.state===before[0] && session.boss.hp===before[1];
  });
  assert.equal(disabled,true);
  await press(page,'Shift+Digit9');
  assert.equal(await page.locator('.debug').isVisible(), true);
  await press(page,'5');
  await page.locator('#freeze').waitFor({state:'visible'});
  await press(page,'Shift+Digit9');
  assert.equal(await page.locator('.debug').isVisible(), false);
  await page.locator('#freeze').waitFor({state:'hidden'});
  await press(page,'Escape');
  await page.locator('#return-to-title').click();
}

async function lifecycle(page, preset) {
  await page.locator('#difficulty-options').getByRole('button',{name:preset.label}).click();
  assert.equal(await page.locator('#difficulty-options [aria-pressed="true"]').textContent(),preset.label);
  await page.locator('#practice').click();
  await stable(page);
  const verifyHp = async () => {
    for (const [i,side] of ['player','boss'].entries()) {
      const hp=preset.hp[i];
      assert.equal(await page.locator('#'+side+'-hp').textContent(),`${hp} / ${hp}`);
      assert.equal(await page.locator('#'+side+'-meter').getAttribute('aria-valuemax'),String(hp));
    }
  };
  await verifyHp();
  await press(page,'Escape');
  assert.equal(await page.locator('#pause-difficulty').textContent(),'当前难度：'+preset.label);
  if(preset.label==='剧情体验')await page.locator('#pause-menu [data-render-quality]').selectOption('fast');
  await page.locator('#reset-fight').click();
  await stable(page);
  await verifyHp();
  assert.equal(await page.locator('#arena').getAttribute('data-render-profile'),'fast');

  const phaseTwo = await page.evaluate(() => {
    const g=session, {player:p,boss:b,domain}=g;
    domain.endDomains();
    g.practice=false;
    p.position.set(0,0,4);
    b.position.set(0,0,0);
    const dir=p.position.clone().set(0,0,1);
    const points=()=>b.turns*100+b.adapt;
    const totals=[];
    b.launchSlash(dir,p);
    b.updateSlashes(.1);
    totals.push(points());
    b.endgameArts.queueBlood();
    b.endgameArts.update(.43);
    b.endgameArts.update(.1);
    totals.push(points());
    p.redHit(b.position.clone().setY(1.1),dir);
    totals.push(points());
    p.direction=dir.clone().negate();
    p.castBlue();
    p.updateTechniques(.01,false);
    p.updateTechniques(.01,false);
    totals.push(points());
    p.detonate();
    totals.push(points());
    const turns=b.turns;
    b.turns=4;
    b.stun=0;
    b.ampTime=0;
    const arts=b.endgameArts;
    arts.update(0);
    const wind=arts.windup.remaining;
    arts.update(wind-.02);
    const charged=arts.windup?.attack.name==='space';
    arts.update(.02);
    const fired=arts.shots.some(shot=>shot.attack.name==='space');
    const repeat=arts.spaceReadyAt-g.time;
    g.practice=true;
    g.resetBattle();
    return {adaptation:totals.map((sum,i)=>sum-(totals[i-1]??0)),turns,wind,charged,fired,repeat};
  });
  phaseTwo.adaptation.forEach((actual,index)=>closeTo(actual,preset.adaptation[index]));
  assert.equal(phaseTwo.turns,preset.adaptation.reduce((a,b)=>a+b,0)>=100?1:0);
  assert.equal(phaseTwo.wind,preset.wind);
  assert.equal(phaseTwo.charged&&phaseTwo.fired,true);
  closeTo(phaseTwo.repeat,preset.repeat);

  const numeric = await page.evaluate(async () => {
    const {player,boss,domain}=session;
    const {ACTIONS}=await import('/src/combat/GojoController.js');
    const dir=player.position.clone().set(0,0,-1);
    player.begin('DASH');
    const dash=player.recharge;
    const dashCd=ACTIONS.DASH.cooldown;
    player.machine.clear();
    player.updateStatus(.32);
    const canDoubleDash=player.resolve('dash')==='DASH';
    if(canDoubleDash)player.begin('DASH');
    const chargesAfterDouble=player.charges;
    player.reset();
    player.receive(100,dir);
    const damage=player.maxHP-player.hp;
    player.reset();
    const tapC = () => {
      document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyC',cancelable:true}));
      document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyC'}));
    };
    tapC();
    const fullHpNoCost=player.rctCharges===2&&!player.rctActive;
    player.applyDamage(800);
    const startHp=player.hp;
    tapC();
    const firstCharges=player.rctCharges;
    const firstCooldown=player.rctCooldown;
    const firstRecharge=player.rctRecharge;
    const activeAfterTap=player.rctActive;
    const infinityDuringRct=player.infinityActive;
    player.updateStatus(.30);
    const halfHeal=player.hp-startHp;
    tapC();
    const blockedByInnerCd=player.rctCharges===1;
    player.updateStatus(.30);
    const fullHeal=player.hp-startHp;
    const doneAfterBurst=!player.rctActive;
    player.updateStatus(session.difficulty.rct.cooldown - .60 + .05);
    player.burnoutTimer=4;
    domain.enter('BURNOUT');
    const beforeBurnout=player.hp;
    tapC();
    const burnoutCharges=player.rctCharges;
    player.updateStatus(.60);
    const burnedHeal=player.hp-beforeBurnout;
    player.burnoutTimer=0;
    domain.enter('BEFORE');
    player.hp=player.maxHP-400;
    const beforeFlow=player.hp;
    player.flow=1;
    player.updateStatus(1);
    const flow=player.hp-beforeFlow;
    const beforeFlash=player.hp;
    player.direction=dir;
    player.warpChaseBonusUntil=player.perfectDodgeCounterUntil=-Infinity;
    boss.position.copy(player.position).add(dir);
    const flashDamage=[];
    let flash;
    const rechargeFull=session.difficulty.rct.recharge;
    player.rctCharges=1;
    player.rctRecharge=rechargeFull;
    let blackRefundRatio=0;
    for(const action of ['ATTACK_1','ATTACK_2','ATTACK_3']){
      player.machine.start(action);
      player.forceBlack=true;
      const hp=boss.hp;
      player.strike(action,ACTIONS[action],ACTIONS[action].active,false);
      flash??=player.hp-beforeFlash;
      if(action==='ATTACK_1') blackRefundRatio=(rechargeFull-player.rctRecharge)/rechargeFull;
      flashDamage.push(hp-boss.hp);
    }
    boss.recover(.5);
    const decision=boss.decisionIn;
    player.rctCharges=1;
    player.rctRecharge=rechargeFull;
    boss.breakGuard();
    const breakRefundRatio=(rechargeFull-player.rctRecharge)/rechargeFull;
    player.reset();
    boss.reset();
    return {damage,dash,dashCd,canDoubleDash,chargesAfterDouble,fullHpNoCost,firstCharges,firstCooldown,firstRecharge,
      activeAfterTap,infinityDuringRct,halfHeal,blockedByInnerCd,fullHeal,doneAfterBurst,burnoutCharges,burnedHeal,
      flow,flash,flashDamage,decision,red:ACTIONS.RED.cooldown,blackRefundRatio,breakRefundRatio};
  });
  const [heal,,cooldown,,recharge]=preset.rct;
  for(const [key,value] of Object.entries({
    damage:preset.damage,dash:preset.dash,dashCd:.22,firstCooldown:cooldown,firstRecharge:recharge,
    halfHeal:heal/2,fullHeal:heal,burnedHeal:heal,flow:preset.flow,flash:preset.flash,
    decision:.5*preset.ai,red:3.5,blackRefundRatio:.35,breakRefundRatio:.20,
  }))closeTo(numeric[key],value);
  assert.equal(numeric.chargesAfterDouble,0);
  assert.equal(numeric.firstCharges,1);
  assert.equal(numeric.burnoutCharges,0);
  for(const key of ['canDoubleDash','fullHpNoCost','activeAfterTap','infinityDuringRct','blockedByInnerCd','doneAfterBurst'])
    assert.equal(numeric[key],true,key);
  assert.deepEqual(numeric.flashDamage,[68,84,120]);

  const react = await page.evaluate(() => {
    const {domain}=session;
    domain.react();
    return [domain.timeScale,domain.reactionLeft];
  });
  assert.deepEqual(react,[.15,preset.react]);
  await press(page,'g');
  await when(page,'CLASH');
  await press(page,'6');
  await when(page,'BURNOUT');
  const domainDamage=await page.evaluate(()=>{
    const {domain,player}=session;
    const before=player.hp;
    domain.guarded(1);
    const after=player.hp;
    domain.repair();
    return [before-after,after-player.hp];
  });
  closeTo(domainDamage[0],preset.shrine);
  closeTo(domainDamage[1],preset.repair);
  await press(page,'g');
  await when(page,'CLASH');
  assert.equal(await page.locator('#shrine-value').textContent(),`${preset.maintenance} / ${preset.maintenance}`);
  await page.evaluate(()=>{
    const {domain,boss,finale}=session;
    const end=domain.endDomains.bind(domain);
    domain.endDomains=()=>{
      end();
      window.atSealing={phase:domain.phase,bar:boss.phaseBar,state:finale.state,hp:boss.hp,maxHp:boss.maxHP,turns:boss.turns,threshold:finale.threshold};
      domain.endDomains=end;
    };
    boss.guardReadyAt=Infinity;
    boss.receive(domain.maintenance,boss.position.clone().set(0,0,0),0,'rangedPurple');
  });
  await when(page,'SEALED');
  const seal=await page.evaluate(()=>atSealing);
  assert.equal(seal.phase,2);
  assert.equal(seal.state,'IDLE');
  assert.equal(seal.turns,2);
  assert.equal(seal.threshold,preset.threshold);
  assert.deepEqual([seal.bar,seal.hp,seal.maxHp],[2,preset.secondHp,preset.secondHp]);
  await press(page,'8');
  assert.deepEqual(await page.evaluate(()=>[session.boss.phaseBar,session.boss.hp,session.boss.maxHP]),[2,preset.threshold,preset.secondHp]);
  if(preset.label==='人外魔境'){
    await press(page,'9');
    assert.equal(await page.evaluate(()=>session.boss.endgameArts.windup?.attack.name),'space');
  }
  await page.evaluate(()=>{
    session.player.machine.start('ATTACK_3');
    session.player.stun=session.player.stunLength=.32;
  });
  assert.match(await page.locator('#narration').textContent(),/按 \[Q\]/);
  await press(page,'q');
  await page.waitForFunction(()=>session.finale.state==='CHANT'&&session.player.blue?.sky);
  await page.waitForFunction(()=>session.finale.canDetonate);
  await press(page,'e');
  await page.waitForFunction(()=>session.state==='GAMEOVER'&&session.finale.victory);
  assert.equal(await page.locator('#clear-difficulty').textContent(),preset.label);
  await page.locator('#restart').click();
  await stable(page);
  await verifyHp();
  if(preset.label==='人外魔境'){
    await press(page,'0');
    assert.equal(await page.locator('#chapter-ending').isVisible(),true);
  }else{
    await press(page,'Escape');
    await page.locator('#return-to-title').click();
  }
  return {difficulty:preset.label,...numeric,phaseTwo,react:react[1],domainDamage,seal,restart:true,qBuffered:true};
}

(async () => {
  const browser=await open(), errors=[], outside=[];
  try {
    const page=browser.pages()[0];
    await load(page,errors,outside);
    await checkDefaults(page);
    await press(page,'Shift+Digit9');
    for (const preset of presets) console.log(JSON.stringify(await lifecycle(page,preset)));
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside.filter(request=>!request.startsWith('blob:'+url)),[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
