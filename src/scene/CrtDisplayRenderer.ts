import * as THREE from 'three';
import { getProjectById, getResumePdf, getSiteProfile } from '../config/catalog';
import type { ProjectItem } from '../config/projects';
import { PROFILE } from '../config/profile';
import { getDesktopItems, TRASH_ITEM, type DesktopItem, type DesktopItemKind } from '../config/desktop';
import type { FloppyPhase } from './FloppyDeckController';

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
  /** 点作品长图或桌面大图：开高清大图灯箱 */
  onZoomImage: (src: string, caption: string) => void;
  /** 打开外部链接（简历 PDF / mailto / 下载） */
  onOpenExternal?: (url: string) => void;
  /** 需要唤醒一帧画面时通知外层按需渲染器 */
  onNeedsRender?: () => void;
}

type MenuKey = 'apple' | 'file' | 'edit' | 'view' | 'special' | 'help';
type ViewMode = 'icon' | 'list';
type WinKind = 'finder' | 'page' | 'about' | 'trash' | 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'info' | 'help';

interface MenuEntry {
  id: string;
  label: string;
  disabled?: boolean;
  checked?: boolean;
  sep?: boolean;
}

interface ContextMenuState {
  x: number;
  y: number;
  targetItemId: string | null;
  targetFolderId: string | null;
  inTrash: boolean;
  entries: MenuEntry[];
}

interface TrashRecord {
  item: DesktopItem;
  originParentId: string | null;
}

interface UndoSnapshot {
  desktopItems: DesktopItem[];
  trashItems: TrashRecord[];
  activeTextKey?: string;
  activeTextValue?: string;
}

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
  /** Finder 浏览历史栈，供 ← / → 返回上一级文件夹 */
  history?: DesktopItem[];
  historyIndex?: number;
  /** 由插软盘打开的页面：退盘时跟着关 */
  fromTape: boolean;
  zoomed?: boolean;
  restore?: Rect | null;
  scroll: number;
  targetScroll: number;
  maxScroll: number;
  /** PDF 预览当前页 */
  pdfPage?: number;
  /** Get Info 展示的信息字段 */
  infoTarget?: { item: DesktopItem; where: string; childCount: number };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FONT = '"PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif';
const MONO = 'ui-monospace, Menlo, monospace';
const INK = '#000000';
const PAPER = '#ffffff';
const CREAM = '#f6f4ec';
const DIM = '#555555';
const DESKTOP_A = '#0d8580';
const DESKTOP_B = '#09736e';
const MENU_H = 30;
const TITLE_H = 26;
const TOOLBAR_H = 34;
const CELL_W = 104;
const CELL_H = 92;
const ICON = 54;
/** 2× 超采绘制（2048×1536）：逻辑坐标不变，文字与像素边框在 Retina 特写下彻底告别糊边 */
const CANVAS_SCALE = 2;

/**
 * 渲染在 3D 麦金塔屏幕里的仿经典 Macintosh System 7 桌面（1024×768）。
 *
 * - 顶部完整菜单栏（Apple / File / Edit / View / Special / Help + 实时时钟）
 * - 支持 File -> New Folder / New File（即时新建文本并支持中文与英文直接键入）
 * - 支持右键菜单（空白处 / 文件夹 / 文件 / 废纸篓上下文切换）
 * - 支持 Edit -> Undo / Cut / Copy / Paste / Clear / Select All，以及 Rename / Get Info / Put Back / Empty Trash
 * - 支持后台「桌面文件」同步的文件夹、图片、PDF、音乐、视频、文本文件全部在复古窗口内直接预览播放
 */
export class CrtDisplayRenderer {
  public readonly width = 1024;
  public readonly height = 768;
  public readonly texture: THREE.CanvasTexture;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly actions: CrtDisplayActions;
  private readonly dither: CanvasPattern | null;

  private desktopItems: DesktopItem[] = [];
  private trashItems: TrashRecord[] = [];
  private undoStack: UndoSnapshot[] = [];
  private clipboard: { mode: 'copy' | 'cut'; item: DesktopItem } | null = null;
  private textClipboard = '';
  private viewMode: ViewMode = 'icon';

  private powerOn = true;
  private restartingUntil = 0;
  private loadedProject: ProjectItem | null = null;
  private readingProject: ProjectItem | null = null;

  private windows: Win[] = [];
  private cascade = 0;
  private selectedIcon: string | null = null;
  private selectedGroup: Set<string> = new Set();
  private lastClick: { id: string; at: number } | null = null;
  private drag: { win: Win; dx: number; dy: number; moved: boolean } | null = null;
  /** 桌面图标自定义位置（仅当前访问临时生效，刷新页面恢复后台原始布局） */
  private desktopPos = new Map<string, { x: number; y: number }>();
  /** 图标拖拽状态：支持自由摆放到桌面任意位置、拖入文件夹或废纸篓 */
  private iconDrag: {
    item: DesktopItem;
    sourceFolderId: string | null;
    startX: number;
    startY: number;
    curX: number;
    curY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
    dropTargetId: string | null;
  } | null = null;

  private openMenu: MenuKey | null = null;
  private contextMenu: ContextMenuState | null = null;
  private renamingId: string | null = null;
  private renameBuffer = '';
  private textCursorVisible = true;
  private lastBlinkBucket = -1;
  private lastClockMinute = -1;

  private readonly pageMemory = new Map<string, number>();
  private readonly scrollMemory = new Map<string, number>();
  private readonly imageCache = new Map<string, HTMLImageElement>();
  private readonly pdfCache = new Map<string, Array<HTMLCanvasElement | HTMLImageElement> | 'loading' | 'error'>();
  private readonly pdfProgress = new Map<string, { loaded: number; total: number }>();
  private readonly audioPlayers = new Map<string, HTMLAudioElement>();
  private readonly videoPlayers = new Map<string, HTMLVideoElement>();
  private lastVideoPaintAt = 0;

  private buttons: CrtButtonRect[] = [];
  private readonly childButtons = new Map<string, DesktopItem>();
  private hoveredButtonId: string | null = null;
  private pointerUv: { x: number; y: number } | null = null;
  private menuAnchors: Array<{ key: MenuKey; label: string; x: number; w: number }> = [];
  private dirty = true;

  constructor(actions: CrtDisplayActions) {
    this.actions = actions;
    this.desktopItems = this.cloneItems(getDesktopItems());
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width * CANVAS_SCALE;
    this.canvas.height = this.height * CANVAS_SCALE;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.setTransform(CANVAS_SCALE, 0, 0, CANVAS_SCALE, 0, 0);
    this.dither = this.makeDither();

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 16;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
  }

  private markDirty(): void {
    this.dirty = true;
    this.actions.onNeedsRender?.();
  }

  public setPower(isOn: boolean): void {
    this.powerOn = isOn;
    if (!isOn) {
      this.pauseAllMedia();
      this.openMenu = null;
      this.contextMenu = null;
      this.renamingId = null;
    }
    this.markDirty();
  }

  public wantsTextInput(): boolean {
    if (!this.powerOn) return false;
    if (this.renamingId !== null) return true;
    const top = this.windows[this.windows.length - 1];
    return top?.kind === 'text';
  }

  public setState(phase: FloppyPhase, project: ProjectItem | null): void {
    if (phase === 'reading' && project) {
      this.readingProject = project;
    } else if (phase === 'loaded' && project) {
      this.readingProject = null;
      this.loadedProject = project;
      this.openPage(project, true);
    } else {
      this.readingProject = null;
      this.loadedProject = null;
      this.windows = this.windows.filter((w) => !w.fromTape);
    }
    this.markDirty();
  }

  public scrollBy(deltaY: number): void {
    if (!this.powerOn) return;
    const win = this.topScrollable();
    if (!win) return;
    win.targetScroll = THREE.MathUtils.clamp(win.targetScroll + deltaY, 0, win.maxScroll);
    this.rememberScroll(win);
    this.markDirty();
  }

