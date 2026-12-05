const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {open,load,when,start,root,url:devUrl}=require('../m2/browser.cjs');

const errors=[], outside=[], result={};
const shot=(page,name)=>page.screenshot({path:path.join(__dirname,name+'.png')});

async function draco(page){
  const source=fs.readFileSync(path.join(root,'node_modules/three/examples/jsm/libs/draco/gltf/draco_encoder.js'),'utf8');
  const module={exports:{}};
  new Function('module','exports','require',source)(module,module.exports,require);
  const api=(module.exports.DracoEncoderModule||module.exports)({});
  const mesh=new api.Mesh(), meshBuilder=new api.MeshBuilder(), encoder=new api.Encoder(), output=new api.DracoInt8Array();
  meshBuilder.AddFacesToMesh(mesh,1,new Uint32Array([0,1,2]));
  meshBuilder.AddFloatAttributeToMesh(mesh,api.POSITION,3,3,new Float32Array([0,0,0,1,0,0,0,1,0]));
  const bytes=encoder.EncodeMeshToDracoBuffer(mesh,output);
  assert.ok(bytes>0);
  const data=Array.from({length:bytes},(_,i)=>output.GetValue(i)&255);
  for(const node of [output,encoder,meshBuilder,mesh])api.destroy(node);
  const vertices=await page.evaluate(async data=>{
    const {DRACOLoader}=await import('/node_modules/three/examples/jsm/loaders/DRACOLoader.js');
    const decoder=new DRACOLoader().setDecoderPath('./draco/');
    try {
      const geometry=await new Promise((resolve,reject)=>decoder.parse(Uint8Array.from(data).buffer,resolve,reject));
      const count=geometry.attributes.position.count;
      geometry.dispose();
      return count;
    } finally {decoder.dispose();}
  },data);
  assert.equal(vertices,3);
  result.draco={vertices,bytes};
}

async function boot(browser,practice=false){
  const page=await browser.newPage();
  await load(page,errors,outside);
  if(practice){
    await page.locator('#practice').click();
    await page.waitForFunction(()=>session.state==='COMBAT'&&!session.transitioning);
  }else await start(page);
  await page.evaluate(()=>session.boss.recover(99));
  return page;
}

async function banner(page,mode){
  const overlay=page.locator('.domain-cutin-overlay');
  await page.waitForFunction(mode=>{
    const overlay=document.querySelector('.domain-cutin-overlay');
    return !overlay.hidden && overlay.dataset.mode===mode && overlay.dataset.reveal==='true' && overlay.dataset.flash==='false';
  },mode);
  const bounds=await overlay.boundingBox();
  assert.ok(bounds.y>=85 && bounds.y+bounds.height<450);
  assert.equal(await overlay.locator('.cutin-gojo').isVisible(),mode!=='sukuna');
  assert.equal(await overlay.locator('.cutin-sukuna').isVisible(),mode!=='gojo');
  await shot(page,'banner-'+mode);
}

