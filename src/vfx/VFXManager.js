import * as T from 'three';
import { Debris } from './Debris.js';
import { BLUE, RED, BLACK_FLASH, PURPLE, up, forward, luminous, ribbon, arc, orb, stampArc, dispose, purpleMass } from './EffectGeometry.js';

const DODGE_GLOW_DURATION = .24;

export function worldCrescentTravel(age) {
  const t = T.MathUtils.clamp(age / .34, 0, 1);
  return 26 * (1 - (1 - t) ** 1.16);
}

export class VFXManager {
  constructor(world) {
    this.world = world;
    this.group = new T.Group();
    world.scene.add(this.group);
    this.debris = new Debris(this.group);
    this.chromatic = 0;
    this.speedBlur = 0;
    this.speedAmbient = 0;
    this.speedTime = 0;
    this.invertFrames = 0;
    this.hitStop = this.neuralFlash = 0;
    this.dodgeGlow = 0;
    this.effects = [];
  }

  stop(duration) { this.hitStop = Math.max(this.hitStop, duration); }
  colorSplit(power) { this.chromatic = Math.max(this.chromatic, power); }
  speedBurst(power = .65) { this.speedBlur = Math.min(1, Math.max(this.speedBlur, power)); }
  invert() { this.invertFrames = 2; }

  track(object, duration, tick) {
    this.group.add(object);
    this.effects.push({ object, duration, tick, age: 0 });
    return object;
  }

