const assert = require('node:assert/strict');
const { open, load, start } = require('../m2/browser.cjs');

const presets = [
  { name:'剧情体验', chance:.25, duration:1.1, maintenance:700 },
  { name:'新宿决战', chance:.25, duration:1, maintenance:1100 },
  { name:'人外魔境', chance:.12, duration:.70, maintenance:1500 },
];

const near = (value, expected) => assert.ok(Math.abs(value-expected)<1e-6, `${value} != ${expected}`);

async function check(page, preset) {
  await page.locator('#difficulty-options').getByRole('button',{name:preset.name}).click();
  await start(page);
  const facts = await page.evaluate(({chance,duration}) => {
    const g=session, {domain,boss,player}=g;
    const originalRandom=Math.random;
    const roll=(value,action)=>{
      let draws=0;
      Math.random=()=>{draws++;return value;};
      try{action();return draws;}finally{Math.random=originalRandom;}
    };
    const direct=(value,protection)=>{
      g.resetBattle();
      if(protection==='amp')boss.ampTime=2;
      if(protection==='poise')boss.poiseUntil=2;
      domain.open(1,'gojo','direct');
      const draws=roll(value,()=>domain.inside());
      return [domain.state,boss.voidStunLeft,domain.voidStunCount,draws];
    };
    const miss=direct(chance);
    const missedCooldown=roll(0,()=>domain.recordDamage(1));
    const armor=boss.hard ? ['amp','poise'].map(protection=>direct(0,protection)) : [];
    const success=direct(chance-.001);
    g.time+=duration;
    domain.tick(1/60);
    const continuation=[domain.state,domain.mode,domain.voidStunCount,domain.voidStunReadyAt];
    g.resetBattle();
    domain.open(2,'gojo');
    const cinematicRolls=roll(0,()=>domain.tryVoidStun());
    domain.inside();
    boss.ampTime=0;
    const maintenance=domain.maintenance;
    const health=boss.hp;
    const checks=[];
    for(const at of [0,3.99,4,8,12]){
      g.time=at;
      roll(0,()=>boss.receive(1,boss.position.clone().set(0,0,0),0,'punch'));
      checks.push([domain.voidStunCount,boss.voidStunLeft]);
    }
    const damage=[health-boss.hp,maintenance-domain.maintenance];
    g.time=20;
    domain.open(1,'dual');
    domain.inside();
    const restartedDomainCount=domain.voidStunCount;
    player.cooldowns={ BLUE:7, RED:3.5, DASH:.5 };
    player.updateStatus(.2);
    const inside={...player.cooldowns};
    domain.enter('BEFORE');
    player.updateStatus(.2);
    const outside={...player.cooldowns};
    g.resetBattle();
    return {miss,missedCooldown,armor,success,continuation,maintenance,damage,checks,
      cinematicRolls,restartedDomainCount,inside,outside,reset:[domain.voidStunCount,domain.voidStunReadyAt,boss.voidStunUntil]};
  }, preset);
  assert.deepEqual(facts.miss,['CLASH',0,0,1]);
  assert.equal(facts.missedCooldown,0);
  for(const result of facts.armor)assert.deepEqual(result,['CLASH',0,0,0]);
  assert.deepEqual(facts.success,['VOID_HIT',preset.duration,1,1]);
  assert.deepEqual(facts.continuation,['OPENING','sukuna',1,4]);
  assert.equal(facts.maintenance,preset.maintenance);
  assert.deepEqual(facts.damage,[5,5]);
  assert.deepEqual(facts.checks.map(([count])=>count),[1,1,2,3,3]);
  for(const index of [0,2,3])near(facts.checks[index][1],preset.duration);
  assert.equal(facts.cinematicRolls,0);
  assert.equal(facts.restartedDomainCount,0);
  for(const [action,dt] of Object.entries({BLUE:.25,RED:.25,DASH:.2})) {
    near(({BLUE:7,RED:3.5,DASH:.5})[action]-facts.inside[action],dt);
    near(facts.inside[action]-facts.outside[action],.2);
  }
  assert.deepEqual(facts.reset,[0,0,0]);
  await page.keyboard.press('Escape');
  await page.locator('#return-to-title').click();
  console.log(JSON.stringify({ ...preset, ...facts }));
}

(async()=>{
  const browser=await open(), errors=[];
  try{
    const page=browser.pages()[0];
    await load(page,errors);
    for(const preset of presets)await check(page,preset);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
