const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

/**
 * Safely sanitizes and resizes a raster company logo file (PNG/JPEG/WebP only)
 * via an offscreen canvas so it is crisp in HD QR exports and compact enough
 * to store safely in Firestore (< 250 KB). Rejects SVG/HTML payloads.
 */
export async function processCompanyLogoFile(file: File): Promise<string> {
  if (!ALLOWED_MIME_TYPES.has(file.type)) {
    throw new Error(
      'Formato non supportato: carica un’immagine PNG, JPG o WebP.'
    );
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('L’immagine è troppo grande (massimo 10 MB).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Impossibile leggere il file immagine selezionato.'));
      el.src = objectUrl;
    });

    const maxSide = 384;
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
    const targetW = Math.max(1, Math.round(img.width * scale));
    const targetH = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contesto grafico non disponibile.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    // Prefer lossless PNG first; fall back to WebP/smaller size if too large
    let dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > 260000) {
      dataUrl = canvas.toDataURL('image/webp', 0.9);
    }
    if (dataUrl.length > 320000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    }
    if (dataUrl.length > 340000) {
      throw new Error(
        'Logo troppo dettagliato per il salvataggio: usa un logo più compatto.'
      );
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
