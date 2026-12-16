import './siteShell.css';
import { DitherBackground } from './DitherBackground';
import {
  getProjectById,
  getProjects,
  getResumePdf,
  getSiteProfile,
  getTapes,
} from '../config/catalog';
import type { ProjectItem } from '../config/projects';
import type { CameraMode } from '../scene/CameraRig';
import type { TapeState } from '../audio/TapeAudio';

export type SiteSectionId = 'hero' | 'work' | 'about' | 'music' | 'contact';

export interface SiteShellCallbacks {
  onFocusSection: (section: SiteSectionId | 'explore', animate?: boolean) => void;
  onLayoutChange: (mode: 'drawer' | 'case' | 'full', animate?: boolean) => void;
  onPreviewFloppy: (projectId: string | null) => void;
  onInsertProjectIn3D: (projectId: string) => void;
  onOpenResumeIn3D: () => void;
  onPlayTape: (index: number) => void;
  onToggleTapePlay: () => void;
  onToggleSound: () => void;
  onToggleHelpHint: () => void;
  onReturnDeskCamera: () => void;
  onZoomImage: (src: string, caption: string) => void;
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const safeUrl = (url: string | undefined | null): string | null =>
  url && /^(https?:\/\/|mailto:|\/)/i.test(url.trim()) ? url.trim() : null;

const SPEAKER_SVG_ON = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path class="fill-part" d="M3 9h4l5-4v14l-5-4H3z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.5 6a8.5 8.5 0 0 1 0 12" />
  </svg>
`;

const SPEAKER_SVG_OFF = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path class="fill-part" d="M3 9h4l5-4v14l-5-4H3z" />
    <path d="M15.5 9.5l5 5" />
    <path d="M20.5 9.5l-5 5" />
  </svg>
`;

/** 复古像素虚拟鼠标（参考 c-na.dev）：箭头 / 手型 / 抓取 */
const PIXEL_ARROW_SVG = `
  <svg class="pixel-cursor-icon" width="26" height="32" viewBox="0 0 13 16" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#0f1111" d="M0 0h2v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v2H7v2h1v2H6v-1H5v-2H4v-1H3v1H2v1H0V0z"/>
    <path fill="#f6f4ea" d="M1 2h1v1h1v1h1v1h1v1h1v1h1v1h1v1H6v1H5v2h1v2H5v-2H4v-2H3v1H2v1H1V2z"/>
    <path fill="#b8b6ad" d="M6 10h2v1H6v-1zm-1 2h1v2H5v-2zM2 11h1v1H2v-1z"/>
  </svg>
`;

const PIXEL_HAND_SVG = `
  <svg class="pixel-cursor-icon" width="30" height="32" viewBox="0 0 15 16" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#0f1111" d="M4 0h3v5h2v1h2v1h2v1h1v4h-1v2h-1v2H4v-2H3v-2H2v-2H1V8h2v1h1V0z"/>
    <path fill="#f6f4ea" d="M5 1h1v6h1V6h1v2h1V7h1v2h1V8h1v4h-1v2H5v-2H4v-2H3V9h1v1h1V1z"/>
    <path fill="#b8b6ad" d="M5 13h6v1H5v-1zm6-4h1v3h-1V9z"/>
  </svg>
`;

const PIXEL_GRAB_SVG = `
  <svg class="pixel-cursor-icon" width="28" height="28" viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true">
    <path fill="#0f1111" d="M3 2h2v1h2V2h2v1h2v1h2v6h-1v2h-1v2H4v-2H3v-2H2V8H1V5h2V2z"/>
    <path fill="#f6f4ea" d="M4 3h1v3h1V3h1v3h1V4h1v2h1V5h1v5h-1v2H5v-2H4V8H3V6h1V3z"/>
    <path fill="#b8b6ad" d="M5 11h5v1H5v-1z"/>
  </svg>
`;

export class SiteShell {
  private readonly cb: SiteShellCallbacks;
  private readonly topbarEl: HTMLElement;
  private readonly drawerEl: HTMLElement;
  private readonly caseViewEl: HTMLElement;
  private readonly deskBackBarEl: HTMLElement;
  private readonly pixelCursorEl: HTMLElement;
  private readonly pixelCursorIconEl: HTMLElement;
  private readonly pixelCursorChipEl: HTMLElement;

  private viewMode: 'site' | 'desk' = 'site';
  private cameraMode: CameraMode = 'desk';
  private cursorKind: 'arrow' | 'pointer' | 'grabbing' = 'arrow';
  private backCursorActive = false;
  private hoverLabel = '';
  private cursorInsideCanvas = false;
  private subview: 'list' | 'case' = 'list';
  private activeSection: SiteSectionId = 'hero';
  private activeCaseProject: ProjectItem | null = null;
  private activeContactTab = 'email';
  private heroDither: DitherBackground | null = null;
  private soundOn = false;
  private tapeState: TapeState | null = null;
  private sectionObserver: IntersectionObserver | null = null;
  private hoverLeaveTimer = 0;

  constructor(appRoot: HTMLElement, callbacks: SiteShellCallbacks) {
    this.cb = callbacks;

    document.body.dataset.viewMode = 'site';
    document.body.dataset.siteSubview = 'list';

    this.topbarEl = document.createElement('header');
    this.topbarEl.id = 'site-topbar';
    this.topbarEl.className = 'site-topbar';
    this.topbarEl.setAttribute('aria-label', '站点主导航');

    this.drawerEl = document.createElement('main');
    this.drawerEl.id = 'site-drawer';
    this.drawerEl.className = 'site-drawer pixel-dark-surface';

    this.caseViewEl = document.createElement('section');
    this.caseViewEl.id = 'site-case-view';
    this.caseViewEl.className = 'site-case-view retro-scroll';

    this.deskBackBarEl = document.createElement('div');
    this.deskBackBarEl.id = 'desk-back-bar';
    this.deskBackBarEl.className = 'desk-back-bar';

    this.pixelCursorEl = document.createElement('div');
    this.pixelCursorEl.id = 'virtual-pixel-cursor';
    this.pixelCursorEl.className = 'pixel-cursor';
    this.pixelCursorEl.hidden = true;
    this.pixelCursorIconEl = document.createElement('div');
    this.pixelCursorIconEl.innerHTML = PIXEL_ARROW_SVG;
    this.pixelCursorChipEl = document.createElement('div');
    this.pixelCursorChipEl.id = 'back-cursor-tag';
    this.pixelCursorChipEl.className = 'pixel-cursor-chip';
    this.pixelCursorChipEl.hidden = true;
    this.pixelCursorEl.append(this.pixelCursorIconEl, this.pixelCursorChipEl);

    appRoot.append(this.topbarEl, this.drawerEl, this.caseViewEl, this.deskBackBarEl, this.pixelCursorEl);

    this.bindVirtualCursor();

    this.renderTopbar();
    this.renderDrawer();
    this.renderDeskBackBar();
    this.setupSectionObserver();

    window.addEventListener('hashchange', () => {
      this.syncFromHash();
    });
  }

