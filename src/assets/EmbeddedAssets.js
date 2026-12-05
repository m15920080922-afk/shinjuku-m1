const bank = (globalThis.__SHINJUKU_ASSETS__ = globalThis.__SHINJUKU_ASSETS__ || {});
bank.audio ||= {};
bank.images ||= {};
bank.models ||= {};
bank.coverManga ||= [];
bank.draco ||= '';

export const embeddedAssets = bank;

export function decodeBase64(encoded) {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

const scriptPromises = new Map();

function injectClassicScript(src) {
  if (scriptPromises.has(src)) return scriptPromises.get(src);
  const promise = new Promise(resolve => {
    const el = document.createElement('script');
    el.async = true;
    el.src = src;
    el.onload = () => resolve(true);
    el.onerror = () => resolve(false);
    document.head.append(el);
  });
  scriptPromises.set(src, promise);
  return promise;
}

let characterPackPromise = null;
export function loadCharacterPack() {
  if (bank.models.gojo && bank.models.sukuna) return Promise.resolve(true);
  const existing = document.querySelector('script[src$="character-data.js"]');
  if (existing && !characterPackPromise) {
    characterPackPromise = new Promise(resolve => {
      if (bank.models.gojo && bank.models.sukuna) return resolve(true);
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
    });
  }
  characterPackPromise ??= injectClassicScript('./assets/character-data.js');
  return characterPackPromise;
}

let scenePackPromise = null;
export function loadScenePack() {
  if (bank.models.shrine && bank.images.victoryCG) return Promise.resolve(true);
  scenePackPromise ??= injectClassicScript('./assets/scene-data.js');
  return scenePackPromise;
}

let audioPackPromise = null;
export function loadAudioPack() {
  if (bank.audio['vo_sukuna_domain.mp3']) return Promise.resolve(true);
  audioPackPromise ??= injectClassicScript('./assets/audio-part1.js')
    .then(ok => (ok ? injectClassicScript('./assets/audio-part2.js') : false));
  return audioPackPromise;
}

export function preloadBackgroundPacks() {
  return Promise.all([loadScenePack(), loadAudioPack()]);
}
