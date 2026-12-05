import base64
import io
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps, features


def victory_panel(path):
    # The hair crosses the panel divider. Keep that contour from the full page.
    with Image.open(path) as source:
        art = ImageOps.grayscale(source).crop((0, 1420, 1326, 1922))
    divider = 89
    hair = [
        (391, divider), (408, 75), (424, 63), (431, 60), (429, 72), (434, 76),
        (439, 63), (440, 53), (436, 48), (441, 46), (447, 53), (448, 64),
        (447, 73), (456, 69), (475, 52), (495, 39), (506, 34), (511, 36),
        (511, 42), (507, 50), (522, 36), (529, 29), (528, 24), (525, 21),
        (527, 16), (533, 17), (539, 24), (542, 37), (543, 49), (551, 44),
        (573, 34), (587, 26), (598, 25), (605, 26), (612, 31), (615, 27),
        (620, 16), (618, 10), (615, 4), (619, 0), (626, 3), (634, 7),
        (637, 13), (637, 34), (634, 47), (643, 43), (665, 32), (682, 25),
        (690, 23), (695, 25), (695, 33), (680, 43), (666, 56), (658, 69),
        (657, 80), (669, 80), (683, 76), (699, 72), (713, 71), (720, 76),
        (725, divider),
    ]
    mask = Image.new('L', art.size)
    draw = ImageDraw.Draw(mask)
    draw.rectangle((0, divider, art.width - 1, art.height - 1), fill=255)
    draw.polygon(hair, fill=255)
    art = Image.composite(art, Image.new('L', art.size, 255), mask)
    art.thumbnail((1440, art.height), Image.Resampling.LANCZOS)
    return art


def encode(art, quality=80):
    output = io.BytesIO()
    if features.check('webp'):
        art.save(output, format='WEBP', quality=quality, method=6)
        mime = 'image/webp'
    else:
        art.save(output, format='JPEG', quality=78, optimize=True)
        mime = 'image/jpeg'
    data = output.getvalue()
    return {
        'size': art.size,
        'bytes': len(data),
        'url': f'data:{mime};base64,{base64.b64encode(data).decode("ascii")}',
    }


def main(folder):
    victory = victory_panel(folder / '09_ch235_p019_full.jpg')
    with Image.open(folder / '08_gojo_defeat_ch236_spread_16x9.jpg') as source:
        defeat = ImageOps.fit(ImageOps.grayscale(source), (1280, 720), Image.Resampling.LANCZOS)
    with Image.open(folder / '10_sukuna_ch236.png') as source:
        height = 900 if features.check('webp') else 850
        size = (round(source.width * height / source.height), height)
        chapter = encode(ImageOps.grayscale(source).resize(size, Image.Resampling.LANCZOS), quality=82)
    if chapter['bytes'] > 100_000:
        raise ValueError('Chapter 236 left panel exceeds 100 KB')
    print(json.dumps({'victoryCG': encode(victory), 'defeatCG': encode(defeat), 'chapterSukunaCG': chapter}))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
