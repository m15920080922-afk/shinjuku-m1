import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { makeMannequin } from './Mannequin.js';
import { applyPose } from './PoseBank.js';
import { styleActor } from './ToonActors.js';
import { SkeletalActor } from './SkeletalActor.js';
import { decodeBase64, embeddedAssets, loadCharacterPack, loadScenePack } from '../assets/EmbeddedAssets.js';

// FileLoader checks this cache before constructing a request.
T.Cache.enabled = true;
let sceneLoader = null;
function getSceneLoader() {
  if (sceneLoader) return sceneLoader;
  const next = new GLTFLoader();
  if (embeddedAssets.draco) {
    T.Cache.add('file:./draco/draco_decoder.js', embeddedAssets.draco);
    const dracoLoader = new DRACOLoader().setDecoderPath('./draco/').setDecoderConfig({ type: 'js' }).preload();
    next.setDRACOLoader(dracoLoader);
  }
  sceneLoader = next;
  return sceneLoader;
}
const actorLoader = new GLTFLoader().register(parser => {
  if (parser.json.buffers?.some(buffer => buffer.uri) || parser.json.images?.some(image => image.uri))
    throw new Error('Character GLB must be self-contained');
  // Decode embedded JPEG blob URLs with <img>. ImageBitmapLoader calls fetch().
  parser.textureLoader = new T.TextureLoader(parser.options.manager);
  return { name: 'SHINJUKU_embedded_character_textures' };
});

async function load(name, source = getSceneLoader()) {
  const encoded = embeddedAssets.models[name];
  if (!encoded) return null;
  try {
    return await new Promise((resolve, reject) => source.parse(decodeBase64(encoded), '', resolve, reject));
  } catch (error) {
    console.warn(`GLB fallback (${name})`, error);
    return null;
  }
}

class Actor {
  constructor(root, { bones, rig }) {
    if (!rig) styleActor(root);
    this.object = new T.Group();
    this.model = root;
    this.object.add(root);
    this.bones = bones;
    this.rig = rig;
    this.sockets = rig?.sockets ?? {};
    this.clip = '';
    this.clock = 0;
  }

  update(dt, clip = 'idle', progress, speed = 1, moveSpeed, aimYaw = 0, lean = 0, bank = 0) {
    if (this.rig) {
      this.clip = clip;
      this.rig.update(dt, clip, progress, moveSpeed, aimYaw, lean, bank);
      return;
    }
    this.resetPose();
    if (clip === 'simple_domain' || clip === 'cast_purple') clip = 'domain_sign';
    if (clip === 'black_flash') clip = 'attack_3';
    const fade = clip === 'dash' || clip === 'Gojo_AutoGuard' || clip === 'Sukuna_Guard' || clip === 'Sukuna_GuardBreak' ? .04 : .10;
    if (clip !== this.clip) {
      this.clip = clip;
      this.clock = 0;
    }
    this.clock += dt * speed;
    if (this.bones) {
      const cycle = clip === 'run' ? .46 : 2.7;
      applyPose(this.bones, clip, progress ?? ((this.clock / cycle) % 1), 1 - Math.exp(-dt * 4.6 / fade));
    }
  }

  resetPose() {
    if (this.rig) {
      this.rig.resetPose();
      return;
    }
    this.vibrateTime = 0;
    this.model.position.set(0, 0, 0);
    this.model.rotation.set(0, 0, 0);
  }

  flashHit(duration = .06, color = 0xffffff, intensity = .9, vibrate = .04) {
    if (this.rig) {
      this.rig.flashHit(duration, color, intensity, vibrate);
      return;
    }
    if (vibrate > 0) {
      this.vibrateTime = this.vibrateDuration = Math.max(.045, duration + .02);
      this.vibrateAmp = vibrate;
      this.vibratePhase = 0;
    }
  }

  clearHitFeedback() {
    if (this.rig) {
      this.rig.clearHitFeedback();
      return;
    }
    this.vibrateTime = 0;
    this.model.position.x = 0;
    this.model.position.z = 0;
  }

  updateHitFeedback(dt) {
    if (this.rig) {
      this.rig.updateHitFeedback(dt);
      return;
    }
    if (this.vibrateTime > 0) {
      this.vibrateTime = Math.max(0, this.vibrateTime - dt);
      this.vibratePhase = (this.vibratePhase ?? 0) + dt * 150;
      if (this.vibrateTime <= 0) {
        this.model.position.x = 0;
        this.model.position.z = 0;
      } else {
        const amp = (this.vibrateAmp ?? .04) * (this.vibrateTime / this.vibrateDuration);
        this.model.position.x = Math.sin(this.vibratePhase) * amp;
        this.model.position.z = Math.cos(this.vibratePhase * 1.37) * amp * .65;
      }
    }
  }

  setDefeatedPose() {
    if (this.rig) {
      this.rig.setDefeatedPose();
      return;
    }
    this.model.rotation.set(-Math.PI / 2, 0, 0);
    this.model.position.set(0, .14, .82);
  }

