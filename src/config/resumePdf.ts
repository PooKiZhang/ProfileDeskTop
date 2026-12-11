/**
 * 后台传上来的那份 PDF 简历 → 档案袋里的 A4 纸。
 *
 * 用 pdf.js 把每页画成一张跟纸面同尺寸的 canvas（1240×1754，白底居中），
 * 再交给 ResumeFolder 当贴图用。没有 PDF、或者解析失败时返回空数组，
 * 档案袋里就退回内置那份文字排版（见 resumeSheet.ts）。
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { SHEET_PX } from './resumeSheet';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** 档案袋里最多放几页：再多的页留在 PDF 里，不往桌上塞 */
const MAX_PAGES = 4;

/** 用同一个地址只解析一次 */
const cache = new Map<string, Promise<HTMLCanvasElement[]>>();

export function loadResumePdf(url: string): Promise<HTMLCanvasElement[]> {
  const hit = cache.get(url);
  if (hit) return hit;
  const job = render(url).catch((err) => {
    console.warn('[resume] PDF 渲染失败，退回内置简历', err);
    cache.delete(url);
    return [];
  });
  cache.set(url, job);
  return job;
}

async function render(url: string): Promise<HTMLCanvasElement[]> {
  const doc = await pdfjs.getDocument({ url }).promise;
  const count = Math.min(doc.numPages, MAX_PAGES);
  const pages: HTMLCanvasElement[] = [];

  for (let n = 1; n <= count; n += 1) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    // 等比缩放塞进纸面，留白由纸自己填，免得非 A4 比例的 PDF 被拉变形
    const scale = Math.min(SHEET_PX.width / base.width, SHEET_PX.height / base.height);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = SHEET_PX.width;
    canvas.height = SHEET_PX.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.translate((SHEET_PX.width - viewport.width) / 2, (SHEET_PX.height - viewport.height) / 2);
    await page.render({ canvasContext: ctx, viewport }).promise;
    ctx.restore();
    pages.push(canvas);
  }

  doc.destroy();
  return pages;
}
