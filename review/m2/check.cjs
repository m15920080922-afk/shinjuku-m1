const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {open,load,when,start,root,viewport}=require('./browser.cjs');

const report={};
const errors=[], outside=[];
const press=(page,key)=>page.keyboard.press(key);
const ready=(page,round)=>page.waitForFunction(round=>session.domain.inClash&&session.domain.round===round,round);
const hp=(page)=>page.evaluate(()=>session.player.hp);
const controls=(page)=>page.evaluate(()=>({guard:session.domain.guard,stamina:session.domain.stamina,hp:session.player.hp,p:session.player.position.toArray()}));

async function place(page,player,boss,stun=0){
  await page.evaluate(({player,boss,stun})=>{
    const g=session;
    g.player.position.set(...player);
    g.boss.position.set(...boss);
    g.player.knockback.set(0,0,0);
    g.boss.knockback.set(0,0,0);
    g.player.stun=0;
    g.boss.stun=g.boss.stunLength=stun;
    g.boss.recover(99);
  },{player,boss,stun});
}

async function firstRound(page){
  await start(page);
  await page.evaluate(()=>session.boss.recover(99));
  await press(page,'KeyG');
  await when(page,'OPENING');
  assert.equal(await page.locator('.domain-opening').isVisible(),true);
  await ready(page,1);
  const opening=await page.evaluate(()=>({time:session.domain.until,radius:session.world.domain.shell.geometry.parameters.radius,wheel:session.boss.wheel.group.visible,timeElapsed:session.domain.elapsed}));
  assert.deepEqual([opening.time,opening.radius,opening.wheel],[9,24,false]);
  await place(page,[0,0,2.9],[0,0,-2.5],10);
  await page.waitForFunction(()=>session.world.domain.shell.material.uniforms.uCrackProgress.value>.67);
  await when(page,'REVEAL');
  const shrine=await page.evaluate(()=>{
    const d=session.domain, world=session.world;
    return {theme:world.theme, fog:[world.scene.fog.color.getHex(),world.scene.fog.density],distance:d.shrinePosition.distanceTo(session.boss.position),
      shards:session.effects.effects.find(x=>x.object.name==='BarrierShards')?.object.count};
  });
  assert.deepEqual([shrine.theme,...shrine.fog,shrine.shards],['malevolent_shrine',0x160407,.022,144]);
  assert.ok(Math.abs(shrine.distance-18)<.01);
  await when(page,'BURNOUT');
  await place(page,[0,0,2.9],[0,0,-2.5],4);
  const [h0,t0]=await page.evaluate(()=>[session.player.hp,session.domain.elapsed]);
  await press(page,'Space');
  await press(page,'KeyQ');
  await press(page,'KeyE');
  await page.waitForFunction(t0=>session.domain.elapsed>t0+.44,t0);
  const [h1,t1,charges,blue,red]=await page.evaluate(()=>[session.player.hp,session.domain.elapsed,session.player.charges,session.player.blue,session.player.reds.length]);
  assert.ok(Math.abs((h0-h1)/(t1-t0)-45)<.01);
  assert.deepEqual([charges,blue,red],[2,null,0]);
  assert.match(await page.locator('#infinity').textContent(),/无下限：OFF.*术式熔断/);
  await page.keyboard.down('KeyF');
  await page.keyboard.down('KeyW');
  await page.waitForFunction(()=>session.domain.guard);
  const g0=await controls(page);
  await page.waitForFunction(stamina=>session.domain.stamina<stamina-.42,g0.stamina);
  const g1=await controls(page);
  assert.equal(g1.hp,g0.hp);
  assert.deepEqual(g1.p,g0.p);
  assert.equal(await page.evaluate(()=>session.domain.effects.simple.visible),true);
  await press(page,'KeyR');
  await when(page,'READY');
  assert.equal(await hp(page),g1.hp-80);
  assert.equal(await page.evaluate(()=>session.domain.brainDamage),1);
  await page.waitForFunction(()=>document.querySelector('#infinity').textContent==='无下限：ACTIVE');
  await page.keyboard.up('KeyW');
  await page.keyboard.up('KeyF');
  report.firstRound={opening:true,openDuration:.65,shellSeconds:opening.time,shellRadius:opening.radius,shrine,damagePerSecond:45,lockedArts:true,simpleDomain:'immune and stationary',repairCost:80};
}

