import * as THREE from 'three';
import { getProjectById } from '../config/catalog';
import type { ProjectItem } from '../config/projects';
import { PROFILE } from '../config/profile';
import { getDesktopItems, TRASH_ITEM, findDesktopItem, type DesktopItem, type DesktopItemKind } from '../config/desktop';
import type { TapeDeckPhase } from './TapeDeckController';

export interface CrtButtonRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  disabled?: boolean;
}

export interface CrtDisplayActions {
  /** 退出软驱里的那盘 */
  onEjectTape: () => void;
  /** 点作品长图：开高清大图 */
  onZoomImage: (src: string, caption: string) => void;
  /** 打开外部链接（简历 PDF / mailto） */
  onOpenExternal?: (url: string) => void;
}

type WinKind = 'finder' | 'page' | 'about' | 'trash';

interface Win {
  key: string;
  kind: WinKind;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  item: DesktopItem | null;
  project: ProjectItem | null;
  /** 由插软盘打开的页面：退盘时跟着关 */
  fromTape: boolean;
  /** 点右上角缩放框放大到整块屏幕了没 */
  zoomed?: boolean;
  /** 放大之前的窗口框，再点一次缩放框还原 */
  restore?: Rect | null;
  scroll: number;
  targetScroll: number;
  maxScroll: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FONT = '"PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
const MONO = 'ui-monospace, Menlo, monospace';
const INK = '#111111';
const PAPER = '#ffffff';
const DIM = '#6b6b6b';
/** 桌面：青色底 + 稍深的点阵，仿经典 Mac 的抖动桌面 */
const DESKTOP_A = '#0f807c';
const DESKTOP_B = '#0c716d';
/** 顶部菜单栏高度 */
const MENU_H = 30;
/** 窗口标题栏高度 */
const TITLE_H = 26;
/** 桌面图标：一格多大 */
const CELL_W = 100;
const CELL_H = 92;
const ICON = 54;

/**
 * 渲染在 3D 麦金塔屏幕里的仿经典 Mac OS 桌面（1024×768）。
 *
 * - 默认就是一个桌面：图标（个人介绍 / 项目 / 几个网页快捷方式 / 废纸篓）
 * - 点图标开窗：文件夹是 Finder 窗口，网页是带地址栏的浏览器窗口
 * - 窗口可以拖标题栏移动、点关闭框关掉、点窗体提到最前
 * - 插进软驱的那盘读完后，浏览器窗口自动打开对应项目的网页
 * - 全部内容来自 config/desktop.ts、profile.ts、projects.ts，这里只画壳子
 */
export class CrtDisplayRenderer {
  public readonly width = 1024;
  public readonly height = 768;
  public readonly texture: THREE.CanvasTexture;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly actions: CrtDisplayActions;
  private readonly dither: CanvasPattern | null;
  /** 桌面上摆的东西：个人介绍 / 项目文件夹 / 每个项目一个网页（后台新增的软盘会自动多出来） */
  private readonly desktopItems: DesktopItem[] = getDesktopItems();

  private powerOn = true;
  /** 插在软驱里的那盘 / 正在读的那盘 */
  private loadedProject: ProjectItem | null = null;
  private readingProject: ProjectItem | null = null;

  /** 打开着的窗口，最后一个在最上面 */
  private windows: Win[] = [];
  private cascade = 0;
  private selectedIcon: string | null = null;
  private drag: { win: Win; dx: number; dy: number; moved: boolean } | null = null;

  private readonly pageMemory = new Map<string, number>();
  private readonly scrollMemory = new Map<string, number>();
  private readonly imageCache = new Map<string, HTMLImageElement>();

  /** 上一帧画出来的可点区域；越靠后的越在上层 */
  private buttons: CrtButtonRect[] = [];
  private readonly childButtons = new Map<string, DesktopItem>();
  private hoveredButtonId: string | null = null;
  private pointerUv: { x: number; y: number } | null = null;
  private dirty = true;

