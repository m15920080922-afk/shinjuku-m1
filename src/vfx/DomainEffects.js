import * as T from 'three';
import { luminous, ribbon, up } from './EffectGeometry.js';

export class DomainEffects {
  constructor(effects) {
    this.effects = effects;
    this.simple = new T.Mesh(new T.PlaneGeometry(4.25,4.25), new T.ShaderMaterial({
      side:T.DoubleSide,transparent:true,depthWrite:false,
      uniforms:{uTime:{value:0}},
      vertexShader:`varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader:`varying vec2 p;uniform float uTime;
        float stroke(float x,float w){return 1.0-smoothstep(w,w+.017,abs(x));}
        void main(){float r=length(p);float a=atan(p.y,p.x);float tick=abs(fract(a*4.7746-uTime*.23)-.5);
        float bead=abs(fract(a*1.2732+uTime*.12)-.5);float shape=stroke(r-1.44,.012)+stroke(r-1.64,.023);
        shape+=step(tick,.083)*stroke(r-1.54,.049)+step(bead,.15)*stroke(r-1.81,.025);
        float hush=exp(-abs(r-1.57)*13.0)*.12;vec3 rgb=vec3(.48,.83,.90)*(1.0+shape*.52);
        gl_FragColor=vec4(rgb,clamp(shape*.89+hush,0.0,.94));}`,
    }));
    this.simple.name='SimpleDomainCircle';
    this.simple.rotation.x=-Math.PI/2;
    this.simple.visible=false;
    effects.group.add(this.simple);
  }

  guard(point, active, time) {
    this.simple.visible=active;
    if (!active) return;
    this.simple.position.copy(point).setY(.047);
    this.simple.material.uniforms.uTime.value=time;
  }

  shatter() {
    const count=144;
    const paint=new T.MeshStandardMaterial({ color:0xbab9be, roughness:.38,metalness:.35,side:T.DoubleSide });
    const shards=new T.InstancedMesh(new T.TetrahedronGeometry(1,0),paint,count);
    shards.frustumCulled=false;
    shards.name='BarrierShards';
    const n=new T.Object3D();
    const pieces=[];
    for(let i=0;i<count;i++){
      const a=i*2.399963, lift=.11+Math.random()*.86;
      const axis=new T.Vector3(Math.sin(a)*Math.sqrt(1-lift*lift),lift,Math.cos(a)*Math.sqrt(1-lift*lift));
      const point=axis.clone().multiplyScalar(i<96 ? 23.1+Math.random()*.7 : 3.4+Math.random()*12);
      const color=new T.Color(i%6===0?0xd5c4c5:i%4===0?0x9d2434:0x151722);
      shards.setColorAt(i,color);
      pieces.push({point,axis,spin:Math.random()*8,size:.12+Math.random()**1.8*.91});
    }
    const animate=(object,t,age)=>{
      for(let i=0;i<count;i++){
        const {point,axis,spin,size}=pieces[i];
        n.position.copy(point).addScaledVector(axis,age*(8+spin*1.6));
        n.position.y=Math.max(-.09,n.position.y-7*age*age);
        n.rotation.set(spin*.91+age*11,spin+age*7,spin*1.28+age*8);
        const scale=size*(1-.78*t*t);
        n.scale.set(scale,.22*scale,scale*1.42);
        n.updateMatrix();
        object.setMatrixAt(i,n.matrix);
      }
      object.instanceMatrix.needsUpdate=true;
    };
    animate(shards,0,0);
    this.effects.track(shards,1.19,animate);
  }

  slashStorm(center, amount = 19) {
    const positions=[], velocities=[];
    for(let i=0;i<amount;i++){
      const theta=Math.random()*Math.PI*2,r=1+Math.random()**1.35*17;
      const p=center.clone().add(new T.Vector3(Math.cos(theta)*r,.32+Math.random()*5,Math.sin(theta)*r));
      const edge=new T.Vector3(Math.random()-.5,(Math.random()-.46)*.7,Math.random()-.5).normalize();
      const len=1.1+Math.random()*3.8;
      const tail=p.clone().addScaledVector(edge,-len*.45);
      const tip=p.clone().addScaledVector(edge,len*.55);
      const side=new T.Vector3().crossVectors(edge,up).normalize().multiplyScalar(.013+Math.random()*.023);
      const velocity=edge.clone().multiplyScalar(36+Math.random()*26);
      positions.push(...tail.clone().add(side).toArray(),...tail.sub(side).toArray(),...tip.toArray());
      for(let v=0;v<3;v++)velocities.push(...velocity.toArray());
    }
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geometry.setAttribute('velocity',new T.Float32BufferAttribute(velocities,3));
    const air=new T.Mesh(geometry,new T.ShaderMaterial({
      transparent:true,depthWrite:false,side:T.DoubleSide,
      uniforms:{uAge:{value:0},uAlpha:{value:.95}},
      vertexShader:'attribute vec3 velocity;uniform float uAge;void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position+velocity*uAge,1.0);}',
      fragmentShader:'uniform float uAlpha;void main(){gl_FragColor=vec4(1.72,1.69,1.66,uAlpha);}',
    }));
    air.frustumCulled=false;
    this.effects.track(air,.15,(object,t,age)=>{
      object.material.uniforms.uAge.value=age;
      object.material.uniforms.uAlpha.value=(1-t)**1.5*.95;
    });
    const dirt=center.clone().add(new T.Vector3(Math.random()*6-3,.08,Math.random()*6-3));
    this.effects.debris.burst(dirt,4,5.2,null,.12);
    this.vapor(dirt,0x762733,9);
  }

  vapor(point, color=0x9caab5, count=15) {
    const geometry=new T.BufferGeometry();
    const values=[];
    for(let i=0;i<count;i++) values.push((Math.random()-.5)*.85,Math.random()*.58,(Math.random()-.5)*.76);
    geometry.setAttribute('position',new T.Float32BufferAttribute(values,3));
    const mist=new T.Points(geometry,new T.ShaderMaterial({
      transparent:true,depthWrite:false,uniforms:{uAge:{value:0},uTint:{value:new T.Color(color)}},
      vertexShader:`uniform float uAge;void main(){vec3 p=position; p.x+=sin(p.y*16.0+uAge*6.1)*uAge*.41;p.y+=uAge*(1.2+abs(p.z));
       vec4 v=modelViewMatrix*vec4(p,1.0);gl_PointSize=clamp((38.0+uAge*51.0)/max(.1,-v.z),2.0,40.0);gl_Position=projectionMatrix*v;}`,
      fragmentShader:`uniform float uAge;uniform vec3 uTint;void main(){float a=1.0-smoothstep(.1,.5,length(gl_PointCoord-.5));gl_FragColor=vec4(uTint,a*a*(1.0-uAge)*.28);}`,
    }));
    mist.position.copy(point);
    this.effects.track(mist,.72,(object,t)=>{object.material.uniforms.uAge.value=t;});
  }

  shadowBreak(wheel, boss, camera) {
    const past=wheel.clone(true);
    past.visible=true;
    past.traverse(node=> {
      if(!node.isMesh)return;
      node.geometry=node.geometry.clone();
      node.material=luminous(0xb49039,1.78,.82);
    });
    past.position.copy(boss).setY(3.35);
    past.scale.setScalar(2.8);
    this.effects.track(past,.54,(object,t)=>{
      object.rotateY(-.097);
      object.scale.setScalar(2.8+t*2.3);
      object.traverse(node=>{if(node.isMesh)node.material.opacity=.85*(1-t);});
    });
    const x=new T.Vector3(1,0,0).applyQuaternion(camera.quaternion);
    const y=new T.Vector3(0,1,0).applyQuaternion(camera.quaternion);
    const center=boss.clone().setY(2.4);
    const left=center.clone().addScaledVector(x,-13).addScaledVector(y,-4);
    const right=center.clone().addScaledVector(x,13).addScaledVector(y,5.9);
    const normal=new T.Vector3(0,0,1).applyQuaternion(camera.quaternion);
    const slash=new T.Mesh(ribbon([left,center,right],.192,normal),luminous(0xfffdfa,4.5,.99));
    this.effects.track(slash,.38,(object,t)=>{object.material.opacity=(1-t)**.57;});
    this.shatter();
  }
}
