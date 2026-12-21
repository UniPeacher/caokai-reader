#!/usr/bin/env python3
"""Build WOFF2 unicode-range subsets, preview specimen fonts, and font-meta.json."""

from __future__ import annotations

import html
import io
import json
import logging
import re
import time
import zipfile
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.subset import Options, Subsetter, save_font
from fontTools.ttLib import TTFont

logging.getLogger("fontTools.subset").setLevel(logging.ERROR)

ROOT = Path(__file__).resolve().parent.parent
FONTS_DIR = ROOT / "public" / "fonts"
BOOKS_DIR = ROOT / "public" / "books"
OUT_DIR = FONTS_DIR / "subsets"
PREVIEWS_DIR = OUT_DIR / "previews"

FONTS = [
    ("jf", "caoshu-jf.ttf", "CaoShuJF"),
    ("zdf", "caoshu-zdf.ttf", "CaoShuZDF"),
    ("hczp", "caoshu-hczp.ttf", "CaoShuHCZP"),
    ("bzfh", "caoshu-bzfh.ttf", "CaoShuBZFH"),
    ("swm", "caoshu-swm.ttf", "CaoShuSWM"),
    ("sgc", "caoshu-sgc.ttf", "CaoShuSGC"),
    ("yrz", "caoshu-yrz.ttf", "CaoShuYRZ"),
    ("yb", "caoshu-yb.ttf", "CaoShuYB"),
    ("sgt", "caoshu-sgt.ttf", "CaoShuSGT"),
    ("zhuan", "zhuan-yishanbei.ttf", "YiShanBeiZhuan"),
]

PREVIEW_TEXT = "永和九年行云流水草书风骨简入繁出周东芬草书汉呈张平标准符号汉仪孙万民孙过庭于右任原版书谱峄山碑篆体"
REF_CHARS = "永国天地山水人中文字风月"

P00_RANGES = [
    (0x0020, 0x007E),
    (0x2000, 0x206F),
    (0x3000, 0x303F),
    (0xFF00, 0xFFEF),
]

STYLE_SCRIPT_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")


def is_p00_cp(cp: int) -> bool:
    return any(lo <= cp <= hi for lo, hi in P00_RANGES)


def extract_book_char_freq() -> Counter[int]:
    """Count character frequencies across all HTML/XHTML files in public/books/*.epub."""
    freq: Counter[int] = Counter()
    epub_files = sorted(BOOKS_DIR.glob("*.epub"))
    for epub_path in epub_files:
        with zipfile.ZipFile(epub_path, "r") as zf:
            for name in zf.namelist():
                lower = name.lower()
                if not (lower.endswith(".xhtml") or lower.endswith(".html") or lower.endswith(".htm")):
                    continue
                raw = zf.read(name).decode("utf-8", errors="replace")
                cleaned = STYLE_SCRIPT_RE.sub(" ", raw)
                cleaned = TAG_RE.sub(" ", cleaned)
                cleaned = html.unescape(cleaned)
                for ch in cleaned:
                    cp = ord(ch)
                    if cp >= 0x20:
                        freq[cp] += 1
    return freq


def merge_ranges(cps: list[int]) -> list[list[int]]:
    """Merge sorted/unsorted codepoints into compact [start, end] inclusive pairs."""
    if not cps:
        return []
    scps = sorted(set(cps))
    ranges: list[list[int]] = []
    start = prev = scps[0]
    for cp in scps[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            ranges.append([start, prev])
            start = prev = cp
    ranges.append([start, prev])
    return ranges


def format_unicode_range(cps: list[int]) -> str:
    """Format codepoints into compact CSS unicode-range string."""
    parts = []
    for start, end in merge_ranges(cps):
        if start == end:
            parts.append(f"U+{start:04X}")
        else:
            parts.append(f"U+{start:04X}-{end:04X}")
    return ", ".join(parts)


def subset_to_woff2_bytes(ttf_bytes: bytes, cps: list[int], extra_text: str = "") -> bytes:
    """Subset font bytes to target codepoints and return WOFF2 bytes."""
    last_err: Exception | None = None
    for features in (["*"], []):
        try:
            tt = TTFont(io.BytesIO(ttf_bytes))
            opts = Options(
                flavor="woff2",
                hinting=False,
                notdef_outline=True,
                layout_features=features,
            )
            subsetter = Subsetter(options=opts)
            subsetter.populate(unicodes=cps, text=extra_text)
            subsetter.subset(tt)
            out = io.BytesIO()
            save_font(tt, out, opts)
            data = out.getvalue()
            if len(data) > 0 and data[:4] == b"wOF2":
                return data
            raise RuntimeError(f"Invalid WOFF2 output (len={len(data)})")
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"Subsetting failed: {last_err}") from last_err


