import * as THREE from 'three';
import { PROJECTS, type ProjectItem } from '../config/projects';
import type { TapeDeckPhase } from './TapeDeckController';

export interface CrtButtonRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  disabled?: boolean;
  payload?: string;
}

export interface CrtDisplayActions {
  onSelectTape: (projectId: string) => void;
  onEjectTape: () => void;
  onExpandProject: (project: ProjectItem) => void;
  onZoomImage: (src: string, caption: string) => void;
}

/**
 * 真正渲染在 3D CRT 玻璃屏幕内部的高清操作系统与作品阅读器 (1024x768)
 * - 无任何外部 HTML 悬浮弹窗，作品长图直接显示在 3D 显示器内
 * - 支持鼠标滚轮/触屏丝滑惯性滚动浏览长图
 * - 支持通过 3D Raycaster UV 坐标直接点击屏幕内的按钮与图片
 */
export class CrtDisplayRenderer {
  public readonly width = 1024;
  public readonly height = 768;
  public readonly texture: THREE.CanvasTexture;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly actions: CrtDisplayActions;

  private powerOn = true;
  private phase: TapeDeckPhase = 'idle';
  private project: ProjectItem | null = null;
  private readonly pageMemory = new Map<string, number>();
  private readonly scrollMemory = new Map<string, number>();
  private readonly imageCache = new Map<string, HTMLImageElement>();

  // 屏内滚动状态（带阻尼丝滑滚动）
  private scrollY = 0;
  private targetScrollY = 0;
  private maxScrollY = 0;

  // 屏内 UV 指针与命中按钮
  private buttons: CrtButtonRect[] = [];
  private hoveredButtonId: string | null = null;
  private pointerUv: { x: number; y: number } | null = null;
  private dirty = true;

  // 布局常量
  private readonly headerH = 68;
  private readonly footerH = 66;

  constructor(actions: CrtDisplayActions) {
    this.actions = actions;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.ctx = this.canvas.getContext('2d')!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 16;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
  }

  public setPower(isOn: boolean): void {
    this.powerOn = isOn;
    this.dirty = true;
  }

  public setState(phase: TapeDeckPhase, project: ProjectItem | null): void {
    const prevId = this.project?.id;
    this.phase = phase;
    this.project = project;

    if (project && project.id !== prevId) {
      if (!this.pageMemory.has(project.id)) {
        this.pageMemory.set(project.id, 0);
      }
      const key = this.getScrollKey(project.id, this.getCurrentPageIndex(project));
      this.scrollY = this.scrollMemory.get(key) ?? 0;
      this.targetScrollY = this.scrollY;
      this.preloadCurrentAndNext(project);
    } else if (!project) {
      this.scrollY = 0;
      this.targetScrollY = 0;
      this.maxScrollY = 0;
    }

    this.dirty = true;
  }

  public getCurrentPageIndex(project: ProjectItem): number {
    return this.pageMemory.get(project.id) ?? 0;
  }

  private getScrollKey(projectId: string, pageIdx: number): string {
    return `${projectId}:${pageIdx}`;
  }

  private preloadCurrentAndNext(project: ProjectItem): void {
    if (project.pages.length === 0) return;
    const idx = this.getCurrentPageIndex(project);
    const toLoad = [project.pages[idx], project.pages[idx + 1]].filter(Boolean);
    for (const p of toLoad) {
      if (!this.imageCache.has(p.image)) {
        const img = new Image();
        img.onload = () => {
          this.dirty = true;
        };
        img.src = p.image;
        this.imageCache.set(p.image, img);
      }
    }
  }

  public scrollBy(deltaY: number): void {
    if (!this.powerOn || this.phase !== 'loaded' || !this.project || this.project.pages.length === 0) {
      return;
    }
    this.targetScrollY = THREE.MathUtils.clamp(this.targetScrollY + deltaY, 0, this.maxScrollY);
    const key = this.getScrollKey(this.project.id, this.getCurrentPageIndex(this.project));
    this.scrollMemory.set(key, this.targetScrollY);
    this.dirty = true;
  }

  public stepPage(delta: number): void {
    if (!this.powerOn || !this.project || this.project.pages.length === 0) return;
    const cur = this.getCurrentPageIndex(this.project);
    const next = Math.max(0, Math.min(this.project.pages.length - 1, cur + delta));
    if (next === cur) return;
    this.pageMemory.set(this.project.id, next);
    const key = this.getScrollKey(this.project.id, next);
    this.scrollY = this.scrollMemory.get(key) ?? 0;
    this.targetScrollY = this.scrollY;
    this.preloadCurrentAndNext(this.project);
    this.dirty = true;
  }

