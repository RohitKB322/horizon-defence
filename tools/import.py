"""Put raw images in raw/ named <category>__<name>.png (optional same-name .json), then run:
   python tools/import.py
Needs: pip install pillow numpy scipy
"""
import json, shutil
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

CATS = {"jets","bombers","helicopters","drones","missiles","interceptors","launchers","radars"}
root = Path(__file__).resolve().parent.parent
raw, done = root / "raw", root / "raw" / "done"
done.mkdir(parents=True, exist_ok=True)

for f in sorted(raw.iterdir()):
    if f.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
        continue
    cat, _, name = f.stem.partition("__")
    if cat not in CATS or not name:
        print(f"SKIP {f.name}: name it like jets__f16.png"); continue
    a = np.array(Image.open(f).convert("RGBA"))
    r, g, b = (a[..., i].astype(int) for i in range(3))
    magenta = (r > 150) & (b > 150) & (g < 110) & (abs(r - b) < 100)
    if a[..., 3].min() == 255:  # no transparency yet
        if magenta[[0, 0, -1, -1], [0, -1, 0, -1]].sum() < 3:
            print(f"SKIP {f.name}: background is not magenta"); continue
        a[magenta, 3] = 0
        edge = ndimage.binary_dilation(magenta, iterations=2) & ~magenta
        spill = np.minimum(r, b) - g
        for i in (0, 2):  # remove pink fringe
            a[..., i] = np.where(edge & (spill > 0), a[..., i] - spill.clip(0), a[..., i])
    labels, n = ndimage.label(a[..., 3] > 20)
    if n == 0:
        print(f"SKIP {f.name}: image is empty"); continue
    sizes = np.bincount(labels.ravel()); sizes[0] = 0
    a[~np.isin(labels, np.flatnonzero(sizes > sizes.max() * 0.01)), 3] = 0  # drop specks and watermark
    img = Image.fromarray(a)
    img.thumbnail((1024, 1024), Image.LANCZOS)  # uniform resize keeps 0-1000 boxes valid
    out = root / "public" / "assets" / cat / name
    out.mkdir(parents=True, exist_ok=True)
    img.save(out / "10_body.png")
    cfg = f.with_suffix(".json")
    if cfg.exists():
        try:
            json.loads(cfg.read_text(encoding="utf-8"))
            shutil.copy(cfg, out / "config.json"); shutil.move(cfg, done / cfg.name)
        except ValueError:
            print(f"WARN {cfg.name}: invalid JSON, not copied")
    shutil.move(f, done / f.name)
    print(f"OK   {cat}/{name}")
