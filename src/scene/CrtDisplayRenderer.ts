import * as THREE from 'three';
import { PROJECTS, type ProjectItem } from '../config/projects';
import { PROFILE } from '../config/profile';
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
  /** 打开外部链接（简历 PDF / mailto） */
  onOpenExternal?: (url: string) => void;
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
  /** 经典 1-bit 外观 */
  private classic = false;
  /** 屏内浮层：简历 / 邮件 */
  private overlay: 'resume' | 'mail' | null = null;
  /** Dock 图标的放大系数（悬停联动） */
  private readonly dockScale = new Map<string, number>();
  private dockHover: string | null = null;

  // 布局常量
  // —— 桌面版式（1024×768 画布内）——
  /** 窗口外框 */
  private readonly win = { x: 44, y: 38, w: 936, h: 620 };
  /** 标题栏高度 */
  private readonly titleH = 34;
  /** 顶部菜单栏高度 */
  private readonly menuH = 30;

  /** 窗口内容区（标题栏之下） */
  private get body(): { x: number; y: number; w: number; h: number } {
    return { x: this.win.x, y: this.win.y + this.titleH, w: this.win.w, h: this.win.h - this.titleH };
  }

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

  /** 供调试/短链直开：切外观或直接打开某个面板 */
  public setClassic(enabled: boolean): void {
    this.classic = enabled;
    this.dirty = true;
  }

  public openPanel(panel: 'resume' | 'mail' | null): void {
    this.overlay = panel;
    this.dirty = true;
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
      this.dockHover = hitId && hitId.startsWith('dock_') ? hitId : null;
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
      py > this.body.y &&
      py < this.body.y + this.body.h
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
      py > this.body.y &&
      py < this.body.y + this.body.h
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
    } else if (btn.id === 'theme_toggle') {
      this.classic = !this.classic;
      this.dirty = true;
    } else if (btn.id === 'overlay_close') {
      this.overlay = null;
      this.dirty = true;
    } else if (btn.id === 'dock_resume') {
      this.overlay = this.overlay === 'resume' ? null : 'resume';
      this.dirty = true;
    } else if (btn.id === 'dock_mail') {
      this.overlay = this.overlay === 'mail' ? null : 'mail';
      this.dirty = true;
    } else if (btn.id === 'open_resume' && PROFILE.resumeUrl) {
      this.actions.onOpenExternal?.(PROFILE.resumeUrl);
    } else if (btn.id === 'compose_mail' && PROFILE.email) {
      this.actions.onOpenExternal?.(`mailto:${PROFILE.email}`);
    } else if (btn.id === 'win_close' || btn.id === 'dock_finder' || btn.id === 'dock_trash') {
      this.overlay = null;
      this.actions.onEjectTape();
    } else if (btn.id === 'dock_projects') {
      if (this.project) this.actions.onEjectTape();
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

    // Dock 放大：悬停图标最大，左右邻居稍微跟着起来，仿 macOS 的联动
    const order = ['dock_finder', 'dock_projects', 'dock_resume', 'dock_mail', 'dock_trash'];
    const hoverIdx = this.dockHover ? order.indexOf(this.dockHover) : -1;
    for (let i = 0; i < order.length; i++) {
      const id = order[i];
      const dist = hoverIdx < 0 ? 99 : Math.abs(i - hoverIdx);
      const target = dist === 0 ? 1.32 : dist === 1 ? 1.12 : 1;
      const current = this.dockScale.get(id) ?? 1;
      if (Math.abs(target - current) > 0.002) {
        this.dockScale.set(id, THREE.MathUtils.lerp(current, target, Math.min(1, dt * 12)));
        this.dirty = true;
      } else if (current !== target) {
        this.dockScale.set(id, target);
        this.dirty = true;
      }
    }

    if (!this.dirty) return;
    this.dirty = false;
    this.render(elapsedTime);
  }

  /** 现代（深色）与经典（1-bit 黑白）两套配色，只换 chrome，不动作品图 */
  private get ui() {
    return this.classic
      ? {
          text: '#000000',
          textDim: 'rgba(0,0,0,0.72)',
          panel: '#ffffff',
          panelAlt: '#dcdcdc',
          stroke: '#000000',
          hairline: 'rgba(0,0,0,0.45)',
          btnFill: '#ffffff',
          btnFillHover: '#d8d8d8',
          btnStroke: '#111111',
          btnStrokeHover: '#111111',
          btnText: '#111111',
          disabledFill: '#f2f2f2',
          disabledText: '#a0a0a0',
          accent: '#111111',
        }
      : {
          text: '#f0f7ef',
          textDim: 'rgba(240,247,239,0.66)',
          panel: 'rgba(20,30,28,0.97)',
          panelAlt: 'rgba(30,44,40,0.95)',
          stroke: 'rgba(180,215,196,0.22)',
          hairline: 'rgba(180,215,196,0.18)',
          btnFill: '#1a302a',
          btnFillHover: '#2e5147',
          btnStroke: 'rgba(154,198,173,0.36)',
          btnStrokeHover: '#b8ebd0',
          btnText: '#eef7ed',
          disabledFill: 'rgba(28,42,38,0.5)',
          disabledText: 'rgba(210,230,218,0.35)',
          accent: '#f0c46c',
        };
  }

  private render(time: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    this.buttons = [];

    if (!this.powerOn) {
      ctx.fillStyle = '#05080a';
      ctx.fillRect(0, 0, w, h);
      this.drawCrtGlassEffects();
      this.texture.needsUpdate = true;
      return;
    }

    this.drawWallpaper(time);

    if (this.phase === 'reading' && this.project) {
      this.drawReadingWindow(time, this.project);
    } else if (this.phase === 'loaded' && this.project) {
      this.drawProjectWindow(this.project);
    } else {
      this.drawIdleDesktop(time);
    }

    if (this.overlay) this.drawOverlay(this.overlay);

    this.drawDock();
    this.drawMenuBar();
    this.drawCrtGlassEffects();
    this.texture.needsUpdate = true;
  }

  /** 桌面壁纸：深色渐变 + 两团柔光，模拟一张 macOS 风格的暗色壁纸 */
  private drawWallpaper(time: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    if (this.classic) {
      // 经典 Mac：白底 + 50% 灰点阵，是最容易认出来的那层"桌面"
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#8f8f8f';
      for (let y = 0; y < h; y += 4) {
        for (let x = (y / 4) % 2 === 0 ? 0 : 2; x < w; x += 4) {
          ctx.fillRect(x, y, 2, 2);
        }
      }
      return;
    }

    const bg = ctx.createLinearGradient(0, 0, w * 0.4, h);
    bg.addColorStop(0, '#12211f');
    bg.addColorStop(0.55, '#0d1a1c');
    bg.addColorStop(1, '#0a1216');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const glow = (cx: number, cy: number, r: number, color: string) => {
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    };
    const drift = Math.sin(time * 0.12) * 14;
    glow(300 + drift, 250, 420, 'rgba(54,120,104,0.36)');
    glow(820 - drift, 560, 380, 'rgba(196,148,72,0.20)');
  }

  /** 顶部菜单栏：苹果标 + 应用名 + 菜单 + 右侧时间 */
  private drawMenuBar(): void {
    const ctx = this.ctx;
    const w = this.width;
    const ui = this.ui;

    ctx.fillStyle = this.classic ? '#ffffff' : 'rgba(9,15,14,0.94)';
    ctx.fillRect(0, 0, w, this.menuH);
    ctx.fillStyle = this.classic ? '#111111' : 'rgba(160,200,180,0.16)';
    ctx.fillRect(0, this.menuH - 1, w, 1);

    this.drawAppleGlyph(21, this.menuH / 2 + 1, 0.9, ui.text);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = ui.text;
    ctx.font = '700 16px "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.fillText('Finder', 40, this.menuH / 2 + 1);

    ctx.font = '500 15px "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.fillStyle = ui.textDim;
    let mx = 104;
    for (const item of ['文件', '编辑', '显示', '前往', '窗口', '帮助']) {
      ctx.fillText(item, mx, this.menuH / 2 + 1);
      mx += 38;
    }

    // 外观切换（屏内也能点）
    const toggleW = 92;
    const toggleX = w - 258;
    const toggleHover = this.hoveredButtonId === 'theme_toggle';
    this.fillRoundRect(toggleX, 4, toggleW, this.menuH - 8, 6, toggleHover ? ui.btnFillHover : 'rgba(0,0,0,0)');
    this.strokeRoundRect(
      toggleX,
      4,
      toggleW,
      this.menuH - 8,
      6,
      this.classic ? '#111111' : 'rgba(240,247,239,0.28)',
      1.2
    );
    ctx.fillStyle = ui.text;
    ctx.font = '500 13px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.classic ? '经典外观' : '现代外观', toggleX + toggleW / 2, this.menuH / 2 + 1);
    this.buttons.push({ id: 'theme_toggle', x: toggleX, y: 3, w: toggleW, h: this.menuH - 6, label: '切换外观' });

    const now = new Date();
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
    const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    ctx.textAlign = 'right';
    ctx.font = '500 15px "PingFang SC", "Helvetica Neue", sans-serif';
    ctx.fillStyle = ui.text;
    ctx.fillText(clock, w - 18, this.menuH / 2 + 1);
    ctx.fillStyle = ui.textDim;
    ctx.font = '500 14px "PingFang SC", sans-serif';
    ctx.fillText(`${now.getMonth() + 1}月${now.getDate()}日 ${week}`, w - 66, this.menuH / 2 + 1);

    // 电量 + Wi-Fi
    this.strokeRoundRect(w - 236, this.menuH / 2 - 5, 22, 11, 3, ui.textDim, 1.6);
    ctx.fillStyle = this.classic ? '#111111' : 'rgba(240,247,239,0.7)';
    ctx.fillRect(w - 234, this.menuH / 2 - 3, 15, 7);
    ctx.fillRect(w - 212, this.menuH / 2 - 2, 2, 5);

    ctx.strokeStyle = ui.textDim;
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(w - 262, this.menuH / 2 + 5, 3 + i * 3.4, Math.PI * 1.18, Math.PI * 1.82);
      ctx.stroke();
    }
  }

  /** 一个小小的苹果剪影，够小就够像 */
  private drawAppleGlyph(cx: number, cy: number, scale: number, color = '#eef6ee'): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.bezierCurveTo(-6, -7, -9, -1, -8, 4);
    ctx.bezierCurveTo(-7, 9, -3, 12, 0, 11);
    ctx.bezierCurveTo(3, 12, 7, 9, 8, 4);
    ctx.bezierCurveTo(9, -1, 6, -7, 0, -3);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(2.4, -6.4, 3.2, 1.7, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 底部 Dock：一排圆角图标，悬停会轻微上浮 */
  private drawDock(): void {
    const ctx = this.ctx;
    const w = this.width;
    const ui = this.ui;
    const icons: Array<{ id: string; glyph: 'finder' | 'folder' | 'doc' | 'mail' | 'trash'; label: string }> = [
      { id: 'dock_finder', glyph: 'finder', label: 'Finder' },
      { id: 'dock_projects', glyph: 'folder', label: '项目' },
      { id: 'dock_resume', glyph: 'doc', label: '简历' },
      { id: 'dock_mail', glyph: 'mail', label: '邮件' },
      { id: 'dock_trash', glyph: 'trash', label: '退盘' },
    ];
    const size = 52;
    const gap = 16;
    const pad = 16;
    // 悬停时被放大的图标会更宽，这里给底部胶囊留出足够内边距
    const totalW = icons.length * size + (icons.length - 1) * gap + pad * 2 + 48;
    const x0 = (w - totalW) / 2;
    const y0 = this.height - 82;

    this.fillRoundRect(x0, y0, totalW, 74, this.classic ? 4 : 20, this.classic ? '#ffffff' : 'rgba(18,28,26,0.72)');
    this.strokeRoundRect(
      x0,
      y0,
      totalW,
      74,
      this.classic ? 4 : 20,
      this.classic ? '#111111' : 'rgba(160,200,180,0.22)',
      this.classic ? 2 : 1.5
    );

    const baseX = x0 + pad + 24;
    icons.forEach((icon, i) => {
      const scale = this.dockScale.get(icon.id) ?? 1;
      const s = size * scale;
      const bx = baseX + i * (size + gap) + (size - s) / 2;
      const by = y0 + 11 + (size - s);
      const hover = this.dockHover === icon.id;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(bx, by, s, s, 13 * scale);
      ctx.clip();
      ctx.filter = this.classic ? 'grayscale(1) contrast(1.15)' : 'none';
      this.drawDockGlyph(icon.glyph, bx, by, s);
      ctx.filter = 'none';
      ctx.restore();

      this.strokeRoundRect(
        bx,
        by,
        s,
        s,
        13 * scale,
        this.classic ? '#111111' : hover ? 'rgba(240,247,239,0.4)' : 'rgba(0,0,0,0.28)',
        this.classic ? 1.6 : 1.4
      );

      if (this.phase === 'loaded' && icon.id === 'dock_projects') {
        ctx.fillStyle = this.classic ? '#111111' : 'rgba(240,247,239,0.75)';
        ctx.beginPath();
        ctx.arc(bx + s / 2, y0 + 68, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }

      this.buttons.push({ id: icon.id, x: bx, y: by, w: s, h: s, label: icon.label });
    });

    // 悬停标签，仿 macOS 的 tooltip
    if (this.dockHover) {
      const idx = icons.findIndex((i) => i.id === this.dockHover);
      if (idx >= 0) {
        const label = icons[idx].label;
        const scale = this.dockScale.get(this.dockHover) ?? 1;
        const cx = baseX + idx * (size + gap) + size / 2;
        ctx.font = '500 15px "PingFang SC", sans-serif';
        const tw = ctx.measureText(label).width + 22;
        const ty = y0 - 14;
        this.fillRoundRect(cx - tw / 2, ty - 20, tw, 26, 8, this.classic ? '#ffffff' : 'rgba(12,20,18,0.9)');
        this.strokeRoundRect(
          cx - tw / 2,
          ty - 20,
          tw,
          26,
          8,
          this.classic ? '#111111' : 'rgba(160,200,180,0.28)',
          1.2
        );
        ctx.fillStyle = ui.text;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, ty - 6);
        void scale;
      }
    }
  }

  private drawDockGlyph(glyph: 'finder' | 'folder' | 'doc' | 'mail' | 'trash', x: number, y: number, size: number): void {
    const ctx = this.ctx;
    const s = size;

    if (glyph === 'finder') {
      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, '#dfe9f5');
      g.addColorStop(1, '#a9bed6');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = '#2b3b52';
      ctx.fillRect(x + 15, y + 17, 3.2, 9);
      ctx.fillRect(x + s - 18, y + 17, 3.2, 9);
      ctx.strokeStyle = '#2b3b52';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x + s / 2, y + s / 2 + 2, 10, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();
      return;
    }

    if (glyph === 'folder') {
      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, '#6fb4e8');
      g.addColorStop(1, '#3d7fbf');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = '#79c3f6';
      ctx.beginPath();
      ctx.moveTo(x + 12, y + 16);
      ctx.lineTo(x + 22, y + 16);
      ctx.lineTo(x + 25, y + 21);
      ctx.lineTo(x + 40, y + 21);
      ctx.lineTo(x + 40, y + 34);
      ctx.lineTo(x + 12, y + 34);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#cfe8fb';
      ctx.fillRect(x + 12, y + 34, 28, 6);
      return;
    }

    if (glyph === 'doc') {
      ctx.fillStyle = '#e9edf1';
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = '#c9d2da';
      ctx.fillRect(x + 16, y + 9, 20, 34);
      ctx.fillStyle = '#8b98a4';
      for (let i = 0; i < 5; i++) ctx.fillRect(x + 19, y + 15 + i * 5, 14, 1.8);
      return;
    }

    if (glyph === 'mail') {
      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, '#79c6e8');
      g.addColorStop(1, '#3d84b8');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = '#f2f7fa';
      ctx.fillRect(x + 11, y + 18, 30, 18);
      ctx.strokeStyle = '#3d84b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + 11, y + 19);
      ctx.lineTo(x + 26, y + 29);
      ctx.lineTo(x + 41, y + 19);
      ctx.stroke();
      return;
    }

    // trash
    const g = ctx.createLinearGradient(x, y, x, y + s);
    g.addColorStop(0, '#9aa8b4');
    g.addColorStop(1, '#6c7a86');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = '#e6ecf1';
    ctx.beginPath();
    ctx.moveTo(x + 15, y + 18);
    ctx.lineTo(x + 37, y + 18);
    ctx.lineTo(x + 34, y + 40);
    ctx.lineTo(x + 18, y + 40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#b9c6d0';
    ctx.fillRect(x + 12, y + 14, 28, 4);
  }

  /** 空仓时的桌面：右侧两个桌面图标 + 中间一个 Finder 窗口列出三张软盘 */
  private drawIdleDesktop(time: number): void {
    const ctx = this.ctx;
    const ui = this.ui;

    // 窗口高度按内容收口，露出一圈壁纸，才像"桌面上开着一个窗口"
    const win = { x: this.win.x, y: 56, w: this.win.w, h: 96 + PROJECTS.length * 96 };
    this.drawWindowFrame('项目 — Finder', time, 'win_close', win);

    const bodyX = win.x + 8;
    const bodyY = win.y + this.titleH + 8;
    const bodyW = win.w - 16;

    ctx.fillStyle = ui.textDim;
    ctx.font = '500 15px "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('桌面 › 项目', bodyX + 6, bodyY + 8);

    let cardY = bodyY + 30;
    for (const p of PROJECTS) {
      const rect: CrtButtonRect = {
        id: `pick_${p.id}`,
        x: bodyX + 4,
        y: cardY,
        w: bodyW - 8,
        h: 84,
        label: p.title,
        payload: p.id,
      };
      this.buttons.push(rect);
      const hover = this.hoveredButtonId === rect.id;

      const cardR = this.classic ? 3 : 10;
      this.fillRoundRect(
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        cardR,
        this.classic ? (hover ? '#111111' : '#ffffff') : hover ? 'rgba(76,132,116,0.5)' : 'rgba(255,255,255,0.05)'
      );
      this.strokeRoundRect(
        rect.x,
        rect.y,
        rect.w,
        rect.h,
        cardR,
        this.classic ? '#111111' : hover ? 'rgba(180,225,205,0.55)' : 'rgba(180,225,205,0.14)',
        this.classic ? 1.6 : 1.5
      );

      // 软盘缩略图
      const iconX = rect.x + 16;
      const iconY = rect.y + 16;
      this.fillRoundRect(iconX, iconY, 52, 52, 8, '#23282f');
      this.fillRoundRect(iconX + 8, iconY + 6, 36, 22, 3, '#e8e3d5');
      this.fillRoundRect(iconX + 14, iconY + 34, 24, 10, 2, p.accentColor);

      ctx.fillStyle = this.classic ? (hover ? '#ffffff' : '#111111') : '#f1f8f0';
      ctx.font = '600 21px "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(p.title, iconX + 68, rect.y + 34);

      ctx.fillStyle = this.classic ? (hover ? '#ffffff' : 'rgba(0,0,0,0.8)') : 'rgba(206,230,214,0.66)';
      ctx.font = '500 16px "PingFang SC", sans-serif';
      ctx.fillText(
        `${p.period} · ${p.role}${p.pages.length ? ` · 共 ${p.pages.length} 页` : ''}`,
        iconX + 68,
        rect.y + 60
      );

      ctx.fillStyle = p.accentColor;
      ctx.beginPath();
      ctx.arc(rect.x + rect.w - 26, rect.y + rect.h / 2, 5, 0, Math.PI * 2);
      ctx.fill();

      cardY += 96;
    }

    ctx.fillStyle = ui.textDim;
    ctx.font = '500 15px "PingFang SC", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('提示：把桌上的软盘插进驱动口，或用鼠标点上面的条目', bodyX + 6, cardY + 4);
  }

  /** 通用窗口框：阴影 + 标题栏 + 红绿灯 */
  private drawWindowFrame(
    title: string,
    time: number,
    closeId?: string,
    rect: { x: number; y: number; w: number; h: number } = this.win
  ): void {
    const ctx = this.ctx;
    const ui = this.ui;
    const win = rect;
    const radius = this.classic ? 3 : 14;

    ctx.save();
    ctx.shadowColor = this.classic ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = this.classic ? 6 : 28;
    ctx.shadowOffsetY = this.classic ? 3 : 12;
    this.fillRoundRect(win.x, win.y, win.w, win.h, radius, ui.panel);
    ctx.restore();

    this.strokeRoundRect(win.x, win.y, win.w, win.h, radius, ui.stroke, this.classic ? 2 : 1.5);

    // 标题栏：经典外观用黑白相间的细条纹，现代外观用渐变
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(win.x, win.y, win.w, this.titleH + 12, this.classic ? [3, 3, 0, 0] : [14, 14, 0, 0]);
    ctx.clip();
    if (this.classic) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(win.x, win.y, win.w, this.titleH);
      ctx.fillStyle = '#111111';
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(win.x, win.y + i * 6 + 1, win.w, 2);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(win.x + win.w / 2 - Math.max(90, ctx.measureText(title).width / 2 + 14), win.y + 6, 0, 0);
    } else {
      const tg = ctx.createLinearGradient(win.x, win.y, win.x, win.y + this.titleH);
      tg.addColorStop(0, 'rgba(48,66,60,0.95)');
      tg.addColorStop(1, 'rgba(30,44,40,0.95)');
      ctx.fillStyle = tg;
      ctx.fillRect(win.x, win.y, win.w, this.titleH);
    }
    ctx.restore();

    ctx.fillStyle = this.classic ? '#111111' : 'rgba(180,215,196,0.18)';
    ctx.fillRect(win.x, win.y + this.titleH, win.w, this.classic ? 2 : 1);

    // 红绿灯（经典外观退化成左上角一个方形的关闭框）
    if (this.classic) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(win.x + 10, win.y + 9, 16, 16);
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(win.x + 10, win.y + 9, 16, 16);
      if (closeId) {
        this.buttons.push({ id: closeId, x: win.x + 8, y: win.y + 7, w: 20, h: 20, label: '关闭' });
      }
    } else {
      const lights: Array<{ color: string; id?: string }> = [
        { color: '#f0625c', id: closeId },
        { color: '#f0b84c' },
        { color: '#63c66a' },
      ];
      lights.forEach((light, i) => {
        const cx = win.x + 20 + i * 20;
        const cy = win.y + this.titleH / 2;
        ctx.fillStyle = light.color;
        ctx.beginPath();
        ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        if (light.id) {
          this.buttons.push({ id: light.id, x: cx - 12, y: cy - 12, w: 24, h: 24, label: '关闭' });
        }
      });
    }

    // 标题文字（经典外观做成压在白底上的小标签）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 17px "PingFang SC", sans-serif';
    const tw = ctx.measureText(title).width;
    if (this.classic) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(win.x + win.w / 2 - tw / 2 - 12, win.y + 8, tw + 24, this.titleH - 16);
    }
    ctx.fillStyle = this.classic ? '#111111' : 'rgba(240,247,239,0.9)';
    ctx.fillText(title, win.x + win.w / 2, win.y + this.titleH / 2 + 1);

    void time;
  }

  /** 读盘中的小窗口 */
  private drawReadingWindow(time: number, project: ProjectItem): void {
    const ctx = this.ctx;
    const w = this.width;
    const winW = 460;
    const winH = 180;
    const x = (w - winW) / 2;
    const y = 260;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 24;
    this.fillRoundRect(x, y, winW, winH, 14, 'rgba(20,30,28,0.97)');
    ctx.restore();
    this.strokeRoundRect(x, y, winW, winH, 14, 'rgba(180,215,196,0.22)', 1.5);

    ctx.fillStyle = 'rgba(240,247,239,0.9)';
    ctx.font = '600 20px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`正在读取《${project.title}》`, x + winW / 2, y + 52);

    const barW = winW - 96;
    const barX = x + 48;
    this.strokeRoundRect(barX, y + 84, barW, 14, 7, 'rgba(180,215,196,0.3)', 1.5);
    const prog = (Math.sin(time * 9) * 0.5 + 0.5) * 0.5 + 0.38;
    this.fillRoundRect(barX + 3, y + 87, (barW - 6) * prog, 8, 4, '#f0c46c');

    ctx.fillStyle = 'rgba(190,220,200,0.6)';
    ctx.font = '500 14px ui-monospace, Menlo, monospace';
    ctx.fillText('READING DISK SECTORS…', x + winW / 2, y + 128);
  }

  /** 作品窗口：window 框内滚动长图，底部翻页条 */
  private drawProjectWindow(project: ProjectItem): void {
    const ctx = this.ctx;
    const body = this.body;
    const title = `${project.title}${project.pages.length ? ` — 共 ${project.pages.length} 页` : ''}`;
    this.drawWindowFrame(title, 0, 'win_close');

    const footerH = 46;
    const contentH = body.h - footerH;

    ctx.save();
    ctx.beginPath();
    ctx.rect(body.x, body.y, body.w, contentH);
    ctx.clip();

    if (project.pages.length === 0) {
      this.maxScrollY = 0;
      ctx.fillStyle = '#eef6ef';
      ctx.font = '600 30px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(project.title, body.x + body.w / 2, body.y + contentH * 0.42);

      ctx.fillStyle = 'rgba(190,220,200,0.66)';
      ctx.font = '20px "PingFang SC", sans-serif';
      ctx.fillText('示例占位软盘 · 可在 config/projects.ts 中替换正式作品', body.x + body.w / 2, body.y + contentH * 0.54);
    } else {
      const idx = this.getCurrentPageIndex(project);
      const page = project.pages[idx];
      const img = this.imageCache.get(page.image);

      if (!img) this.preloadCurrentAndNext(project);

      if (img && img.complete && img.naturalWidth > 0) {
        const padX = 18;
        const drawW = body.w - padX * 2 - 16;
        const scale = drawW / img.naturalWidth;
        const drawH = img.naturalHeight * scale;
        const contentPadY = 16;

        this.maxScrollY = Math.max(0, drawH + contentPadY * 2 - contentH);
        this.scrollY = THREE.MathUtils.clamp(this.scrollY, 0, this.maxScrollY);
        this.targetScrollY = THREE.MathUtils.clamp(this.targetScrollY, 0, this.maxScrollY);

        const drawY = body.y + contentPadY - this.scrollY;
        ctx.drawImage(img, body.x + padX, drawY, drawW, drawH);

        if (this.maxScrollY > 4) {
          const trackX = body.x + body.w - 14;
          const trackY = body.y + 10;
          const trackH = contentH - 20;
          this.fillRoundRect(trackX, trackY, 6, trackH, 3, 'rgba(255,255,255,0.12)');
          const thumbH = Math.max(44, (contentH / (drawH + contentPadY * 2)) * trackH);
          const ratio = this.scrollY / this.maxScrollY;
          this.fillRoundRect(trackX, trackY + ratio * (trackH - thumbH), 6, thumbH, 3, '#f0c46c');
        }
      } else {
        this.maxScrollY = 0;
        ctx.fillStyle = 'rgba(190,220,200,0.8)';
        ctx.font = '22px "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`正在载入第 ${idx + 1} 页高清画面…`, body.x + body.w / 2, body.y + contentH / 2);
      }
    }
    ctx.restore();

    // 底部工具栏
    const footerY = body.y + contentH;
    ctx.fillStyle = 'rgba(26,38,35,0.96)';
    ctx.fillRect(body.x, footerY, body.w, footerH);
    ctx.fillStyle = 'rgba(180,215,196,0.18)';
    ctx.fillRect(body.x, footerY, body.w, 1);

    const total = project.pages.length;
    const idx = this.getCurrentPageIndex(project);

    this.drawButton({
      id: 'prev',
      x: body.x + 16,
      y: footerY + 7,
      w: 112,
      h: 32,
      label: '◀ 上一页',
      disabled: total === 0 || idx === 0,
    });
    this.drawButton({
      id: 'eject',
      x: body.x + body.w / 2 - 62,
      y: footerY + 7,
      w: 124,
      h: 32,
      label: '退出软盘',
    });
    this.drawButton({
      id: 'next',
      x: body.x + body.w - 128,
      y: footerY + 7,
      w: 112,
      h: 32,
      label: '下一页 ▶',
      disabled: total === 0 || idx >= total - 1,
    });
  }

  private drawButton(btn: CrtButtonRect): void {
    this.buttons.push(btn);
    const ctx = this.ctx;
    const ui = this.ui;
    const isHover = this.hoveredButtonId === btn.id && !btn.disabled;

    const fill = btn.disabled ? ui.disabledFill : isHover ? ui.btnFillHover : ui.btnFill;
    const stroke = btn.disabled ? ui.hairline : isHover ? ui.btnStrokeHover : ui.btnStroke;

    this.fillRoundRect(btn.x, btn.y, btn.w, btn.h, this.classic ? 3 : 8, fill);
    this.strokeRoundRect(btn.x, btn.y, btn.w, btn.h, this.classic ? 3 : 8, stroke, this.classic ? 1.6 : 2);

    ctx.fillStyle = btn.disabled ? ui.disabledText : ui.btnText;
    ctx.font = '500 20px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(btn.label, btn.x + btn.w / 2, btn.y + btn.h / 2 + 1);
  }

  /** 简历 / 邮件浮层：内容全部读 PROFILE，改配置就同步 */
  private drawOverlay(kind: 'resume' | 'mail'): void {
    const ctx = this.ctx;
    const rect = { x: 112, y: 92, w: 800, h: 512 };
    this.drawWindowFrame(kind === 'resume' ? '简历 — 预览' : '邮件 — 联系方式', 0, 'overlay_close', rect);

    const left = rect.x + 52;
    const top = rect.y + this.titleH + 40;
    const maxW = rect.w - 104;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    if (kind === 'resume') {
      ctx.fillStyle = this.classic ? '#111111' : '#f4fbf2';
      ctx.font = '700 40px "PingFang SC", sans-serif';
      ctx.fillText(PROFILE.name || '姓名待填写', left, top);

      ctx.fillStyle = this.classic ? 'rgba(17,17,17,0.7)' : 'rgba(240,247,239,0.72)';
      ctx.font = '500 20px "PingFang SC", sans-serif';
      ctx.fillText([PROFILE.role, PROFILE.city].filter(Boolean).join(' · '), left, top + 54);

      ctx.fillStyle = this.classic ? '#111111' : 'rgba(240,247,239,0.86)';
      ctx.font = '400 20px "PingFang SC", sans-serif';
      const intro = PROFILE.intro || '一句话简介待填写：在 src/config/profile.ts 里补上 intro。';
      let ty = top + 96;
      for (const line of this.wrapText(intro, maxW, '400 20px "PingFang SC", sans-serif')) {
        ctx.fillText(line, left, ty);
        ty += 34;
      }

      ty += 10;
      ctx.fillStyle = this.classic ? '#111111' : 'rgba(180,215,196,0.24)';
      ctx.fillRect(left, ty, maxW, 1);
      ty += 26;

      const rows: Array<[string, string]> = [
        ['邮箱', PROFILE.email || '待填写'],
        ['微信', PROFILE.wechat || '待填写'],
        ['链接', PROFILE.links.length ? PROFILE.links.map((l) => `${l.label} ${l.url}`).join('   ·   ') : '待填写'],
      ];
      ctx.font = '400 19px "PingFang SC", sans-serif';
      for (const [k, v] of rows) {
        ctx.fillStyle = this.classic ? 'rgba(17,17,17,0.55)' : 'rgba(240,247,239,0.5)';
        ctx.fillText(k, left, ty);
        ctx.fillStyle = this.classic ? '#111111' : 'rgba(240,247,239,0.88)';
        ctx.fillText(v, left + 62, ty);
        ty += 36;
      }

      this.drawButton({
        id: 'open_resume',
        x: left,
        y: rect.y + rect.h - 88,
        w: 220,
        h: 52,
        label: PROFILE.resumeUrl ? '打开简历 PDF' : 'PDF 整理中',
        disabled: !PROFILE.resumeUrl,
      });
    } else {
      ctx.fillStyle = this.classic ? '#111111' : '#f4fbf2';
      ctx.font = '700 34px "PingFang SC", sans-serif';
      ctx.fillText('直接找我聊聊', left, top);

      ctx.fillStyle = this.classic ? 'rgba(17,17,17,0.68)' : 'rgba(240,247,239,0.7)';
      ctx.font = '400 19px "PingFang SC", sans-serif';
      ctx.fillText('邮件和微信都通，回复很快。', left, top + 50);

      let ty = top + 108;
      const pairs: Array<[string, string]> = [
        ['邮箱', PROFILE.email || '待填写'],
        ['微信', PROFILE.wechat || '待填写'],
      ];
      for (const [k, v] of pairs) {
        ctx.fillStyle = this.classic ? 'rgba(17,17,17,0.5)' : 'rgba(240,247,239,0.45)';
        ctx.font = '500 17px "PingFang SC", sans-serif';
        ctx.fillText(k, left, ty);
        ctx.fillStyle = this.classic ? '#111111' : '#f4fbf2';
        ctx.font = '600 26px "PingFang SC", sans-serif';
        ctx.fillText(v, left, ty + 26);
        ty += 82;
      }

      this.drawButton({
        id: 'compose_mail',
        x: left,
        y: rect.y + rect.h - 88,
        w: 200,
        h: 52,
        label: '写邮件',
        disabled: !PROFILE.email,
      });
    }

    ctx.fillStyle = this.classic ? 'rgba(17,17,17,0.45)' : 'rgba(240,247,239,0.34)';
    ctx.font = '400 15px "PingFang SC", sans-serif';
    ctx.fillText('内容来自 src/config/profile.ts，改一处，3D 与简版页同步', left, rect.y + rect.h - 30);
  }

  /** 按像素宽度折行，中英混排够用 */
  private wrapText(text: string, maxWidth: number, font: string): string[] {
    const ctx = this.ctx;
    ctx.font = font;
    const lines: string[] = [];
    let line = '';
    for (const ch of Array.from(text)) {
      const next = line + ch;
      if (ctx.measureText(next).width > maxWidth && line) {
        lines.push(line);
        line = ch;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    return lines;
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
