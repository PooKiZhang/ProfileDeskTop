import { TAPE_LABEL_H, TAPE_LABEL_W } from '../config/tapeArt';

export type ImageCropKind = 'avatar' | 'floppy' | 'tape';

interface CropPreset {
  title: string;
  width: number;
  height: number;
  hint: string;
}

const PRESETS: Record<ImageCropKind, CropPreset> = {
  avatar: {
    title: '裁切个人头像',
    width: 512,
    height: 512,
    hint: '固定 1:1，输出 512 × 512 WebP',
  },
  floppy: {
    title: '裁切软盘封面',
    width: 832,
    height: 576,
    hint: '固定盘面标签比例 13:9，输出 832 × 576 WebP',
  },
  tape: {
    title: '裁切磁带封面',
    width: TAPE_LABEL_W,
    height: TAPE_LABEL_H,
    hint: `固定磁带贴纸比例 44:19（88×38mm），输出 ${TAPE_LABEL_W} × ${TAPE_LABEL_H} WebP（虚线阴影为视窗镂空区）`,
  },
};

/** 磁带贴纸镂空参考线：严格对应 3D 标签 45° 斜切顶角 + 中央视窗/双轴孔镂空 */
function tapeCutoutGuideSvg(): string {
  return `
    <svg class="adm-crop-tape-guide" viewBox="0 0 1056 456" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <mask id="adm-tape-outer-mask">
          <rect width="1056" height="456" fill="white" />
          <polygon points="50.4,0 1005.6,0 1056,50.4 1056,456 0,456 0,50.4" fill="black" />
        </mask>
      </defs>
      <!-- 顶角 45° 斜切裁掉区 -->
      <rect width="1056" height="456" fill="rgba(10,12,16,0.72)" mask="url(#adm-tape-outer-mask)" />
      <polygon points="50.4,1 1005.6,1 1055,50.4 1055,455 1,455 1,50.4" fill="none" stroke="rgba(255,255,255,0.6)" stroke-width="2" />
      <!-- 中央视窗 + 双轴孔镂空区 -->
      <rect x="180" y="165.6" width="696" height="196.8" rx="98.4" ry="98.4" fill="rgba(10,12,16,0.68)" stroke="rgba(255,255,255,0.78)" stroke-width="2.5" stroke-dasharray="10 6" />
      <circle cx="273.6" cy="264" r="84" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="2" stroke-dasharray="6 5" />
      <circle cx="782.4" cy="264" r="84" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="2" stroke-dasharray="6 5" />
      <text x="528" y="270" text-anchor="middle" fill="rgba(255,255,255,0.82)" font-size="22" font-weight="600" font-family="sans-serif">磁带视窗与卷带轮镂空区（重要画面请避开）</text>
    </svg>
  `;
}

function readImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片读取失败，请换一张常见格式的图片'));
    img.src = url;
  });
}

function webpFileName(name: string): string {
  return `${name.replace(/\.[^.]+$/, '') || 'image'}.webp`;
}

/**
 * 后台统一的图片裁切器：固定输出比例，支持拖动、滚轮和滑块缩放。
 * 返回 null 表示用户取消，此时不会上传任何文件。
 */
