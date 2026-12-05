import * as T from 'three';

const gojoClips = {
  idle: 'Idle', run: 'Run', attack_1: 'Attack1', attack_2: 'Attack2', attack_3: 'Attack2', black_flash: 'Attack2',
  dash: 'Blue', cast_blue: 'Blue', cast_red: 'Red', cast_purple: 'Purple', domain_sign: 'Domain',
  Gojo_AutoGuard: 'AutoGuard', simple_domain: 'AutoGuard', hit_react: 'AutoGuard',
};
const sukunaClips = {
  idle: 'Idle', run: 'Run', dash: 'Run', attack_1: 'Attack1', attack_2: 'Attack1', attack_3: 'Attack3',
  cast_red: 'Dismantle', dismantle_flick: 'Dismantle', domain_sign: 'Domain', Sukuna_Guard: 'Guard',
  Sukuna_GuardBreak: 'GuardBreak', hit_react: 'GuardBreak', Sukuna_GuardCounter: 'Attack3', finale_look_up: 'Idle',
};
const quick = /^(?:attack_|black_flash|dash|Gojo_AutoGuard|simple_domain|Sukuna_Guard|hit_react)/;
const snapAttacks = new Set(['attack_1', 'attack_2', 'attack_3', 'black_flash', 'Sukuna_GuardCounter']);
const stationaryHips = new Set(['Gojo_Idle', 'Gojo_Run', 'Sukuna_Run']);

function warpAttackPhase(state, phase) {
  if (!snapAttacks.has(state)) return phase;
  const p = T.MathUtils.clamp(phase, 0, 1);
  if (p <= .24) return Math.pow(p / .24, 1.35) * .20;
  if (p <= .48) {
    const u = (p - .24) / .24;
    return .20 + (1 - Math.pow(1 - u, 2.6)) * .56;
  }
  if (p <= .62) return .76 + ((p - .48) / .14) * .06;
  return .82 + ((p - .62) / .38) * .18;
}
const AIM_CHAIN = [['Spine1', .22], ['Spine2', .28], ['Neck', .20], ['Head', .30]];
const AIM_MAX = 1.88;
const WORLD_UP = new T.Vector3(0, 1, 0);
const _qParent = new T.Quaternion();
const _qParentInv = new T.Quaternion();
const _qDelta = new T.Quaternion();
const _qWorld = new T.Quaternion();
const _qIdentity = new T.Quaternion();
const _qModel = new T.Quaternion();
const _axis = new T.Vector3();
const _p0 = new T.Vector3();
const _p1 = new T.Vector3();
const _curDir = new T.Vector3();
const _aimDir = new T.Vector3();
const _vert = new T.Vector3();
const _toParent = new T.Matrix4();

function rotateBoneAroundAxis(bone, worldAxis, angle) {
  if (!bone || Math.abs(angle) < 1e-5) return;
  bone.parent.updateMatrixWorld(true);
  bone.parent.getWorldQuaternion(_qParent).invert();
  _axis.copy(worldAxis).applyQuaternion(_qParent).normalize();
  _qDelta.setFromAxisAngle(_axis, angle);
  bone.quaternion.premultiply(_qDelta);
  bone.updateMatrixWorld(true);
}

function alignBoneToward(bone, child, worldTargetDir, blend = 1) {
  if (!bone || !child || blend <= 1e-4) return;
  bone.parent.updateMatrixWorld(true);
  bone.getWorldPosition(_p0);
  child.getWorldPosition(_p1);
  _curDir.subVectors(_p1, _p0);
  if (_curDir.lengthSq() < 1e-8) return;
  _curDir.normalize();
  _qWorld.setFromUnitVectors(_curDir, worldTargetDir);
  if (blend < .999) _qWorld.slerp(_qIdentity, 1 - blend);
  bone.parent.getWorldQuaternion(_qParent);
  _qParentInv.copy(_qParent).invert();
  _qDelta.copy(_qParentInv).multiply(_qWorld).multiply(_qParent);
  bone.quaternion.premultiply(_qDelta);
  bone.updateMatrixWorld(true);
}