  constructor(actions: CrtDisplayActions) {
    this.actions = actions;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    this.ctx = this.canvas.getContext('2d')!;
    this.dither = this.makeDither();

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

  /** 软驱的状态：读盘 / 读完 / 退盘 */
  public setState(phase: TapeDeckPhase, project: ProjectItem | null): void {
    if (phase === 'reading' && project) {
      this.readingProject = project;
    } else if (phase === 'loaded' && project) {
      this.readingProject = null;
      this.loadedProject = project;
      this.openPage(project, true);
    } else {
      this.readingProject = null;
      this.loadedProject = null;
      // 退盘：由软盘打开的页面跟着关掉
      this.windows = this.windows.filter((w) => !w.fromTape);
    }
    this.dirty = true;
  }

  /** 滚轮 / 触屏拖动：滚最上面那扇能滚的窗口 */
  public scrollBy(deltaY: number): void {
    if (!this.powerOn) return;
    const win = this.topScrollable();
    if (!win) return;
    win.targetScroll = THREE.MathUtils.clamp(win.targetScroll + deltaY, 0, win.maxScroll);
    this.rememberScroll(win);
    this.dirty = true;
  }

  /**
   * 屏幕里的内容是否已经滚到顶（没有可滚窗口也算到顶）。
   * 供「往回滚一下退出屏幕特写、回到桌面」判断：已经在顶就该把滚轮让给镜头。
   */
  public isAtScrollTop(): boolean {
    const win = this.topScrollable();
    if (!win) return true;
    return win.targetScroll <= 0.5;
  }

  /** 翻页：当前这扇浏览器窗口里的作品长图 */
  public stepPage(delta: number): void {
    if (!this.powerOn) return;
    const win = this.focusedPage();
    const project = win?.project;
    if (!win || !project || project.pages.length === 0) return;
    const cur = this.pageMemory.get(project.id) ?? 0;
    const next = Math.max(0, Math.min(project.pages.length - 1, cur + delta));
    if (next === cur) return;
    this.pageMemory.set(project.id, next);
    win.scroll = win.targetScroll = this.scrollMemory.get(this.scrollKey(project.id, next)) ?? 0;
    this.preload(project);
    this.dirty = true;
  }

  /**
   * 接收 Three.js Raycaster 的 UV (u: 0..1 左到右, v: 0..1 下到上)。
   * 拖动窗口时也走这里。返回当前是否悬停在可点控件上。
   */
  public setPointerUv(uv: THREE.Vector2 | null): { interactive: boolean; cursor: 'pointer' | 'grabbing' | 'default' } {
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

    const drag = this.drag;
    if (drag) {
      const nx = px - drag.dx;
      const ny = py - drag.dy;
      if (Math.abs(nx - drag.win.x) + Math.abs(ny - drag.win.y) > 3) {
        drag.moved = true;
        // 拖过已经铺满的窗口：维持当前宽高，但缩放状态清掉，下次点缩放框重新铺满
        drag.win.zoomed = false;
        drag.win.restore = null;
      }
      drag.win.x = Math.max(40 - drag.win.w, Math.min(this.width - 40, nx));
      drag.win.y = Math.max(MENU_H, Math.min(this.height - TITLE_H, ny));
      this.dirty = true;
      return { interactive: true, cursor: 'grabbing' };
    }

    const hit = this.hitButton(px, py);
    const hitId = hit && !hit.disabled ? hit.id : null;
    if (hitId !== this.hoveredButtonId) {
      this.hoveredButtonId = hitId;
      this.dirty = true;
    }
    return { interactive: hitId !== null, cursor: hitId !== null ? 'pointer' : 'default' };
  }

  /** 按下：按在标题栏上就开始拖窗口。返回 true = 这一下是拖窗口，不是滚动内容 */
  public pointerDownAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;
    this.pointerUv = { x: px, y: py };

    const hit = this.hitButton(px, py);
    if (!hit?.id.startsWith('win_title_')) return false;
    const win = this.windows.find((w) => `win_title_${w.key}` === hit.id);
    if (!win) return false;
    this.bringToFront(win);
    this.drag = { win, dx: px - win.x, dy: py - win.y, moved: false };
    this.dirty = true;
    return true;
  }

  /** 松开：拖过就只是拖动，没拖动就当点击 */
  public pointerUpAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const wasDragging = this.drag !== null;
    const moved = this.drag?.moved ?? false;
    this.drag = null;
    if (wasDragging) this.dirty = true;
    if (moved) return true;
    return this.handleClickAtUv(uv);
  }

  /** 手指滑出屏幕 / 按住拖动滚动时，把拖到一半的窗口放下 */
  public cancelDrag(): void {
    if (!this.drag) return;
    this.drag = null;
    this.dirty = true;
  }

