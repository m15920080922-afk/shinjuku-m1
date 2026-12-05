const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {open,load,root,url,omitVoice}=require('../m2/browser.cjs');

const chantFile='assets/audio/vo_purple_chant.mp3';
const shot=(page,name)=>page.screenshot({path:path.join(__dirname,`${name}.png`)});
const status=(page,state)=>page.waitForFunction(state=>session.finale.state===state,state,{timeout:25000});

async function layout(page){
  return page.evaluate(()=>{
    const {arena}=session.world, {boss}=session;
    return {
      columns:arena.pillars.map(({cap,cut})=>[cap.parent.visible,cut,...cap.position.toArray(),...cap.rotation.toArray()]),
      city:[arena.city.visible,arena.city.children.filter(tower=>tower.isGroup&&tower.visible).length],
      road:[arena.street.visible,arena.street.material.uuid],
      scorched:arena.scorched?.group.visible??false,
      stance:[boss.position.y,boss.object.rotation.x,boss.object.rotation.z],
    };
  });
}

async function practice(page){
  await page.keyboard.press('Shift+Digit9');
  await page.locator('#practice').click();
  await page.waitForFunction(()=>session.state==='COMBAT'&&!session.transitioning);
}

async function captureTimeline(page){
  await page.evaluate(()=>{
    const {audio,world,finale}=session;
    const originalRender=world.render.bind(world);
    const events=window.cinematic={impact:[],cues:[],frames:{},snapshots:{}};
    for(const name of ['triggerSingularitySilence','playUnlimitedPurpleBoom','jumpToClimax']){
      const original=audio[name].bind(audio);
      audio[name]=(...args)=>{events.cues.push([name,finale.elapsed,...args]);return original(...args);};
    }
    world.render=dt=>{
      originalRender(dt);
      if(!finale.cinematic||session.paused)return;
      const t=finale.elapsed;
      const impact=world.impactPass.uniforms.uComicStrike.value;
      if(impact===1)events.impact.push(t);
      const stages=[['01-red-flight',t>=.24&&t<.45],['02-collapse',t>=.69&&t<.90],['03-hi-contrast',impact===1],
        ['04-annihilation',t>=1.43&&t<1.70],['05-after-whiteout',t>=3.35&&t<3.60],['06-scorched',t>=4.45]];
      for(const [name,active] of stages){
        if(active&&!events.frames[name])events.frames[name]=world.renderer.domElement.toDataURL('image/png');
      }
      if(t>.59&&t<.88)events.snapshots.silence=audio.masterGain.gain.value;
      if(t>1.53&&t<1.71)events.snapshots.boom={
        fov:world.camera.fov, radius:finale.effects.blast.scale.x, music:audio.musicGain.gain.value,
        cutoff:audio.musicFilter.frequency.value, musicAge:audio.context.currentTime-audio.music.startedAt,
      };
      if(t>=1.75&&t<2.05)events.snapshots.whiteout={
        opacity:finale.whiteout, hp:session.boss.hp, city:world.arena.city.visible,
        road:world.arena.street.visible, columns:world.arena.pillars.filter(({cap})=>cap.parent.visible).length,
        stumps:world.arena.scorched.stumps.length, fallen:session.boss.object.rotation.z,
      };
    };
  });
}

async function goToChant(page){
  await page.keyboard.press('8');
  await status(page,'CLIMAX_41S');
  assert.equal(await page.evaluate(()=>session.boss.hp),650);
  await page.keyboard.press('q');
  await status(page,'CHANT');
}

