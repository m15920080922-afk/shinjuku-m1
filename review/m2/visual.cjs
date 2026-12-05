const { open, load, snap, when, start } = require('./browser.cjs');

(async()=>{
  const browser=await open();
  const errors=[];
  try {
    const page=browser.pages()[0];
    await load(page,errors);
    await page.waitForTimeout(450);
    await snap(page,'01-cover');
    await start(page);
    await page.keyboard.press('KeyG');
    await when(page,'OPENING');
    await page.waitForFunction(()=>session.domain.elapsed>.24);
    await snap(page,'02-domain-opening');
    await when(page,'CLASH');
    await page.evaluate(()=>{session.boss.recover(99);session.boss.stun=session.boss.stunLength=9;});
    await page.waitForFunction(()=>session.domain.elapsed>4.8);
    await snap(page,'03-unlimited-void');
    await page.keyboard.press('6');
    await when(page,'REVEAL');
    await page.waitForFunction(()=>session.domain.elapsed>.27);
    await page.keyboard.press('5');
    await snap(page,'04-malevolent-shrine');
    await page.keyboard.press('5');
    await when(page,'BURNOUT');
    await page.keyboard.down('KeyF');
    await page.waitForFunction(()=>session.domain.guard);
    await snap(page,'05-simple-domain');
    await page.keyboard.up('KeyF');
    await page.keyboard.press('7');
    await when(page,'ZERO');
    await page.waitForFunction(()=>session.domain.elapsed>.15);
    await snap(page,'06-zero');
    await when(page,'SEAL');
    await page.waitForFunction(()=>session.domain.elapsed>.17);
    await snap(page,'07-sealed-portraits');
    await when(page,'SEALED');
    await page.keyboard.press('5');
    await page.mouse.move(824,545);
    await page.mouse.down();
    await page.mouse.move(940,522,{steps:12});
    await page.waitForTimeout(220);
    await snap(page,'08-horizontal-wheel');
    await page.mouse.up();
    if(errors.length)throw new Error(`${errors.length} browser errors`);
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
