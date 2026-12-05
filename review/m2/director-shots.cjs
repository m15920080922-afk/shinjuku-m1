const { open,load,snap,when,start }=require('./browser.cjs');

async function mountRig(page){
  await page.evaluate(()=>{
    const game=session;
    const baseline=game.camera.update.bind(game.camera);
    game.camera.update=(...args)=>{
      if(!window.reviewShot){baseline(...args);return;}
      const {eye,look,fov}=window.reviewShot;
      const camera=game.world.camera;
      camera.position.set(...eye);
      camera.up.set(0,1,0);
      camera.lookAt(...look);
      camera.fov=fov;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
    };
    const render=game.world.render.bind(game.world);
    game.world.render=dt=>{
      render(dt);
      if(!window.reviewFreeze)return;
      const {player,boss,effects}=game;
      const mode=window.reviewFreeze;
      const amp=boss.state==='DOMAIN_AMP_RUSH' && boss.rushStage==='striking' && boss.rushIndex===0 && boss.rushTime>.045 && player.position.distanceTo(boss.position)<2.8;
      const ink=effects.invertFrames===0 && player.flashText>0 && player.flashText<.388;
      if(mode==='amp'&&amp || mode==='white'&&effects.invertFrames>0 || mode==='ink'&&ink){
        window.reviewFreeze='';
        game.paused=true;
      }
    };
    document.querySelector('#freeze').style.display='none';
  });
}

async function posed(page, side=false){
  await page.evaluate(side=>{
    const game=session;
    game.paused=true;
    game.boss.ampTime=0;
    window.reviewShot=side?{eye:[4.48,1.36,1.67],look:[0,.98,0],fov:27}:{eye:[0,1.25,4.82],look:[0,.97,0],fov:27};
    const perpendicular=side?[.350,-.936]:[1,0];
    for(const [i,controller] of [game.player,game.boss].entries()){
      const x=(i?1:-1)*.69;
      controller.position.set(x*perpendicular[0],0,x*perpendicular[1]);
      controller.object.rotation.y=side ? .04 : (i ? -.14 : .14);
      controller.actor.update(.10,'idle',.54);
    }
    game.flames.update(.015,false);
    game.drawFrozen=true;
  },side);
  await page.waitForTimeout(95);
}

async function combatShots(page){
  await posed(page);
  await snap(page,'A1-双人正面近景');
  await posed(page,true);
  await snap(page,'A2-双人侧面近景');
  await page.evaluate(()=>{
    const game=session;
    window.reviewShot={eye:[3.38,1.46,2.26],look:[0,1.05,.96],fov:42};
    game.player.position.set(0,0,1.47);
    game.boss.position.set(0,0,-1.77);
    game.boss.recover(99);
    game.paused=false;
    window.reviewFreeze='amp';
  });
  await page.keyboard.press('1');
  await page.waitForFunction(()=>session.paused&&window.reviewFreeze==='');
  await snap(page,'B1-展延贴身压迫');

  await page.evaluate(()=>{
    const game=session;
    game.domain.clearMoves();
    game.player.position.set(0,0,.65);
    game.boss.position.set(0,0,-.58);
    game.boss.recover(99);
    game.boss.stun=game.boss.stunLength=2;
    window.reviewShot={eye:[2.74,1.42,1.14],look:[0,1.16,0],fov:45};
    window.reviewFreeze='white';
    game.paused=false;
  });
  await page.keyboard.press('4');
  await page.mouse.click(720,445);
  await page.waitForFunction(()=>session.paused&&window.reviewFreeze==='');
  await snap(page,'B2-黑闪双帧反色');
  await page.evaluate(()=>{window.reviewFreeze='ink';session.effects.invertFrames=0;session.paused=false;});
  await page.waitForFunction(()=>session.paused&&window.reviewFreeze==='');
  await snap(page,'B3-黑闪黑芯红边');
}

async function wheelShot(page){
  await page.evaluate(()=>{
    const game=session;
    game.effects.reset();
    game.player.flashText=0;
    game.player.flow=0;
    game.player.position.set(1.42,0,1.08);
    game.boss.position.set(-.35,0,-.24);
    game.boss.ampTime=0;
    game.boss.setAmpVisual(false);
    game.player.object.rotation.y=-.75;
    game.boss.object.rotation.y=.54;
    game.player.actor.update(.10,'idle',.43);
    game.boss.actor.update(.10,'idle',.67);
    game.flames.update(.015,false);
    window.reviewShot={eye:[2.50,3.50,3.75],look:[-.27,1.51,-.27],fov:36};
    game.drawFrozen=true;
  });
  await page.waitForTimeout(95);
  await snap(page,'E-Phase2水平魔虚罗');
}

async function domains(page){
  await page.evaluate(()=>{
    session.player.position.set(0,0,2.9);
    session.boss.position.set(0,0,-2.5);
    session.boss.recover(99);
  });
  await page.keyboard.press('KeyG');
  await when(page,'CLASH');
  await page.evaluate(()=>{
    session.boss.recover(99);
    session.boss.stun=session.boss.stunLength=9;
  });
  await page.waitForFunction(()=>session.domain.elapsed>5.74);
  await snap(page,'C-无量空处黑洞与裂纹');
  await page.keyboard.press('6');
  await when(page,'REVEAL');
  await page.waitForFunction(()=>session.domain.elapsed>.34);
  await page.keyboard.press('5');
  await snap(page,'D1-伏魔御厨子全景与熔断');
  await page.keyboard.press('5');
  await when(page,'BURNOUT');
  await page.keyboard.down('KeyF');
  await page.waitForFunction(()=>session.domain.guard);
  await page.evaluate(()=>{
    const g=session;
    g.boss.recover(99);
    const p=g.player.position;
    const f=g.domain.shrinePosition.clone().sub(p).setY(0).normalize();
    const eye=p.clone().addScaledVector(f,-8.9);
    eye.x-=f.z*.9;
    eye.z+=f.x*.9;
    const look=p.clone().addScaledVector(f,8.6);
    window.reviewShot={eye:eye.setY(3.10).toArray(),look:look.setY(3.21).toArray(),fov:55};
  });
  await page.waitForTimeout(180);
  await snap(page,'D2-简易领域法阵');
  await page.keyboard.up('KeyF');
}

(async()=>{
  const browser=await open();
  const errors=[];
  try{
    const page=browser.pages()[0];
    await load(page,errors);
    await mountRig(page);
    await start(page);
    await page.keyboard.press('7');
    await when(page,'SEALED');
    await combatShots(page);
    await wheelShot(page);
    console.log('portrait, pressure, Black Flash, wheel captured');
    await page.close();
    const sequel=await browser.newPage();
    await load(sequel,errors);
    await mountRig(sequel);
    await start(sequel);
    await domains(sequel);
    console.log('void, shrine, Simple Domain captured');
    if(errors.length)throw new Error(`${errors.length} browser errors`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
