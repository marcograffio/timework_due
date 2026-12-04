import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import jsQR from 'jsqr';

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

export interface ParsedQrPayload {
  raw: string;
  kind: 'presenza_qr' | 'secret_or_other';
  terminalId?: string;
  qrSecret?: string;
}

/**
 * Normalizes and parses a scanned or manually entered QR payload.
 * Supports:
 * - Standard format: PRESENZA_QR:<terminalId>:<qrSecret>
 * - URLs with ?qr=... or ?code=... or trailing PRESENZA_QR:...
 * - Raw qrSecret string (e.g. QR-XXXXXXXXXX)
 */
export function parseQrPayload(decodedText: string): ParsedQrPayload {
  const trimmed = decodedText.trim();
  const normalized = trimmed.replace(/[\r\n]+/g, '');

  const prefixIdx = normalized.toUpperCase().indexOf('PRESENZA_QR:');
  if (prefixIdx >= 0) {
    const slice = normalized.slice(prefixIdx);
    const parts = slice.split(':');
    const tid = (parts[1] ?? '').trim();
    const secret = (parts[2] ?? '').trim();
    return {
      raw: trimmed,
      kind: 'presenza_qr',
      terminalId: tid,
      qrSecret: secret,
    };
  }

  return {
    raw: trimmed,
    kind: 'secret_or_other',
    qrSecret: normalized,
  };
}

function getBarcodeDetector(): BarcodeDetectorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    BarcodeDetector?: BarcodeDetectorConstructorLike;
  };
  if (typeof win.BarcodeDetector !== 'function') return null;
  try {
    return new win.BarcodeDetector({ formats: ['qr_code'] });
  } catch {
    return null;
  }
}

async function detectWithBarcodeDetector(
  detector: BarcodeDetectorLike | null,
  source: ImageBitmapSource
): Promise<string | null> {
  if (!detector) return null;
  try {
    const results = await detector.detect(source);
    for (const item of results) {
      const val = item?.rawValue?.trim();
      if (val) return val;
    }
  } catch {
    // fallback cleanly to other decoders
  }
  return null;
}

function loadHtmlImage(file: File): Promise<{ img: HTMLImageElement; url: string }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Impossibile decodificare il file immagine.'));
    };
    img.src = url;
  });
}

function drawCroppedRegion(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  cropXRatio: number,
  cropYRatio: number,
  cropWRatio: number,
  cropHRatio: number,
  targetMaxDim: number
): HTMLCanvasElement {
  const sx = Math.max(0, Math.round(srcW * cropXRatio));
  const sy = Math.max(0, Math.round(srcH * cropYRatio));
  const sw = Math.max(1, Math.min(srcW - sx, Math.round(srcW * cropWRatio)));
  const sh = Math.max(1, Math.min(srcH - sy, Math.round(srcH * cropHRatio)));

  const scale = Math.min(1, targetMaxDim / Math.max(sw, sh));
  const tw = Math.max(1, Math.round(sw * scale));
  const th = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, tw, th);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, tw, th);
  }
  return canvas;
}

function tryJsQrOnImageData(imageData: ImageData): string | null {
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  const text = result?.data?.trim();
  return text || null;
}

/**
 * Stretches luminance contrast to handle glare, LCD moire, and dark-ink themes (#2D251F).
 */
function buildContrastEnhancedImageData(source: ImageData): ImageData {
  const src = source.data;
  const len = src.length;
  const lum = new Uint8Array(source.width * source.height);

  let minLum = 255;
  let maxLum = 0;

  for (let i = 0, p = 0; i < len; i += 4, p += 1) {
    const y = Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
    lum[p] = y;
    if (y < minLum) minLum = y;
    if (y > maxLum) maxLum = y;
  }

  const out = new Uint8ClampedArray(len);
  const span = Math.max(16, maxLum - minLum);
  const contrastFactor = 1.65;

  for (let i = 0, p = 0; i < len; i += 4, p += 1) {
    const normalized = ((lum[p] - minLum) * 255) / span;
    const boosted = Math.max(
      0,
      Math.min(255, Math.round((normalized - 128) * contrastFactor + 128))
    );
    out[i] = boosted;
    out[i + 1] = boosted;
    out[i + 2] = boosted;
    out[i + 3] = 255;
  }

  return new ImageData(out, source.width, source.height);
}

/**
 * Computes Otsu global threshold and returns crisp pure B/W ImageData.
 */
function buildOtsuBinarizedImageData(source: ImageData): ImageData {
  const src = source.data;
  const pixelCount = source.width * source.height;
  const lum = new Uint8Array(pixelCount);
  const hist = new Int32Array(256);

  for (let i = 0, p = 0; p < pixelCount; i += 4, p += 1) {
    const y = Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
    lum[p] = y;
    hist[y] += 1;
  }

  let sumAll = 0;
  for (let t = 0; t < 256; t++) {
    sumAll += t * hist[t];
  }

  let sumBg = 0;
  let weightBg = 0;
  let maxVariance = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    weightBg += hist[t];
    if (weightBg === 0) continue;
    const weightFg = pixelCount - weightBg;
    if (weightFg === 0) break;

    sumBg += t * hist[t];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const diff = meanBg - meanFg;
    const variance = weightBg * weightFg * diff * diff;
    if (variance > maxVariance) {
      maxVariance = variance;
      threshold = t;
    }
  }

  const out = new Uint8ClampedArray(src.length);
  for (let i = 0, p = 0; p < pixelCount; i += 4, p += 1) {
    const v = lum[p] <= threshold ? 0 : 255;
    out[i] = v;
    out[i + 1] = v;
    out[i + 2] = v;
    out[i + 3] = 255;
  }

  return new ImageData(out, source.width, source.height);
}

