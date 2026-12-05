import * as T from 'three';
import { randomStream } from './ArenaTextures.js';

const material = (color, extras = {}) => new T.MeshStandardMaterial({ color, roughness: .85, flatShading: true, ...extras });
const charcoal = material(0x151318);
const trim = material(0x3b111a, { emissive: 0x5e070f, emissiveIntensity: .53 });
const beam = material(0x2e2027);
const stone = material(0x302e34);
const ivory = material(0xa59b8b);
const bone = material(0xd4c7b5);
const voidBlack = new T.MeshBasicMaterial({ color: 0x030103 });
const box = new T.BoxGeometry(1,1,1);

function placed(group, geometry, paint, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new T.Mesh(geometry, paint);
  mesh.position.set(x,y,z);
  mesh.scale.set(sx,sy,sz);
  mesh.receiveShadow = mesh.castShadow = true;
  group.add(mesh);
  return mesh;
}

function curvedBeam(group, material, vertices, thickness = .09, sides = 5) {
  const path = new T.CatmullRomCurve3(vertices.map(p => new T.Vector3(...p)));
  return placed(group, new T.TubeGeometry(path, 24, thickness, sides, false), material, 0,0,0);
}

function roof(group, y, width, depth, twist) {
  const n = 18;
  const rows = 9;
  const vertices = [], indices = [];
  const surface = (u, v) => {
    const overhang = Math.abs(u) ** 4 * (.72 + .7 * Math.abs(v));
    const height = y + (1 - Math.abs(v) ** .63) * 1.75 + overhang + u * twist;
    return [u * width * (.84 + .16 * Math.abs(v)), height, v * depth + u * .29];
  };
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= rows; j++) vertices.push(...surface(i / n * 2 - 1,j / rows * 2 - 1));
  }
  for (let i=0;i<n;i++) for (let j=0;j<rows;j++) {
    const a=i*(rows+1)+j,b=a+rows+1;
    indices.push(a,a+1,b,a+1,b+1,b);
  }
  const mesh = new T.BufferGeometry();
  mesh.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  mesh.setIndex(indices);
  mesh.computeVertexNormals();
  placed(group, mesh, material(0x19161d,{ side:T.DoubleSide }), 0,0,0);
  for (const edge of [-1,0,1]) {
    const coords = Array.from({ length: 13 }, (_,i) => surface(i/6-1,edge));
    curvedBeam(group, edge === 0 ? beam : trim, coords, edge === 0 ? .18 : .105);
  }
  for (let i=0;i<=14;i++) {
    const u=i/7-1;
    curvedBeam(group, i%3===0 ? beam : charcoal, [-1,-.63,-.26,0,.25,.60,1].map(v=>surface(u,v)), i%3===0?.067:.051,4);
  }
}

function horn(group, direction) {
  const points = [[3.02,.92,.85],[4.46,1.35,1.00],[5.42,2.64,.79],[5.27,4.1,.56],[5.77,5.46,.89]];
  const path = new T.CatmullRomCurve3(points.map(([x,y,z])=>new T.Vector3(x*direction,y,z)));
  const geo = new T.TubeGeometry(path,22,.53,9,false);
  const attribute=geo.attributes.position;
  for(let i=0;i<=22;i++){
    const center=path.getPointAt(i/22);
    for(let j=0;j<=9;j++){
      const index=i*10+j;
      const point=new T.Vector3().fromBufferAttribute(attribute,index).lerp(center,.94*(i/22)**1.5);
      attribute.setXYZ(index,point.x,point.y,point.z);
    }
  }
  geo.computeVertexNormals();
  placed(group,geo,ivory,0,0,0);
}

