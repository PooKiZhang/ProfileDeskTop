/**
 * 画图共用的小工具：颜色换算、图片按「铺满 / 完整」贴进一块区域、异步加载图片。
 * 3D 场景里的贴图和后台页面里的预览用的是同一套画法，所以放在一起。
 */

export type Fit = 'cover' | 'contain';

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const n = Number.parseInt(full, 16);
  if (Number.isNaN(n)) return [128, 128, 128];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** 两个颜色按比例混：amount = 0 全是 a，1 全是 b */
export function mix(a: string, b: string, amount: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  return rgbToHex(ar + (br - ar) * amount, ag + (bg - ag) * amount, ab + (bb - ab) * amount);
}

/** 这个底色上该用深字还是浅字 */
export function inkOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#2a2118' : '#fff6e6';
}

/** 把图片贴进 (x, y, w, h)：cover 铺满裁掉溢出，contain 完整显示留边 */
export function drawImageFit(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: Fit
): void {
  const iw = (img as HTMLImageElement).naturalWidth || (img as { width: number }).width;
  const ih = (img as HTMLImageElement).naturalHeight || (img as { height: number }).height;
  if (!iw || !ih) return;
  const scale = fit === 'cover' ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** 异步加载一张图；失败（404、跨域被拦）返回 null，调用方自己决定怎么兜底 */
export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}