async function visual(browser){
  const page=await boot(browser);
  await draco(page);
  const art=await page.evaluate(async()=>{
    const {styleActor}=await import('/src/engine/ToonActors.js');
    const T=await import('/node_modules/three/build/three.module.js');
    const geometry=new T.BoxGeometry();
    geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(geometry.attributes.position.count*4),4));
    geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(Float32Array.from({length:geometry.attributes.position.count*4},(_,i)=>i%4===0?1:0),4));
    const skin=new T.SkinnedMesh(geometry,new T.MeshStandardMaterial());
    const bone=new T.Bone();skin.add(bone);skin.bind(new T.Skeleton([bone]));
    styleActor(skin);
    const landmark=session.world.domain.landmark;
    const actors=[session.player,session.boss].map(fighter=>{
      let toon=0,ink=0;
      fighter.actor.model.traverse(mesh=>{
        if(mesh.material?.isMeshToonMaterial)toon++;
        if(mesh.name.endsWith('Ink Outline'))ink++;
      });
      return {toon,ink};
    });
    return {actors,sharedSkeleton:skin.children[1].skeleton===skin.skeleton,external:landmark.external,
      height:new T.Box3().setFromObject(landmark.root,true).max.y,
      mouth:[landmark.core.material.color.getHex(),landmark.core.material.emissive.getHex(),landmark.core.material.emissiveIntensity]};
  });
  assert.ok(art.actors.every(actor=>actor.toon>0&&actor.toon===actor.ink));
  assert.equal(art.sharedSkeleton,true);
  assert.equal(art.external,true);
  assert.ok(Math.abs(art.height-14)<.02);
  assert.deepEqual(art.mouth,[0x1a0306,0x55060d,.45]);
  result.art=art;
  assert.equal(await page.locator('#player-hp').textContent(),'1200 / 1200');
  assert.equal(await page.locator('#boss-hp').textContent(),'3200 / 3200');
  const floor=await page.evaluate(()=>{
    const b=session.boss,hp=b.hp;
    b.receive(10000,b.position.clone().set(0,0,0),0,'punch');
    const held=b.hp;
    b.hp=hp;b.recover(99);
    return held;
  });
  assert.equal(floor,2080);
  result.phaseOneFloor=floor;
  await page.evaluate(()=>{
    const game=session;
    window.oldCamera=game.camera.update.bind(game.camera);
    game.camera.update=()=>{
      const camera=game.world.camera;
      camera.position.set(0,1.4,5.45);camera.lookAt(0,1,0);camera.fov=29;
      camera.updateProjectionMatrix();camera.updateMatrixWorld();
    };
    for(const [i,fighter] of [game.player,game.boss].entries()){
      fighter.position.set(i?1:-1,0,0);
      fighter.object.rotation.y=i?-.17:.17;
      fighter.actor.update(.11,'idle',.4);
    }
    game.paused=true;game.drawFrozen=true;game.flames.update(.015,false);
    document.querySelector('#freeze').style.display='none';
  });
  await page.waitForTimeout(150);
  await shot(page,'toon-actors');
  await page.evaluate(()=>{session.camera.update=oldCamera;session.paused=false;session.camera.initial=true;});
  await page.keyboard.press('6');
  await when(page,'DOMAIN_REACT_WINDOW');
  await page.keyboard.press('g');
  await page.evaluate(()=>{
    const render=session.world.render.bind(session.world);
    window.bannerFlashes=0;
    session.world.render=dt=>{if(document.querySelector('.domain-cutin-overlay').dataset.flash==='true')bannerFlashes++;return render(dt);};
  });
  await banner(page,'dual');
  await when(page,'CLASH');
  assert.equal(await page.evaluate(()=>bannerFlashes),2);
  await page.keyboard.press('6');
  await when(page,'REVEAL');
  await page.waitForFunction(()=>session.domain.elapsed>.32);
  await page.keyboard.press('5');
  await shot(page,'imported-shrine');
  await page.keyboard.press('5');
  await when(page,'BURNOUT');
  await page.keyboard.press('r');
  await page.keyboard.press('g');
  await banner(page,'gojo');
  await when(page,'CLASH');
  assert.equal(await page.evaluate(()=>session.domain.maintenance),550);
  result.banners={inversionFrames:2,maintenance:550};
  await page.close();

  const solo=await boot(browser);
  await solo.evaluate(()=>{
    const domain=session.domain,enter=domain.enter.bind(domain);
    window.reactionTimes={};
    domain.enter=state=>{reactionTimes[state]=[performance.now(),session.time];enter(state);};
  });
  await solo.keyboard.press('6');
  await banner(solo,'sukuna');
  const timing=await solo.evaluate(()=>{
    const [wall,sim]=reactionTimes.DOMAIN_REACT_WINDOW, [endWall,endSim]=reactionTimes.OPENING;
    return {wall:(endWall-wall)/1000,sim:endSim-sim};
  });
  assert.ok(timing.wall>1.43&&timing.wall<1.66);
  assert.ok(timing.sim>.16&&timing.sim<.27);
  result.reaction=timing;
  await when(solo,'SHRINE_OPEN');
  await solo.close();
}

