#!/usr/bin/env python3
"""Synthetic self-test for Gemini watermark alpha-map assets.

No external dependencies. This validates that the bundled alpha maps can remove
watermarks from controlled images with reverse alpha blending.
"""

from __future__ import annotations

import math
import random
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "src" / "assets"


def paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def read_png_rgb(path: Path) -> tuple[int, int, bytes]:
    raw = path.read_bytes()
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Not a PNG: {path}")

    pos = 8
    width = height = color_type = bit_depth = None
    palette = None
    compressed = []

    while pos < len(raw):
        length = struct.unpack(">I", raw[pos : pos + 4])[0]
        ctype = raw[pos + 4 : pos + 8]
        data = raw[pos + 8 : pos + 8 + length]
        pos += 12 + length

        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", data[:10])
            if bit_depth != 8 or color_type not in (0, 2, 3, 6):
                raise ValueError(f"Unsupported PNG format: {path}")
        elif ctype == b"PLTE":
            palette = [tuple(data[i : i + 3]) for i in range(0, len(data), 3)]
        elif ctype == b"IDAT":
            compressed.append(data)
        elif ctype == b"IEND":
            break

    assert width is not None and height is not None and color_type is not None
    channels = {0: 1, 2: 3, 3: 1, 6: 4}[color_type]
    bpp = channels
    stride = width * channels
    inflated = zlib.decompress(b"".join(compressed))
    out = bytearray(height * stride)
    src = 0

    for y in range(height):
        filter_type = inflated[src]
        src += 1
        row = bytearray(inflated[src : src + stride])
        src += stride
        prev = out[(y - 1) * stride : y * stride] if y else bytearray(stride)

        for x in range(stride):
            left = row[x - bpp] if x >= bpp else 0
            up = prev[x]
            up_left = prev[x - bpp] if x >= bpp else 0
            if filter_type == 1:
                row[x] = (row[x] + left) & 255
            elif filter_type == 2:
                row[x] = (row[x] + up) & 255
            elif filter_type == 3:
                row[x] = (row[x] + ((left + up) >> 1)) & 255
            elif filter_type == 4:
                row[x] = (row[x] + paeth(left, up, up_left)) & 255
            elif filter_type != 0:
                raise ValueError(f"Unsupported PNG filter {filter_type}: {path}")

        out[y * stride : (y + 1) * stride] = row

    rgb = bytearray(width * height * 3)
    for i in range(width * height):
        if color_type == 0:
            v = out[i]
            rgb[i * 3 : i * 3 + 3] = bytes((v, v, v))
        elif color_type == 3:
            if palette is None:
                raise ValueError(f"Missing PNG palette: {path}")
            rgb[i * 3 : i * 3 + 3] = bytes(palette[out[i]])
        else:
            src_i = i * channels
            rgb[i * 3 : i * 3 + 3] = out[src_i : src_i + 3]
    return width, height, bytes(rgb)


def alpha_from_png(path: Path) -> tuple[int, list[float]]:
    w, h, rgb = read_png_rgb(path)
    if w != h:
        raise ValueError(f"Alpha template must be square: {path}")
    alpha = [max(rgb[i], rgb[i + 1], rgb[i + 2]) / 255.0 for i in range(0, len(rgb), 3)]
    return w, alpha


def alpha_from_float_bin(path: Path, size: int) -> tuple[int, list[float]]:
    raw = path.read_bytes()
    vals = list(struct.unpack("<" + "f" * (size * size), raw))
    return size, vals


def make_background(width: int, height: int) -> bytearray:
    rng = random.Random(width * 1009 + height)
    data = bytearray(width * height * 3)
    for y in range(height):
        for x in range(width):
            i = (y * width + x) * 3
            wave = int(18 * math.sin(x / 17.0) + 14 * math.cos(y / 23.0))
            data[i] = (37 + x * 73 // max(1, width) + wave + rng.randrange(0, 13)) & 255
            data[i + 1] = (62 + y * 95 // max(1, height) + wave + rng.randrange(0, 13)) & 255
            data[i + 2] = (96 + (x + y) * 57 // max(1, width + height) + wave + rng.randrange(0, 13)) & 255
    return data


def apply_watermark(data: bytearray, width: int, x0: int, y0: int, size: int, alpha: list[float], noisy: bool = False) -> bytearray:
    rng = random.Random(width + size + x0 + y0)
    out = bytearray(data)
    for row in range(size):
        for col in range(size):
            a = alpha[row * size + col]
            if a <= 3 / 255:
                continue
            i = ((y0 + row) * width + x0 + col) * 3
            for c in range(3):
                v = round(a * 255 + (1 - a) * out[i + c])
                if noisy:
                    v = max(0, min(255, v + rng.randrange(-2, 3)))
                out[i + c] = v
    return out


def remove_watermark(data: bytearray, width: int, x0: int, y0: int, size: int, alpha: list[float]) -> bytearray:
    out = bytearray(data)
    for row in range(size):
        for col in range(size):
            a = alpha[row * size + col]
            signal = max(0.0, a - 3 / 255)
            if signal < 0.0035:
                continue
            a = min(a, 0.985)
            inv = 1 - a
            i = ((y0 + row) * width + x0 + col) * 3
            for c in range(3):
                out[i + c] = max(0, min(255, round((out[i + c] - a * 255) / inv)))
    return out


def patch_metrics(expected: bytearray, actual: bytearray, width: int, x0: int, y0: int, size: int, alpha: list[float]) -> tuple[float, int]:
    total = 0
    count = 0
    max_err = 0
    for row in range(size):
        for col in range(size):
            if alpha[row * size + col] < 0.01:
                continue
            i = ((y0 + row) * width + x0 + col) * 3
            for c in range(3):
                err = abs(expected[i + c] - actual[i + c])
                total += err
                count += 1
                max_err = max(max_err, err)
    return total / max(1, count), max_err


def run_case(name: str, width: int, height: int, margin: int, template: tuple[int, list[float]], noisy: bool = False) -> tuple[str, float, int, bool]:
    size, alpha = template
    x0 = width - margin - size
    y0 = height - margin - size
    original = make_background(width, height)
    watermarked = apply_watermark(original, width, x0, y0, size, alpha, noisy=noisy)
    cleaned = remove_watermark(watermarked, width, x0, y0, size, alpha)
    mae, max_err = patch_metrics(original, cleaned, width, x0, y0, size, alpha)
    threshold = 1.2 if not noisy else 10.0
    return name, mae, max_err, mae <= threshold


def main() -> int:
    templates = {
        "48": alpha_from_png(ASSETS / "bg_48.png"),
        "96": alpha_from_png(ASSETS / "bg_96.png"),
        "36v2": alpha_from_float_bin(ASSETS / "bg_36_v2.bin", 36),
        "96new": alpha_from_png(ASSETS / "bg_96_20260520.png"),
    }

    cases = [
        ("standard-48", 768, 768, 32, templates["48"], False),
        ("standard-96", 1536, 1536, 64, templates["96"], False),
        ("v2-36-large-margin", 1024, 1024, 96, templates["36v2"], False),
        ("new-96-large-margin", 2816, 1536, 192, templates["96new"], False),
        ("compressed-48-sim", 768, 768, 32, templates["48"], True),
    ]

    failed = False
    for case in cases:
        name, mae, max_err, ok = run_case(*case)
        status = "PASS" if ok else "FAIL"
        print(f"{status} {name}: patch MAE={mae:.3f}, max={max_err}")
        failed = failed or not ok

    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
