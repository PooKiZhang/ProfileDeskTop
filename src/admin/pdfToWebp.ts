/**
 * 后台 PDF → WebP 逐页转换工具（仅在 /admin 中按需动态加载 pdf.js，前台零负担）。
 *
 * - 个人简历：按标准 A4（1240 × 1754）白底居中导出，WebP 质量 0.86，单页 ~80-150 KB
 * - 桌面文件 PDF：按宽 1280px 等比导出，WebP 质量 0.85，只保存 WebP 省服务器硬盘与 3M 带宽
 */

export interface PdfToWebpOptions {
  maxPages: number;
  width: number;
  height?: number;
  fitMode: 'a4' | 'width';
  quality?: number;
  onProgress?: (done: number, total: number) => void;
}

let pdfjsReady: Promise<typeof import('pdfjs-dist')> | null = null;

async function getPdfjs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsReady) {
    pdfjsReady = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsReady;
}

function canvasToWebpBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('WebP 编码失败'));
      },
      'image/webp',
      quality
    );
  });
}

export async function renderPdfToWebpFiles(
  source: File | string,
  baseName: string,
  options: PdfToWebpOptions
): Promise<{ files: File[]; totalPages: number }> {
  const pdfjs = await getPdfjs();
  const docTask =
    typeof source === 'string'
      ? pdfjs.getDocument({ url: source })
      : pdfjs.getDocument({ data: new Uint8Array(await source.arrayBuffer()) });

  const doc = await docTask.promise;
  const totalPages = Math.min(doc.numPages, options.maxPages);
  const quality = options.quality ?? 0.86;
  const safeBase = baseName.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_') || 'doc';
  const files: File[] = [];

  try {
    for (let n = 1; n <= totalPages; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const canvas = document.createElement('canvas');
      let viewport: ReturnType<typeof page.getViewport>;

      if (options.fitMode === 'a4' && options.height) {
        const scale = Math.min(options.width / Math.max(1, base.width), options.height / Math.max(1, base.height));
        viewport = page.getViewport({ scale });
        canvas.width = options.width;
        canvas.height = options.height;
      } else {
        const scale = options.width / Math.max(1, base.width);
        viewport = page.getViewport({ scale });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('无法创建 Canvas 2D 上下文');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      if (options.fitMode === 'a4' && options.height) {
        ctx.translate((canvas.width - viewport.width) / 2, (canvas.height - viewport.height) / 2);
      }
      await page.render({ canvasContext: ctx, viewport }).promise;
      ctx.restore();
      page.cleanup();

      const blob = await canvasToWebpBlob(canvas, quality);
      files.push(new File([blob], `${safeBase}-p${String(n).padStart(2, '0')}.webp`, { type: 'image/webp' }));
      options.onProgress?.(n, totalPages);
      // 让出主线程一帧，保持后台进度条流畅刷新
      await new Promise<void>((r) => window.setTimeout(r, 0));
    }
  } finally {
    void doc.destroy();
  }

  return { files, totalPages };
}