async function staticBuild(browser){
  const mount='/releases/shinjuku/toon/';
  const dist=path.join(root,'dist');
  const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.mp3':'audio/mpeg','.wasm':'application/wasm','.glb':'model/gltf-binary'};
  const server=http.createServer((req,res)=>{
    const clean=new URL(req.url,'http://127.0.0.1').pathname;
    const file=path.resolve(dist,clean.slice(mount.length)||'index.html');
    if(!clean.startsWith(mount)||!file.startsWith(dist+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
    res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${server.address().port}${mount}`;
  const page=await browser.newPage(), requests=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  page.on('request',req=>requests.push(req.url()));
  try{
    await page.goto(url);
    await page.locator('#start').click();
    await page.waitForFunction(()=>document.body.dataset.state==='COMBAT');
    await page.waitForTimeout(370);
    await page.keyboard.press('Shift+Digit9');
    await page.keyboard.press('6');
    await page.waitForFunction(()=>document.querySelector('#domain-status').dataset.state==='SHRINE_OPEN');
    assert.ok(requests.includes(url+'assets/scene-data.js'));
    assert.ok(await page.evaluate(()=>window.__SHINJUKU_ASSETS__.draco.includes('DracoDecoderModule') && !!window.__SHINJUKU_ASSETS__.models.shrine));
    assert.ok(requests.every(entry=>!/\.(?:wasm|glb|gltf|m4a|mp3|jpg)$/.test(entry)));
    assert.ok(requests.every(entry=>entry.startsWith(url)||entry.startsWith('data:')||entry.startsWith('blob:'+url)));
    result.dist={mount,requests:requests.length,externalRequests:0,dracoJs:true};
  } finally {await page.close();server.close();}
}

async function finale(browser,practice){
  const page=await boot(browser,practice);
  if(practice){
    await page.keyboard.press('8');
  }else{
    await page.keyboard.press('7');
    await when(page,'SEALED');
    await page.evaluate(()=>{
      session.boss.hp=800;
      session.boss.recover(99);
      window.bloodCount=0;
      const arts=session.boss.endgameArts;
      const begin=arts.begin.bind(arts);
      arts.begin=attack=>{if(attack.name==='blood')bloodCount++;begin(attack);};
    });
  }
  await page.waitForFunction(()=>session.finale.state==='CLIMAX_41S');
  await page.keyboard.press('q');
  await page.waitForFunction(()=>session.finale.state==='CHANT');
  assert.ok(await page.evaluate(()=>session.player.blue.point.y>7));
  const started=await page.evaluate(()=>session.time-session.finale.elapsed);
  if(!practice){
    await page.waitForFunction(()=>session.finale.elapsed>2);
    const before=await page.evaluate(()=>session.finale.elapsed);
    await page.evaluate(()=>session.player.receive(55,session.player.position.clone().set(0,0,1)));
    assert.ok(await page.evaluate(before=>session.finale.elapsed>=before,before));
  }
  await page.waitForFunction(()=>session.finale.state==='READY');
  const chant=await page.evaluate(started=>session.time-started,started);
  assert.ok(chant>=5.98&&chant<6.13,chant);
  if(!practice)assert.equal(await page.evaluate(()=>bloodCount),2);
  else {
    assert.equal(await page.evaluate(()=>session.boss.state),'STALK_STRAFE');
    assert.equal(await page.locator('#player-hp').textContent(),'1200 / 1200');
    await shot(page,'finale-ready');
  }
  await page.keyboard.press('e');
  await page.waitForFunction(()=>session.finale.state==='DESTRUCTION');
  if(practice)await shot(page,'finale-purple');
  await page.waitForFunction(()=>session.state==='GAMEOVER'&&session.victoryRendered);
  assert.match(await page.locator('#result').textContent(),/胜利/);
  assert.equal(await page.evaluate(()=>session.audio.blueLoops.size),0);
  result[practice?'practice':'finale']={chant,win:true,...(practice?{noAI:true}:{bloodShots:2,hitDidNotReset:true})};
  await page.close();
}

(async()=>{
  const browser=await open();
  try{
    await visual(browser);
    console.log('Toon, shrine and three banners verified');
    await finale(browser,false);
    console.log('Normal finale verified');
    await finale(browser,true);
    await staticBuild(browser);
    assert.deepEqual(errors,[]);
    const external=outside.filter(request=>!request.startsWith('blob:'+devUrl));
    assert.deepEqual(external,[]);
    fs.writeFileSync(path.join(__dirname,'results.json'),JSON.stringify({...result,browserErrors:errors,externalRequests:external},null,2));
  }finally{await browser.close();}
})().catch(error=>{console.error(error,result);process.exitCode=1;});