  public getViewMode(): 'site' | 'desk' {
    return this.viewMode;
  }

  public isCaseStudyOpen(): boolean {
    return this.viewMode === 'site' && this.subview === 'case' && this.activeCaseProject !== null;
  }

  /** 处理 Esc：如果在案例详情页内，返回全部项目列表 */
  public handleEscape(): boolean {
    if (this.isCaseStudyOpen()) {
      this.closeCaseStudy();
      return true;
    }
    return false;
  }

  /** 首次场景就绪后检查地址栏 hash（兼容 #/works/xxx 与旧 #project/xxx） */
  public syncFromHash(): boolean {
    const hash = window.location.hash;
    let slug = '';
    if (hash.startsWith('#/works/')) {
      slug = decodeURIComponent(hash.slice('#/works/'.length).trim());
    } else if (hash.startsWith('#project/')) {
      slug = decodeURIComponent(hash.slice('#project/'.length).trim());
    }
    if (slug) {
      const proj = getProjectById(slug);
      if (proj) {
        this.openCaseStudy(proj.id, false);
        return true;
      }
    }
    if (this.subview === 'case' && !slug) {
      this.closeCaseStudy(false);
    }
    return false;
  }

  private syncHeroDitherPause(): void {
    const shouldPause = this.viewMode !== 'site' || this.subview !== 'list';
    this.heroDither?.setPaused(shouldPause);
  }

  /** 切到全屏 3D 书桌探索模式（抽屉向左侧 ease-in-out 滑出，3D 镜头同步 ease-in-out 回正到全屏中心） */
  public enterExploreMode(): void {
    this.viewMode = 'desk';
    document.body.dataset.viewMode = 'desk';
    this.syncHeroDitherPause();
    this.cb.onPreviewFloppy(null);
    this.cb.onLayoutChange('full', true);
    this.cb.onFocusSection('explore', true);
  }

  /** 从全屏 3D 返回左抽屉压在 3D 场景之上的浏览模式（抽屉 ease-in-out 滑入，3D 镜头同步右移居中） */
  public exitExploreMode(): void {
    this.cb.onReturnDeskCamera();
    this.viewMode = 'site';
    document.body.dataset.viewMode = 'site';
    this.syncHeroDitherPause();
    if (this.subview === 'case' && this.activeCaseProject) {
      this.cb.onLayoutChange('case', true);
      this.cb.onFocusSection('work', true);
      this.cb.onPreviewFloppy(this.activeCaseProject.id);
    } else {
      this.cb.onLayoutChange('drawer', true);
      this.cb.onFocusSection(this.activeSection, true);
    }
  }

  /** 当 3D 相机切入特写（电脑/软盘盒/磁带机/档案袋/计算器）时，抽屉自动收起，左下角导航栏切换对应提示 */
  public notifyCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    const isCloseUp = mode !== 'desk';
    if (isCloseUp && this.viewMode === 'site') {
      this.viewMode = 'desk';
      document.body.dataset.viewMode = 'desk';
      this.cb.onLayoutChange('full', true);
    }
    this.syncHeroDitherPause();
    if (mode !== 'floppies' && mode !== 'deck' && mode !== 'photowall') {
      this.setBackCursor(false, 0, 0);
    }
    // 所有 3D 模式下都保留左下角复古小导航，仅根据聚焦对象动态切换按钮文案与提示
    this.deskBackBarEl.classList.remove('is-dimmed');
    this.syncDeskBackBarContent();
  }

  /** 控制第二阶段（软盘盒 / 磁带机 / 照片墙）鼠标移到空白区域时的「返回桌面」像素标签 */
  public setBackCursor(visible: boolean, clientX: number, clientY: number): void {
    this.backCursorActive = Boolean(
      visible && (this.cameraMode === 'floppies' || this.cameraMode === 'deck' || this.cameraMode === 'photowall')
    );
    if (this.backCursorActive && (clientX > 0 || clientY > 0)) {
      this.movePixelCursor(clientX, clientY);
    }
    this.syncPixelCursorVisual();
  }

  /** 更新虚拟像素鼠标旁边的物件提示标签（替代旧版黑色圆角 tooltip） */
  public setHoverLabel(label: string | null, clientX: number, clientY: number): void {
    this.hoverLabel = label ? label.trim() : '';
    if (this.hoverLabel && (clientX > 0 || clientY > 0)) {
      this.movePixelCursor(clientX, clientY);
    }
    this.syncPixelCursorVisual();
  }

  private bindVirtualCursor(): void {
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const canvas = document.getElementById('scene-canvas');
    if (!finePointer || !canvas) return;

    canvas.addEventListener('pointermove', (e) => {
      this.cursorInsideCanvas = true;
      this.movePixelCursor(e.clientX, e.clientY);
      this.syncPixelCursorVisual(canvas.style.cursor);
    });
    canvas.addEventListener('pointerdown', (e) => {
      this.cursorInsideCanvas = true;
      this.movePixelCursor(e.clientX, e.clientY);
      this.syncPixelCursorVisual(canvas.style.cursor);
    });
    canvas.addEventListener('pointerup', (e) => {
      this.movePixelCursor(e.clientX, e.clientY);
      this.syncPixelCursorVisual(canvas.style.cursor);
    });
    canvas.addEventListener('pointerleave', () => {
      this.cursorInsideCanvas = false;
      this.backCursorActive = false;
      this.hoverLabel = '';
      this.pixelCursorEl.hidden = true;
      this.pixelCursorChipEl.hidden = true;
    });
  }

