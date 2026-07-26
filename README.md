# Zeminai Watermark Remover

100% client-side tool to detect and remove the Zeminai (Gemini ✦) watermark from images using mathematically precise Reverse Alpha Blending. No APIs. No servers. No uploads.

## Features

- **Remove** the Gemini/Zeminai sparkle watermark with pixel-perfect accuracy
- **Before/After** comparison slider
- **Add** custom text or logo watermarks
- Rename downloads, choose format (PNG/JPG/WebP), optimize quality
- 100% local processing — images never leave your device

## How It Works

The Gemini watermark is applied using alpha compositing:

```
watermarked = α × 255 + (1 − α) × original
```

This tool reverses the formula to recover original pixels:

```
original = (watermarked − α × 255) / (1 − α)
```

Pre-captured alpha maps (`bg_48.png` and `bg_96.png`) provide the exact opacity values for each watermark variant.

## Credits

- Alpha maps and core algorithm based on [GargantuaX/gemini-watermark-remover](https://github.com/GargantuaX/gemini-watermark-remover) (MIT)
- Original research by [Allen Kuo](https://github.com/allenk/GeminiWatermarkTool)

## License

MIT