  /**
   * 接收 Three.js Raycaster 的 UV (u: 0..1 左到右, v: 0..1 下到上)
   * 返回当前是否悬停在可点击控件或图片上
   */
  public setPointerUv(uv: THREE.Vector2 | null): { interactive: boolean; cursor: 'pointer' | 'zoom-in' | 'default' } {
    if (!uv || !this.powerOn) {
      if (this.hoveredButtonId !== null || this.pointerUv !== null) {
        this.hoveredButtonId = null;
        this.pointerUv = null;
        this.dirty = true;
      }
      return { interactive: false, cursor: 'default' };
    }

    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;
    this.pointerUv = { x: px, y: py };

    let hitId: string | null = null;
    for (const btn of this.buttons) {
      if (!btn.disabled && px >= btn.x && px <= btn.x + btn.w && py >= btn.y && py <= btn.y + btn.h) {
        hitId = btn.id;
        break;
      }
    }

    if (hitId !== this.hoveredButtonId) {
      this.hoveredButtonId = hitId;
      this.dirty = true;
    }

    if (hitId) {
      return { interactive: true, cursor: 'pointer' };
    }

    // 在项目内容区悬停图片时显示 zoom-in
    if (
      this.phase === 'loaded' &&
      this.project &&
      this.project.pages.length > 0 &&
      py > this.headerH &&
      py < this.height - this.footerH
    ) {
      return { interactive: true, cursor: 'zoom-in' };
    }

    return { interactive: false, cursor: 'default' };
  }

  public handleClickAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;

    for (const btn of this.buttons) {
      if (!btn.disabled && px >= btn.x && px <= btn.x + btn.w && py >= btn.y && py <= btn.y + btn.h) {
        this.triggerButton(btn);
        return true;
      }
    }

    // 点击内容区作品图片 -> 打开高清大图灯箱
    if (
      this.phase === 'loaded' &&
      this.project &&
      this.project.pages.length > 0 &&
      py > this.headerH &&
      py < this.height - this.footerH
    ) {
      const page = this.project.pages[this.getCurrentPageIndex(this.project)];
      if (page) {
        this.actions.onZoomImage(page.image, page.caption ?? this.project.title);
        return true;
      }
    }