function prepareClip(clip) {
  const first = Math.min(...clip.tracks.map(track => track.times[0]));
  for (const track of clip.tracks) {
    if (first > 0) {
      // GLTFLoader can share one sampler's array with several tracks and clips.
      track.times = track.times.slice();
      track.shift(-first);
    }
    if (stationaryHips.has(clip.name) && /Hips\.position$/.test(track.name)) {
      track.values = track.values.slice();
      const [x, y] = track.values;
      // Armature is rotated +90° about X. Z is the vertical channel in this local space.
      for (let i = 3; i < track.values.length; i += 3) {
        track.values[i] = x;
        track.values[i + 1] = y;
      }
    }
  }
  return clip.resetDuration();
}

export class SkeletalActor {
  constructor(scene, clips, boss) {
    const prefix = boss ? 'Sukuna' : 'Gojo';
    const byName = new Map(clips.map(clip => [clip.name, prepareClip(clip)]));
    const materials = new Map();
    const bones = {};
    scene.traverse(node => {
      if (node.isBone) bones[node.name.replace(/^mixamorig:?/, '')] = node;
      if (!node.isMesh) return;
      const standard = source => {
        if (!materials.has(source)) {
          if (source.map) source.map.colorSpace = T.SRGBColorSpace;
          materials.set(source, new T.MeshStandardMaterial({
            map: source.map, color: source.color, metalness: .05,
            roughness: boss ? .82 : .90, side: boss ? T.DoubleSide : T.FrontSide, envMapIntensity: boss ? 1 : .72,
          }));
        }
        return materials.get(source);
      };
      node.material = Array.isArray(node.material) ? node.material.map(standard) : standard(node.material);
      node.castShadow = node.receiveShadow = true;
      if (node.isSkinnedMesh) {
        node.frustumCulled = false;
        this.skinnedMesh ??= node;
      }
    });
    if (!bones.Hips || !byName.has(`${prefix}_Idle`)) throw new Error(`Missing ${prefix} rig or idle clip`);

    this.model = new T.Group();
    this.rig = new T.Group();
    this.rig.add(scene);
    this.model.add(this.rig);
    this.model.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(this.rig, true);
    const height = box.max.y - box.min.y;
    if (!Number.isFinite(height) || height <= 0) throw new Error(`Invalid ${prefix} bind bounds`);
    const scale = (boss ? 1.90 : 1.88) / height;
    this.rig.scale.setScalar(scale);
    this.rig.position.y = -box.min.y * scale;
    this.sockets = { L: bones.LeftHand, R: bones.RightHand, head: bones.Head, headTop: bones.HeadTop_End, chest: bones.Spine2 };
    this.skeleton = bones;
    this.materials = [...materials.values()];
    this.flashTime = 0;
    this.flashDuration = .06;
    this.flashIntensity = 0;
    this.flashColor = new T.Color(0xffffff);
    this.vibrateTime = 0;
    this.vibrateDuration = .05;
    this.vibrateAmp = 0;
    this.vibratePhase = 0;
    this.bindPose = Object.values(bones).map(bone => ({
      bone, position: bone.position.clone(), quaternion: bone.quaternion.clone(), scale: bone.scale.clone(),
    }));
    this.aimChain = AIM_CHAIN.map(([name, weight]) => [bones[name], weight]).filter(([bone]) => bone);
    this.aimYaw = 0;
    this.lookbackSide = 1;
    this.defeated = false;
    this.mixer = new T.AnimationMixer(scene);
    this.actions = new Map();
    for (const [state, suffix] of Object.entries(boss ? sukunaClips : gojoClips)) {
      const clip = byName.get(`${prefix}_${suffix}`);
      if (!clip) throw new Error(`Missing ${prefix}_${suffix}`);
      // Distinct actions let two game states blend even when they share an authored clip.
      this.actions.set(state, this.mixer.clipAction(clip.clone()));
    }
    // The mesh faces +X in bind pose, but the authored clips already retarget it towards +Z.
    // Calibrate the child wrapper against the actual idle pose seen in combat.
    this.action = this.actions.get('idle').play();
    this.mixer.update(0);
    if (bones.Head) {
      const facing = bones.Head.getWorldDirection(new T.Vector3());
      this.rig.rotation.y = -Math.atan2(facing.x, facing.z);
    }
    this.idleRigYaw = this.rig.rotation.y;
  }

