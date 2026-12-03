import type { Vehicle } from './vehicle-vision';

export function vehicleCropBounds({ box, kind, score }: Vehicle, width: number, height: number) {
  const { x, y, w, h } = box;
  if (kind !== 'Car' || !Number.isFinite(score) || score < 0.72
    || ![x, y, w, h].every(Number.isFinite) || x <= 0 || y <= 0 || x + w >= 1 || y + h >= 1) return null;
  const left = Math.round(x * width), top = Math.round(y * height);
  const cropWidth = Math.round((x + w) * width) - left, cropHeight = Math.round((y + h) * height) - top;
  return cropWidth >= 96 && cropHeight >= 64 ? { x: left, y: top, width: cropWidth, height: cropHeight } : null;
}

export function usableCropPixels(rgba: Uint8ClampedArray, width: number, height: number) {
  const at = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  };
  let lit = 0, edges = 0, samples = 0;
  for (let y = 1; y < height - 1; y += 2) for (let x = 1; x < width - 1; x += 3) {
    const value = at(x, y);
    if (value >= 36 && value <= 224) lit++;
    if (Math.abs(4 * value - at(x - 1, y) - at(x + 1, y) - at(x, y - 1) - at(x, y + 1)) > 32) edges++;
    samples++;
  }
  return samples > 0 && lit / samples >= 0.55 && edges / samples >= 0.04;
}

export async function prepareVehicleCrop(frame: Blob, car: Vehicle): Promise<Blob | null> {
  const bitmap = await createImageBitmap(frame);
  try {
    const bounds = vehicleCropBounds(car, bitmap.width, bitmap.height);
    if (!bounds) return null;
    const { x, y, width, height } = bounds;
    const scale = Math.min(1, 384 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    if (canvas.width < 96 || canvas.height < 64) return null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
    if (!usableCropPixels(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)) return null;
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.88));
  } finally {
    bitmap.close();
  }
}
