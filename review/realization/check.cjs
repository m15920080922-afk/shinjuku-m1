const assert=require('node:assert/strict');
const path=require('node:path');
const {open,load,url,omitVoice}=require('../m2/browser.cjs');

const stage=(page,state)=>page.waitForFunction(state=>session.finale.state===state,state);
const stable=page=>page.waitForFunction(()=>session.state==='COMBAT'&&!session.transitioning);
const save=(page,name)=>page.screenshot({path:path.join(__dirname,name+'.png')});
const healthFloor=page=>page.evaluate(()=>{
  session.player.applyDamage(10000);
  return session.player.hp;
});

async function chant(page){
  await page.keyboard.press('8');
  await stage(page,'CLIMAX_41S');
  await page.keyboard.press('q');
  await stage(page,'CHANT');
  assert.equal(await healthFloor(page),1);
  await stage(page,'READY');
  assert.equal(await healthFloor(page),1);
  await page.keyboard.press('e');
  await stage(page,'DESTRUCTION');
}

async function pausedVoice(page,key,menu){
  await page.keyboard.press(key);
  await page.waitForFunction(menu=>(menu?session.state==='PAUSED':session.paused)
    && session.audio.context.state==='suspended',menu);
  const paused=()=>[session.audio.getSukunaRealizeElapsed(),session.finale.elapsed,session.audio.context.currentTime];
  const at=await page.evaluate(paused);
  assert.ok(at[0]>0);
  await page.waitForTimeout(340);
  assert.deepEqual(await page.evaluate(paused),at);
}

async function narrated(page){
  await page.evaluate(()=>{
    const {audio,world,finale}=session;
    window.realization={events:[],frames:0,offsets:[]};
    const startSource=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
      if(this.loop&&this.buffer?.duration>140)realization.offsets.push(args[1]??0);
      return startSource.apply(this,args);
    };
    for(const name of ['playSukunaRealizeVoice','triggerSingularitySilence','playUnlimitedPurpleBoom']){
      const original=audio[name].bind(audio);
      audio[name]=(...args)=>{realization.events.push([name,finale.elapsed,...args]);return original(...args);};
    }
    const render=world.render.bind(world);
    world.render=dt=>{
      render(dt);
      if(finale.impact===1)realization.frames++;
    };
  });
  await page.waitForFunction(()=>session.audio.getSukunaRealizeDuration()>0,null,{timeout:10000});
  const length=await page.evaluate(()=>session.audio.getSukunaRealizeDuration());
  await chant(page);
  await page.waitForFunction(()=>session.finale.voiceProgress>.09);
  assert.equal(await page.locator('#narration').textContent(),'此刻，苍赫在宿傩眼前完成了交叠……');
  const playback=await page.evaluate(()=>{
    const audio=session.audio;
    window.voice=audio.realizeVoice.source;
    return [audio.realizeVoice.source.playbackRate.value,audio.musicFilter.frequency.value,audio.musicGain.gain.value];
  });
  assert.equal(playback[0],1);
  assert.equal(playback[1],250);
  assert.ok(Math.abs(playback[2]-.013)<.001);
  await save(page,'01-overlap');
  await pausedVoice(page,'Escape',true);
  await page.locator('#resume-fight').click();
  await page.waitForFunction(()=>session.finale.voiceProgress>.54);
  assert.equal(await page.locator('#narration').textContent(),'宿傩明白，自己再也没有任何机会阻止「茈」的诞生。');
  assert.ok(await page.evaluate(()=>session.audio.realizeVoice.source===voice && session.world.realizationLight.intensity>0));
  await save(page,'02-realization');
  await pausedVoice(page,'5',false);
  await page.keyboard.press('5');
  await page.waitForFunction(()=>session.finale.silenced);
  assert.equal(await page.locator('#narration').isVisible(),false);
  await page.waitForFunction(()=>session.finale.scorched);
  await stage(page,'VICTORY');
  assert.equal(await page.locator('#result').textContent(),'也就是说，是五条悟赢了');
  const result=await page.evaluate(()=>realization);
  assert.equal(result.frames,3);
  assert.deepEqual(result.events.map(event=>event[0]),['playSukunaRealizeVoice','triggerSingularitySilence','playUnlimitedPurpleBoom']);
  assert.equal(result.events[0][1],.42);
  assert.ok(Math.abs(result.events[1][1]-(.42+length))<.002);
  assert.equal(result.events[1][2],.22);
  assert.ok(Math.abs(result.events[2][1]-(.42+length+.25))<.025);
  assert.equal(result.offsets.at(-1),140);
  await save(page,'03-victory');
  return {length, ...result};
}

(async()=>{
  const browser=await open(),errors=[],outside=[];
  try{
    const page=browser.pages()[0];
    await load(page,errors,outside);
    await page.keyboard.press('Shift+Digit9');
    await page.locator('#practice').click();
    await stable(page);
    const evidence=await narrated(page);
    await page.locator('#restart').click();
    await stable(page);
    await page.waitForFunction(()=>session.audio.getSukunaRealizeDuration()>0);
    await chant(page);
    await page.waitForFunction(()=>session.finale.voiceProgress>.30);
    await pausedVoice(page,'Escape',true);
    await page.evaluate(()=>{window.closedContext=session.audio.context;});
    await page.locator('#return-to-title').click();
    await page.waitForFunction(()=>session.state==='TITLE'&&closedContext.state==='closed');
    assert.ok(await page.evaluate(()=>!session.audio.context&&!session.audio.realizeVoice));
    await page.close();

    const fallback=await browser.newPage();
    await omitVoice(fallback,'vo_sukuna_realize.mp3');
    await load(fallback,errors,outside);
    await fallback.keyboard.press('Shift+Digit9');
    await fallback.locator('#practice').click();
    await stable(fallback);
    await chant(fallback);
    assert.equal(await fallback.evaluate(()=>session.finale.explosionAt),1.15);
    await stage(fallback,'VICTORY');
    assert.equal(await fallback.evaluate(()=>session.finale.elapsed),4.8);
    assert.deepEqual(outside.filter(request=>!request.startsWith('blob:'+url)),[]);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({...evidence,returnToTitle:true,fallback:true,healthFloor:true},null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
