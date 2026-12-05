import * as T from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ImpactShader } from './ImpactShader.js';
import { Arena } from './Arena.js';
import { cityReflection } from './ArenaTextures.js';
import { DomainScenery } from './DomainScenery.js';

const PROFILES = {
  original: { ratio: 2, pixels: Infinity, samples: 4, shadow: 2048, mirror: 1, bloom: 1 },
  balanced: { ratio: 1, pixels: 1150000, samples: 0, shadow: 1024, mirror: .5, bloom: .7 },
  fast: { ratio: .75, pixels: 820000, samples: 0, shadow: 1024, mirror: .25, bloom: 0 },
};
const REALIZATION_LIGHTS=[0x34c9ff,0xff2446,0xc483ff];

export class SceneManager {
  constructor(canvas, touch = false) {
    this.touch = touch;
    this.renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.localClippingEnabled = true;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(52, 1, .1, 125);
    this.scene.environment = cityReflection();
    this.scene.environmentIntensity = .82;
    this.scene.add(new T.HemisphereLight(0x7486a0, 0x242027, .54));
    const moon = new T.DirectionalLight(0x88a8d0, 1.35);
    this.shadow = moon.shadow;
    moon.position.set(18, 32, 14);
    moon.castShadow = true;
    Object.assign(moon.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: .5, far: 89 });
    moon.shadow.camera.updateProjectionMatrix();
    moon.shadow.bias = -.00045;
    moon.shadow.normalBias = .026;
    const rim = new T.DirectionalLight(0x4a6b8a, .85);
    rim.position.set(-18, 5.5, -24);
    const fill = new T.DirectionalLight(0xc9d8ee, .70);
    fill.position.set(1, 4, 7);
    this.scene.add(moon, rim, fill);
    this.lights = Array.from({ length: 3 }, () => {
      const light = new T.PointLight(0xffffff, 0, 20, 2);
      this.scene.add(light);
      return { light, remaining: 0, duration: 1, power: 0 };
    });
    this.realizationLight = new T.PointLight(0xffffff,0,8,2);
    this.scene.add(this.realizationLight);
    this.arena = new Arena();
    this.domain = new DomainScenery();
    this.environmentGroups = { shinjuku: this.arena.group, unlimited_void: this.domain.void, malevolent_shrine: this.domain.shrine };
    this.scene.add(...Object.values(this.environmentGroups));
    this.setEnvironmentTheme('shinjuku');

