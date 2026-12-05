import * as T from 'three';

export class WaistBisection {
  constructor(scene, boss, forward) {
    const origin = boss.position.clone();
    const spine = boss.actor.rig?.skeleton.Spine;
    const waist = spine?.getWorldPosition(new T.Vector3()) ?? origin.clone().setY(1.04);
    origin.y = T.MathUtils.clamp(waist.y, .92, 1.12);
    this.origin = origin;
    const side = new T.Vector3(forward.z, 0, -forward.x);
    this.normal = new T.Vector3(0, 1, 0).addScaledVector(side, .08).addScaledVector(forward, .06).normalize();
    this.slide = this.normal.clone().setY(0).normalize();
    this.tipAxis = new T.Vector3(this.slide.z, 0, -this.slide.x);
    const cross = side.clone().projectOnPlane(this.normal).normalize();
    const capBasis = new T.Matrix4().makeBasis(cross, this.normal.clone().cross(cross), this.normal);
    this.capGeometry = new T.CircleGeometry(.172, 20).scale(1.18, .82, 1);
    this.rimGeometry = new T.RingGeometry(.172, .175, 20).scale(1.18, .82, 1);
    this.ink = new T.MeshBasicMaterial({ color: 0x110509, side: T.DoubleSide });
    this.rim = new T.MeshBasicMaterial({ color: 0x7d0d22, side: T.DoubleSide });
    this.lower = this.makeHalf(boss.actor.snapshot(), -1, capBasis, waist);
    this.upper = this.makeHalf(boss.actor.snapshot(), 1, capBasis, waist);
    this.shadow = new T.Mesh(new T.PlaneGeometry(7, 7), new T.ShadowMaterial({ opacity: .58, depthWrite: false }));
    this.shadow.name = 'world-waist-shadow';
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.copy(origin).setY(.008);
    this.shadow.receiveShadow = true;
    this.shadow.visible = false;
    scene.add(this.lower.pivot, this.upper.pivot, this.shadow);
    this.update(0);
    boss.object.visible = false;
  }

  makeHalf(copy, sign, capBasis, waist) {
    const pivot = new T.Group();
    pivot.name = sign > 0 ? 'world-waist-upper' : 'world-waist-lower';
    pivot.position.copy(this.origin);
    copy.position.sub(this.origin);
    const plane = new T.Plane();
    const materials = new Map();
    const skeletons = new Set();
    const clip = source => {
      if (!materials.has(source)) {
        const material = source.clone();
        material.side = T.DoubleSide;
        material.clipShadows = true;
        material.clippingPlanes = [plane];
        materials.set(source, material);
      }
      return materials.get(source);
    };
    copy.traverse(node => {
      if (!node.isMesh) return;
      node.material = Array.isArray(node.material) ? node.material.map(clip) : clip(node.material);
      node.castShadow = node.receiveShadow = true;
      if (node.isSkinnedMesh) skeletons.add(node.skeleton);
    });
    const cap = new T.Group();
    cap.position.copy(waist).sub(this.origin).setY(0).projectOnPlane(this.normal)
      .addScaledVector(this.normal, sign * .004);
    cap.quaternion.setFromRotationMatrix(capBasis);
    cap.add(new T.Mesh(this.capGeometry, this.ink), new T.Mesh(this.rimGeometry, this.rim));
    pivot.add(copy, cap);
    return { pivot, plane, materials, skeletons, cap, sign };
  }

  update(age) {
    const slide = T.MathUtils.clamp((age - .24) / .32, 0, 1);
    const fall = T.MathUtils.clamp((age - .56) / .44, 0, 1);
    const sway = Math.sin(slide * Math.PI * 2) * (1 - slide) * .058;
    this.lower.pivot.quaternion.setFromAxisAngle(this.tipAxis, sway);
    // Keep the stance planted as the belt rocks above the feet.
    this.lower.pivot.position.copy(this.origin).addScaledVector(this.slide, this.origin.y * Math.sin(sway));
    const offset = .30 * slide ** 2 + .45 * fall * (2 - fall);
    const tremor = .004 * Math.sin(age * 71) * (1 - Math.min(1, age / .24));
    const tilt = T.MathUtils.degToRad(10 * slide ** 2 + 84 * fall ** 1.35);
    this.upper.pivot.position.copy(this.origin).addScaledVector(this.slide, offset + tremor);
    const slopingY = this.origin.y - .10 * offset;
    this.upper.pivot.position.y = T.MathUtils.lerp(slopingY, .16, fall ** 2);
    this.upper.pivot.quaternion.setFromAxisAngle(this.tipAxis, tilt);
    const anchor = new T.Vector3();
    for (const { pivot, plane, cap, sign } of [this.lower, this.upper]) {
      pivot.updateMatrixWorld(true);
      plane.normal.copy(this.normal).multiplyScalar(sign).transformDirection(pivot.matrixWorld);
      plane.constant = -plane.normal.dot(anchor.setFromMatrixPosition(pivot.matrixWorld));
      cap.visible = slide > .12;
    }
  }

  dispose() {
    for (const { pivot, materials, skeletons } of [this.lower, this.upper]) {
      pivot.removeFromParent();
      for (const material of materials.values()) material.dispose();
      for (const skeleton of skeletons) skeleton.dispose();
    }
    this.capGeometry.dispose();
    this.rimGeometry.dispose();
    this.ink.dispose();
    this.rim.dispose();
    this.shadow.removeFromParent();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
  }
}