async function purple(page,remaining){
  await place(page,[0,0,2.9],[0,0,-2.5],5);
  await press(page,'KeyQ');
  await page.waitForFunction(()=>session.player.blue && session.player.machine.action==='IDLE');
  await press(page,'KeyE');
  await page.waitForFunction(remaining=>session.domain.maintenance===remaining,remaining);
}

async function secondRound(page){
  await press(page,'KeyG');
  await when(page,'OPENING');
  await ready(page,2);
  const before=await page.evaluate(()=>({seconds:session.domain.until,slot:session.domain.maintenance,amp:session.boss.amplified}));
  assert.deepEqual(before,{seconds:22,slot:600,amp:true});
  await purple(page,320);
  await page.waitForFunction(()=>session.player.machine.action==='IDLE');
  await place(page,[0,0,1.18],[0,0,0],5);
  await page.mouse.click(720,445);
  await page.waitForFunction(()=>session.player.machine.action==='ATTACK_1'&&session.player.machine.frame>=8);
  await page.mouse.click(720,445);
  await page.waitForFunction(()=>session.domain.maintenance===236);
  await page.waitForFunction(()=>session.player.cooldowns.BLUE===0 && session.player.cooldowns.RED===0);
  await purple(page,0);
  await when(page,'ZERO');
  assert.match(await page.locator('.domain-zero').textContent(),/0.01秒/);
  assert.equal(await page.evaluate(()=>session.effects.effects.length),0);
  await when(page,'BREAK');
  assert.equal(await page.evaluate(()=>session.effects.effects.some(x=>x.object.name==='BarrierShards')),true);
  await when(page,'SEAL');
  await page.waitForFunction(()=>document.querySelector('#portrait-gojo').getContext('2d').getImageData(195,70,1,1).data[3]===255);
  await when(page,'SEALED');
  assert.equal(await page.evaluate(()=>session.world.theme),'shinjuku');
  await press(page,'KeyG');
  assert.equal(await page.evaluate(()=>session.domain.state),'SEALED');
  const wheel=await page.evaluate(async()=>{
    const {Vector3,Quaternion,Box3}=await import('/node_modules/three/build/three.module.js');
    const wheel=session.boss.wheel.group;
    const normal=new Vector3(0,0,1).applyQuaternion(wheel.children[0].getWorldQuaternion(new Quaternion()));
    const size=new Box3().setFromObject(wheel,true).getSize(new Vector3());
    return {visible:wheel.visible,normalY:normal.y,localY:wheel.position.y,localZ:wheel.position.z,x:size.x,y:size.y,z:size.z};
  });
  assert.ok(wheel.visible && wheel.normalY>.999 && Math.abs(wheel.localY-2.25)<.028);
  assert.equal(wheel.localZ,-.22);
  assert.ok(wheel.x<.89&&wheel.z<.89&&wheel.y<.09,JSON.stringify(wheel));
  report.secondRound={seconds:22,slot:600,playerDamage:[280,38,46,280],zeroCut:true,climaxClearsCombatEffects:true,shadowBreak:true,portraits:true,wheel};
}

