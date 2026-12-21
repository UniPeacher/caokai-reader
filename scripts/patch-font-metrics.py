#!/usr/bin/env python3
"""Patch the 9 built-in cursive subset fonts (WOFF2) for vertical-rl alignment and optical balance.

  1. Real `vhea` + `vmtx` tables: every glyph advances exactly 1.000em vertically and the
     vertical origin sits at 0.88em above the horizontal baseline (tsb = 0.88em - yMax),
     identical to LXGW WenKai.  Without vhea/vmtx Blink falls back to hhea vertical metrics
     (1.15–1.23em for hczp / bzfh / sgc), which shifted columns and made tap-to-reveal jump
     15–23%.  hhea + OS/2 ascent/descent are aligned to WenKai's ratios (hhea 0.928 / -0.256,
     OS/2 typo 0.88 / -0.12, win 1.032 / 0.285) so horizontal toggling never moves the baseline.
  2. Ink centring: CJK glyphs whose median ink centre is far from 0.5em horizontally (jf / yb:
     0.390em) are translated to 0.500em; every font is centred vertically at 0.355em above the
     baseline (matches WenKai, putting the ink 0.525em below the vertical cell top).
  3. Gentle per-axis scaling around the CJK ink median centre so small cursive glyphs read
     closer to LXGW WenKai without clipping: p95 width <= 0.94em, p95 height <= 0.98em,
     per-axis scale clamped to [1.0, 1.20] with at most 15% anisotropy (never shrinks).
  4. `p00.woff2` (ASCII + punctuation): every glyph gets a 1.000em vertical advance (matching
     WenKai's vmtx); full-width punctuation gets a 1.000em horizontal advance and its ink
     re-centred in the 1em cell (fixes hczp 0.16em / jf 1.256em advances).

Usage:
  uv run --with fonttools --with brotli python scripts/patch-font-metrics.py \
      --src ../work-fonts/subsets --out ../work-fonts/subsets-v2
"""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import sys
import time
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont, newTable

SLUGS = ["jf", "zdf", "hczp", "bzfh", "swm", "sgc", "yrz", "yb", "sgt"]

# Vertical origin / vhea target.  LXGW WenKai keeps every full-width glyph's top at
# yMax + tsb = 0.88em (its vertical origin sits 0.88em above the horizontal baseline),
# so setting vhea ascent = 0.88em / descent = -0.12em (sum = 1.00em) and
# tsb = 0.88em - yMax makes a 1em vertical cell span font-y in [-0.12em, +0.88em],
# exactly like WenKai.  (zdf / swm / sgt used 0.85em; aligning all 9 to 0.88em also
# fixes the 0.05em vertical offset those fonts had against Kai.)
VERTICAL_ORIGIN = 0.88
VHEA_ASCENT = VERTICAL_ORIGIN
VHEA_DESCENT = VERTICAL_ORIGIN - 1.0

# CJK ink median centre target.  Measured on LXGW WenKai: centreX = 0.5035em inside the
# 1em advance, centreY = 0.355em above the horizontal baseline (which with the 0.88em
# vertical origin puts the ink centre 0.525em below the vertical cell top).
TARGET_CENTER_X = 0.500
TARGET_CENTER_Y = 0.355

# Scaling caps (see module docstring): each axis is scaled independently so narrow fonts
# (jf / yb) gain width instead of only height, then clamped so p95 ink stays inside the cell.
MAX_SCALE = 1.20
WIDTH_P95_TARGET = 0.94
HEIGHT_P95_TARGET = 0.98
# Horizontal ink centring kicks in only when the font is visibly off-centre.
CENTER_X_TOLERANCE = 0.02
# Only adjust full-width punctuation whose horizontal advance deviates more than this.
PUNCT_ADVANCE_TOLERANCE = 0.02

PUNCT_RANGES = (
    (0x2000, 0x206F),  # general punctuation (— … ‘ ’ “ ”)
    (0x3000, 0x303F),  # CJK symbols & punctuation
    (0xFF00, 0xFFEF),  # full-width forms
)


def is_cjk(cp: int) -> bool:
    return (
        0x3400 <= cp <= 0x4DBF
        or 0x4E00 <= cp <= 0x9FFF
        or 0xF900 <= cp <= 0xFAFF
        or 0x20000 <= cp <= 0x2FFFF
    )


def is_fullwidth_punct(cp: int) -> bool:
    return any(lo <= cp <= hi for lo, hi in PUNCT_RANGES)


def percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    return s[min(len(s) - 1, max(0, int(len(s) * q)))]


def glyph_bounds(glyf, name: str):
    g = glyf[name]
    if g.numberOfContours == 0:
        return None
    if not hasattr(g, "xMin") or g.xMin is None:
        g.recalcBounds(glyf)
    return (g.xMin, g.yMin, g.xMax, g.yMax)


def transform_glyph(font, name: str, sx: float, sy: float, dx: float, dy: float) -> None:
    """Scale & translate a simple glyph's points in place (keeps flags, contours, encoding intact)."""
    glyf = font["glyf"]
    g = glyf[name]
    if g.numberOfContours == 0:
        return
    if g.isComposite():
        raise RuntimeError(f"unexpected composite glyph {name}")
    arr = g.coordinates._a
    for i in range(0, len(arr), 2):
        arr[i] = int(round(arr[i] * sx + dx))
        arr[i + 1] = int(round(arr[i + 1] * sy + dy))
    g.recalcBounds(glyf)


def build_vhea_vmtx(font, upm: int, adv_fn) -> None:
    """Replace vhea + vmtx: sensible vhea header, exact 1em vertical advances, 0.85em top origin.

    Blink's vertical layout uses the vmtx advanceHeight and places the glyph's vertical
    origin (top centre of the cell) at (hAdvance/2, yMax + tsb).  Setting tsb = asc - yMax
    therefore pins the 1em cell to font-y in [-0.15em, +0.85em], exactly like zdf / swm / sgt.
    """
    asc = round(VHEA_ASCENT * upm)
    desc = round(VHEA_DESCENT * upm)
    glyf = font["glyf"]
    order = font.getGlyphOrder()
    vmtx = newTable("vmtx")
    vmtx.metrics = {}
    tsb_min = 1 << 30
    bsb_min = 1 << 30
    ymax_ext = -(1 << 30)
    adv_max = 0
    for name in order:
        adv = adv_fn(name)
        b = glyph_bounds(glyf, name)
        if b is None:
            tsb = 0
            yMin = yMax = 0
        else:
            yMin, yMax = b[1], b[3]
            tsb = asc - yMax
        vmtx.metrics[name] = (adv, tsb)
        bsb = adv - tsb - (yMax - yMin)
        tsb_min = min(tsb_min, tsb)
        bsb_min = min(bsb_min, bsb)
        ymax_ext = max(ymax_ext, yMax + tsb)
        adv_max = max(adv_max, adv)
    font["vmtx"] = vmtx
    vhea = newTable("vhea")
    vhea.tableVersion = 0x00010000
    vhea.ascent = asc
    vhea.descent = desc
    vhea.lineGap = 0
    vhea.advanceHeightMax = adv_max
    vhea.minTopSideBearing = tsb_min
    vhea.minBottomSideBearing = bsb_min
    vhea.yMaxExtent = ymax_ext
    vhea.caretSlopeRise = 0
    vhea.caretSlopeRun = 1
    vhea.caretOffset = 0
    vhea.reserved1 = 0
    vhea.reserved2 = 0
    vhea.reserved3 = 0
    vhea.reserved4 = 0
    vhea.metricDataFormat = 0
    vhea.numberOfVMetrics = 1  # fontTools compresses equal trailing advances on compile
    font["vhea"] = vhea


def match_kai_horizontal_metrics(font, upm: int) -> None:
    """Match LXGW WenKai's horizontal metrics so toggling cursive <-> kai never moves the baseline.

    WenKai (upm 1000): hhea 928 / -256 / 0, OS/2 typo 880 / -120 / 0, win 1032 / 285.
    Chrome on Android WebView (FreeType) reads hhea; Chrome on Windows (DirectWrite) reads OS/2 win
    metrics, so both are aligned to WenKai's ratios.
    """
    hhea = font["hhea"]
    hhea.ascent = round(0.928 * upm)
    hhea.descent = -round(0.256 * upm)
    hhea.lineGap = 0
    os2 = font["OS/2"]
    os2.sTypoAscender = round(0.88 * upm)
    os2.sTypoDescender = -round(0.12 * upm)
    os2.sTypoLineGap = 0
    os2.usWinAscent = round(1.032 * upm)
    os2.usWinDescent = round(0.285 * upm)