  update(dt, realDt = dt) {
    this.chromatic *= Math.exp(-13 * dt);
    this.speedBlur *= Math.exp(-8.5 * dt);
    if (this.speedBlur < .002) this.speedBlur = 0;
    this.speedTime += dt;
    this.neuralFlash = Math.max(0,this.neuralFlash-dt);
    this.dodgeGlow = Math.max(0, this.dodgeGlow - realDt);
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const effect = this.effects[i];
      effect.age += dt;
      const progress = effect.age / effect.duration;
      if (progress >= 1) {
        dispose(effect.object);
        this.effects.splice(i, 1);
      } else effect.tick?.(effect.object, progress, effect.age);
    }
    this.debris.update(dt);
    this.world.updateLights(dt);
  }

  prepareRender() {
    const uniforms = this.world.impactPass.uniforms;
    uniforms.uInvert.value = this.invertFrames > 0 ? 1 : 0;
    this.world.bloom.enabled = this.world.profile.bloom > 0 && this.invertFrames === 0;
    uniforms.uChromatic.value = this.chromatic;
    uniforms.uNeural.value = this.neuralFlash / .15;
    uniforms.uDodgeGlow.value = (this.dodgeGlow / DODGE_GLOW_DURATION) ** 2;
    uniforms.uSpeedBlur.value = Math.min(1, Math.max(this.speedBlur, this.speedAmbient));
    uniforms.uSpeedTime.value = this.speedTime;
    const ripple = this.effects.findLast(effect => effect.object.userData.refraction);
    uniforms.uRippleStrength.value = 0;
    if (ripple) {
      const camera = this.world.camera;
      const view = ripple.object.position.clone().applyMatrix4(camera.matrixWorldInverse);
      if (view.z < -.1) {
        const point = ripple.object.position.clone().project(camera);
        uniforms.uRippleUv.value.set(point.x * .5 + .5, point.y * .5 + .5);
        const t = ripple.age / ripple.duration;
        uniforms.uRippleStrength.value = (1 - t) ** 1.2 * .027;
        uniforms.uRippleRadius.value = (.19 + t * 1.35) / (-view.z * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * 2);
        uniforms.uAspect.value = camera.aspect;
      }
    }
  }

  afterRender() { if (this.invertFrames > 0) this.invertFrames--; }

  clearTransient() {
    for (const { object } of this.effects) dispose(object);
    this.effects = [];
    this.hitStop = this.chromatic = this.speedBlur = this.speedAmbient = this.invertFrames = this.neuralFlash = 0;
    this.dodgeGlow = 0;
    for (const light of this.world.lights) light.remaining = 0;
    this.world.updateLights(0);
  }

  reset() {
    this.clearTransient();
    this.debris.reset();
  }

  punch(point, direction, index, color = BLUE) {
    const start = index === 1 ? -.86 : -1.33;
    const end = index === 2 ? 2.1 : 1.15;
    const curve = arc(index === 2 ? 1.02 : .76, start, end, .53);
    const glow = new T.Mesh(ribbon(curve, index === 2 ? .16 : .105, forward), luminous(color, 2.65, .72));
    const edge = new T.Mesh(ribbon(curve, .024, forward), luminous(0xbdedff, 1.9, .9));
    const trail = new T.Group();
    trail.add(glow, edge);
    trail.position.copy(point);
    trail.quaternion.setFromUnitVectors(forward, direction);
    trail.rotateZ(index === 2 ? -1.15 : index === 1 ? .57 : -.64);
    this.track(trail, .19, (object, t) => {
      object.scale.setScalar(.76 + t * .71);
      object.position.addScaledVector(direction, t * .018);
      glow.material.opacity = .72 * (1 - t) ** 1.15;
      edge.material.opacity = .9 * (1 - t) ** 1.45;
    });
  }

  sparks(point, color, count = 8, length = 1, lifetime = .22, energy = 2.8, random = Math.random) {
    const group = new T.Group();
    const material = luminous(color, energy, .85);
    for (let i = 0; i < count; i++) {
      const vector = new T.Vector3(random() - .5, random() - .41, random() - .5).normalize();
      const tip = vector.multiplyScalar(length * (.3 + random() * .7));
      const points = [tip.clone().multiplyScalar(.15), tip.clone().multiplyScalar(.92), tip];
      group.add(new T.Mesh(ribbon(points, .018, up), material), new T.Mesh(ribbon(points, .012, forward), material));
    }
    group.position.copy(point);
    return this.track(group, lifetime, (object, t) => { object.scale.setScalar(.7 + t * 1.0); material.opacity = .86 * (1 - t); });
  }

  autoGuardImpact(arms, away) {
    const group = new T.Group();
    group.name = 'auto-guard';
    group.quaternion.setFromUnitVectors(forward, away.clone().negate());
    const steel = luminous(0xd7f6fa, .78, .82);
    const cyan = luminous(0x8edee7, .73, .66);
    const edge = new T.Mesh(ribbon(arc(.32, -.15, 1.23, .52), .018, forward), steel);
    const echo = new T.Mesh(ribbon(arc(.23, 2.76, 4.12, .53), .012, forward), cyan);
    edge.rotation.z = .62;
    echo.rotation.z = .62;
    group.add(edge, echo);
    for (let i = 0; i < 7; i++) {
      const angle = .58 + i * .22 + (i >= 4 ? Math.PI : 0);
      const length = .16 + (i % 4) * .062;
      const tip = new T.Vector3(Math.cos(angle), Math.sin(angle), (i % 3 - 1) * .35).multiplyScalar(length);
      const heel = tip.clone().multiplyScalar(.35);
      const knee = tip.clone().multiplyScalar(.72).add(new T.Vector3(.018, -.023, .016));
      group.add(new T.Mesh(ribbon([heel, knee, tip], .014, forward), i % 3 === 0 ? steel : cyan));
    }
    const anchor = () => group.position.copy(arms()).addScaledVector(away, -.14);
    anchor();
    this.track(group, .16, (_object, t) => {
      anchor();
      group.scale.setScalar(.83 + .44 * t);
      steel.opacity = .82 * (1 - t) ** 1.45;
      cyan.opacity = .66 * (1 - t) ** 1.65;
    });
  }

  guardImpact(point, direction, follow) {
    const group = new T.Group();
    group.name = 'sukuna-guard';
    group.position.copy(point);
    group.quaternion.setFromUnitVectors(forward, direction.clone().negate());
    const steel = luminous(0xef4444, .82, .74);
    const ripple = new T.Mesh(ribbon(arc(.29, -.25, 5.4, .82), .007, forward, false), luminous(0xf97316, .62, .26));
    group.add(ripple);
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.4;
      const tip = new T.Vector3(Math.cos(angle), Math.sin(angle), 0).multiplyScalar(.20 + (i % 3) * .055);
      group.add(new T.Mesh(ribbon([tip.clone().multiplyScalar(.48), tip], .010, forward, false), steel));
    }
    this.track(group, .16, (_object, t) => {
      if (follow) group.position.copy(follow());
      group.scale.setScalar(.75 + .48 * t);
      ripple.scale.setScalar(.66 + .82 * t);
      ripple.material.opacity = .26 * (1 - t);
      steel.opacity = .74 * (1 - t) ** 1.5;
    });
  }

  guardCounterFlame(hand, direction) {
    const group = new T.Group();
    group.name = 'sukuna-counter-flame';
    const trail = [new T.Vector3(.02, .05, -.23), new T.Vector3(-.04, .09, -.10), new T.Vector3(0, .01, .04)];
    const edge = new T.Mesh(ribbon(trail, .05, up), luminous(0x230a12, .85, .90));
    const glow = new T.Mesh(ribbon(trail, .028, up), luminous(0xa52139, .86, .80));
    glow.position.y = .010;
    const core = new T.Mesh(new T.IcosahedronGeometry(.08, 1), luminous(0xc8334b, .82, .76));
    group.add(edge, glow, core);
    const anchor = () => {
      group.position.copy(hand());
      group.quaternion.setFromUnitVectors(forward, direction);
    };
    anchor();
    return this.track(group, Infinity, (_object, _t, age) => {
      anchor();
      group.scale.setScalar(.84 + .16 * Math.sin(age * 56) ** 2);
    });
  }

  lightning(point, count, size, duration, color = BLACK_FLASH, energy = 1.69) {
    const group = new T.Group();
    const outer = luminous(color, energy, .96);
    const inner = luminous(0x040406, 1, .99);
    inner.polygonOffset = true;
    inner.polygonOffsetFactor = -3;
    inner.polygonOffsetUnits = -4;
    for (let i = 0; i < count; i++) {
      const direction = new T.Vector3(Math.random() - .5, Math.random() - .46, Math.random() - .5).normalize();
      const perpendicular = new T.Vector3().crossVectors(direction, up).normalize();
      const length = size * (.53 + Math.random() * .58);
      const points = Array.from({ length: 7 }, (_, j) => direction.clone().multiplyScalar(length * j / 6)
        .addScaledVector(perpendicular, j === 0 || j === 6 ? 0 : (j % 2 ? 1 : -1) * size * (.08 + Math.random() * .17)));
      for (const axis of [up, forward]) {
        group.add(new T.Mesh(ribbon(points, size * .0112, axis), outer));
        const core = new T.Mesh(ribbon(points, size * .0086, axis), inner);
        core.renderOrder = 2;
        group.add(core);
      }
    }
    group.position.copy(point);
    this.track(group, duration, (object, t, age) => {
      const blink = .57 + .43 * Math.abs(Math.sin(age * 106));
      object.scale.setScalar(.87 + .40 * t);
      outer.opacity = blink * (1 - t) ** .5;
      inner.opacity = .99 * (1 - T.MathUtils.smoothstep(t,.56,1));
    });
  }

  blackFlash(point, flareScale = 1) {
    this.lightning(point, 10, 2.22, .30);
    this.sparks(point, 0xff354c, 5, 1.18, .17);
    this.world.flare(point.clone().add(new T.Vector3(0,.68,0)), BLACK_FLASH, 2.15 * flareScale, .21);
    this.invert();
    this.stop(.095);
    this.colorSplit(.021);
  }

  infinity(point, normal) {
    const group = new T.Group();
    group.position.copy(point);
    group.quaternion.setFromUnitVectors(forward, normal);
    group.userData.refraction = true;
    const rings = [.49, .32, .18].map((radius, i) => {
      const ring = stampArc(i === 0 ? 0x8bddff : 0xc5fcff, .011 - i * .002, radius, .59);
      ring.position.z = -.065 * i;
      group.add(ring);
      return ring;
    });
    const shell = new T.Mesh(new T.SphereGeometry(.62, 25, 13, 0, Math.PI * 2, .52, 1.23), luminous(0x63cafa, .95, .09));
    shell.rotateX(Math.PI * .5);
    group.add(shell);
    this.track(group, .43, (effect, t) => {
      effect.scale.setScalar(.37 + 2.06 * (1 - (1 - t) ** 2));
      shell.material.opacity = .088 * (1 - t);
      rings.forEach((ring, i) => { ring.material.opacity = (.86 - i * .20) * (1 - t) ** 1.4; });
    });
  }

  shockwave(point, color, radius, duration, count = 2) {
    const group = new T.Group();
    group.position.copy(point);
    group.rotateX(-Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const ring = stampArc(color, .012 + (count - i) * .014, 1 - i * .15);
      ring.position.z = i * .10;
      group.add(ring);
    }
    return this.track(group, duration, (effect, t) => {
      effect.scale.setScalar(.09 + radius * (1 - (1 - t) ** 2.55));
      effect.children.forEach((ring, i) => { ring.material.opacity = (1 - t) ** (1.5 + i * .32) * .80; });
    });
  }

  charge(position, color, duration, size = .34, follow) {
    const group = new T.Group();
    const core = new T.Mesh(new T.IcosahedronGeometry(.063, 1), luminous(color, 3.7, .96));
    const white = luminous(0xfffff6, 3, .92);
    const star = new T.Shape().moveTo(0, 1);
    for (const [x, y] of [[.075,.085],[1,0],[.075,-.085],[0,-1],[-.075,-.085],[-1,0],[-.075,.085]]) star.lineTo(x, y);
    const rays = new T.Mesh(new T.ShapeGeometry(star), white);
    group.add(core, rays);
    group.position.copy(position);
    const update = (object, t) => {
      if (follow) {
        const target = follow();
        if (!target) { object.visible = false; return; }
        object.position.copy(target);
      }
      rays.quaternion.copy(this.world.camera.quaternion);
      rays.rotateZ(.21 + t * 1.13);
      rays.scale.setScalar(size * (.37 + .63 * Math.sin(t * Math.PI * .67)));
      core.scale.setScalar(.52 + t * .56);
      white.opacity = Math.min(.94, (1 - t) * 2.5);
    };
    update(group, 0);
    return this.track(group, duration, update);
  }

  bluePressure(position, point) {
    const group = new T.Group();
    const material = luminous(0x59c7dd, .64, .5);
    const center = position.clone().setY(.92).lerp(point, .27);
    for(let i=0;i<6;i++) {
      const direction = new T.Vector3(Math.cos(i*2.4), (i%3-1)*.38, Math.sin(i*2.4));
      const mote = new T.Mesh(ribbon([direction.clone().multiplyScalar(.48),direction.clone().multiplyScalar(.69)],.018,up,false),material);
      group.add(mote);
    }
    group.position.copy(center);
    this.track(group,.16,(object,t)=>{
      object.scale.setScalar(1-.75*t);
      material.opacity=.50*(1-t);
    });
  }

  blue(point, duration = 5.5, flareScale = 1) {
    const group = orb(BLUE, .83);
    const threads = new T.Group();
    const glow = luminous(BLUE, 2.2, .61);
    for (let i = 0; i < 13; i++) {
      const curve = Array.from({ length: 15 }, (_, j) => {
        const t = j / 14;
        const angle = i * 2.4 + t * 2.25;
        const radius = .28 + t * t * (1.4 + (i % 4) * .48);
        return new T.Vector3(Math.cos(angle) * radius, Math.sin(i * 1.61) * t * .83 + (t ** 2) * -.29, Math.sin(angle) * radius);
      });
      threads.add(new T.Mesh(ribbon(curve, .021, up), glow));
    }
    group.add(threads);
    group.position.copy(point);
    this.world.flare(point, BLUE, 89 * flareScale, .8);
    const object = this.track(group, duration, (effect, t, age) => {
      effect.rotation.set(.26 * Math.sin(age * 1.35), -age * 2.3, .16 * Math.sin(age * 1.8));
      effect.scale.setScalar(Math.min(1, .22 + age * 9, (1 - t) * 12) * (1 + .052 * Math.sin(age * 32)));
      glow.opacity = .45 + Math.sin(age * 9) * .16;
    });
    return () => this.remove(object);
  }

  remove(object) {
    const i = this.effects.findIndex(effect => effect.object === object);
    if (i >= 0) {
      this.effects.splice(i, 1);
      dispose(object);
    }
  }

  clearDashLanding() {
    const landing = this.effects.find(effect => effect.object.name === 'dash-landing');
    if (landing) this.remove(landing.object);
  }

  dash(point) {
    const group = new T.Group();
    group.name = 'dash-landing';
    group.position.copy(point);
    const core = new T.Mesh(new T.SphereGeometry(.30, 16, 12), luminous(0x38bdf8, .52, .18));
    core.material.side = T.FrontSide;
    group.add(core);

    const spiral = new T.Group();
    const ribbons = [0x38bdf8, 0x0ea5e9, 0x0284c7].map((color, i) => {
      const curve = Array.from({ length: 24 }, (_, j) => {
        const t = j / 23;
        const angle = i * Math.PI * 2 / 3 + t * 2.75;
        const radius = T.MathUtils.lerp(.34, 1.24, t);
        return new T.Vector3(Math.cos(angle) * radius, (i - 1) * .14 + (t - .5) * .40, Math.sin(angle) * radius);
      });
      const band = new T.Mesh(ribbon(curve, .027, up), luminous(color, .95, .68));
      spiral.add(band);
      return band;
    });
    spiral.rotation.z = .29;
    group.add(spiral);

    const duration = .28;
    const peak = .05;
    const animate = (_object, _progress, age) => {
      const attack = T.MathUtils.smoothstep(age, 0, peak);
      const collapse = T.MathUtils.clamp((age - peak) / (duration - peak), 0, 1);
      const fade = attack * (1 - collapse) ** 1.6;
      core.scale.setScalar(.72 + .28 * attack - .58 * collapse);
      core.material.opacity = .18 * fade;
      spiral.rotation.y = -age * (15 + 11 * collapse);
      spiral.scale.setScalar((.84 + .16 * attack) * (1 - .84 * collapse));
      ribbons.forEach((band, i) => { band.material.opacity = (.68 - i * .12) * fade; });
    };
    animate(group, 0, 0);
    this.track(group, duration, animate);
  }

  afterimage(actor, color = BLUE, opacity = .26, duration = .25) {
    const object = actor.snapshot();
    const material = luminous(color, 1.6, opacity);
    object.traverse(node => {
      if (!node.isMesh) return;
      node.material = material;
      node.userData.sharedGeometry = true;
    });
    this.track(object, duration, (_, t) => { material.opacity = opacity * (1 - t) ** 1.6; });
  }

  warpTrail(from, to, color = BLUE, width = .065) {
    const span = to.clone().sub(from);
    if (span.lengthSq() < .09) return;
    const dir = span.clone().normalize();
    const mid = from.clone().lerp(to, .5);
    const tangent = new T.Vector3(span.z, 0, -span.x).normalize();
    const group = new T.Group();
    const outerMat = luminous(color, 2.0, .64);
    const coreMat = luminous(0xf2fbff, 2.3, .76);
    const sideMat = luminous(color, 1.5, .44);
    group.add(
      new T.Mesh(ribbon([from, mid, to], width, up, false), outerMat),
      new T.Mesh(ribbon([from, mid, to], width * .55, tangent, false), outerMat),
      new T.Mesh(ribbon([from, mid, to], width * .28, up, false), coreMat),
    );
    for (const sign of [-1, 1]) {
      const shift = tangent.clone().multiplyScalar(sign * .22);
      const sFrom = from.clone().add(shift).add(new T.Vector3(0, sign * .09, 0));
      const sTo = to.clone().addScaledVector(shift, .45).add(new T.Vector3(0, -sign * .06, 0));
      group.add(new T.Mesh(ribbon([sFrom, sFrom.clone().lerp(sTo, .5), sTo], width * .26, up, false), sideMat));
    }
    const startRing = stampArc(color, .018, .66, .82);
    startRing.position.copy(from);
    startRing.quaternion.setFromUnitVectors(forward, dir);
    const endRing = stampArc(0xe6f8ff, .014, .54, .74);
    endRing.position.copy(to);
    endRing.quaternion.setFromUnitVectors(forward, dir);
    group.add(startRing, endRing);
    this.track(group, .22, (_object, t) => {
      outerMat.opacity = .64 * (1 - t) ** 1.5;
      coreMat.opacity = .76 * (1 - t) ** 1.8;
      sideMat.opacity = .44 * (1 - t) ** 1.6;
      startRing.scale.setScalar(.55 + t * 1.65);
      startRing.material.opacity = .82 * (1 - t) ** 1.4;
      endRing.scale.setScalar(1.35 - t * .75);
      endRing.material.opacity = .74 * (1 - t) ** 1.3;
    });
  }

  perfectDodge(point, { edgeGlow = false } = {}) {
    if (edgeGlow) {
      this.dodgeGlow = DODGE_GLOW_DURATION;
      return;
    }
    const ring = this.shockwave(point.clone().setY(.18), 0x8be9ff, 3.2, .26, 2);
    const air = this.shockwave(point, 0xd8f8ff, 2.2, .22, 2);
    air.quaternion.copy(this.world.camera.quaternion);
    air.userData.refraction = true;
    this.sparks(point, 0x9feaff, 10, 1.55, .20, 2.4);
    this.world.flare(point, BLUE, 52, .18);
    this.colorSplit(.018);
    this.speedBurst(.95);
    return ring;
  }

  telegraphFlash(follow, color = 0xff5a6e) {
    const pos = follow?.() ?? new T.Vector3();
    return this.charge(pos, color, .19, .34, follow);
  }

  meleeTelegraph(follow, heavy = false) {
    const group = new T.Group();
    group.name = 'amp-melee-telegraph';
    const crimson = luminous(0xff183f, 2.1, .96);
    const silver = luminous(0xffedf4, 1.5, .90);
    const cross = new T.Group();
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      const tips = [new T.Vector3(-.37, 0, 0), new T.Vector3(), new T.Vector3(.37, 0, 0)];
      const edge = new T.Mesh(ribbon(tips, .035, forward), crimson);
      const core = new T.Mesh(ribbon(tips, .010, forward), silver);
      edge.rotation.z = core.rotation.z = angle;
      cross.add(edge, core);
    }
    const rim = stampArc(0xff294b, .014, .39, .87);
    const inner = stampArc(0xffdfeb, .005, .37, .72);
    group.add(cross, rim, inner);
    const update = (object, t) => {
      const target = follow();
      object.visible = Boolean(target);
      if (!target) return;
      object.position.copy(target);
      object.quaternion.copy(this.world.camera.quaternion);
      const fade = (1 - t) ** 1.25;
      const size = heavy ? 1.18 : 1;
      cross.scale.setScalar(size * (.82 + .18 * (1 - t)));
      rim.scale.setScalar(size * (1.15 - t * .8));
      inner.scale.copy(rim.scale);
      crimson.opacity = .96 * fade;
      silver.opacity = .90 * fade;
      rim.material.opacity = .87 * fade;
      inner.material.opacity = .72 * fade;
    };
    update(group, 0);
    return this.track(group, heavy ? .20 : .18, update);
  }

  pierceReady(follow, side) {
    const group = new T.Group();
    group.name = 'armor-pierce-ready';
    const cyan = luminous(0xb8f6ff, 1.8, .95);
    const white = luminous(0xeafcff, 1.3, .96);
    const sign = side === 'L' ? -1 : 1;
    for (const offset of [-.085, .08]) {
      const points = [
        new T.Vector3(0, -.09, 0), new T.Vector3(.14 * sign, offset - .08, 0),
        new T.Vector3(.06 * sign, offset + .045, 0), new T.Vector3(.24 * sign, offset + .10, 0),
      ];
      group.add(new T.Mesh(ribbon(points, .025, forward), cyan), new T.Mesh(ribbon(points, .009, forward), white));
    }
    const update = (object, t) => {
      const target = follow();
      object.visible = Boolean(target);
      if (!target) return;
      object.position.copy(target);
      object.quaternion.copy(this.world.camera.quaternion);
      object.rotateZ(sign * (.22 + t * .88));
      cyan.opacity = white.opacity = .96 * (1 - t);
    };
    update(group, 0);
    return this.track(group, .10, update);
  }

  armorPierce(point) {
    this.shockwave(point, 0xa8f4ff, 2.8, .22, 2);
    // Cosmetic fragments use their own generator, separate from battle decisions.
    this.sparks(point, 0xd8fbff, 12, 1.7, .24, 2.2, T.MathUtils.seededRandom);
  }

  warpChaseTrail(from, to) {
    const span = to.clone().sub(from);
    const length = span.length();
    if (length < .3) return;
    const dir = span.clone().divideScalar(length);
    const side = new T.Vector3().crossVectors(dir, up);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const ortho = new T.Vector3().crossVectors(side, dir).normalize();
    const group = new T.Group();
    const coreMat = luminous(0xe6f8ff, 2.6, .88);
    const glowMat = luminous(BLUE, 2.2, .75);
    const mid = from.clone().lerp(to, .5);
    group.add(
      new T.Mesh(ribbon([from, mid, to], .06, up, false), coreMat),
      new T.Mesh(ribbon([from, mid, to], .14, up, false), glowMat),
      new T.Mesh(ribbon([from, mid, to], .12, side, false), glowMat),
    );
    for (let strand = 0; strand < 2; strand++) {
      const pts = Array.from({ length: 16 }, (_, i) => {
        const t = i / 15;
        const angle = strand * Math.PI + t * Math.PI * 3.5;
        const radius = Math.sin(t * Math.PI) * .36;
        return from.clone().lerp(to, t)
          .addScaledVector(side, Math.cos(angle) * radius)
          .addScaledVector(ortho, Math.sin(angle) * radius);
      });
      group.add(new T.Mesh(ribbon(pts, .032, up, false), glowMat));
    }
    const startRing = stampArc(0x9be7ff, .024, .88, .88);
    startRing.position.copy(from);
    startRing.quaternion.setFromUnitVectors(forward, dir);
    const midRing = stampArc(BLUE, .018, .72, .78);
    midRing.position.copy(mid);
    midRing.quaternion.setFromUnitVectors(forward, dir);
    const endRing = stampArc(0xe6f8ff, .020, .78, .86);
    endRing.position.copy(to);
    endRing.quaternion.setFromUnitVectors(forward, dir);
    group.add(startRing, midRing, endRing);
    this.world.flare(from, BLUE, 42, .16);
    this.speedBurst(1.0);
    this.track(group, .28, (_object, t) => {
      coreMat.opacity = .88 * (1 - t) ** 1.5;
      glowMat.opacity = .75 * (1 - t) ** 1.3;
      startRing.scale.setScalar(.6 + t * 2.0);
      startRing.material.opacity = .88 * (1 - t) ** 1.4;
      midRing.scale.setScalar(.7 + t * 1.6);
      midRing.material.opacity = .78 * (1 - t) ** 1.4;
      endRing.scale.setScalar(1.45 - t * .75);
      endRing.material.opacity = .86 * (1 - t) ** 1.3;
    });
  }

  groundSlam(point) {
    const p = point.clone().setY(.09);
    this.shockwave(p, 0xc8d4e3, 3.4, .30, 2);
    this.debris.burst(p.clone().setY(.15), 10, 6.2, null, .16);
    this.debris.displace(p, 3.8, 4.8);
    this.sparks(p.clone().setY(.22), 0xdbe6f4, 6, 1.0, .20, 1.8);
  }

  red(point, duration=1.18, flareScale=1) {
    const object = orb(RED, .53);
    object.position.copy(point);
    this.world.flare(point, RED, 110 * flareScale, .28);
    this.sparks(point, RED, 8, .78, .15);
    const ring = this.shockwave(point, RED, 1.17, .27);
    ring.quaternion.copy(this.world.camera.quaternion);
    return this.track(object, duration, (effect, t, age) => {
      effect.rotation.set(age * 6.2, age * 8.6, 0);
      effect.scale.set(1, 1, 1.33 + .12 * Math.sin(age * 150));
    });
  }

  rangedPurpleCharge(hand, duration, restrained = false) {
    const group = new T.Group();
    const mass = purpleMass();
    const blue = orb(BLUE, .15);
    const red = orb(RED, .15);
    if (restrained) {
      mass.children[0].material.color.setHex(0xd4aaff).multiplyScalar(1.35);
      blue.children[0].material.color.setHex(0x9edaff).multiplyScalar(1.25);
      red.children[0].material.color.setHex(0xff8598).multiplyScalar(1.25);
    }
    group.add(mass, blue, red);
    const update = (object, t, age) => {
      object.position.copy(hand());
      object.quaternion.copy(this.world.camera.quaternion);
      const angle = age * 24;
      const radius = .83 * (1 - t) ** 1.3;
      blue.position.set(-Math.cos(angle) * radius, Math.sin(angle) * radius, -.1);
      red.position.copy(blue.position).negate();
      mass.scale.setScalar(.045 + t ** 2 * .26);
      mass.rotation.set(age * 6, angle, 0);
      mass.children[1].material.uniforms.uTime.value = age;
    };
    update(group, 0, 0);
    return this.track(group, duration + .05, (object, _, age) => update(object, Math.min(1, age / duration), age));
  }

  rangedPurple(point, direction, duration, flareScale = 1) {
    const group = new T.Group();
    const mass = purpleMass();
    const core = mass.children[0].material;
    core.color.setHex(0x160624);
    const tail = new T.Mesh(new T.ConeGeometry(.36, 2.65, 12, 1, true), luminous(PURPLE, 1.8, .24));
    tail.rotateX(-Math.PI / 2);
    tail.position.z = -1.46;
    group.add(tail, mass);
    group.position.copy(point);
    group.quaternion.setFromUnitVectors(forward, direction);
    mass.scale.setScalar(.57);
    this.world.flare(point, PURPLE, 138 * flareScale, .24);
    return this.track(group, duration, (_, t, age) => {
      mass.rotation.set(age * 9, age * 14, age * 18);
      mass.children[1].material.uniforms.uTime.value = age;
      tail.scale.x = tail.scale.z = 1 + Math.sin(age * 100) * .18;
    });
  }

  purple(point, stopCombat = true, invertFrame = true, flareScale = 1) {
    const mass = purpleMass();
    mass.position.copy(point);
    this.track(mass, .49, (object, t, age) => {
      object.scale.setScalar(.27 + Math.sin(t ** .6 * Math.PI) * 2.55);
      object.rotation.set(age * 9, age * 17, age * 6);
      object.children[1].material.uniforms.uTime.value=age;
      for (let i=2;i<object.children.length;i++) object.children[i].rotateZ(.15+i*.032);
    });
    this.shockwave(new T.Vector3(point.x, .09, point.z), PURPLE, 8, .62, 3);
    const ring = this.shockwave(point, PURPLE, 6, .48, 3);
    ring.quaternion.copy(this.world.camera.quaternion);
    this.sparks(point, PURPLE, 19, 4.2, .43);
    this.debris.displace(point, 9, 12);
    this.debris.burst(point.clone().setY(.36), 18, 9.5, null, .18);
    this.world.flare(point, PURPLE, 238 * flareScale, .72);
    if(stopCombat)this.stop(.12);
    if (invertFrame) this.invert();
    this.colorSplit(.025);
  }

  worldRiftCharge(follow, duration) {
    const group = new T.Group();
    group.name = 'world-rift-thread';
    const dark = luminous(0x25030b, 1, .96);
    const edge = luminous(0xb8102b, 1.06, .77);
    for (const axis of [up, forward]) {
      const arcPath = arc(.16, -.25, 5.8, .72);
      const trace = new T.Mesh(ribbon(arcPath, .011, axis, false), dark);
      const filament = new T.Mesh(ribbon(arcPath, .004, axis, false), edge);
      filament.renderOrder = 9;
      group.add(trace, filament);
    }
    group.position.copy(follow());
    return this.track(group, duration, (object, t, age) => {
      object.position.copy(follow());
      object.scale.setScalar(.69 + .31 * t + Math.sin(age * 31) * .07);
      object.rotation.set(age * 3.4, age * -4.1, age * 2.7);
    });
  }

  worldSkyBlue(point) {
    const group = new T.Group();
    group.name = 'world-rift-sky-blue';
    const body = luminous(0x081829, .92, .94);
    const edge = luminous(0x3a9ed8, 1.17, .68);
    group.add(new T.Mesh(new T.IcosahedronGeometry(.58, 2), body));
    for (let i = 0; i < 3; i++) {
      const orbit = new T.Mesh(ribbon(arc(.76 + i * .12, .45, 5.75, .85), .014, forward, false), edge);
      orbit.rotation.set(i * 1.02, i * 1.13, -.21 + i * .29);
      group.add(orbit);
    }
    group.position.copy(point);
    return this.track(group, Infinity, (object, _, age) => {
      object.rotation.set(age * .66, age * -1.78, age * .24);
      object.scale.setScalar(1 + .045 * Math.sin(age * 12));
    });
  }

  worldRiftTelegraph(center, direction, duration) {
    const group = new T.Group();
    group.name = 'world-rift-telegraph';
    const tilt = T.MathUtils.degToRad(5);
    const side = new T.Vector3(direction.z, 0, -direction.x).normalize();
    const lane = side.clone().addScaledVector(up, Math.tan(tilt)).normalize();
    const normalUp = direction.clone().cross(lane);
    group.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(lane, normalUp, direction));
    const reach = 18 / Math.cos(tilt);
    const path = [new T.Vector3(-reach, 0, 0), new T.Vector3(reach, 0, 0)];
    const silver = new T.Mesh(ribbon(path, .032 / 2, forward, false), luminous(0xb4c7da, .92, .88));
    const black = new T.Mesh(ribbon(path, .018 / 2, forward, false), luminous(0x050308, 1, .99));
    silver.renderOrder = 8;
    black.renderOrder = 9;
    group.add(silver, black);
    group.position.copy(center);
    group.scale.x = .025;
    return this.track(group, duration, (object, t, age) => {
      object.scale.x = .025 + .975 * T.MathUtils.smoothstep(age, 0, .10);
      object.position.y = center.y + .004 * Math.sin(age * 97) * (1 - t);
    });
  }

  worldCleave(origin, bossPos, direction) {
    const wave = new T.Group();
    wave.name = 'world-rift-crescent';
    const side = new T.Vector3(direction.z, 0, -direction.x).normalize();
    wave.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(side, up, direction));
    wave.position.copy(origin);

    const silver = luminous(0xdceeff, 1.02, .94);
    const ink = luminous(0x050308, 1, .99);
    const scarlet = luminous(0xb81028, 1.04, .93);
    const bands = [[0, .10, silver], [.10, .95, ink], [.95, 1.57, scarlet]];
    for (const [index, [front, back, material]] of bands.entries()) {
      const vertices = [];
      const indices = [];
      for (let i = 0; i <= 40; i++) {
        const u = i / 20 - 1;
        const bow = 1 - u * u;
        const tooth = index === 2 ? .09 * Math.sin(i * 4.18) + .045 * Math.sin(i * 1.7) : 0;
        // Both edges close at the wings. Even the rear edge starts in front of Sukuna.
        vertices.push(u * 9, u * .42, bow * (2.6 - front),
          u * 9, u * .42, bow * (2.6 - back + tooth));
        if (i > 0) indices.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
      }
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(indices);
      const mesh = new T.Mesh(geometry, material);
      mesh.renderOrder = 10 + index;
      wave.add(mesh);
    }

    let split = false;
    return this.track(wave, .42, (object, _, age) => {
      object.position.copy(origin).addScaledVector(direction, worldCrescentTravel(age));
      object.scale.x = 1 + .35 * T.MathUtils.smoothstep(age, 0, .34);
      const fade = 1 - T.MathUtils.smoothstep(age, .24, .41);
      silver.opacity = .94 * fade;
      ink.opacity = .99 * fade;
      scarlet.opacity = .93 * fade;
      if (!split && age >= .05 - 1e-8) {
        split = true;
        this.worldRiftSplit(bossPos, side, direction);
      }
    });
  }

  worldRiftSplit(bossPos, side, direction) {
    const split = new T.Group();
    split.name = 'world-rift-waist-split';
    split.position.copy(bossPos).setY(1.06);
    const points = Array.from({ length: 65 }, (_, i) => {
      const u = i / 32 - 1;
      const edge = (1 - u * u) * (.08 * Math.sin(i * 4.8) + .055 * Math.cos(i * 2.41));
      return side.clone().multiplyScalar(u * 11).addScaledVector(up, edge + u * .18);
    });
    const rim = luminous(0xc4122e, 1.05, .87);
    const ink = luminous(0x050308, 1, .99);
    const silver = luminous(0xb9d4e1, .88, .62);
    for (const [i, [path, width, material]] of [
      [points, .42, rim], [points, .34, ink],
      [points.map((point, i) => point.clone().addScaledVector(up, .145 * Math.sin(i * Math.PI / 64))), .023, silver],
    ].entries()) {
      const geometry = ribbon(path, width / 2, direction);
      const vertices = geometry.attributes.position;
      const last = path.length - 1;
      for (const end of [0, last]) {
        const { x, y, z } = path[end];
        vertices.setXYZ(end * 2, x, y, z);
        vertices.setXYZ(end * 2 + 1, x, y, z);
      }
      const mesh = new T.Mesh(geometry, material);
      mesh.renderOrder = 13 + i;
      split.add(mesh);
    }
    this.track(split, .95, (object, _, age) => {
      const closing = T.MathUtils.smoothstep(age, .22, .61);
      const fade = 1 - T.MathUtils.smoothstep(age, .60, .95);
      object.scale.y = 1 - .94 * closing;
      rim.opacity = .87 * fade * (1 - closing * .45);
      ink.opacity = .99 * fade;
      silver.opacity = .62 * fade;
    });

    const start = bossPos.clone().addScaledVector(side, -11);
    const end = bossPos.clone().addScaledVector(side, 11);
    for (const [i, offset] of [-.27, 0, .27].entries()) {
      this.slashTrace(start.clone().addScaledVector(direction, offset), end.clone().addScaledVector(direction, offset),
        side, { width: i === 1 ? .54 : .23, edge: i === 1 ? 0x641022 : 0x99152a, height: .030 + i * .002 });
    }
    for (let offset = -10; offset <= 10; offset += 2.5) {
      const point = bossPos.clone().addScaledVector(side, offset).setY(.17);
      this.lightning(point.clone().setY(.94), 2, .57, .30, 0xac1730, 1.04);
      this.sparks(point, 0xb7293c, 4, 1.22, .34);
      this.debris.burst(point, 4, 7.5, up, .16);
    }
  }

  projectileSlash(from, to, direction, color, worldSlash) {
    if (from.distanceToSquared(to) < 1e-6) return;
    const axis = worldSlash ? new T.Vector3(direction.z, 0, -direction.x) : up;
    const middle = from.clone().lerp(to, .55);
    const path = [from, middle, to];
    const shade = new T.Mesh(ribbon(path, worldSlash ? .25 : .11, axis), luminous(0x230611, 1, .76));
    const edge = new T.Mesh(ribbon(path, worldSlash ? .15 : .048, axis), luminous(color, 1.85, .9));
    const streak = new T.Group();
    streak.add(shade, edge);
    this.track(streak, .13, (_, t) => {
      shade.material.opacity = .76 * (1 - t);
      edge.material.opacity = .90 * (1 - t);
    });
  }

  slashTrace(from, to, direction, rift = null) {
    const along = to.clone().sub(from);
    if (along.lengthSq() < .00001) return;
    const tangent = new T.Vector3(direction.z, 0, -direction.x);
    const intervals = rift ? Array.from({ length: 49 }, (_, i) => i / 48) : [0, .24, .44, .72, 1];
    const path = intervals.map((offset, i) => {
      const jagged = offset === 0 || offset === 1 ? 0 : rift
        ? Math.sin(i * 4.17) * .12 + Math.sin(i * .81) * .14 : (Math.random() - .5) * .08;
      return from.clone().addScaledVector(along, offset).addScaledVector(tangent, jagged).setY(rift?.height ?? .018);
    });
    const cut = new T.Group();
    const shadow = luminous(rift ? 0x050308 : 0x090a0e, 1, .96);
    const edge = luminous(rift?.edge ?? 0x777d8a, .9, .82);
    if (rift) cut.name = 'world-rift-scar';
    const halfWidth = rift ? rift.width / 2 : .082;
    cut.add(new T.Mesh(ribbon(path, halfWidth, up, false), shadow));
    const shift = rift ? halfWidth * .91 : .047;
    cut.add(new T.Mesh(ribbon(path.map(p => p.clone().setY(rift ? rift.height + .003 : .023)
      .addScaledVector(tangent, shift)), rift ? .035 : .020, up, false), edge));
    this.track(cut, 13.5, (object, t) => {
      if (rift) return;
      edge.opacity = .84 * (1 - t) ** 1.4;
      shadow.opacity = .96 * (1 - t ** 4);
    });
    if (rift) return;
    const air = new T.Mesh(ribbon([from, from.clone().lerp(to, .54).add(new T.Vector3(0, .10, 0)), to], .12, tangent), luminous(0xa8afbf, .7, .13));
    this.track(air, .14, (object, t) => { object.material.opacity = .13 * (1 - t); });
  }

  cutPillar(point, direction) {
    this.debris.burst(point, 8, 7.2, direction, .27);
    this.debris.displace(point.clone().setY(.1), 3.1, 3.8);
    this.sparks(point, 0xaebacf, 5, 1.2, .16);
  }

  smashPillar(point, direction, color = 0xcfd9e6, annihilate = false, rift = false) {
    const dir = direction?.clone().setY(.25).normalize() ?? new T.Vector3(0, .3, -1);
    const ground = point.clone().setY(.12);
    for (const y of [.8, 2.4, 4.2]) {
      this.debris.burst(point.clone().setY(y), 6, annihilate ? 10.5 : 8.6, dir, annihilate ? .24 : .30);
    }
    this.debris.displace(ground, 4.6, 7.5);
    if (!rift) this.shockwave(ground, annihilate ? PURPLE : color, annihilate ? 5.2 : 3.8, .34, 2);
    this.sparks(point.clone().setY(1.8), color, annihilate ? 14 : 10, annihilate ? 2.6 : 1.75, .28, annihilate ? 2.8 : 2.1);
    if (rift) this.world.flare(point.clone().setY(1.6), color, 3.2, .15);
    else if (annihilate) this.world.flare(point.clone().setY(2.0), PURPLE, 85, .24);
    else this.world.flare(point.clone().setY(1.6), color, 44, .18);
  }
}
