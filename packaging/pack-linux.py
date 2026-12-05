import argparse
import hashlib
import io
import tarfile
import zipfile
from pathlib import Path, PurePosixPath
from uuid import uuid4


BASE = PurePosixPath("新宿决战")
APP = BASE / "resources" / "app"
PACKAGING = Path(__file__).resolve().parent
PROJECT = PACKAGING.parent


def add_bytes(archive, name, data, mode=0o644):
    info = tarfile.TarInfo(str(name))
    info.size = len(data)
    info.mode = mode
    archive.addfile(info, io.BytesIO(data))


def verify_runtime(source, checksums):
    expected = {}
    for line in checksums.read_text().splitlines():
        if line:
            digest, name = line.split(maxsplit=1)
            expected[name.removeprefix("*")] = digest
    with source.open("rb") as reader:
        actual = hashlib.file_digest(reader, "sha256").hexdigest()
    if actual != expected.get(source.name):
        raise ValueError(f"Electron archive checksum mismatch for {source.name}")


def pack(source, checksums, output):
    verify_runtime(source, checksums)
    if output.exists():
        raise FileExistsError(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    partial = output.with_name(f"{output.name}.{uuid4().hex}.partial")
    try:
        with zipfile.ZipFile(source) as vendor, tarfile.open(partial, "x:gz", compresslevel=5) as archive:
            exe = vendor.getinfo("electron")
            with vendor.open(exe) as reader:
                if not reader.read(5).startswith(b"\x7fELF\x02"):
                    raise ValueError("Expected a 64-bit Linux Electron executable")
            for member in vendor.infolist():
                relative = PurePosixPath(member.filename)
                if relative.is_absolute() or ".." in relative.parts:
                    raise ValueError(f"Invalid Electron archive entry {relative}")
                info = tarfile.TarInfo(str(BASE / relative))
                if member.is_dir():
                    info.type = tarfile.DIRTYPE
                    info.mode = 0o755
                    archive.addfile(info)
                    continue
                info.mode = (member.external_attr >> 16) & 0o777 or 0o644
                if relative.name in {"electron", "chrome-sandbox", "chrome_crashpad_handler"}:
                    info.mode |= 0o111
                info.size = member.file_size
                with vendor.open(member) as reader:
                    archive.addfile(info, reader)
            for name in ("main.cjs", "preload.cjs", "package.json"):
                add_bytes(archive, APP / name, (PACKAGING / name).read_bytes())
            for file in sorted((PROJECT / "dist").rglob("*")):
                if file.is_file():
                    add_bytes(archive, APP / file.relative_to(PROJECT).as_posix(), file.read_bytes())
            script = (PACKAGING / "start-game.sh").read_text().encode()
            add_bytes(archive, BASE / "start-game.sh", script, 0o755)
            add_bytes(archive, BASE / "开始前.txt", (PACKAGING / "开始前-Fedora.txt").read_bytes())
            add_bytes(archive, BASE / "LICENSE-Three.js.txt", (PROJECT / "node_modules/three/LICENSE").read_bytes())
        partial.rename(output)
    finally:
        partial.unlink(missing_ok=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("runtime", type=Path)
    parser.add_argument("checksums", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    pack(args.runtime, args.checksums, args.output)
    print(f"{args.output} ({args.output.stat().st_size:,} bytes)")
