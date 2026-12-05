const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {open,load,when,start,root}=require('../m2/browser.cjs');
const report={};
const errors=[], outside=[];

async function setup(browser){
  const page=await browser.newPage();
  await load(page,errors,outside);
  await start(page);
  await page.waitForFunction(()=>session.audio.music&&session.audio.context.state==='running');
  await page.evaluate(()=>{
    const {boss,player,domain}=session;
    player.position.set(0,0,3);
    boss.position.set(0,0,-3);
    boss.recover(99);
    window.transitions=[];
    const enter=domain.enter.bind(domain);
    domain.enter=state=>{transitions.push({state,wall:performance.now(),sim:session.time});enter(state);};
  });
  return page;
}

async function cutin(page, mode, expected){
  const overlay=page.locator('.domain-cutin-overlay');
  await page.waitForFunction(mode=>document.querySelector('.domain-cutin-overlay').dataset.mode===mode,mode);
  await page.waitForFunction(expected=>session.audio.domainVo.length===expected,expected.length);
  const voices=await page.evaluate(()=>session.audio.domainVo.map(({name,pan,at})=>({name,pan:pan.pan.value,at})));
  assert.deepEqual(voices.map(v=>[v.name,Number(v.pan.toFixed(2))]),expected);
  if(voices.length===2)assert.equal(voices[0].at,voices[1].at);
  assert.equal(await overlay.getAttribute('data-reveal'),'false');
  await page.waitForFunction(()=>document.querySelector('.domain-cutin-overlay').dataset.reveal==='true');
  for(const [name] of expected) assert.equal(await overlay.locator(`.cutin-${name} img`).isVisible(),true);
  await page.screenshot({path:path.join(__dirname,`cutin-${mode}.png`)});
  return voices;
}

async function domainChecks(browser){
  let page=await setup(browser);
  await page.keyboard.press('6');
  await when(page,'DOMAIN_REACT_WINDOW');
  await page.waitForFunction(()=>session.audio.musicFilter.frequency.value<530);
  const mix=await page.evaluate(()=>({lowpass:session.audio.musicFilter.frequency.value,gain:session.audio.musicGain.gain.value}));
  assert.ok(Math.abs(mix.gain-.078)<.009);
  await page.screenshot({path:path.join(__dirname,'reaction.png')});
  await page.keyboard.press('g');
  report.dual=await cutin(page,'dual',[['sukuna',-.55],['gojo',.55]]);
  await when(page,'CLASH');
  const dualTime=await page.evaluate(()=>{
    const start=transitions.find(x=>x.state==='OPENING'), end=transitions.find(x=>x.state==='CLASH');
    return (end.wall-start.wall)/1000;
  });
  assert.ok(dualTime>2.43&&dualTime<2.68,dualTime);
  await page.keyboard.press('6');
  await when(page,'BURNOUT');
  await page.keyboard.press('r');
  await when(page,'READY');
  await page.keyboard.press('g');
  report.gojo=await cutin(page,'gojo',[['gojo',0]]);
  await when(page,'CLASH');
  assert.deepEqual(await page.evaluate(()=>[session.domain.round,session.domain.until,session.domain.maintenance]),[2,22,480]);
  await page.close();

  page=await setup(browser);
  await page.evaluate(()=>{session.boss.hp=session.boss.maxHP*.9;});
  await when(page,'DOMAIN_REACT_WINDOW');
  await when(page,'OPENING');
  const timing=await page.evaluate(()=>{
    const start=transitions.find(x=>x.state==='DOMAIN_REACT_WINDOW'), end=transitions.find(x=>x.state==='OPENING');
    return {real:(end.wall-start.wall)/1000,simulation:end.sim-start.sim};
  });
  assert.ok(timing.real>=1.45&&timing.real<1.65,JSON.stringify(timing));
  assert.ok(timing.simulation>.16&&timing.simulation<.27,JSON.stringify(timing));
  report.sukuna=await cutin(page,'sukuna',[['sukuna',0]]);
  await when(page,'SHRINE_OPEN');
  const hp=await page.evaluate(()=>{session.boss.recover(99); return {hp:session.player.hp,time:session.time};});
  await page.waitForFunction(start=>session.player.hp<start-10,hp.hp);
  const damageRate=await page.evaluate(before=>(before.hp-session.player.hp)/(session.time-before.time),hp);
  assert.ok(Math.abs(damageRate-32)<.01);
  assert.equal(await page.evaluate(()=>session.player.infinityActive),true);
  await page.keyboard.down('f');
  await page.waitForFunction(()=>session.domain.guard);
  const held=await page.evaluate(()=>session.player.hp);
  await page.waitForTimeout(230);
  assert.equal(await page.evaluate(()=>session.player.hp),held);
  await page.keyboard.up('f');
  await page.keyboard.press('g');
  await when(page,'OPENING');
  assert.equal(await page.evaluate(()=>session.domain.mode),'gojo');
  await when(page,'CLASH');
  report.reaction={...timing,dualSeconds:dualTime,mix,damageRate,guardBeforeBurnout:true,counterDomain:true};
  await page.close();
}

