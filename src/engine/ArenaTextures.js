import { CanvasTexture, SRGBColorSpace, RepeatWrapping, EquirectangularReflectionMapping } from 'three';

export function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function canvas(width, height = width) {
  const surface = document.createElement('canvas');
  surface.width = width;
  surface.height = height;
  return surface.getContext('2d');
}

export function asphaltTextures() {
  const size = 512;
  const color = canvas(size);
  const roughness = canvas(size);
  const pixels = color.createImageData(size, size);
  const roughPixels = roughness.createImageData(size, size);
  const random = randomStream(623);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = 4 * (y * size + x);
      const a = x * Math.PI * 2 / size;
      const b = y * Math.PI * 2 / size;
      const water = Math.min(1, Math.max(0, .39 + Math.sin(a * 3 + Math.cos(b * 2) * 1.9) * .28 + Math.sin(a * 5 - b * 4) * .17 + Math.sin(b * 8 + a * 2) * .1));
      const tint = (random() - .5) * 11 + Math.sin(a * 13 + b * 11) * 2 - water * 5;
      const value = Math.round(255 * (.85 - water * .53));
      pixels.data.set([16 + tint, 18 + tint, 22 + tint, 255], index);
      roughPixels.data.set([value, value, value, 255], index);
    }
  }
  color.putImageData(pixels, 0, 0);
  roughness.putImageData(roughPixels, 0, 0);
  const marks = [[43, 0, 4, 512], [460, 0, 4, 512], [254, 22, 3, 104], [254, 284, 3, 111]];
  for (let i = 0; i < 10; i++) marks.push([66 + i * 37, 427, 15, 35]);
  color.fillStyle = '#555451';
  for (const rectangle of marks) color.fillRect(...rectangle);
  for (let i = 0; i < 4100; i++) {
    const x = random() * size;
    const y = random() * size;
    if (marks.some(([mx, my, w, h]) => x > mx && x < mx + w && y > my && y < my + h)) {
      color.fillStyle = random() < .5 ? '#23252a' : '#343638';
      color.fillRect(x, y, 1 + random() * 3, 1 + random() * 2);
    }
  }
  for (let i = 0; i < 33; i++) {
    let x = random() * size;
    let y = random() * size;
    color.beginPath();
    color.moveTo(x, y);
    for (let j = 0; j < 9; j++) {
      x += random() * 12 - 3;
      y += random() * 10 - 3;
      color.lineTo(x, y);
    }
    color.strokeStyle = i % 4 ? '#090b0e' : '#33363b';
    color.lineWidth = .55 + random() * 1.35;
    color.stroke();
  }
  return [color, roughness].map((source, index) => {
    const texture = new CanvasTexture(source.canvas);
    if (index === 0) texture.colorSpace = SRGBColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.repeat.set(3, 3);
    texture.anisotropy = 4;
    return texture;
  });
}

export function cityReflection() {
  const ctx = canvas(512, 256);
  const random = randomStream(931);
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#171d2a');
  sky.addColorStop(.48, '#64707e');
  sky.addColorStop(.61, '#171c27');
  sky.addColorStop(1, '#080a0f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);
  for (let x = 0; x < 512;) {
    const w = 5 + random() * 21;
    const h = 8 + random() * 38;
    ctx.fillStyle = '#171d28';
    ctx.fillRect(x, 125 - h, w, h + 16);
    x += w + random() * 7;
  }
  const glow = ctx.createRadialGradient(357, 65, 0, 357, 65, 27);
  glow.addColorStop(0, '#d2e3ff');
  glow.addColorStop(1, '#60748f00');
  ctx.fillStyle = glow;
  ctx.fillRect(330, 38, 54, 54);
  const texture = new CanvasTexture(ctx.canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.mapping = EquirectangularReflectionMapping;
  return texture;
}

export function concreteTexture() {
  const ctx = canvas(256);
  const random = randomStream(318);
  ctx.fillStyle = '#dadadc';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 7400; i++) {
    const x = random() * 256, y = random() * 256;
    ctx.fillStyle = i % 7 === 0 ? '#7e818a' : i % 3 ? '#b7b7bb' : '#e9e9e8';
    ctx.globalAlpha = .12 + random() * .43;
    ctx.fillRect(x, y, .5 + random() * 2.2, .5 + random() * 2.7);
  }
  for (let i = 0; i < 36; i++) {
    const x = random() * 256, y = random() * 256;
    const grad = ctx.createLinearGradient(0, y, 0, y + 95);
    grad.addColorStop(0, '#77788173');
    grad.addColorStop(1, '#77788100');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, .8 + random() * 4, 95);
  }
  ctx.globalAlpha = .55;
  ctx.strokeStyle = '#6a6d78';
  for (let i = 0; i < 9; i++) {
    let x = random() * 256, y = random() * 256;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let j = 0; j < 7; j++) {
      x += (random() - .5) * 21;
      y += (random() - .22) * 19;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const texture = new CanvasTexture(ctx.canvas);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(1.3, 2.5);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
