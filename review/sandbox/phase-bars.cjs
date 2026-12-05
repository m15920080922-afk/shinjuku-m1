const assert = require('node:assert/strict');

const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

async function openGame(browser, url, exposeGame, width, height, mobile, difficulty = '新宿决战') {
  const page = await browser.newPage({ viewport: { width, height }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('response', response => {
    if (response.url().startsWith('http') && (!response.ok() || response.headers()['access-control-allow-origin'])) errors.push(response.url());
  });
  await page.addInitScript(() => {
    window.networkCalls = [];
    const fetch = window.fetch;
    window.fetch = (...args) => { networkCalls.push('fetch'); return fetch(...args); };
    const open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (...args) { networkCalls.push('xhr'); return open.apply(this, args); };
  });
  await exposeGame(page);
  await page.goto(url);
  assert.equal(await page.locator('iframe').getAttribute('sandbox'), 'allow-scripts');
  const frame = page.frames().find(candidate => candidate.parentFrame());
  await frame.evaluate(async () => { window.game = await window.__sandboxGame; });
  await frame.locator('#difficulty-options').getByRole('button', { name: difficulty }).click();
  await frame.locator('#start').click();
  await frame.waitForFunction(() => game.state === 'COMBAT' && !game.transitioning);
  return { page, frame, errors };
}

async function checkFirstBar(frame, hp, phaseTwoHp, maintenance) {
  const result = await frame.evaluate(() => {
    const { domain, boss } = game;
    const damage = (damage, source = 'rangedPurple') => boss.receive(damage, boss.position.clone().set(0,0,1), 0, source);
    const reset = () => { game.resetBattle(); game.practice = false; };
    const first = (mode = 'dual', destination = 'clash') => {
      domain.open(1, mode, destination);
      domain.advanceRealtime(3);
    };
    reset();
    const initial = [boss.hp, boss.maxHP, boss.phaseBar, game.difficulty.sukunaMaxHp];
    boss.hp *= .69;
    domain.tick(1/60);
    const above68 = domain.state;
    boss.hp = boss.maxHP*.68;
    domain.tick(1/60);
    const at68 = domain.state;
    first();
    damage(boss.hp - domain.firstRoundFloor + 100);
    const afterBurst = [boss.hp, domain.timeLeft, domain.carryOverMaintainDamage, game.hud.narrationLine];
    damage(15000);
    const capped = domain.carryOverMaintainDamage;
    domain.tick(1.199);
    const beforeShatter = domain.state;
    domain.tick(.001);
    const shatter = domain.state;
    domain.tick(.45);
    domain.ready('test');
    domain.pressG();
    domain.advanceRealtime(3);
    const startSecond = [domain.maintenance, boss.hp];
    damage(boss.hp);
    const empty = [boss.hp, domain.maintenance];
    domain.tick(0);
    const zero = domain.state;
    domain.tick(.8); domain.tick(.35); domain.tick(domain.sealDuration ?? 1.03);
    const sealed = [domain.state, boss.hp, boss.maxHP, boss.phaseBar, boss.turns];

    reset(); first('sukuna', 'shrine');
    damage(15000);
    const firstShrine = [boss.hp, domain.shrineTimeLeft];
    domain.tick(1.8);
    const shrineDone = [domain.state, domain.completedRounds];
    damage(15000);
    const gap = [boss.hp, domain.carryOverMaintainDamage];
    domain.tick(2);
    const forced = [domain.state, domain.reactRound];
    domain.advanceRealtime(3);
    domain.advanceRealtime(3);
    damage(15000);
    domain.tick(0);
    const secondShrine = [boss.hp, domain.state, domain.completedRounds];
    domain.tick(domain.sealDuration ?? 1.03);
    const shrineBar = [domain.state, boss.hp, boss.phaseBar];
    return { initial, above68, at68, afterBurst, capped, beforeShatter, shatter, startSecond, empty, zero, sealed,
      firstShrine, shrineDone, gap, forced, secondShrine, shrineBar };
  });
  const floor = Math.round(hp*.2);
  assert.deepEqual(result.initial, [hp,hp,1,hp]);
  assert.deepEqual([result.above68,result.at68], ['BEFORE','DOMAIN_REACT_WINDOW']);
  assert.equal(result.afterBurst[0],floor);
  near(result.afterBurst[1],1.2);
  assert.deepEqual(result.afterBurst.slice(2), [100,'宿傩遭重创！领域结界剧烈崩塌！']);
  near(result.capped,maintenance*.35);
  assert.deepEqual([result.beforeShatter,result.shatter], ['CLASH','REVEAL']);
  near(result.startSecond[0],maintenance*.65);
  assert.equal(result.startSecond[1],floor);
  assert.ok(result.empty[0]===0 && result.empty[1]>0);
  assert.equal(result.zero,'ZERO');
  assert.deepEqual(result.sealed,['SEALED',phaseTwoHp,phaseTwoHp,2,2]);
  assert.equal(result.firstShrine[0],floor);
  near(result.firstShrine[1],1.8);
  assert.deepEqual(result.shrineDone,['READY',1]);
  assert.deepEqual(result.gap,[Math.round(hp*.12),maintenance*.5]);
  assert.deepEqual(result.forced,['DOMAIN_REACT_WINDOW',2]);
  assert.deepEqual(result.secondShrine,[0,'SEAL',2]);
  assert.deepEqual(result.shrineBar,['SEALED',phaseTwoHp,2]);
  console.log(JSON.stringify({ firstBar: result }));
}

async function checkBreakout(frame) {
  const result = await frame.evaluate(() => {
    const { domain, boss, player, finale, effects } = game;
    game.resetBattle();
    game.practice = false;
    domain.endDomains();
    boss.turns=3;
    boss.adapt=20;
    const step = 1/60;
    const away=player.position.clone().set(0,0,-1);
    const arts=boss.endgameArts;
    player.position.set(0,0,3);
    boss.position.set(0,0,-1);
    boss.ampTime=5;
    const original=player.direction;
    player.direction=away;
    player.castBlue();
    player.direction=original;
    const field=player.floatingBlue;
    field.pressureIn=.01;
    const hit=()=>boss.receive(95, away, .45, 'red');
    let purpleHits=0, minimum=boss.hp, blueTicks=0;
    const receive=boss.receive;
    boss.receive=function(damage, direction, stun, source){
      if(source==='bluePressure')blueTicks++;
      return receive.call(this,damage,direction,stun,source);
    };
    for(let i=0;i<10 && boss.hp>finale.threshold;i++){
      boss.receive(230,away,.53,'rangedPurple');
      purpleHits++;
    }
    const warpInput=player.resolve('attack');
    game.performAction('melee');
    player.updateFighter(step);
    const warp=player.machine.action;
    boss.turns=3;
    boss.adapt=65;
    boss.ampTime=5;
    let startedAt=null, castWindow=null, elapsed=0;
    for(let i=0;i<301 && finale.state==='IDLE';i++){
      if(i%5===0)hit();
      if(i===0){
        boss.position.copy(field.point).setY(.7);
        player.updateTechniques(step,true);
      }
      if(!arts.breakoutCasting){
        boss.airborne=true;
        boss.position.y=.9;
        boss.stun=boss.guardBreaking ? .45 : .30;
      }
      game.time+=step;
      elapsed+=step;
      arts.update(step);
      if(arts.breakoutCasting && startedAt===null){
        startedAt=elapsed;
        castWindow=[boss.armored,boss.airborne,boss.amplified,boss.stun,boss.guardBreaking];
        boss.receive(230,away,.53,'rangedPurple');
        castWindow.push(boss.airborne,arts.breakoutCasting);
      }
      finale.update(step);
      minimum=Math.min(minimum,boss.hp);
    }
    delete boss.receive;
    const launch=[arts.spaceFired,boss.turns,boss.hp,finale.state];
    game.resetBattle();
    domain.endDomains();
    boss.receive(15000,away,0,'bluePressure');
    for(let i=0;i<299;i++)finale.update(step);
    const beforeFuse=finale.state;
    finale.update(step);
    const fuse=[beforeFuse,finale.state,finale.thresholdHoldTime,boss.hp];
    game.resetBattle();
    domain.endDomains();
    arts.spaceFired=true;
    boss.receive(15000,away,0,'bluePressure');
    const firedBeforeMinimum=finale.state;
    game.resetBattle();
    return { purpleHits, minimum, blueTicks, warpInput, warp, startedAt, castWindow, elapsed, launch, fuse, firedBeforeMinimum };
  });
  assert.ok(result.purpleHits>1 && result.blueTicks>0, JSON.stringify(result));
  assert.deepEqual([result.warpInput,result.warp],['WARP_CHASE','WARP_CHASE']);
  assert.equal(result.minimum,475);
  assert.ok(result.startedAt>=.6 && result.elapsed<3, JSON.stringify(result));
  assert.deepEqual(result.castWindow,[true,false,false,0,false,false,true]);
  assert.deepEqual(result.launch,[true,4,475,'CLIMAX_41S']);
  assert.deepEqual(result.fuse.slice(0,2),['IDLE','CLIMAX_41S']);
  near(result.fuse[2],5);
  assert.equal(result.fuse[3],475);
  assert.equal(result.firedBeforeMinimum,'CLIMAX_41S');
  console.log(JSON.stringify({ breakout: result }));
}

async function readLayout(frame, fit) {
  const selectors=['.boss h2','#boss-phases','#boss-hp','#hud-bgm'];
  if(await frame.locator('#adaptation').isVisible())selectors.push('#adaptation');
  await fit(frame,selectors);
  return frame.evaluate(() => {
    const boss=document.querySelector('#boss-meter');
    const bounds=document.querySelector('#hud-bgm').getBoundingClientRect();
    const marker=getComputedStyle(boss,'::after');
    return {
      text: document.querySelector('#boss-hp').textContent,
      pips: [...document.querySelectorAll('#boss-phases i')].map(pip => pip.dataset.filled==='true'),
      phase: boss.dataset.phase,
      barSpan: boss.querySelector('.health-fill')?.tagName,
      line: marker.content!=='none',
      lineRatio: parseFloat(marker.right)/(marker.right.endsWith('%')?100:boss.clientWidth),
      bgm: [bounds.x,bounds.y],
      overflow: [document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight],
    };
  });
}

async function checkLayout(frame, fit, maxHp) {
  const refresh = async stage => frame.evaluate(stage => {
    const { player,boss,domain,finale,camera,hud,touch }=game;
    game.paused=true;
    if(stage==='phase1')game.resetBattle();
    if(stage==='phase1')game.paused=true;
    if(stage==='lock'){ domain.endDomains(); boss.hp=finale.threshold; }
    if(stage==='execute')finale.checkThreshold(true);
    hud.update(player,boss,camera.locked,game.paused,domain,finale,game.practice,touch.active);
  }, stage);
  await refresh('phase1');
  const first=await readLayout(frame,fit);
  await refresh('lock');
  const lock=await readLayout(frame,fit);
  await refresh('execute');
  const execute=await readLayout(frame,fit);
  assert.deepEqual([first.text,lock.text,execute.text],[`${maxHp} / ${maxHp}`,'适应临界 · 警戒空间斩','茈 · 斩杀就绪']);
  assert.deepEqual([first.pips,lock.pips,execute.pips],[[true,true],[false,true],[false,true]]);
  assert.deepEqual([first.barSpan,lock.barSpan,execute.barSpan],['SPAN','SPAN','SPAN']);
  assert.deepEqual([first.line,lock.line,execute.line],[false,true,true]);
  near(lock.lineRatio,maxHp===1400?.22:.25,.01);
  assert.deepEqual([first.bgm,lock.bgm],[lock.bgm,execute.bgm]);
  for(const item of [first,lock,execute]) assert.deepEqual(item.overflow,[0,0]);
  console.log(JSON.stringify({ layout: { first, lock, execute } }));
}

async function practiceExecution(frame) {
  const stages=await frame.evaluate(async () => {
    const g=window.game=await window.__sandboxGame;
    const {boss,domain,finale}=g;
    g.resetBattle();
    g.practice=true;
    const direction=boss.position.clone().set(0,0,1);
    const first=boss.hp;
    boss.receive(10000,direction,0,'rangedPurple');
    const zero=boss.hp;
    g.step(1/60);
    const second=[domain.phase,boss.phaseBar,boss.hp,boss.maxHP,g.state];
    boss.receive(10000,direction,0,'bluePressure');
    return {first,zero,second,threshold:boss.hp,state:finale.state, fired:boss.endgameArts.spaceFired};
  });
  assert.deepEqual(stages,{first:2100,zero:0,second:[2,2,1900,1900,'COMBAT'],threshold:475,state:'CLIMAX_41S',fired:false});
  await frame.page().keyboard.press('q');
  await frame.waitForFunction(() => game.finale.state==='CHANT' && (game.audio.purpleVoiceStartedAt!=null || !game.audio.purpleChantBuffer));
  const chant=await frame.evaluate(() => {
    const {boss,player,finale,audio}=game;
    const direction=boss.position.clone().set(0,0,1);
    const voiced=audio.getPurpleChantElapsed()!==null;
    finale.advanceChant(0);
    const before=finale.elapsed;
    boss.receive(100,direction,0,'punch');
    const hit=finale.elapsed;
    finale.advanceChant(0);
    const next=finale.elapsed;
    const afterHit=finale.chantBoost;
    boss.receive(14,null,0,'bluePressure');
    const afterDot=finale.chantBoost;
    const clock=audio.getPurpleChantElapsed;
    audio.getPurpleChantElapsed=()=>null;
    boss.receive(100,direction,0,'punch');
    const noVoice=finale.elapsed-next;
    audio.getPurpleChantElapsed=clock;
    finale.advanceChant(0);
    const monotonic=finale.elapsed>=next+noVoice-1e-6;
    const arts=boss.endgameArts;
    arts.spaceFired=true;
    game.practice=false;
    boss.stun=0;
    arts.queueBlood();
    arts.update(1/60);
    game.practice=true;
    const blood=arts.chantingBlood;
    boss.receive(95,direction,.45,'red');
    const interrupted=blood && !arts.chantingBlood;
    for(let i=0;i<10;i++)boss.receive(230,direction,.53,'rangedPurple');
    const hudFlash=finale.chantBoostFlash>0;
    return {voiced,before,hit,next,afterHit,afterDot,noVoice,monotonic,interrupted,hudFlash,boost:finale.chantBoost,max:finale.chantBoostMax,hp:boss.hp};
  });
  assert.equal(chant.voiced,true);
  assert.ok(chant.hit-chant.before>=.215 && chant.next>=chant.hit,JSON.stringify(chant));
  near(chant.afterHit,.22);
  near(chant.afterDot,.22);
  near(chant.noVoice,.22);
  near(chant.boost,chant.max);
  assert.equal(chant.hp,475);
  assert.ok(chant.monotonic && chant.interrupted && chant.hudFlash, JSON.stringify(chant));
  await frame.waitForFunction(() => game.finale.canDetonate);
  assert.equal(await frame.locator('#boss-hp').textContent(),'茈 · 引爆斩杀');
  await frame.page().keyboard.press('e');
  await frame.waitForFunction(() => game.finale.cinematic);
  assert.deepEqual(await frame.evaluate(() => [game.audio.purpleVoice,game.audio.purpleVoiceStartedAt]),[null,null]);
  await frame.waitForFunction(() => game.state==='GAMEOVER' && game.finale.victory);
  assert.deepEqual(await frame.evaluate(() => [
    game.boss.hp,document.querySelector('#boss-hp').textContent,
    ...[...document.querySelectorAll('#boss-phases i')].map(pip => pip.dataset.filled),
  ]),[0,'0 / 1900','false','false']);
  console.log(JSON.stringify({practiceExecution:{stages,chant,victory:true}}));
}

module.exports = async function phaseBars(browser, url, exposeGame, fit) {
  for (const [width,height,mobile,easy] of [[1024,580,false,true],[1440,900,false,false],[667,375,true,false],[844,390,true,false]]) {
    const {page,frame,errors}=await openGame(browser,url,exposeGame,width,height,mobile,easy?'剧情体验':'新宿决战');
    try {
      if(!mobile)await checkFirstBar(frame,easy?1400:2100,easy?1300:1900,easy?700:1100);
      if(width===1440)await checkBreakout(frame);
      await checkLayout(frame,fit,easy?1400:2100);
      if(width===1440)await practiceExecution(frame);
      assert.deepEqual(await frame.evaluate(() => [origin,networkCalls]),['null',[]]);
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
};
module.exports.practiceExecution=practiceExecution;
module.exports.openGame=openGame;
