/**
 * Browser-only helper: shrinks and re-encodes an image before upload.
 *  - Never enlarges. Fits inside maxWidth x maxHeight.
 *  - Photos become JPEG; images with transparency stay PNG. WebP/HEIC-like inputs the browser can
 *    decode are converted, since several mail clients (Outlook desktop) do not show WebP.
 *  - Re-encoding drops EXIF metadata such as camera GPS location.
 *  - GIFs are kept as they are (re-encoding would stop the animation).
 */
export interface CompressOptions {
  maxWidth: number;
  maxHeight?: number;
  quality?: number;
  /** Square crop from the centre, used for profile photos. */
  squareCrop?: boolean;
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be read. Try a PNG or JPG.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not compress this image.'))), type, quality);
  });
}

function hasTransparency(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4 * 7) {
    if (data[i] < 250) return true;
  }
  return false;
}

export interface CompressedImage {
  file: File;
  width: number;
  height: number;
}

export async function compressImageForUpload(file: File, opts: CompressOptions): Promise<CompressedImage> {
  const img = await loadImage(file);
  if (file.type === 'image/gif') {
    return { file, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height };
  }

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) throw new Error('This image could not be read. Try a PNG or JPG.');

  let sx = 0;
  let sy = 0;
  let sw = srcW;
  let sh = srcH;
  if (opts.squareCrop) {
    const side = Math.min(srcW, srcH);
    sx = Math.floor((srcW - side) / 2);
    sy = Math.floor((srcH - side) / 2);
    sw = side;
    sh = side;
  }

  const maxH = opts.maxHeight ?? opts.maxWidth * 4;
  const scale = Math.min(1, opts.maxWidth / sw, maxH / sh);
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { file, width: srcW, height: srcH };
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);

  const transparent = hasTransparency(ctx, w, h);
  const type = transparent ? 'image/png' : 'image/jpeg';
  if (!transparent) {
    // JPEG has no alpha: paint white behind any faint edges so they don't turn black
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  const blob = await canvasToBlob(canvas, type, type === 'image/jpeg' ? opts.quality ?? 0.82 : undefined);

  // A small PNG/JPEG that needed no resizing may already be smaller than our re-encode
  const unchangedSize = scale === 1 && !opts.squareCrop;
  if (unchangedSize && (file.type === 'image/png' || file.type === 'image/jpeg') && file.size <= blob.size) {
    return { file, width: w, height: h };
  }

  const base = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 60) || 'image';
  const ext = type === 'image/png' ? 'png' : 'jpg';
  return { file: new File([blob], `${base}.${ext}`, { type, lastModified: Date.now() }), width: w, height: h };
}
