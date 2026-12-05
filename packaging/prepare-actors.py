import base64
import io
import json
import struct
import sys
from pathlib import Path

from PIL import Image


ACTORS = {'gojo': ('tripo_mesh_a4510b4c', 'Gojo_Idle'),
          'sukuna': ('tripo_mesh_48c4edcd', 'Sukuna_Idle')}


def read_glb(path):
    data = path.read_bytes()
    if struct.unpack_from('<4sII', data) != (b'glTF', 2, len(data)):
        raise ValueError(f'{path.name}: expected GLB 2.0')
    size, kind = struct.unpack_from('<I4s', data, 12)
    bin_size, bin_kind = struct.unpack_from('<I4s', data, 20 + size)
    if kind != b'JSON' or bin_kind != b'BIN\0' or 28 + size + bin_size != len(data):
        raise ValueError(f'{path.name}: invalid JSON or BIN chunk')
    return data, json.loads(data[20:20 + size]), data[28 + size:]


def pack_glb(model, binary):
    json_bytes = json.dumps(model, separators=(',', ':'), ensure_ascii=False).encode()
    json_bytes += b' ' * (-len(json_bytes) % 4)
    total = 28 + len(json_bytes) + len(binary)
    return (struct.pack('<4sIII4s', b'glTF', 2, total, len(json_bytes), b'JSON') + json_bytes
            + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


def prepare(data, model, binary):
    buffers = model['buffers']
    if (len(buffers) != 1 or 'uri' in buffers[0]
            or 'KHR_draco_mesh_compression' in model.get('extensionsUsed', [])):
        raise ValueError('Character models must use one internal, uncompressed buffer')
    views = model['bufferViews']
    replacements = {}
    images = []
    for image in model.get('images', []):
        if 'uri' in image or image.get('mimeType') != 'image/jpeg':
            raise ValueError('Character textures must be embedded JPEGs')
        index = image['bufferView']
        view = views[index]
        offset = view.get('byteOffset', 0)
        content = binary[offset:offset + view['byteLength']]
        with Image.open(io.BytesIO(content)) as texture:
            before = {'size': texture.size, 'bytes': len(content)}
            if max(texture.size) > 1024 or len(content) > 450_000:
                texture = texture.convert('RGB')
                texture.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
                compressed = io.BytesIO()
                texture.save(compressed, 'JPEG', quality=80, optimize=True)
                replacements[index] = compressed.getvalue()
            images.append({'before': before, 'after': {'size': texture.size,
                           'bytes': len(replacements.get(index, content))}})

    if replacements:
        compact = bytearray()
        end = 0
        for index, view in sorted(enumerate(views), key=lambda pair: pair[1].get('byteOffset', 0)):
            offset = view.get('byteOffset', 0)
            length = view['byteLength']
            if offset < end or offset + length > len(binary):
                raise ValueError('Overlapping or truncated GLB bufferView')
            compact.extend(b'\0' * (-len(compact) % 4))
            content = replacements.get(index, binary[offset:offset + length])
            view.update(byteOffset=len(compact), byteLength=len(content))
            compact.extend(content)
            end = offset + length
        compact.extend(b'\0' * (-len(compact) % 4))
        buffers[0]['byteLength'] = len(compact)
        result = pack_glb(model, bytes(compact))
    else:
        result = data
    return {'before': len(data), 'after': len(result), 'images': images,
            'base64': base64.b64encode(result).decode('ascii')}


def main(folder):
    actors = {}
    for path in sorted(folder.glob('*.glb')):
        data, model, binary = read_glb(path)
        meshes = {item.get('name') for item in model.get('meshes', [])}
        clips = {item.get('name') for item in model.get('animations', [])}
        for name, (mesh, idle) in ACTORS.items():
            if mesh in meshes or idle in clips:
                if name in actors:
                    raise ValueError(f'Duplicate character model for {name}')
                actors[name] = prepare(data, model, binary)
    if actors.keys() != ACTORS.keys():
        raise ValueError('Expected both Gojo and Sukuna model sources')
    print(json.dumps(actors, separators=(',', ':')))


if __name__ == '__main__':
    main(Path(sys.argv[1]))
