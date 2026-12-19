# -*- coding: utf-8 -*-
"""Generate the Ant Browser tray icon (multi-size ICO, PNG-compressed frames).

Design: scales the brand app icon cleanly to standard Windows tray sizes.
Usage:
    python scripts/icons/gen_tray_icon.py [--out PATH] [--preview DIR] [--sizes 16,20,24,32,40,48,64]
"""
import argparse
from pathlib import Path

from ant_logo import render_logo
from gen_app_icon import build_ico


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="backend/internal/tray/icon.ico")
    ap.add_argument("--preview", default=None, help="dir to write per-size PNG previews")
    ap.add_argument("--sizes", default="16,20,24,32,40,48,64")
    args = ap.parse_args()

    sizes = [int(x) for x in args.sizes.split(",")]
    frames = [render_logo(s, tight=True) for s in sizes]
    if args.preview:
        preview_dir = Path(args.preview)
        preview_dir.mkdir(parents=True, exist_ok=True)
        for s, im in zip(sizes, frames):
            im.save(preview_dir / f"tray_{s}.png")
    data = build_ico(frames)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    print(f"wrote {out}: {len(data)} bytes, sizes={sizes}")


if __name__ == "__main__":
    main()
