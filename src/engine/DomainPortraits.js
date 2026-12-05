import * as T from 'three';
import { applyPose } from './PoseBank.js';

const PORTRAIT_W = 640;
const PORTRAIT_H = 320;
const WORLD_UP = new T.Vector3(0, 1, 0);

// 3D 面部局部锚点比例（以头骨到头顶 span 为基准，左右分别为五条悟 / 宿傩）
const RIG_FACE_SPECS = [
  // 五条悟：居中偏右、微向右隔框凝视宿傩
  { yaw: 0.14, camX: -0.055, lookX: -0.036, lookY: 0.27, dist: 1.25, liftPitch: -0.24,
    nose: [-0.012, 0.242, 0.39], eyeL: [-0.115, 0.410, 0.36], eyeR: [0.115, 0.410, 0.36], chin: [0.0, -0.03, 0.34] },
  // 两面宿傩：居中偏左、微向左隔框凝视五条悟
  { yaw: -0.14, camX: 0.055, lookX: 0.036, lookY: 0.27, dist: 1.25, liftPitch: -0.26,
    nose: [-0.005, 0.255, 0.39], eyeL: [-0.125, 0.405, 0.36], eyeR: [0.125, 0.405, 0.36], chin: [0.0, -0.03, 0.34] },
];

const MANNEQUIN_FACE_SPECS = [
  { yaw: 0.15, camX: -0.055, lookX: -0.036, lookY: 0.065, dist: 1.24, liftPitch: 0.04,
    nose: [0.0, 0.050, 0.114], eyeL: [-0.041, 0.092, 0.102], eyeR: [0.041, 0.092, 0.102], chin: [0.0, 0.005, 0.088] },
  { yaw: -0.15, camX: 0.055, lookX: 0.036, lookY: 0.065, dist: 1.24, liftPitch: 0.04,
    nose: [0.0, 0.050, 0.114], eyeL: [-0.041, 0.092, 0.102], eyeR: [0.041, 0.092, 0.102], chin: [0.0, 0.005, 0.088] },
];

function createCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rotateBoneWorld(bone, worldAxis, angle) {
  if (!bone?.parent || Math.abs(angle) < 1e-5) return;
  bone.parent.updateMatrixWorld(true);
  const qInv = bone.parent.getWorldQuaternion(new T.Quaternion()).invert();
  const localAxis = worldAxis.clone().applyQuaternion(qInv).normalize();
  bone.quaternion.premultiply(new T.Quaternion().setFromAxisAngle(localAxis, angle));
  bone.updateMatrixWorld(true);
}

