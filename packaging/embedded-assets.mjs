import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { BATTLE_SFX } from '../src/audio/BattleSamples.js';

const audioFiles = ['bgm_rainie_dj.mp3', 'vo_gojo_domain.mp3', 'vo_sukuna_domain.mp3', 'vo_purple_chant.mp3', 'vo_sukuna_realize.mp3'];
const projectFile = path => new URL(`../${path}`, import.meta.url);
const read = path => readFileSync(projectFile(path));
const base64 = path => read(path).toString('base64');
const bankInit = 'const __B=(window.__SHINJUKU_ASSETS__=window.__SHINJUKU_ASSETS__||{audio:{},images:{},models:{},coverManga:[],draco:""});';

export function prepareRawAssetInputs() {
  const sfx = Object.fromEntries(Object.values(BATTLE_SFX).map(key =>
    [key, base64(`raw_assets/sfx/encoded/${key}.mp3`)]));
  const resultImages = {};
  const py = process.env.SHINJUKU_PYTHON || 'python';
  const cg = JSON.parse(execFileSync(py, [
    fileURLToPath(projectFile('packaging/prepare-cg.py')), fileURLToPath(projectFile('raw_assets/cg')),
  ], { encoding: 'utf8' }));
  for (const [name, { url, ...stats }] of Object.entries(cg)) {
    resultImages[name] = url;
    console.log(`[result art] ${name} ${JSON.stringify(stats)}`);
  }
  const coverDir = projectFile('raw_assets/cover_manga');
  const coverFrames = existsSync(coverDir) ? JSON.parse(execFileSync(py, [
    fileURLToPath(projectFile('packaging/prepare-cover-manga.py')), fileURLToPath(coverDir),
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })) : [];
  if (coverFrames.length) {
    const totalKB = (coverFrames.reduce((sum, f) => sum + f.bytes, 0) / 1024).toFixed(1);
    console.log(`[cover manga] ${coverFrames.length} frames, first=${(coverFrames[0].bytes / 1024).toFixed(1)}KB, total=${totalKB}KB`);
  }
  const models = { shrine: base64('raw_assets/shrine.glb') };
  for (const folder of ['raw_assets/models', 'assets/models']) {
    const file = `${folder}/mahoraga_wheel.glb`;
    if (!existsSync(projectFile(file))) continue;
    models.mahoraga_wheel = base64(file);
    break;
  }
  const actorPacks = JSON.parse(execFileSync(py, [
    fileURLToPath(projectFile('packaging/prepare-actors.py')), fileURLToPath(projectFile('raw_assets/models')),
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }));
  const actors = Object.fromEntries(Object.entries(actorPacks).map(([name, { base64: b64, ...stats }]) => {
    console.log(`[character assets] ${name} ${JSON.stringify(stats)}`);
    return [name, b64];
  }));
  return { sfx, resultImages, coverFrames, models, actors };
}