  aimSkyRed(target, blend = 1, recoil = 0) {
    if (this.rig) {
      this.rig.aimSkyRed(target, blend, recoil);
      return;
    }
    if (!this.bones) return;
    const dx = target.x - this.object.position.x, dz = target.z - this.object.position.z;
    const pitch = T.MathUtils.clamp(Math.atan2(Math.max(.6, target.y - 1.5), Math.max(.6, Math.hypot(dx, dz))), .4, 1.15);
    if (this.bones.head) this.bones.head.rotation.x = T.MathUtils.lerp(this.bones.head.rotation.x, -pitch * .75, blend);
    if (this.bones.armR) {
      this.bones.armR.rotation.x = T.MathUtils.lerp(this.bones.armR.rotation.x, -(Math.PI * .5 + pitch + recoil * .22), blend);
      this.bones.armR.rotation.z = T.MathUtils.lerp(this.bones.armR.rotation.z, -.08, blend);
    }
    if (this.bones.forearmR) this.bones.forearmR.rotation.x = T.MathUtils.lerp(this.bones.forearmR.rotation.x, -.08, blend);
    this.object.updateMatrixWorld(true);
  }

  chest(front = .23) {
    const socket = this.sockets.chest;
    if (!socket) return this.object.localToWorld(new T.Vector3(0, 1.24, front));
    const forward = this.object.getWorldDirection(new T.Vector3());
    return socket.getWorldPosition(new T.Vector3()).addScaledVector(forward, front);
  }

  hand(side = 'R', reach = -.234) {
    if (this.bones) return this.bones[`forearm${side}`].localToWorld(new T.Vector3(0, reach, .022));
    const socket = this.sockets[side];
    if (socket) {
      const fist = socket.getWorldPosition(new T.Vector3());
      const arm = socket.parent.getWorldPosition(new T.Vector3());
      return fist.addScaledVector(fist.clone().sub(arm).normalize(), -.234 - reach);
    }
    return this.object.localToWorld(new T.Vector3(side === 'L' ? .3 : -.3, 1.30, .08 - reach));
  }

  snapshot() {
    const copy = new T.Group();
    copy.position.copy(this.object.position);
    copy.quaternion.copy(this.object.quaternion);
    copy.add(clone(this.model));
    const extras=[];
    copy.traverse(node => {
      if(node.userData.actorExtra)extras.push(node);
      if (node.isMesh) node.castShadow = node.receiveShadow = false;
    });
    extras.forEach(node=>node.removeFromParent());
    return copy;
  }
}

export async function loadActors() {
  await loadCharacterPack();
  const [gojo, sukuna] = await Promise.all([
    load('gojo', actorLoader), load('sukuna', actorLoader),
  ]);
  const actor = (asset, boss) => {
    if (asset) {
      try {
        const rig = new SkeletalActor(asset.scene, asset.animations, boss);
        return new Actor(rig.model, { rig });
      } catch (error) { console.warn(`GLB fallback (${boss ? 'sukuna' : 'gojo'})`, error); }
    }
    const { root, bones } = makeMannequin(boss);
    return new Actor(root, { bones });
  };
  return { gojo: actor(gojo, false), sukuna: actor(sukuna, true), wheel: makeWheel(null), shrine: null };
}

export async function loadShrineAsset() {
  await loadScenePack();
  const shrine = await load('shrine');
  return shrine?.scene ?? null;
}

function makeWheel(asset) {
  const group = new T.Group();
  const face = new T.Group();
  face.rotation.x = -Math.PI / 2;
  group.add(face);
  const materials = [];
  if (asset) {
    asset.traverse(node => {
      if (!node.isMesh) return;
      const copy = source => {
        const material = source.clone();
        materials.push({ material, color: material.color?.clone(), emission: material.emissive?.clone() });
        return material;
      };
      node.material = Array.isArray(node.material) ? node.material.map(copy) : copy(node.material);
    });
    const bounds = new T.Box3().setFromObject(asset, true);
    const size = bounds.getSize(new T.Vector3());
    const scale = .88 / Math.max(.001, size.x, size.y);
    asset.scale.multiplyScalar(scale);
    asset.position.addScaledVector(bounds.getCenter(new T.Vector3()), -scale);
    face.add(asset);
  } else {
    const color = new T.Color(0xd4af37);
    const material = new T.MeshStandardMaterial({ color, roughness: .47, metalness: .54, emissive: 0x553211, emissiveIntensity: .38 });
    materials.push({ material, color, emission: material.emissive.clone() });
    const hoop = new T.Mesh(new T.TorusGeometry(.31, .018, 6, 8), material);
    const hub = new T.Mesh(new T.IcosahedronGeometry(.053, 1), material);
    hub.scale.z=.58;
    face.add(hoop, hub);
    const bar = new T.CylinderGeometry(.012, .016, .392, 6);
    const pommel = new T.IcosahedronGeometry(.033, 1);
    for (let i = 0; i < 8; i++) {
      const spoke = new T.Group();
      spoke.rotation.z = i * Math.PI / 4;
      const shaft = new T.Mesh(bar, material);
      shaft.position.y = .205;
      const tip = new T.Mesh(pommel, material);
      tip.position.y = .407;
      spoke.add(shaft, tip);
      face.add(spoke);
    }
  }
  return {
    group,
    darken(paused) {
      for (const { material, color, emission } of materials) {
        if (color) paused ? material.color.setHex(0x16161b) : material.color.copy(color);
        if (emission) paused ? material.emissive.setHex(0x000000) : material.emissive.copy(emission);
      }
    },
  };
}