function alignBoneDir(bone, child, worldTargetDir) {
  if (!bone?.parent || !child) return;
  bone.parent.updateMatrixWorld(true);
  const p0 = bone.getWorldPosition(new T.Vector3());
  const p1 = child.getWorldPosition(new T.Vector3());
  const cur = p1.sub(p0);
  if (cur.lengthSq() < 1e-8) return;
  cur.normalize();
  const qWorld = new T.Quaternion().setFromUnitVectors(cur, worldTargetDir.clone().normalize());
  const qParent = bone.parent.getWorldQuaternion(new T.Quaternion());
  const qDelta = qParent.clone().invert().multiply(qWorld).multiply(qParent);
  bone.quaternion.premultiply(qDelta);
  bone.updateMatrixWorld(true);
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

function cubicBezier(p0, p1, p2, p3, t) {
  const u = 1 - t;
  const tt = t * t, uu = u * u;
  const uuu = uu * u, ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export class DomainPortraits {
  constructor(renderer) {
    this.renderer = renderer;
    this.width = PORTRAIT_W;
    this.height = PORTRAIT_H;
    this.target = new T.WebGLRenderTarget(this.width, this.height);
    this.camera = new T.PerspectiveCamera(18, this.width / this.height, 0.1, 12);
    this.scene = new T.Scene();
    this.scene.background = null;
    this.scene.add(new T.HemisphereLight(0xf6f4ef, 0x242632, 1.15));
    this.keyLight = new T.DirectionalLight(0xffffff, 2.8);
    this.rimLight = new T.DirectionalLight(0xf4f6fa, 3.0);
    this.fillLight = new T.DirectionalLight(0xe4e8f0, 1.55);
    this.scene.add(this.keyLight, this.rimLight, this.fillLight);
    this.contexts = [document.getElementById('portrait-gojo'), document.getElementById('portrait-sukuna')].map(canvas => {
      canvas.width = this.width;
      canvas.height = this.height;
      return canvas.getContext('2d');
    });
    this.baseCanvases = [createCanvas(this.width, this.height), createCanvas(this.width, this.height)];
    this.spriteCanvas = createCanvas(this.width, this.height);
    this.spriteCtx = this.spriteCanvas.getContext('2d');
    this.pixels = new Uint8Array(this.width * this.height * 4);
    this.anchors = [null, null];
    this.options = { shrine: false };
    this.lastFrameKey = '';
  }

  capture(gojo, sukuna, { shrine = false, swapSides = false } = {}) {
    this.options = { shrine: Boolean(shrine) };
    this.lastFrameKey = '';
    for (const [index, actor] of [gojo, sukuna].entries()) this.panel(actor, index, swapSides);
    this.renderFrame(0, { shrine: this.options.shrine });
  }

  prepareClone(actor, index, direction = 1) {
    const copy = actor.snapshot();
    copy.position.set(0, 0, 0);
    copy.rotation.set(0, 0, 0);
    copy.scale.set(1, 1, 1);
    const model = copy.children[0];
    if (model) {
      model.position.set(0, 0, 0);
      model.rotation.set(0, 0, 0);
    }
    const spec = (actor.rig ? RIG_FACE_SPECS : MANNEQUIN_FACE_SPECS)[index];
    const bones = {};
    if (actor.rig) {
      const rig = model?.children[0];
      const sceneRoot = rig?.children[0];
      if (rig) {
        rig.position.x = 0;
        rig.position.z = 0;
        rig.rotation.set(0, actor.rig.idleRigYaw, 0);
      }
      if (sceneRoot) {
        const idleClip = actor.rig.actions.get('idle')?.getClip();
        if (idleClip) {
          const mixer = new T.AnimationMixer(sceneRoot);
          mixer.clipAction(idleClip).reset().setEffectiveWeight(1).play();
          mixer.update(0);
          mixer.stopAllAction();
          mixer.uncacheRoot(sceneRoot);
        }
        sceneRoot.traverse(node => {
          if (node.isBone) bones[node.name.replace(/^mixamorig:?/, '')] = node;
        });
      }
      copy.updateMatrixWorld(true);
      // 彻底垂放双臂远离胸口与下巴，杜绝任何手掌或拳头进入面部特写画面
      alignBoneDir(bones.LeftArm, bones.LeftForeArm, new T.Vector3(0.24, -0.96, -0.06));
      alignBoneDir(bones.LeftForeArm, bones.LeftHand, new T.Vector3(0.14, -0.98, 0.04));
      alignBoneDir(bones.RightArm, bones.RightForeArm, new T.Vector3(-0.24, -0.96, -0.06));
      alignBoneDir(bones.RightForeArm, bones.RightHand, new T.Vector3(-0.14, -0.98, 0.04));
      // 抵消 idle 动画自带的侧头与低头，使双目直视中缝并完整露出五官
      if (bones.Head) {
        const curFace = bones.Head.getWorldDirection(new T.Vector3());
        const curYaw = Math.atan2(curFace.x, curFace.z);
        rotateBoneWorld(bones.Neck, WORLD_UP, -curYaw * 0.45);
        rotateBoneWorld(bones.Head, WORLD_UP, -curYaw * 0.55);
      }
      const rightX = new T.Vector3(1, 0, 0);
      rotateBoneWorld(bones.Spine2, rightX, spec.liftPitch * 0.25);
      rotateBoneWorld(bones.Neck, rightX, spec.liftPitch * 0.35);
      rotateBoneWorld(bones.Head, rightX, spec.liftPitch * 0.40);
    } else {
      copy.traverse(node => { if (node.isBone) bones[node.name] = node; });
      if (bones.pelvis && bones.torso) applyPose(bones, 'idle', 0, 1);
      if (bones.upperArmL) bones.upperArmL.rotation.set(0.18, 0, -0.25);
      if (bones.upperArmR) bones.upperArmR.rotation.set(0.18, 0, 0.25);
      if (bones.forearmL) bones.forearmL.rotation.set(-0.2, 0, 0);
      if (bones.forearmR) bones.forearmR.rotation.set(-0.2, 0, 0);
      if (bones.head) bones.head.rotation.set(spec.liftPitch, 0, 0);
    }
    copy.rotation.y = direction * spec.yaw;
    copy.updateMatrixWorld(true);
    return { copy, bones, spec };
  }

  panel(actor, index, swapSides = false) {
    const { renderer, scene, camera, target, width, height, pixels } = this;
    const direction = swapSides ? -1 : 1;
    const side = (index === 0 ? 1 : -1) * direction;
    const { copy, bones, spec } = this.prepareClone(actor, index, direction);
    const savedEmissive = [];
    copy.traverse(node => {
      if (!node.isMesh) return;
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) {
        if (mat && mat.emissiveIntensity > 0 && !savedEmissive.some(entry => entry.mat === mat)) {
          savedEmissive.push({ mat, value: mat.emissiveIntensity });
          mat.emissiveIntensity = 0;
        }
      }
    });
    scene.add(copy);
    this.keyLight.position.set(side * 1.15, 2.0, 3.8);
    this.fillLight.position.set(-side * 1.6, 1.1, 3.4);
    this.rimLight.position.set(-side * 2.5, 2.2, -3.1);
    const previousTarget = renderer.getRenderTarget();
    const previousColor = renderer.getClearColor(new T.Color());
    const previousAlpha = renderer.getClearAlpha();
    try {
      copy.updateMatrixWorld(true);
      const headBone = actor.rig
        ? (bones.Head ?? copy.getObjectByName(actor.sockets.head?.name ?? 'Head'))
        : (bones.head ?? copy.getObjectByName('head'));
      const headTopBone = actor.rig ? bones.HeadTop_End : null;
      const headPos = headBone?.getWorldPosition(new T.Vector3()) ?? new T.Vector3(0, 1.54, 0);
      const headTopPos = headTopBone ? headTopBone.getWorldPosition(new T.Vector3()) : null;
      const headSpan = headTopPos ? Math.max(0.16, headTopPos.distanceTo(headPos)) : (actor.rig ? 0.24 : 1);
      const headUp = headTopPos ? headTopPos.clone().sub(headPos).normalize() : WORLD_UP.clone();
      const rawForward = headBone
        ? headBone.getWorldDirection(new T.Vector3())
        : new T.Vector3(Math.sin(spec.yaw), 0, Math.cos(spec.yaw));
      const faceRight = new T.Vector3().crossVectors(headUp, rawForward).normalize();
      const faceForward = new T.Vector3().crossVectors(faceRight, headUp).normalize();
      const toWorld = ([rx, ry, rz]) => headPos.clone()
        .addScaledVector(faceRight, rx * headSpan)
        .addScaledVector(headUp, ry * headSpan)
        .addScaledVector(faceForward, rz * headSpan);
      const lookY = headPos.y + spec.lookY * headSpan;
      camera.position.set(headPos.x + direction * spec.camX, lookY + 0.01, headPos.z + spec.dist);
      camera.lookAt(headPos.x + direction * spec.lookX, lookY, headPos.z);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
      const project = pt => {
        const ndc = pt.clone().project(camera);
        return { x: (ndc.x * 0.5 + 0.5) * width, y: (0.5 - ndc.y * 0.5) * height };
      };
      const nose = project(toWorld(spec.nose));
      const eyeL = project(toWorld(spec.eyeL));
      const eyeR = project(toWorld(spec.eyeR));
      const chin = project(toWorld(spec.chin));
      const faceScale = Math.max(0.60, Math.min(1.35, Math.hypot(chin.x - nose.x, chin.y - nose.y) / 56));
      this.anchors[index] = { nose, eyeL, eyeR, chin, faceScale };

      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
      this.composeMangaBase(index, pixels, this.anchors[index]);
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.setClearColor(previousColor, previousAlpha);
      for (const { mat, value } of savedEmissive) mat.emissiveIntensity = value;
      copy.removeFromParent();
      copy.traverse(node => { if (node.isSkinnedMesh) node.skeleton.dispose(); });
    }
  }

  drawSpeedlines(ctx, cx, cy, seed, foreground = false) {
    const { width, height } = this;
    const rand = seededRand(seed);
    const count = foreground ? 18 : 118;
    const maxR = Math.hypot(width, height) * 0.85;
    ctx.save();
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * (foreground ? 0.25 : 0.08);
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const px = -sin, py = cos;
      const innerR = foreground ? (158 + rand() * 88) : (92 + rand() * 140);
      const outerR = maxR + 24;
      const halfW = foreground ? (0.45 + rand() * 1.1) : (0.55 + rand() * 2.4);
      const tipW = foreground ? 0.08 : (rand() < 0.28 ? 0.35 : 0.12);
      const alpha = foreground ? (0.14 + rand() * 0.22) : (0.14 + rand() * 0.52);
      const shade = rand() < 0.72 ? 244 : 186;
      ctx.fillStyle = `rgba(${shade},${shade},${Math.min(255, shade + 4)},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(cx + cos * innerR - px * tipW, cy + sin * innerR - py * tipW);
      ctx.lineTo(cx + cos * outerR - px * halfW, cy + sin * outerR - py * halfW);
      ctx.lineTo(cx + cos * outerR + px * halfW, cy + sin * outerR + py * halfW);
      ctx.lineTo(cx + cos * innerR + px * tipW, cy + sin * innerR + py * tipW);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  composeMangaBase(index, pixels, anchor) {
    const { width, height, spriteCtx, spriteCanvas } = this;
    const baseCtx = this.baseCanvases[index].getContext('2d');
    const fx = anchor?.nose.x ?? width * (index === 0 ? 0.54 : 0.46);
    const fy = (anchor?.eyeL.y ?? height * 0.40) + 12;

    // 1. 深墨黑漫画底 + 放射暗光
    const bg = baseCtx.createRadialGradient(fx, fy, 16, fx, fy, width * 0.68);
    bg.addColorStop(0, '#1a1b22');
    bg.addColorStop(0.36, '#0d0e13');
    bg.addColorStop(1, '#050508');
    baseCtx.fillStyle = bg;
    baseCtx.fillRect(0, 0, width, height);
    this.drawSpeedlines(baseCtx, fx, fy, index === 0 ? 2301 : 2302, false);

    // 2. 提取人物亮度与透明度缓冲
    const total = width * height;
    const lumaBuf = new Float32Array(total);
    const alphaBuf = new Uint8Array(total);
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * width;
      const dstRow = y * width;
      for (let x = 0; x < width; x++) {
        const s = (srcRow + x) * 4;
        const idx = dstRow + x;
        alphaBuf[idx] = pixels[s + 3];
        if (pixels[s + 3] > 8) {
          lumaBuf[idx] = (0.2126 * pixels[s] + 0.7152 * pixels[s + 1] + 0.0722 * pixels[s + 2]) / 255;
        }
      }
    }

    // 3. 强 S 曲线高对比度漫画灰阶 + Sobel 墨线 + 45° 斜向半调网点
    const image = spriteCtx.createImageData(width, height);
    const data = image.data;
    const invCell = 1 / (4.4 * Math.SQRT2);
    for (let y = 0; y < height; y++) {
      const yUp = y > 0 ? y - 1 : 0;
      const yDn = y < height - 1 ? y + 1 : height - 1;
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const a = alphaBuf[idx];
        if (a <= 10) continue;
        const xL = x > 0 ? x - 1 : 0;
        const xR = x < width - 1 ? x + 1 : width - 1;
        const raw = lumaBuf[idx];
        const gx = lumaBuf[y * width + xR] - lumaBuf[y * width + xL];
        const gy = lumaBuf[yDn * width + x] - lumaBuf[yUp * width + x];
        const edge = Math.hypot(gx, gy);
        const silhouette = alphaBuf[y * width + xL] < 60 || alphaBuf[y * width + xR] < 60
          || alphaBuf[yUp * width + x] < 60 || alphaBuf[yDn * width + x] < 60;

        // 强 S 曲线拉伸高反差黑白
        const stretched = clamp01((Math.pow(raw, 0.78) - 0.06) / 0.84);
        const s1 = stretched * stretched * (3 - 2 * stretched);
        const s2 = s1 * s1 * (3 - 2 * s1);
        let tone = stretched * 0.22 + s2 * 0.78;

        // 内部五官与发丝墨线增强
        if (!silhouette && edge > 0.085) {
          tone = Math.max(0.03, tone - Math.min(0.46, (edge - 0.085) * 1.85));
        }
        // 45° 斜向漫画半调网点（仅在中暗灰阶区出现，保持高光发丝与亮面皮肤清透）
        if (tone > 0.08 && tone < 0.62) {
          const u = (x + y) * invCell;
          const v = (x - y) * invCell;
          const du = u - Math.floor(u) - 0.5;
          const dv = v - Math.floor(v) - 0.5;
          const dist = Math.hypot(du, dv);
          const dotR = (0.62 - tone) * 0.54;
          if (dist < dotR + 0.07) {
            const blend = clamp01((dotR + 0.07 - dist) / 0.14);
            tone *= 1 - blend * 0.52;
          }
        }
        // 人物剪影边缘极细亮灰反光轮廓，使深色衣领/黑发在墨底上锐利分离
        if (silhouette && tone < 0.42) tone = Math.max(tone, 0.62);

        const ink = Math.round(clamp01(tone) * 246 + 5);
        const o = idx * 4;
        data[o] = ink;
        data[o + 1] = ink;
        data[o + 2] = Math.min(255, ink + 2);
        data[o + 3] = a;
      }
    }
    spriteCtx.putImageData(image, 0, 0);
    baseCtx.drawImage(spriteCanvas, 0, 0);

    // 4. 前景边缘速度丝线 + 漫画压迫感暗角
    this.drawSpeedlines(baseCtx, fx, fy, index === 0 ? 9301 : 9302, true);
    const vig = baseCtx.createRadialGradient(fx, fy, height * 0.34, width * 0.5, height * 0.5, width * 0.62);
    vig.addColorStop(0, 'rgba(4,4,8,0)');
    vig.addColorStop(0.68, 'rgba(4,4,8,0.22)');
    vig.addColorStop(1, 'rgba(3,3,6,0.78)');
    baseCtx.fillStyle = vig;
    baseCtx.fillRect(0, 0, width, height);
    const bottomShade = baseCtx.createLinearGradient(0, height * 0.72, 0, height);
    bottomShade.addColorStop(0, 'rgba(5,5,9,0)');
    bottomShade.addColorStop(1, 'rgba(5,5,9,0.58)');
    baseCtx.fillStyle = bottomShade;
    baseCtx.fillRect(0, height * 0.72, width, height * 0.28);
  }

  renderFrame(progress, options = {}) {
    const shrine = options.shrine ?? this.options.shrine ?? false;
    const reduced = Boolean(options.reducedMotion);
    const p = reduced ? 0.88 : clamp01(progress ?? 0);
    const key = `${Math.round(p * 1000)}:${shrine ? 1 : 0}:${reduced ? 1 : 0}`;
    if (key === this.lastFrameKey) return;
    this.lastFrameKey = key;

    for (let index = 0; index < 2; index++) {
      const ctx = this.contexts[index];
      const base = this.baseCanvases[index];
      if (!ctx || !base) continue;
      ctx.save();
      ctx.fillStyle = '#050508';
      ctx.fillRect(0, 0, this.width, this.height);

      // 宿傩吃满 0.01 秒无量空处时，0.15 → 0.55 附加极轻微高频神经震颤 (±1.5px)
      if (index === 1 && !shrine && !reduced && p >= 0.15 && p <= 0.55) {
        const u = (p - 0.15) / 0.40;
        const env = Math.sin(Math.PI * u);
        const jx = (Math.sin(p * 195) * 0.65 + Math.cos(p * 321) * 0.35) * 1.5 * env;
        const jy = (Math.cos(p * 241) * 0.65 + Math.sin(p * 383) * 0.35) * 1.3 * env;
        ctx.translate(jx, jy);
      }
      ctx.drawImage(base, 0, 0);

      const anchor = this.anchors[index];
      if (anchor) {
        if (index === 0) this.drawGojoBlood(ctx, anchor, p);
        else this.drawSukunaBlood(ctx, anchor, p, shrine);
      }
      ctx.restore();
    }
  }

  drawGojoBlood(ctx, anchor, p) {
    const s = anchor.faceScale;
    const n = anchor.nose;
    // 主鼻血：0.12 渗珠 → 0.55 沿人中绕嘴角淌落凝聚 → 0.90 加粗并坠落血珠
    this.drawBloodStream(ctx, {
      p0: { x: n.x + 2.0 * s, y: n.y },
      c1: { x: n.x + 4.4 * s, y: n.y + 18 * s },
      c2: { x: n.x + 8.2 * s, y: n.y + 39 * s },
      p3: { x: n.x + 4.6 * s, y: n.y + 68 * s },
      baseWidth: 2.35 * s,
      maxExtra: 0.34,
      start: 0.12,
      flowEnd: 0.55,
      thickEnd: 0.90,
      dropStart: 0.60,
      dropEnd: 0.93,
      dropDist: 50 * s,
      seed: 1.7,
    }, p);
    // 次级微渗血丝（略晚且更细短，增加烧脑出血有机层次）
    this.drawBloodStream(ctx, {
      p0: { x: n.x - 2.4 * s, y: n.y + 0.5 * s },
      c1: { x: n.x - 3.6 * s, y: n.y + 8 * s },
      c2: { x: n.x - 1.6 * s, y: n.y + 16 * s },
      p3: { x: n.x - 2.6 * s, y: n.y + 24 * s },
      baseWidth: 1.4 * s,
      maxExtra: 0.20,
      start: 0.34,
      flowEnd: 0.72,
      thickEnd: 0.90,
      dropStart: 2,
      dropEnd: 2,
      dropDist: 0,
      seed: 4.3,
    }, p);
  }

  drawSukunaBlood(ctx, anchor, p, shrine) {
    const s = anchor.faceScale;
    const n = anchor.nose;
    // 鼻血（两条分支均有）
    this.drawBloodStream(ctx, {
      p0: { x: n.x - 1.6 * s, y: n.y },
      c1: { x: n.x - 3.8 * s, y: n.y + 17 * s },
      c2: { x: n.x - 6.8 * s, y: n.y + 37 * s },
      p3: { x: n.x - 3.4 * s, y: n.y + 64 * s },
      baseWidth: (shrine ? 2.30 : 2.05) * s,
      maxExtra: shrine ? 0.28 : 0.30,
      start: 0.13,
      flowEnd: 0.56,
      thickEnd: 0.90,
      dropStart: 0.63,
      dropEnd: 0.94,
      dropDist: 46 * s,
      seed: 2.9,
    }, p);

    if (shrine) return;
    // 0.01 秒无量空处脑伤分支：双眼角同步渗出并滑落细长暗红血痕
    const eL = anchor.eyeL;
    const eR = anchor.eyeR;
    this.drawBloodStream(ctx, {
      p0: { x: eL.x, y: eL.y },
      c1: { x: eL.x - 4.0 * s, y: eL.y + 24 * s },
      c2: { x: eL.x - 1.0 * s, y: eL.y + 52 * s },
      p3: { x: eL.x - 3.2 * s, y: eL.y + 84 * s },
      baseWidth: 1.65 * s,
      maxExtra: 0.26,
      start: 0.12,
      flowEnd: 0.55,
      thickEnd: 0.90,
      dropStart: 0.58,
      dropEnd: 0.90,
      dropDist: 42 * s,
      seed: 6.1,
    }, p);
    this.drawBloodStream(ctx, {
      p0: { x: eR.x, y: eR.y },
      c1: { x: eR.x + 3.6 * s, y: eR.y + 23 * s },
      c2: { x: eR.x + 1.0 * s, y: eR.y + 50 * s },
      p3: { x: eR.x + 2.8 * s, y: eR.y + 80 * s },
      baseWidth: 1.62 * s,
      maxExtra: 0.24,
      start: 0.14,
      flowEnd: 0.57,
      thickEnd: 0.90,
      dropStart: 0.66,
      dropEnd: 0.95,
      dropDist: 40 * s,
      seed: 8.4,
    }, p);
  }

  drawBloodStream(ctx, spec, p) {
    const { p0, c1, c2, p3, baseWidth, maxExtra, start, flowEnd, thickEnd, dropStart, dropEnd, dropDist, seed } = spec;
    if (p < start) return;

    const beadT = clamp01((p - start) / 0.085);
    const flowRaw = clamp01((p - (start + 0.045)) / Math.max(0.05, flowEnd - (start + 0.045)));
    const flowT = flowRaw * flowRaw * 0.35 + (1 - Math.pow(1 - flowRaw, 2.4)) * 0.65;
    const thickT = clamp01((p - flowEnd) / Math.max(0.05, thickEnd - flowEnd));
    const widthMul = 1 + thickT * maxExtra;

    ctx.save();
    // 起点先渗出一滴圆润血珠
    const beadR = (baseWidth * 0.72 + baseWidth * 0.35 * thickT) * (0.28 + 0.72 * beadT);
    this.drawOrganicBlob(ctx, p0.x, p0.y + beadR * 0.18, beadR * 1.12, beadR * 1.02, 0.92);

    if (flowT > 0.015) {
      const steps = 26;
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * flowT;
        pts.push(cubicBezier(p0, c1, c2, p3, t));
      }
      const leftPts = [];
      const rightPts = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const prev = pts[Math.max(0, i - 1)];
        const next = pts[Math.min(steps, i + 1)];
        const tx = next.x - prev.x;
        const ty = next.y - prev.y;
        const len = Math.hypot(tx, ty) || 1;
        const nx = -ty / len;
        const ny = tx / len;
        const wobble = 1 + 0.22 * Math.sin(u * 11 + seed) + 0.12 * Math.cos(u * 23 + seed * 1.7);
        const startPool = 1 + 0.42 * Math.exp(-u * 7.5);
        const tipBulge = u > 0.80 ? 1 + 0.55 * Math.sin(((u - 0.80) / 0.20) * Math.PI * 0.78) : 1;
        const halfW = baseWidth * 0.5 * widthMul * wobble * startPool * tipBulge * (0.68 + 0.32 * Math.min(1, flowT * 1.5));
        leftPts.push({ x: pts[i].x + nx * halfW, y: pts[i].y + ny * halfW });
        rightPts.push({ x: pts[i].x - nx * halfW, y: pts[i].y - ny * halfW });
      }
      const tip = pts[steps];
      const traceRibbon = inflate => {
        ctx.beginPath();
        ctx.moveTo(leftPts[0].x, leftPts[0].y);
        for (let i = 1; i <= steps; i++) ctx.lineTo(leftPts[i].x, leftPts[i].y);
        for (let i = steps; i >= 0; i--) ctx.lineTo(rightPts[i].x, rightPts[i].y);
        ctx.closePath();
        if (inflate > 0) {
          ctx.lineWidth = inflate;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.stroke();
        }
        ctx.fill();
      };

      // 1. 轻微暗红晕染阴影
      ctx.fillStyle = 'rgba(90, 5, 17, 0.34)';
      ctx.strokeStyle = 'rgba(90, 5, 17, 0.30)';
      traceRibbon(2.6);

      // 2. 深暗红底边 (#5a0511)
      ctx.fillStyle = '#5a0511';
      ctx.strokeStyle = '#5a0511';
      traceRibbon(1.1);

      // 3. 鲜红主体渐变 (#cf0f28)
      const grad = ctx.createLinearGradient(p0.x, p0.y, tip.x, tip.y);
      grad.addColorStop(0, '#8d0719');
      grad.addColorStop(0.35, '#cf0f28');
      grad.addColorStop(1, '#e11834');
      ctx.fillStyle = grad;
      traceRibbon(0);

      // 4. 末端凝聚下垂血滴
      const tipR = baseWidth * (0.68 + 0.34 * thickT) * Math.min(1, flowT * 1.6);
      const hang = thickT > 0 && p < dropStart ? Math.min(1, (p - flowEnd) / Math.max(0.05, dropStart - flowEnd)) : 0;
      this.drawOrganicBlob(ctx, tip.x, tip.y + tipR * (0.45 + hang * 0.85), tipR * (0.86 - hang * 0.08), tipR * (1.12 + hang * 0.42), 0.98);

      // 沿血痕中段点缀极细湿润亮丝
      ctx.strokeStyle = 'rgba(255, 224, 228, 0.32)';
      ctx.lineWidth = Math.max(0.7, baseWidth * 0.16);
      ctx.lineCap = 'round';
      ctx.beginPath();
      const hiStart = Math.max(1, Math.floor(steps * 0.18));
      const hiEnd = Math.max(hiStart + 1, Math.floor(steps * 0.78));
      ctx.moveTo(pts[hiStart].x - baseWidth * 0.14, pts[hiStart].y);
      for (let i = hiStart + 1; i <= hiEnd; i++) ctx.lineTo(pts[i].x - baseWidth * 0.14, pts[i].y);
      ctx.stroke();

      // 5. 重力脱离下坠血珠
      if (dropDist > 0 && p >= dropStart && p <= dropEnd + 0.08) {
        const dt = clamp01((p - dropStart) / Math.max(0.08, dropEnd - dropStart));
        const fade = p > dropEnd ? clamp01(1 - (p - dropEnd) / 0.08) : 1;
        const dropY = tip.y + tipR * 1.4 + dropDist * dt * dt;
        const dropX = tip.x + Math.sin(dt * 4 + seed) * 1.4;
        const stretch = 1 + dt * 0.55;
        const dropR = baseWidth * (0.86 - dt * 0.14);
        this.drawOrganicBlob(ctx, dropX, dropY, dropR * 0.76, dropR * 1.18 * stretch, fade);
      }
    }
    ctx.restore();
  }

  drawOrganicBlob(ctx, cx, cy, rx, ry, alpha = 1) {
    if (rx <= 0.2 || ry <= 0.2 || alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    // 暗红晕染
    ctx.fillStyle = 'rgba(90, 5, 17, 0.34)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 0.08, rx * 1.32, ry * 1.24, 0, 0, Math.PI * 2);
    ctx.fill();
    // 深暗红底 (#5a0511)
    ctx.fillStyle = '#5a0511';
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry * 1.18);
    ctx.bezierCurveTo(cx + rx * 1.05, cy - ry * 0.32, cx + rx * 1.08, cy + ry * 0.72, cx, cy + ry * 1.04);
    ctx.bezierCurveTo(cx - rx * 1.08, cy + ry * 0.72, cx - rx * 1.05, cy - ry * 0.32, cx, cy - ry * 1.18);
    ctx.fill();
    // 鲜红主体 (#cf0f28)
    ctx.fillStyle = '#cf0f28';
    ctx.beginPath();
    ctx.ellipse(cx - rx * 0.04, cy + ry * 0.08, rx * 0.76, ry * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();
    // 顶部极细高光点
    ctx.fillStyle = 'rgba(255, 228, 232, 0.78)';
    ctx.beginPath();
    ctx.ellipse(cx - rx * 0.24, cy - ry * 0.22, Math.max(0.65, rx * 0.24), Math.max(0.85, ry * 0.26), -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
