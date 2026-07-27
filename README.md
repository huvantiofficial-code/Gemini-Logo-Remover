# Gemini Logo & Watermark Remover

A browser-based tool for removing the visible Gemini sparkle logo/watermark from images with reverse alpha blending.

## Current feature set

- Correct UI name: **Gemini Logo & Watermark Remover**
- Focused remover workflow with no Add/Remove confusion
- Clean responsive interface for desktop, tablet, and mobile
- Local Work Sans font with no runtime font request
- Light and dark theme toggle
- Compare / Before / After preview with draggable slider
- Standard and deep Gemini logo detection
- Force 36px / 48px / 96px recovery modes for difficult images
- Added Gemini V2 36px alpha template and newer 96px large-margin template
- Cleanup modes: Soft, Balanced, Strong, Off
- Optional output enhancement: Crisp or Smooth
- Export as Auto, PNG, JPG, WebP, or high-quality single-image PDF
- Auto export picks the smallest browser-supported raster format
- Rename output file before download
- Resize output to Original, 75%, 50%, or 25%
- Quality control for JPG, WebP, and PDF
- Target-size optimization for 300 KB, 500 KB, 1 MB, and 2 MB downloads
- Built-in CSP meta policy and no external runtime dependencies
- Dependency-free synthetic self-test script

## Detection and restoration

Gemini's visible logo watermark is applied with alpha compositing:

```text
watermarked = alpha × 255 + (1 − alpha) × original
```

The remover uses the captured Gemini alpha maps in `src/assets/bg_48.png` and `src/assets/bg_96.png`, detects the likely logo position, then reverses the formula:

```text
original = (watermarked − alpha × 255) / (1 − alpha)
```

The advanced detector combines known Gemini geometry with local anchor search and an optional deeper bottom-right search. This improves results on compressed, resized, or slightly unclear images while keeping the default path fast.

## Resources

- `bg_48.png` / `bg_96.png`: standard Gemini alpha templates
- `bg_36_v2.bin`: Gemini V2 small-logo alpha template
- `bg_96_20260520.png`: newer 96px large-margin template

The additional templates are MIT-licensed reference assets from PlayerYK/GeminiWatermarkRemover.

## Local audit

Run the dependency-free synthetic asset/removal test:

```bash
python3 scripts/self-test.py
```

The script generates controlled watermarked images for the 48px, 96px, 36px V2, and newer 96px templates, removes them, and reports patch error metrics.

## Files

- `index.html` — single-page UI
- `style.css` — responsive minimal interface
- `app.js` — upload, preview, export, PDF, and optimization controls
- `engine.js` — watermark detection, cleanup, enhancement, export engine
- `src/assets/bg_48.png`, `src/assets/bg_96.png` — Gemini alpha-map templates

## License

MIT