async function pressure(page){
  await place(page,[0,0,14],[0,0,-15]);
  await page.evaluate(()=>{session.boss.longSlash=false;session.boss.decisionIn=.02;});
  await page.waitForFunction(()=>session.boss.state==='BLINK_STEP'&&session.boss.ghostIndex>=2);
  await page.waitForFunction(()=>session.boss.state==='DISMANTLE'&&session.boss.emitted>=2);
  const volley=await page.evaluate(()=>session.boss.slashCount);
  assert.ok(volley===2||volley===3);

  await place(page,[-7.5,0,-.6],[-7.5,0,-8.6]);
  await press(page,'2');
  await page.waitForFunction(()=>session.world.arena.pillars[0].cut);
  assert.equal(await page.evaluate(()=>session.boss.slashCount),3);
  await page.evaluate(()=>{session.boss.slashes.length=0;});
  await place(page,[0,0,1.7],[0,0,-1.7]);
  await page.evaluate(()=>{
    const s=session.boss;
    session.player.hp=session.player.maxHP;
    window.rushAttempts=[];
    const hit=s.rushStrike.bind(s);
    s.rushStrike=(move,p,d)=>{rushAttempts.push(move.damage); return hit(move,p,d);};
  });
  const before=await hp(page);
  await press(page,'1');
  await page.waitForFunction(()=>rushAttempts.length===3);
  const attempts=await page.evaluate(()=>rushAttempts);
  assert.deepEqual(attempts,[85,110,140]);
  const actualRushHpLoss=before-await hp(page);
  assert.ok(actualRushHpLoss>0);
  assert.equal(await page.evaluate(()=>session.boss.wheel.group.children[0].children[0].material.color.getHex()),0x16161b);
  assert.equal(await page.evaluate(()=>Boolean(session.boss.aura)),false);
  await page.waitForFunction(()=>session.boss.state==='STALK_STRAFE');
  await page.evaluate(()=>session.boss.recover(99));
  try { await page.waitForFunction(()=>!session.boss.amplified,null,{timeout:8500}); }
  catch(error){
    console.error(await page.evaluate(()=>({state:session.state,phase:session.domain.phase,boss:session.boss.state,amp:session.boss.ampTime,hp:session.player.hp,paused:session.paused,time:session.time})));
    throw error;
  }
  const turn=await page.evaluate(()=>session.boss.turns);
  await press(page,'3');
  await page.waitForFunction(turn=>Math.abs(session.boss.wheel.group.rotation.y+(turn+1)*Math.PI/4)<.001,turn);
  assert.equal(await page.evaluate(()=>session.boss.turns),turn+1);

  await place(page,[0,0,1.15],[0,0,0],5);
  await page.evaluate(()=>{
    const render=session.world.render.bind(session.world);
    window.invertFrames=0;
    session.world.render=dt=>{if(session.world.impactPass.uniforms.uInvert.value===1)invertFrames++;return render(dt);};
  });
  await press(page,'4');
  await page.mouse.click(720,445);
  await page.waitForFunction(()=>session.player.machine.hit&&session.player.flow>0);
  await press(page,'Space');
  await page.waitForFunction(()=>session.player.machine.action==='DASH'&&invertFrames===2);
  await press(page,'5');
  const clock=await page.evaluate(()=>session.time);
  await page.waitForTimeout(240);
  assert.equal(await page.evaluate(()=>session.time),clock);
  await press(page,'5');
  await page.waitForFunction(clock=>session.time>clock,clock);

  const counter=await page.evaluate(()=>{
    const s=session.boss,p=session.player;
    p.position.set(0,0,2);s.position.set(0,0,0);s.closeHits=s.counterAt=0;
    const random=Math.random;
    try{Math.random=()=>.21;for(let i=0;i<5;i++)s.receive(38,p.position.clone().set(0,0,1),.12,'punch');}
    finally{Math.random=random;}
    return s.state;
  });
  assert.equal(counter,'ARMORED_BACKSTEP');
  report.pressure={blinkAfterimages:true,volley,debugVolley:3,rush:attempts,actualRushHpLoss,ampShellRemoved:true,turnAxis:'Y',blackImpactFrames:2,dashCancel:true,pause:true,counter};
}

