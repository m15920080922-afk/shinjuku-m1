import * as T from 'three';

export const BLUE = 0x00a3ff;
export const RED = 0xe6192e;
export const BLACK_FLASH = 0xff1e38;
export const PURPLE = 0x9d2bff;
export const up = new T.Vector3(0, 1, 0);
export const forward = new T.Vector3(0, 0, 1);

export function luminous(color, energy = 1, opacity = 1) {
  return new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(energy), transparent: opacity < 1, opacity, depthWrite: opacity === 1, side: T.DoubleSide });
}

export function ribbon(points, width, axis, taper = true) {
  const vertices = [];
  const indices = [];
  for (let i = 0; i < points.length; i++) {
    const tangent = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]);
    const scale = taper ? Math.max(.04, Math.sin(Math.PI * i / (points.length - 1))) : 1;
    const offset = new T.Vector3().crossVectors(tangent, axis).normalize().multiplyScalar(width * scale);
    vertices.push(...points[i].clone().sub(offset).toArray(), ...points[i].clone().add(offset).toArray());
    if (i) indices.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  return geometry;
}

export function arc(radius, start = 0, end = Math.PI * 2, stretch = 1) {
  return Array.from({ length: 28 }, (_, i) => {
    const angle = T.MathUtils.lerp(start, end, i / 27);
    return new T.Vector3(Math.cos(angle) * radius, Math.sin(angle) * radius * stretch, 0);
  });
}

export function orb(color, diameter) {
  const group = new T.Group();
  group.add(new T.Mesh(new T.IcosahedronGeometry(diameter * .29, 2), luminous(0xffffff, 3.0)));
  group.add(new T.Mesh(new T.IcosahedronGeometry(diameter * .46, 2), luminous(color, 2.6, .61)));
  for (let i = 0; i < 3; i++) {
    const ring = new T.Mesh(ribbon(arc(diameter * (.58 + .08 * i), i, i + Math.PI * 1.85, .62), diameter * .045, forward), luminous(color, 3, .86));
    ring.rotation.set(.3 + i, .6 + i * .8, i);
    group.add(ring);
  }
  return group;
}

export function dispose(object) {
  const materials = new Set();
  object.traverse(node => {
    if (!node.isMesh && !node.isLine && !node.isPoints) return;
    if (!node.userData.sharedGeometry) node.geometry.dispose();
    else if (node.isSkinnedMesh) node.skeleton.dispose();
    materials.add(node.material);
  });
  for (const material of materials) material.dispose();
  object.removeFromParent();
}

export function stampArc(color, width, radius, opacity = .85) {
  return new T.Mesh(ribbon(arc(radius), width, forward, false), luminous(color, 2.25, opacity));
}

export function purpleMass() {
  const mass = new T.Group();
  const smoothSphere = new T.SphereGeometry(1, 40, 28);
  const core = new T.Mesh(smoothSphere, luminous(0xffffff, 4.2));
  core.scale.setScalar(.58);
  const shell = new T.Mesh(smoothSphere, new T.ShaderMaterial({
    transparent:true, depthWrite:false,
    uniforms:{ uTime:{value:0},uPurple:{value:new T.Color(PURPLE)} },
    vertexShader:`varying vec3 s,n,eye;void main(){s=position;n=normalize(normalMatrix*normal);
      vec4 v=modelViewMatrix*vec4(position,1.0);eye=normalize(-v.xyz);gl_Position=projectionMatrix*v;}`,
    fragmentShader:`varying vec3 s,n,eye;uniform float uTime;uniform vec3 uPurple;
      void main(){float e=pow(1.0-abs(dot(normalize(n),normalize(eye))),2.7);
      float arcs=sin(s.y*24.0+atan(s.x,s.z)*8.0-uTime*29.0+sin(s.x*19.0+s.z*12.0)*.67);
      float strand=pow(max(0.,arcs),8.0);vec3 rgb=uPurple*(.35+e*2.5+strand*2.9);
      gl_FragColor=vec4(rgb,min(.86,e*.63+strand*.54+.035));}`,
  }));
  mass.add(core,shell);
  for(let i=0;i<4;i++){
    const curve=new T.Mesh(ribbon(arc(1.11+i*.075,.1+i,.1+i+5.22,.72),.020+i*.003,forward),luminous(i%2?0x422071:0x592086,1.38,.93));
    curve.rotation.set(i*.86+.3,i*.78,.65+i*.2);
    mass.add(curve);
  }
  return mass;
}
