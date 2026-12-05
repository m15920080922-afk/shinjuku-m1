import * as T from 'three';
import { asphaltTextures, concreteTexture, randomStream } from './ArenaTextures.js';
import { ScorchedArena } from './ScorchedArena.js';

const concrete = new T.MeshStandardMaterial({ color: 0x1c1f26, roughness: .88 });
const broken = new T.MeshStandardMaterial({ color: 0x30343b, roughness: .92 });
const steel = new T.MeshStandardMaterial({ color: 0x313941, roughness: .72, metalness: .45 });
const fixture = new T.MeshBasicMaterial({ color: 0x8a9aa8 });
const boxGeometry = new T.BoxGeometry(1, 1, 1);
const shaft = new T.CylinderGeometry(.06, .10, 1, 6);
const shard = new T.DodecahedronGeometry(1, 0);

function box(parent, material, x, y, z, w, h, d) {
  const mesh = new T.Mesh(boxGeometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(w, h, d);
  parent.add(mesh);
  return mesh;
}

function segment(parent, geometry, material, start, end) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.copy(start).lerp(end, .5);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), end.clone().sub(start).normalize());
  mesh.scale.y = start.distanceTo(end);
  parent.add(mesh);
  return mesh;
}

function pillarHalf(w, h, d, upper, random) {
  const geometry = new T.BoxGeometry(w, 1, d, 2, 1, 2).toNonIndexed();
  const positions = geometry.attributes.position;
  const top = Array.from({ length: 9 }, () => (random() - .35) * .38);
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    const high = positions.getY(i) > 0;
    const seam = h * .52 + x * .46 - z * .24;
    const iTop = Math.round((x / w + .5) * 2) + Math.round((z / d + .5) * 2) * 3;
    const y = upper ? (high ? h + top[iTop] : seam + .018) : (high ? seam : 0);
    positions.setY(i, y - (upper ? h * .52 : 0));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function addPillar(group, random, x, z, w, h, d) {
  const frame = new T.Group();
  frame.position.set(x, 0, z);
  group.add(frame);
  const low = new T.Mesh(pillarHalf(w, h, d, false, random), concrete);
  const top = new T.Mesh(pillarHalf(w, h, d, true, random), concrete);
  const cap = new T.Group();
  cap.position.y = h * .52;
  frame.add(low, cap);
  cap.add(top);
  low.castShadow = top.castShadow = low.receiveShadow = top.receiveShadow = true;
  for (let i = 0; i < 5; i++) {
    const rx = (random() - .5) * w * .8;
    const rz = (random() - .5) * d * .8;
    segment(cap, shaft, steel, new T.Vector3(rx, h * .44, rz), new T.Vector3(rx + .13, h * .58 + random() * .58, rz)).scale.setX(.38).setZ(.38);
  }
  const base = box(frame, broken, .07, .21, 0, w + .3, .42, d + .23);
  base.receiveShadow = true;
  const bounds = new T.Box3(new T.Vector3(x - w / 2, 0, z - d / 2), new T.Vector3(x + w / 2, h, z + d / 2));
  return { bounds, low, cap, base, h, w, d, cut: false, destroyed: false, age: 0, slide: new T.Vector3() };
}

function addLamp(group, x, z, angle, lit) {
  const pole = new T.Group();
  pole.position.set(x, 0, z);
  pole.rotation.set(.14, angle, -.14);
  group.add(pole);
  const top = new T.Vector3(0, 6, 0);
  const end = new T.Vector3(1.24, 6.38, 0);
  segment(pole, shaft, steel, new T.Vector3(), top);
  segment(pole, shaft, steel, top, end).scale.setX(.62).setZ(.62);
  box(pole, steel, end.x, end.y, 0, .65, .16, .3);
  if (lit) box(pole, fixture, end.x, end.y - .09, 0, .54, .04, .2);
  return pole;
}

function city(group, random) {
  const palette = [0x151c29, 0x1a2230, 0x232a36, 0x252c37, 0x181d28];
  const silhouettes = palette.map(color => new T.MeshStandardMaterial({ color, roughness: .96 }));
  const panes = new T.InstancedMesh(boxGeometry, new T.MeshBasicMaterial({ color: 0xffffff }), 5200);
  const dummy = new T.Object3D();
  const tint = new T.Color();
  let cursor = 0;
  for (let i = 0; i < 39; i++) {
    const angle = i * Math.PI * 2 / 39 + random() * .09;
    const radius = 42 + random() * 13;
    const w = 3.4 + random() * 6.4;
    const d = 4.5 + random() * 5.8;
    const height = 7 + random() * 27;
    const tower = new T.Group();
    tower.position.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
    tower.rotation.y = angle + Math.PI;
    group.add(tower);
    const facade = silhouettes[i % silhouettes.length];
    box(tower, facade, 0, height * .5, 0, w, height, d);
    box(tower, facade, w * .17, height + 1.15, -d * .08, w * .57, 2.3, d * .74);
    box(tower, steel, w * .25, height + 2.9, 0, .065, 3.3, .065);
    if (i % 3 === 0) box(tower, fixture, w * .25, height + 4.53, 0, .1, .09, .1);
    for (let y = 2; y < height - .4; y += 1.7) {
      for (let x = -w * .37; x < w * .38; x += .98) {
        if (random() < .24) continue;
        dummy.position.set(x, y, d * .5 + .015);
        tower.localToWorld(dummy.position);
        dummy.rotation.y = tower.rotation.y;
        dummy.scale.set(.58, .50 + random() * .17, .045);
        dummy.updateMatrix();
        panes.setMatrixAt(cursor, dummy.matrix);
        panes.setColorAt(cursor++, tint.set(random() < .08 ? 0x56606b : 0x0d1521));
      }
    }
  }
  panes.count = cursor;
  group.add(panes);
}

export class Arena {
  constructor() {
    this.group = new T.Group();
    this.radius = 32;
    this.capBounds = new T.Box3();
    concrete.map ??= concreteTexture();
    const random = randomStream(12424);
    const [map, roughnessMap] = asphaltTextures();
    const street = this.street = new T.Mesh(new T.CircleGeometry(34, 96), new T.MeshStandardMaterial({ map, roughnessMap, roughness: 1, metalness: .23, envMapIntensity: 1.12 }));
    street.rotation.x = -Math.PI / 2;
    street.receiveShadow = true;
    this.group.add(street);
    const base = new T.Mesh(new T.CircleGeometry(73, 72), new T.MeshStandardMaterial({ color: 0x0c1017, roughness: .98 }));
    base.rotation.x = -Math.PI / 2;
    base.position.y = -.055;
    this.group.add(base);
    this.pillars = [
      [-7.5, -4.6, 1.65, 7.8, 1.55], [8.2, -6.5, 1.55, 6.1, 1.6], [-12, 3, 1.75, 8.8, 1.7],
      [8.1, 7.5, 1.6, 7.3, 1.65], [-7.3, -14.9, 2.05, 5.9, 1.8], [4.3, -18, 1.8, 9.5, 1.6],
      [17, 4, 2.0, 9.4, 1.85], [-5.8, 13, 1.7, 6.4, 1.8],
    ].map(data => addPillar(this.group, random, ...data));
    this.lamps = [[-9,-7,0,true],[10,-9,2.5,true],[-12,12,.3,false],[10,15,-2,false]].map(x => addLamp(this.group, ...x));
    this.city = new T.Group();
    this.group.add(this.city);
    city(this.city, random);
    this.addStreetDetails(random);
  }

  addStreetDetails(random) {
    const debris = this.streetDebris = new T.InstancedMesh(shard, broken, 244);
    const dummy = new T.Object3D();
    for (let i = 0; i < debris.count; i++) {
      const pillar = this.pillars[i % this.pillars.length];
      const angle = random() * Math.PI * 2;
      const radius = 1.1 + random() ** 1.9 * 7.3;
      const size = .04 + random() ** 2 * .43;
      dummy.position.set(pillar.cap.parent.position.x + Math.cos(angle) * radius, size * .32, pillar.cap.parent.position.z + Math.sin(angle) * radius);
      dummy.rotation.set(random() * 6, random() * 6, random() * 6);
      dummy.scale.set(size * (1 + random()), size * .61, size * .8);
      dummy.updateMatrix();
      debris.setMatrixAt(i, dummy.matrix);
    }
    debris.receiveShadow = true;
    this.group.add(debris);
    this.rubble = [[-14,-9,-.18],[12,-14,.24],[-17,5,.12],[13,10,-.45],[3,-21,.2]].map(([x, z, angle]) => {
      const rubble = box(this.group, concrete, x, .23, z, 2.8, .43, .56);
      rubble.rotation.set(.14, angle, .14);
      rubble.castShadow = rubble.receiveShadow = true;
      return rubble;
    });
  }

  scorch(point, fallen, rift = false){
    this.scorched ??= new ScorchedArena(this.group, this.pillars, this.city);
    this.scorched.begin(point, fallen, rift);
    this.setIntact(false);
  }

  setIntact(visible){
    this.city.visible=this.street.visible=this.streetDebris.visible=visible;
    for(const {cap} of this.pillars)cap.parent.visible=visible;
    for(const prop of [...this.lamps,...this.rubble])prop.visible=visible;
    if(this.scorched)this.scorched.group.visible=!visible;
  }

  constrain(position, previous, margin = .36) {
    const distance = Math.hypot(position.x, position.z);
    const limit = (this.barrier ?? this.radius) - margin;
    if (distance > limit) {
      const scale = limit / distance;
      position.x *= scale;
      position.z *= scale;
    }
    if (this.barrier) return position;
    for (const pillar of this.pillars) {
      if (pillar.destroyed) continue;
      const { bounds } = pillar;
      const minX = bounds.min.x - margin, maxX = bounds.max.x + margin;
      const minZ = bounds.min.z - margin, maxZ = bounds.max.z + margin;
      if (position.x <= minX || position.x >= maxX || position.z <= minZ || position.z >= maxZ) continue;
      if (previous.x <= minX) position.x = minX;
      else if (previous.x >= maxX) position.x = maxX;
      else if (previous.z <= minZ) position.z = minZ;
      else if (previous.z >= maxZ) position.z = maxZ;
    }
    return position;
  }

  cutAlong(from, to, direction, onCut) {
    if (this.barrier) return;
    const ray = new T.Ray(from, direction);
    const lengthSq = from.distanceToSquared(to);
    for (const pillar of this.pillars) {
      if (pillar.cut || pillar.destroyed) continue;
      const contact = ray.intersectBox(pillar.bounds, new T.Vector3());
      if (!contact || contact.distanceToSquared(from) > lengthSq) continue;
      pillar.cut = true;
      pillar.slide.copy(direction);
      contact.y = pillar.h * .52;
      onCut(contact, direction);
    }
  }

  destroyPillar(pillar, direction, onSmash) {
    if (pillar.destroyed) return;
    pillar.destroyed = true;
    pillar.cut = true;
    pillar.low.visible = false;
    pillar.cap.visible = false;
    pillar.base.scale.set(pillar.w + .75, .07, pillar.d + .70);
    pillar.base.position.y = .035;
    const center = pillar.cap.parent.position.clone().setY(pillar.h * .36);
    onSmash?.(center, direction, pillar);
  }

  smashAlong(from, to, direction, radius = 1, onSmash) {
    if (this.barrier) return 0;
    const dx = to.x - from.x, dz = to.z - from.z;
    const segLenSq = dx * dx + dz * dz;
    let count = 0;
    for (const pillar of this.pillars) {
      if (pillar.destroyed) continue;
      const px = pillar.cap.parent.position.x, pz = pillar.cap.parent.position.z;
      const t = segLenSq > 1e-6 ? T.MathUtils.clamp(((px - from.x) * dx + (pz - from.z) * dz) / segLenSq, 0, 1) : 0;
      const cx = from.x + dx * t, cz = from.z + dz * t;
      const reach = Math.max(pillar.w, pillar.d) * .55 + radius;
      if (Math.hypot(px - cx, pz - cz) <= reach) {
        this.destroyPillar(pillar, direction, onSmash);
        count++;
      }
    }
    return count;
  }

  smashRadius(center, radius, onSmash) {
    if (this.barrier) return 0;
    let count = 0;
    for (const pillar of this.pillars) {
      if (pillar.destroyed) continue;
      const p = pillar.cap.parent.position;
      const dx = p.x - center.x, dz = p.z - center.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= radius + Math.max(pillar.w, pillar.d) * .52) {
        const dir = dist > 1e-4 ? new T.Vector3(dx / dist, 0, dz / dist) : new T.Vector3(0, 0, -1);
        this.destroyPillar(pillar, dir, onSmash);
        count++;
      }
    }
    return count;
  }

  update(dt) {
    for (const pillar of this.pillars) {
      if (!pillar.cut || pillar.destroyed || pillar.age >= 1.04) continue;
      pillar.age = Math.min(1.04, pillar.age + dt);
      const t = pillar.age / 1.04;
      const fall = T.MathUtils.smoothstep(t, .06, .94);
      const travel = Math.sin(t * Math.PI * .5) * (pillar.h * .32 + .7);
      const { cap, slide } = pillar;
      cap.position.set(slide.x * travel, T.MathUtils.lerp(pillar.h * .52, Math.max(pillar.w, pillar.d) * .51, fall), slide.z * travel);
      cap.rotation.set(slide.z * fall * 1.50, -slide.x * .2 * fall, -slide.x * fall * 1.50);
      const ground = this.capBounds.setFromObject(cap, true).min.y;
      cap.position.y -= Math.min(0, ground) + Math.max(0, ground) * T.MathUtils.smoothstep(t, .83, 1);
    }
  }

  reset() {
    this.setIntact(true);
    for (const pillar of this.pillars) {
      pillar.cut = false;
      pillar.destroyed = false;
      pillar.age = 0;
      pillar.low.visible = true;
      pillar.cap.visible = true;
      pillar.cap.position.set(0, pillar.h * .52, 0);
      pillar.cap.rotation.set(0, 0, 0);
      pillar.base.scale.set(pillar.w + .3, .42, pillar.d + .23);
      pillar.base.position.y = .21;
    }
  }
}
