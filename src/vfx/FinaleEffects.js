import * as T from 'three';
import { randomStream } from '../engine/ArenaTextures.js';
import { arc, dispose, forward, luminous, orb, ribbon, up } from './EffectGeometry.js';

const { lerp, smoothstep }=T.MathUtils;
const TAU=Math.PI*2;
const radiusGeometry=()=>new T.SphereGeometry(1,48,32);

function energyShell(palette, shell=false){
  return new T.Mesh(radiusGeometry(),new T.ShaderMaterial({
    side:shell?T.DoubleSide:T.FrontSide,transparent:true,depthWrite:false,
    uniforms:{uTime:{value:0},uOpacity:{value:1},uColor:{value:new T.Color(palette)},uWave:{value:+shell}},
    vertexShader:/* glsl */`
      varying vec3 s,n,eye;
      void main(){s=position;n=normalMatrix*normal;
        vec4 v=modelViewMatrix*vec4(position,1.);eye=-v.xyz;gl_Position=projectionMatrix*v;}
    `,
    fragmentShader:/* glsl */`
      uniform float uTime,uOpacity,uWave;
      uniform vec3 uColor;
      varying vec3 s,n,eye;
      float wire(vec3 p){
        float a=sin(p.x*19.+p.y*11.+sin(p.z*24.)*.72);
        float b=sin(p.y*31.-p.z*13.+sin(p.x*18.)*.67);
        return 1.-smoothstep(.014,.11,abs(a*b+.11));
      }
      void main(){
        float face=abs(dot(normalize(n),normalize(eye)));
        float rim=pow(1.-face,2.8);
        float cracks=max(wire(s+vec3(uTime*.55,-uTime*.12,0.)),wire(s.zxy*1.42-uTime*.14)*.64);
        if(uWave>.5){
          gl_FragColor=vec4(mix(uColor*.64,vec3(1.25,1.10,1.9),cracks),rim*(.26+cracks*.34)*uOpacity);
        }else{
          vec3 ink=mix(uColor*.019,uColor*(.69+rim*3.9),cracks);
          vec3 white=vec3(7.8,7.1,9.0);
          float core=smoothstep(.43,.96,face)*.97;
          gl_FragColor=vec4(mix(ink,white,core),(.28+max(core*.72,rim*.69)+cracks*.16)*uOpacity);
        }
      }
    `,
  }));
}

function arcs(color, size, count, random){
  const group=new T.Group();
  const glow=luminous(color,3.4,.93), ink=luminous(0x050309,1,.99);
  for(let i=0;i<count;i++){
    const axis=new T.Vector3(random()-.5,random()-.50,random()-.5).normalize();
    const across=new T.Vector3().crossVectors(axis,Math.abs(axis.y)>.9?forward:up).normalize();
    const l=size*(.6+random()*.78);
    const points=Array.from({length:8},(_,j)=>axis.clone().multiplyScalar(.35+j*l/7)
      .addScaledVector(across,j===0||j===7?0:(j%2?1:-1)*l*(.04+random()*.11)));
    const edge=new T.Mesh(ribbon(points,l*.021,across),glow);
    const core=new T.Mesh(ribbon(points,l*.012,across),ink);
    core.material.polygonOffset=true;
    core.material.polygonOffsetFactor=-2;
    core.renderOrder=3;
    group.add(edge,core);
  }
  return group;
}

function gravityWell(random){
  const group=new T.Group();
  const core=new T.Mesh(radiusGeometry(),new T.MeshBasicMaterial({color:0x020612}));
  core.scale.setScalar(.68);
  const aura=new T.Mesh(radiusGeometry(),luminous(0x28b6ff,1.55,.32));
  aura.scale.setScalar(1.06);
  const halo=new T.Mesh(new T.TorusGeometry(.86,.044,9,96),luminous(0xe5faff,2.95));
  halo.rotation.set(.97,.24,-.26);
  const rings=new T.Group();
  for(let i=0;i<4;i++){
    const ring=new T.Mesh(ribbon(arc(1.08+i*.18,i*1.23,i*1.23+5.15,.85),.033-i*.005,forward),luminous(i%2?0x48bfff:0xe9faff,2.6,.82));
    ring.rotation.set(.96+i*.38,.20+i*.46,.25-i*.28);
    rings.add(ring);
  }
  const lightning=arcs(0xb0eeff,2.15,18,random);
  group.add(core,aura,halo,rings,lightning);
  return {group,aura,halo,rings,lightning};
}