def measure_font_metrics(tt: TTFont, cmap: dict[int, str], slug: str) -> tuple[float, str | None]:
    """Measure reference glyph bounds -> (opticalScale, extra_css_overrides)."""
    upm = tt["head"].unitsPerEm
    gset = tt.getGlyphSet()
    heights: list[float] = []
    ymins: list[float] = []
    ymaxs: list[float] = []
    for ch in REF_CHARS:
        gname = cmap.get(ord(ch))
        if gname and gname in gset:
            pen = BoundsPen(gset)
            gset[gname].draw(pen)
            if pen.bounds:
                _, y_min, _, y_max = pen.bounds
                ymins.append(y_min / upm)
                ymaxs.append(y_max / upm)
                heights.append((y_max - y_min) / upm)

    avg_h = (sum(heights) / len(heights)) if heights else 0.74
    optical_scale = round(min(1.14, max(0.88, 0.74 / avg_h)), 3)

    if slug == "zhuan":
        return optical_scale, "  ascent-override: 84%;\n  descent-override: 31%;\n"

    # For cursive fonts, only override if declared hhea metrics would clearly clip reference bounds
    hhea = tt["hhea"]
    decl_asc = hhea.ascent / upm
    decl_desc = hhea.descent / upm  # negative
    min_y = min(ymins) if ymins else decl_desc
    max_y = max(ymaxs) if ymaxs else decl_asc

    if max_y - decl_asc > 0.12 or decl_desc - min_y > 0.12:
        asc_pct = min(130, max(75, round(max(decl_asc, max_y + 0.06) * 100)))
        desc_pct = min(60, max(15, round(max(-decl_desc, -min_y + 0.06) * 100)))
        return optical_scale, f"  ascent-override: {asc_pct}%;\n  descent-override: {desc_pct}%;\n"

    return optical_scale, None