export async function openImageCropper(file: File, kind: ImageCropKind): Promise<File | null> {
  if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
  const preset = PRESETS[kind];
  const objectUrl = URL.createObjectURL(file);
  const img = await readImage(objectUrl).catch((err) => {
    URL.revokeObjectURL(objectUrl);
    throw err;
  });

  return new Promise<File | null>((resolve, reject) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'adm-crop-backdrop';
    backdrop.innerHTML = `
      <section class="adm-crop-dialog" role="dialog" aria-modal="true" aria-labelledby="adm-crop-title">
        <header class="adm-crop-head">
          <div>
            <h2 id="adm-crop-title">${preset.title}</h2>
            <p>${preset.hint}</p>
          </div>
          <button type="button" class="adm-crop-close" data-crop-cancel aria-label="关闭">×</button>
        </header>
        <div class="adm-crop-stage" style="aspect-ratio:${preset.width}/${preset.height};width:min(100%, calc(54vh * ${preset.width / preset.height}))">
          <canvas width="${preset.width}" height="${preset.height}" aria-label="图片裁切预览"></canvas>
          <div class="adm-crop-grid" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          ${kind === 'tape' ? tapeCutoutGuideSvg() : ''}
        </div>
        <div class="adm-crop-controls">
          <button type="button" class="adm-crop-zoom" data-crop-zoom="-1" aria-label="缩小">−</button>
          <input type="range" min="100" max="400" step="1" value="100" aria-label="缩放比例" />
          <button type="button" class="adm-crop-zoom" data-crop-zoom="1" aria-label="放大">+</button>
          <span class="adm-crop-zoom-value">100%</span>
          <button type="button" class="adm-crop-reset">重置</button>
        </div>
        <p class="adm-crop-help">拖动图片调整位置，滚轮或滑块调整大小；确认后自动压缩上传。</p>
        <footer class="adm-crop-actions">
          <button type="button" class="adm-btn" data-crop-cancel>取消</button>
          <button type="button" class="adm-btn primary" data-crop-confirm>确认裁切并上传</button>
        </footer>
      </section>
    `;

    const canvas = backdrop.querySelector<HTMLCanvasElement>('canvas')!;
    const ctx = canvas.getContext('2d')!;
    const slider = backdrop.querySelector<HTMLInputElement>('input[type="range"]')!;
    const zoomValue = backdrop.querySelector<HTMLElement>('.adm-crop-zoom-value')!;
    const confirmButton = backdrop.querySelector<HTMLButtonElement>('[data-crop-confirm]')!;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.appendChild(backdrop);

    const baseScale = Math.max(preset.width / img.naturalWidth, preset.height / img.naturalHeight);
    let zoom = 1;
    let offsetX = 0;
    let offsetY = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let settled = false;

    function clampOffsets(): void {
      const drawW = img.naturalWidth * baseScale * zoom;
      const drawH = img.naturalHeight * baseScale * zoom;
      offsetX = Math.min(0, Math.max(preset.width - drawW, offsetX));
      offsetY = Math.min(0, Math.max(preset.height - drawH, offsetY));
    }

    function centerImage(): void {
      offsetX = (preset.width - img.naturalWidth * baseScale * zoom) / 2;
      offsetY = (preset.height - img.naturalHeight * baseScale * zoom) / 2;
      clampOffsets();
    }

    function draw(): void {
      ctx.fillStyle = '#111318';
      ctx.fillRect(0, 0, preset.width, preset.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        img,
        offsetX,
        offsetY,
        img.naturalWidth * baseScale * zoom,
        img.naturalHeight * baseScale * zoom
      );
      slider.value = String(Math.round(zoom * 100));
      zoomValue.textContent = `${Math.round(zoom * 100)}%`;
    }

    function setZoom(next: number): void {
      const oldZoom = zoom;
      zoom = Math.max(1, Math.min(4, next));
      const ratio = zoom / oldZoom;
      offsetX = preset.width / 2 - (preset.width / 2 - offsetX) * ratio;
      offsetY = preset.height / 2 - (preset.height / 2 - offsetY) * ratio;
      clampOffsets();
      draw();
    }

    function cleanup(): void {
      document.removeEventListener('keydown', onKeydown);
      backdrop.remove();
      document.body.style.overflow = previousOverflow;
      URL.revokeObjectURL(objectUrl);
    }

    function settle(result: File | null): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    }

    function onKeydown(event: KeyboardEvent): void {
      if (event.key === 'Escape') settle(null);
    }

    canvas.addEventListener('pointerdown', (event) => {
      dragging = true;
      lastX = event.clientX;
      lastY = event.clientY;
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add('is-dragging');
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const rect = canvas.getBoundingClientRect();
      offsetX += ((event.clientX - lastX) / rect.width) * preset.width;
      offsetY += ((event.clientY - lastY) / rect.height) * preset.height;
      lastX = event.clientX;
      lastY = event.clientY;
      clampOffsets();
      draw();
    });
    const stopDragging = () => {
      dragging = false;
      canvas.classList.remove('is-dragging');
    };
    canvas.addEventListener('pointerup', stopDragging);
    canvas.addEventListener('pointercancel', stopDragging);
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        setZoom(zoom * Math.exp(-event.deltaY * 0.0015));
      },
      { passive: false }
    );
    slider.addEventListener('input', () => setZoom(Number(slider.value) / 100));
    backdrop.querySelectorAll<HTMLButtonElement>('[data-crop-zoom]').forEach((button) => {
      button.addEventListener('click', () => setZoom(zoom + Number(button.dataset.cropZoom) * 0.1));
    });
    backdrop.querySelector<HTMLButtonElement>('.adm-crop-reset')!.addEventListener('click', () => {
      zoom = 1;
      centerImage();
      draw();
    });
    backdrop.querySelectorAll<HTMLButtonElement>('[data-crop-cancel]').forEach((button) => {
      button.addEventListener('click', () => settle(null));
    });
    confirmButton.addEventListener('click', () => {
      confirmButton.disabled = true;
      confirmButton.textContent = '正在生成图片…';
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            cleanup();
            reject(new Error('图片裁切失败，请重试'));
            return;
          }
          settle(new File([blob], webpFileName(file.name), { type: 'image/webp' }));
        },
        'image/webp',
        0.86
      );
    });
    document.addEventListener('keydown', onKeydown);

    centerImage();
    draw();
    confirmButton.focus();
  });
}