  resetPose() {
    this.clearRiftLook();
    this.aimYaw = 0;
    this.lookbackSide = 1;
    this.defeated = false;
    this.clearHitFeedback();
    this.rig.rotation.y = this.idleRigYaw;
    this.model.position.set(0, 0, 0);
    this.model.rotation.set(0, 0, 0);
  }

  flashHit(duration = .06, color = 0xffffff, intensity = .9, vibrate = .04) {
    this.flashTime = this.flashDuration = Math.max(.02, duration);
    this.flashColor.set(color);
    this.flashIntensity = intensity;
    if (vibrate > 0) {
      this.vibrateTime = this.vibrateDuration = Math.max(.045, duration + .02);
      this.vibrateAmp = Math.max(this.vibrateAmp, vibrate);
    }
    this.applyEmissive(1);
  }

  applyEmissive(weight) {
    for (const mat of this.materials) {
      if (weight > 1e-4) {
        mat.emissive.copy(this.flashColor);
        mat.emissiveIntensity = this.flashIntensity * weight;
      } else {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }
  }

  clearHitFeedback() {
    if (this.flashTime > 0) {
      this.flashTime = 0;
      this.applyEmissive(0);
    }
    this.vibrateTime = this.vibrateAmp = 0;
    this.rig.position.x = 0;
    this.rig.position.z = 0;
  }

  updateHitFeedback(dt) {
    if (this.flashTime > 0) {
      this.flashTime = Math.max(0, this.flashTime - dt);
      const weight = this.flashTime > 0 ? Math.pow(this.flashTime / this.flashDuration, 1.35) : 0;
      this.applyEmissive(weight);
    }
    if (this.vibrateTime > 0) {
      this.vibrateTime = Math.max(0, this.vibrateTime - dt);
      this.vibratePhase += dt * 150;
      if (this.vibrateTime <= 0) {
        this.vibrateAmp = 0;
        this.rig.position.x = 0;
        this.rig.position.z = 0;
      } else {
        const amp = this.vibrateAmp * (this.vibrateTime / this.vibrateDuration);
        this.rig.position.x = Math.sin(this.vibratePhase) * amp;
        this.rig.position.z = Math.cos(this.vibratePhase * 1.37) * amp * .65;
      }
    }
  }

  resolveAimTarget(rawYaw) {
    const wrapped = Math.atan2(Math.sin(rawYaw), Math.cos(rawYaw));
    const abs = Math.abs(wrapped);
    if (abs < 2.44) {
      if (abs > .12) this.lookbackSide = Math.sign(wrapped);
      return T.MathUtils.clamp(wrapped, -AIM_MAX, AIM_MAX);
    }
    // Past ~140°, lock the over-the-shoulder side to avoid back-facing flip jitter near ±180°.
    return this.lookbackSide * AIM_MAX;
  }

  update(dt, state, progress, moveSpeed, aimYaw = 0, lean = 0, bank = 0) {
    this.clearRiftLook();
    if (this.defeated) this.resetPose();
    const next = this.actions.get(state) ?? this.actions.get('idle');
    const phase = Number.isFinite(progress) ? progress : state === 'Sukuna_Guard' ? .65 : undefined;
    const duration = next.getClip().duration;
    if (next !== this.action || (phase !== undefined && this.progress !== undefined && phase < this.progress - .18)) {
      const fade = quick.test(state) ? .06 : .12;
      next.reset().setEffectiveWeight(1).setLoop(phase === undefined ? T.LoopRepeat : T.LoopOnce, phase === undefined ? Infinity : 1).play();
      next.clampWhenFinished = phase !== undefined;
      if (this.action && next !== this.action) this.action.crossFadeTo(next, fade, false);
      this.action = next;
    }
    if (phase === undefined) {
      next.setEffectiveTimeScale(state === 'run' ? T.MathUtils.clamp((moveSpeed ?? 9.8) / 7.2, .55, 1.95) : 1);
    } else {
      // The combat controller owns the action clock, including windups, hit stop and flow.
      const warped = warpAttackPhase(state, phase);
      const target = T.MathUtils.clamp(warped, 0, .9999) * duration;
      const rate = dt > 0 && phase >= (this.progress ?? 0) ? Math.max(0, (target - next.time) / dt) : 0;
      if (!rate) next.time = target;
      next.setEffectiveTimeScale(rate);
    }
    this.progress = phase;
    const targetLean = lean || (state === 'attack_3' || state === 'black_flash' ? .14 * Math.sin(Math.PI * (phase ?? 0)) : 0);
    const blend = Math.min(1, dt * 16);
    this.model.rotation.x = T.MathUtils.lerp(this.model.rotation.x, targetLean, blend);
    this.model.rotation.z = T.MathUtils.lerp(this.model.rotation.z, bank, blend);
    this.mixer.update(dt);

    if (state === 'run' || state === 'idle') {
      const target = Math.abs(aimYaw) > 1e-4 ? this.resolveAimTarget(aimYaw) : 0;
      const rate = target === 0 ? 18 : 16;
      this.aimYaw = T.MathUtils.lerp(this.aimYaw, target, 1 - Math.exp(-rate * Math.max(0, dt)));
      if (Math.abs(this.aimYaw) < 1e-4) this.aimYaw = 0;
    } else {
      this.aimYaw = 0;
    }
    if (this.aimYaw) {
      this.model.updateMatrixWorld(true);
      for (const [bone, weight] of this.aimChain) rotateBoneAroundAxis(bone, WORLD_UP, this.aimYaw * weight);
    }
  }

  aimSkyRed(target, blend = 1, recoil = 0) {
    if (blend <= 1e-4) return;
    const b = this.skeleton;
    this.model.updateMatrixWorld(true);
    const yaw = this.model.parent ? this.model.parent.rotation.y : 0;
    const charRight = _axis.set(Math.cos(yaw), 0, -Math.sin(yaw)).clone();
    const head = b.Head ?? b.Spine2;
    if (head) {
      head.getWorldPosition(_p0);
      const dx = target.x - _p0.x, dz = target.z - _p0.z;
      const horiz = Math.max(.6, Math.hypot(dx, dz));
      const pitch = T.MathUtils.clamp(Math.atan2(Math.max(.5, target.y - _p0.y), horiz), .34, 1.02);
      rotateBoneAroundAxis(b.Spine2, charRight, -pitch * .26 * blend);
      rotateBoneAroundAxis(b.Neck, charRight, -pitch * .24 * blend);
      rotateBoneAroundAxis(b.Head, charRight, -pitch * .46 * blend);
    }
    if (b.RightArm && b.RightForeArm) {
      b.RightArm.getWorldPosition(_p0);
      _aimDir.subVectors(target, _p0).normalize();
      if (recoil > 1e-4) {
        _qDelta.setFromAxisAngle(charRight, -.20 * recoil);
        _aimDir.applyQuaternion(_qDelta).normalize();
      }
      if (b.RightShoulder) alignBoneToward(b.RightShoulder, b.RightArm, _aimDir, .22 * blend);
      alignBoneToward(b.RightArm, b.RightForeArm, _aimDir, blend);
      if (b.RightHand) {
        b.RightForeArm.getWorldPosition(_p0);
        _aimDir.subVectors(target, _p0).normalize();
        if (recoil > 1e-4) {
          _qDelta.setFromAxisAngle(charRight, -.24 * recoil);
          _aimDir.applyQuaternion(_qDelta).normalize();
        }
        alignBoneToward(b.RightForeArm, b.RightHand, _aimDir, blend);
      }
    }
    this.model.updateMatrixWorld(true);
  }

  lookDownSlightly(blend) {
    const head = this.skeleton.Head;
    if (!head || blend < 1e-4) return;
    this.riftHeadBase ??= new T.Quaternion();
    this.riftHeadBase.copy(head.quaternion);
    this.riftHeadActive = true;
    const yaw = this.model.parent?.rotation.y ?? 0;
    rotateBoneAroundAxis(head, _axis.set(Math.cos(yaw), 0, -Math.sin(yaw)), .12 * blend);
  }

  clearRiftLook() {
    if (!this.riftHeadActive) return;
    // Restore the clip's pose before the next mixer update, even on a held key.
    this.skeleton.Head.quaternion.copy(this.riftHeadBase);
    this.riftHeadActive = false;
  }

  poseRiftRest(blend) {
    this.rig.rotation.y = T.MathUtils.lerp(this.idleRigYaw, -Math.PI / 2, blend);
    for (const { bone, position, quaternion } of this.bindPose) {
      bone.position.lerp(position, blend);
      bone.quaternion.slerp(quaternion, blend);
    }
    this.model.rotation.x *= 1 - blend;
    this.model.rotation.z *= 1 - blend;
  }

  poseRiftBrace(forward, blend) {
    if (blend < 1e-4) return;
    this.poseRiftRest(blend);
    const right = new T.Vector3(forward.z, 0, -forward.x);
    const bones = this.skeleton;
    for (const [side, sign] of [['Left', -1], ['Right', 1]]) {
      rotateBoneAroundAxis(bones[side + 'UpLeg'], forward, sign * .11 * blend);
      const arm = bones[side + 'Arm'];
      const elbow = bones[side + 'ForeArm'];
      const hand = bones[side + 'Hand'];
      alignBoneToward(arm, elbow, forward.clone().multiplyScalar(.27).addScaledVector(right, sign * .30).setY(-1.1).normalize(), blend);
      alignBoneToward(elbow, hand, forward.clone().multiplyScalar(.37).addScaledVector(right, sign * -.10).setY(.44).normalize(), blend);
    }
    this.model.updateMatrixWorld(true);
  }

  setDefeatedPose() {
    this.aimYaw = 0;
    this.defeated = true;
    this.model.position.set(0, 0, 0);
    this.model.rotation.set(0, 0, 0);
    this.rig.rotation.y = -Math.PI / 2;
    for (const { bone, position, quaternion, scale } of this.bindPose) {
      bone.position.copy(position);
      bone.quaternion.copy(quaternion);
      bone.scale.copy(scale);
    }
    this.model.updateMatrixWorld(true);
    this.model.getWorldQuaternion(_qModel);
    const left = new T.Vector3(1, 0, 0).applyQuaternion(_qModel);
    const upAxis = new T.Vector3(0, 1, 0).applyQuaternion(_qModel);
    const front = new T.Vector3(0, 0, 1).applyQuaternion(_qModel);
    const b = this.skeleton;
    // Natural supine pose: relaxed head tilt, arms splayed out, legs extended with slight turnout.
    rotateBoneAroundAxis(b.Spine1, left, -.05);
    rotateBoneAroundAxis(b.Neck, upAxis, .12);
    rotateBoneAroundAxis(b.Head, upAxis, .16);
    rotateBoneAroundAxis(b.Head, left, -.14);
    rotateBoneAroundAxis(b.LeftArm, front, .42);
    rotateBoneAroundAxis(b.LeftArm, left, -.10);
    rotateBoneAroundAxis(b.LeftForeArm, front, .16);
    rotateBoneAroundAxis(b.RightArm, front, -.62);
    rotateBoneAroundAxis(b.RightArm, left, -.12);
    rotateBoneAroundAxis(b.RightForeArm, front, -.22);
    rotateBoneAroundAxis(b.LeftUpLeg, front, .09);
    rotateBoneAroundAxis(b.LeftUpLeg, upAxis, .18);
    rotateBoneAroundAxis(b.RightUpLeg, front, -.15);
    rotateBoneAroundAxis(b.RightUpLeg, upAxis, -.24);
    rotateBoneAroundAxis(b.RightLeg, left, .10);

    // Lay flat face-up: original +Y (head) goes to -Z, original +Z (chest/face) faces +Y (sky).
    this.model.rotation.set(-Math.PI / 2, 0, 0);
    this.model.updateMatrixWorld(true);
    let minY = Infinity, minZ = Infinity, maxZ = -Infinity;
    const mesh = this.skinnedMesh;
    const parent = this.model.parent;
    if (mesh && parent) {
      parent.updateMatrixWorld(true);
      _toParent.copy(parent.matrixWorld).invert().multiply(mesh.matrixWorld);
      const count = mesh.geometry.attributes.position.count;
      const stride = Math.max(1, Math.floor(count / 700));
      for (let i = 0; i < count; i += stride) {
        mesh.getVertexPosition(i, _vert).applyMatrix4(_toParent);
        if (_vert.y < minY) minY = _vert.y;
        if (_vert.z < minZ) minZ = _vert.z;
        if (_vert.z > maxZ) maxZ = _vert.z;
      }
    }
    if (Number.isFinite(minY)) {
      this.model.position.y = -minY - .015;
      this.model.position.z = -(minZ + maxZ) * .5;
    } else {
      this.model.position.set(0, .14, .90);
    }
    this.model.updateMatrixWorld(true);
  }
}