def chunk_list(items: list[int], size: int) -> list[list[int]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


def process_one_font(task: tuple[str, str, str, dict[int, int]]) -> dict:
    slug, filename, family, freq_dict = task
    t0 = time.time()
    src_path = FONTS_DIR / filename
    ttf_bytes = src_path.read_bytes()
    orig_bytes = len(ttf_bytes)

    tt = TTFont(io.BytesIO(ttf_bytes))
    cmap = tt.getBestCmap() or {}
    all_cps = sorted(cmap.keys())
    total_glyphs = len(all_cps)

    optical_scale, metric_overrides = measure_font_metrics(tt, cmap, slug)

    p00_cps = [cp for cp in all_cps if is_p00_cp(cp)]
    remaining_all = [cp for cp in all_cps if not is_p00_cp(cp)]

    book_cps = sorted(
        (cp for cp in remaining_all if freq_dict.get(cp, 0) > 0),
        key=lambda cp: (-freq_dict[cp], cp),
    )
    book_cp_set = set(book_cps)
    tail_cps = [cp for cp in remaining_all if cp not in book_cp_set]

    bytes_per_glyph = orig_bytes / max(1, total_glyphs)
    if bytes_per_glyph > 950:
        freq_chunk_size = 160
        tail_chunk_size = 220
    elif bytes_per_glyph > 600:
        freq_chunk_size = 180
        tail_chunk_size = 240
    else:
        freq_chunk_size = 210
        tail_chunk_size = 270

    chunks: list[list[int]] = []
    if p00_cps:
        chunks.append(p00_cps)
    chunks.extend(chunk_list(book_cps, freq_chunk_size))
    chunks.extend(chunk_list(tail_cps, tail_chunk_size))

    union_cps = set()
    for ch_cps in chunks:
        union_cps.update(ch_cps)
    assert sum(len(c) for c in chunks) == total_glyphs, f"{slug}: duplicate codepoints in chunks"
    assert union_cps == set(all_cps), f"{slug}: codepoint mismatch"

    font_out_dir = OUT_DIR / slug
    font_out_dir.mkdir(parents=True, exist_ok=True)
    for old_woff2 in font_out_dir.glob("*.woff2"):
        old_woff2.unlink()

    css_rules: list[str] = []
    total_woff2_bytes = 0

    for idx, ch_cps in enumerate(chunks):
        chunk_name = f"p{idx:02d}.woff2"
        woff2_data = subset_to_woff2_bytes(ttf_bytes, ch_cps)
        out_file = font_out_dir / chunk_name
        out_file.write_bytes(woff2_data)
        total_woff2_bytes += len(woff2_data)

        urange = format_unicode_range(ch_cps)
        override_block = metric_overrides or ""
        css_rules.append(
            f"@font-face {{\n"
            f"  font-family: '{family}';\n"
            f"  font-style: normal;\n"
            f"  font-weight: 400;\n"
            f"  font-display: swap;\n"
            f"{override_block}"
            f"  src: url('./{chunk_name}') format('woff2');\n"
            f"  unicode-range: {urange};\n"
            f"}}\n"
        )

    (font_out_dir / "font.css").write_text("\n".join(css_rules), encoding="utf-8")

    PREVIEWS_DIR.mkdir(parents=True, exist_ok=True)
    preview_cps = sorted({ord(ch) for ch in PREVIEW_TEXT if ord(ch) in cmap})
    preview_woff2 = subset_to_woff2_bytes(ttf_bytes, preview_cps)
    (PREVIEWS_DIR / f"{slug}.woff2").write_bytes(preview_woff2)

    elapsed = time.time() - t0
    avg_chunk_bytes = round(total_woff2_bytes / len(chunks)) if chunks else 0
    print(
        f"[{slug}] {total_glyphs} glyphs -> {len(chunks)} chunks | "
        f"orig={orig_bytes/1024/1024:.2f}MB woff2={total_woff2_bytes/1024:.1f}KB "
        f"avg={avg_chunk_bytes/1024:.1f}KB preview={len(preview_woff2)/1024:.1f}KB "
        f"scale={optical_scale} ({elapsed:.1f}s)",
        flush=True,
    )

    return {
        "slug": slug,
        "family": family,
        "totalGlyphs": total_glyphs,
        "chunkCount": len(chunks),
        "totalWoff2Bytes": total_woff2_bytes,
        "origTtfBytes": orig_bytes,
        "avgChunkBytes": avg_chunk_bytes,
        "opticalScale": optical_scale,
        "ranges": merge_ranges(all_cps),
        "_previewBytes": len(preview_woff2),
        "_metricOverrides": metric_overrides,
    }


def main() -> None:
    t_start = time.time()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    PREVIEWS_DIR.mkdir(parents=True, exist_ok=True)

    print("Extracting character frequencies from EPUB books...", flush=True)
    freq = extract_book_char_freq()
    freq_dict = dict(freq)
    print(f"Extracted {len(freq_dict)} unique codepoints ({sum(freq_dict.values())} total chars).", flush=True)

    tasks = [(slug, fn, fam, freq_dict) for slug, fn, fam in FONTS]
    results: list[dict] = []
    with ProcessPoolExecutor(max_workers=2) as pool:
        for res in pool.map(process_one_font, tasks):
            results.append(res)

    preview_css_parts: list[str] = []
    meta_out: dict[str, dict] = {}
    for res in results:
        slug = res["slug"]
        family = res["family"]
        override_block = res.pop("_metricOverrides") or ""
        res.pop("_previewBytes")
        meta_out[slug] = res
        preview_css_parts.append(
            f"@font-face {{\n"
            f"  font-family: 'Preview-{family}';\n"
            f"  font-style: normal;\n"
            f"  font-weight: 400;\n"
            f"  font-display: swap;\n"
            f"{override_block}"
            f"  src: url('./previews/{slug}.woff2') format('woff2');\n"
            f"}}\n"
        )

    (OUT_DIR / "previews.css").write_text("\n".join(preview_css_parts), encoding="utf-8")
    (OUT_DIR / "font-meta.json").write_text(
        json.dumps(meta_out, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    print(f"Done in {time.time() - t_start:.1f}s.", flush=True)


if __name__ == "__main__":
    main()