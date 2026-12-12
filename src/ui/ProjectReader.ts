import { getProjects, getProjectById } from '../config/catalog';
import type { ProjectItem } from '../config/projects';

export interface ProjectReaderCallbacks {
  onSelectTape: (projectId: string) => void;
}

/** 拼进 innerHTML 的文字都过一遍：后台填的内容不能变成标签 */
const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** 只放行 http(s) / mailto 链接 */
const safeUrl = (url: string | undefined): string | null =>
  url && /^(https?:\/\/|mailto:)/i.test(url) ? url : null;

/**
 * 辅助网页阅读层（不遮挡 3D 显示器本身）：
 * 1. 全宽「展开全屏」网页排版面板（从 3D 显示器内点击「展开全屏」或通过分享链接打开）
 * 2. 图片高清放大灯箱（从 3D 显示器内点击作品图打开，Esc 优先关闭）
 * 3. 顶部「作品」文字直达列表抽屉
 */
export class ProjectReader {
  private readonly callbacks: ProjectReaderCallbacks;

  private readonly expandedModal: HTMLElement;
  private readonly expandedTitle: HTMLElement;
  private readonly expandedMeta: HTMLElement;
  private readonly expandedBody: HTMLElement;
  private readonly expandedCloseBtn: HTMLButtonElement;
  private readonly expandedCopyLinkBtn: HTMLButtonElement;

  private readonly listDrawer: HTMLElement;
  private readonly listContainer: HTMLElement;
  private readonly listCloseBtn: HTMLButtonElement;

  private readonly lightbox: HTMLElement;
  private readonly lightboxImg: HTMLImageElement;
  private readonly lightboxCaption: HTMLElement;
  private readonly lightboxCloseBtn: HTMLButtonElement;

  private activeProject: ProjectItem | null = null;
  private expandedProject: ProjectItem | null = null;

  constructor(callbacks: ProjectReaderCallbacks) {
    this.callbacks = callbacks;

    this.expandedModal = document.getElementById('expanded-reader-modal')!;
    this.expandedTitle = document.getElementById('expanded-title')!;
    this.expandedMeta = document.getElementById('expanded-meta')!;
    this.expandedBody = document.getElementById('expanded-body')!;
    this.expandedCloseBtn = document.getElementById('expanded-close-btn') as HTMLButtonElement;
    this.expandedCopyLinkBtn = document.getElementById('expanded-copy-link-btn') as HTMLButtonElement;

    this.listDrawer = document.getElementById('projects-list-drawer')!;
    this.listContainer = document.getElementById('projects-list-container')!;
    this.listCloseBtn = document.getElementById('projects-list-close') as HTMLButtonElement;

    this.lightbox = document.getElementById('image-lightbox')!;
    this.lightboxImg = document.getElementById('lightbox-img') as HTMLImageElement;
    this.lightboxCaption = document.getElementById('lightbox-caption')!;
    this.lightboxCloseBtn = document.getElementById('lightbox-close') as HTMLButtonElement;

    this.bindEvents();
    this.renderProjectsList();
  }

  private bindEvents(): void {
    this.expandedCloseBtn.addEventListener('click', () => this.closeExpanded());
    this.expandedModal.addEventListener('click', (e) => {
      if (e.target === this.expandedModal) this.closeExpanded();
    });
    this.expandedCopyLinkBtn.addEventListener('click', () => {
      if (!this.expandedProject) return;
      const url = `${window.location.origin}${window.location.pathname}#project/${this.expandedProject.slug}`;
      navigator.clipboard?.writeText(url).then(() => {
        this.expandedCopyLinkBtn.textContent = '已复制链接';
        setTimeout(() => {
          this.expandedCopyLinkBtn.textContent = '复制分享链接';
        }, 1600);
      });
    });

    this.listCloseBtn.addEventListener('click', () => this.closeProjectsList());
    this.listDrawer.addEventListener('click', (e) => {
      if (e.target === this.listDrawer) this.closeProjectsList();
    });

    this.lightboxCloseBtn.addEventListener('click', () => this.closeLightbox());
    this.lightbox.addEventListener('click', (e) => {
      if (e.target === this.lightbox) this.closeLightbox();
    });
  }

  public hasOpenModal(): boolean {
    return !this.lightbox.hidden || !this.expandedModal.hidden || !this.listDrawer.hidden;
  }

  public handleEscape(): boolean {
    if (!this.lightbox.hidden) {
      this.closeLightbox();
      return true;
    }
    if (!this.expandedModal.hidden) {
      this.closeExpanded();
      return true;
    }
    if (!this.listDrawer.hidden) {
      this.closeProjectsList();
      return true;
    }
    return false;
  }

