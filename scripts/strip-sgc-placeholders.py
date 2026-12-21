#!/usr/bin/env python3
"""Strip duplicated placeholder ("普" inside solid box) cmap mappings from sgc WOFF2 subsets.

caoshu-sgc.ttf maps 512 missing characters (e.g. 为/主/也/从/法/如/码/脚) to the exact same
7-contour placeholder outline. Removing them from cmap, font.css unicode-range, and
src/data/font-chunk-index.ts lets browsers fall back cleanly to LXGW WenKai instead of
rendering black/white placeholder boxes.
"""

from __future__ import annotations

import argparse
import re
from collections import Counter
from pathlib import Path

from fontTools.ttLib import TTFont


def glyph_sig(tt: TTFont, gname: str):
    g = tt["glyf"][gname]
    if g.numberOfContours == 0:
        return None
    if g.isComposite():
        return (
            "comp",
            tuple((c.glyphName, getattr(c, "x", 0), getattr(c, "y", 0)) for c in g.components),
        )
    return ("simple", g.numberOfContours, tuple(g.endPtsOfContours), tuple(g.coordinates))


def merge_ranges(cps: list[int]) -> list[tuple[int, int]]:
    if not cps:
        return []
    scps = sorted(set(cps))
    out: list[tuple[int, int]] = []
    start = prev = scps[0]
    for cp in scps[1:]:
        if cp == prev + 1:
            prev = cp
        else:
            out.append((start, prev))
            start = prev = cp
    out.append((start, prev))
    return out


def format_unicode_range(cps: list[int]) -> str:
    return ", ".join(
        f"U+{s:04X}" if s == e else f"U+{s:04X}-{e:04X}"
        for s, e in merge_ranges(cps)
    )


def base36(n: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    if n == 0:
        return "0"
    res = ""
    while n:
        n, r = divmod(n, 36)
        res = digits[r] + res
    return res


def encode_ranges(ranges: list[tuple[int, int]]) -> str:
    parts: list[str] = []
    prev = 0
    for start, end in sorted(ranges):
        length = end - start + 1
        parts.append(base36(start - prev) + (f"-{base36(length)}" if length > 1 else ""))
        prev = start
    return ",".join(parts)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True, help="input sgc subsets dir (subsets-v2/sgc)")
    ap.add_argument("--out", required=True, help="output sgc subsets dir (subsets-v3/sgc)")
    ap.add_argument("--chunk-index", default="", help="optional path to src/data/font-chunk-index.ts to update sgc")
    ap.add_argument("--min-dups", type=int, default=20, help="minimum identical glyph copies to treat as placeholder")
    args = ap.parse_args()

    src = Path(args.src).resolve()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)

    files = sorted(src.glob("p*.woff2"))
    if not files:
        raise SystemExit(f"no p*.woff2 in {src}")

    # Pass 1: locate placeholder glyph signature(s) across all chunks
    sig_counts: Counter = Counter()
    sig_cps: dict = {}
    for fp in files:
        tt = TTFont(fp)
        cmap = tt.getBestCmap() or {}
        for cp, gname in cmap.items():
            if not (0x4E00 <= cp <= 0x9FFF):
                continue
            sig = glyph_sig(tt, gname)
            if sig is None:
                continue
            sig_counts[sig] += 1
            sig_cps.setdefault(sig, []).append(cp)
        tt.close()

    bad_sigs = {sig for sig, cnt in sig_counts.items() if cnt >= args.min_dups}
    if not bad_sigs:
        raise SystemExit("no placeholder glyph signature found!")
    bad_cps = {cp for sig in bad_sigs for cp in sig_cps[sig]}
    print(f"Found {len(bad_sigs)} placeholder signature(s), stripping {len(bad_cps)} codepoints")
    sample = "".join(chr(c) for c in sorted(bad_cps)[:30])
    print(f"Sample stripped chars: {sample}")
    assert ord("普") not in bad_cps, "safety abort: U+666E 普 itself would be stripped!"

    # Pass 2: remove bad codepoints from every cmap subtable in each chunk
    css_rules: list[str] = []
    chunk_entries: list[tuple[str, str]] = []
    total_removed = 0
    total_kept = 0

    for fp in files:
        tt = TTFont(fp)
        orig_cmap = tt.getBestCmap() or {}
        removed_here = [cp for cp in orig_cmap if cp in bad_cps]
        kept_cps = sorted(cp for cp in orig_cmap if cp not in bad_cps)
        total_removed += len(removed_here)
        total_kept += len(kept_cps)

        if removed_here:
            for table in tt["cmap"].tables:
                if hasattr(table, "cmap") and isinstance(table.cmap, dict):
                    for cp in removed_here:
                        table.cmap.pop(cp, None)

        dst_fp = out / fp.name
        if kept_cps:
            tt.flavor = "woff2"
            tt.save(dst_fp)
            urange = format_unicode_range(kept_cps)
            css_rules.append(
                f"@font-face {{\n"
                f"  font-family: 'CaoShuSGC';\n"
                f"  font-style: normal;\n"
                f"  font-weight: 400;\n"
                f"  font-display: swap;\n"
                f"  src: url('./{fp.name}') format('woff2');\n"
                f"  unicode-range: {urange};\n"
                f"}}"
            )
            chunk_entries.append((fp.stem, encode_ranges(merge_ranges(kept_cps))))
        tt.close()
        if removed_here:
            print(f"  {fp.name}: removed {len(removed_here):3d}, kept {len(kept_cps):3d}")

    (out / "font.css").write_text("\n\n".join(css_rules) + "\n", encoding="utf-8")
    print(f"Total stripped: {total_removed}, kept: {total_kept}, chunks: {len(chunk_entries)}")

    if args.chunk_index:
        ci_path = Path(args.chunk_index)
        text = ci_path.read_text(encoding="utf-8")
        new_block = "  sgc: [\n" + "".join(
            f'    ["{name}", "{enc}"],\n' for name, enc in chunk_entries
        ) + "  ],"
        updated, count = re.subn(
            r"  sgc: \[\n.*?\n  \],",
            new_block,
            text,
            count=1,
            flags=re.DOTALL,
        )
        if count != 1:
            raise SystemExit(f"failed to locate sgc block in {ci_path} (count={count})")
        ci_path.write_text(updated, encoding="utf-8")
        print(f"Updated sgc block in {ci_path}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