  public isAtScrollTop(): boolean {
    const win = this.topScrollable();
    if (!win) return true;
    return win.targetScroll <= 0.5;
  }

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
    this.markDirty();
  }

  /** 键盘与中文输入桥接：支持重命名图标、新建文本编辑、Enter 打开、Delete 移入废纸篓与 Cmd/Ctrl 快捷键 */
  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.powerOn) return false;
    const mod = e.metaKey || e.ctrlKey;

    if (this.renamingId !== null) {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.commitRename();
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        this.renamingId = null;
        this.renameBuffer = '';
        this.markDirty();
        return true;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        this.renameBuffer = this.renameBuffer.slice(0, -1);
        this.markDirty();
        return true;
      }
      if (!mod && e.key.length === 1) {
        e.preventDefault();
        if (this.renameBuffer.length < 48) this.renameBuffer += e.key;
        this.markDirty();
        return true;
      }
      return true;
    }

    const top = this.windows[this.windows.length - 1];
    if (top?.kind === 'text' && top.item) {
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        this.execEdit('edit_undo');
        return true;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        this.textClipboard = top.item.textContent ?? '';
        return true;
      }
      if (mod && e.key.toLowerCase() === 'x') {
        e.preventDefault();
        this.pushUndo(top);
        this.textClipboard = top.item.textContent ?? '';
        top.item.textContent = '';
        this.markDirty();
        return true;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        if (this.textClipboard) {
          this.pushUndo(top);
          top.item.textContent = (top.item.textContent ?? '') + this.textClipboard;
          this.markDirty();
        }
        return true;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        const cur = top.item.textContent ?? '';
        if (cur.length > 0) {
          this.pushUndo(top);
          top.item.textContent = cur.slice(0, -1);
          this.markDirty();
        }
        return true;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        this.pushUndo(top);
        top.item.textContent = (top.item.textContent ?? '') + '\n';
        this.markDirty();
        return true;
      }
      if (!mod && e.key.length === 1) {
        e.preventDefault();
        this.pushUndo(top);
        top.item.textContent = (top.item.textContent ?? '') + e.key;
        this.markDirty();
        return true;
      }
      return false;
    }

    // 非文本编辑时的系统快捷键
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.execEdit('edit_undo');
      return true;
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      this.execEdit('edit_select_all');
      return true;
    }
    if (e.key === 'Enter' && this.selectedIcon) {
      e.preventDefault();
      const hit = this.findNodeInfo(this.selectedIcon)?.item ?? null;
      this.openItem(hit);
      return true;
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.selectedIcon && this.selectedIcon !== TRASH_ITEM.id) {
      e.preventDefault();
      this.moveToTrash(this.selectedIcon);
      return true;
    }
    return false;
  }

  /** 中文 IME 输入法（如拼音打字“你好”）提交文字时走这里 */
  public insertText(text: string): void {
    if (!this.powerOn || !text) return;
    if (this.renamingId !== null) {
      this.renameBuffer = (this.renameBuffer + text).slice(0, 48);
      this.markDirty();
      return;
    }
    const top = this.windows[this.windows.length - 1];
    if (top?.kind === 'text' && top.item) {
      this.pushUndo(top);
      top.item.textContent = (top.item.textContent ?? '') + text;
      this.markDirty();
    }
  }

  public setPointerUv(uv: THREE.Vector2 | null): { interactive: boolean; cursor: 'pointer' | 'grabbing' | 'default' } {
    if (!uv || !this.powerOn) {
      if (this.hoveredButtonId !== null || this.pointerUv !== null) {
        this.hoveredButtonId = null;
        this.pointerUv = null;
        this.markDirty();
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
        drag.win.zoomed = false;
        drag.win.restore = null;
      }
      drag.win.x = Math.max(40 - drag.win.w, Math.min(this.width - 40, nx));
      drag.win.y = Math.max(MENU_H, Math.min(this.height - TITLE_H, ny));
      this.markDirty();
      return { interactive: true, cursor: 'grabbing' };
    }

    const iconDrag = this.iconDrag;
    if (iconDrag) {
      iconDrag.curX = px;
      iconDrag.curY = py;
      if (!iconDrag.moved && Math.hypot(px - iconDrag.startX, py - iconDrag.startY) > 6) {
        iconDrag.moved = true;
      }
      if (iconDrag.moved) {
        iconDrag.dropTargetId = this.resolveIconDropTarget(px, py, iconDrag.item, iconDrag.sourceFolderId);
        this.markDirty();
        return { interactive: true, cursor: 'grabbing' };
      }
      return { interactive: true, cursor: 'pointer' };
    }

    const hit = this.hitButton(px, py);
    const hitId = hit && !hit.disabled ? hit.id : null;
    if (hitId !== this.hoveredButtonId) {
      this.hoveredButtonId = hitId;
      // 菜单已展开时，滑到另一个顶栏菜单自动切换展示（经典 Mac 交互）
      if (this.openMenu && hitId?.startsWith('menubar_')) {
        this.openMenu = hitId.slice('menubar_'.length) as MenuKey;
      }
      this.markDirty();
    }
    return { interactive: hitId !== null, cursor: hitId !== null ? 'pointer' : 'default' };
  }

  public isDragging(): boolean {
    return this.drag !== null || this.iconDrag !== null;
  }

  public pointerDownAtUv(uv: THREE.Vector2, button = 0): boolean {
    if (!this.powerOn) return false;
    if (button === 2) return false;
    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;
    this.pointerUv = { x: px, y: py };

    const hit = this.hitButton(px, py);
    if (!hit) return false;

    if (hit.id.startsWith('win_title_')) {
      const win = this.windows.find((w) => `win_title_${w.key}` === hit.id);
      if (!win) return false;
      this.openMenu = null;
      this.contextMenu = null;
      this.bringToFront(win);
      this.drag = { win, dx: px - win.x, dy: py - win.y, moved: false };
      this.markDirty();
      return true;
    }

    // 桌面图标拖拽（除废纸篓外都可拖动摆位或拖入文件夹/废纸篓）
    if (hit.id.startsWith('icon_')) {
      const itemId = hit.id.slice(5);
      if (itemId === TRASH_ITEM.id) return false;
      const idx = this.desktopItems.findIndex((d) => d.id === itemId);
      if (idx < 0) return false;
      const item = this.desktopItems[idx];
      const pos = this.getDesktopIconPos(itemId, idx);
      this.openMenu = null;
      this.contextMenu = null;
      this.iconDrag = {
        item,
        sourceFolderId: null,
        startX: px,
        startY: py,
        curX: px,
        curY: py,
        offsetX: px - pos.x,
        offsetY: py - pos.y,
        moved: false,
        dropTargetId: null,
      };
      return true;
    }

    // 文件夹窗口内图标拖拽（支持拖入子文件夹、拖到桌面或其他文件夹窗口）
    if (hit.id.startsWith('child_')) {
      const top = this.windows[this.windows.length - 1];
      if (!top || top.kind !== 'finder' || !top.item) return false;
      const item = this.childButtons.get(hit.id);
      if (!item) return false;
      this.openMenu = null;
      this.contextMenu = null;
      this.iconDrag = {
        item,
        sourceFolderId: top.item.id,
        startX: px,
        startY: py,
        curX: px,
        curY: py,
        offsetX: 0,
        offsetY: ICON / 2,
        moved: false,
        dropTargetId: null,
      };
      return true;
    }

    return false;
  }

  public pointerUpAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    if (this.iconDrag) {
      const drag = this.iconDrag;
      this.iconDrag = null;
      if (!drag.moved) {
        return this.handleClickAtUv(uv);
      }
      const px = uv.x * this.width;
      const py = (1 - uv.y) * this.height;
      const target = this.resolveIconDropTarget(px, py, drag.item, drag.sourceFolderId);
      if (target === TRASH_ITEM.id) {
        this.moveToTrash(drag.item.id);
      } else if (target === 'desktop') {
        this.moveItemToDesktop(drag.item.id, px - drag.offsetX, py - drag.offsetY);
      } else if (target && target.startsWith('folder:')) {
        const folderId = target.slice('folder:'.length);
        this.moveItemIntoFolder(drag.item.id, folderId);
      } else if (drag.sourceFolderId === null) {
        const clampedX = Math.max(46, Math.min(this.width - 46, px - drag.offsetX));
        const clampedY = Math.max(MENU_H + 14, Math.min(this.height - 96, py - drag.offsetY));
        this.desktopPos.set(drag.item.id, { x: clampedX, y: clampedY });
        this.selectedIcon = drag.item.id;
        this.selectedGroup = new Set([drag.item.id]);
      }
      this.markDirty();
      return true;
    }

    const wasDragging = this.drag !== null;
    const moved = this.drag?.moved ?? false;
    this.drag = null;
    if (wasDragging) this.markDirty();
    if (moved) return true;
    return this.handleClickAtUv(uv);
  }

  public cancelDrag(): void {
    if (!this.drag && !this.iconDrag) return;
    this.drag = null;
    this.iconDrag = null;
    this.markDirty();
  }

  public handleClickAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;

    // 正在改名时点别处：提交改名
    if (this.renamingId !== null) {
      this.commitRename();
    }

    const hit = this.hitButton(px, py);

    // 若点击位置不在任何菜单项或上下文菜单内，先收起菜单
    if (this.contextMenu && (!hit || !hit.id.startsWith('ctx_'))) {
      this.contextMenu = null;
      this.markDirty();
      if (!hit) return true;
    }
    if (this.openMenu && (!hit || (!hit.id.startsWith('menu_') && !hit.id.startsWith('menubar_')))) {
      this.openMenu = null;
      this.markDirty();
      if (!hit) return true;
    }

    if (!hit) {
      // 点击空白桌面或窗内空白区：取消选中
      if (this.selectedIcon !== null || this.selectedGroup.size > 0) {
        this.selectedIcon = null;
        this.selectedGroup.clear();
        this.markDirty();
      }
      return false;
    }
    if (hit.disabled) return true;
    this.trigger(hit, px);
    return true;
  }

  /** 右键弹出 Mac 经典上下文菜单 */
  public handleRightClickAtUv(uv: THREE.Vector2): boolean {
    if (!this.powerOn) return false;
    const px = uv.x * this.width;
    const py = (1 - uv.y) * this.height;
    this.openMenu = null;
    if (this.renamingId !== null) this.commitRename();

    const hit = this.hitButton(px, py);
    if (py <= MENU_H) return true;

    let targetItem: DesktopItem | null = null;
    let targetFolderId: string | null = null;
    let inTrash = false;

    if (hit?.id.startsWith('icon_')) {
      const id = hit.id.slice(5);
      if (id === TRASH_ITEM.id) targetItem = TRASH_ITEM;
      else targetItem = this.findNodeInfo(id)?.item ?? null;
    } else if (hit?.id.startsWith('child_')) {
      targetItem = this.childButtons.get(hit.id) ?? null;
      const top = this.windows[this.windows.length - 1];
      if (top?.kind === 'trash') inTrash = true;
      else if (top?.kind === 'finder' && top.item) targetFolderId = top.item.id;
    } else if (hit?.id.startsWith('win_body_')) {
      const key = hit.id.slice('win_body_'.length);
      const win = this.windows.find((w) => w.key === key);
      if (win) {
        this.bringToFront(win);
        if (win.kind === 'finder' && win.item) targetFolderId = win.item.id;
        else if (win.kind === 'trash') inTrash = true;
      }
    }

    let entries: MenuEntry[];
    if (targetItem) {
      this.selectedIcon = targetItem.id;
      this.selectedGroup = new Set([targetItem.id]);
      if (inTrash) {
        entries = [
          { id: 'ctx_put_back', label: 'Put Back' },
          { id: 'ctx_info', label: 'Get Info' },
          { id: 'ctx_sep_1', label: '', sep: true },
          { id: 'ctx_purge', label: 'Delete Forever' },
        ];
      } else if (targetItem.kind === 'trash') {
        entries = [
          { id: 'ctx_open', label: 'Open' },
          { id: 'ctx_sep_1', label: '', sep: true },
          { id: 'ctx_empty_trash', label: 'Empty Trash', disabled: this.trashItems.length === 0 },
          { id: 'ctx_info', label: 'Get Info' },
        ];
      } else {
        const isFolder = targetItem.kind === 'folder';
        entries = [
          { id: 'ctx_open', label: 'Open' },
          { id: 'ctx_sep_1', label: '', sep: true },
          { id: 'ctx_new_folder', label: 'New Folder', disabled: !isFolder },
          { id: 'ctx_new_file', label: 'New File', disabled: !isFolder },
          { id: 'ctx_sep_2', label: '', sep: true },
          { id: 'ctx_info', label: 'Get Info' },
          { id: 'ctx_rename', label: 'Rename', disabled: targetItem.id === 'about' },
          { id: 'ctx_trash', label: 'Move to Trash', disabled: targetItem.id === 'about' },
        ];
      }
    } else if (inTrash) {
      entries = [
        { id: 'ctx_empty_trash', label: 'Empty Trash', disabled: this.trashItems.length === 0 },
      ];
    } else {
      this.selectedIcon = null;
      this.selectedGroup.clear();
      entries = [
        { id: 'ctx_new_folder', label: 'New Folder' },
        { id: 'ctx_new_file', label: 'New File' },
        { id: 'ctx_sep_1', label: '', sep: true },
        { id: 'ctx_paste', label: 'Paste', disabled: !this.clipboard },
        { id: 'ctx_cleanup', label: 'Clean Up' },
        { id: 'ctx_select_all', label: 'Select All' },
      ];
    }

    const menuW = 192;
    const menuH = this.measureMenuHeight(entries);
    this.contextMenu = {
      x: Math.min(this.width - menuW - 8, Math.max(8, px)),
      y: Math.min(this.height - menuH - 8, Math.max(MENU_H + 4, py)),
      targetItemId: targetItem?.id ?? null,
      targetFolderId: targetItem?.kind === 'folder' ? targetItem.id : targetFolderId,
      inTrash,
      entries,
    };
    this.markDirty();
    return true;
  }

  /** 返回 true 表示屏幕还在持续重绘（动画 / 视频 / 读盘 / 滚动中） */
  public update(dt: number, elapsedTime: number): boolean {
    if (this.powerOn) {
      for (const w of this.windows) {
        if (Math.abs(w.targetScroll - w.scroll) > 0.3) {
          w.scroll = THREE.MathUtils.lerp(w.scroll, w.targetScroll, Math.min(1, dt * 14));
          this.dirty = true;
        } else if (w.scroll !== w.targetScroll) {
          w.scroll = w.targetScroll;
          this.dirty = true;
        }
      }

      if (this.readingProject && Math.floor(elapsedTime * 12) !== Math.floor((elapsedTime - dt) * 12)) {
        this.dirty = true;
      }

      if (this.restartingUntil > 0) {
        if (performance.now() >= this.restartingUntil) {
          this.restartingUntil = 0;
        }
        this.dirty = true;
      }

      // 文本或重命名光标闪烁 (~2Hz)
      if (this.wantsTextInput()) {
        const bucket = Math.floor(elapsedTime * 2);
        if (bucket !== this.lastBlinkBucket) {
          this.lastBlinkBucket = bucket;
          this.textCursorVisible = bucket % 2 === 0;
          this.dirty = true;
        }
      }

      // 菜单栏时钟分钟变化时更新
      const minute = new Date().getMinutes();
      if (minute !== this.lastClockMinute) {
        this.lastClockMinute = minute;
        this.dirty = true;
      }

      // 视频播放中按 ~24fps 刷新屏幕纹理；音频播放中按 ~8fps 更新进度条
      const now = performance.now();
      for (const win of this.windows) {
        if (win.kind === 'video' && win.item?.fileUrl) {
          const v = this.videoPlayers.get(win.item.fileUrl);
          if (v && !v.paused && !v.ended && now - this.lastVideoPaintAt > 40) {
            this.lastVideoPaintAt = now;
            this.dirty = true;
            break;
          }
        }
        if (win.kind === 'audio' && win.item?.fileUrl) {
          const a = this.audioPlayers.get(win.item.fileUrl);
          if (a && !a.paused && !a.ended && now - this.lastVideoPaintAt > 120) {
            this.lastVideoPaintAt = now;
            this.dirty = true;
            break;
          }
        }
      }
    }

    if (!this.dirty) return false;
    this.dirty = false;
    this.render(elapsedTime);
    return true;
  }

  public isAnimating(): boolean {
    if (!this.powerOn) return false;
    if (this.dirty || this.readingProject !== null || this.restartingUntil > 0) return true;
    for (const v of this.videoPlayers.values()) {
      if (!v.paused && !v.ended) return true;
    }
    for (const a of this.audioPlayers.values()) {
      if (!a.paused && !a.ended) return true;
    }
    for (const w of this.windows) {
      if (Math.abs(w.targetScroll - w.scroll) > 0.3) return true;
    }
    return false;
  }

  public dispose(): void {
    this.pauseAllMedia();
    for (const a of this.audioPlayers.values()) a.src = '';
    for (const v of this.videoPlayers.values()) v.src = '';
    this.audioPlayers.clear();
    this.videoPlayers.clear();
    this.texture.dispose();
  }

  // ———————————————————— 文件系统与菜单动作 ————————————————————

  private cloneItems(items: DesktopItem[]): DesktopItem[] {
    return items.map((item) => ({
      ...item,
      items: item.items ? this.cloneItems(item.items) : undefined,
    }));
  }

  private pushUndo(textWin?: Win): void {
    this.undoStack.push({
      desktopItems: this.cloneItems(this.desktopItems),
      trashItems: this.trashItems.map((r) => ({
        originParentId: r.originParentId,
        item: this.cloneItems([r.item])[0],
      })),
      ...(textWin?.item ? { activeTextKey: textWin.key, activeTextValue: textWin.item.textContent ?? '' } : {}),
    });
    if (this.undoStack.length > 25) this.undoStack.shift();
  }

  private findNodeInfo(
    id: string,
    list: DesktopItem[] = this.desktopItems,
    parentFolderId: string | null = null
  ): { item: DesktopItem; parentList: DesktopItem[]; parentFolderId: string | null } | null {
    if (id === TRASH_ITEM.id) return { item: TRASH_ITEM, parentList: this.desktopItems, parentFolderId: null };
    for (const item of list) {
      if (item.id === id) return { item, parentList: list, parentFolderId };
      if (item.items) {
        const hit = this.findNodeInfo(id, item.items, item.id);
        if (hit) return hit;
      }
    }
    return null;
  }

  private activeTargetFolder(): DesktopItem | null {
    const top = this.windows[this.windows.length - 1];
    if (top?.kind === 'finder' && top.item) return top.item;
    return null;
  }

  private nextUntitledName(base: string, siblings: DesktopItem[]): string {
    const existing = new Set(siblings.map((s) => s.label));
    if (!existing.has(base)) return base;
    for (let n = 2; n < 200; n += 1) {
      const candidate = `${base} ${n}`;
      if (!existing.has(candidate)) return candidate;
    }
    return `${base} ${Date.now() % 1000}`;
  }

  private createNewFolder(targetFolderId: string | null): void {
    const folder = targetFolderId ? this.findNodeInfo(targetFolderId)?.item ?? null : this.activeTargetFolder();
    const list = folder?.kind === 'folder' ? (folder.items ??= []) : this.desktopItems;
    this.pushUndo();
    const created: DesktopItem = {
      id: `local_dir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label: this.nextUntitledName('untitled folder', list),
      kind: 'folder',
      items: [],
    };
    list.push(created);
    this.selectedIcon = created.id;
    this.selectedGroup = new Set([created.id]);
    this.markDirty();
  }

  private createNewFile(targetFolderId: string | null): void {
    const folder = targetFolderId ? this.findNodeInfo(targetFolderId)?.item ?? null : this.activeTargetFolder();
    const list = folder?.kind === 'folder' ? (folder.items ??= []) : this.desktopItems;
    this.pushUndo();
    const created: DesktopItem = {
      id: `local_file_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      label: this.nextUntitledName('untitled', list),
      kind: 'text',
      textContent: '',
    };
    list.push(created);
    this.selectedIcon = created.id;
    this.selectedGroup = new Set([created.id]);
    this.openItem(created);
    this.markDirty();
  }

  private startRename(id: string): void {
    if (id === TRASH_ITEM.id || id === 'about') return;
    const hit = this.findNodeInfo(id)?.item;
    if (!hit) return;
    this.renamingId = hit.id;
    this.renameBuffer = hit.label;
    this.selectedIcon = hit.id;
    this.markDirty();
  }

  private commitRename(): void {
    if (this.renamingId === null) return;
    const id = this.renamingId;
    const nextName = this.renameBuffer.trim();
    this.renamingId = null;
    this.renameBuffer = '';
    if (!nextName) {
      this.markDirty();
      return;
    }
    const info = this.findNodeInfo(id);
    if (info && info.item.label !== nextName) {
      this.pushUndo();
      info.item.label = nextName;
      for (const win of this.windows) {
        if (win.item?.id === id) win.title = nextName;
      }
    }
    this.markDirty();
  }

  private moveToTrash(id: string): void {
    if (id === TRASH_ITEM.id || id === 'about') return;
    const info = this.findNodeInfo(id);
    if (!info) return;
    this.pushUndo();
    const idx = info.parentList.indexOf(info.item);
    if (idx >= 0) info.parentList.splice(idx, 1);
    this.trashItems.push({ item: info.item, originParentId: info.parentFolderId });
    this.closeWindowsReferencing(info.item);
    if (this.selectedIcon === id) this.selectedIcon = null;
    this.selectedGroup.delete(id);
    this.markDirty();
  }

  private putBackFromTrash(id: string): void {
    const idx = this.trashItems.findIndex((t) => t.item.id === id);
    if (idx < 0) return;
    this.pushUndo();
    const [rec] = this.trashItems.splice(idx, 1);
    const parent = rec.originParentId ? this.findNodeInfo(rec.originParentId)?.item : null;
    const dest = parent?.kind === 'folder' ? (parent.items ??= []) : this.desktopItems;
    dest.push(rec.item);
    this.markDirty();
  }

  private purgeFromTrash(id: string): void {
    const idx = this.trashItems.findIndex((t) => t.item.id === id);
    if (idx < 0) return;
    this.pushUndo();
    this.trashItems.splice(idx, 1);
    this.markDirty();
  }

  private emptyTrash(): void {
    if (this.trashItems.length === 0) return;
    this.pushUndo();
    this.trashItems = [];
    this.selectedIcon = null;
    this.markDirty();
  }

  private closeWindowsReferencing(item: DesktopItem): void {
    const ids = new Set<string>();
    const collect = (node: DesktopItem) => {
      ids.add(node.id);
      node.items?.forEach(collect);
    };
    collect(item);
    this.windows = this.windows.filter((w) => {
      const hit = w.item && ids.has(w.item.id);
      if (hit) this.stopWindowMedia(w);
      return !hit;
    });
  }

  private openInfoDialog(item: DesktopItem): void {
    const key = `info:${item.id}`;
    const existing = this.windows.find((w) => w.key === key);
    if (existing) {
      this.bringToFront(existing);
      return;
    }
    const info = this.findNodeInfo(item.id);
    const where = info?.parentFolderId
      ? this.findNodeInfo(info.parentFolderId)?.item.label ?? 'Folder'
      : this.trashItems.some((t) => t.item.id === item.id)
        ? 'Trash'
        : 'Desktop';
    this.openWindow({
      key,
      kind: 'info',
      title: `${item.label} Info`,
      w: 360,
      h: 270,
      item,
      project: null,
      fromTape: false,
      infoTarget: { item, where, childCount: item.items?.length ?? 0 },
    });
  }

  // ———————————————————— 窗口管理 ————————————————————

  private openItem(item: DesktopItem | null, insideFinder?: Win): void {
    if (!item) return;
    if (item.kind === 'about') {
      const existing = this.windows.find((w) => w.key === 'about');
      if (existing) return this.bringToFront(existing);
      this.openWindow({ key: 'about', kind: 'about', title: '个人介绍', w: 580, h: 420, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'folder') {
      if (insideFinder && insideFinder.kind === 'finder' && insideFinder.history) {
        const nextHistory = insideFinder.history.slice(0, (insideFinder.historyIndex ?? 0) + 1);
        nextHistory.push(item);
        insideFinder.history = nextHistory;
        insideFinder.historyIndex = nextHistory.length - 1;
        insideFinder.item = item;
        insideFinder.title = item.label;
        insideFinder.scroll = insideFinder.targetScroll = 0;
        this.bringToFront(insideFinder);
        this.markDirty();
        return;
      }
      const key = `finder:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      const count = item.items?.length ?? 0;
      const rows = Math.max(1, Math.ceil(count / 4));
      const h = Math.min(540, Math.max(300, rows * 92 + 94));
      this.openWindow({
        key,
        kind: 'finder',
        title: item.label,
        w: 500,
        h,
        item,
        project: null,
        history: [item],
        historyIndex: 0,
        fromTape: false,
      });
      return;
    }
    if (item.kind === 'trash') {
      const existing = this.windows.find((w) => w.key === 'trash');
      if (existing) return this.bringToFront(existing);
      this.openWindow({ key: 'trash', kind: 'trash', title: item.label, w: 460, h: 310, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'text') {
      const key = `text:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      this.openWindow({ key, kind: 'text', title: item.label, w: 460, h: 330, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'image') {
      const key = `image:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      this.preloadUrl(item.fileUrl ?? undefined);
      this.openWindow({ key, kind: 'image', title: item.label, w: 620, h: 480, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'pdf') {
      const key = `pdf:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      const webpPages = item.pages && item.pages.length > 0 ? item.pages : null;
      const cacheKey = webpPages ? `webp:${item.id}` : item.fileUrl ?? '';
      if (cacheKey && !this.pdfCache.has(cacheKey)) {
        this.pdfCache.set(cacheKey, 'loading');
        if (webpPages) {
          // 优先逐页加载预生成的 WebP 图片：无需加载 pdf.js，第 1 页秒出
          const loaded: HTMLImageElement[] = [];
          const total = webpPages.length;
          this.pdfProgress.set(cacheKey, { loaded: 0, total });
          void (async () => {
            for (const pageUrl of webpPages) {
              const img = await new Promise<HTMLImageElement | null>((resolve) => {
                const el = new Image();
                el.decoding = 'async';
                el.onload = () => resolve(el);
                el.onerror = () => resolve(null);
                el.src = pageUrl;
              });
              if (img) {
                loaded.push(img);
                this.pdfCache.set(cacheKey, [...loaded]);
                this.pdfProgress.set(cacheKey, { loaded: loaded.length, total });
                this.markDirty();
              }
            }
            this.pdfCache.set(cacheKey, loaded.length > 0 ? loaded : 'error');
            this.pdfProgress.delete(cacheKey);
            this.markDirty();
          })();
        } else if (item.fileUrl) {
          const pdfUrl = item.fileUrl;
          void import('../config/resumePdf')
            .then(({ loadPdfCanvases }) =>
              loadPdfCanvases(pdfUrl, 80, 1120, (partialPages, total) => {
                this.pdfCache.set(cacheKey, [...partialPages]);
                this.pdfProgress.set(cacheKey, { loaded: partialPages.length, total });
                this.markDirty();
              })
            )
            .then((canvases) => {
              this.pdfCache.set(cacheKey, canvases.length > 0 ? canvases : 'error');
              this.pdfProgress.delete(cacheKey);
              this.markDirty();
            })
            .catch(() => {
              this.pdfCache.set(cacheKey, 'error');
              this.pdfProgress.delete(cacheKey);
              this.markDirty();
            });
        }
      }
      this.openWindow({ key, kind: 'pdf', title: item.label, w: 680, h: 560, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'audio') {
      const key = `audio:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      if (item.fileUrl) this.ensureAudio(item.fileUrl);
      this.openWindow({ key, kind: 'audio', title: item.label, w: 440, h: 250, item, project: null, fromTape: false });
      return;
    }
    if (item.kind === 'video') {
      const key = `video:${item.id}`;
      const existing = this.windows.find((w) => w.key === key);
      if (existing) return this.bringToFront(existing);
      if (item.fileUrl) this.ensureVideo(item.fileUrl);
      this.openWindow({ key, kind: 'video', title: item.label, w: 640, h: 450, item, project: null, fromTape: false });
      return;
    }
    const project = item.projectId ? getProjectById(item.projectId) ?? null : null;
    if (project) {
      this.openPage(project, false);
    } else {
      this.openWindow({ key: `page:${item.id}`, kind: 'page', title: `${item.label} — 浏览器`, w: 640, h: 480, item, project: null, fromTape: false });
    }
  }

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
    const x = Math.max(16, Math.min(this.width - spec.w - 16, 150 + this.cascade * 26));
    const y = Math.max(MENU_H + 8, Math.min(this.height - spec.h - 16, MENU_H + 42 + this.cascade * 22));
    const win: Win = { ...spec, x, y, scroll: 0, targetScroll: 0, maxScroll: 0 };
    this.windows.push(win);
    this.cascade = (this.cascade + 1) % 6;
    this.markDirty();
    return win;
  }

  private bringToFront(win: Win): void {
    this.windows = this.windows.filter((w) => w !== win);
    this.windows.push(win);
    this.markDirty();
  }

  private closeWindow(key: string): void {
    const target = this.windows.find((w) => w.key === key);
    if (target) this.stopWindowMedia(target);
    this.windows = this.windows.filter((w) => w.key !== key);
    this.markDirty();
  }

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
      win.x = 10;
      win.y = MENU_H + 6;
      win.w = this.width - 20;
      win.h = this.height - (MENU_H + 6) - 10;
      win.zoomed = true;
    }
    this.bringToFront(win);
    this.markDirty();
  }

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

  // ———————————————————— 媒体管理 ————————————————————

  private ensureAudio(url: string): HTMLAudioElement {
    let el = this.audioPlayers.get(url);
    if (!el) {
      el = new Audio(url);
      el.preload = 'metadata';
      el.addEventListener('ended', () => this.markDirty());
      el.addEventListener('loadedmetadata', () => this.markDirty());
      this.audioPlayers.set(url, el);
    }
    return el;
  }

  private ensureVideo(url: string): HTMLVideoElement {
    let el = this.videoPlayers.get(url);
    if (!el) {
      el = document.createElement('video');
      el.src = url;
      el.playsInline = true;
      el.preload = 'auto';
      el.addEventListener('loadeddata', () => this.markDirty());
      el.addEventListener('ended', () => this.markDirty());
      this.videoPlayers.set(url, el);
    }
    return el;
  }

  private stopWindowMedia(win: Win): void {
    const url = win.item?.fileUrl;
    if (!url) return;
    if (win.kind === 'audio') {
      const a = this.audioPlayers.get(url);
      if (a) a.pause();
    } else if (win.kind === 'video') {
      const v = this.videoPlayers.get(url);
      if (v) v.pause();
    }
  }

  private pauseAllMedia(): void {
    for (const a of this.audioPlayers.values()) a.pause();
    for (const v of this.videoPlayers.values()) v.pause();
  }

  private preloadUrl(url?: string): void {
    if (!url || this.imageCache.has(url)) return;
    const img = new Image();
    img.onload = () => this.markDirty();
    img.src = url;
    this.imageCache.set(url, img);
  }

  // ———————————————————— 点击分发 ————————————————————

  private trigger(btn: CrtButtonRect, px: number): void {
    const id = btn.id;
    const now = performance.now();

    if (id.startsWith('menubar_')) {
      const key = id.slice('menubar_'.length) as MenuKey;
      this.contextMenu = null;
      this.openMenu = this.openMenu === key ? null : key;
      this.markDirty();
      return;
    }

    if (id.startsWith('menu_') || id.startsWith('ctx_')) {
      const targetFolderId = this.contextMenu?.targetFolderId ?? null;
      const targetItemId = this.contextMenu?.targetItemId ?? this.selectedIcon;
      this.openMenu = null;
      this.contextMenu = null;
      this.execMenuAction(id, targetItemId, targetFolderId);
      return;
    }

    if (id.startsWith('icon_')) {
      const itemId = id.slice(5);
      const isDouble = this.lastClick?.id === id && now - this.lastClick.at <= 550;
      this.lastClick = { id, at: now };
      this.selectedIcon = itemId;
      this.selectedGroup = new Set([itemId]);
      if (isDouble) {
        const hit = itemId === TRASH_ITEM.id ? TRASH_ITEM : this.findNodeInfo(itemId)?.item ?? null;
        this.openItem(hit);
      }
      this.markDirty();
      return;
    }

    if (id.startsWith('child_')) {
      const item = this.childButtons.get(id) ?? null;
      const isDouble = this.lastClick?.id === id && now - this.lastClick.at <= 550;
      this.lastClick = { id, at: now };
      if (item) {
        this.selectedIcon = item.id;
        this.selectedGroup = new Set([item.id]);
      }
      if (isDouble && item) {
        const top = this.windows[this.windows.length - 1];
        if (top?.kind === 'trash') this.openInfoDialog(item);
        else this.openItem(item, top?.kind === 'finder' ? top : undefined);
      }
      this.markDirty();
      return;
    }

    if (id.startsWith('win_close_')) {
      this.closeWindow(id.slice('win_close_'.length));
    } else if (id.startsWith('win_zoom_')) {
      const win = this.windows.find((w) => `win_zoom_${w.key}` === id);
      if (win) this.toggleWindowZoom(win);
    } else if (id.startsWith('finder_back_')) {
      const win = this.windows.find((w) => `finder_back_${w.key}` === id);
      if (win && win.history && (win.historyIndex ?? 0) > 0) {
        win.historyIndex = (win.historyIndex ?? 1) - 1;
        win.item = win.history[win.historyIndex];
        win.title = win.item.label;
        win.scroll = win.targetScroll = 0;
        this.bringToFront(win);
      }
    } else if (id.startsWith('finder_fwd_')) {
      const win = this.windows.find((w) => `finder_fwd_${w.key}` === id);
      if (win && win.history && (win.historyIndex ?? 0) < win.history.length - 1) {
        win.historyIndex = (win.historyIndex ?? 0) + 1;
        win.item = win.history[win.historyIndex];
        win.title = win.item.label;
        win.scroll = win.targetScroll = 0;
        this.bringToFront(win);
      }
    } else if (id === 'trash_put_back') {
      if (this.selectedIcon) this.putBackFromTrash(this.selectedIcon);
    } else if (id === 'trash_empty') {
      this.emptyTrash();
    } else if (id.startsWith('media_toggle_')) {
      const key = id.slice('media_toggle_'.length);
      const win = this.windows.find((w) => w.key === key);
      const url = win?.item?.fileUrl;
      if (win && url) {
        const media = win.kind === 'audio' ? this.ensureAudio(url) : this.ensureVideo(url);
        if (media.paused) void media.play().catch(() => {});
        else media.pause();
      }
    } else if (id.startsWith('media_seek_')) {
      const key = id.slice('media_seek_'.length);
      const win = this.windows.find((w) => w.key === key);
      const url = win?.item?.fileUrl;
      if (win && url) {
        const media = win.kind === 'audio' ? this.ensureAudio(url) : this.ensureVideo(url);
        if (Number.isFinite(media.duration) && media.duration > 0) {
          const ratio = THREE.MathUtils.clamp((px - btn.x) / Math.max(1, btn.w), 0, 1);
          media.currentTime = ratio * media.duration;
        }
      }
    } else if (id.startsWith('media_mute_')) {
      const key = id.slice('media_mute_'.length);
      const win = this.windows.find((w) => w.key === key);
      const url = win?.item?.fileUrl;
      if (win?.kind === 'video' && url) {
        const v = this.ensureVideo(url);
        v.muted = !v.muted;
      }
    } else if (id.startsWith('media_ext_')) {
      const key = id.slice('media_ext_'.length);
      const win = this.windows.find((w) => w.key === key);
      if (win?.item?.fileUrl) this.actions.onOpenExternal?.(win.item.fileUrl);
    } else if (id.startsWith('media_zoom_')) {
      const key = id.slice('media_zoom_'.length);
      const win = this.windows.find((w) => w.key === key);
      if (win?.item?.fileUrl) this.actions.onZoomImage(win.item.fileUrl, win.item.label);
    } else if (id.startsWith('scroll_up_')) {
      const key = id.slice('scroll_up_'.length);
      const win = this.windows.find((w) => w.key === key);
      if (win) {
        this.bringToFront(win);
        win.targetScroll = THREE.MathUtils.clamp(win.targetScroll - 240, 0, win.maxScroll);
        this.rememberScroll(win);
      }
    } else if (id.startsWith('scroll_down_')) {
      const key = id.slice('scroll_down_'.length);
      const win = this.windows.find((w) => w.key === key);
      if (win) {
        this.bringToFront(win);
        win.targetScroll = THREE.MathUtils.clamp(win.targetScroll + 240, 0, win.maxScroll);
        this.rememberScroll(win);
      }
    } else if (id.startsWith('win_body_') || id.startsWith('win_title_')) {
      const win = this.windows.find((w) => `win_body_${w.key}` === id || `win_title_${w.key}` === id);
      if (win) this.bringToFront(win);
    } else if (id === 'prev') {
      this.stepPage(-1);
    } else if (id === 'next') {
      this.stepPage(1);
    } else if (id === 'zoom' || id === 'image' || id.startsWith('image:')) {
      const project = this.focusedPage()?.project;
      const imgIdx = id.startsWith('image:')
        ? Number.parseInt(id.slice('image:'.length), 10)
        : (this.pageMemory.get(project?.id ?? '') ?? 0);
      const page = project?.pages[Number.isFinite(imgIdx) ? imgIdx : 0];
      if (project && page) this.actions.onZoomImage(page.image, page.caption || page.title || project.title);
    } else if (id === 'eject') {
      this.actions.onEjectTape();
    } else if (id === 'open_link') {
      const url = this.focusedPage()?.project?.linkUrl;
      if (url && /^(https?:\/\/|mailto:)/i.test(url)) this.actions.onOpenExternal?.(url);
    } else if (id === 'open_resume') {
      const resume = getResumePdf();
      const url = resume?.pdfUrl || PROFILE.resumeUrl;
      if (url) {
        this.openItem({
          id: 'builtin-resume-pdf',
          label: resume?.fileName || '个人简历.pdf',
          kind: 'pdf',
          fileUrl: url,
        });
      }
    } else if (id === 'compose_mail') {
      const email = getSiteProfile().email || PROFILE.email;
      if (email) this.actions.onOpenExternal?.(`mailto:${email}`);
    } else if (id === 'restart_now') {
      this.restartingUntil = 0;
    }
    this.markDirty();
  }

  private execMenuAction(actionId: string, targetItemId: string | null, targetFolderId: string | null): void {
    switch (actionId) {
      case 'menu_apple_about':
        this.openWindow({ key: 'about_mac', kind: 'info', title: 'About This Macintosh', w: 380, h: 250, item: null, project: null, fromTape: false });
        break;
      case 'menu_apple_profile':
        this.openItem(this.findNodeInfo('about')?.item ?? null);
        break;
      case 'menu_apple_projects':
        this.openItem(this.findNodeInfo('projects')?.item ?? null);
        break;

      case 'menu_file_new_folder':
      case 'ctx_new_folder':
        this.createNewFolder(targetFolderId);
        break;
      case 'menu_file_new_file':
      case 'ctx_new_file':
        this.createNewFile(targetFolderId);
        break;
      case 'menu_file_open':
      case 'ctx_open': {
        const hit = targetItemId ? this.findNodeInfo(targetItemId)?.item ?? null : null;
        const top = this.windows[this.windows.length - 1];
        this.openItem(hit, top?.kind === 'finder' ? top : undefined);
        break;
      }
      case 'menu_file_rename':
      case 'ctx_rename':
        if (targetItemId) this.startRename(targetItemId);
        break;
      case 'menu_file_trash':
      case 'ctx_trash':
        if (targetItemId) this.moveToTrash(targetItemId);
        break;
      case 'menu_file_info':
      case 'ctx_info': {
        const item = targetItemId
          ? this.findNodeInfo(targetItemId)?.item ?? this.trashItems.find((t) => t.item.id === targetItemId)?.item ?? null
          : this.windows[this.windows.length - 1]?.item ?? null;
        if (item) this.openInfoDialog(item);
        break;
      }

      case 'ctx_put_back':
        if (targetItemId) this.putBackFromTrash(targetItemId);
        break;
      case 'ctx_purge':
        if (targetItemId) this.purgeFromTrash(targetItemId);
        break;
      case 'ctx_empty_trash':
      case 'menu_special_empty_trash':
        this.emptyTrash();
        break;

      case 'menu_edit_undo':
      case 'menu_edit_cut':
      case 'menu_edit_copy':
      case 'menu_edit_paste':
      case 'menu_edit_clear':
      case 'menu_edit_select_all':
        this.execEdit(actionId.replace(/^menu_/, ''));
        break;
      case 'ctx_paste':
        this.execEdit('edit_paste', targetFolderId);
        break;
      case 'ctx_select_all':
        this.execEdit('edit_select_all');
        break;

      case 'menu_view_icon':
        this.viewMode = 'icon';
        break;
      case 'menu_view_name':
        this.viewMode = 'list';
        this.sortFolderAlphabetically();
        break;
      case 'menu_view_cleanup':
      case 'menu_special_cleanup':
      case 'ctx_cleanup':
        this.sortFolderAlphabetically();
        break;

      case 'menu_special_close_all':
        this.pauseAllMedia();
        this.windows = [];
        break;
      case 'menu_special_restart':
        this.pauseAllMedia();
        this.windows = [];
        this.selectedIcon = null;
        this.restartingUntil = performance.now() + 950;
        break;

      case 'menu_help_finder':
        this.openWindow({ key: 'help', kind: 'help', title: 'Finder Help', w: 460, h: 320, item: null, project: null, fromTape: false });
        break;
      case 'menu_help_about':
        this.openItem(this.findNodeInfo('about')?.item ?? null);
        break;
    }
    this.markDirty();
  }

  private execEdit(op: string, targetFolderId: string | null = null): void {
    const top = this.windows[this.windows.length - 1];
    if (op === 'edit_undo') {
      const snap = this.undoStack.pop();
      if (!snap) return;
      this.desktopItems = snap.desktopItems;
      this.trashItems = snap.trashItems;
      if (snap.activeTextKey) {
        const w = this.windows.find((win) => win.key === snap.activeTextKey);
        if (w?.item) w.item.textContent = snap.activeTextValue ?? '';
      }
      this.syncOpenWindowsAfterFsChange();
      this.markDirty();
      return;
    }

    if (top?.kind === 'text' && top.item) {
      if (op === 'edit_copy') {
        this.textClipboard = top.item.textContent ?? '';
      } else if (op === 'edit_cut') {
        this.pushUndo(top);
        this.textClipboard = top.item.textContent ?? '';
        top.item.textContent = '';
      } else if (op === 'edit_paste' && this.textClipboard) {
        this.pushUndo(top);
        top.item.textContent = (top.item.textContent ?? '') + this.textClipboard;
      } else if (op === 'edit_clear') {
        this.pushUndo(top);
        top.item.textContent = '';
      } else if (op === 'edit_select_all') {
        this.textClipboard = top.item.textContent ?? '';
      }
      this.markDirty();
      return;
    }

    if ((op === 'edit_copy' || op === 'edit_cut') && this.selectedIcon && this.selectedIcon !== TRASH_ITEM.id && this.selectedIcon !== 'about') {
      const info = this.findNodeInfo(this.selectedIcon);
      if (info) {
        this.clipboard = { mode: op === 'edit_cut' ? 'cut' : 'copy', item: this.cloneItems([info.item])[0] };
        if (op === 'edit_cut') {
          this.pushUndo();
          const idx = info.parentList.indexOf(info.item);
          if (idx >= 0) info.parentList.splice(idx, 1);
          this.selectedIcon = null;
        }
      }
    } else if (op === 'edit_paste' && this.clipboard) {
      const folder = targetFolderId ? this.findNodeInfo(targetFolderId)?.item ?? null : this.activeTargetFolder();
      const list = folder?.kind === 'folder' ? (folder.items ??= []) : this.desktopItems;
      this.pushUndo();
      const pasted = this.cloneItems([this.clipboard.item])[0];
      pasted.id = `paste_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      if (this.clipboard.mode === 'copy') {
        pasted.label = this.nextUntitledName(`${pasted.label} copy`, list);
      } else {
        this.clipboard = null;
      }
      list.push(pasted);
      this.selectedIcon = pasted.id;
      this.selectedGroup = new Set([pasted.id]);
    } else if (op === 'edit_clear' && this.selectedIcon) {
      this.moveToTrash(this.selectedIcon);
    } else if (op === 'edit_select_all') {
      const folder = this.activeTargetFolder();
      const list = folder?.items ?? this.desktopItems;
      this.selectedGroup = new Set(list.map((i) => i.id));
      this.selectedIcon = list[0]?.id ?? null;
    }
    this.markDirty();
  }

  private getDesktopIconPos(itemId: string, index: number): { x: number; y: number } {
    const saved = this.desktopPos.get(itemId);
    if (saved) return saved;
    const rows = 6;
    const idx = Math.max(0, index);
    const col = Math.floor(idx / rows);
    const row = idx % rows;
    return {
      x: 26 + col * CELL_W + CELL_W / 2,
      y: MENU_H + 20 + row * CELL_H,
    };
  }

  private isDescendantItem(possibleParent: DesktopItem, maybeChildId: string): boolean {
    if (possibleParent.id === maybeChildId) return true;
    for (const child of possibleParent.items ?? []) {
      if (this.isDescendantItem(child, maybeChildId)) return true;
    }
    return false;
  }

  private resolveIconDropTarget(
    px: number,
    py: number,
    dragged: DesktopItem,
    sourceFolderId: string | null
  ): string | null {
    // 从上到下检查命中目标（跳过正在拖动的图标本身）
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (px < b.x || px > b.x + b.w || py < b.y || py > b.y + b.h) continue;
      if (b.id === `icon_${dragged.id}`) continue;
      if (b.id === `icon_${TRASH_ITEM.id}`) {
        return dragged.id === 'about' ? null : TRASH_ITEM.id;
      }
      if (b.id.startsWith('icon_')) {
        const targetId = b.id.slice(5);
        const target = this.findNodeInfo(targetId)?.item;
        if (target?.kind === 'folder' && !this.isDescendantItem(dragged, target.id)) {
          return `folder:${target.id}`;
        }
      }
      if (b.id.startsWith('child_')) {
        const target = this.childButtons.get(b.id);
        if (target && target.id !== dragged.id && target.kind === 'folder' && !this.isDescendantItem(dragged, target.id)) {
          return `folder:${target.id}`;
        }
      }
      if (b.id.startsWith('win_body_')) {
        const key = b.id.slice('win_body_'.length);
        const win = this.windows.find((w) => w.key === key);
        if (win?.kind === 'trash') return dragged.id === 'about' ? null : TRASH_ITEM.id;
        if (win?.kind === 'finder' && win.item && win.item.id !== sourceFolderId && !this.isDescendantItem(dragged, win.item.id)) {
          return `folder:${win.item.id}`;
        }
        return null;
      }
    }
    // 如果原本在文件夹窗口里，拖到空白桌面则移出到桌面
    return sourceFolderId !== null ? 'desktop' : null;
  }

  private moveItemIntoFolder(itemId: string, targetFolderId: string): void {
    const src = this.findNodeInfo(itemId);
    const dst = this.findNodeInfo(targetFolderId);
    if (!src || !dst || dst.item.kind !== 'folder') return;
    if (src.item.id === dst.item.id || this.isDescendantItem(src.item, dst.item.id)) return;
    if (src.parentFolderId === targetFolderId) return;
    this.pushUndo();
    const idx = src.parentList.indexOf(src.item);
    if (idx >= 0) src.parentList.splice(idx, 1);
    (dst.item.items ??= []).push(src.item);
    this.desktopPos.delete(itemId);
    this.selectedIcon = dst.item.id;
    this.selectedGroup = new Set([dst.item.id]);
    this.syncOpenWindowsAfterFsChange();
    this.markDirty();
  }

  private moveItemToDesktop(itemId: string, dropX: number, dropY: number): void {
    const src = this.findNodeInfo(itemId);
    if (!src || src.parentFolderId === null) return;
    this.pushUndo();
    const idx = src.parentList.indexOf(src.item);
    if (idx >= 0) src.parentList.splice(idx, 1);
    this.desktopItems.push(src.item);
    this.desktopPos.set(src.item.id, {
      x: Math.max(46, Math.min(this.width - 46, dropX)),
      y: Math.max(MENU_H + 14, Math.min(this.height - 96, dropY)),
    });
    this.selectedIcon = src.item.id;
    this.selectedGroup = new Set([src.item.id]);
    this.syncOpenWindowsAfterFsChange();
    this.markDirty();
  }

  private sortFolderAlphabetically(): void {
    const folder = this.activeTargetFolder();
    if (!folder) this.desktopPos.clear();
    const list = folder?.items ?? this.desktopItems;
    list.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
    this.markDirty();
  }

  private syncOpenWindowsAfterFsChange(): void {
    for (const w of this.windows) {
      if (w.item) {
        const hit = this.findNodeInfo(w.item.id)?.item;
        if (hit) w.item = hit;
      }
    }
  }

  // ———————————————————— 走带 / 图片缓存 ————————————————————

  private scrollKey(projectId: string, pageIdx: number): string {
    return `${projectId}:${pageIdx}`;
  }

  private rememberScroll(win: Win): void {
    const p = win.project;
    if (!p) return;
    this.scrollMemory.set(this.scrollKey(p.id, this.pageMemory.get(p.id) ?? 0), win.targetScroll);
  }

  private preload(project: ProjectItem): void {
    if (project.coverImage) this.preloadUrl(project.coverImage);
    for (const p of project.pages) {
      if (p?.image) this.preloadUrl(p.image);
    }
  }

  // ———————————————————— 绘制 ————————————————————

  private render(time: number): void {
    const ctx = this.ctx;
    ctx.setTransform(CANVAS_SCALE, 0, 0, CANVAS_SCALE, 0, 0);
    this.buttons = [];
    this.childButtons.clear();

    if (!this.powerOn) {
      ctx.fillStyle = '#05080a';
      ctx.fillRect(0, 0, this.width, this.height);
      this.drawGlass();
      this.texture.needsUpdate = true;
      return;
    }

    if (this.restartingUntil > 0) {
      this.drawBootScreen();
      this.drawGlass();
      this.texture.needsUpdate = true;
      return;
    }

    this.drawDesktop();
    const top = this.windows[this.windows.length - 1] ?? null;
    for (const win of this.windows) this.drawWindow(win, win === top);
    if (this.readingProject) this.drawReading(this.readingProject, time);
    if (this.iconDrag?.moved) this.drawIconDragGhost();
    this.drawMenuBar();
    if (this.openMenu) this.drawMenuDropdown(this.openMenu);
    if (this.contextMenu) this.drawContextMenu(this.contextMenu);
    this.drawGlass();
    this.texture.needsUpdate = true;
  }

  private drawIconDragGhost(): void {
    const d = this.iconDrag;
    if (!d) return;
    const ctx = this.ctx;
    const cx = Math.max(36, Math.min(this.width - 36, d.curX - d.offsetX));
    const top = Math.max(MENU_H + 6, Math.min(this.height - 80, d.curY - d.offsetY));
    const left = cx - ICON / 2;

    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = INK;
    ctx.fillRect(left, top, ICON, ICON);
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(left + 1, top + 1, ICON - 2, ICON - 2);
    ctx.setLineDash([]);
    this.drawGlyph(d.item.kind, left, top, ICON, true);

    ctx.font = `800 13px ${FONT}`;
    const tw = Math.min(CELL_W - 4, Math.max(46, ctx.measureText(d.item.label).width + 12));
    const ly = top + ICON + 5;
    ctx.fillStyle = INK;
    ctx.fillRect(cx - tw / 2, ly, tw, 20);
    ctx.fillStyle = PAPER;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(d.item.label, cx, ly + 11, tw - 6);
    ctx.restore();
  }

  private drawBootScreen(): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#bcbcbc';
    ctx.fillRect(0, 0, this.width, this.height);
    const w = 360;
    const h = 190;
    const x = (this.width - w) / 2;
    const y = (this.height - h) / 2;
    ctx.fillStyle = PAPER;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.strokeRect(x, y, w, h);
    ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);

    // Classic Happy Mac icon
    const mx = this.width / 2 - 22;
    const my = y + 36;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(mx, my, 44, 52);
    ctx.strokeRect(mx + 6, my + 6, 32, 24);
    ctx.fillStyle = INK;
    ctx.fillRect(mx + 15, my + 14, 3, 5);
    ctx.fillRect(mx + 26, my + 14, 3, 5);
    ctx.beginPath();
    ctx.arc(mx + 22, my + 22, 6, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    ctx.font = `700 18px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Welcome to Macintosh.', this.width / 2, y + 124);
    this.buttons.push({ id: 'restart_now', x, y, w, h, label: 'Restart' });
  }

  private drawDesktop(): void {
    const ctx = this.ctx;
    ctx.fillStyle = this.dither ?? DESKTOP_A;
    ctx.fillRect(0, 0, this.width, this.height);

    this.desktopItems.forEach((item, i) => {
      const pos = this.getDesktopIconPos(item.id, i);
      this.drawIcon(pos.x, pos.y, ICON, item, `icon_${item.id}`, 13, CELL_W);
    });
    this.drawIcon(this.width - CELL_W / 2 - 14, this.height - CELL_H - 4, ICON, TRASH_ITEM, `icon_${TRASH_ITEM.id}`, 13, CELL_W);
  }

  private drawIcon(cx: number, top: number, size: number, item: DesktopItem, buttonId: string, fontSize: number, cellW: number): void {
    const ctx = this.ctx;
    const isDropTarget =
      !!this.iconDrag?.moved &&
      (this.iconDrag.dropTargetId === `folder:${item.id}` ||
        (item.id === TRASH_ITEM.id && this.iconDrag.dropTargetId === TRASH_ITEM.id));
    const selected = this.selectedIcon === item.id || this.selectedGroup.has(item.id) || isDropTarget;
    const hover = this.hoveredButtonId === buttonId;
    const renaming = this.renamingId === item.id;
    const left = cx - size / 2;

    ctx.fillStyle = selected ? INK : PAPER;
    ctx.fillRect(left, top, size, size);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.strokeRect(left + 1.5, top + 1.5, size - 3, size - 3);
    this.drawGlyph(item.kind, left, top, size, selected);

    const label = renaming ? `${this.renameBuffer}${this.textCursorVisible ? '|' : ''}` : item.label;
    ctx.font = `800 ${fontSize}px ${FONT}`;
    const tw = Math.min(cellW - 4, Math.max(46, ctx.measureText(label).width + 12));
    const labelH = fontSize + 7;
    const ly = top + size + 5;
    ctx.fillStyle = renaming ? PAPER : selected ? INK : PAPER;
    ctx.fillRect(cx - tw / 2, ly, tw, labelH);
    if (renaming) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx - tw / 2 + 0.5, ly + 0.5, tw - 1, labelH - 1);
    } else if (hover && !selected) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - tw / 2 + 0.5, ly + 0.5, tw - 1, labelH - 1);
    }
    ctx.fillStyle = renaming ? INK : selected ? PAPER : INK;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, ly + labelH / 2 + 1, tw - 6);

    this.buttons.push({ id: buttonId, x: left - 8, y: top - 4, w: size + 16, h: size + labelH + 14, label: item.label });
  }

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
    } else if (kind === 'trash') {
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
      if (this.trashItems.length > 0) {
        ctx.fillStyle = inverted ? '#d98a5b' : '#222222';
        ctx.fillRect(19, 13, 16, 2);
      }
    } else {
      // 文档外框（折角纸张）
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(12, 8);
      ctx.lineTo(32, 8);
      ctx.lineTo(40, 16);
      ctx.lineTo(40, 46);
      ctx.lineTo(12, 46);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(32, 8);
      ctx.lineTo(32, 16);
      ctx.lineTo(40, 16);
      ctx.stroke();

      if (kind === 'page') {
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
      } else if (kind === 'text') {
        for (let i = 0; i < 4; i++) ctx.fillRect(17, 21 + i * 5.5, i === 3 ? 11 : 17, 2);
      } else if (kind === 'image') {
        ctx.strokeRect(16, 21, 20, 18);
        ctx.beginPath();
        ctx.moveTo(17, 37);
        ctx.lineTo(23, 29);
        ctx.lineTo(28, 34);
        ctx.lineTo(32, 27);
        ctx.lineTo(35, 37);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(21, 25, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (kind === 'pdf') {
        ctx.fillStyle = inverted ? PAPER : '#d84a38';
        ctx.fillRect(14, 24, 24, 12);
        ctx.fillStyle = inverted ? INK : PAPER;
        ctx.font = `700 9px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('PDF', 26, 30.5);
      } else if (kind === 'audio') {
        ctx.beginPath();
        ctx.arc(22, 36, 3.5, 0, Math.PI * 2);
        ctx.arc(31, 34, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(25, 36);
        ctx.lineTo(25, 22);
        ctx.lineTo(34, 20);
        ctx.lineTo(34, 34);
        ctx.stroke();
      } else if (kind === 'video') {
        ctx.strokeRect(16, 22, 20, 16);
        ctx.beginPath();
        ctx.moveTo(23, 25);
        ctx.lineTo(31, 30);
        ctx.lineTo(23, 35);
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawWindow(win: Win, focused: boolean): void {
    this.buttons.push({ id: `win_body_${win.key}`, x: win.x, y: win.y, w: win.w, h: win.h, label: win.title });
    this.drawChrome(win.x, win.y, win.w, win.h, win.title, focused, win.zoomed === true);
    this.buttons.push({ id: `win_title_${win.key}`, x: win.x, y: win.y, w: win.w, h: TITLE_H, label: win.title });
    this.buttons.push({ id: `win_close_${win.key}`, x: win.x + 4, y: win.y + 2, w: 26, h: TITLE_H - 2, label: '关闭' });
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
    else if (win.kind === 'trash') this.drawTrash(win, body);
    else if (win.kind === 'text') this.drawTextEditor(win, body);
    else if (win.kind === 'image') this.drawImageWindow(win, body);
    else if (win.kind === 'pdf') this.drawPdfWindow(win, body);
    else if (win.kind === 'audio') this.drawAudioWindow(win, body);
    else if (win.kind === 'video') this.drawVideoWindow(win, body);
    else if (win.kind === 'info') this.drawInfoWindow(win, body);
    else this.drawHelpWindow(body);
  }

  private drawChrome(x: number, y: number, w: number, h: number, title: string, focused: boolean, zoomed = false): void {
    const ctx = this.ctx;
    const ink = focused ? INK : '#a9a9a9';

    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    ctx.fillRect(x + 5, y + 5, w, h);
    ctx.fillStyle = CREAM;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = PAPER;
    ctx.fillRect(x + 2, y + 2, w - 4, TITLE_H - 3);
    ctx.fillStyle = ink;
    for (let i = 0; i < 6; i++) ctx.fillRect(x + 4, y + 5 + i * 3.5, w - 8, 1.7);

    ctx.fillStyle = PAPER;
    ctx.fillRect(x + 2, y + 2, 30, TITLE_H - 4);
    ctx.fillRect(x + w - 32, y + 2, 30, TITLE_H - 4);
    ctx.font = `700 14px ${FONT}`;
    const tw = Math.min(w - 88, ctx.measureText(title).width + 24);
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
    if (zoomed) ctx.fillRect(x + w - 20, y + 10, 7, 7);

    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }

  private drawFinderToolbar(win: Win, b: Rect, canBack: boolean, canFwd: boolean, subtitle: string): Rect {
    const ctx = this.ctx;
    ctx.fillStyle = '#dcdad2';
    ctx.fillRect(b.x, b.y, b.w, TOOLBAR_H);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, b.y + TOOLBAR_H - 2, b.w, 2);

    this.drawMiniBoxBtn(`finder_back_${win.key}`, b.x + 10, b.y + 5, 28, 22, '←', !canBack);
    this.drawMiniBoxBtn(`finder_fwd_${win.key}`, b.x + 44, b.y + 5, 28, 22, '→', !canFwd);

    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = '#404040';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(subtitle, b.x + 84, b.y + TOOLBAR_H / 2 - 1, b.w - 96);

    return { x: b.x, y: b.y + TOOLBAR_H, w: b.w, h: b.h - TOOLBAR_H };
  }

  private drawMiniBoxBtn(id: string, x: number, y: number, w: number, h: number, label: string, disabled: boolean): void {
    const ctx = this.ctx;
    const hover = this.hoveredButtonId === id && !disabled;
    this.buttons.push({ id, x, y, w, h, label, disabled });
    ctx.fillStyle = disabled ? '#e8e6de' : hover ? INK : PAPER;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = disabled ? '#9c9c9c' : INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = disabled ? '#9c9c9c' : hover ? PAPER : INK;
    ctx.font = `700 13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2);
  }

  private drawFinder(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const items = win.item?.items ?? [];
    const canBack = (win.historyIndex ?? 0) > 0;
    const canFwd = !!win.history && (win.historyIndex ?? 0) < win.history.length - 1;
    const area = this.drawFinderToolbar(win, b, canBack, canFwd, `${win.title} · ${items.length} 项`);

    if (items.length === 0) {
      win.maxScroll = 0;
      ctx.fillStyle = DIM;
      ctx.font = `500 15px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('空文件夹（右键或点 File 可新建）', area.x + area.w / 2, area.y + area.h / 2);
      return;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w - 16, area.h);
    ctx.clip();

    let totalContentH = 0;
    if (this.viewMode === 'list') {
      const rowH = 34;
      items.forEach((item, i) => {
        const ry = area.y + 8 + i * rowH - win.scroll;
        const id = `child_${win.key}_${item.id}`;
        this.childButtons.set(id, item);
        const sel = this.selectedIcon === item.id || this.selectedGroup.has(item.id);
        if (sel) {
          ctx.fillStyle = INK;
          ctx.fillRect(area.x + 8, ry, area.w - 32, rowH - 4);
        }
        ctx.fillStyle = sel ? PAPER : INK;
        ctx.font = `600 14px ${FONT}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, area.x + 18, ry + rowH / 2 - 2, area.w - 130);
        ctx.fillStyle = sel ? '#dcdcdc' : DIM;
        ctx.font = `400 12px ${MONO}`;
        ctx.textAlign = 'right';
        ctx.fillText(item.kind.toUpperCase(), area.x + area.w - 28, ry + rowH / 2 - 2);
        this.buttons.push({ id, x: area.x + 8, y: ry, w: area.w - 32, h: rowH - 4, label: item.label });
      });
      totalContentH = 16 + items.length * rowH;
    } else {
      const cellW = 104;
      const cellH = 88;
      const cols = Math.max(1, Math.floor((area.w - 24) / cellW));
      items.forEach((item, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const id = `child_${win.key}_${item.id}`;
        this.childButtons.set(id, item);
        this.drawIcon(
          area.x + 14 + col * cellW + cellW / 2,
          area.y + 16 + row * cellH - win.scroll,
          46,
          item,
          id,
          12,
          cellW
        );
      });
      const rows = Math.ceil(items.length / cols);
      totalContentH = 24 + rows * cellH;
    }

    win.maxScroll = Math.max(0, totalContentH - area.h);
    win.scroll = THREE.MathUtils.clamp(win.scroll, 0, win.maxScroll);
    win.targetScroll = THREE.MathUtils.clamp(win.targetScroll, 0, win.maxScroll);
    ctx.restore();

    this.drawClassicScrollbar(area.x + area.w - 16, area.y, 16, area.h, win);
  }

  private drawClassicScrollbar(x: number, y: number, w: number, h: number, win: Win): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#dcdad2';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + h);
    ctx.stroke();

    // Top & bottom arrows
    ctx.fillStyle = PAPER;
    ctx.fillRect(x + 1, y + 1, w - 2, 16);
    ctx.fillRect(x + 1, y + h - 17, w - 2, 16);
    ctx.strokeRect(x + 1, y + 1, w - 2, 16);
    ctx.strokeRect(x + 1, y + h - 17, w - 2, 16);
    ctx.fillStyle = INK;
    ctx.font = `700 9px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▲', x + w / 2, y + 9);
    ctx.fillText('▼', x + w / 2, y + h - 9);
    if (win.maxScroll > 2) {
      this.buttons.push({ id: `scroll_up_${win.key}`, x, y, w, h: 18, label: '向上滚动' });
      this.buttons.push({ id: `scroll_down_${win.key}`, x, y: y + h - 18, w, h: 18, label: '向下滚动' });
    }

    if (win.maxScroll > 2) {
      const trackY = y + 19;
      const trackH = Math.max(20, h - 38);
      const thumbH = Math.max(24, (h / (win.maxScroll + h)) * trackH);
      const ty = trackY + (win.scroll / win.maxScroll) * (trackH - thumbH);
      ctx.fillStyle = PAPER;
      ctx.fillRect(x + 2, ty, w - 4, thumbH);
      ctx.strokeRect(x + 2, ty, w - 4, thumbH);
    }
  }

  private drawTextEditor(win: Win, b: Rect): void {
    const ctx = this.ctx;
    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    const pad = 18;
    const maxW = b.w - pad * 2;
    const text = win.item?.textContent ?? '';
    const focused = this.windows[this.windows.length - 1] === win;

    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x + 2, b.y + 2, b.w - 4, b.h - 26);
    ctx.clip();
    ctx.font = `500 17px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';

    const paragraphs = text.split('\n');
    let ty = b.y + 16 - win.scroll;
    let lastLineWidth = 0;
    let lastLineY = ty;
    for (const para of paragraphs) {
      const lines = para === '' ? [''] : this.wrapText(para, maxW, ctx.font);
      for (const line of lines) {
        ctx.fillText(line, b.x + pad, ty);
        lastLineWidth = ctx.measureText(line).width;
        lastLineY = ty;
        ty += 25;
      }
    }

    if (focused && this.textCursorVisible) {
      ctx.fillStyle = INK;
      ctx.fillRect(b.x + pad + lastLineWidth + 2, lastLineY + 2, 2, 20);
    }
    win.maxScroll = Math.max(0, ty - win.scroll - (b.y + b.h - 32));
    ctx.restore();

    // Bottom hint
    ctx.fillStyle = '#dcdad2';
    ctx.fillRect(b.x, b.y + b.h - 24, b.w, 24);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, b.y + b.h - 24, b.w, 1.5);
    ctx.font = `400 12px ${FONT}`;
    ctx.fillStyle = '#444444';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('直接打字即可编辑（支持中文） · Edit 可撤销 / 剪切 / 复制 / 粘贴', b.x + 12, b.y + b.h - 12);
  }

  private drawImageWindow(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const footerH = 42;
    const ch = b.h - footerH;
    const url = win.item?.fileUrl;
    const img = url ? this.imageCache.get(url) : null;
    if (url && !img) this.preloadUrl(url);

    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w, ch);
    ctx.clip();
    ctx.fillStyle = '#1b1b1b';
    ctx.fillRect(b.x, b.y, b.w, ch);

    if (img && img.complete && img.naturalWidth > 0) {
      const pad = 14;
      const availW = b.w - pad * 2;
      const availH = ch - pad * 2;
      const scale = Math.min(availW / img.naturalWidth, availH / img.naturalHeight, 1.5);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      ctx.drawImage(img, b.x + (b.w - dw) / 2, b.y + (ch - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = PAPER;
      ctx.font = `500 15px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('正在载入图片…', b.x + b.w / 2, b.y + ch / 2);
    }
    ctx.restore();

    const fy = b.y + ch;
    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, fy, b.w, footerH);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, fy, b.w, 2);
    this.drawButton(`media_zoom_${win.key}`, b.x + b.w / 2 - 132, fy + 7, 124, 28, '全屏大图');
    this.drawButton(`media_ext_${win.key}`, b.x + b.w / 2 + 8, fy + 7, 124, 28, '新窗口打开 ↗');
  }

  private drawPdfWindow(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const ch = b.h;
    const cacheKey =
      win.item?.pages && win.item.pages.length > 0 ? `webp:${win.item.id}` : win.item?.fileUrl ?? '';
    const entry = cacheKey ? this.pdfCache.get(cacheKey) : undefined;
    const pages = Array.isArray(entry) ? entry : null;

    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, b.y, b.w - 16, ch);
    ctx.clip();
    ctx.fillStyle = '#e3e0d6';
    ctx.fillRect(b.x, b.y, b.w - 16, ch);

    if (pages && pages.length > 0) {
      const pad = 16;
      const pageGap = 16;
      const cw = b.w - 16 - pad * 2;
      const prog = cacheKey ? this.pdfProgress.get(cacheKey) : undefined;
      const loadingTailH = prog && prog.loaded < prog.total ? 36 : 0;
      const heights = pages.map((pg) => {
        const pw = pg instanceof HTMLImageElement ? pg.naturalWidth : pg.width;
        const ph = pg instanceof HTMLImageElement ? pg.naturalHeight : pg.height;
        return ph * (cw / Math.max(1, pw));
      });
      const totalH =
        pad * 2 +
        heights.reduce((sum, h) => sum + h, 0) +
        Math.max(0, pages.length - 1) * pageGap +
        loadingTailH;

      win.maxScroll = Math.max(0, totalH - ch);
      win.scroll = THREE.MathUtils.clamp(win.scroll, 0, win.maxScroll);
      win.targetScroll = THREE.MathUtils.clamp(win.targetScroll, 0, win.maxScroll);

      let curY = b.y + pad - win.scroll;
      for (let i = 0; i < pages.length; i += 1) {
        const dh = heights[i];
        // 只渲染当前窗口可视范围内的页面，长文档连续滚动也保持低占用与流畅度
        if (curY + dh >= b.y - 4 && curY <= b.y + ch + 4) {
          ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
          ctx.fillRect(b.x + pad + 3, curY + 3, cw, dh);
          ctx.drawImage(pages[i], b.x + pad, curY, cw, dh);
          ctx.strokeStyle = INK;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(b.x + pad, curY, cw, dh);
        }
        curY += dh + pageGap;
      }

      if (prog && prog.loaded < prog.total && curY <= b.y + ch + 20) {
        ctx.fillStyle = DIM;
        ctx.font = `500 13px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`正在继续加载第 ${prog.loaded + 1} / ${prog.total} 页…`, b.x + (b.w - 16) / 2, curY + 10);
      }
    } else {
      win.maxScroll = 0;
      ctx.fillStyle = DIM;
      ctx.font = `500 16px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(entry === 'error' ? 'PDF 载入失败' : '正在渲染 PDF 页面…', b.x + (b.w - 16) / 2, b.y + ch / 2);
    }
    ctx.restore();
    this.drawClassicScrollbar(b.x + b.w - 16, b.y, 16, ch, win);
  }

  private drawAudioWindow(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const url = win.item?.fileUrl ?? '';
    const audio = url ? this.ensureAudio(url) : null;
    const playing = audio ? !audio.paused && !audio.ended : false;
    const cur = audio?.currentTime ?? 0;
    const dur = audio && Number.isFinite(audio.duration) ? audio.duration : 0;

    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, b.y, b.w, b.h);

    ctx.fillStyle = INK;
    ctx.font = `700 18px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`♪ ${win.item?.label ?? '音频'}`, b.x + b.w / 2, b.y + 34, b.w - 36);

    // 复古波形条
    const bars = 24;
    const bw = 9;
    const gap = 4;
    const totalW = bars * bw + (bars - 1) * gap;
    const sx = b.x + (b.w - totalW) / 2;
    const baseY = b.y + 102;
    for (let i = 0; i < bars; i++) {
      const h = playing ? 10 + Math.abs(Math.sin(performance.now() * 0.008 + i * 0.7)) * 32 : 8 + ((i * 7) % 14);
      ctx.fillStyle = INK;
      ctx.fillRect(sx + i * (bw + gap), baseY - h, bw, h);
    }

    // 进度条
    const barX = b.x + 30;
    const barW = b.w - 60;
    const barY = b.y + 126;
    ctx.fillStyle = PAPER;
    ctx.fillRect(barX, barY, barW, 12);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX, barY, barW, 12);
    if (dur > 0) {
      ctx.fillStyle = INK;
      ctx.fillRect(barX + 2, barY + 2, Math.max(0, (barW - 4) * (cur / dur)), 8);
    }
    this.buttons.push({ id: `media_seek_${win.key}`, x: barX, y: barY - 6, w: barW, h: 24, label: '拖动进度' });

    ctx.fillStyle = DIM;
    ctx.font = `500 12px ${MONO}`;
    ctx.fillText(`${this.fmtSec(cur)} / ${dur > 0 ? this.fmtSec(dur) : '--:--'}`, b.x + b.w / 2, b.y + 154);

    this.drawButton(`media_toggle_${win.key}`, b.x + b.w / 2 - 66, b.y + b.h - 46, 132, 30, playing ? '❚❚ 暂停' : '▶ 播放');
  }

  private drawVideoWindow(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const footerH = 58;
    const ch = b.h - footerH;
    const url = win.item?.fileUrl ?? '';
    const video = url ? this.ensureVideo(url) : null;
    const playing = video ? !video.paused && !video.ended : false;
    const cur = video?.currentTime ?? 0;
    const dur = video && Number.isFinite(video.duration) ? video.duration : 0;

    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(b.x, b.y, b.w, ch);
    if (video && video.readyState >= 2 && video.videoWidth > 0) {
      const scale = Math.min((b.w - 16) / video.videoWidth, (ch - 16) / video.videoHeight);
      const dw = video.videoWidth * scale;
      const dh = video.videoHeight * scale;
      ctx.drawImage(video, b.x + (b.w - dw) / 2, b.y + (ch - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = PAPER;
      ctx.font = `500 15px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('点击下方「▶ 播放」观看视频', b.x + b.w / 2, b.y + ch / 2);
    }

    const fy = b.y + ch;
    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, fy, b.w, footerH);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x, fy, b.w, 2);

    const barX = b.x + 16;
    const barW = b.w - 32;
    const barY = fy + 8;
    ctx.fillStyle = PAPER;
    ctx.fillRect(barX, barY, barW, 10);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX, barY, barW, 10);
    if (dur > 0) {
      ctx.fillStyle = INK;
      ctx.fillRect(barX + 2, barY + 2, (barW - 4) * (cur / dur), 6);
    }
    this.buttons.push({ id: `media_seek_${win.key}`, x: barX, y: barY - 4, w: barW, h: 18, label: '拖动进度' });

    this.drawButton(`media_toggle_${win.key}`, b.x + 16, fy + 24, 106, 26, playing ? '❚❚ 暂停' : '▶ 播放');
    this.drawButton(`media_mute_${win.key}`, b.x + 132, fy + 24, 96, 26, video?.muted ? '取消静音' : '静音');
    ctx.fillStyle = DIM;
    ctx.font = `500 12px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${this.fmtSec(cur)} / ${dur > 0 ? this.fmtSec(dur) : '--:--'}`, b.x + b.w - 134, fy + 37);
    this.drawButton(`media_ext_${win.key}`, b.x + b.w - 122, fy + 24, 106, 26, '新窗口 ↗');
  }

  private drawInfoWindow(win: Win, b: Rect): void {
    const ctx = this.ctx;
    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    if (win.key === 'about_mac') {
      this.drawAppleGlyph(b.x + 44, b.y + 42, 1.4, INK);
      ctx.fillStyle = INK;
      ctx.font = `700 20px ${FONT}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Macintosh 128K (1984)', b.x + 76, b.y + 38);
      ctx.fillStyle = DIM;
      ctx.font = `500 13px ${FONT}`;
      ctx.fillText('System Software 7.5 · 作品集互动桌面', b.x + 76, b.y + 62);
      ctx.fillStyle = INK;
      ctx.fillRect(b.x + 20, b.y + 84, b.w - 40, 1.5);
      ctx.font = `400 14px ${FONT}`;
      ctx.fillText(`桌面条目总数:  ${this.desktopItems.length} 项`, b.x + 24, b.y + 114);
      ctx.fillText(`废纸篓条目:    ${this.trashItems.length} 项`, b.x + 24, b.y + 142);
      ctx.fillText(`主人:          ${PROFILE.name || '三楼书桌'}`, b.x + 24, b.y + 170);
      return;
    }

    const info = win.infoTarget;
    if (!info) return;
    this.drawGlyph(info.item.kind, b.x + 18, b.y + 16, 48, false);
    ctx.fillStyle = INK;
    ctx.font = `700 18px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(info.item.label, b.x + 78, b.y + 32, b.w - 94);
    ctx.fillStyle = DIM;
    ctx.font = `400 13px ${FONT}`;
    ctx.fillText(`Kind: ${info.item.kind.toUpperCase()}`, b.x + 78, b.y + 54);
    ctx.fillStyle = INK;
    ctx.fillRect(b.x + 18, b.y + 78, b.w - 36, 1.5);

    const rows = [
      ['Where', info.where],
      [
        'Size',
        info.item.kind === 'folder'
          ? `${info.childCount} items`
          : info.item.fileSize
            ? `${Math.max(1, Math.round(info.item.fileSize / 1024))} KB`
            : `${info.item.textContent?.length ?? 0} chars`,
      ],
      ['Source', info.item.fromAdmin ? '后台「桌面文件」配置' : '本地 / 内置条目'],
    ];
    ctx.font = `500 13px ${FONT}`;
    rows.forEach(([k, v], i) => {
      const ry = b.y + 104 + i * 32;
      ctx.fillStyle = DIM;
      ctx.fillText(k, b.x + 24, ry);
      ctx.fillStyle = INK;
      ctx.fillText(v, b.x + 104, ry, b.w - 122);
    });
  }

  private drawHelpWindow(b: Rect): void {
    const ctx = this.ctx;
    ctx.fillStyle = CREAM;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = INK;
    ctx.font = `700 18px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Macintosh 桌面操作说明', b.x + 22, b.y + 20);
    const lines = [
      '• 单击图标选中（黑底反色），双击或按 Enter 打开',
      '• 右键空白处 / 文件夹 / 文件：新建、重命名、详情、移入废纸篓',
      '• 顶部 File 菜单：New Folder 新建文件夹，New File 新建并直接打字',
      '• 顶部 Edit 菜单：Undo 撤销、Cut/Copy/Paste、Select All',
      '• 顶部 Special 菜单：Empty Trash 清空废纸篓、Restart 重启桌面',
      '• 窗口左上角方块关闭，右上角方块切换窗口 / 全屏放大',
      '• 后台 /admin 的「桌面文件」新增文件夹与图片/PDF/音乐/视频会同步至此',
    ];
    ctx.font = `400 14px ${FONT}`;
    lines.forEach((l, i) => ctx.fillText(l, b.x + 22, b.y + 62 + i * 30, b.w - 44));
  }

  private drawPage(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const p = win.project;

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
        : `portfolio.local/projects/${p.slug}`
      : 'about:blank';
    ctx.fillText(addr, b.x + 60, b.y + addrH / 2 - 1, b.w - 84);

    const canEject = !!p && this.loadedProject?.id === p.id;
    const hasLink = !!p?.linkUrl;
    const footerBtns = [
      { id: 'eject', label: '退出软盘', disabled: !canEject, show: canEject },
      { id: 'open_link', label: p?.linkLabel ? `${p.linkLabel} ↗` : '访问线上 ↗', disabled: false, show: hasLink },
    ].filter((btn) => btn.show);

    const footerH = footerBtns.length > 0 ? 44 : 0;
    const top = b.y + addrH;
    const ch = b.h - addrH - footerH;
    const padX = 26;
    const cw = b.w - padX * 2 - 14;
    const imageClickZones: Array<{ id: string; x: number; y: number; w: number; h: number; label: string }> = [];

    ctx.save();
    ctx.beginPath();
    ctx.rect(b.x, top, b.w, ch);
    ctx.clip();

    let ty = top + 26 - win.scroll;
    ctx.fillStyle = INK;
    ctx.font = `800 26px ${FONT}`;
    for (const line of this.wrapText(p?.title ?? win.item?.label ?? '未命名', cw, ctx.font)) {
      ctx.fillText(line, b.x + padX, ty);
      ty += 34;
    }
    if (p) {
      ctx.font = `500 15px ${FONT}`;
      ctx.fillStyle = '#1c1c1c';
      for (const line of this.wrapText(p.summary ?? '', cw, ctx.font)) {
        ctx.fillText(line, b.x + padX, ty);
        ty += 24;
      }
      ty += 8;

      // 复古信息胶囊：时间 / 角色 / 亮点指标
      const badges = [p.period && `📅 ${p.period}`, p.role && `💼 ${p.role}`, p.highlight && `★ ${p.highlight}`].filter(
        Boolean
      ) as string[];
      let bx = b.x + padX;
      ctx.font = `700 13px ${FONT}`;
      for (const badge of badges) {
        const bw = Math.min(cw, ctx.measureText(badge).width + 20);
        if (bx + bw > b.x + padX + cw) {
          bx = b.x + padX;
          ty += 32;
        }
        ctx.fillStyle = PAPER;
        ctx.fillRect(bx, ty - 11, bw, 24);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, ty - 11, bw, 24);
        ctx.fillStyle = INK;
        ctx.fillText(badge, bx + 10, ty + 1, bw - 16);
        bx += bw + 8;
      }
      ty += 28;

      if (p.tags && p.tags.length > 0) {
        ctx.font = `600 12px ${FONT}`;
        ctx.fillStyle = '#0a6f6a';
        ctx.fillText(p.tags.map((t) => `#${t}`).join('   '), b.x + padX, ty, cw);
        ty += 22;
      }
    }

    ctx.fillStyle = INK;
    ctx.fillRect(b.x + padX, ty - 4, cw, 2);
    ty += 14;

    // 量化成果指标条
    if (p?.metrics && p.metrics.length > 0) {
      const cols = Math.min(3, p.metrics.length);
      const colW = (cw - (cols - 1) * 10) / cols;
      p.metrics.forEach((m, mi) => {
        const col = mi % cols;
        const row = Math.floor(mi / cols);
        const mx = b.x + padX + col * (colW + 10);
        const my = ty + row * 58;
        ctx.fillStyle = PAPER;
        ctx.fillRect(mx, my, colW, 50);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(mx, my, colW, 50);
        ctx.fillStyle = '#0a6f6a';
        ctx.font = `800 18px ${FONT}`;
        ctx.fillText(m.value, mx + 10, my + 18, colW - 20);
        ctx.fillStyle = DIM;
        ctx.font = `500 12px ${FONT}`;
        ctx.fillText(m.label, mx + 10, my + 38, colW - 20);
      });
      ty += Math.ceil(p.metrics.length / cols) * 58 + 10;
    }

    const stripMd = (raw: string): string => raw.replace(/\*\*(.+?)\*\*/g, '$1').trim();

    const drawTextSection = (heading: string, bodyText?: string) => {
      if (!bodyText || !bodyText.trim()) return;
      ty += 10;
      ctx.fillStyle = INK;
      ctx.font = `800 16px ${FONT}`;
      ctx.fillText(heading, b.x + padX, ty);
      ty += 26;
      for (const rawLine of bodyText.split('\n')) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          ty += 8;
          continue;
        }
        const isBoldHeading = /^\*\*[^*]+\*\*$/.test(trimmed);
        const isBullet = /^[-•*]\s+/.test(trimmed);
        const clean = stripMd(isBullet ? `• ${trimmed.replace(/^[-•*]\s+/, '')}` : trimmed);
        if (isBoldHeading) {
          ty += 4;
          ctx.font = `700 14px ${FONT}`;
          ctx.fillStyle = '#0a6f6a';
          for (const line of this.wrapText(clean, cw, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX, ty);
            ty += 22;
          }
        } else {
          ctx.font = `400 14px ${FONT}`;
          ctx.fillStyle = '#222222';
          const indent = isBullet ? 6 : 0;
          for (const line of this.wrapText(clean, cw - indent, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX + indent, ty);
            ty += 22;
          }
        }
      }
      ty += 10;
    };

    drawTextSection('项目背景', p?.background);
    drawTextSection('遇到的问题', p?.problem);

    // 项目展示：连续纵向渲染全部上传图片，无需上一页/下一页切换
    if (p && p.pages.length > 0) {
      ty += 10;
      ctx.fillStyle = INK;
      ctx.font = `800 16px ${FONT}`;
      ctx.fillText(`项目展示（共 ${p.pages.length} 张 · 点击图片可放大）`, b.x + padX, ty);
      ty += 24;

      let missingAny = false;
      for (let i = 0; i < p.pages.length; i++) {
        const page = p.pages[i];
        const galleryItem = p.gallery?.[i];
        const customTitle = galleryItem?.title?.trim() || '';
        const customCaption = galleryItem?.caption?.trim() || '';

        if (customTitle) {
          ctx.font = `700 14px ${FONT}`;
          ctx.fillStyle = '#0a6f6a';
          if (ty >= top - 30 && ty <= top + ch + 30) {
            ctx.fillText(customTitle, b.x + padX, ty, cw);
          }
          ty += 22;
        }

        const img = this.imageCache.get(page.image);
        if (!img) missingAny = true;

        if (img && img.complete && img.naturalWidth > 0) {
          const drawH = Math.round(img.naturalHeight * (cw / img.naturalWidth));
          const btnId = `image:${i}`;
          if (ty + drawH >= top - 40 && ty <= top + ch + 40) {
            ctx.drawImage(img, b.x + padX, ty, cw, drawH);
            ctx.strokeStyle = this.hoveredButtonId === btnId ? '#0a6f6a' : INK;
            ctx.lineWidth = this.hoveredButtonId === btnId ? 2.5 : 1.5;
            ctx.strokeRect(b.x + padX, ty, cw, drawH);

            const visTop = Math.max(top, ty);
            const visBot = Math.min(top + ch, ty + drawH);
            if (visBot > visTop + 8) {
              imageClickZones.push({
                id: btnId,
                x: b.x + padX,
                y: visTop,
                w: cw,
                h: visBot - visTop,
                label: '放大查看',
              });
            }
          }
          ty += drawH + 10;
        } else {
          const placeholderH = 140;
          if (ty + placeholderH >= top - 40 && ty <= top + ch + 40) {
            ctx.fillStyle = '#ece9df';
            ctx.fillRect(b.x + padX, ty, cw, placeholderH);
            ctx.strokeStyle = '#999999';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(b.x + padX, ty, cw, placeholderH);
            ctx.fillStyle = DIM;
            ctx.font = `400 14px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.fillText(`正在载入第 ${i + 1} / ${p.pages.length} 张图片…`, b.x + b.w / 2, ty + placeholderH / 2);
            ctx.textAlign = 'left';
          }
          ty += placeholderH + 10;
        }

        if (customCaption) {
          ctx.font = `400 13px ${FONT}`;
          ctx.fillStyle = DIM;
          for (const line of this.wrapText(stripMd(customCaption), cw, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX, ty);
            ty += 20;
          }
        }
        ty += 12;
      }
      if (missingAny) this.preload(p);
    } else if (p && !p.background && !p.problem && !p.challenges?.length) {
      const boxH = Math.max(130, top + ch - ty - 22);
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = '#9a9a9a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(b.x + padX + 1, ty + 1, cw - 2, boxH - 2);
      ctx.setLineDash([]);
      ctx.fillStyle = DIM;
      ctx.textAlign = 'center';
      ctx.font = `700 18px ${FONT}`;
      ctx.fillText(p.linkUrl ? '线上体验项目' : '项目内容待补充', b.x + b.w / 2, ty + boxH / 2 - 12);
      ctx.font = `400 14px ${FONT}`;
      ctx.fillText(
        p.linkUrl ? '点击下方按钮直接访问线上地址，或在后台补充更多图文案例' : '在后台「软盘项目」中补充项目背景、展示图或线上地址',
        b.x + b.w / 2,
        ty + boxH / 2 + 14
      );
      ctx.textAlign = 'left';
      ty += boxH;
    }

    if (p?.challenges && p.challenges.length > 0) {
      ty += 10;
      ctx.fillStyle = INK;
      ctx.font = `800 16px ${FONT}`;
      if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText('难点与解决方案', b.x + padX, ty);
      ty += 26;
      for (const chItem of p.challenges) {
        if (chItem.title) {
          ctx.font = `700 14px ${FONT}`;
          ctx.fillStyle = '#0a6f6a';
          for (const line of this.wrapText(`▪ ${stripMd(chItem.title)}`, cw, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX, ty);
            ty += 22;
          }
        }
        if (chItem.problem) {
          const cleanProb = stripMd(chItem.problem.replace(/^[-•*]\s+/, ''));
          ctx.font = `400 13px ${FONT}`;
          ctx.fillStyle = '#333333';
          for (const line of this.wrapText(`痛点：${cleanProb}`, cw, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX, ty);
            ty += 20;
          }
        }
        if (chItem.solution) {
          const cleanSol = stripMd(chItem.solution.replace(/^[-•*]\s+/, ''));
          ctx.font = `500 13px ${FONT}`;
          ctx.fillStyle = INK;
          for (const line of this.wrapText(`解法：${cleanSol}`, cw, ctx.font)) {
            if (ty >= top - 30 && ty <= top + ch + 30) ctx.fillText(line, b.x + padX, ty);
            ty += 20;
          }
        }
        ty += 12;
      }
    }
    ty += 20;

    // 真实内容总高度（ty 已经减去过 win.scroll，因此要加回 win.scroll 才是总高度）
    const contentHeight = ty + win.scroll - top;
    win.maxScroll = Math.max(0, contentHeight - ch);
    win.scroll = THREE.MathUtils.clamp(win.scroll, 0, win.maxScroll);
    win.targetScroll = THREE.MathUtils.clamp(win.targetScroll, 0, win.maxScroll);
    ctx.restore();

    if (win.maxScroll > 4) {
      this.drawClassicScrollbar(b.x + b.w - 16, top, 16, ch, win);
    }

    if (footerH > 0) {
      const fy = top + ch;
      ctx.fillStyle = PAPER;
      ctx.fillRect(b.x, fy, b.w, footerH);
      ctx.fillStyle = INK;
      ctx.fillRect(b.x, fy, b.w, 2);
      const bw = 128;
      const gap = 12;
      let bx = b.x + (b.w - (footerBtns.length * bw + (footerBtns.length - 1) * gap)) / 2;
      for (const btn of footerBtns) {
        this.drawButton(btn.id, bx, fy + 8, bw, 28, btn.label, btn.disabled);
        bx += bw + gap;
      }
    }

    for (const zone of imageClickZones) {
      this.buttons.push(zone);
    }
  }

  private drawAbout(b: Rect): void {
    const ctx = this.ctx;
    const prof = getSiteProfile();
    const resumeUrl = getResumePdf()?.pdfUrl || PROFILE.resumeUrl;
    const left = b.x + 34;
    const maxW = b.w - 68;
    let ty = b.y + 34;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = INK;
    ctx.font = `700 32px ${FONT}`;
    ctx.fillText(prof.name || '姓名待填写', left, ty);
    ty += 42;

    ctx.font = `500 16px ${FONT}`;
    ctx.fillStyle = '#444444';
    ctx.fillText([prof.role, prof.city].filter(Boolean).join(' · ') || '职位 / 城市待填写', left, ty);
    ty += 28;

    ctx.fillStyle = INK;
    ctx.fillRect(left, ty - 8, maxW, 2);
    ty += 18;

    ctx.font = `400 15px ${FONT}`;
    ctx.fillStyle = '#222222';
    const intro = prof.intro || '在后台「关于与经历」中填写个人简介。';
    for (const line of this.wrapText(intro, maxW, ctx.font).slice(0, 4)) {
      ctx.fillText(line, left, ty);
      ty += 24;
    }
    ty += 12;

    const rows: Array<[string, string]> = [
      ['邮箱', prof.email || '待填写'],
      ['微信', prof.wechat || '待填写'],
      ['链接', prof.links.length ? prof.links.map((l) => `${l.label} ${l.url}`).join(' · ') : '待填写'],
    ];
    ctx.font = `400 15px ${FONT}`;
    for (const [k, v] of rows) {
      ctx.fillStyle = DIM;
      ctx.fillText(k, left, ty);
      ctx.fillStyle = INK;
      ctx.fillText(v, left + 56, ty, maxW - 56);
      ty += 28;
    }

    const by = b.y + b.h - 52;
    this.drawButton('open_resume', left, by, 190, 34, resumeUrl ? '打开简历 PDF' : 'PDF 整理中', !resumeUrl);
    this.drawButton('compose_mail', left + 206, by, 150, 34, prof.email ? '写邮件' : '邮箱待填写', !prof.email);
  }

  private drawTrash(win: Win, b: Rect): void {
    const ctx = this.ctx;
    const area = this.drawFinderToolbar(win, b, false, false, `废纸篓 · ${this.trashItems.length} 项`);
    const footerH = 44;
    const ch = area.h - footerH;

    if (this.trashItems.length === 0) {
      ctx.fillStyle = DIM;
      ctx.font = `500 16px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('废纸篓是空的', area.x + area.w / 2, area.y + ch / 2);
    } else {
      const cellW = 104;
      const cols = Math.max(1, Math.floor((area.w - 20) / cellW));
      this.trashItems.forEach((rec, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const id = `child_${win.key}_${rec.item.id}`;
        this.childButtons.set(id, rec.item);
        this.drawIcon(area.x + 12 + col * cellW + cellW / 2, area.y + 14 + row * 86, 44, rec.item, id, 12, cellW);
      });
    }

    const fy = area.y + ch;
    ctx.fillStyle = CREAM;
    ctx.fillRect(area.x, fy, area.w, footerH);
    ctx.fillStyle = INK;
    ctx.fillRect(area.x, fy, area.w, 2);
    const canRestore = !!this.selectedIcon && this.trashItems.some((t) => t.item.id === this.selectedIcon);
    this.drawButton('trash_put_back', area.x + 20, fy + 8, 128, 28, '放回原处', !canRestore);
    this.drawButton('trash_empty', area.x + area.w - 158, fy + 8, 138, 28, '清空废纸篓', this.trashItems.length === 0);
  }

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

  private drawMenuBar(): void {
    const ctx = this.ctx;
    const w = this.width;

    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, MENU_H);
    ctx.fillStyle = INK;
    ctx.fillRect(0, MENU_H - 2, w, 2);

    const defs: Array<{ key: MenuKey; label: string; x: number; w: number }> = [
      { key: 'apple', label: '', x: 6, w: 36 },
      { key: 'file', label: 'File', x: 42, w: 48 },
      { key: 'edit', label: 'Edit', x: 90, w: 50 },
      { key: 'view', label: 'View', x: 140, w: 54 },
      { key: 'special', label: 'Special', x: 194, w: 72 },
      { key: 'help', label: 'Help', x: 266, w: 54 },
    ];
    this.menuAnchors = defs;

    ctx.font = `800 15px ${FONT}`;
    ctx.textBaseline = 'middle';

    for (const def of defs) {
      const active = this.openMenu === def.key;
      if (active) {
        ctx.fillStyle = INK;
        ctx.fillRect(def.x, 0, def.w, MENU_H - 2);
      }
      if (def.key === 'apple') {
        this.drawAppleGlyph(def.x + def.w / 2, MENU_H / 2, 0.95, active ? PAPER : INK);
      } else {
        ctx.fillStyle = active ? PAPER : INK;
        ctx.textAlign = 'center';
        ctx.fillText(def.label, def.x + def.w / 2, MENU_H / 2);
      }
      this.buttons.push({ id: `menubar_${def.key}`, x: def.x, y: 0, w: def.w, h: MENU_H, label: def.label || 'Apple' });
    }

    const now = new Date();
    const hour = now.getHours();
    const clock = `${hour % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')} ${hour >= 12 ? 'PM' : 'AM'}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'right';
    ctx.fillText(clock, w - 16, MENU_H / 2);
  }

  private getMenuEntries(menuKey: MenuKey): MenuEntry[] {
    const top = this.windows[this.windows.length - 1];
    const inTrashWin = top?.kind === 'trash';
    const isTextWin = top?.kind === 'text';
    const selectedInfo = this.selectedIcon ? this.findNodeInfo(this.selectedIcon) : null;
    const hasMutableSelected =
      !!selectedInfo && selectedInfo.item.id !== TRASH_ITEM.id && selectedInfo.item.id !== 'about';

    if (menuKey === 'apple') {
      return [
        { id: 'menu_apple_about', label: 'About This Macintosh...' },
        { id: 'menu_apple_sep', label: '', sep: true },
        { id: 'menu_apple_profile', label: '个人介绍' },
        { id: 'menu_apple_projects', label: '全部项目文件夹' },
      ];
    }
    if (menuKey === 'file') {
      return [
        { id: 'menu_file_new_folder', label: 'New Folder', disabled: inTrashWin },
        { id: 'menu_file_new_file', label: 'New File', disabled: inTrashWin },
        { id: 'menu_file_sep1', label: '', sep: true },
        { id: 'menu_file_open', label: 'Open', disabled: !this.selectedIcon },
        { id: 'menu_file_rename', label: 'Rename', disabled: !hasMutableSelected },
        { id: 'menu_file_trash', label: 'Move to Trash', disabled: !hasMutableSelected },
        { id: 'menu_file_sep2', label: '', sep: true },
        { id: 'menu_file_info', label: 'Get Info', disabled: !this.selectedIcon && !top?.item },
      ];
    }
    if (menuKey === 'edit') {
      return [
        { id: 'menu_edit_undo', label: 'Undo', disabled: this.undoStack.length === 0 },
        { id: 'menu_edit_sep1', label: '', sep: true },
        { id: 'menu_edit_cut', label: 'Cut', disabled: !isTextWin && !hasMutableSelected },
        { id: 'menu_edit_copy', label: 'Copy', disabled: !isTextWin && !hasMutableSelected },
        { id: 'menu_edit_paste', label: 'Paste', disabled: isTextWin ? !this.textClipboard : !this.clipboard },
        { id: 'menu_edit_clear', label: 'Clear', disabled: !isTextWin && !hasMutableSelected },
        { id: 'menu_edit_sep2', label: '', sep: true },
        { id: 'menu_edit_select_all', label: 'Select All' },
      ];
    }
    if (menuKey === 'view') {
      return [
        { id: 'menu_view_icon', label: 'by Icon', checked: this.viewMode === 'icon' },
        { id: 'menu_view_name', label: 'by Name', checked: this.viewMode === 'list' },
        { id: 'menu_view_sep', label: '', sep: true },
        { id: 'menu_view_cleanup', label: 'Clean Up' },
      ];
    }
    if (menuKey === 'special') {
      return [
        { id: 'menu_special_cleanup', label: 'Clean Up Desktop' },
        { id: 'menu_special_empty_trash', label: 'Empty Trash', disabled: this.trashItems.length === 0 },
        { id: 'menu_special_close_all', label: 'Close All Windows', disabled: this.windows.length === 0 },
        { id: 'menu_special_sep', label: '', sep: true },
        { id: 'menu_special_restart', label: 'Restart...' },
      ];
    }
    return [
      { id: 'menu_help_finder', label: 'Finder Help' },
      { id: 'menu_help_about', label: 'About Portfolio...' },
    ];
  }

  private measureMenuHeight(entries: MenuEntry[]): number {
    return entries.reduce((sum, e) => sum + (e.sep ? 9 : 28), 8);
  }

  private drawMenuDropdown(menuKey: MenuKey): void {
    const anchor = this.menuAnchors.find((a) => a.key === menuKey);
    if (!anchor) return;
    const entries = this.getMenuEntries(menuKey);
    this.drawMenuBox(anchor.x, MENU_H - 1, 204, entries);
  }

  private drawContextMenu(menu: ContextMenuState): void {
    this.drawMenuBox(menu.x, menu.y, 192, menu.entries);
  }

  private drawMenuBox(x: number, y: number, w: number, entries: MenuEntry[]): void {
    const ctx = this.ctx;
    const h = this.measureMenuHeight(entries);

    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.fillRect(x + 4, y + 4, w, h);
    ctx.fillStyle = '#d7d7d7';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

    let cy = y + 4;
    ctx.font = `600 14px ${FONT}`;
    ctx.textBaseline = 'middle';

    for (const entry of entries) {
      if (entry.sep) {
        ctx.fillStyle = '#9b9b9b';
        ctx.fillRect(x + 6, cy + 4, w - 12, 1.5);
        cy += 9;
        continue;
      }
      const hover = !entry.disabled && this.hoveredButtonId === entry.id;
      if (hover) {
        ctx.fillStyle = INK;
        ctx.fillRect(x + 2, cy, w - 4, 28);
      }
      ctx.fillStyle = entry.disabled ? '#949494' : hover ? PAPER : INK;
      ctx.textAlign = 'left';
      const prefix = entry.checked ? '✓ ' : '  ';
      ctx.fillText(prefix + entry.label, x + 10, cy + 14, w - 20);
      this.buttons.push({ id: entry.id, x: x + 2, y: cy, w: w - 4, h: 28, label: entry.label, disabled: entry.disabled });
      cy += 28;
    }
  }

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
    ctx.font = `600 14px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + w / 2, y + h / 2 + 1, w - 14);
  }

  private roundRect(x: number, y: number, w: number, h: number, r: number): void {
    this.ctx.beginPath();
    this.ctx.roundRect(x, y, w, h, r);
  }

  private fmtSec(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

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
    // 极克制的 CRT 微暗角（保留高对比纯白与锐利纯黑文字，不再发灰发雾）
    const vig = ctx.createRadialGradient(w / 2, h / 2, w * 0.44, w / 2, h / 2, w * 0.68);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.09)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }
}
