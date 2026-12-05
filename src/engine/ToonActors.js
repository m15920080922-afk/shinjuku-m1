import * as T from 'three';

const gradientMap=new T.DataTexture(new Uint8Array([95,175,255]),3,1,T.RedFormat);
gradientMap.minFilter=gradientMap.magFilter=T.NearestFilter;
gradientMap.generateMipmaps=false;
gradientMap.needsUpdate=true;

const outlineMaterials=new WeakMap();
function ink(source){
  if(outlineMaterials.has(source))return outlineMaterials.get(source);
  const material=new T.MeshBasicMaterial({
    color:0x08080a, side:T.BackSide, map:source.map, alphaMap:source.alphaMap,
    alphaTest:source.alphaTest || (source.transparent ? .35 : 0),
  });
  // Retain the source cutout alpha without transferring its RGB to the ink.
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      {
        vec3 objectNormal = vec3(normal);
        transformed += normalize(objectNormal) * 0.016;
      }
    `);
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      #ifdef USE_MAP
        diffuseColor.a *= texture2D(map,vMapUv).a;
      #endif
    `);
  };
  outlineMaterials.set(source,material);
  return material;
}

export function styleActor(root){
  const meshes=[];
  const materials=new WeakMap();
  root.traverse(node=>{
    if(!node.isMesh)return;
    if(!node.geometry.hasAttribute('normal'))node.geometry.computeVertexNormals();
    meshes.push(node);
  });
  const toon=source=>{
    if(!materials.has(source))materials.set(source,new T.MeshToonMaterial({
      map:source.map, color:source.color??0xffffff, gradientMap, emissive:source.emissive??0,
      emissiveMap:source.emissiveMap??null, emissiveIntensity:source.emissiveIntensity??1,
      alphaMap:source.alphaMap, alphaTest:source.alphaTest, opacity:source.opacity,
      side:source.side, transparent:source.transparent, vertexColors:source.vertexColors,
    }));
    return materials.get(source);
  };
  for(const source of meshes){
    const original=source.material;
    const stroke=Array.isArray(original)?original.map(ink):ink(original);
    const outline=source.isSkinnedMesh?new T.SkinnedMesh(source.geometry,stroke):new T.Mesh(source.geometry,stroke);
    if(source.isSkinnedMesh){
      outline.bindMode=source.bindMode;
      outline.bind(source.skeleton,source.bindMatrix);
    }
    if(source.morphTargetInfluences)outline.morphTargetInfluences=source.morphTargetInfluences;
    outline.frustumCulled=false;
    outline.userData.actorExtra=true;
    outline.name=source.name+' Ink Outline';
    source.material=Array.isArray(original)?original.map(toon):toon(original);
    source.add(outline);
  }
}