async function directAndFallback(browser){
  const page=await browser.newPage();
  await page.route('**/assets/audio/vo_gojo_domain.mp3',route=>route.fulfill({status:200,body:'fixture missing audio'}));
  await page.route('**/assets/images/domain_gojo.jpg',route=>route.fulfill({status:200,body:'fixture missing image'}));
  await load(page,errors,outside);
  await start(page);
  await page.evaluate(()=>{
    const g=session;
    window.fallback=0;
    const play=g.audio.play.bind(g.audio);
    g.audio.play=name=>{if(name==='domain')fallback++;play(name);};
    g.boss.receive(95,g.boss.position.clone().set(0,0,1),.45,'red');
  });
  await page.keyboard.press('g');
  await when(page,'OPENING');
  assert.equal(await page.evaluate(()=>session.domain.mode),'gojo');
  await page.waitForFunction(()=>fallback===1);
  assert.equal(await page.locator('.cutin-gojo img').isVisible(),false);
  await when(page,'VOID_HIT');
  const before=await page.evaluate(()=>({time:session.time,position:session.boss.position.toArray()}));
  await page.waitForFunction(()=>session.domain.state==='VOID_HIT'&&session.domain.elapsed>1.6);
  assert.deepEqual(await page.evaluate(()=>session.boss.position.toArray()),before.position);
  await when(page,'OPENING');
  assert.equal(await page.evaluate(()=>session.domain.mode),'sukuna');
  await when(page,'CLASH');
  report.direct={stunSeconds:2.2,fallback:true,rejoined:true};
  await page.close();
}