  public handleClickAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const hit = this.hitButton(uv.x * this.width, (1 - uv.y) * this.height);
    if (!hit || hit.disabled) return false;
    this.trigger(hit);
    return true;
  }

  public update(dt: number, elapsedTime: number): void {
    for (const w of this.windows) {
      if (Math.abs(w.targetScroll - w.scroll) > 0.3) {
        w.scroll = THREE.MathUtils.lerp(w.scroll, w.targetScroll, Math.min(1, dt * 14));
        this.dirty = true;
      } else if (w.scroll !== w.targetScroll) {
        w.scroll = w.targetScroll;
        this.dirty = true;
      }
    }

    // 读盘进度条保持 15fps 轻刷新
    if (this.powerOn && this.readingProject) {
      if (Math.floor(elapsedTime * 15) !== Math.floor((elapsedTime - dt) * 15)) {
        this.dirty = true;
      }
    }

    if (!this.dirty) return;
    this.dirty = false;
    this.render(elapsedTime);
  }

  // ———————————————————— 窗口 ————————————————————

  private openItem(item: DesktopItem | null): void {
    if (!item) return;
    if (item.kind === 'about') {
      this.openWindow({ key: 'about', kind: 'about', title: '个人介绍', w: 580, h: 420, item, project: null, fromTape: false });
    } else if (item.kind === 'folder') {
      // 文件夹窗口按里面有多少个项目长高（每行 5 个）
      const count = item.items?.length ?? 0;
      const rows = Math.max(1, Math.ceil(count / 5));
      const h = Math.min(660, Math.max(330, rows * 88 + 60));
      this.openWindow({ key: `finder:${item.id}`, kind: 'finder', title: item.label, w: 520, h, item, project: null, fromTape: false });
    } else if (item.kind === 'trash') {
      this.openWindow({ key: 'trash', kind: 'trash', title: item.label, w: 340, h: 210, item, project: null, fromTape: false });
    } else {
      const project = item.projectId ? getProjectById(item.projectId) ?? null : null;
      if (project) {
        this.openPage(project, false);
      } else {
        this.openWindow({ key: `page:${item.id}`, kind: 'page', title: `${item.label} — 浏览器`, w: 640, h: 480, item, project: null, fromTape: false });
      }
    }
  }

  /** 打开一个项目的网页；已经开着就提到最前 */
  private openPage(project: ProjectItem, fromTape: boolean): void {
    const key = `page:${project.id}`;
    const existing = this.windows.find((w) => w.key === key);
    if (existing) {
      existing.fromTape = existing.fromTape || fromTape;
      this.bringToFront(existing);
      return;
    }
    const win = this.openWindow({
      key,
      kind: 'page',
      title: `${project.shortTitle} — 浏览器`,
      w: 700,
      h: 560,
      item: null,
      project,
      fromTape,
    });
    const idx = this.pageMemory.get(project.id) ?? 0;
    this.pageMemory.set(project.id, idx);
    win.scroll = win.targetScroll = this.scrollMemory.get(this.scrollKey(project.id, idx)) ?? 0;
    this.preload(project);
  }

  private openWindow(spec: Omit<Win, 'x' | 'y' | 'scroll' | 'targetScroll' | 'maxScroll'>): Win {
    const x = Math.max(16, Math.min(this.width - spec.w - 16, 170 + this.cascade * 28));
    const y = Math.max(MENU_H + 8, Math.min(this.height - spec.h - 16, MENU_H + 48 + this.cascade * 24));
    const win: Win = { ...spec, x, y, scroll: 0, targetScroll: 0, maxScroll: 0 };
    this.windows.push(win);
    this.cascade = (this.cascade + 1) % 6;
    this.selectedIcon = null;
    this.dirty = true;
    return win;
  }

  private bringToFront(win: Win): void {
    this.windows = this.windows.filter((w) => w !== win);
    this.windows.push(win);
    this.dirty = true;
  }

  private closeWindow(key: string): void {
    this.windows = this.windows.filter((w) => w.key !== key);
    this.dirty = true;
  }

  /**
   * 经典 Mac 的缩放框：把窗口放大到铺满整块屏幕（菜单栏下面到底边留一圈），
   * 再点一次回到原来的位置和大小。放大后长图能直接占满屏幕看细节。
   */
  private toggleWindowZoom(win: Win): void {
    if (win.zoomed) {
      const r = win.restore;
      if (r) {
        win.x = r.x;
        win.y = r.y;
        win.w = r.w;
        win.h = r.h;
      }
      win.zoomed = false;
      win.restore = null;
    } else {
      win.restore = { x: win.x, y: win.y, w: win.w, h: win.h };
      win.x = 12;
      win.y = MENU_H + 6;
      win.w = this.width - 24;
      win.h = this.height - (MENU_H + 6) - 12;
      win.zoomed = true;
    }
    this.bringToFront(win);
    this.dirty = true;
  }

  /** 最上面那扇浏览器窗口（有项目的） */
  private focusedPage(): Win | null {
    for (let i = this.windows.length - 1; i >= 0; i--) {
      const w = this.windows[i];
      if (w.kind === 'page' && w.project) return w;
    }
    return null;
  }

  private topScrollable(): Win | null {
    for (let i = this.windows.length - 1; i >= 0; i--) {
      if (this.windows[i].maxScroll > 0) return this.windows[i];
    }
    return null;
  }

  private hitButton(px: number, py: number): CrtButtonRect | null {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return b;
    }
    return null;
  }

  private trigger(btn: CrtButtonRect): void {
    const id = btn.id;
    if (id.startsWith('icon_')) {
      const itemId = id.slice(5);
      this.selectedIcon = itemId;
      this.openItem(findDesktopItem(itemId));
    } else if (id.startsWith('child_')) {
      this.openItem(this.childButtons.get(id) ?? null);
    } else if (id.startsWith('win_close_')) {
      this.closeWindow(id.slice('win_close_'.length));
    } else if (id.startsWith('win_zoom_')) {
      const win = this.windows.find((w) => `win_zoom_${w.key}` === id);
      if (win) this.toggleWindowZoom(win);
    } else if (id.startsWith('win_body_') || id.startsWith('win_title_')) {
      const win = this.windows.find((w) => `win_body_${w.key}` === id || `win_title_${w.key}` === id);
      if (win) this.bringToFront(win);
    } else if (id === 'apple') {
      this.openItem(findDesktopItem('about'));
    } else if (id === 'prev') {
      this.stepPage(-1);
    } else if (id === 'next') {
      this.stepPage(1);
    } else if (id === 'zoom' || id === 'image') {
      const project = this.focusedPage()?.project;
      const page = project?.pages[this.pageMemory.get(project.id) ?? 0];
      if (project && page) this.actions.onZoomImage(page.image, page.caption ?? project.title);
    } else if (id === 'eject') {
      this.actions.onEjectTape();
    } else if (id === 'open_link') {
      const url = this.focusedPage()?.project?.linkUrl;
      if (url && /^(https?:\/\/|mailto:)/i.test(url)) this.actions.onOpenExternal?.(url);
    } else if (id === 'open_resume' && PROFILE.resumeUrl) {
      this.actions.onOpenExternal?.(PROFILE.resumeUrl);
    } else if (id === 'compose_mail' && PROFILE.email) {
      this.actions.onOpenExternal?.(`mailto:${PROFILE.email}`);
    }
    this.dirty = true;
  }

  // ———————————————————— 走带 / 作品图 ————————————————————

  private scrollKey(projectId: string, pageIdx: number): string {
    return `${projectId}:${pageIdx}`;
  }

  private rememberScroll(win: Win): void {
    const p = win.project;
    if (!p) return;
    this.scrollMemory.set(this.scrollKey(p.id, this.pageMemory.get(p.id) ?? 0), win.targetScroll);
  }

  private preload(project: ProjectItem): void {
    if (project.pages.length === 0) return;
    const idx = this.pageMemory.get(project.id) ?? 0;
    for (const p of [project.pages[idx], project.pages[idx + 1]]) {
      if (!p || this.imageCache.has(p.image)) continue;
      const img = new Image();
      img.onload = () => {
        this.dirty = true;
      };
      img.src = p.image;
      this.imageCache.set(p.image, img);
    }
  }

  // ———————————————————— 绘制 ————————————————————

  private render(time: number): void {
    const ctx = this.ctx;
    this.buttons = [];
    this.childButtons.clear();

    if (!this.powerOn) {
      ctx.fillStyle = '#05080a';
      ctx.fillRect(0, 0, this.width, this.height);
      this.drawGlass();
      this.texture.needsUpdate = true;
      return;
    }

    this.drawDesktop();
    const top = this.windows[this.windows.length - 1] ?? null;
    for (const win of this.windows) this.drawWindow(win, win === top);
    if (this.readingProject) this.drawReading(this.readingProject, time);
    this.drawMenuBar();
    this.drawGlass();
    this.texture.needsUpdate = true;
  }

  /** 桌面：抖动底色 + 图标（按列往下排，排满 6 个换一列）+ 右下角废纸篓 */
  private drawDesktop(): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.dither ?? DESKTOP_A;
    ctx.fillRect(0, 0, this.width, this.height);

    const rows = 6;
    this.desktopItems.forEach((item, i) => {
      const col = Math.floor(i / rows);
      const row = i % rows;
      this.drawIcon(28 + col * CELL_W + CELL_W / 2, MENU_H + 22 + row * CELL_H, ICON, item, `icon_${item.id}`, 14, CELL_W);
    });
    this.drawIcon(this.width - CELL_W / 2 - 14, this.height - CELL_H - 4, ICON, TRASH_ITEM, `icon_${TRASH_ITEM.id}`, 14, CELL_W);
  }

  /** 一个桌面图标：白底黑框的方块 + 图形 + 白底黑字的标签（选中时整个反过来） */
  private drawIcon(cx: number, top: number, size: number, item: DesktopItem, buttonId: string, fontSize: number, cellW: number): void {
    const ctx = this.ctx;
    const selected = this.selectedIcon === item.id;
    const hover = this.hoveredButtonId === buttonId;
    const left = cx - size / 2;

    ctx.fillStyle = selected ? INK : PAPER;
    ctx.fillRect(left, top, size, size);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(left + 1, top + 1, size - 2, size - 2);
    this.drawGlyph(item.kind, left, top, size, selected);

    ctx.font = `700 ${fontSize}px ${FONT}`;
    const tw = Math.min(cellW - 4, ctx.measureText(item.label).width + 10);
    const labelH = fontSize + 7;
    const ly = top + size + 5;
    ctx.fillStyle = selected ? INK : PAPER;
    ctx.fillRect(cx - tw / 2, ly, tw, labelH);
    if (hover && !selected) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - tw / 2 + 0.5, ly + 0.5, tw - 1, labelH - 1);
    }
    ctx.fillStyle = selected ? PAPER : INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, cx, ly + labelH / 2 + 1, tw - 6);

    this.buttons.push({ id: buttonId, x: left - 8, y: top - 4, w: size + 16, h: size + labelH + 14, label: item.label });
  }

  /** 图标里的图形：文件夹 / 网页 / 废纸篓（以 54px 方块为基准画，再缩放） */
  private drawGlyph(kind: DesktopItemKind, x: number, y: number, size: number, inverted: boolean): void {
    const ctx = this.ctx;
    const ink = inverted ? PAPER : INK;
    const fill = inverted ? '#3c3c3c' : PAPER;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 54, size / 54);
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;

    if (kind === 'folder' || kind === 'about') {
      // 文件夹：米色夹身 + 标签页
      ctx.fillStyle = inverted ? '#4a463a' : '#eadfbe';
      ctx.beginPath();
      ctx.moveTo(9, 15);
      ctx.lineTo(21, 15);
      ctx.lineTo(25, 20);
      ctx.lineTo(45, 20);
      ctx.lineTo(45, 41);
      ctx.lineTo(9, 41);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(9, 26);
      ctx.lineTo(45, 26);
      ctx.stroke();
    } else if (kind === 'page') {
      // 网页：一张纸 + 右下角一个地球
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(12, 8);
      ctx.lineTo(32, 8);
      ctx.lineTo(39, 15);
      ctx.lineTo(39, 46);
      ctx.lineTo(12, 46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(32, 8);
      ctx.lineTo(32, 15);
      ctx.lineTo(39, 15);
      ctx.stroke();
      for (let i = 0; i < 3; i++) ctx.fillRect(17, 21 + i * 6, 14, 2);
      ctx.fillStyle = inverted ? PAPER : '#cdebe7';
      ctx.beginPath();
      ctx.arc(37, 38, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(37, 38, 3.8, 9, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(28, 38);
      ctx.lineTo(46, 38);
      ctx.stroke();
    } else {
      // 废纸篓
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(16, 20);
      ctx.lineTo(38, 20);
      ctx.lineTo(35, 45);
      ctx.lineTo(19, 45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(13, 15, 28, 4);
      ctx.fillRect(23, 11, 8, 4);
      for (const lx of [22, 27, 32]) {
        ctx.beginPath();
        ctx.moveTo(lx, 26);
        ctx.lineTo(lx, 41);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawWindow(win: Win, focused: boolean): void {
    // 整扇窗先占位：点在窗体上 = 把它提到最前
    this.buttons.push({ id: `win_body_${win.key}`, x: win.x, y: win.y, w: win.w, h: win.h, label: win.title });
    this.drawChrome(win.x, win.y, win.w, win.h, win.title, focused, win.zoomed === true);
    this.buttons.push({ id: `win_title_${win.key}`, x: win.x, y: win.y, w: win.w, h: TITLE_H, label: win.title });
    this.buttons.push({ id: `win_close_${win.key}`, x: win.x + 4, y: win.y + 2, w: 26, h: TITLE_H - 2, label: '关闭' });
    // 右上角缩放框：在显示器里放大到满屏 / 再点还原
    this.buttons.push({
      id: `win_zoom_${win.key}`,
      x: win.x + win.w - 29,
      y: win.y + 3,
      w: 24,
      h: TITLE_H - 5,
      label: win.zoomed ? '还原窗口' : '放大窗口',
    });

    const body: Rect = { x: win.x + 2, y: win.y + TITLE_H + 1, w: win.w - 4, h: win.h - TITLE_H - 3 };
    if (win.kind === 'finder') this.drawFinder(win, body);
    else if (win.kind === 'page') this.drawPage(win, body);
    else if (win.kind === 'about') this.drawAbout(body);
    else this.drawTrash(body);
  }

  /** 经典窗口外框：硬阴影 + 黑白条纹标题栏 + 关窗框 / 缩放框 + 黑边框 */
  private drawChrome(x: number, y: number, w: number, h: number, title: string, focused: boolean, zoomed = false): void {
    const ctx = this.ctx;
    const ink = focused ? INK : '#a9a9a9';

    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(x + 5, y + 5, w, h);
    ctx.fillStyle = PAPER;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = ink;
    for (let i = 0; i < 6; i++) ctx.fillRect(x + 2, y + 5 + i * 3.5, w - 4, 1.7);
    // 关窗框 / 缩放框 / 标题后面各留一块白，把条纹断开
    ctx.fillStyle = PAPER;
    ctx.fillRect(x + 2, y + 2, 30, TITLE_H - 4);
    ctx.fillRect(x + w - 32, y + 2, 30, TITLE_H - 4);
    ctx.font = `700 14px ${FONT}`;
    const tw = ctx.measureText(title).width + 24;
    ctx.fillRect(x + w / 2 - tw / 2, y + 3, tw, TITLE_H - 6);

    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, x + w / 2, y + TITLE_H / 2 + 1, tw - 8);

    ctx.fillStyle = INK;
    ctx.fillRect(x, y + TITLE_H - 1, w, 2);

    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 10, y + 7, 13, 13);
    ctx.strokeRect(x + w - 23, y + 7, 13, 13);
    ctx.strokeRect(x + w - 20, y + 10, 7, 7);
    // 已经铺满屏幕时，缩放框里的小方块实心，一眼看出「再点一下就还原」
    if (zoomed) ctx.fillRect(x + w - 20, y + 10, 7, 7);

    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }

  /** 文件夹窗口：里面按网格摆着条目，点一下就打开 */
  private drawFinder(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const items = win.item?.items ?? [];
    if (items.length === 0) {
      ctx.fillStyle = DIM;
      ctx.font = `500 15px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('空文件夹', b.x + b.w / 2, b.y + b.h / 2);
      return;
    }
    const cellW = 96;
    const cellH = 88;
    const cols = Math.max(1, Math.floor((b.w - 20) / cellW));
    items.forEach((item, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const id = `child_${win.key}_${item.id}`;
      this.childButtons.set(id, item);
      this.drawIcon(b.x + 14 + col * cellW + cellW / 2, b.y + 20 + row * cellH, 46, item, id, 12, cellW);
    });
  }

  /** 浏览器窗口：地址栏 + 网页内容（标题 / 角色 / 简介 / 作品长图，可滚动）+ 底栏 */
  private drawPage(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const p = win.project;

    // 地址栏
    const addrH = 30;
    ctx.fillStyle = PAPER;
    ctx.fillRect(b.x, b.y, b.w, addrH);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, b.y + addrH - 2, b.w, 2);
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('地址', b.x + 14, b.y + addrH / 2 - 1);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(b.x + 52, b.y + 5, b.w - 68, addrH - 13);
    ctx.font = `500 13px ${MONO}`;
    ctx.fillStyle = '#333333';
    const addr = p
      ? p.linkUrl && /^https?:\/\//i.test(p.linkUrl)
        ? p.linkUrl.replace(/^https?:\/\//, '')
        : `zhang.design/projects/${p.slug}`
      : 'about:blank';
    ctx.fillText(addr, b.x + 60, b.y + addrH / 2 - 1, b.w - 84);

    const footerH = 44;
    const top = b.y + addrH;
    const ch = b.h - addrH - footerH;
    const padX = 26;
    const cw = b.w - padX * 2 - 12;

    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, top, b.w, ch);
    ctx.clip();

    let ty = top + 26 - win.scroll;
    ctx.fillStyle = INK;
    ctx.font = `700 26px ${FONT}`;
    for (const line of this.wrapText(p?.title ?? win.item?.label ?? '未命名', cw, ctx.font)) {
      ctx.fillText(line, b.x + padX, ty);
      ty += 34;
    }
    if (p) {
      ctx.font = `500 15px ${FONT}`;
      ctx.fillStyle = DIM;
      ctx.fillText(`${p.period} · ${p.role}`, b.x + padX, ty);
      ty += 24;
    }
    ctx.fillStyle = INK;
    ctx.fillRect(b.x + padX, ty - 8, cw, 2);
    ty += 12;
    ctx.font = `500 16px ${FONT}`;
    ctx.fillStyle = '#1c1c1c';
    for (const line of this.wrapText(p?.summary ?? '', cw, ctx.font)) {
      ctx.fillText(line, b.x + padX, ty);
      ty += 28;
    }
    ty += 12;

    const idx = p ? this.pageMemory.get(p.id) ?? 0 : 0;
    const page = p?.pages[idx];
    if (!p || !page) {
      // 占位：内容待补充
      const boxH = Math.max(150, top + ch - ty - 22);
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = '#9a9a9a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(b.x + padX + 1, ty + 1, cw - 2, boxH - 2);
      ctx.setLineDash([]);
      ctx.fillStyle = DIM;
      ctx.textAlign = 'center';
      ctx.font = `700 20px ${FONT}`;
      const remote = !!p?.isRemote;
      ctx.fillText(remote ? '这个项目还没有上传图片' : '项目内容待补充', b.x + b.w / 2, ty + boxH / 2 - 14);
      ctx.font = `400 14px ${FONT}`;
      ctx.fillText(
        remote ? '在后台里给它上传项目图片，或者填一个外部链接' : '在 src/config/projects.ts 里补上这个项目的 summary 和 pages',
        b.x + b.w / 2,
        ty + boxH / 2 + 14
      );
      ctx.textAlign = 'left';
      ty += boxH;
    } else {
      const img = this.imageCache.get(page.image);
      if (!img) this.preload(p);
      if (img && img.complete && img.naturalWidth > 0) {
        const drawH = img.naturalHeight * (cw / img.naturalWidth);
        ctx.drawImage(img, b.x + padX, ty, cw, drawH);
        if (this.hoveredButtonId === 'image') {
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2;
          ctx.strokeRect(b.x + padX + 1, ty + 1, cw - 2, drawH - 2);
        }
        ty += drawH;
        ctx.font = `400 13px ${FONT}`;
        ctx.fillStyle = DIM;
        ctx.textAlign = 'center';
        ctx.fillText(page.caption ?? `${p.title} — 第 ${idx + 1} / ${p.pages.length} 页`, b.x + b.w / 2, ty + 14);
        ctx.textAlign = 'left';
        ty += 34;
      } else {
        ctx.fillStyle = DIM;
        ctx.font = `400 16px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.fillText(`正在载入第 ${idx + 1} 页…`, b.x + b.w / 2, ty + 40);
        ctx.textAlign = 'left';
        ty += 90;
      }
    }
    ty += 16;

    win.maxScroll = Math.max(0, ty - win.scroll - (top + ch));
    win.scroll = THREE.MathUtils.clamp(win.scroll, 0, win.maxScroll);
    win.targetScroll = THREE.MathUtils.clamp(win.targetScroll, 0, win.maxScroll);
    ctx.restore();

    // 滚动条
    if (win.maxScroll > 4) {
      const trackX = b.x + b.w - 15;
      const trackY = top + 6;
      const trackH = ch - 12;
      ctx.fillStyle = '#e6e6e6';
      ctx.fillRect(trackX, trackY, 9, trackH);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(trackX + 0.5, trackY + 0.5, 8, trackH - 1);
      const thumbH = Math.max(36, (ch / (win.maxScroll + ch)) * trackH);
      const ratio = win.scroll / win.maxScroll;
      ctx.fillStyle = INK;
      ctx.fillRect(trackX + 1.5, trackY + 1.5 + ratio * (trackH - thumbH - 3), 6, thumbH);
    }

    // 底栏：翻页 / 放大 / 退盘
    const fy = top + ch;
    ctx.fillStyle = PAPER;
    ctx.fillRect(b.x, fy, b.w, footerH);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, fy, b.w, 2);
    const total = p?.pages.length ?? 0;
    const canEject = !!p && this.loadedProject?.id === p.id;
    const btns = [
      { id: 'prev', label: '◀ 上一页', disabled: total === 0 || idx === 0, show: true },
      { id: 'zoom', label: '放大查看', disabled: total === 0, show: true },
      { id: 'eject', label: '退出软盘', disabled: !canEject, show: canEject },
      { id: 'open_link', label: '打开链接 ↗', disabled: false, show: !!p?.linkUrl },
      { id: 'next', label: '下一页 ▶', disabled: total === 0 || idx >= total - 1, show: true },
    ].filter((btn) => btn.show);
    const bw = 118;
    const gap = 12;
    let bx = b.x + (b.w - (btns.length * bw + (btns.length - 1) * gap)) / 2;
    for (const btn of btns) {
      this.drawButton(btn.id, bx, fy + 9, bw, 28, btn.label, btn.disabled);
      bx += bw + gap;
    }

    // 点长图本身也能放大
    if (total > 0) {
      this.buttons.push({ id: 'image', x: b.x + padX, y: top, w: cw, h: ch, label: '放大查看' });
    }
  }

  /** 个人介绍：内容全部读 PROFILE，改配置就同步 */
  private drawAbout(b: Rect): void {
    const ctx = this.ctx;
    const left = b.x + 34;
    const maxW = b.w - 68;
    let ty = b.y + 34;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `700 34px ${FONT}`;
    ctx.fillText(PROFILE.name || '姓名待填写', left, ty);
    ty += 46;

    ctx.font = `500 17px ${FONT}`;
    ctx.fillStyle = '#444444';
    ctx.fillText([PROFILE.role, PROFILE.city].filter(Boolean).join(' · ') || '职位 / 城市待填写', left, ty);
    ty += 30;

    ctx.fillStyle = INK;
    ctx.fillRect(left, ty - 8, maxW, 2);
    ty += 18;

    ctx.font = `400 17px ${FONT}`;
    ctx.fillStyle = '#222222';
    const intro = PROFILE.intro || '一句话简介待填写：在 src/config/profile.ts 里补上 intro。';
    for (const line of this.wrapText(intro, maxW, ctx.font)) {
      ctx.fillText(line, left, ty);
      ty += 28;
    }
    ty += 14;

    const rows: Array<[string, string]> = [
      ['邮箱', PROFILE.email || '待填写'],
      ['微信', PROFILE.wechat || '待填写'],
      ['链接', PROFILE.links.length ? PROFILE.links.map((l) => `${l.label} ${l.url}`).join('   ·   ') : '待填写'],
    ];
    ctx.font = `400 16px ${FONT}`;
    for (const [k, v] of rows) {
      ctx.fillStyle = DIM;
      ctx.fillText(k, left, ty);
      ctx.fillStyle = INK;
      ctx.fillText(v, left + 60, ty, maxW - 60);
      ty += 32;
    }

    const by = b.y + b.h - 52;
    this.drawButton('open_resume', left, by, 190, 34, PROFILE.resumeUrl ? '打开简历 PDF' : 'PDF 整理中', !PROFILE.resumeUrl);
    this.drawButton('compose_mail', left + 206, by, 150, 34, PROFILE.email ? '写邮件' : '邮箱待填写', !PROFILE.email);
  }

  private drawTrash(b: Rect): void {
    const ctx = this.ctx;
    ctx.fillStyle = DIM;
    ctx.font = `500 16px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('空', b.x + b.w / 2, b.y + b.h / 2);
  }

  /** 读盘中的小窗口（不参与拖动） */
  private drawReading(project: ProjectItem, time: number): void {
    const ctx = this.ctx;
    const w = 440;
    const h = 150;
    const x = (this.width - w) / 2;
    const y = 250;
    this.buttons.push({ id: 'win_body_reading', x, y, w, h, label: '读取中' });
    this.drawChrome(x, y, w, h, '软盘', true);

    ctx.fillStyle = INK;
    ctx.font = `700 18px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`正在读取《${project.title}》`, x + w / 2, y + TITLE_H + 32, w - 48);

    const barW = w - 88;
    const barX = x + 44;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(barX, y + 76, barW, 16);
    const prog = (Math.sin(time * 9) * 0.5 + 0.5) * 0.5 + 0.38;
    ctx.fillStyle = INK;
    ctx.fillRect(barX + 3, y + 79, (barW - 6) * prog, 10);

    ctx.fillStyle = DIM;
    ctx.font = `500 12px ${MONO}`;
    ctx.fillText('READING DISK SECTORS…', x + w / 2, y + 120);
  }

  /** 顶部菜单栏：苹果标 + 菜单 + 时钟 */
  private drawMenuBar(): void {
    const ctx = this.ctx;
    const w = this.width;

    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, MENU_H);
    ctx.fillStyle = INK;
    ctx.fillRect(0, MENU_H - 2, w, 2);

    this.drawAppleGlyph(22, MENU_H / 2, 0.95, INK);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 15px ${FONT}`;
    let mx = 46;
    for (const item of ['文件', '编辑', '显示', '特殊', '帮助']) {
      ctx.fillText(item, mx, MENU_H / 2);
      mx += 54;
    }

    const now = new Date();
    const hour = now.getHours();
    const clock = `${hour % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
    ctx.textAlign = 'right';
    ctx.fillText(clock, w - 16, MENU_H / 2);

    this.buttons.push({ id: 'apple', x: 4, y: 0, w: 36, h: MENU_H - 2, label: '个人介绍' });
  }

  /** 一个小小的苹果剪影，够小就够像 */
  private drawAppleGlyph(cx: number, cy: number, scale: number, color: string): void {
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

  /** 经典按钮：白底黑框 + 硬阴影，悬停时反过来；禁用时灰掉 */
  private drawButton(id: string, x: number, y: number, w: number, h: number, label: string, disabled = false): void {
    const ctx = this.ctx;
    const hover = this.hoveredButtonId === id && !disabled;
    this.buttons.push({ id, x, y, w, h, label, disabled });

    if (disabled) {
      ctx.fillStyle = PAPER;
      this.roundRect(x, y, w, h, 6);
      ctx.fill();
      ctx.strokeStyle = '#b5b5b5';
      ctx.lineWidth = 1.5;
      this.roundRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, 6);
      ctx.stroke();
      ctx.fillStyle = '#a8a8a8';
    } else {
      ctx.fillStyle = INK;
      this.roundRect(x + 3, y + 3, w, h, 7);
      ctx.fill();
      ctx.fillStyle = hover ? INK : PAPER;
      this.roundRect(x, y, w, h, 7);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      this.roundRect(x + 1, y + 1, w - 2, h - 2, 6.5);
      ctx.stroke();
      ctx.fillStyle = hover ? PAPER : INK;
    }
    ctx.font = `600 15px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1, w - 14);
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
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

  /** 桌面抖动底色：2×2 的小点阵铺满 */
  private makeDither(): CanvasPattern | null {
    const tile = document.createElement('canvas');
    tile.width = 4;
    tile.height = 4;
    const t = tile.getContext('2d')!;
    t.fillStyle = DESKTOP_A;
    t.fillRect(0, 0, 4, 4);
    t.fillStyle = DESKTOP_B;
    t.fillRect(0, 0, 2, 2);
    t.fillRect(2, 2, 2, 2);
    return this.ctx.createPattern(tile, 'repeat');
  }

  private drawGlass(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    // 极细腻的 CRT 扫描线（不影响正文与作品图清晰度）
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
}