  public setActiveProject(project: ProjectItem | null): void {
    this.activeProject = project;
    this.renderProjectsList();
  }

  public openProjectsList(): void {
    this.renderProjectsList();
    this.listDrawer.hidden = false;
  }

  public closeProjectsList(): void {
    this.listDrawer.hidden = true;
  }

  public openProjectFromHash(): void {
    const hash = window.location.hash;
    if (!hash.startsWith('#project/')) return;
    const slug = hash.replace('#project/', '').trim();
    // 分享链接只在这一刻生效：读完就把地址栏还原，不然之后每次打开网站都会自动弹出这个项目
    this.stripProjectHash();
    const project = getProjectById(slug);
    if (project) {
      this.openExpanded(project);
    }
  }

  private stripProjectHash(): void {
    if (!window.location.hash.startsWith('#project/')) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  public openExpanded(project: ProjectItem): void {
    this.expandedProject = project;
    this.expandedTitle.textContent = project.title;
    this.expandedMeta.textContent = `${project.period} · ${project.role}`;

    const link = safeUrl(project.linkUrl);
    const linkHtml = link
      ? `<p class="expanded-link"><a href="${esc(link)}" target="_blank" rel="noopener noreferrer">打开项目链接 ↗</a></p>`
      : '';

    if (project.pages.length === 0) {
      this.expandedBody.innerHTML = `
        <div class="expanded-intro">
          <p>${esc(project.summary)}</p>
          ${linkHtml}
        </div>
      `;
    } else {
      const pagesHtml = project.pages
        .map(
          (p) => `
          <figure class="expanded-figure">
            <img src="${esc(p.image)}" alt="${esc(p.caption ?? project.title)}" loading="lazy" data-lightbox-src="${esc(p.image)}" data-lightbox-caption="${esc(p.caption ?? '')}" />
            <figcaption>${esc(p.caption ?? '')}</figcaption>
          </figure>
        `
        )
        .join('');

      this.expandedBody.innerHTML = `
        <div class="expanded-intro">
          <p>${esc(project.summary)}</p>
          ${linkHtml}
        </div>
        <div class="expanded-gallery">${pagesHtml}</div>
      `;

      this.expandedBody.querySelectorAll<HTMLImageElement>('[data-lightbox-src]').forEach((img) => {
        img.addEventListener('click', () => {
          this.openLightbox(img.dataset.lightboxSrc!, img.dataset.lightboxCaption ?? '');
        });
      });
    }

    this.expandedBody.scrollTop = 0;
    this.expandedModal.hidden = false;
  }

  public closeExpanded(): void {
    this.expandedModal.hidden = true;
    this.expandedProject = null;
    this.stripProjectHash();
  }

  public openLightbox(src: string, caption: string): void {
    this.lightboxImg.src = src;
    this.lightboxCaption.textContent = caption;
    this.lightbox.hidden = false;
  }

  public closeLightbox(): void {
    this.lightbox.hidden = true;
  }

  private renderProjectsList(): void {
    this.listContainer.innerHTML = getProjects().map((p) => {
      const isCurrent = this.activeProject?.id === p.id;
      return `
        <article class="project-card ${isCurrent ? 'is-active' : ''}">
          <div class="project-card-head">
            <span class="project-badge" style="background:${esc(p.accentColor)}">${esc(p.shortTitle)}</span>
            ${isCurrent ? '<span class="project-in-slot">已在电脑槽内</span>' : ''}
          </div>
          <h3>${esc(p.title)}</h3>
          <p class="project-card-meta">${esc(p.period)} · ${esc(p.role)}${p.pages.length ? ` · 共 ${p.pages.length} 页` : ''}</p>
          <p class="project-card-summary">${esc(p.summary)}</p>
          <div class="project-card-actions">
            <button type="button" class="btn-primary" data-insert-project="${esc(p.id)}">插带到电脑查看</button>
            <button type="button" class="btn-secondary" data-read-project="${esc(p.id)}">直接展开阅读</button>
          </div>
        </article>
      `;
    }).join('');

    this.listContainer.querySelectorAll<HTMLButtonElement>('[data-insert-project]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.insertProject;
        if (!id) return;
        this.closeProjectsList();
        this.callbacks.onSelectTape(id);
      });
    });

    this.listContainer.querySelectorAll<HTMLButtonElement>('[data-read-project]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.readProject;
        if (!id) return;
        const proj = getProjectById(id);
        if (proj) {
          this.closeProjectsList();
          this.openExpanded(proj);
        }
      });
    });
  }
}
