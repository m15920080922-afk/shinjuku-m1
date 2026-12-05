import { Vector3, MathUtils } from 'three';
import { planar, lateral } from '../combat/CombatMath.js';

const damp = (lambda, dt) => 1 - Math.exp(-lambda * dt);
const rise = height => new Vector3(0, height, 0);

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.position = new Vector3();
    this.look = new Vector3();
    this.forward = new Vector3(0, 0, -1);
    this.reset();
  }

  reset() {
    this.locked = true;
    this.initial = true;
    this.shake = 0;
    this.dashFov = 0;
    this.dashRoll = 0;
    this.speedFov = 0;
    this.kickOffset = new Vector3();
    this.flash = 0;
    this.roll = 0;
    this.orbit = 0;
    this.lift = 0;
    this.time = 0;
    this.fov = 52;
    this.snapFov = false;
  }

  impact(strength) { this.shake = Math.max(this.shake, strength); }
  aimWithStick(x, y, dt) {
    const yaw = Math.atan2(this.forward.x, this.forward.z) - x * 2.4 * dt;
    this.forward.set(Math.sin(yaw), 0, Math.cos(yaw));
    this.lift = MathUtils.clamp(this.lift + y * 3.1 * dt, -1, 2.6);
  }
  dash(power = 1, sideSign = 0) {
    this.dashFov = Math.max(this.dashFov, power);
    if (Math.abs(sideSign) > .15) this.dashRoll = -Math.sign(sideSign) * MathUtils.degToRad(3.2 * Math.min(1.3, power));
    this.snapFov = true;
  }
  kick(direction, strength = .15) {
    if (!direction || direction.lengthSq() < 1e-6) return;
    this.kickOffset.addScaledVector(direction, strength).clampLength(0, .55);
  }
  blackFlash(point, player, boss) {
    this.flash = 0.26;
    this.flashPoint = point.clone();
    this.flashSide = lateral(planar(player, boss));
    this.snapFov = true;
    this.impact(0.38);
  }

  update(dt, player, boss, state, frozen, domain, moveSpeed = 0) {
    this.time += dt;
    let position;
    let look;
    let fov = 52;
    let roll = 0;
    if (state === 'TITLE') {
      const drift = Math.sin(this.time * 0.23);
      const narrow = this.camera.aspect < 1.15;
      position = new Vector3(7.35 + drift * .74, 2.25 + drift * .19, 1.30 + drift * 1.19);
      look = new Vector3(0, narrow ? 1.05 : 1.44, narrow ? .15 : 1.63);
      fov = narrow ? 62 : 42;
    } else {
      if (this.locked) {
        const desired = planar(player, boss);
        if (desired.lengthSq() > .01) {
          if (this.initial) this.forward.copy(desired);
          else {
            const dot = MathUtils.clamp(this.forward.dot(desired), -1, 1);
            // Smooth rapid 180-degree crossovers during high-speed warp duels to prevent jarring camera whips.
            const turnRate = dot < -.25 ? 7.5 : 16;
            const curYaw = Math.atan2(this.forward.x, this.forward.z);
            const dstYaw = Math.atan2(desired.x, desired.z);
            const delta = Math.atan2(Math.sin(dstYaw - curYaw), Math.cos(dstYaw - curYaw));
            const nextYaw = curYaw + delta * damp(turnRate, Math.max(dt, 1 / 60));
            this.forward.set(Math.sin(nextYaw), 0, Math.cos(nextYaw));
          }
        }
      }
      const forward = this.forward.clone().applyAxisAngle(rise(1), this.orbit);
      position = player.clone().addScaledVector(forward, -6.8).addScaledVector(lateral(forward), 0.85).add(rise(2.35 + this.lift));
      look = this.locked ? player.clone().lerp(boss, 0.38).add(rise(1.23)) : player.clone().addScaledVector(forward, 2.7).add(rise(1.23));
      const targetSpeedFov = MathUtils.clamp((moveSpeed - 5.5) / 6.5, 0, 1) * 4.2;
      if (!frozen) this.speedFov = MathUtils.lerp(this.speedFov, targetSpeedFov, damp(8, dt));
      fov = 52 + this.dashFov * 12.5 + this.speedFov;
      roll = this.dashRoll;
      if (this.flash > 0) {
        position = this.flashPoint.clone().addScaledVector(this.flashSide.clone().applyAxisAngle(rise(1), this.orbit), 4.2).add(rise(.75 + this.lift));
        look = this.flashPoint.clone();
        fov = 42;
        roll = MathUtils.degToRad(4.5);
      }
    }
    const shot=domain?.shot(player,boss);
    if (shot && !this.dragging) {
      ({position,look,fov}=shot);
      roll=0;
    } else if(domain?.inClash && this.flash<=0) {
      look.y+=.23;
      fov+=5;
    } else if(this.flash<=0 && ['CHANT','READY'].includes(domain?.game.finale.state)){
      look.y+=2.10;
      fov+=6;
    }
    const move=domain?.game.player.machine;
    if(!shot && this.flash<=0 && move?.action==='PURPLE' && move.phase==='STARTUP')fov-=4;
    if(domain?.inClash){
      const radial=Math.hypot(position.x,position.z);
      if(radial>22.8){position.x*=22.8/radial;position.z*=22.8/radial;}
    }
    if (this.initial) {
      this.position.copy(position);
      this.look.copy(look);
      this.fov = fov;
      this.initial = false;
    } else if (!frozen || this.dragging) {
      const dtView = frozen ? Math.max(dt, 1 / 60) : dt;
      this.position.lerp(position, damp(shot ? 21 : this.flash > 0 ? 28 : 10, dtView));
      this.look.lerp(look, damp(shot ? 26 : this.flash > 0 ? 32 : 14, dtView));
      this.fov = this.snapFov ? fov : MathUtils.lerp(this.fov, fov, damp(18, dtView));
      this.roll = MathUtils.lerp(this.roll, roll, damp(27, dtView));
    }
    if (!frozen) {
      this.snapFov = false;
      this.flash = Math.max(0, this.flash - dt);
      this.dashFov *= Math.exp(-8.5 * dt);
      this.dashRoll *= Math.exp(-11 * dt);
      this.kickOffset.multiplyScalar(Math.exp(-16 * dt));
      this.shake *= Math.exp(-14 * dt);
    }
    this.camera.position.copy(this.position).add(this.kickOffset);
    const finale=domain?.game.finale;
    const shake=Math.max(this.shake,finale?.shake??0);
    const gravity=['CHANT','READY'].includes(finale?.state)?.034*Math.sin(this.time*8.5):0;
    this.camera.position.x += Math.sin(this.time * 94) * shake + gravity;
    this.camera.position.y = Math.max(0.75, this.position.y + Math.cos(this.time * 117) * shake * 0.67 + gravity*.51);
    this.camera.position.z += Math.sin(this.time * 137) * shake * 0.55;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
    this.camera.rotateZ(this.roll);
    this.camera.fov = this.fov;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}
