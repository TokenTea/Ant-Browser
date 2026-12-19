# -*- coding: utf-8 -*-
"""Shared rendering for the Ant Browser brand logo.

Master vector asset lives in ``ant_browser_logo.svg`` (1024x1024, transparent
canvas with circular white-backed three-blade mark). Runtime PNG/ICO generators scale
down from the rasterized master PNG (``build/appicon.png``) via Pillow.
"""
from __future__ import annotations

import base64
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

DESIGN_SIZE = 1024
SVG_MASTER_PATH = Path(__file__).with_name("ant_browser_logo.svg")
DEFAULT_MASTER_PNG = Path(__file__).resolve().parents[2] / "build" / "appicon.png"
# Outer bounds of the 896px circular mark (r=448 at 512,512) plus 2px AA guard inside 1024x1024.
MARK_CROP_BOX = (62, 62, 962, 962)

_BROWSER_CANDIDATES = (
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
)


def _find_headless_browser() -> str:
    for candidate in _BROWSER_CANDIDATES:
        if candidate.is_file():
            return str(candidate)
    for exe in ("msedge", "chrome", "chromium"):
        resolved = shutil.which(exe)
        if resolved:
            return resolved
    raise RuntimeError(
        "No Edge/Chrome binary found to rasterize SVG master; install Edge/Chrome or provide build/appicon.png."
    )


def _assert_transparent_corners(image: Image.Image, label: str) -> None:
    width, height = image.size
    corners = ((0, 0), (width - 1, 0), (0, height - 1), (width - 1, height - 1))
    alphas = {pos: image.getpixel(pos)[3] for pos in corners}
    if any(alpha != 0 for alpha in alphas.values()):
        raise RuntimeError(f"{label} corners are not transparent: {alphas}")


def rasterize_svg_master(
    svg_path: Path = SVG_MASTER_PATH,
    size: int = DESIGN_SIZE,
) -> Image.Image:
    """Rasterize the 1024x1024 SVG master with transparent corners using headless Edge/Chrome."""
    if not svg_path.is_file():
        raise FileNotFoundError(f"SVG master not found: {svg_path}")

    browser = _find_headless_browser()
    svg_b64 = base64.b64encode(svg_path.read_bytes()).decode("ascii")
    tmp_dir = Path(tempfile.mkdtemp(prefix="ant-logo-raster-"))
    try:
        user_data_dir = tmp_dir / "profile"
        user_data_dir.mkdir(parents=True, exist_ok=True)
        html_path = tmp_dir / "render.html"
        shot_path = tmp_dir / "shot.png"

        html = (
            "<!DOCTYPE html><html><head><meta charset='utf-8'><style>"
            "html,body{margin:0;padding:0;width:1024px;height:1024px;background:transparent;overflow:hidden;}"
            "img{display:block;width:1024px;height:1024px;}"
            f"</style></head><body><img src='data:image/svg+xml;base64,{svg_b64}'/></body></html>"
        )
        html_path.write_text(html, encoding="utf-8")

        subprocess.run(
            [
                browser,
                "--headless=new",
                "--disable-gpu",
                "--no-first-run",
                "--no-default-browser-check",
                "--hide-scrollbars",
                "--default-background-color=00000000",
                "--force-device-scale-factor=2",
                "--window-size=1024,1024",
                "--virtual-time-budget=2000",
                f"--user-data-dir={user_data_dir}",
                f"--screenshot={shot_path}",
                html_path.resolve().as_uri(),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if not shot_path.is_file():
            raise RuntimeError(f"Headless browser did not produce screenshot: {shot_path}")

        with Image.open(shot_path) as raw:
            supersampled = raw.convert("RGBA").copy()
        _assert_transparent_corners(supersampled, "supersampled SVG screenshot")

        if supersampled.size != (size, size):
            result = supersampled.resize((size, size), Image.Resampling.LANCZOS)
        else:
            result = supersampled
        _assert_transparent_corners(result, "resized master PNG")
        return result
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def render_logo(
    size: int = 128,
    *,
    tight: bool = False,
    master: Image.Image | None = None,
) -> Image.Image:
    """Render the Ant Browser logo at ``size``x``size`` RGBA."""
    if master is None:
        if DEFAULT_MASTER_PNG.is_file():
            with Image.open(DEFAULT_MASTER_PNG) as cached:
                source = cached.convert("RGBA").copy()
        else:
            source = rasterize_svg_master(SVG_MASTER_PATH, DESIGN_SIZE)
    else:
        source = master.convert("RGBA")

    if tight:
        width, height = source.size
        crop_box = (
            round(MARK_CROP_BOX[0] * width / DESIGN_SIZE),
            round(MARK_CROP_BOX[1] * height / DESIGN_SIZE),
            round(MARK_CROP_BOX[2] * width / DESIGN_SIZE),
            round(MARK_CROP_BOX[3] * height / DESIGN_SIZE),
        )
        source = source.crop(crop_box)

    if source.size != (size, size):
        source = source.resize((size, size), Image.Resampling.LANCZOS)
    return source


if __name__ == "__main__":
    img = rasterize_svg_master(SVG_MASTER_PATH, DESIGN_SIZE)
    DEFAULT_MASTER_PNG.parent.mkdir(parents=True, exist_ok=True)
    img.save(DEFAULT_MASTER_PNG, format="PNG", optimize=True)
    print(f"wrote {DEFAULT_MASTER_PNG}: {img.size}, mode={img.mode}")