async function phaseTwo(browser){
  const page=await setup(browser);
  await page.keyboard.press('7');
  await when(page,'SEALED');
  await page.evaluate(()=>{
    const g=session;
    g.player.position.set(0,0,4);
    g.boss.position.set(0,0,-4);
    g.boss.stun=g.boss.stunLength=10;
    g.boss.recover(99);
  });
  for(let i=0;i<4;i++)await page.keyboard.press('3');
  await page.waitForFunction(()=>session.player.hp===660);
  assert.equal(await page.evaluate(()=>session.player.infinityActive),true);
  await page.evaluate(()=>{session.boss.endgameArts.elapsed=40.9;});
  await page.waitForFunction(()=>session.boss.endgameArts.windup?.attack.name==='blood');
  const bloodAt=await page.evaluate(()=>session.boss.endgameArts.elapsed);
  assert.ok(Math.abs(bloodAt-41)<.03);
  await page.waitForFunction(()=>document.querySelector('#narration').dataset.event==='domain-blood-guard');
  assert.equal(await page.evaluate(()=>session.player.hp),660);
  report.endgame={worldSlashDamage:340,bloodAt,bloodBlocked:true};

  await page.evaluate(()=>{
    const g=session;
    window.calls=[];
    for(const name of ['playBlueDash','startFloatingBlueLoop','stopFloatingBlueLoop','playRedCharge','playRedFire','playRedImpact','playHollowPurple']){
      const method=g.audio[name].bind(g.audio);
      g.audio[name]=(...args)=>{calls.push(name);return method(...args);};
    }
    g.player.position.set(0,0,2.9);
    g.boss.position.set(0,0,-2.5);
    g.boss.stun=g.boss.stunLength=20;
    g.player.knockback.set(0,0,0);
    g.player.stun=0;
  });
  await page.keyboard.press('e');
  await page.waitForFunction(()=>calls.includes('playRedImpact')&&session.player.machine.action==='IDLE');
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>calls.includes('playBlueDash')&&session.player.machine.action==='IDLE');
  await page.evaluate(()=>{
    session.player.position.set(0,0,2.9);
    session.boss.position.set(0,0,-2.5);
    session.boss.stun=session.boss.stunLength=20;
    session.boss.knockback.set(0,0,0);
    session.player.cooldowns.RED=0;
  });
  await page.keyboard.press('q');
  await page.waitForFunction(()=>session.audio.blueLoops.size===1&&session.player.machine.action==='IDLE');
  await page.keyboard.press('e');
  await page.waitForFunction(()=>calls.includes('playHollowPurple')&&session.audio.blueLoops.size===0);
  const audio=await page.evaluate(()=>({calls,channels:session.audio.whiteNoiseBuffer.numberOfChannels,duration:session.audio.pinkNoiseBuffer.duration}));
  assert.equal(audio.channels,2);
  assert.equal(audio.duration,2);
  assert.ok(audio.calls.indexOf('playRedCharge')<audio.calls.indexOf('playRedFire'));
  report.dsp=audio;
  const black=await page.evaluate(()=>{
    const g=session, p=g.player, b=g.boss;
    const rolls=[[.0152,0,0,false],[.0148,0,0,false],[.076,5,0,false],[.074,5,0,false],[0,5,.7,false],[.99,5,.7,true]];
    const original=Math.random;
    try{
      return rolls.map(([probability,flow,cooldown,forced])=>{
        p.position.set(0,0,1.15);b.position.set(0,0,0);
        p.direction=p.position.clone().set(0,0,-1);
        p.flow=flow;p.blackCooldown=cooldown;p.forceBlack=forced;
        p.machine.start('ATTACK_1');
        Math.random=()=>probability;
        p.strike('ATTACK_1',{damage:38,lunge:1.4,active:4,reach:1.62},1,false);
        return p.blackCooldown===1.2;
      });
    }finally{Math.random=original;}
  });
  assert.deepEqual(black,[false,true,false,true,false,true]);
  report.blackFlash={normal:.015,flow:.075,cooldown:1.2,debugBypass:true};
  await page.close();
}

async function staticBuild(browser){
  const mount='/releases/shinjuku/m3/';
  const dist=path.join(root,'dist');
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.mp3':'audio/mpeg'};
  const server=http.createServer((req,res)=>{
    const clean=new URL(req.url,'http://127.0.0.1').pathname;
    const file=path.resolve(dist,clean.slice(mount.length)||'index.html');
    if(!clean.startsWith(mount)||!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}${mount}`;
  const page=await browser.newPage(), requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>requests.push(req.url()));
  try{
    await page.goto(url);
    await page.locator('#start').click();
    await page.waitForFunction(()=>document.body.dataset.state==='COMBAT');
    await page.waitForTimeout(400);
    await page.keyboard.press('g');
    await page.waitForFunction(()=>document.querySelector('.domain-cutin-overlay').dataset.mode==='dual');
    assert.equal(await page.locator('.cutin-gojo img').isVisible(),true);
    assert.equal(await page.locator('.cutin-sukuna img').isVisible(),true);
    await page.waitForFunction(()=>document.querySelector('#domain-status').dataset.state==='CLASH');
    assert.ok(requests.every(entry=>entry.startsWith(url)||entry.startsWith('data:')));
    assert.equal(requests.filter(entry=>entry.endsWith('.mp3')).length,3);
    report.dist={mount,requests:requests.length,externalRequests:0};
  } finally {await page.close();server.close();}
}

(async()=>{
  const browser=await open();
  try{
    await domainChecks(browser);
    console.log('Domain timing, voice tracks and guard passed');
    await directAndFallback(browser);
    console.log('Direct hit and missing media fallback passed');
    await phaseTwo(browser);
    await staticBuild(browser);
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside,[]);
    fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify({...report,externalRequests:outside,browserErrors:errors},null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error,report);process.exitCode=1;});
