import base64
import io
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps, features

# 每张封面漫画的默认裁切与局部白底清理规则（未列出则按自动去细边处理）
CUSTOM_RULES = {
    '01_win.png': {'crop': (0.01, 0.00, 0.99, 0.98), 'masks': [(0.00, 0.67, 0.23, 0.94)]},
    '02_dec24.png': {'crop': (0.01, 0.01, 0.99, 0.98)},
    '06_shrine.png': {'crop': (0.00, 0.00, 0.502, 0.718)},
}

# 印刷级高反差黑白 LUT：漂白扫图灰底、压实墨线、保留网点细腻层次
LUT = []
for v in range(256):
    if v >= 240:
        LUT.append(255)
    elif v <= 18:
        LUT.append(0)
    else:
        t = (v - 18) / (240 - 18)
        s = t * 0.72 + (t * t * (3 - 2 * t)) * 0.28
        LUT.append(int(round(s * 255)))


def encode_frame(path):
    rule = CUSTOM_RULES.get(path.name, {})
    cl, ct, cr, cb = rule.get('crop', (0.01, 0.01, 0.99, 0.99))
    with Image.open(path) as source:
        art = ImageOps.grayscale(source)
        w, h = art.size
        art = art.crop((int(w * cl), int(h * ct), int(w * cr), int(h * cb)))
        masks = rule.get('masks', [])
        if masks:
            draw = ImageDraw.Draw(art)
            gw, gh = art.size
            for ml, mt, mr, mb in masks:
                draw.rectangle((int(gw * ml), int(gh * mt), int(gw * mr), int(gh * mb)), fill=255)
        art = art.point(LUT)
        art.thumbnail((740, 820), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        if features.check('webp'):
            art.save(output, format='WEBP', quality=70, method=6)
            mime = 'image/webp'
        else:
            art.save(output, format='JPEG', quality=72, optimize=True)
            mime = 'image/jpeg'
        data = output.getvalue()
        return {
            'id': path.stem,
            'size': list(art.size),
            'bytes': len(data),
            'url': f'data:{mime};base64,{base64.b64encode(data).decode("ascii")}',
        }


def main(folder):
    exts = {'.png', '.jpg', '.jpeg', '.webp'}
    files = sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in exts)
    frames = [encode_frame(p) for p in files]
    print(json.dumps(frames))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