def analyse_font_chunks(files: list[Path]):
    """Measure CJK ink bounds across all chunks of a slug (before patching)."""
    ws: list[float] = []
    hs: list[float] = []
    cxs: list[float] = []
    cys: list[float] = []
    upm = None
    for fn in files:
        f = TTFont(fn)
        upm = f["head"].unitsPerEm
        gs = f.getGlyphSet()
        cmap = f.getBestCmap() or {}
        for cp, g in cmap.items():
            if not is_cjk(cp):
                continue
            bp = BoundsPen(gs)
            try:
                gs[g].draw(bp)
            except Exception:
                continue
            if not bp.bounds:
                continue
            x0, y0, x1, y1 = bp.bounds
            ws.append((x1 - x0) / upm)
            hs.append((y1 - y0) / upm)
            cxs.append((x0 + x1) / 2 / upm)
            cys.append((y0 + y1) / 2 / upm)
        f.close()
    return upm, ws, hs, cxs, cys


def compute_plan(slug: str, files: list[Path]):
    upm, ws, hs, cxs, cys = analyse_font_chunks(files)
    w50, w95 = percentile(ws, 0.5), percentile(ws, 0.95)
    h50, h95 = percentile(hs, 0.5), percentile(hs, 0.95)
    # Per-axis scale to bring the p95 ink into the target envelope; never shrink (< 1.0).
    sx_raw = WIDTH_P95_TARGET / w95 if w95 else MAX_SCALE
    sy_raw = HEIGHT_P95_TARGET / h95 if h95 else MAX_SCALE
    # Limit anisotropy so strokes are not visibly stretched (ratio <= 1.15 in practice).
    sx_raw = min(sx_raw, sy_raw * 1.15)
    sy_raw = min(sy_raw, sx_raw * 1.15)
    # Round together to avoid a fractional sub-pixel stretch on one axis only.
    sx = max(1.0, min(MAX_SCALE, round(sx_raw * 1000) / 1000))
    sy = max(1.0, min(MAX_SCALE, round(sy_raw * 1000) / 1000))
    med_cx = percentile(cxs, 0.5)
    med_cy = percentile(cys, 0.5)
    shift_x = TARGET_CENTER_X - med_cx if abs(TARGET_CENTER_X - med_cx) > CENTER_X_TOLERANCE else 0.0
    shift_y = TARGET_CENTER_Y - med_cy
    return {
        "slug": slug,
        "upm": upm,
        "n": len(ws),
        "w50_in": w50, "w95_in": w95, "h50_in": h50, "h95_in": h95,
        "w50": w50 * sx, "w95": w95 * sx, "h50": h50 * sy, "h95": h95 * sy,
        "sx": sx, "sy": sy,
        "med_cx_in": med_cx, "med_cy_in": med_cy,
        "target_cy": TARGET_CENTER_Y,
        "shift_x_em": shift_x, "shift_y_em": shift_y,
    }


