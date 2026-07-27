/* Detection worker.
 *
 * Loads the shared engine and exposes only the pure detection core, so the
 * main thread stays responsive while a full-resolution image is analysed.
 * The pixel buffer is transferred both ways — never copied.
 */

/* eslint-env worker */
importScripts('engine.js');

const engine = self.__geminiEngineInternals;

self.onmessage = function (event) {
  const msg = event.data;

  if (msg.type === 'templates') {
    engine.reset();
    msg.templates.forEach(t => engine.registerTemplate(t.id, t.size, t.alpha));
    self.postMessage({ type: 'ready' });
    return;
  }

  if (msg.type !== 'process') return;

  const { id, width, height, buffer } = msg;
  const data = new Uint8ClampedArray(buffer);
  const imageData = { width, height, data };

  let detection;
  try {
    detection = engine.detect(imageData);
  } catch (err) {
    self.postMessage({
      type: 'result',
      id,
      changed: false,
      detection: { found: false, reason: 'error', score: 0, strength: 0, x: 0, y: 0, size: 0 }
    });
    return;
  }

  const changed = detection.found ? engine.restore(imageData, detection) : false;

  const payload = {
    type: 'result',
    id,
    changed,
    detection: {
      found: !!detection.found,
      reason: detection.reason || null,
      x: detection.x || 0,
      y: detection.y || 0,
      size: detection.size || 0,
      score: detection.score || 0,
      strength: detection.strength || 0
    }
  };

  if (changed) {
    payload.buffer = data.buffer;
    self.postMessage(payload, [data.buffer]);
  } else {
    self.postMessage(payload);
  }
};
