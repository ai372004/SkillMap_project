// Makes photos smaller before they are uploaded to the community: at most
// 1600 pixels on the longest side, saved as JPEG. Small images and GIFs
// (which may be animated) are uploaded as they are.
const MAX_SIDE = 1600;
const KEEP_UNDER_BYTES = 400 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('not an image'));
    };
    img.src = url;
  });
}

/** Resolves with { blob, name, width, height } ready to upload. */
export async function prepareImage(file) {
  const img = await loadImage(file);
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const small = file.size <= KEEP_UNDER_BYTES && Math.max(width, height) <= MAX_SIDE;
  if (file.type === 'image/gif' || small) return { blob: file, name: file.name, width, height };

  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent areas become white in a JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  if (!blob || blob.size >= file.size) return { blob: file, name: file.name, width, height };
  return { blob, name: `${file.name.replace(/\.[^.]+$/, '')}.jpg`, width: w, height: h };
}
