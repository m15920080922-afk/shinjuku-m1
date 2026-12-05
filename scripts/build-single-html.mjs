import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(project, 'dist');
const output = resolve(project, 'release/shinjuku-m1-standalone.html');
const entry = new URL('../dist/index.html', import.meta.url);
const backgroundPacks = ['./assets/scene-data.js', './assets/audio-part1.js', './assets/audio-part2.js'];
const tags = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<link\b([^>]*)>/gi;

function attributes(source) {
  const entries = [...source.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)];
  return new Map(entries.map(([, key, double, single, unquoted]) =>
    [key.toLowerCase(), double ?? single ?? unquoted ?? '']));
}

async function readAsset(reference, extension) {
  const url = new URL(reference, entry);
  if (url.protocol !== 'file:') throw new Error(`External asset: ${reference}`);
  const path = fileURLToPath(url);
  const child = relative(dist, path);
  if (isAbsolute(child) || child.startsWith('..') || extname(path) !== extension) {
    throw new Error(`Unexpected build asset: ${reference}`);
  }
  return readFile(path, 'utf8');
}

function scriptTag(source) {
  return `<script>\n${source.replace(/<\/script/gi, match => '<\\/' + match.slice(2))}\n</script>`;
}

const html = await readFile(entry, 'utf8');
const sections = [];
let offset = 0;
for (const match of html.matchAll(tags)) {
  const [tag, script, , link] = match;
  sections.push(html.slice(offset, match.index));
  offset = match.index + tag.length;
  const attrs = attributes(script ?? link);
  if (script !== undefined && attrs.has('src')) {
    if (attrs.get('type') === 'module') throw new Error('Expected a classic script');
    let js = await readAsset(attrs.get('src'), '.js');
    if (attrs.has('onload')) js += `\n;${attrs.get('onload')}`;
    // Inline scripts ignore defer. Run the deferred entry after the body and data packs are parsed.
    if (attrs.has('defer') && !attrs.has('data-boot-critical')) {
      js = `document.addEventListener('DOMContentLoaded', () => {\n${js}\n}, { once: true });`;
    }
    sections.push(scriptTag(js));
  } else if (link !== undefined && attrs.get('rel')?.toLowerCase() === 'stylesheet') {
    const css = await readAsset(attrs.get('href'), '.css');
    if (/<\/style/i.test(css)) throw new Error('Stylesheet contains an early closing tag');
    sections.push(`<style>\n${css}\n</style>`);
  } else {
    sections.push(tag);
  }
}
sections.push(html.slice(offset));

const inlinedPacks = await Promise.all(backgroundPacks.map(async path => scriptTag(await readAsset(path, '.js'))));
const standalone = sections.join('').replace(/<\/body\s*>/i, closing => `${inlinedPacks.join('\n')}\n${closing}`);
for (const [, script, , link] of standalone.matchAll(tags)) {
  const attrs = attributes(script ?? link);
  if (script !== undefined ? attrs.has('src') : attrs.get('rel')?.toLowerCase() === 'stylesheet') {
    throw new Error('Standalone HTML still references a script or stylesheet');
  }
}

await mkdir(dirname(output), { recursive: true });
await writeFile(output, standalone);
console.log(`release/shinjuku-m1-standalone.html (${Buffer.byteLength(standalone)} bytes)`);