function speedLines(point,random){
  const position=[], seeds=[];
  for(let i=0;i<330;i++){
    const angle=random()*TAU, radius=4+random()**.8*35;
    const tip=[Math.cos(angle)*radius,-7+random()*18,Math.sin(angle)*radius];
    const phase=random(), length=.023+random()*.074;
    position.push(...tip,...tip);seeds.push(phase,0,phase,length);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
  geometry.setAttribute('seed',new T.Float32BufferAttribute(seeds,2));
  const material=new T.ShaderMaterial({
    transparent:true,blending:T.AdditiveBlending,depthWrite:false,
    uniforms:{uTime:{value:0},uStrength:{value:0}},
    vertexShader:/* glsl */`
      attribute vec2 seed;uniform float uTime,uStrength;varying float alpha;
      void main(){float phase=fract(seed.x+uTime*(.56+2.45*uStrength));
        float radius=pow(max(.004,1.-phase+seed.y),1.55);
        vec3 p=position*radius;
        p.xz+=.55*sin(phase*6.28)*vec2(position.z,-position.x)/max(1.,length(position.xz));
        alpha=sin(phase*3.14159)*(.56+uStrength*.44);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}
    `,
    fragmentShader:'varying float alpha;void main(){gl_FragColor=vec4(.51,1.35,1.85,alpha*.67);}',
  });
  const lines=new T.LineSegments(geometry,material);
  lines.position.copy(point);
  lines.frustumCulled=false;
  return lines;
}

export class FinaleEffects {
  constructor(world,debris){
    this.world=world;
    this.debris=debris;
  }

  start(point){
    this.reset();
    this.point=point.clone();
    const random=randomStream(8703);
    this.group=new T.Group();
    this.group.name='Finale gravity and annihilation';
    this.world.scene.add(this.group);
    this.blue=gravityWell(random);
    this.blue.group.position.copy(point);
    this.lines=speedLines(point,random);
    this.group.add(this.blue.group,this.lines);
    this.liftRocks(random);
    this.world.flare(point,0x6ecaff,175,.95);
  }

  liftRocks(random){
    const {arena}=this.world;
    const street=arena.streetDebris;
    const pieces=[];
    const matrix=new T.Matrix4(), rotation=new T.Quaternion();
    for(let i=0;i<street.count;i++){
      street.getMatrixAt(i,matrix);
      const at=new T.Vector3(), scale=new T.Vector3();
      matrix.decompose(at,rotation,scale);
      pieces.push({at,scale});
    }
    for(const rock of this.debris.rocks)pieces.push({at:rock.position.clone(),scale:new T.Vector3(1.3,.72,.86).multiplyScalar(rock.size)});
    for(const rock of arena.rubble)pieces.push({at:rock.position.clone(),scale:rock.scale.clone().multiplyScalar(.48)});
    street.visible=false;
    this.debris.mesh.visible=false;
    for(const rock of arena.rubble)rock.visible=false;
    const geometry=new T.DodecahedronGeometry(1,0);
    const material=new T.MeshStandardMaterial({color:0x424650,flatShading:true,roughness:.94});
    const stones=new T.Group();
    this.stones=stones;
    const independent=48;
    this.stoneInstances=new T.InstancedMesh(geometry,material,pieces.length-independent);
    this.stoneInstances.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.stoneInstances.frustumCulled=false;
    this.stoneDummy=new T.Object3D();
    this.rocks=pieces.map((piece,i)=>{
      const mesh=i<independent?new T.Mesh(geometry,material):null;
      if(mesh){stones.add(mesh);piece.scale.max(new T.Vector3(.17,.12,.14));}
      return {...piece,mesh,angle:random()*TAU,phase:random(),spin:.72+random()*2.8,reach:.74+random()*.62};
    });
    stones.add(this.stoneInstances);
    this.group.add(stones);
  }

  storm(age,collapse=0){
    const {point,blue}=this;
    const pull=smoothstep(age,0,1.75);
    const compress=1-smoothstep(collapse,0,.98);
    const p=this.stoneDummy.position;
    blue.rings.rotation.set(age*1.24,age*2.65,-age*1.37);
    blue.halo.rotation.z=age*2.9;
    blue.lightning.rotation.set(age*3.4,age*6.4,Math.sin(age*9)*.55);
    blue.lightning.scale.setScalar(.90+.16*Math.sin(age*31));
    this.lines.material.uniforms.uTime.value=age;
    this.lines.material.uniforms.uStrength.value=pull+collapse;
    const camPos=this.world.camera.position;
    let index=0;
    for(const rock of this.rocks){
      const phase=(rock.phase+age*(.20+.035*rock.spin))%1;
      const anchor=smoothstep(phase,0,.18)*smoothstep(1-phase,0,.18);
      const angle=rock.angle+age*(2.25+rock.spin*.48+collapse*7);
      const radius=(1.1+7.8*(1-phase)**1.3)*rock.reach*compress;
      p.set(point.x+Math.cos(angle)*radius,point.y-(6.7-phase*9.3)*compress,point.z+Math.sin(angle)*radius);
      p.lerp(rock.at,(1-pull)*compress);
      // Shrink rocks near the camera lens so cinematic shots of Gojo/overlap are never occluded.
      const camClear=smoothstep(p.distanceTo(camPos),2.2,4.4);
      const node=rock.mesh??this.stoneDummy;
      node.position.copy(p);
      node.rotation.set(age*rock.spin,angle,age*rock.spin*.44);
      node.scale.copy(rock.scale).multiplyScalar(lerp(1,.62+anchor*.66,pull)*lerp(.10,1,compress)*camClear);
      if(!rock.mesh){node.updateMatrix();this.stoneInstances.setMatrixAt(index++,node.matrix);}
    }
    this.stoneInstances.instanceMatrix.needsUpdate=true;
  }

  moveBlue(point){
    this.point=point.clone();
    if(this.blue)this.blue.group.position.copy(point);
    if(this.lines)this.lines.position.copy(point);
  }

  beginCharge(origin){
    if(this.chargeGroup){
      dispose(this.chargeGroup);
      this.chargeGroup=null;
    }
    const group=new T.Group();
    const core=orb(0xff1439,.22);
    const ringA=new T.Mesh(new T.TorusGeometry(.42,.018,8,64),luminous(0xff385a,1.85,.82));
    const ringB=new T.Mesh(new T.TorusGeometry(.56,.013,8,64),luminous(0xffb8c6,1.65,.68));
    ringA.rotation.set(1.1,.3,0);
    ringB.rotation.set(.4,-1.05,.5);
    const sparks=arcs(0xff314f,.58,8,randomStream(7419));
    group.add(core,ringA,ringB,sparks);
    group.position.copy(origin);
    group.scale.setScalar(.25);
    this.chargeGroup=group;
    this.chargeRings=[ringA,ringB];
    this.chargeSparks=sparks;
    this.group.add(group);
    this.world.flare(origin,0xff1e3c,10,.20);
  }

  updateCharge(origin,t){
    if(!this.chargeGroup)return;
    const p=T.MathUtils.clamp(t,0,1);
    const pulse=p>.78 ? lerp(1,.76,smoothstep(p,.78,.94)) + smoothstep(p,.94,1)*.34 : 1;
    this.chargeGroup.position.copy(origin);
    this.chargeGroup.scale.setScalar(lerp(.28,1.02,p**.72)*pulse);
    this.chargeRings[0].rotation.z=p*14;
    this.chargeRings[1].rotation.y=-p*18;
    const ringScale=lerp(1.55,.52,p**.85);
    this.chargeRings[0].scale.setScalar(ringScale);
    this.chargeRings[1].scale.setScalar(ringScale*1.12);
    this.chargeSparks.rotation.set(p*7,p*11,-p*6);
    this.world.flare(origin,0xff1e3c,9+p*14,.10);
  }

  launch(origin,narrated=false){
    if(this.chargeGroup){
      dispose(this.chargeGroup);
      this.chargeGroup=this.chargeRings=this.chargeSparks=null;
    }
    this.origin=origin.clone();
    this.axis=this.point.clone().sub(origin).normalize();
    this.side=new T.Vector3().crossVectors(this.axis,up);
    if(this.side.lengthSq()<.001)this.side.set(1,0,0);
    this.side.normalize();
    this.binormal=new T.Vector3().crossVectors(this.axis,this.side).normalize();
    this.overlapAxis=this.side.clone().addScaledVector(up,.16).normalize();
    this.approachPoint=this.point.clone().addScaledVector(this.overlapAxis,1.15);
    this.red=orb(0xff0e34,1.22);
    if(narrated)this.red.add(arcs(0xff314f,1.75,12,randomStream(7821)));
    this.red.position.copy(origin);
    const tail=new T.Group();
    for(let i=0;i<3;i++){
      const curve=Array.from({length:46},(_,j)=>{
        const t=j/45,a=t*TAU*3.1+i*TAU/3,r=.11+t*.64;
        return new T.Vector3(Math.cos(a)*r,Math.sin(a)*r,-t*8.2);
      });
      tail.add(new T.Mesh(ribbon(curve,i===0?.18:.074,up),luminous(i===0?0x070206:0xf01136,i===0?1:2.75,.92)));
    }
    this.tail=tail;
    tail.position.copy(origin);
    tail.quaternion.setFromUnitVectors(forward,this.axis);
    const launchRing=new T.Mesh(new T.TorusGeometry(.55,.034,8,48),luminous(0xff4c6a,3.4,.92));
    launchRing.position.copy(origin);
    launchRing.quaternion.setFromUnitVectors(forward,this.axis);
    this.launchRing=launchRing;
    this.group.add(this.red,tail,launchRing);
    this.world.flare(origin,0xff1e3c,175,.34);
  }

  chase(t){
    const p=T.MathUtils.clamp(t,0,1);
    const travel=1-(1-p)**1.65;
    const target=this.approachPoint??this.point;
    this.red.position.copy(this.origin).lerp(target,travel).addScaledVector(this.side,Math.sin(Math.PI*p)*.52);
    this.red.rotation.set(p*9,p*21,p*13);
    this.tail.position.copy(this.red.position);
    this.tail.scale.z=Math.min(1,.10+p*1.55);
    this.tail.rotateZ(.18);
    if(this.launchRing){
      const fade=Math.max(0,1-p*2.6);
      this.launchRing.visible=fade>0;
      this.launchRing.scale.setScalar(.7+p*5.4);
      this.launchRing.material.opacity=.92*fade*fade;
    }
  }

  converge(t,voiceTime=0){
    if(this.tail)this.tail.visible=false;
    if(this.launchRing)this.launchRing.visible=false;
    const p=T.MathUtils.clamp(t,0,1);
    const overlapAxis=this.overlapAxis??this.side;
    // Phase A (0 -> 0.48): huge Red and Blue press directly into a dramatic Venn-style overlap.
    // Phase B (0.48 -> 1.0): full convergence & violent implosion into the Hollow Purple singularity.
    const press=smoothstep(p,0,.48);
    const implode=smoothstep(p,.48,.97);
    const sep=lerp(1.16,.34,press)*(1-implode);
    const jitter=(.028+.055*press)*(1-implode);
    const jx=Math.sin(voiceTime*47+p*36)*jitter;
    const jy=Math.cos(voiceTime*53+p*41)*jitter;
    const offset=overlapAxis.clone().multiplyScalar(sep).addScaledVector(this.binormal,jx).addScaledVector(up,jy);
    const orbScale=lerp(1.04,.88,press)*lerp(1,.001,implode**1.15);
    this.red.position.copy(this.point).add(offset);
    this.blue.group.position.copy(this.point).sub(offset);
    this.red.rotation.set(voiceTime*5+p*6,voiceTime*8+p*9,voiceTime*3.5);
    this.red.scale.setScalar(Math.max(.001,orbScale));
    this.blue.group.scale.setScalar(Math.max(.001,orbScale*1.04));
    this.red.visible=this.blue.group.visible=p<.97;
    if(!this.overlapArcs){
      this.overlapArcs=arcs(0xc46dff,2.45,20,randomStream(9107));
      this.overlapArcs.position.copy(this.point);
      this.group.add(this.overlapArcs);
    }
    const arcAlpha=smoothstep(p,.04,.35)*(1-smoothstep(p,.90,1));
    this.overlapArcs.visible=arcAlpha>.01;
    this.overlapArcs.rotation.set(voiceTime*4.2+p*8,-voiceTime*5.6-p*11,voiceTime*2.9);
    this.overlapArcs.scale.setScalar(lerp(.35,1.28,press)*lerp(1,.30,implode));
    if(!this.singularity){
      const core=new T.Mesh(radiusGeometry(),new T.MeshBasicMaterial({color:0x000004}));
      const corona=new T.Mesh(new T.TorusGeometry(1.04,.062,10,72),luminous(0xe6d2ff,4.5));
      const haze=new T.Mesh(new T.TorusGeometry(1.22,.072,8,72),luminous(0xa848ff,3.2,.74));
      this.singularity=new T.Group();
      this.singularity.add(core,corona,haze);
      this.singularity.position.copy(this.point);
      this.group.add(this.singularity);
    }
    this.singularity.quaternion.copy(this.world.camera.quaternion);
    this.singularity.visible=p>.12;
    this.singularity.scale.setScalar(.06+.14*smoothstep(p,.12,.48)+.24*smoothstep(p,.48,.92));
  }

  explode(){
    this.blue.group.visible=this.red.visible=this.tail.visible=this.singularity.visible=this.lines.visible=this.stones.visible=false;
    if(this.overlapArcs)this.overlapArcs.visible=false;
    if(this.launchRing)this.launchRing.visible=false;
    this.blast=new T.Group();
    this.blast.name='Unlimited Purple annihilation sphere';
    this.blast.position.copy(this.point);
    const core=new T.Mesh(radiusGeometry(),luminous(0xffffff,7));
    core.scale.setScalar(.73);
    this.shell=energyShell(0x9728f7);
    this.waves=[energyShell(0xb5a0ff,true),energyShell(0x824cef,true)];
    this.thunder=arcs(0xac5bff,1.9,29,randomStream(1183));
    this.blast.add(core,this.shell,this.thunder,...this.waves);
    this.group.add(this.blast);
    this.expansion(0);
    this.world.flare(this.point,0xcdb8ff,740,1.01);
  }

  expansion(age){
    if(!this.blast)return;
    const t=Math.min(1,age/.65);
    this.blast.scale.setScalar(lerp(1.5,46,t**1.22));
    this.blast.visible=age<.67;
    this.shell.material.uniforms.uTime.value=age*2.7;
    this.shell.rotation.y=age*.74;
    this.thunder.rotation.set(age*2.1,age*3.9,age*.38);
    this.thunder.scale.setScalar(.70+.25*Math.sin(age*13)**2);
    for(const [index,wave] of this.waves.entries()){
      wave.scale.setScalar(1.06+.105*index+t*.23);
      wave.material.uniforms.uTime.value=age+index*.24;
      wave.material.uniforms.uOpacity.value=(1-t)**.35;
    }
  }

  reset(){
    if(!this.group)return;
    dispose(this.group);
    const {arena}=this.world;
    this.debris.mesh.visible=true;
    if(!arena.scorched?.group.visible){
      arena.streetDebris.visible=true;
      for(const rock of arena.rubble)rock.visible=true;
    }
    this.group=this.blast=this.singularity=this.rocks=this.blue=this.red=this.tail=null;
    this.chargeGroup=this.chargeRings=this.chargeSparks=this.launchRing=this.overlapArcs=this.approachPoint=this.overlapAxis=null;
    this.lines=this.stones=this.stoneInstances=this.stoneDummy=this.shell=this.thunder=this.waves=null;
  }
}