async function playDev(page){
  const errors=[],outside=[];
  await omitVoice(page,'vo_sukuna_realize.mp3');
  await load(page,errors,outside);
  await practice(page);
  const original=await layout(page);
  await page.waitForFunction(()=>session.audio.purpleChantBuffer&&session.audio.music,null,{timeout:10000});
  await goToChant(page);
  await page.waitForFunction(()=>session.finale.elapsed>.35);
  const chant=await page.evaluate(()=>{
    const {audio,finale}=session;
    return {length:finale.duration,decoded:audio.getPurpleChantDuration(),voice:!!audio.purpleVoice,
      bgm:audio.musicGain.gain.value,cutoff:audio.musicFilter.frequency.value,meshes:finale.effects.rocks.filter(rock=>rock.mesh).length};
  });
  assert.ok(chant.voice&&chant.length===chant.decoded&&chant.decoded>6.8);
  assert.ok(Math.abs(chant.bgm-.013)<.001&&Math.abs(chant.cutoff-250)<1);
  assert.ok(chant.meshes>=36);
  await page.waitForFunction(()=>session.finale.elapsed>1.8);
  const airborne=await page.evaluate(()=>session.finale.effects.rocks.filter(rock=>rock.mesh?.position.y>1).length);
  assert.ok(airborne>=36,airborne);
  await page.keyboard.press('5');
  await page.waitForFunction(()=>session.paused&&session.audio.context.state==='suspended');
  const paused=await page.evaluate(()=>[session.finale.elapsed,session.audio.getPurpleChantElapsed()]);
  await page.waitForTimeout(320);
  assert.deepEqual(await page.evaluate(()=>[session.finale.elapsed,session.audio.getPurpleChantElapsed()]),paused);
  await page.keyboard.press('5');
  await page.waitForFunction(()=>session.finale.verseCue===4&&session.finale.state==='CHANT');
  await shot(page,'00-chant');
  await status(page,'READY');
  await page.waitForFunction(()=>Math.abs(session.audio.musicGain.gain.value-.091)<.001);
  const ready=await page.locator('#finale-status strong').textContent();
  assert.equal(ready,'[E] 发射咏唱「赫」引爆无限制茈！');
  await captureTimeline(page);
  await page.keyboard.press('e');
  await status(page,'DESTRUCTION');
  await page.keyboard.down('w');
  await page.keyboard.press('g');
  assert.equal(await page.evaluate(()=>session.keys.size),0);
  await page.keyboard.up('w');
  await status(page,'VICTORY');
  assert.equal(await page.locator('#result').textContent(),'也就是说，是五条悟赢了');
  assert.equal(await page.locator('#battle-summary').isVisible(),true);
  assert.equal(await page.evaluate(()=>session.finale.elapsed),4.8);
  assert.equal(await page.evaluate(()=>session.world.impactPass.uniforms.uPrint.value),1);
  await shot(page,'07-victory');
  const {frames,...evidence}=await page.evaluate(()=>cinematic);
  assert.equal(evidence.impact.length,3);
  assert.ok(evidence.impact.every((time,i)=>Math.abs(time-[.92,.975,1.03][i])<.065));
  assert.deepEqual(evidence.cues.map(cue=>cue[0]),['triggerSingularitySilence','playUnlimitedPurpleBoom','jumpToClimax']);
  assert.ok(Math.abs(evidence.cues[0][1]-.45)<.02&&evidence.cues[0][2]===.24);
  assert.ok(Math.abs(evidence.cues[1][1]-1.15)<.02);
  assert.equal(evidence.snapshots.silence,0);
  const {boom,whiteout}=evidence.snapshots;
  assert.equal(boom.fov,72);
  assert.ok(boom.radius>30&&boom.musicAge<1.2&&Math.abs(boom.music-.26)<.001&&boom.cutoff>19990);
  assert.equal(whiteout.opacity,1);
  assert.equal(whiteout.hp,0);
  assert.equal(whiteout.city,false);
  assert.equal(whiteout.road,false);
  assert.equal(whiteout.columns,0);
  assert.equal(whiteout.stumps,3);
  assert.ok(Math.abs(whiteout.fallen)>1.3);
  for(const [name,data] of Object.entries(frames))fs.writeFileSync(path.join(__dirname,`${name}.png`),Buffer.from(data.split(',')[1],'base64'));
  await page.locator('#restart').click();
  await page.waitForFunction(()=>session.state==='COMBAT'&&!session.transitioning);
  assert.deepEqual(await layout(page),original);
  assert.equal(await page.locator('#player-hp').textContent(),'1800 / 1800');
  assert.equal(await page.locator('#boss-hp').textContent(),'2600 / 2600');
  await shot(page,'08-restored');
  assert.deepEqual(errors,[]);
  assert.deepEqual(outside.filter(request=>!request.startsWith('blob:'+url)),[]);
  return {chant,airborne,...evidence,restored:true};
}

async function playDist(page){
  const local='http://127.0.0.1:5417/';
  const errors=[],requested=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.route('**/*',route=>{
    const target=route.request().url();
    requested.push(target);
    return target.startsWith(local)||target.startsWith('blob:'+local)||target.startsWith('data:')?route.continue():route.abort();
  });
  await page.goto(local);
  const original=fs.readFileSync(path.join(root,'public',chantFile));
  const bundled=Buffer.from(await page.evaluate(()=>window.__SHINJUKU_ASSETS__.audio['vo_purple_chant.mp3']),'base64');
  assert.deepEqual(bundled,original);
  await page.keyboard.press('Shift+Digit9');
  await page.locator('#practice').click();
  await page.waitForFunction(()=>document.body.dataset.state==='COMBAT');
  await page.waitForTimeout(360);
  await page.keyboard.press('8');
  await page.waitForFunction(()=>document.querySelector('#finale-status strong').textContent.includes('[Q]'));
  await page.keyboard.press('q');
  await page.waitForFunction(()=>document.querySelector('#finale-status').dataset.ready==='true');
  await page.keyboard.press('e');
  await page.locator('#continue-story').click({timeout:20000});
  assert.equal(await page.locator('#chapter-title').textContent(),'第 236 话');
  await page.locator('#return-to-fight').click();
  await page.waitForFunction(()=>document.body.dataset.state==='COMBAT');
  assert.equal(await page.locator('#player-hp').textContent(),'1800 / 1800');
  assert.deepEqual(errors,[]);
  assert.ok(requested.every(target=>target.startsWith(local)||target.startsWith('data:')||target.startsWith('blob:'+local)));
  return {bytes:bundled.length,sha256:crypto.createHash('sha256').update(bundled).digest('hex'),localRequests:requested.length,chapterReturn:true};
}

(async()=>{
  const browser=await open();
  try{
    const page=browser.pages()[0];
    const dev=await playDev(page);
    console.log(dev);
    await page.close();
    const dist=await playDist(await browser.newPage());
    console.log(dist);
    fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify({dev,dist},null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
