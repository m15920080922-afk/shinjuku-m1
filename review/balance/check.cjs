const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { open, load, when, url } = require('../m2/browser.cjs');

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < .001, `${actual} ≠ ${expected}`);

async function banner(page, mode) {
  const condition = await page.waitForFunction(mode => {
    const overlay = document.querySelector('.domain-cutin-overlay');
    return !overlay.hidden && overlay.dataset.mode === mode && overlay.dataset.reveal === 'true' && overlay.dataset.flash === 'false';
  }, mode);
  await condition.dispose();
  const measured = await page.evaluate(() => {
    const get = selector => document.querySelector(selector);
    const style = selector => getComputedStyle(get(selector));
    const determinant = selector => {
      const { a, b, c, d } = new DOMMatrix(style(selector).transform);
      return a * d - b * c;
    };
    const box = get('.domain-cutin-overlay').getBoundingClientRect();
    return {
      bannerTop: box.top, hudBottom: get('#infinity').getBoundingClientRect().bottom,
      bannerBottom: box.bottom, screenHeight: innerHeight,
      gojo: determinant('.cutin-gojo img'), sukuna: determinant('.cutin-sukuna img'),
      frame: determinant('.cutin-sukuna'), label: determinant('.cutin-sukuna b'), name: determinant('.cutin-sukuna strong'),
      position: style('.cutin-sukuna img').objectPosition,
      visible: ['gojo', 'sukuna'].filter(side => style(`.cutin-${side}`).display !== 'none'),
      labels: [...get('.cutin-sukuna').querySelectorAll('b, strong')].map(element => element.textContent),
      loaded: ['gojo', 'sukuna'].every(side => get(`.cutin-${side} img`).naturalWidth > 0),
    };
  });
  assert.ok(measured.bannerTop >= 108 && measured.bannerTop - measured.hudBottom >= 4);
  assert.ok(measured.bannerBottom < measured.screenHeight / 2);
  if (mode !== 'sukuna') assert.ok(measured.gojo > 0);
  if (mode !== 'gojo') {
    assert.ok(measured.sukuna < 0 && measured.frame > 0 && measured.label > 0 && measured.name > 0);
    assert.equal(measured.position, '55% 26%');
  }
  assert.deepEqual(measured.labels, ['領域展開', '伏魔御廚子']);
  assert.deepEqual(measured.visible, mode === 'dual' ? ['gojo', 'sukuna'] : [mode]);
  assert.equal(measured.loaded, true);
  await page.screenshot({ path: path.join(__dirname, `banner-${mode}.png`) });
  return measured;
}

(async () => {
  const browser = await open();
  const errors = [], outside = [], results = {};
  const practice = async page => {
    await load(page, errors, outside);
    await page.keyboard.press('Shift+Digit9');
    await page.locator('#practice').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
  };
  try {
    const page = browser.pages()[0];
    await practice(page);
    assert.equal(await page.locator('#player-hp').textContent(), '1800 / 1800');
    assert.equal(await page.locator('#boss-hp').textContent(), '2600 / 2600');
    results.passive = await page.evaluate(() => {
      const p = session.player;
      p.applyDamage(500);
      p.updateStatus(2.49);
      const before = p.hp;
      p.updateStatus(.01);
      const threshold = p.hp;
      p.updateStatus(1);
      const oneSecond = p.hp;
      const healing = p.healing;
      p.applyDamage(50);
      p.updateStatus(1);
      const afterHit = p.hp;
      p.burnoutTimer = Infinity;
      p.updateStatus(3);
      const burnout = p.hp;
      p.burnoutTimer = 0;
      p.updateStatus(100);
      const capped = p.hp;
      p.applyDamage(500);
      session.boss.position.copy(p.position).add(p.position.clone().set(0, 0, -1.3));
      return { before, threshold, oneSecond, healing, afterHit, burnout, capped };
    });
    assert.deepEqual(results.passive, { before: 1300, threshold: 1300, oneSecond: 1320, healing: true, afterHit: 1270, burnout: 1270, capped: 1800 });
    await page.keyboard.press('4');
    await page.locator('#arena').click({ position: { x: 720, y: 465 } });
    await page.waitForFunction(() => session.player.flow > 0);
    results.flow = await page.evaluate(() => {
      const p = session.player;
      const flashHeal = p.hp - 1300;
      const remaining = p.flow;
      p.applyDamage(100);
      const before = p.hp;
      p.updateStatus(1);
      return { flashHeal, remaining, healAfterHit: p.hp - before };
    });
    assert.ok(results.flow.flashHeal >= 216 && results.flow.flashHeal < 219);
    assert.ok(results.flow.remaining > 7.9 && results.flow.remaining <= 8);
    closeTo(results.flow.healAfterHit, 35);
    await page.waitForFunction(() => document.querySelector('#player-meter').dataset.healing === 'true');

    await page.keyboard.press('6');
    await when(page, 'DOMAIN_REACT_WINDOW');
    await page.keyboard.press('g');
    results.dual = await banner(page, 'dual');
    await when(page, 'CLASH');
    await page.keyboard.press('6');
    await when(page, 'BURNOUT');
    results.domain = await page.evaluate(() => {
      const { player, boss, domain } = session;
      const hp = player.hp;
      domain.guarded(1);
      const shrineDPS = hp - player.hp;
      session.keys.add('KeyF');
      const guardedHP = player.hp;
      domain.guarded(.25);
      const guard = player.hp === guardedHP;
      session.keys.delete('KeyF');
      domain.repair();
      const repairCost = guardedHP - player.hp;
      const direction=boss.position.clone().set(0,0,0);
      boss.receive(boss.hp-1690, direction, 0, 'punch');
      boss.receive(95, direction, 0, 'red');
      const after1690=boss.hp;
      boss.receive(10000, direction, 0, 'punch');
      return { shrineDPS, guard, repairCost, after1690, phaseOneFloor: boss.hp };
    });
    closeTo(results.domain.shrineDPS, 24);
    closeTo(results.domain.repairCost, 50);
    assert.equal(results.domain.after1690, 1595);
    assert.equal(results.domain.phaseOneFloor, 1);
    assert.equal(results.domain.guard, true);
    await page.keyboard.press('g');
    results.gojo = await banner(page, 'gojo');
    await when(page, 'CLASH');
    assert.deepEqual(await page.evaluate(() => [session.domain.until, session.domain.maintenance]), [22, 528]);
    await page.close();

    const solo = await browser.newPage();
    await practice(solo);
    await solo.keyboard.press('6');
    results.sukuna = await banner(solo, 'sukuna');
    await when(solo, 'SHRINE_OPEN');
    await solo.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(outside.filter(request => !request.startsWith('blob:' + url)), []);
    fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 2));
    console.log(results);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