  private movePixelCursor(x: number, y: number): void {
    // 手型指针食指尖在 x=10 附近，箭头指针尖端在 (0, 0)
    const ox = this.cursorKind === 'pointer' ? -9 : this.cursorKind === 'grabbing' ? -10 : -1;
    const oy = this.cursorKind === 'grabbing' ? -8 : -1;
    this.pixelCursorEl.style.transform = `translate3d(${Math.round(x + ox)}px, ${Math.round(y + oy)}px, 0)`;
  }

  private syncPixelCursorVisual(canvasCursor?: string): void {
    if (!this.cursorInsideCanvas) {
      this.pixelCursorEl.hidden = true;
      return;
    }
    const raw = canvasCursor ?? (document.getElementById('scene-canvas')?.style.cursor || 'default');
    let nextKind: 'arrow' | 'pointer' | 'grabbing' = 'arrow';
    if (this.backCursorActive) {
      // 空白区域显示返回标签时，使用经典像素箭头（对齐参考图 Go Back）
      nextKind = 'arrow';
    } else if (raw === 'grabbing') {
      nextKind = 'grabbing';
    } else if (raw === 'pointer') {
      nextKind = 'pointer';
    } else {
      nextKind = 'arrow';
    }

    if (nextKind !== this.cursorKind) {
      this.cursorKind = nextKind;
      this.pixelCursorIconEl.innerHTML =
        nextKind === 'pointer'
          ? PIXEL_HAND_SVG
          : nextKind === 'grabbing'
            ? PIXEL_GRAB_SVG
            : PIXEL_ARROW_SVG;
    }

    const chipText = this.backCursorActive ? '← 返回' : this.hoverLabel;
    if (chipText) {
      this.pixelCursorChipEl.textContent = chipText;
      this.pixelCursorChipEl.hidden = false;
    } else {
      this.pixelCursorChipEl.hidden = true;
    }
    this.pixelCursorEl.hidden = false;
  }

  /** 同步磁带机播放与背景音乐总开关状态 */
  public updateTapeState(state: TapeState, soundOnOverride?: boolean): void {
    this.tapeState = state;
    this.soundOn = soundOnOverride ?? (state.transport === 'play' && !state.muted);
    this.syncSoundButtons();
    this.syncMusicRows();
  }

  /** 打开某个项目的像素复古案例详情页（Site Case Study View） */
  public openCaseStudy(projectId: string, updateUrl = true): void {
    const proj = getProjectById(projectId);
    if (!proj) return;

    this.activeCaseProject = proj;
    this.viewMode = 'site';
    this.subview = 'case';
    document.body.dataset.viewMode = 'site';
    document.body.dataset.siteSubview = 'case';
    this.syncHeroDitherPause();

    this.renderCaseStudy(proj);
    this.caseViewEl.scrollTop = 0;

    this.setActiveNavHighlight('work');
    this.cb.onLayoutChange('case', true);
    this.cb.onFocusSection('work', true);
    this.cb.onPreviewFloppy(proj.id);

    if (updateUrl) {
      window.history.pushState(null, '', `${window.location.pathname}${window.location.search}#/works/${encodeURIComponent(proj.slug)}`);
    }
  }

  public closeCaseStudy(updateUrl = true): void {
    this.activeCaseProject = null;
    this.subview = 'list';
    document.body.dataset.siteSubview = 'list';
    this.syncHeroDitherPause();
    this.cb.onPreviewFloppy(null);
    this.cb.onLayoutChange('drawer', true);
    this.cb.onFocusSection(this.activeSection, true);

    if (updateUrl && (window.location.hash.startsWith('#/works/') || window.location.hash.startsWith('#project/'))) {
      window.history.pushState(null, '', window.location.pathname + window.location.search);
    }
  }

  private getVisibleProjects(): ProjectItem[] {
    const all = getProjects();
    const real = all.filter((p) => !p.isPlaceholder);
    return real.length > 0 ? real : all;
  }

