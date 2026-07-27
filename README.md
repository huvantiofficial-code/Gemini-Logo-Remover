# Gemini Logo & Watermark Remover

A browser-only tool that removes the Gemini sparkle watermark from an image.
Nothing is uploaded — decoding, detection, restoration, and export all happen on
the device.

## The problem this release fixes

The previous engine could **stamp a sparkle into a clean image**. It searched a
short list of hard-coded positions, took the best-scoring one, and — if nothing
scored well — fell back to "the mark is probably at the standard offset" and
applied the inverse blend anyway. Running the inverse where there is no mark
subtracts light in the exact shape of the Gemini glyph, so a clean photo came
back with a sparkle burned into the corner.

The engine no longer guesses. A region is only ever modified when it passes
three independent checks, and every failure path returns the original pixels
untouched.

## How detection works

Gemini composites its mark with ordinary alpha blending:

```text
watermarked = a x 255 + (1 - a) x original
original    = (watermarked - a x 255) / (1 - a)
```

The inverse is exact. The difficulty is deciding *whether* and *where* to apply
it, which is handled in three gates:

1. **Structure match.** The image and the alpha template are both reduced to
   their discrete Laplacian, then correlated. The Laplacian cancels the unknown
   background, so the score measures the sparkle's *shape* rather than local
   brightness. This is why a blown-out corner, a lens flare, or a block of white
   text no longer reads as a watermark.
2. **Strength fit.** The blend factor is solved for by bisection on the sign of
   the residual amplitude. A watermarked patch converges to ~1.0; a clean patch
   converges to ~0 and is rejected. This gate alone kills the old false-positive
   behaviour.
3. **Residual proof.** The mark is removed on a scratch buffer and re-scored. If
   the sparkle structure did not actually disappear, the edit is thrown away.

Search runs in three escalating stages, and each stage is fully validated before
the next one is attempted:

| Stage | Covers | Cost |
| --- | --- | --- |
| Canonical geometry | Untouched Gemini exports (48/32, 96/64, 96/192) | ~50 ms |
| Scale ladder | Uniformly resized exports, using Gemini's fixed `margin = size x 2/3` | ~0.3 s |
| Region sweep | Cropped, padded, or re-composited images | ~0.8 s worst case |

Because the common case exits at stage 1, a normal Gemini image is processed in
well under a tenth of a second, and only genuinely unusual images pay for the
wider search. Detection runs in a Web Worker, so the UI never blocks.

There is no inpainting, blurring, sharpening, or "best effort" fallback
anywhere in the pipeline.

## Testing

```bash
node scripts/engine-test.mjs
```

The suite loads the real `engine.js` detection core in a sandbox (no DOM
required) and checks both directions:

- **Recall** — canonical 48/96px marks, the newer template variant, resized
  exports, cropped images, faded marks, and marks buried in noise are all found
  and restored to within a few units of the ground-truth pixels.
- **Precision** — clean images must come back **byte-for-byte identical**.
  Fixtures include a blown-out corner, dense text, a lens flare, pure noise,
  flat black and white canvases, and an opaque star drawn exactly where the
  watermark would sit.
- **Idempotency** — re-processing an already cleaned image is a no-op.

Precision failures are the regressions users describe as "it added a Gemini logo
to my image", so any false positive fails the build.

## Interface

- Icon-only theme and new-image controls; no status text, confidence
  percentages, or mode labels anywhere in the UI
- Before/after comparison built from two stacked `<img>` layers and a CSS
  `clip-path`, so dragging is composited by the browser and stays smooth on
  phones and on very large images
- Drag the divider from anywhere on the image, or use arrow keys / Home / End
- Zoom control that snaps to the detected watermark region so the result is
  actually inspectable
- Flat, square visual system — one hairline rule and deliberate spacing instead
  of nested rounded cards
- Settings collapse from a sticky desktop sidebar to a two-column mobile grid
- Light and dark themes, remembered across visits
- PNG, JPG, WebP, and single-image PDF export, with scale, quality, and
  target-size optimisation
- Paste an image from the clipboard, or drag and drop anywhere

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Markup and the inline SVG icon sprite |
| `style.css` | Visual system and responsive layout |
| `app.js` | Upload, preview, comparison, and export logic |
| `engine.js` | Detection gates, restoration, and export encoders |
| `worker.js` | Runs detection off the main thread |
| `scripts/engine-test.mjs` | Headless recall / precision / idempotency suite |
| `src/assets/` | Captured alpha templates and the bundled font |

## License

MIT
