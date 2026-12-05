const assert = require('node:assert/strict');
const path = require('node:path');
const { open, load } = require('../m2/browser.cjs');

const waitState = (page, state) => page.waitForFunction(state => session.finale.state === state, state);
const play = async (page, name, [dx, dz], exit) => {
  await page.keyboard.press('8');
  await waitState(page, 'CLIMAX_41S');
  await page.keyboard.press('q');
  await waitState(page, 'READY');
  await page.evaluate(([dx, dz]) => {
    const { boss, finale } = session;
    boss.position.set(finale.point.x - dx, 0, finale.point.z - dz);
    boss.object.rotation.y = 0;
    window.gazeReset = [];
    const clear = boss.clearFinaleGaze;
    boss.clearFinaleGaze = () => {
      const joints = boss.finaleGaze?.joints;
      clear.call(boss);
      if (joints) {
        boss.clearFinaleGaze = clear;
        gazeReset.push(joints.every(({ joint, base }) => joint.quaternion.angleTo(base) < 1e-6));
      }
    };
  }, [dx, dz]);
  await page.keyboard.press('e');
  await page.waitForFunction(() => session.finale.collided && session.boss.finaleGaze?.age >= .25);
  assert.ok(await page.evaluate(() => {
    const {boss,finale}=session;
    const dir=finale.gazeTarget.clone().sub(boss.position).setY(0).normalize();
    const yaw=boss.object.rotation.y;
    return !finale.closeup && Math.sin(yaw)*dir.x + Math.cos(yaw)*dir.z > .999;
  }));
  await page.waitForFunction(() => session.finale.closeup && session.finale.voiceProgress > .47);
  const metrics = await page.evaluate(() => {
    const { boss, finale, world } = session;
    const face = boss.finaleHeadPosition(.09);
    const target = finale.gazeTarget;
    const dir = target.clone().sub(boss.position).setY(0).normalize();
    const yaw = boss.object.rotation.y;
    const facing = dir.clone().set(Math.sin(yaw), 0, Math.cos(yaw));
    const head = boss.actor.bones.head;
    const headForward = dir.clone().set(0, 0, 1).applyQuaternion(head.getWorldQuaternion(head.quaternion.clone()));
    const viewAxis = world.camera.position.clone().sub(boss.position).setY(0).normalize();
    const lightAxis = world.realizationLight.position.clone().sub(face).normalize();
    return {
      alignment: facing.dot(dir), lift: Math.asin(headForward.y),
      headPitch: boss.actor.bones.head.rotation.x, torsoPitch: boss.actor.bones.torso.rotation.x,
      cameraAngle: viewAxis.angleTo(dir)*180/Math.PI, height: face.y-world.camera.position.y,
      face: face.clone().project(world.camera).toArray(), target: target.clone().project(world.camera).toArray(),
      light: lightAxis.dot(target.clone().sub(face).normalize()), lightIntensity:world.realizationLight.intensity,
    };
  });
  assert.ok(metrics.alignment > .999, JSON.stringify(metrics));
  assert.ok(metrics.lift > .21 && metrics.lift < .96 && metrics.headPitch < 0 && metrics.torsoPitch < 0, JSON.stringify(metrics));
  assert.ok(metrics.cameraAngle > 35 && metrics.cameraAngle < 45 && metrics.height > 0, JSON.stringify(metrics));
  for (const p of [metrics.face, metrics.target]) assert.ok(Math.abs(p[0]) < .96 && Math.abs(p[1]) < .96 && p[2] < 1, JSON.stringify(metrics));
  assert.ok(metrics.light > .999 && metrics.lightIntensity > 0, JSON.stringify(metrics));
  if (process.env.QA_GAZE_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.QA_GAZE_SCREENSHOTS, `${name}.png`) });

  if (exit === 'victory') {
    await waitState(page, 'VICTORY');
    assert.equal(await page.locator('#result').textContent(), '也就是说，是五条悟赢了');
    await page.locator('#restart').click();
  } else {
    await page.keyboard.press('Escape');
    await page.locator(exit === 'restart' ? '#reset-fight' : '#return-to-title').click();
  }
  if (exit !== 'title') await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
  else await page.waitForFunction(() => session.state === 'TITLE');
  assert.deepEqual(await page.evaluate(() => ({
    cleared: session.boss.finaleGaze === null, restored: gazeReset, standing: session.boss.position.y === 0 && session.boss.object.rotation.z === 0,
  })), { cleared: true, restored: [true], standing: true });
  console.log(JSON.stringify({ name, ...metrics, reset: exit }));
};

(async () => {
  const browser = await open(), errors = [];
  try {
    const page = browser.pages()[0];
    await load(page, errors);
    await page.keyboard.press('Shift+Digit9');
    await page.locator('#practice').click();
    await page.waitForFunction(() => session.state === 'COMBAT' && !session.transitioning);
    await play(page, 'front', [0, 4.5], 'victory');
    await play(page, 'behind', [0, -4.5], 'restart');
    await play(page, 'diagonal', [4.2, -3.8], 'title');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