    return false;
  }

  private triggerButton(btn: CrtButtonRect): void {
    if (btn.id === 'prev') {
      this.stepPage(-1);
    } else if (btn.id === 'next') {
      this.stepPage(1);
    } else if (btn.id === 'eject') {
      this.actions.onEjectTape();
    } else if (btn.id === 'expand' && this.project) {
      this.actions.onExpandProject(this.project);
    } else if (btn.id.startsWith('pick_') && btn.payload) {
      this.actions.onSelectTape(btn.payload);
    }
  }

  public update(dt: number, elapsedTime: number): void {
    // 丝滑阻尼滚动插值
    if (Math.abs(this.targetScrollY - this.scrollY) > 0.3) {
      this.scrollY = THREE.MathUtils.lerp(this.scrollY, this.targetScrollY, Math.min(1, dt * 14));
      this.dirty = true;
    } else if (this.scrollY !== this.targetScrollY) {
      this.scrollY = this.targetScrollY;
      this.dirty = true;
    }

    // 待机波形和读取条保持 15fps 轻刷新
    if (this.powerOn && (this.phase === 'idle' || this.phase === 'reading')) {
      if (Math.floor(elapsedTime * 15) !== Math.floor((elapsedTime - dt) * 15)) {
        this.dirty = true;
      }
    }

    if (!this.dirty) return;
    this.dirty = false;
    this.render(elapsedTime);
  }

  private render(time: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    this.buttons = [];

    if (!this.powerOn) {
      ctx.fillStyle = '#090c0b';
      ctx.fillRect(0, 0, w, h);
      this.drawCrtGlassEffects();
      this.texture.needsUpdate = true;
      return;
    }

    // 复古系统深墨绿底色
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#13221f');
    bg.addColorStop(1, '#0c1614');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    if (this.phase === 'reading' && this.project) {
      this.renderReading(time, this.project);
    } else if (this.phase === 'loaded' && this.project) {
      this.renderProject(this.project);
    } else {
      this.renderIdle(time);
    }

    this.drawCrtGlassEffects();
    this.texture.needsUpdate = true;
  }

  private renderIdle(time: number): void {
    const ctx = this.ctx;
    const w = this.width;

    // 顶部栏
    ctx.fillStyle = '#0d1816';
    ctx.fillRect(0, 0, w, this.headerH);
    ctx.fillStyle = '#d9ecd4';
    ctx.font = '600 26px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('CH-03  DESK OS v0.3', 32, this.headerH / 2);

    ctx.fillStyle = '#8ec5a8';
    ctx.font = '500 22px "PingFang SC", sans-serif';
    ctx.fillText('空仓待机 · 选择一盘作品带插入电脑', 32, 120);

    // 复古波形动画
    ctx.strokeStyle = '#f2c66d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let x = 32; x <= w - 32; x += 8) {
      const y = 210 + Math.sin(x * 0.015 + time * 2.4) * 28 + Math.cos(x * 0.008 - time) * 12;
      if (x === 32) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 屏幕内快捷选带按钮（空仓点显示器凑近时也能直接在屏内点选）
    let cardY = 290;
    for (const p of PROJECTS) {
      const rect: CrtButtonRect = {
        id: `pick_${p.id}`,
        x: 64,
        y: cardY,
        w: w - 128,
        h: 98,
        label: p.title,
        payload: p.id,
      };
      this.buttons.push(rect);
      const isHover = this.hoveredButtonId === rect.id;

      this.fillRoundRect(rect.x, rect.y, rect.w, rect.h, 12, isHover ? '#213a34' : '#162824');
      this.strokeRoundRect(rect.x, rect.y, rect.w, rect.h, 12, isHover ? '#a8dcc0' : 'rgba(154,198,173,0.32)', 2);

      ctx.fillStyle = p.accentColor;
      this.fillRoundRect(rect.x + 18, rect.y + 20, 10, rect.h - 40, 5, p.accentColor);

      ctx.fillStyle = '#edf7ee';
      ctx.font = '600 25px "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(p.title, rect.x + 44, rect.y + 38);

      ctx.fillStyle = '#9ec4b0';
      ctx.font = '20px "PingFang SC", sans-serif';
      ctx.fillText(`${p.period} · ${p.role}${p.pages.length ? ` · 共 ${p.pages.length} 页` : ''}`, rect.x + 44, rect.y + 70);

      cardY += 118;
    }

    ctx.fillStyle = 'rgba(217, 236, 212, 0.6)';
    ctx.font = '18px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('CLICK A PROJECT ABOVE OR INSERT A TAPE ON THE DESK', 64, 710);
  }

  private renderReading(time: number, project: ProjectItem): void {
    const ctx = this.ctx;
    const w = this.width;

    ctx.fillStyle = '#e8f5e9';
    ctx.font = '600 34px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`正在读取《${project.title}》`, w / 2, 310);

    const barW = 580;
    const barX = (w - barW) / 2;
    ctx.strokeStyle = '#8ec5a8';
    ctx.lineWidth = 3;
    ctx.strokeRect(barX, 368, barW, 30);

    const prog = (Math.sin(time * 9) * 0.5 + 0.5) * 0.5 + 0.38;
    ctx.fillStyle = '#f2c66d';
    ctx.fillRect(barX + 6, 374, (barW - 12) * prog, 18);

    ctx.fillStyle = '#98c4ad';
    ctx.font = '22px ui-monospace, Menlo, monospace';
    ctx.fillText('LOADING TAPE SECTORS...', w / 2, 438);
  }

  private renderProject(project: ProjectItem): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const viewTop = this.headerH;
    const viewH = h - this.headerH - this.footerH;

    // 1. 内容视口裁剪区（真实在 CRT 玻璃内滚动）
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, viewTop, w, viewH);
    ctx.clip();

    if (project.pages.length === 0) {
      this.maxScrollY = 0;
      ctx.fillStyle = '#edf7ee';
      ctx.font = '600 32px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(project.title, w / 2, viewTop + viewH * 0.42);

      ctx.fillStyle = '#a4cab6';
      ctx.font = '22px "PingFang SC", sans-serif';
      ctx.fillText('示例占位作品带 · 可在 config/projects.ts 中替换正式作品', w / 2, viewTop + viewH * 0.54);
    } else {
      const idx = this.getCurrentPageIndex(project);
      const page = project.pages[idx];
      const img = this.imageCache.get(page.image);

      if (!img) {
        this.preloadCurrentAndNext(project);
      }

      if (img && img.complete && img.naturalWidth > 0) {
        const padX = 26;
        const drawW = w - padX * 2 - 14; // 右侧留 14px 给滚动条
        const scale = drawW / img.naturalWidth;
        const drawH = img.naturalHeight * scale;
        const contentPadY = 20;

        this.maxScrollY = Math.max(0, drawH + contentPadY * 2 - viewH);
        this.scrollY = THREE.MathUtils.clamp(this.scrollY, 0, this.maxScrollY);
        this.targetScrollY = THREE.MathUtils.clamp(this.targetScrollY, 0, this.maxScrollY);

        // 浅灰阅读底板 + 清晰白底长图
        ctx.fillStyle = '#101b19';
        ctx.fillRect(0, viewTop, w, viewH);

        const drawY = viewTop + contentPadY - this.scrollY;
        ctx.drawImage(img, padX, drawY, drawW, drawH);

        // 右侧复古细滚动条
        if (this.maxScrollY > 4) {
          const trackX = w - 16;
          const trackY = viewTop + 10;
          const trackH = viewH - 20;
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          this.fillRoundRect(trackX, trackY, 6, trackH, 3, 'rgba(255,255,255,0.12)');

          const thumbH = Math.max(44, (viewH / (drawH + contentPadY * 2)) * trackH);
          const ratio = this.scrollY / this.maxScrollY;
          const thumbY = trackY + ratio * (trackH - thumbH);
          this.fillRoundRect(trackX, thumbY, 6, thumbH, 3, '#f0c46c');
        }
      } else {
        this.maxScrollY = 0;
        ctx.fillStyle = '#a4cab6';
        ctx.font = '24px "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`正在载入第 ${idx + 1} 页高清画面…`, w / 2, viewTop + viewH / 2);
      }
    }
    ctx.restore();

    // 2. 顶部复古系统标题栏
    ctx.fillStyle = '#0c1614';
    ctx.fillRect(0, 0, w, this.headerH);
    ctx.strokeStyle = 'rgba(154,198,173,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, this.headerH);
    ctx.lineTo(w, this.headerH);
    ctx.stroke();

    ctx.fillStyle = project.accentColor;
    ctx.fillRect(20, 18, 8, 32);

    ctx.fillStyle = '#eef7ed';
    ctx.font = '600 24px "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(project.title, 40, this.headerH / 2);

    // 顶部右侧操作按钮（展开全屏 / 退带）
    this.drawButton({ id: 'expand', x: w - 252, y: 14, w: 126, h: 40, label: '展开全屏' });
    this.drawButton({ id: 'eject', x: w - 114, y: 14, w: 94, h: 40, label: '退 带' });

    // 3. 底部翻页与滚轮提示栏
    const footerY = h - this.footerH;
    ctx.fillStyle = '#0c1614';
    ctx.fillRect(0, footerY, w, this.footerH);
    ctx.strokeStyle = 'rgba(154,198,173,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, footerY);
    ctx.lineTo(w, footerY);
    ctx.stroke();

    const total = project.pages.length;
    const idx = this.getCurrentPageIndex(project);
    this.drawButton({
      id: 'prev',
      x: 24,
      y: footerY + 13,
      w: 136,
      h: 40,
      label: '◀ 上一页',
      disabled: total === 0 || idx === 0,
    });

    this.drawButton({
      id: 'next',
      x: w - 160,
      y: footerY + 13,
      w: 136,
      h: 40,
      label: '下一页 ▶',
      disabled: total === 0 || idx >= total - 1,
    });

    ctx.fillStyle = '#d3eadb';
    ctx.font = '600 22px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const centerText =
      total > 0
        ? `第 ${idx + 1} / ${total} 页  ·  滚轮上下浏览长图  ·  点击画面放大`
        : '示例带';
    ctx.fillText(centerText, w / 2, footerY + this.footerH / 2);
  }

  private drawButton(btn: CrtButtonRect): void {
    this.buttons.push(btn);
    const ctx = this.ctx;
    const isHover = this.hoveredButtonId === btn.id && !btn.disabled;

    const fill = btn.disabled
      ? 'rgba(28, 42, 38, 0.5)'
      : isHover
        ? '#2e5147'
        : '#1a302a';
    const stroke = btn.disabled
      ? 'rgba(154, 198, 173, 0.14)'
      : isHover
        ? '#b8ebd0'
        : 'rgba(154, 198, 173, 0.36)';

    this.fillRoundRect(btn.x, btn.y, btn.w, btn.h, 8, fill);
    this.strokeRoundRect(btn.x, btn.y, btn.w, btn.h, 8, stroke, 2);

    ctx.fillStyle = btn.disabled ? 'rgba(210, 230, 218, 0.35)' : '#eef7ed';
    ctx.font = '500 20px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(btn.label, btn.x + btn.w / 2, btn.y + btn.h / 2 + 1);
  }

  private drawCrtGlassEffects(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // 极细腻 CRT 扫描线（不影响正文与作品图清晰度）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    for (let y = 0; y < h; y += 4) {
      ctx.fillRect(0, y, w, 1);
    }

    // 四周轻微 CRT 暗角玻璃感
    const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.36, w / 2, h / 2, w * 0.64);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  private fillRoundRect(x: number, y: number, w: number, h: number, r: number, color: string): void {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }

  private strokeRoundRect(x: number, y: number, w: number, h: number, r: number, color: string, lw: number): void {
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
  }
}
