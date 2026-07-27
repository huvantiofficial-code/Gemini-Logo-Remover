# Gemini Logo & Watermark Remover

A privacy-friendly, browser-only tool for removing the Gemini sparkle mark from an image. The original file never leaves the browser.

## What changed

The remover now has one conservative automatic path. The former Deep/Force 36/48/96 detection modes, cleanup choices, and enhancement filters were removed because guessing a location could alter clean pixels or make the result worse. When the detector is not confident, the image is left unchanged and the UI reports **No mark found**.

Detection is limited to Gemini's known lower-right placements and the bundled 36, 48, and 96px alpha templates. It uses reverse alpha compositing:

```text
watermarked = alpha × 255 + (1 − alpha) × original
original = (watermarked − alpha × 255) / (1 − alpha)
```

There is no blur, sharpening, forced fallback, or full-image brute-force scan. This keeps clean images untouched and avoids the browser lockups caused by the old deep search.

## Features

- Automatic, confidence-gated Gemini mark detection
- Compare / Before / After preview with touch-friendly slider
- Responsive desktop, tablet, and mobile UI with a single primary accent
- Light/dark theme toggle
- PNG, JPG, WebP, and single-image PDF export
- Output name, scale, quality, target-size optimization, and drag-and-drop upload
- No runtime dependencies or external network requests

## Local test

```bash
python3 scripts/self-test.py
```

The dependency-free test validates reverse blending against the bundled alpha templates.

## Files

- `index.html` — focused single-page UI
- `style.css` — responsive visual system
- `app.js` — upload, preview, export, and interaction logic
- `engine.js` — conservative detection and restoration engine
- `src/assets/` — captured Gemini alpha-map templates and local font

## License

MIT