function jaws(group) {
  const mouth = new T.Group();
  mouth.position.set(.1,5.22,2.22);
  group.add(mouth);
  placed(mouth,new T.CylinderGeometry(1,1,.15,16),voidBlack,0,0,.07,2.72,1,2.14).rotation.x=Math.PI/2;
  const flame=new T.ShaderMaterial({
    uniforms:{uTime:{value:0}},
    vertexShader:`varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`varying vec3 p;uniform float uTime;
      void main(){float a=sin(p.x*13.0+p.y*5.0-uTime*4.7+sin(p.y*10.0+uTime*5.0));
      float b=sin(p.y*16.0-p.x*9.0+uTime*8.3+sin(p.x*11.0-uTime*5.3));
      float wisps=pow(max(0.,.5+.27*a+.25*b),3.4);float edge=smoothstep(.14,1.0,max(0.,p.z));
      float heat=wisps*edge*(.56+.39*sin(uTime*4.9+p.y*2.0));
      vec3 rgb=vec3(.19,.004,.014)*edge+vec3(4.8,.39,.17)*heat+vec3(.64,.015,.036)*pow(edge,3.);
      gl_FragColor=vec4(rgb,1.0);}`,
  });
  const core = placed(mouth,new T.SphereGeometry(1,32,20),flame,0,-.05,.17,1.42,.80,.24);
  core.name='ShrineMouthCore';
  const cavity = new T.Mesh(new T.TorusGeometry(1,.071,7,32),trim);
  cavity.scale.set(2.79,2.20,.8);
  cavity.position.z=.17;
  mouth.add(cavity);
  const teeth = new T.ConeGeometry(1,1,5);
  for(const side of [-1,1]) for(let i=0;i<11;i++){
    const x=(i-5)*.466;
    const y=side*Math.sqrt(1-(x/2.75)**2)*1.88;
    const t=placed(mouth,teeth,i%3===0?ivory:bone,x,y,.34,.23,.59+((i+4)%5)*.16,.31);
    t.rotation.z=side>0?Math.PI-x*.13:x*.14;
    t.rotation.x=.10*side;
  }
  return core;
}

function ossuary(group) {
  const seed = randomStream(105135);
  const skulls = new T.IcosahedronGeometry(1,1);
  const eyes = new T.IcosahedronGeometry(1,0);
  for (let i=0;i<45;i++) {
    const x=(seed()-.5)*8.3, z=1.75+seed()*2.28;
    const y=.16+seed()*.48+Math.max(0,1-Math.abs(x)/5)*seed()*.46;
    const size=.12+seed()*.22;
    const head=new T.Group();
    head.position.set(x,y,z);
    head.rotation.set(seed()*.45-.2,seed()*1.6-.8,seed()*.63-.315);
    group.add(head);
    placed(head,skulls,i%3?ivory:bone,0,.06,0,size,size*1.11,size*.91);
    placed(head,box,ivory,0,-size*.32,size*.34,size*.86,size*.46,size*.59);
    for(const side of [-1,1]) placed(head,eyes,voidBlack,side*size*.36,.045,size*.79,size*.23,size*.25,size*.12);
    const shaft=placed(group,new T.CylinderGeometry(.041,.053,.56+seed()*.7,5),ivory,x,y*.84,z-.22);
    shaft.rotation.set(seed()*3.14,seed()*3.14,seed()*3.14);
  }
}

export function makeShrine(asset) {
  const root = new T.Group();
  root.name = 'MalevolentShrine';
  if (asset) {
    const bounds = new T.Box3().setFromObject(asset, true);
    const center = bounds.getCenter(new T.Vector3());
    const scale = 14 / Math.max(.01, bounds.max.y-bounds.min.y);
    asset.position.addScaledVector(new T.Vector3(center.x,bounds.min.y,center.z),-scale);
    asset.scale.multiplyScalar(scale);
    root.add(asset);
    const core=asset.getObjectByName('ShrineMouthCore');
    core?.traverse(node=>{
      if(node.isMesh)node.material=new T.MeshStandardMaterial({
        color:0x1a0306,emissive:0x55060d,emissiveIntensity:.45,roughness:.92,
      });
    });
    asset.traverse(node=>{
      if(!node.isMesh||node===core)return;
      node.castShadow=node.receiveShadow=true;
      for(const material of [node.material].flat())if('roughness' in material)material.roughness=Math.max(.78,material.roughness);
    });
    return { root, core, external:true };
  }
  const structure=new T.Group();
  root.add(structure);
  placed(structure,box,stone,0,.41,0,9.2,.82,6.9);
  placed(structure,box,beam,0,1.05,0,8.1,.50,6.1);
  placed(structure,box,charcoal,0,4.62,-.31,6.4,6.86,4.97);
  placed(structure,box,beam,-.24,9.31,-.42,4.67,3.38,3.91).rotation.z=.063;
  for(const side of [-1,1]) {
    const pillar=placed(structure,box,beam,side*3.1,4.82,2.15,.43,6.67,.46);
    pillar.rotation.z=side*.123;
    placed(structure,box,charcoal,side*3.28,4.84,1.69,.40,6.61,.48).rotation.z=side*.16;
    placed(structure,box,trim,side*2.4,9.32,1.43,.18,2.4,.22).rotation.z=side*.125;
    placed(structure,box,trim,side*3.7,1.62,1.67,.31,1.58,.34).rotation.z=side*.21;
    horn(structure,side);
  }
  roof(structure,7.94,5.20,3.47,.30);
  roof(structure,11.02,3.92,2.84,-.35);
  curvedBeam(structure,beam,[[-3.2,12.26,0],[-1.77,12.51,-.15],[-.26,13.15,-.42],[1.28,12.73,-.23],[2.88,13.01,.03]],.17);
  for (const [x,y,z] of [[-.25,13.25,-.42],[-2.3,12.57,-.01],[2.41,12.98,-.06]]) {
    placed(structure,new T.ConeGeometry(.22,.68,5),trim,x,y,z);
  }
  const core=jaws(structure);
  ossuary(structure);
  const height=new T.Box3().setFromObject(structure,true).max.y;
  structure.scale.setScalar(14/height);
  return { root, core };
}