  private renderTopbar(): void {
    const prof = getSiteProfile();
    const monogram = (prof.name || '张').trim().slice(0, 1).toUpperCase();

    this.topbarEl.innerHTML = `
      <div class="site-topbar-left">
        <button type="button" class="site-brand-btn" data-brand-home title="回到顶部">
          <span class="site-brand-box">${esc(monogram)}</span>
          <span>${esc(prof.name)}</span>
        </button>
        <nav class="site-nav-links" aria-label="页面分区">
          <button type="button" class="site-nav-link" data-jump-sec="work">项目</button>
          <button type="button" class="site-nav-link" data-jump-sec="about">关于与经历</button>
          <button type="button" class="site-nav-link" data-jump-sec="music">音乐</button>
          <button type="button" class="site-nav-link" data-jump-sec="contact">联系</button>
        </nav>
      </div>
      <div class="site-topbar-right">
        <button type="button" class="retro-icon-btn" data-site-sound-btn aria-pressed="${String(this.soundOn)}" aria-label="音乐开关" title="音乐开关">
          ${this.soundOn ? SPEAKER_SVG_ON : SPEAKER_SVG_OFF}
        </button>
        <button type="button" class="retro-teal-btn" data-enter-desk>
          探索书桌 <span aria-hidden="true">→</span>
        </button>
      </div>
    `;

    this.topbarEl.querySelector('[data-brand-home]')?.addEventListener('click', () => {
      if (this.subview === 'case') this.closeCaseStudy();
      this.scrollToSection('hero');
    });

    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-jump-sec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sec = btn.dataset.jumpSec as SiteSectionId;
        if (this.subview === 'case') this.closeCaseStudy();
        this.scrollToSection(sec);
      });
    });

    this.topbarEl.querySelector('[data-site-sound-btn]')?.addEventListener('click', () => {
      this.cb.onToggleSound();
    });

    this.topbarEl.querySelector('[data-enter-desk]')?.addEventListener('click', () => {
      this.enterExploreMode();
    });
  }

  private renderDeskBackBar(): void {
    this.deskBackBarEl.innerHTML = `
      <button type="button" class="desk-back-main" data-exit-desk>
        <span aria-hidden="true">←</span> <span data-desk-back-text>返回浏览页</span>
      </button>
      <button type="button" class="desk-bar-cell-btn" data-desk-sound-btn aria-pressed="${String(this.soundOn)}" aria-label="音乐开关" title="背景音乐开关">
        ${this.soundOn ? SPEAKER_SVG_ON : SPEAKER_SVG_OFF}
      </button>
      <button type="button" class="desk-bar-cell-btn" data-desk-help-btn aria-label="操作提示" title="显示互动提示">?</button>
      <span class="desk-bar-label" data-desk-bar-label>桌子</span>
    `;

    this.deskBackBarEl.querySelector('[data-exit-desk]')?.addEventListener('click', () => {
      if (this.cameraMode !== 'desk') {
        this.cb.onReturnDeskCamera();
      } else {
        this.exitExploreMode();
      }
    });
    this.deskBackBarEl.querySelector('[data-desk-sound-btn]')?.addEventListener('click', () => {
      this.cb.onToggleSound();
    });
    this.deskBackBarEl.querySelector('[data-desk-help-btn]')?.addEventListener('click', () => {
      this.cb.onToggleHelpHint();
    });
  }

  private syncDeskBackBarContent(): void {
    const btnText = this.deskBackBarEl.querySelector<HTMLElement>('[data-desk-back-text]');
    const labelEl = this.deskBackBarEl.querySelector<HTMLElement>('[data-desk-bar-label]');
    if (!btnText || !labelEl) return;
    if (this.cameraMode === 'monitor') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>我的电脑<span class="desk-bar-hint">Esc 返回桌子</span>`;
    } else if (this.cameraMode === 'floppies') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>项目软盘盒<span class="desk-bar-hint">Esc 或点击空白处返回</span>`;
    } else if (this.cameraMode === 'photowall') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>照片墙<span class="desk-bar-hint">点击照片查看大图 · Esc 返回</span>`;
    } else if (this.cameraMode === 'deck') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>磁带音乐机<span class="desk-bar-hint">Esc 或点击空白处返回</span>`;
    } else if (this.cameraMode === 'resume') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>简历档案袋<span class="desk-bar-hint">点纸张翻页 · Esc 返回</span>`;
    } else if (this.cameraMode === 'calculator') {
      btnText.textContent = '返回桌子';
      labelEl.innerHTML = `<span class="desk-bar-dot"></span>桌面计算器<span class="desk-bar-hint">Esc 或点击空白处返回</span>`;
    } else {
      btnText.textContent = '返回浏览页';
      labelEl.textContent = '桌子';
    }
  }

  private syncSoundButtons(): void {
    const html = this.soundOn ? SPEAKER_SVG_ON : SPEAKER_SVG_OFF;
    [
      this.topbarEl.querySelector<HTMLButtonElement>('[data-site-sound-btn]'),
      this.deskBackBarEl.querySelector<HTMLButtonElement>('[data-desk-sound-btn]'),
    ].forEach((btn) => {
      if (!btn) return;
      btn.setAttribute('aria-pressed', String(this.soundOn));
      btn.innerHTML = html;
    });
  }

  private renderDrawer(): void {
    const prof = getSiteProfile();
    const projects = this.getVisibleProjects();
    const featured = projects.slice(0, 2);
    const more = projects.slice(2);
    const tapes = getTapes();
    const resume = getResumePdf();
    const resumeHref = safeUrl(resume?.pdfUrl);
    const monogram = (prof.name || '张').trim().slice(0, 1).toUpperCase();

    const renderCover = (p: ProjectItem): string => {
      const img = safeUrl(p.coverImage || p.pages[0]?.image);
      if (img) {
        return `<img src="${esc(img)}" alt="${esc(p.title)}" loading="lazy" decoding="async" />`;
      }
      return `
        <div class="work-cover-fallback">
          <span class="work-cover-disk-icon" style="border-color:${esc(p.accentColor)}">3.5" FLOPPY</span>
          <strong>${esc(p.shortTitle || p.title)}</strong>
        </div>
      `;
    };

    const featuredHtml = featured
      .map(
        (p) => `
        <article class="work-card-featured" data-project-card="${esc(p.id)}" tabindex="0" role="button" aria-label="查看项目 ${esc(p.title)}">
          <div class="work-card-media-frame">
            <div class="work-card-media">
              ${renderCover(p)}
            </div>
          </div>
          <div class="work-card-body">
            <div class="work-card-top">
              <h3 class="work-card-title">${esc(p.title)}</h3>
              ${p.period ? `<span class="work-card-period">${esc(p.period)}</span>` : ''}
            </div>
            <p class="work-card-summary">${esc(p.summary || '点击查看项目背景、核心方案与界面详情。')}</p>
            <div class="work-card-foot">
              <div class="work-card-badges">
                ${p.highlight ? `<span class="work-highlight-pill">${esc(p.highlight)}</span>` : ''}
                ${p.role ? `<span class="work-role-text">${esc(p.role)}</span>` : ''}
              </div>
              <span class="work-action-link">案例详情 →</span>
            </div>
          </div>
        </article>
      `
      )
      .join('');

    const moreHtml =
      more.length > 0
        ? `
        <h3 class="work-more-heading">更多项目</h3>
        <div class="work-compact-list">
          ${more
            .map(
              (p, i) => `
              <article class="work-card-compact" data-project-card="${esc(p.id)}" tabindex="0" role="button" aria-label="查看项目 ${esc(p.title)}">
                <div class="work-compact-thumb">
                  <div class="work-compact-thumb-inner">${renderCover(p)}</div>
                </div>
                <div class="work-compact-body">
                  <div class="work-compact-head">
                    <h4 class="work-compact-title">${esc(p.title)}</h4>
                    <span class="work-compact-idx">${String(i + 3).padStart(2, '0')}</span>
                  </div>
                  <p class="work-compact-desc">${esc(p.summary || '查看项目详情与线上体验')}</p>
                  <span class="work-compact-meta">${esc([p.role, p.period].filter(Boolean).join(' · '))}</span>
                </div>
              </article>
            `
            )
            .join('')}
        </div>
      `
        : '';

    const skillsHtml = prof.skills
      .map((sk, idx) => `<span class="skill-chip ${idx === 0 ? 'is-primary' : ''}">${esc(sk)}</span>`)
      .join('');

    const linksHtml = prof.links
      .map((l) => {
        const href = safeUrl(l.url);
        return href
          ? `<a class="about-ext-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`
          : '';
      })
      .join('');

    const jobsHtml = prof.jobs
      .map((job) => {
        const badge = (job.company || '企').trim().slice(0, 1);
        const bullets = job.bullets.filter(Boolean);
        return `
          <div class="exp-row">
            <div class="exp-period">${esc(job.period)}</div>
            <div>
              <div class="exp-company-line">
                <span class="exp-company-badge">${esc(badge)}</span>
                <span class="exp-company">${esc(job.company)}</span>
              </div>
              <p class="exp-role">${esc(job.role)}</p>
              ${
                bullets.length > 0
                  ? `<ul class="exp-bullets">${bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    const tapesHtml = tapes
      .map((t, idx) => {
        const cover = safeUrl(t.coverUrl);
        return `
          <div class="tape-row-card" data-tape-row="${idx}">
            <div class="tape-art-cell">
              <div class="tape-art-mini" style="background:${esc(t.bg)};color:${esc(t.ink)}">
                ${cover ? `<img src="${esc(cover)}" alt="${esc(t.title)}" loading="lazy" decoding="async" />` : `<span>A</span>`}
                <span class="tape-reel-dots" style="position:relative;z-index:1"><i></i><i></i></span>
              </div>
            </div>
            <div class="tape-info-cell">
              <h3 class="tape-title">${esc(t.title)}</h3>
              <p class="tape-sub" data-tape-sub="${idx}">${t.audioUrl ? '精选原声磁带 · 点击播放' : '复古合成器磁带 · 点击播放'}</p>
            </div>
            <div class="tape-action-cell">
              <button type="button" class="tape-play-btn" data-play-tape="${idx}">▷ 播放</button>
            </div>
          </div>
        `;
      })
      .join('');

    this.heroDither?.dispose();
    this.heroDither = null;

    this.drawerEl.innerHTML = `
      <!-- HERO: 100% 首屏满高 + React Bits Dither 动态背景 -->
      <section class="site-hero" data-site-sec="hero" id="sec-hero">
        <div class="hero-dither-layer dither-container" id="hero-dither-bg" aria-hidden="true"></div>
        <div class="hero-dither-scrim" aria-hidden="true"></div>
        <div class="site-hero-content">
          <div class="site-hero-main">
            ${
              prof.status
                ? `<div class="hero-status-line"><span class="hero-status-dot"></span><span>${esc(prof.status)}</span></div>`
                : ''
            }
            <h1 class="hero-name">${esc(prof.name)}</h1>
            <p class="hero-role">${esc(prof.role)}</p>
            <p class="hero-intro">${esc(prof.intro)}</p>
            <div class="hero-cta-row">
              <button type="button" class="retro-teal-btn hero-cta-btn" data-hero-explore>
                探索 3D 书桌 <span aria-hidden="true">→</span>
              </button>
              <button type="button" class="retro-cream-btn" data-hero-work style="height:44px">
                浏览项目 ↓
              </button>
            </div>
          </div>
          <div class="hero-scroll-cue">↓ 向下滚动浏览项目、工作经历与书桌音乐</div>
        </div>
      </section>

      <div class="site-drawer-inner">
        <!-- 01 / WORK -->
        <section class="site-section" data-site-sec="work" id="sec-work">
          <p class="sec-kicker">01 / Work</p>
          <h2 class="sec-title">精选项目</h2>
          <p class="sec-desc">悬停项目卡片可在右侧书桌上预览对应 3.5 寸软盘，点击进入完整案例研究或访问线上项目。</p>
          <div class="work-featured-list">${featuredHtml}</div>
          ${moreHtml}
        </section>

        <!-- 02 / ABOUT & EXPERIENCE -->
        <section class="site-section" data-site-sec="about" id="sec-about">
          <p class="sec-kicker">02 / About</p>
          <h2 class="sec-title">关于与经历</h2>

          <div class="about-bio-grid">
            <div class="mac-win">
              <div class="mac-win-bar">
                <span class="mac-win-box"></span>
                <span class="mac-win-title">profile.pict</span>
                <span class="mac-win-box"></span>
              </div>
              <div class="about-avatar-stage ${safeUrl(prof.avatarUrl) ? 'has-photo' : ''}">
                ${
                  safeUrl(prof.avatarUrl)
                    ? `<img class="about-avatar-photo" src="${esc(safeUrl(prof.avatarUrl)!)}" alt="${esc(prof.name)}" loading="lazy" decoding="async" />`
                    : `<span class="about-avatar-monogram">${esc(monogram)}</span>${prof.city ? `<span class="about-avatar-city">${esc(prof.city)}</span>` : ''}`
                }
              </div>
            </div>
            <div class="about-bio-copy">
              <p>${esc(prof.intro)}</p>
            </div>
          </div>

          ${
            prof.skills.length > 0
              ? `
              <div class="about-skills-block">
                <p class="about-sub-label">核心技能与领域</p>
                <div class="skill-chip-wrap">${skillsHtml}</div>
              </div>
            `
              : ''
          }

          <div class="about-actions-row">
            ${
              resumeHref
                ? `<a class="retro-cream-btn" href="${esc(resumeHref)}" download="${esc(resume?.fileName || '简历.pdf')}" target="_blank" rel="noopener noreferrer">↓ 下载简历 (PDF)</a>`
                : ''
            }
            <button type="button" class="retro-cream-btn" data-about-3d-resume>
              在 3D 书桌翻阅档案袋 →
            </button>
            ${linksHtml}
          </div>

          <h3 class="exp-heading">工作经历</h3>
          <div class="exp-table-card">${jobsHtml}</div>
        </section>

        <!-- 03 / MUSIC -->
        <section class="site-section" data-site-sec="music" id="sec-music">
          <p class="sec-kicker">03 / Music</p>
          <h2 class="sec-title">磁带音乐盒</h2>
          <p class="sec-desc">挑一盘磁带按下播放，右侧书桌上的收录机会自动弹出磁带盒、换带并转动磁带轮。</p>
          <div class="tape-list">${tapesHtml}</div>
        </section>

        <!-- 04 / CONTACT -->
        <section class="site-section" data-site-sec="contact" id="sec-contact">
          <p class="sec-kicker">04 / Contact</p>
          <h2 class="sec-title">联系方式</h2>
          <p class="sec-desc">欢迎交流产品机会、AI 交互探索或项目合作。</p>
          <div class="contact-folder" id="site-contact-folder"></div>

          <footer class="site-footer">
            <span>© ${new Date().getFullYear()} ${esc(prof.name)} · 三楼窗前的书桌</span>
            <div class="site-footer-links">
              <a href="/lite.html">纯文字简版</a>
              <a href="/admin">后台管理</a>
            </div>
          </footer>
        </section>
      </div>
    `;

    const heroBgEl = this.drawerEl.querySelector<HTMLElement>('#hero-dither-bg');
    if (heroBgEl) {
      this.heroDither = new DitherBackground(heroBgEl, {
        waveColor: '#007070',
        backgroundColor: '#120f17',
        ditherMode: 'bayer',
        colorNum: 3,
        pixelSize: 4,
        waveSpeed: 0.035,
        waveFrequency: 3.2,
        waveAmplitude: 0.54,
        mouseEffect: 'erase',
        mouseRadius: 0.3,
        scale: 2,
        brightness: 0.07,
        mouseStrength: 1.15,
        trail: 0.55,
      });
      this.syncHeroDitherPause();
    }

    this.renderContactFolder();
    this.bindDrawerEvents();
    this.syncMusicRows();
  }

  private renderContactFolder(): void {
    const host = this.drawerEl.querySelector<HTMLElement>('#site-contact-folder');
    if (!host) return;
    const prof = getSiteProfile();
    const resume = getResumePdf();
    const resumeHref = safeUrl(resume?.pdfUrl);

    interface ContactTabSpec {
      id: string;
      tab: string;
      label: string;
      value: string;
      copyText?: string;
      actionHtml?: string;
    }

    const tabs: ContactTabSpec[] = [];
    if (prof.email) {
      tabs.push({
        id: 'email',
        tab: '邮箱',
        label: '电子邮箱 / Email',
        value: prof.email,
        copyText: prof.email,
        actionHtml: `<a class="retro-teal-btn" style="height:36px" href="mailto:${esc(prof.email)}">发送邮件 ↗</a>`,
      });
    }
    if (prof.wechat) {
      tabs.push({
        id: 'wechat',
        tab: '微信',
        label: '微信号 / WeChat',
        value: prof.wechat,
        copyText: prof.wechat,
      });
    }
    if (prof.phone) {
      tabs.push({
        id: 'phone',
        tab: '电话',
        label: '联系电话 / Phone',
        value: prof.phone,
        copyText: prof.phone,
      });
    }
    if (resumeHref) {
      tabs.push({
        id: 'resume',
        tab: '简历 PDF',
        label: '最新个人简历 / Resume',
        value: resume?.fileName || `${prof.name}-个人简历.pdf`,
        actionHtml: `<a class="retro-teal-btn" style="height:36px" href="${esc(resumeHref)}" download="${esc(resume?.fileName || '简历.pdf')}" target="_blank" rel="noopener noreferrer">↓ 下载简历 PDF</a>`,
      });
    }

    if (tabs.length === 0) {
      tabs.push({
        id: 'default',
        tab: '联系',
        label: '个人主页状态',
        value: prof.status || '可在后台 /admin 配置邮箱与微信号',
      });
    }

    if (!tabs.some((t) => t.id === this.activeContactTab)) {
      this.activeContactTab = tabs[0].id;
    }
    const cur = tabs.find((t) => t.id === this.activeContactTab) ?? tabs[0];

    host.innerHTML = `
      <div class="contact-tabs" role="tablist">
        ${tabs
          .map(
            (t) => `
            <button type="button" role="tab" class="contact-tab-btn ${t.id === cur.id ? 'is-active' : ''}" data-contact-tab="${esc(t.id)}">
              ${esc(t.tab)}
            </button>
          `
          )
          .join('')}
      </div>
      <div class="contact-folder-body" role="tabpanel">
        <p class="contact-val-label">${esc(cur.label)}</p>
        <p class="contact-val-main">${esc(cur.value)}</p>
        <div class="contact-btn-row">
          ${cur.copyText ? `<button type="button" class="retro-cream-btn" data-copy-contact="${esc(cur.copyText)}">复制内容</button>` : ''}
          ${cur.actionHtml ?? ''}
        </div>
      </div>
    `;

    host.querySelectorAll<HTMLButtonElement>('[data-contact-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeContactTab = btn.dataset.contactTab || tabs[0].id;
        this.renderContactFolder();
      });
    });

    const copyBtn = host.querySelector<HTMLButtonElement>('[data-copy-contact]');
    copyBtn?.addEventListener('click', () => {
      const text = copyBtn.dataset.copyContact || '';
      if (!text) return;
      navigator.clipboard?.writeText(text).then(() => {
        copyBtn.textContent = '已复制 ✓';
        window.setTimeout(() => {
          copyBtn.textContent = '复制内容';
        }, 1600);
      });
    });
  }

  private bindDrawerEvents(): void {
    this.drawerEl.querySelector('[data-hero-explore]')?.addEventListener('click', () => {
      this.enterExploreMode();
    });

    this.drawerEl.querySelector('[data-hero-work]')?.addEventListener('click', () => {
      this.scrollToSection('work');
    });

    this.drawerEl.querySelector('[data-about-3d-resume]')?.addEventListener('click', () => {
      this.enterExploreMode();
      this.cb.onOpenResumeIn3D();
    });

    this.drawerEl.querySelectorAll<HTMLElement>('[data-project-card]').forEach((card) => {
      const id = card.dataset.projectCard!;
      card.addEventListener('mouseenter', () => {
        window.clearTimeout(this.hoverLeaveTimer);
        this.cb.onPreviewFloppy(id);
      });
      card.addEventListener('mouseleave', () => {
        window.clearTimeout(this.hoverLeaveTimer);
        this.hoverLeaveTimer = window.setTimeout(() => {
          if (this.subview === 'list') this.cb.onPreviewFloppy(null);
        }, 90);
      });
      card.addEventListener('click', () => {
        window.clearTimeout(this.hoverLeaveTimer);
        this.openCaseStudy(id);
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          window.clearTimeout(this.hoverLeaveTimer);
          this.openCaseStudy(id);
        }
      });
    });

    this.drawerEl.querySelectorAll<HTMLButtonElement>('[data-play-tape]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.playTape);
        if (Number.isNaN(idx)) return;
        const isThisPlaying =
          this.tapeState && this.tapeState.tape === idx && this.tapeState.transport === 'play';
        if (isThisPlaying) {
          this.cb.onToggleTapePlay();
        } else {
          this.cb.onPlayTape(idx);
        }
      });
    });
  }

  private syncMusicRows(): void {
    const s = this.tapeState;
    this.drawerEl.querySelectorAll<HTMLElement>('[data-tape-row]').forEach((row) => {
      const idx = Number(row.dataset.tapeRow);
      const isLoaded = s ? s.tape === idx : false;
      const isPlaying = isLoaded && s?.transport === 'play';
      row.classList.toggle('is-playing', Boolean(isPlaying));

      const btn = row.querySelector<HTMLButtonElement>('[data-play-tape]');
      if (btn) {
        btn.textContent = isPlaying ? '❚❚ 暂停' : '▷ 播放';
      }

      const sub = row.querySelector<HTMLElement>('[data-tape-sub]');
      if (sub) {
        if (isPlaying) {
          sub.textContent = `正在播放 · SIDE ${s?.side === 0 ? 'A' : 'B'}`;
        } else if (isLoaded) {
          sub.textContent = '已装入磁带机 · 已暂停';
        } else {
          const tape = getTapes()[idx];
          sub.textContent = tape?.audioUrl ? '精选原声磁带 · 点击播放' : '复古合成器磁带 · 点击播放';
        }
      }
    });
  }

  private setupSectionObserver(): void {
    this.sectionObserver?.disconnect();
    this.sectionObserver = new IntersectionObserver(
      (entries) => {
        if (this.viewMode !== 'site' || this.subview !== 'list') return;
        let best: IntersectionObserverEntry | null = null;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!best || entry.intersectionRatio > best.intersectionRatio) {
              best = entry;
            }
          }
        }
        if (best) {
          const sec = (best.target as HTMLElement).dataset.siteSec as SiteSectionId | undefined;
          if (sec && sec !== this.activeSection) {
            this.activeSection = sec;
            this.setActiveNavHighlight(sec);
            this.cb.onFocusSection(sec);
          }
        }
      },
      {
        root: this.drawerEl,
        rootMargin: '-20% 0px -48% 0px',
        threshold: [0.05, 0.2, 0.45],
      }
    );

    this.drawerEl.querySelectorAll<HTMLElement>('[data-site-sec]').forEach((el) => {
      this.sectionObserver?.observe(el);
    });
  }

  private setActiveNavHighlight(sec: SiteSectionId): void {
    this.topbarEl.querySelectorAll<HTMLButtonElement>('[data-jump-sec]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.jumpSec === sec);
    });
  }

  private scrollToSection(sec: SiteSectionId): void {
    this.activeSection = sec;
    this.setActiveNavHighlight(sec);
    this.cb.onFocusSection(sec);
    const target = this.drawerEl.querySelector<HTMLElement>(`[data-site-sec="${sec}"]`);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  private renderCaseStudy(project: ProjectItem): void {
    const list = this.getVisibleProjects();
    const idx = Math.max(0, list.findIndex((p) => p.id === project.id));
    const prev = idx > 0 ? list[idx - 1] : null;
    const next = idx < list.length - 1 ? list[idx + 1] : null;
    const numStr = `${String(idx + 1).padStart(2, '0')} / ${String(list.length).padStart(2, '0')}`;

    const liveUrl = safeUrl(project.linkUrl);
    const liveLabel = project.linkLabel || '访问线上项目';
    const coverSrc = safeUrl(project.coverImage);
    const firstPageSrc = safeUrl(project.pages[0]?.image);
    const showDistinctCover = coverSrc && coverSrc !== firstPageSrc;

    const metrics = (project.metrics ?? []).filter((m) => m.value || m.label);
    const tags = (project.tags ?? []).filter(Boolean);
    const challenges = (project.challenges ?? []).filter((c) => c.title || c.problem || c.solution);

    const chipsHtml = [
      project.period ? `<span class="case-badge">📅 ${esc(project.period)}</span>` : '',
      project.role ? `<span class="case-badge">💼 ${esc(project.role)}</span>` : '',
      project.highlight ? `<span class="case-badge is-highlight">✦ ${esc(project.highlight)}</span>` : '',
      ...tags.map((t) => `<span class="case-tag">#${esc(t)}</span>`),
    ]
      .filter(Boolean)
      .join('');

    const coverWinHtml = showDistinctCover
      ? `
        <div class="mac-win case-cover-win">
          <div class="mac-win-bar">
            <span class="mac-win-box"></span>
            <span class="mac-win-title">${esc(project.shortTitle || project.title)} · cover</span>
            <span class="mac-win-box"></span>
          </div>
          <img src="${esc(coverSrc!)}" alt="${esc(project.title)}" data-case-zoom="${esc(coverSrc!)}" data-case-caption="${esc(project.title)}" />
        </div>
      `
      : '';

    const metricsHtml =
      metrics.length > 0
        ? `
        <div class="case-metrics-grid">
          ${metrics
            .map(
              (m) => `
              <div class="case-metric-card">
                <div class="case-metric-val">${esc(m.value)}</div>
                <div class="case-metric-label">${esc(m.label)}</div>
              </div>
            `
            )
            .join('')}
        </div>
      `
        : '';

    const narrativeHtml =
      project.background || project.problem
        ? `
        <div class="case-narrative-grid">
          ${
            project.background
              ? `
              <div class="case-text-block">
                <h3 class="case-block-heading">项目背景</h3>
                <p>${esc(project.background)}</p>
              </div>
            `
              : ''
          }
          ${
            project.problem
              ? `
              <div class="case-text-block">
                <h3 class="case-block-heading">核心痛点与问题</h3>
                <p>${esc(project.problem)}</p>
              </div>
            `
              : ''
          }
        </div>
      `
        : '';

    const galleryHtml =
      project.pages.length > 0
        ? `
        <h3 class="case-section-title">项目界面与设计展示（共 ${project.pages.length} 幅，点击图片可高清放大）</h3>
        <div class="case-gallery-list">
          ${project.pages
            .map((pg, i) => {
              const src = safeUrl(pg.image);
              if (!src) return '';
              const showTitle = pg.title && !pg.title.startsWith('作品展示 · 第');
              return `
                <figure class="case-gallery-item" style="margin:0">
                  <div class="case-gallery-img-wrap">
                    <img src="${esc(src)}" alt="${esc(pg.caption || project.title)}" loading="${i < 2 ? 'eager' : 'lazy'}" data-case-zoom="${esc(src)}" data-case-caption="${esc(pg.caption || pg.title || project.title)}" />
                  </div>
                  ${
                    showTitle || pg.caption
                      ? `
                      <figcaption class="case-gallery-caption">
                        ${showTitle ? `<strong>${esc(pg.title)}</strong>` : ''}
                        ${pg.caption ? `<p>${esc(pg.caption)}</p>` : ''}
                      </figcaption>
                    `
                      : ''
                  }
                </figure>
              `;
            })
            .join('')}
        </div>
      `
        : '';

    const challengesHtml =
      challenges.length > 0
        ? `
        <h3 class="case-section-title">难点攻坚与解决方案</h3>
        <div class="case-challenges-list">
          ${challenges
            .map(
              (c, i) => `
              <div class="case-challenge-card">
                <h4 class="case-challenge-title">${String(i + 1).padStart(2, '0')} · ${esc(c.title || '关键挑战')}</h4>
                ${
                  c.problem
                    ? `
                    <div class="case-challenge-row">
                      <span class="case-challenge-tag is-prob">遇到难点</span>
                      <div>${esc(c.problem)}</div>
                    </div>
                  `
                    : ''
                }
                ${
                  c.solution
                    ? `
                    <div class="case-challenge-row">
                      <span class="case-challenge-tag is-sol">解决方案</span>
                      <div>${esc(c.solution)}</div>
                    </div>
                  `
                    : ''
                }
              </div>
            `
            )
            .join('')}
        </div>
      `
        : '';

    const emptyFallbackHtml =
      !showDistinctCover && project.pages.length === 0 && !project.background && !project.problem && challenges.length === 0
        ? `
        <div class="case-text-block">
          <h3 class="case-block-heading">项目说明</h3>
          <p>${esc(project.summary || '该项目支持直接访问线上地址体验完整交互流程。')}</p>
          ${
            liveUrl
              ? `<div style="margin-top:16px"><a class="retro-teal-btn" style="height:38px" href="${esc(liveUrl)}" target="_blank" rel="noopener noreferrer">${esc(liveLabel)} ↗</a></div>`
              : ''
          }
        </div>
      `
        : '';

    this.caseViewEl.innerHTML = `
      <header class="case-hero-banner">
        <div class="case-hero-inner">
          <button type="button" class="case-back-btn" data-case-close>
            <span aria-hidden="true">←</span> 全部项目
          </button>
          <p class="case-kicker">Case study · ${esc(numStr)}</p>
          <h1 class="case-hero-title">${esc(project.title)}</h1>
          ${project.summary ? `<p class="case-hero-summary">${esc(project.summary)}</p>` : ''}
          <div class="case-hero-meta-row">
            <span class="case-hero-meta">${esc([project.role, project.period, liveUrl ? 'Live' : ''].filter(Boolean).join(' · '))}</span>
            ${
              liveUrl
                ? `<a class="retro-teal-btn" style="height:36px" href="${esc(liveUrl)}" target="_blank" rel="noopener noreferrer">${esc(liveLabel)} ↗</a>`
                : ''
            }
            <button type="button" class="retro-cream-btn" style="height:36px" data-case-insert-3d="${esc(project.id)}">
              插入 3D 电脑查看 →
            </button>
          </div>
        </div>
      </header>

      <div class="case-body-wrap pixel-dark-surface">
        <div class="mac-win case-mac-window">
          <div class="mac-win-bar">
            <span class="mac-win-box" data-case-close style="cursor:pointer" title="返回项目列表"></span>
            <span class="mac-win-title">${esc(project.title)} · Case study</span>
            <span class="mac-win-box"></span>
          </div>
          <div class="case-mac-content">
            ${chipsHtml ? `<div class="case-top-chips">${chipsHtml}</div>` : ''}
            ${coverWinHtml}
            ${metricsHtml}
            ${narrativeHtml}
            ${galleryHtml}
            ${challengesHtml}
            ${emptyFallbackHtml}
          </div>
        </div>

        <nav class="case-pager" aria-label="切换上下项目">
          <div>
            ${
              prev
                ? `<button type="button" class="retro-cream-btn" data-case-switch="${esc(prev.id)}">← 上一个：${esc(prev.shortTitle || prev.title)}</button>`
                : `<button type="button" class="retro-cream-btn" data-case-close>← 返回全部项目</button>`
            }
          </div>
          <div>
            ${
              next
                ? `<button type="button" class="retro-cream-btn" data-case-switch="${esc(next.id)}">下一个：${esc(next.shortTitle || next.title)} →</button>`
                : ''
            }
          </div>
        </nav>
      </div>
    `;

    this.caseViewEl.querySelectorAll('[data-case-close]').forEach((el) => {
      el.addEventListener('click', () => this.closeCaseStudy());
    });

    this.caseViewEl.querySelectorAll<HTMLButtonElement>('[data-case-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = btn.dataset.caseSwitch;
        if (nextId) this.openCaseStudy(nextId);
      });
    });

    this.caseViewEl.querySelectorAll<HTMLButtonElement>('[data-case-insert-3d]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.caseInsert3d;
        if (!id) return;
        this.enterExploreMode();
        this.cb.onInsertProjectIn3D(id);
      });
    });

    this.caseViewEl.querySelectorAll<HTMLImageElement>('[data-case-zoom]').forEach((img) => {
      img.addEventListener('click', () => {
        const src = img.dataset.caseZoom;
        if (src) this.cb.onZoomImage(src, img.dataset.caseCaption || project.title);
      });
    });
  }
}