def patch_chunk(src: Path, dst: Path, plan: dict, is_p00: bool) -> dict:
    upm = plan["upm"]
    sx, sy = plan["sx"], plan["sy"]
    # CJK median ink centre maps onto (TARGET_CENTER_X, TARGET_CENTER_Y) in font units:
    #   x' = (x - med_cx * upm) * sx + TARGET_CENTER_X * upm
    #   y' = (y - med_cy * upm) * sy + TARGET_CENTER_Y * upm
    dx = (TARGET_CENTER_X - plan["med_cx_in"] * sx) * upm
    dy = (plan["target_cy"] - plan["med_cy_in"] * sy) * upm

    font = TTFont(src)
    glyf = font["glyf"]
    hmtx = font["hmtx"]
    cmap = font.getBestCmap() or {}
    order = font.getGlyphOrder()

    glyph_cp: dict[str, int] = {}
    for cp, g in cmap.items():
        glyph_cp.setdefault(g, cp)

    cjk_glyphs = {g for cp, g in cmap.items() if is_cjk(cp)}
    stats = {"transformed": 0, "punct_normalised": 0}

    for g in order:
        if g not in cjk_glyphs:
            continue
        if glyf[g].numberOfContours == 0:
            continue
        transform_glyph(font, g, sx, sy, dx, dy)
        adv, _ = hmtx.metrics[g]
        b = glyph_bounds(glyf, g)
        hmtx.metrics[g] = (adv, b[0] if b else 0)
        stats["transformed"] += 1

    if is_p00:
        # Full-width punctuation: 1em advance, ink centred in the cell.
        for g in order:
            if g in cjk_glyphs:
                continue
            cp = glyph_cp.get(g)
            if cp is None or not is_fullwidth_punct(cp):
                continue
            adv, _ = hmtx.metrics[g]
            if glyf[g].numberOfContours == 0:
                if abs(adv - upm) / upm > PUNCT_ADVANCE_TOLERANCE:
                    hmtx.metrics[g] = (upm, 0)
                    stats["punct_normalised"] += 1
                continue
            b = glyph_bounds(glyf, g)
            if b is None:
                continue
            x0, y0, x1, y1 = b
            gw = x1 - x0
            need_adv = abs(adv - upm) / upm > PUNCT_ADVANCE_TOLERANCE
            if not need_adv and gw <= upm * 0.96:
                continue
            ps = (upm * 0.94) / gw if gw > upm * 0.96 else 1.0
            px = upm / 2 - (x0 + x1) / 2 * ps
            transform_glyph(font, g, ps, ps, px, 0)
            b2 = glyph_bounds(glyf, g)
            hmtx.metrics[g] = (upm, b2[0] if b2 else 0)
            stats["punct_normalised"] += 1

    build_vhea_vmtx(font, upm, lambda _name: upm)
    match_kai_horizontal_metrics(font, upm)

    # refresh head bbox from glyf
    xmin = ymin = 1 << 30
    xmax = ymax = -(1 << 30)
    for g in order:
        b = glyph_bounds(glyf, g)
        if b is None:
            continue
        xmin = min(xmin, b[0]); ymin = min(ymin, b[1]); xmax = max(xmax, b[2]); ymax = max(ymax, b[3])
    if xmin <= xmax:
        font["head"].xMin, font["head"].yMin, font["head"].xMax, font["head"].yMax = xmin, ymin, xmax, ymax

    dst.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(dst)
    font.close()
    return stats


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="work-fonts/subsets", help="unpatched subsets dir (contains <slug>/p*.woff2 + font.css)")
    ap.add_argument("--out", default="work-fonts/subsets-v2", help="output dir")
    ap.add_argument("--slugs", default=",".join(SLUGS))
    ap.add_argument("--report", default="", help="optional JSON report path")
    args = ap.parse_args()

    src = Path(args.src).resolve()
    out = Path(args.out).resolve()
    if src == out:
        print("error: --src and --out must be different directories", file=sys.stderr)
        return 2
    if not (src / "jf" / "p01.woff2").exists():
        print(f"error: --src {src} does not look like the unpatched subsets dir (missing jf/p01.woff2)", file=sys.stderr)
        return 2
    slugs = [s.strip() for s in args.slugs.split(",") if s.strip()]
    out.mkdir(parents=True, exist_ok=True)

    report = {}
    for slug in slugs:
        t0 = time.time()
        sdir = src / slug
        odir = out / slug
        odir.mkdir(parents=True, exist_ok=True)
        files = sorted(sdir.glob("p*.woff2"))
        if not files:
            print(f"[skip] {slug}: no p*.woff2 in {sdir}", file=sys.stderr)
            continue
        # remove stale chunk files from a previous run so output stays in lockstep with input
        keep = {f.name for f in files}
        for stale in odir.glob("p*.woff2"):
            if stale.name not in keep:
                stale.unlink()
        plan = compute_plan(slug, files)
        total_in = total_out = 0
        punct = 0
        for fn in files:
            is_p00 = fn.name == "p00.woff2"
            dst = odir / fn.name
            st = patch_chunk(fn, dst, plan, is_p00)
            punct += st["punct_normalised"]
            total_in += fn.stat().st_size
            total_out += dst.stat().st_size
        shutil.copyfile(sdir / "font.css", odir / "font.css")
        plan["chunks"] = len(files)
        plan["bytes_in"] = total_in
        plan["bytes_out"] = total_out
        plan["punct_normalised"] = punct
        plan["seconds"] = round(time.time() - t0, 1)
        report[slug] = plan
        print(
            f"{slug}: chunks={len(files)} sx={plan['sx']:.3f} sy={plan['sy']:.3f} "
            f"shiftX={plan['shift_x_em']:+.3f}em shiftY={plan['shift_y_em']:+.3f}em "
            f"W50={plan['w50']:.3f} W95={plan['w95']:.3f} H50={plan['h50']:.3f} H95={plan['h95']:.3f} "
            f"punct={punct} bytes {total_in/1048576:.2f}->{total_out/1048576:.2f}MB ({plan['seconds']}s)",
            flush=True,
        )

    if args.report:
        Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