async function scanWithHtml5QrCanvas(
  tempContainerId: string,
  file: File
): Promise<string | null> {
  const el = document.getElementById(tempContainerId);
  if (!el) return null;

  let scanner: Html5Qrcode | null = null;
  try {
    scanner = new Html5Qrcode(tempContainerId, {
      formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      useBarCodeDetectorIfSupported: true,
      verbose: false,
    });
    const decoded = await scanner.scanFile(file, false);
    return decoded?.trim() || null;
  } catch {
    return null;
  } finally {
    if (scanner) {
      try {
        scanner.clear();
      } catch {
        // ignore cleanup errors
      }
    }
  }
}

function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null);
        return;
      }
      resolve(new File([blob], filename, { type: 'image/png' }));
    }, 'image/png');
  });
}

/**
 * Multi-engine, multi-scale, multi-crop QR code decoder designed for smartphone photos
 * of printed posters, computer screens, and downloaded HD QR images.
 */
export async function decodeQrFromImageFile(
  file: File,
  html5TempContainerId: string
): Promise<string | null> {
  const detector = getBarcodeDetector();

  let bitmap: ImageBitmap | null = null;
  let objectUrl = '';
  let source: CanvasImageSource | null = null;
  let srcW = 0;
  let srcH = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        source = bitmap;
        srcW = bitmap.width;
        srcH = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!source) {
      const loaded = await loadHtmlImage(file);
      objectUrl = loaded.url;
      source = loaded.img;
      srcW = loaded.img.naturalWidth || loaded.img.width;
      srcH = loaded.img.naturalHeight || loaded.img.height;
    }

    // 1. Native hardware-accelerated BarcodeDetector on full source
    const nativeDirect = await detectWithBarcodeDetector(detector, source);
    if (nativeDirect) return nativeDirect;

    // 2. Multi-scale + multi-crop passes with jsQR (raw -> contrast -> Otsu B/W)
    const cropBoxes: Array<{
      x: number;
      y: number;
      w: number;
      h: number;
      maxDims: number[];
    }> = [
      // Full image across practical scales
      { x: 0, y: 0, w: 1, h: 1, maxDims: [1280, 900, 620, 420] },
      // Center crop (removes poster headers / screen chrome)
      { x: 0.14, y: 0.14, w: 0.72, h: 0.72, maxDims: [1000, 680] },
      // Tighter center crop (for distant smartphone shots of a card/monitor)
      { x: 0.24, y: 0.24, w: 0.52, h: 0.52, maxDims: [900, 560] },
      // Lower-center crop (vertical poster where company header sits at top)
      { x: 0.12, y: 0.28, w: 0.76, h: 0.62, maxDims: [960] },
      // Upper-center crop (mobile screenshot where QR sits above action buttons)
      { x: 0.12, y: 0.08, w: 0.76, h: 0.62, maxDims: [960] },
    ];

    let normalizedPngFallbackCanvas: HTMLCanvasElement | null = null;
    let contrastPngFallbackCanvas: HTMLCanvasElement | null = null;

    for (const crop of cropBoxes) {
      for (const maxDim of crop.maxDims) {
        const canvas = drawCroppedRegion(
          source,
          srcW,
          srcH,
          crop.x,
          crop.y,
          crop.w,
          crop.h,
          maxDim
        );
        if (!normalizedPngFallbackCanvas && crop.w === 1 && maxDim <= 1000) {
          normalizedPngFallbackCanvas = canvas;
        }

        // Try native BarcodeDetector on scaled/cropped canvas too
        const nativeCanvasHit = await detectWithBarcodeDetector(detector, canvas);
        if (nativeCanvasHit) return nativeCanvasHit;

        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) continue;

        const rawImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const rawHit = tryJsQrOnImageData(rawImageData);
        if (rawHit) return rawHit;

        const contrastImageData = buildContrastEnhancedImageData(rawImageData);
        const contrastHit = tryJsQrOnImageData(contrastImageData);
        if (contrastHit) return contrastHit;

        if (!contrastPngFallbackCanvas && crop.w === 1 && maxDim <= 1000) {
          const cCanvas = document.createElement('canvas');
          cCanvas.width = canvas.width;
          cCanvas.height = canvas.height;
          cCanvas.getContext('2d')?.putImageData(contrastImageData, 0, 0);
          contrastPngFallbackCanvas = cCanvas;
        }

        const otsuImageData = buildOtsuBinarizedImageData(rawImageData);
        const otsuHit = tryJsQrOnImageData(otsuImageData);
        if (otsuHit) return otsuHit;
      }
    }

    // 3. Fallback to Html5Qrcode / ZXing on normalized PNGs and original file
    if (normalizedPngFallbackCanvas) {
      const normFile = await canvasToPngFile(normalizedPngFallbackCanvas, 'qr-normalized.png');
      if (normFile) {
        const zxingNorm = await scanWithHtml5QrCanvas(html5TempContainerId, normFile);
        if (zxingNorm) return zxingNorm;
      }
    }

    if (contrastPngFallbackCanvas) {
      const contrastFile = await canvasToPngFile(contrastPngFallbackCanvas, 'qr-contrast.png');
      if (contrastFile) {
        const zxingContrast = await scanWithHtml5QrCanvas(html5TempContainerId, contrastFile);
        if (zxingContrast) return zxingContrast;
      }
    }

    const zxingOriginal = await scanWithHtml5QrCanvas(html5TempContainerId, file);
    if (zxingOriginal) return zxingOriginal;

    return null;
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // ignore
      }
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