    const buffer = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType });
    this.composer = new EffectComposer(this.renderer, buffer);
    this.bloom = new UnrealBloomPass(new T.Vector2(1, 1), .85, .35, .92);
    this.impactPass = new ShaderPass(ImpactShader);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.impactPass);
    this.composer.addPass(new OutputPass());
    this.setQuality(touch ? 'fast' : 'auto');
  }

  setQuality(mode) {
    this.quality = mode;
    this.sampleTime = this.sampleCount = this.slowFrames = 0;
    this.applyProfile(mode === 'auto' ? 'balanced' : mode);
  }

  applyProfile(name) {
    this.profile = PROFILES[name];
    const { shadow, samples, mirror } = this.profile;
    if (this.shadow.mapSize.x !== shadow) {
      this.shadow.map?.dispose();
      this.shadow.map = null;
      this.shadow.mapSize.set(shadow, shadow);
    }
    for (const target of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (target.samples === samples) continue;
      target.dispose();
      target.samples = samples;
    }
    this.domain.setReflectionScale(mirror);
    this.impactPass.uniforms.uSpeedSamples.value = name === 'fast' ? 0 : 1;
    this.renderer.domElement.dataset.renderProfile = name;
    this.resize();
  }

  sampleFrame(rawDt) {
    if (this.quality !== 'auto' || this.profile === PROFILES.fast || rawDt <= 0 || rawDt > .25) return;
    this.sampleTime += rawDt;
    this.sampleCount++;
    if (rawDt > .022) this.slowFrames++;
    if (this.sampleTime < 1.5) return;
    if (this.slowFrames / this.sampleCount >= .4) this.applyProfile('fast');
    this.sampleTime = this.sampleCount = this.slowFrames = 0;
  }

  setEnvironmentTheme(theme) {
    if (!Object.hasOwn(this.environmentGroups, theme)) throw new Error(`Unknown environment: ${theme}`);
    this.theme = theme;
    for (const [name, group] of Object.entries(this.environmentGroups)) group.visible = name === theme;
    this.arena.group.visible = theme !== 'unlimited_void';
    this.arena.barrier = theme === 'unlimited_void' ? 23 : null;
    const shrine = theme === 'malevolent_shrine';
    this.scene.background = new T.Color(shrine ? 0x160407 : theme === 'unlimited_void' ? 0x020306 : 0x07080b);
    this.scene.fog = theme === 'unlimited_void' ? null : new T.FogExp2(shrine ? 0x160407 : 0x07080b, shrine ? .022 : .017);
  }

  scorch(point, fallen, rift = false) {
    this.arena.scorch(point, fallen, rift);
    const dusk = rift ? 0x190e17 : 0x222025;
    this.scene.background.set(dusk);
    this.scene.fog = new T.FogExp2(dusk, rift ? .026 : .031);
  }

  prepareFinale(finale){
    const uniforms=this.impactPass.uniforms;
    const impact=finale.impact;
    const blast=finale.cinematic&&finale.exploded&&finale.expansionAge<.61;
    const collapse=finale.cinematic&&finale.collided&&!finale.exploded;
    const light=this.realizationLight;
    light.intensity=0;
    if(finale.realizationCaption&&finale.closeup){
      const time=finale.voiceProgress*finale.realizeDuration;
      light.color.set(REALIZATION_LIGHTS[Math.floor(time*8)%REALIZATION_LIGHTS.length]);
      const face=finale.game.boss.finaleHeadPosition(.09);
      light.position.copy(finale.gazeTarget).sub(face).setLength(1.45).add(face);
      light.intensity=8+5*Math.sin(time*26)**2;
    }
    uniforms.uComicStrike.value=impact;
    uniforms.uStrikeSeed.value=finale.impactFrames;
    uniforms.uFinaleVignette.value=collapse?(finale.realizationCaption?.28:.48):0;
    uniforms.uPrint.value=finale.victory?1:0;
    uniforms.uBlast.value=blast?finale.expansionAge/.65+.001:0;
    if(impact||blast){
      const p=finale.point.clone().project(this.camera);
      uniforms.uFinaleOrigin.value.set(T.MathUtils.clamp(p.x*.5+.5,.10,.90),T.MathUtils.clamp(p.y*.5+.5,.12,.88));
    }
    uniforms.uAspect.value=this.camera.aspect;
    this.bloom.strength=collapse?.48:finale.hasStorm&&!finale.exploded?.55:.85;
    if(impact)this.bloom.enabled=false;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.renderer.domElement;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    const dpr = this.touch ? Math.min(window.devicePixelRatio, 1.5) : window.devicePixelRatio;
    const ratio = Math.min(dpr, this.profile.ratio, Math.sqrt(this.profile.pixels / Math.max(1, width * height)));
    if (ratio !== this.pixelRatio) {
      this.pixelRatio = ratio;
      this.renderer.setPixelRatio(ratio);
      this.composer.setPixelRatio(ratio);
    }
    this.renderer.setSize(width, height, false);
    this.composer.setSize(width, height);
    const bloom = this.profile.bloom;
    this.bloom.setSize(Math.max(2, width * ratio * bloom), Math.max(2, height * ratio * bloom));
  }

  flare(position, color, power, duration) {
    const slot = this.lights.reduce((a, b) => a.remaining < b.remaining ? a : b);
    slot.light.position.copy(position);
    slot.light.color.set(color);
    slot.light.intensity = power;
    Object.assign(slot, { remaining: duration, duration, power });
  }

  updateLights(dt) {
    for (const slot of this.lights) {
      slot.remaining = Math.max(0, slot.remaining - dt);
      slot.light.intensity = slot.power * (slot.remaining / slot.duration) ** 1.6;
    }
  }

  render(dt) { this.composer.render(dt); }
}