async function failureBranch(browser){
  const page=await browser.newPage();
  try{
    await load(page,errors,outside);
    await start(page);
    await page.evaluate(()=>session.boss.recover(99));
    await when(page,'OPENING');
    const engagement=await page.evaluate(()=>session.domain.engagement);
    assert.ok(Math.abs(engagement-6)<.017);
    await ready(page,1);
    await press(page,'6');
    await when(page,'BURNOUT');
    await press(page,'KeyR');
    await when(page,'READY');
    await place(page,[0,0,2.9],[0,0,-2.5],6);
    await ready(page,2);
    await place(page,[0,0,2.9],[0,0,-2.5],24);
    await when(page,'REVEAL');
    assert.equal(await page.evaluate(()=>session.domain.round),2);
    await when(page,'BURNOUT');
    await page.evaluate(()=>{session.domain.stamina=.12;});
    await page.keyboard.down('KeyF');
    await page.waitForFunction(()=>session.domain.depleted&&!session.domain.guard);
    await page.keyboard.up('KeyF');
    for(let brain=2;brain<=3;brain++){
      await press(page,'KeyR');
      await when(page,'READY');
      assert.equal(await page.evaluate(()=>session.domain.brainDamage),brain);
      await press(page,'6');
      await ready(page,2);
      await press(page,'6');
      await when(page,'BURNOUT');
    }
    await press(page,'KeyR');
    await page.waitForFunction(()=>session.state==='GAMEOVER');
    assert.match(await page.locator('#result').textContent(),/脑损伤.*败北/);
    await page.locator('#restart').click();
    await page.waitForFunction(()=>session.state==='COMBAT'&&!session.transitioning);
    assert.deepEqual(await page.evaluate(()=>[session.domain.phase,session.domain.brainDamage,session.world.theme]),[1,0,'shinjuku']);
    await press(page,'6');
    await ready(page,1);
    await press(page,'7');
    await when(page,'ZERO');
    await when(page,'SEALED');
    report.failureBranch={automaticOpener:engagement,automaticTightAfter:4,tightTimeout:22,guardExhaustion:true,brainLimit:3,fourthRetryDefeat:true,restart:true,debugAdvance:true,debugZero:true};
  }finally{await page.close();}
}

async function staticBuild(browser){
  const dist=path.join(root,'dist'), mount='/releases/shinjuku/m2/';
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css'};
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const file=path.resolve(dist,pathname.slice(mount.length)||'index.html');
    if(!pathname.startsWith(mount)||!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=`http://127.0.0.1:${server.address().port}${mount}`;
  const page=await browser.newPage(), requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('request',request=>requests.push(request.url()));
  try{
    await page.goto(address);
    await page.locator('#start').click();
    await page.waitForFunction(()=>document.body.dataset.state==='COMBAT');
    await page.waitForTimeout(330);
    await press(page,'6');
    await page.waitForFunction(()=>document.querySelector('#domain-status').dataset.state==='CLASH');
    assert.ok(requests.every(url=>url.startsWith(address)||url.startsWith('data:')));
    report.dist={mount,requestCount:requests.length,externalRequests:0,domainScene:true};
  }finally{await page.close();server.close();}
}

(async()=>{
  const browser=await open();
  try{
    const page=browser.pages()[0];
    await load(page,errors,outside);
    const output=path.join(__dirname,'results.json');
    if(process.argv.includes('--climax')){
      await start(page);
      await press(page,'6');
      await ready(page,1);
      await press(page,'6');
      await when(page,'BURNOUT');
      await press(page,'KeyR');
      await when(page,'READY');
      await secondRound(page);
      await staticBuild(browser);
      assert.deepEqual(errors,[]);
      assert.deepEqual(outside,[]);
      const previous=JSON.parse(fs.readFileSync(output,'utf8'));
      fs.writeFileSync(output,JSON.stringify({...previous,...report},null,2));
      console.log('climax handoff and final distribution validated');
      return;
    }
    await firstRound(page);
    console.log('first round passed');
    await secondRound(page);
    console.log('second round passed');
    await pressure(page);
    console.log('pressure and M1 regressions passed');
    await page.close();
    await failureBranch(browser);
    console.log('failure branch, retries and automatic triggers passed');
    await staticBuild(browser);
    assert.deepEqual(errors,[]);
    assert.deepEqual(outside,[]);
    Object.assign(report,{viewport,errors,externalRequests:outside});
    fs.writeFileSync(output,JSON.stringify(report,null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error,report);process.exitCode=1;});
