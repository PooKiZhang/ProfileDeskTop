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

const genericPdfCache = new Map<string, Promise<HTMLCanvasElement[]>>();

/** 通用 PDF 渲染：给麦金塔屏内浏览器用，支持逐页流式回调（首屏第一页秒出，大体积多页作品集 PDF 无需等全部渲染完） */
export function loadPdfCanvases(
  url: string,
  maxPages = 80,
  targetWidth = 1120,
  onProgress?: (pages: HTMLCanvasElement[], totalPages: number) => void
): Promise<HTMLCanvasElement[]> {
  const key = `${url}#${maxPages}#${targetWidth}`;
  const hit = genericPdfCache.get(key);
  if (hit) {
    if (onProgress) {
      void hit.then((pages) => {
        if (pages.length > 0) onProgress(pages, pages.length);
      });
    }
    return hit;
  }
  const job = (async () => {
    const doc = await pdfjs.getDocument({ url }).promise;
    const count = Math.min(doc.numPages, maxPages);
    const pages: HTMLCanvasElement[] = [];
    for (let n = 1; n <= count; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = targetWidth / Math.max(1, base.width);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return pages;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      page.cleanup();
      pages.push(canvas);
      if (onProgress && (n <= 3 || n % 2 === 0 || n === count)) {
        onProgress(pages, count);
      }
      // 让出主线程一帧，保证用户已经可以流畅滚动阅读前面渲染好的页面
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
    void doc.destroy();
    return pages;
  })().catch((err) => {
    console.warn('[crt-pdf] PDF 渲染失败', err);
    genericPdfCache.delete(key);
    return [];
  });
  genericPdfCache.set(key, job);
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
