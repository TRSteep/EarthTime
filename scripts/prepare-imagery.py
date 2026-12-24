"""Prepare reproducible offline imagery. Requires Pillow and KTX-Software 4.4.2.

Run from repository root after downloading the NASA source to .cache/imagery.
Raw 8K night/cloud originals remain in frontend/public/textures as build inputs;
Vite excludes that directory from the shipped application.
"""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import struct
from PIL import Image

Image.MAX_IMAGE_PIXELS = None  # Known NASA image: 21600 x 10800.
ROOT = Path(__file__).resolve().parent.parent
SOURCE_URL = "https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/july/world.200407.3x21600x10800.jpg"
source = ROOT / ".cache/imagery/nasa-bmng-200407-21600.jpg"
encoder = ROOT / ".tools/ktx/extracted/bin/toktx.exe"
output = ROOT / "frontend/public/imagery"
temp = ROOT / ".cache/imagery/encoding"
output.mkdir(parents=True, exist_ok=True)
temp.mkdir(parents=True, exist_ok=True)
image = Image.open(source).convert("RGB")
if image.size != (21600, 10800):
    raise ValueError("Unexpected NASA source dimensions")
source_sha = hashlib.sha256(source.read_bytes()).hexdigest()
if source_sha != "dea8b4dc8a4f93f5f8bce0c8c85a508a178e7901e9ed8e6bf86e6ce7ef6d61e2":
    raise ValueError("NASA source changed; review provenance before regenerating assets")
if (output / "manifest.json").exists():
    previous = json.loads((output / "manifest.json").read_text(encoding="utf-8"))
    if previous["sourceSHA256"] != source_sha:
        raise ValueError("Existing imagery was prepared from a different source")


def encode(name, picture, linear=False):
    target = output / (name + ".ktx2")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Generated PNG cache and KTX are invalidated together when changing inputs.
    png = temp / (name.replace("/", "-") + ".png")
    if target.exists() and struct.unpack_from("<II", target.read_bytes(), 20) != picture.size:
        raise ValueError(f"Remove and regenerate outdated dimensions: {target}")
    if not target.exists():
        picture.save(png)
        args = [str(encoder), "--t2", "--encode", "uastc", "--uastc_quality", "2",
                "--zcmp", "9", "--genmipmap", "--threads", "2",
                "--lower_left_maps_to_s0t0", "--assign_oetf", "linear" if linear else "srgb",
                str(target), str(png)]
        subprocess.run(args, check=True, capture_output=True)
    return {"path": name + ".ktx2", "bytes": target.stat().st_size,
            "sha256": hashlib.sha256(target.read_bytes()).hexdigest()}


image.resize((1024, 512), Image.Resampling.LANCZOS).save(output / "preview.jpg", quality=88)
assets = [encode("base", image.resize((4096, 2048), Image.Resampling.LANCZOS))]
for name, original, size, linear in [
    ("night", "earth-night-8k.jpg", (4096, 2048), False),
    ("clouds", "earth-clouds-8k.jpg", (2048, 1024), True),
]:
    with Image.open(ROOT / "frontend/public/textures" / original) as layer:
        assets.append(encode(name, layer.convert("RGB").resize(size, Image.Resampling.LANCZOS), linear))


def tile_with_gutter(world, x, y, size=1024, gutter=4):
    """Wrap longitude, clamp poles. Keep neighboring samples for filtering."""
    width, height = world.size
    edge = size + gutter * 2
    x0, y0 = x * size - gutter, y * size - gutter
    result = Image.new("RGB", (edge, edge))
    dx = 0
    while dx < edge:
        sx = (x0 + dx) % width
        count = min(edge - dx, width - sx)
        result.paste(world.crop((sx, max(0, y0), sx + count, min(height, y0 + edge))), (dx, max(0, -y0)))
        if y0 < 0:
            result.paste(world.crop((sx, 0, sx + count, 1)).resize((count, -y0)), (dx, 0))
        if y0 + edge > height:
            extra = y0 + edge - height
            result.paste(world.crop((sx, height - 1, sx + count, height)).resize((count, extra)), (dx, edge - extra))
        dx += count
    return result


levels = []
for level, width in [(1, 8192), (2, 16384)]:
    world = image.resize((width, width // 2), Image.Resampling.LANCZOS)
    columns, rows = width // 1024, width // 2048
    levels.append({"level": level, "width": width, "height": width // 2, "columns": columns, "rows": rows})
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        jobs = []
        for y in range(rows):
            for x in range(columns):
                jobs.append(pool.submit(encode, f"tiles/{level}/{x}-{y}", tile_with_gutter(world, x, y)))
                # Bound queued image memory as well as encoder concurrency.
                if len(jobs) >= 4:
                    assets.append(jobs.pop(0).result())
        assets.extend(job.result() for job in jobs)
    print(f"Prepared imagery level {level}: {columns} x {rows}", flush=True)

manifest = {"version": 1, "source": SOURCE_URL,
            "sourceSHA256": source_sha,
            "sourceWidth": 21600, "sourceHeight": 10800,
            "tileSize": 1024, "gutter": 4, "levels": levels,
            "encoding": "KTX2 UASTC quality 2, Zstd 9, mipmaps, lower-left origin; KTX-Software 4.4.2",
            "assets": assets}
(output / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
basis = ROOT / "frontend/node_modules/.pnpm/three@0.186.1/node_modules/three/examples/jsm/libs/basis"
destination = ROOT / "frontend/public/basis"
destination.mkdir(exist_ok=True)
for name in ["basis_transcoder.js", "basis_transcoder.wasm"]:
    shutil.copyfile(basis / name, destination / name)
print(f"Prepared {len(assets)} KTX2 assets, {sum(a['bytes'] for a in assets):,} bytes", flush=True)
