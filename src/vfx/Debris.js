import * as T from 'three';
import { randomStream } from '../engine/ArenaTextures.js';

export class Debris {
  constructor(group) {
    this.random = randomStream(400);
    this.mesh = new T.InstancedMesh(new T.DodecahedronGeometry(1, 0), new T.MeshStandardMaterial({ color: 0x343842, flatShading: true, roughness: .89 }), 192);
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.dummy = new T.Object3D();
    group.add(this.mesh);
    this.reset();
  }

  reset() {
    this.rocks = [];
    this.matrixSlots = [];
    for (let i = 0; i < 62; i++) {
      const angle = this.random() * 2 * Math.PI;
      const distance = 1 + this.random() ** .84 * 23;
      const size = .047 + this.random() ** 3 * .19;
      this.add(new T.Vector3(Math.cos(angle) * distance, size, Math.sin(angle) * distance), size);
    }
    this.update(0);
  }

  add(position, size, velocity = new T.Vector3()) {
    if (this.rocks.length >= this.mesh.instanceMatrix.count) this.rocks.splice(62, 1);
    this.rocks.push({ position, size, velocity, rotation: this.random() * 6.3, spin: (this.random() - .5) * 12 });
  }

  burst(point, count, power, direction, size = .12) {
    for (let i = 0; i < count; i++) {
      const angle = this.random() * 2 * Math.PI;
      const scatter = new T.Vector3(Math.cos(angle), .25 + this.random() * .85, Math.sin(angle));
      const velocity = scatter.multiplyScalar(power * (.30 + this.random() * .7));
      if (direction) velocity.addScaledVector(direction, power * .40);
      this.add(point.clone(), size * (.37 + this.random()), velocity);
    }
  }

  displace(point, radius, power) {
    for (const rock of this.rocks) {
      const away = rock.position.clone().sub(point);
      const distance = away.length();
      if (distance >= radius) continue;
      away.y = 1 + distance * .13;
      rock.velocity.addScaledVector(away.normalize(), power * (1 - distance / radius * .68));
    }
  }

  attract(point, radius, power, orbit, dt) {
    for (const rock of this.rocks) {
      const toward = point.clone().sub(rock.position);
      const distance = toward.length();
      if (distance > radius) continue;
      if (orbit) {
        const tangent = new T.Vector3(-toward.z, .3, toward.x).normalize();
        const target = tangent.multiplyScalar(3.2).addScaledVector(toward.normalize(), (distance - .9) * 3.3);
        rock.velocity.lerp(target, 1 - Math.exp(-7 * dt));
      } else rock.velocity.addScaledVector(toward.normalize(), power * dt * (1 - distance / radius * .66));
    }
  }

  update(dt) {
    this.mesh.count = this.rocks.length;
    let dirty = false;
    for (let i = 0; i < this.rocks.length; i++) {
      const rock = this.rocks[i];
      if (rock.velocity.lengthSq() > .0004 || rock.position.y > rock.size) {
        rock.velocity.y -= 12 * dt;
        rock.position.addScaledVector(rock.velocity, dt);
        rock.rotation += dt * rock.spin;
        if (rock.position.y < rock.size) {
          rock.position.y = rock.size;
          rock.velocity.y = rock.velocity.y < -1.8 ? -rock.velocity.y * .26 : 0;
          rock.velocity.x *= .73;
          rock.velocity.z *= .73;
        }
      } else if (this.matrixSlots[i] === rock) continue;
      this.matrixSlots[i] = rock;
      this.dummy.position.copy(rock.position);
      this.dummy.rotation.set(rock.rotation * .7, rock.rotation, rock.rotation * .3);
      this.dummy.scale.set(rock.size * 1.3, rock.size * .72, rock.size * .86);
      this.dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      dirty = true;
    }
    this.matrixSlots.length = this.rocks.length;
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