export function embeddedAssets() {
  const [music, ...voices] = audioFiles.map(file => base64(`public/assets/audio/${file}`));
  const split = Math.ceil(music.length / 2);
  const audio = Object.fromEntries(audioFiles.slice(1).map((file, i) => [file, voices[i]]));
  const { sfx, resultImages, coverFrames, models, actors } = existsSync(projectFile('raw_assets/'))
    ? prepareRawAssetInputs()
    : JSON.parse(gunzipSync(read('public/assets/archived-build-inputs.json.gz')));
  const images = Object.fromEntries(['gojo', 'sukuna'].map(name => [name,
    `data:image/jpeg;base64,${base64(`public/assets/images/domain_${name}.jpg`)}`,
  ]));
  Object.assign(images, resultImages);
  const firstCoverUrl = coverFrames[0]?.url ?? '';
  // 精选 3 张高燃名场面作为极速前锋包（~320KB，高优先级秒下先播），其余 6 张随后静默追加
  const fastPickIds = new Set(['10_purple', '03_challenger', '05_domain']);
  const restFrames = coverFrames.slice(1);
  const fastCoverUrls = restFrames.filter(f => fastPickIds.has(f.id)).map(f => f.url);
  const moreCoverUrls = restFrames.filter(f => !fastPickIds.has(f.id)).map(f => f.url);
  if (!fastCoverUrls.length && moreCoverUrls.length) {
    fastCoverUrls.push(...moreCoverUrls.splice(0, 3));
  }

  const packs = new Map([
    ['assets/cover-manga-1.js', `(()=>{${bankInit}__B.coverManga.push(...${JSON.stringify(fastCoverUrls)});window.__onCoverMangaReady?.();})();`],
    ['assets/cover-manga-2.js', `(()=>{${bankInit}__B.coverManga.push(...${JSON.stringify(moreCoverUrls)});window.__onCoverMangaReady?.();})();`],
    ['assets/character-data.js', `(()=>{${bankInit}Object.assign(__B.models,${JSON.stringify(actors)});})();`],
    ['assets/scene-data.js', `(()=>{${bankInit}Object.assign(__B.images,${JSON.stringify(images)});Object.assign(__B.models,${JSON.stringify(models)});__B.draco=${JSON.stringify(read('public/draco/draco_decoder.js').toString('utf8'))};})();`],
    ['assets/audio-part1.js', `(()=>{${bankInit}__B.audio[${JSON.stringify(audioFiles[0])}]=${JSON.stringify(music.slice(0, split))};})();`],
    ['assets/audio-part2.js', `(()=>{${bankInit}__B.audio[${JSON.stringify(audioFiles[0])}]+=${JSON.stringify(music.slice(split))};Object.assign(__B.audio,${JSON.stringify(audio)},${JSON.stringify(sfx)});})();`],
  ]);

  return {
    name: 'shinjuku-classic-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = new URL(request.url, 'http://localhost').pathname.slice(1);
        const source = packs.get(name);
        if (!source) return next();
        response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        response.end(source);
      });
    },
    generateBundle() {
      for (const [fileName, source] of packs) this.emitFile({ type: 'asset', fileName, source });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, context) {
        if (context.bundle) {
          html = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, '<script defer src="$1"></script>');
          html = html.replace(/(<link\b[^>]*?)\s+crossorigin\b/g, '$1');
          if (/type="module"|crossorigin|rel="modulepreload"/.test(html)) throw new Error('Expected only classic scripts in the production HTML');
        }
        if (html.includes('<!-- cover-manga-first -->')) {
          const firstImgTag = firstCoverUrl
            ? `<img id="cover-manga-first" src="${firstCoverUrl}" alt="" decoding="async">`
            : '';
          html = html.replace('<!-- cover-manga-first -->', firstImgTag);
        }
        if (html.includes('<meta charset="UTF-8">')) {
          html = html.replace('<meta charset="UTF-8">', `<meta charset="UTF-8">\n    <script async fetchpriority="high" src="./assets/cover-manga-1.js"></script>`);
        } else if (html.includes('</head>')) {
          html = html.replace('</head>', `  <script async fetchpriority="high" src="./assets/cover-manga-1.js"></script>\n  </head>`);
        }
        // 前锋漫画包已在 <head> 高优抢先发起；其余 6 张随后追加；角色包改 defer + low 优先级，不阻塞解析也不抢漫画带宽
        const scripts = [
          `<script async src="./assets/cover-manga-2.js"></script>`,
          `<script>window.__setBootProgress?.(18,"正在载入角色骨骼模型…");</script>`,
          `<script defer fetchpriority="low" data-boot-critical="true" src="./assets/character-data.js" onload="window.__setBootProgress?.(76,'正在解析角色与 3D 场景…')"></script>`,
        ];
        if (!html.includes('<!-- game-data-packs -->')) throw new Error('Missing game data script slot');
        return html.replace('<!-- game-data-packs -->', scripts.join('\n    '));
      },
    },
  };
}
