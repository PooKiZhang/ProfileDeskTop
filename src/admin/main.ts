import './admin.css';
import { api, ApiError } from './api';
import { inkOn, loadImage, mix } from '../config/art';
import { getDefaultSiteProfile } from '../config/catalog';
import { paintFloppyFace } from '../config/floppyArt';
import { openImageCropper } from './imageCropper';
import { extractAudioMetadata } from './audioMeta';
import { renderPdfToWebpFiles } from './pdfToWebp';
import { paintTapeLabel, tapeFromRemote, type TapeSpec } from '../config/tapeArt';
import {
  CATALOG_LIMITS,
  type DesktopFileKind,
  type DesktopNode,
  type ProjectChallenge,
  type ProjectGalleryItem,
  type ProjectMetric,
  type RemoteAmbientTrack,
  type RemoteFloppy,
  type RemotePhotoItem,
  type RemoteResume,
  type RemoteTape,
  type SiteProfile,
  type UploadKind,
} from '../types/catalog';

/**
 * 书桌后台：左侧导航 + 右侧配置工作区
 *   - 桌面文件：管理 3D 麦金塔电脑桌面上的文件夹、图片、PDF、音乐、视频与文本
 *   - 软盘项目：管理桌面软盘封面 + 项目图文
 *   - 磁带音乐：管理桌面磁带封面 + MP3
 *   - 背景音乐：多轨环境音上传、独立调音量与实时混音试听
 *   - 照片墙：上传 3:4 裁切拍立得照片，钉在 3D 软木板上（最多 10 张）
 *   - 个人简历：上传档案袋 A4 PDF
 *   - 账号安全：修改管理员密码
 */

type Tab = 'desktop' | 'floppies' | 'tapes' | 'ambient' | 'photoWall' | 'profile' | 'resume' | 'password';
type Kind = 'tape' | 'floppy';

interface TapeDraft {
  title: string;
  coverUrl: string | null;
  audioUrl: string | null;
  accentColor: string;
  published: boolean;
}

interface FloppyDraft {
  title: string;
  shortTitle: string;
  period: string;
  role: string;
  summary: string;
  accentColor: string;
  coverUrl: string | null;
  coverFit: 'cover' | 'contain';
  linkUrl: string;
  linkLabel: string;
  highlight: string;
  tagsText: string;
  background: string;
  problem: string;
  metrics: ProjectMetric[];
  gallery: ProjectGalleryItem[];
  challenges: ProjectChallenge[];
  published: boolean;
}

interface DesktopDraft {
  parentId: string | null;
  name: string;
  kind: DesktopFileKind;
  fileUrl: string | null;
  pages?: string[];
  fileName: string | null;
  fileSize: number;
  textContent: string;
  published: boolean;
}

type Draft =
  | { kind: 'tape'; id: string | null; data: TapeDraft }
  | { kind: 'floppy'; id: string | null; data: FloppyDraft }
  | { kind: 'desktop'; id: string | null; data: DesktopDraft };

const root = document.getElementById('admin-root') as HTMLElement;

const state = {
  ready: false,
  authed: false,
  tab: 'desktop' as Tab,
  currentFolderId: null as string | null,
  tapes: [] as RemoteTape[],
  floppies: [] as RemoteFloppy[],
  ambientTracks: [] as RemoteAmbientTrack[],
  ambientPreviewing: false,
  ambientDirtyIds: new Set<string>(),
  photoWall: [] as RemotePhotoItem[],
  resume: null as RemoteResume | null,
  desktopFiles: [] as DesktopNode[],
  profile: getDefaultSiteProfile() as SiteProfile,
  draft: null as Draft | null,
  uploading: '',
  message: null as { text: string; tone: 'ok' | 'error' } | null,
};

// ———————————————————— 小工具 ————————————————————

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const errText = (err: unknown): string => (err instanceof Error ? err.message : '出了点问题');

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function desktopKindLabel(kind: DesktopFileKind): string {
  if (kind === 'folder') return '文件夹';
  if (kind === 'image') return '图片';
  if (kind === 'pdf') return 'PDF';
  if (kind === 'audio') return '音乐';
  if (kind === 'video') return '视频';
  return '文本';
}

function desktopBadgeCode(kind: DesktopFileKind): string {
  if (kind === 'folder') return 'DIR';
  if (kind === 'pdf') return 'PDF';
  if (kind === 'audio') return 'MP3';
  if (kind === 'video') return 'MP4';
  if (kind === 'text') return 'TXT';
  return 'IMG';
}

let messageTimer = 0;
function showMessage(text: string, tone: 'ok' | 'error'): void {
  state.message = { text, tone };
  const bar = document.getElementById('adm-toast');
  if (bar) {
    bar.textContent = text;
    bar.className = `adm-toast is-${tone}`;
  }
  window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(() => {
    state.message = null;
    const el = document.getElementById('adm-toast');
    if (el) el.className = 'adm-toast';
  }, 3200);
}

function handleAuthError(err: unknown): boolean {
  if (err instanceof ApiError && err.status === 401) {
    state.authed = false;
    state.draft = null;
    render();
    return true;
  }
  return false;
}

const coverCache = new Map<string, Promise<HTMLImageElement | null>>();
function getCover(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  let hit = coverCache.get(url);
  if (!hit) {
    hit = loadImage(url);
    coverCache.set(url, hit);
  }
  return hit;
}

async function prepareImage(file: File, maxEdge: number): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    if (!img) throw new Error(`「${file.name}」读不出来，换一张图试试`);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    // 已经足够小且无需缩放的图片直接保留；其余统一转 WebP，避免大图 PNG 拖慢前台。
    if (w <= maxEdge && h <= maxEdge && file.size <= 300 * 1024) return file;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.84));
    if (!blob) throw new Error(`「${file.name}」压缩失败，请换一张图片重试`);
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'image'}.webp`, { type: 'image/webp' });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const listOf = (kind: Kind): Array<RemoteTape | RemoteFloppy> => (kind === 'tape' ? state.tapes : state.floppies);
const findItem = (kind: Kind, id: string | null) => listOf(kind).find((x) => x.id === id) ?? null;
const isEditing = (kind: Draft['kind'], id: string): boolean => state.draft?.kind === kind && state.draft.id === id;

function findDesktopNode(id: string | null): DesktopNode | null {
  if (!id) return null;
  return state.desktopFiles.find((x) => x.id === id) ?? null;
}

function currentDesktopItems(): DesktopNode[] {
  return state.desktopFiles.filter((d) => (d.parentId || null) === state.currentFolderId);
}

function desktopBreadcrumbs(): DesktopNode[] {
  const chain: DesktopNode[] = [];
  let cur = state.currentFolderId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const hit = findDesktopNode(cur);
    if (!hit) break;
    chain.unshift(hit);
    cur = hit.parentId || null;
  }
  return chain;
}

function isDescendantDesktopFolder(candidateId: string, rootId: string | null): boolean {
  if (!rootId) return false;
  let cur: string | null = candidateId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (cur === rootId) return true;
    seen.add(cur);
    cur = findDesktopNode(cur)?.parentId ?? null;
  }
  return false;
}

function draftTapeSpec(draft: TapeDraft): TapeSpec {
  const bg = draft.accentColor || '#e2622b';
  return {
    id: 'draft',
    title: draft.title || '磁带标题',
    shell: 0xdce2e8,
    shellStyle: 'clear',
    bg,
    accent: mix(bg, '#ffffff', 0.45),
    ink: inkOn(bg),
  };
}

// ———————————————————— 画面 ————————————————————

function render(): void {
  if (!state.ready) {
    root.innerHTML = '<div class="adm-boot">正在连接后台…</div>';
    return;
  }
  if (!state.authed) {
    root.innerHTML = `
      <div class="adm-login">
        <form class="adm-card adm-login-card" data-form="login">
          <h1>书桌后台</h1>
          <p class="adm-muted">管理桌面文件、软盘项目、磁带音乐与简历 PDF。</p>
          <label class="adm-field">
            <span>管理员密码</span>
            <input type="password" name="password" autocomplete="current-password" required autofocus />
          </label>
          <button type="submit" class="adm-btn primary wide">登录</button>
          <p class="adm-hint">密码在 <code>data/admin-password.txt</code>，或由环境变量 ADMIN_PASSWORD 指定。</p>
        </form>
      </div>
      <div id="adm-toast" class="adm-toast"></div>
    `;
    return;
  }

  // 如果当前所在文件夹被删了，自动退回根目录
  if (state.currentFolderId && !findDesktopNode(state.currentFolderId)) {
    state.currentFolderId = null;
  }

  const navItems: Array<{ tab: Tab; icon: string; label: string; badge: string }> = [
    { tab: 'desktop', icon: '🖥️', label: '桌面文件', badge: String(state.desktopFiles.length) },
    { tab: 'floppies', icon: '💾', label: '软盘项目', badge: `${state.floppies.length}/${CATALOG_LIMITS.floppies}` },
    { tab: 'tapes', icon: '📼', label: '磁带音乐', badge: `${state.tapes.length}/${CATALOG_LIMITS.tapes}` },
    {
      tab: 'ambient',
      icon: '🎧',
      label: '背景音乐',
      badge: `${state.ambientTracks.length}/${CATALOG_LIMITS.ambientTracks}`,
    },
    {
      tab: 'photoWall',
      icon: '📷',
      label: '照片墙',
      badge: `${state.photoWall.length}/${CATALOG_LIMITS.photoWall}`,
    },
    { tab: 'profile', icon: '👤', label: '关于与经历', badge: `${state.profile.jobs.length}段` },
    { tab: 'resume', icon: '📄', label: '个人简历', badge: state.resume ? 'PDF' : '未传' },
    { tab: 'password', icon: '🔐', label: '账号安全', badge: '' },
  ];

  const hasEditor = state.tab === 'desktop' || state.tab === 'floppies' || state.tab === 'tapes';

  root.innerHTML = `
    <div class="adm-shell">
      <aside class="adm-sidebar">
        <div class="adm-sidebar-top">
          <div class="adm-brand-block">
            <div class="adm-brand">书桌后台</div>
            <div class="adm-brand-sub">三楼窗前的书桌 · 内容台</div>
          </div>
          <nav class="adm-nav" aria-label="后台菜单">
            ${navItems
              .map(
                (item) => `
              <button type="button" class="adm-nav-item ${state.tab === item.tab ? 'is-active' : ''}" data-act="tab" data-tab="${item.tab}">
                <span class="adm-nav-left">
                  <span class="adm-nav-icon" aria-hidden="true">${item.icon}</span>
                  <span>${item.label}</span>
                </span>
                ${item.badge ? `<span class="adm-nav-badge">${item.badge}</span>` : ''}
              </button>`
              )
              .join('')}
          </nav>
        </div>
        <div class="adm-sidebar-foot">
          <a class="adm-btn wide" href="/" target="_blank" rel="noopener">打开前台书桌 ↗</a>
          <button type="button" class="adm-btn ghost wide" data-act="logout">退出登录</button>
        </div>
      </aside>

      <main class="adm-workspace">
        <div class="adm-main ${hasEditor ? '' : 'single'}">
          <section class="adm-lists">
            ${mainTabHtml()}
          </section>
          ${hasEditor ? `<aside class="adm-editor" id="adm-editor">${editorHtml()}</aside>` : ''}
        </div>
      </main>
    </div>
    <div id="adm-toast" class="adm-toast"></div>
  `;
  drawThumbs();
  drawPreview();
  if (state.message) {
    const bar = document.getElementById('adm-toast');
    if (bar) {
      bar.textContent = state.message.text;
      bar.className = `adm-toast is-${state.message.tone}`;
    }
  }
}

function mainTabHtml(): string {
  switch (state.tab) {
    case 'desktop':
      return desktopFilesSectionHtml();
    case 'floppies':
      return floppyListHtml();
    case 'tapes':
      return tapeListHtml();
    case 'ambient':
      return ambientSectionHtml();
    case 'photoWall':
      return photoWallSectionHtml();
    case 'profile':
      return profileFormHtml();
    case 'resume':
      return resumeSectionHtml();
    case 'password':
      return passwordFormHtml();
  }
}

function photoWallSectionHtml(): string {
  const photos = state.photoWall;
  const full = photos.length >= CATALOG_LIMITS.photoWall;
  const cards = photos
    .map(
      (ph, idx) => `
      <li class="adm-photo-card">
        <div class="adm-polaroid-preview">
          <img src="${esc(ph.imageUrl)}" alt="${esc(ph.caption || `照片 ${idx + 1}`)}" loading="lazy" />
          <div class="adm-polaroid-cap">${esc(ph.caption || `#${String(idx + 1).padStart(2, '0')}`)}</div>
        </div>
        <input
          type="text"
          value="${esc(ph.caption)}"
          maxlength="40"
          placeholder="拍立得底部配文（可选，回车或失焦保存）"
          data-photo-caption="${ph.id}"
        />
        <div class="adm-photo-actions">
          <div>
            <button type="button" class="adm-icon" data-act="photo-up" data-id="${ph.id}" ${idx === 0 ? 'disabled' : ''} title="前移">←</button>
            <button type="button" class="adm-icon" data-act="photo-down" data-id="${ph.id}" ${idx === photos.length - 1 ? 'disabled' : ''} title="后移">→</button>
          </div>
          <button type="button" class="adm-chip danger" data-act="photo-del" data-id="${ph.id}">删除</button>
        </div>
      </li>
    `
    )
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>软木板照片墙 <span class="adm-count">${photos.length} / ${CATALOG_LIMITS.photoWall}</span></h2>
        <div class="adm-head-actions">
          <label class="adm-btn primary ${full ? 'is-disabled' : ''}">
            + 上传照片 (3:4 裁切)
            <input type="file" accept="image/*" data-upload="photo-wall" ${full ? 'disabled' : ''} hidden />
          </label>
        </div>
      </div>
      <p class="adm-muted">上传照片后可自由拖动与缩放进行 3:4 比例裁切并自动轻量化压缩（600×800）；前台 3D 书桌上方的软木板会用拍立得相纸 + 图钉的方式展示，最多 ${CATALOG_LIMITS.photoWall} 张。</p>
      ${state.uploading ? `<p class="adm-uploading">${esc(state.uploading)}</p>` : ''}
      <ul class="adm-photo-grid">
        ${cards || '<li class="adm-empty" style="grid-column:1/-1">照片墙还没有照片。点击右上角「+ 上传照片 (3:4 裁切)」添加第一张拍立得吧。</li>'}
      </ul>
    </div>
  `;
}

function ambientSectionHtml(): string {
  const tracks = state.ambientTracks;
  const enabledCount = tracks.filter((t) => t.enabled && t.audioUrl).length;
  const dirtyCount = state.ambientDirtyIds.size;
  const full = tracks.length >= CATALOG_LIMITS.ambientTracks;

  const rows = tracks
    .map((t) => {
      const pct = Math.round(Math.max(0, Math.min(1, t.volume)) * 100);
      return `
        <li class="adm-ambient-row ${t.enabled ? '' : 'is-disabled'}" data-ambient-row="${t.id}">
          <label class="adm-check" style="margin:0" title="启用/停用该音轨">
            <input type="checkbox" data-ambient-enabled="${t.id}" ${t.enabled ? 'checked' : ''} />
          </label>
          <input type="text" value="${esc(t.title)}" maxlength="60" placeholder="音轨名称" data-ambient-title="${t.id}" />
          <input
            type="range"
            class="adm-ambient-slider"
            min="0"
            max="100"
            step="1"
            value="${pct}"
            aria-label="${esc(t.title)} 音量"
            data-ambient-vol="${t.id}"
          />
          <span class="adm-ambient-vol" data-ambient-vol-label="${t.id}">${pct}%</span>
          <button type="button" class="adm-chip danger" data-act="ambient-del" data-id="${t.id}">删除</button>
        </li>
      `;
    })
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>背景音乐（多轨混音） <span class="adm-count">${tracks.length} / ${CATALOG_LIMITS.ambientTracks}</span></h2>
        <div class="adm-head-actions">
          <label class="adm-btn primary ${full ? 'is-disabled' : ''}">
            + 上传音轨
            <input type="file" accept="audio/*" multiple data-upload="ambient" ${full ? 'disabled' : ''} hidden />
          </label>
        </div>
      </div>
      <p class="adm-muted">可上传多条环境音轨（雨声、风声、底噪、轻音乐等），独立调节音量并实时试听叠加效果；前台播放磁带时会自动平滑压低背景音乐。</p>
      ${state.uploading ? `<p class="adm-uploading">${esc(state.uploading)}</p>` : ''}

      <div class="adm-ambient-bar">
        <button
          type="button"
          class="adm-btn ${state.ambientPreviewing ? 'primary' : ''}"
          data-act="ambient-preview-toggle"
          ${enabledCount === 0 ? 'disabled' : ''}
        >
          ${state.ambientPreviewing ? '⏹ 停止试听' : '▶ 试听总体效果'}
        </button>
        <button
          type="button"
          class="adm-btn ${dirtyCount > 0 ? 'primary' : ''}"
          data-act="ambient-save-all"
          ${dirtyCount === 0 ? 'disabled' : ''}
        >
          ${dirtyCount > 0 ? `保存混音设置 (${dirtyCount})` : '已全部保存'}
        </button>
        <span class="adm-ambient-status ${state.ambientPreviewing ? 'is-live' : ''}">
          ${
            state.ambientPreviewing
              ? `● 正在实时混音试听（${enabledCount} 条已启用音轨，拖滑块可实时听变化）`
              : enabledCount > 0
                ? `已启用 ${enabledCount} / ${tracks.length} 条音轨`
                : '暂未启用任何音轨'
          }
        </span>
      </div>

      <ul class="adm-ambient-list">
        ${rows || '<li class="adm-empty">还没有背景音乐音轨。点击右上角「+ 上传音轨」添加（支持一次多选 MP3 / WAV / M4A / OGG / FLAC）。</li>'}
      </ul>
    </div>
  `;
}

function profileFormHtml(): string {
  const p = state.profile;
  const linksHtml = p.links
    .map(
      (l, i) => `
      <div class="adm-skill-row" style="grid-template-columns: 120px minmax(0,1fr) 26px;">
        <input data-prof-link="label" data-index="${i}" value="${esc(l.label)}" placeholder="名称(如 GitHub)" />
        <input data-prof-link="url" data-index="${i}" value="${esc(l.url)}" placeholder="https://…" />
        <button type="button" class="adm-icon danger" data-act="prof-link-del" data-index="${i}" title="删除">×</button>
      </div>`
    )
    .join('');

  const jobsHtml = p.jobs
    .map(
      (j, i) => `
      <div class="adm-block">
        <div class="adm-block-head">
          <span class="adm-block-no">工作经历 #${i + 1}</span>
          <div class="adm-item-actions">
            <button type="button" class="adm-icon" data-act="prof-job-up" data-index="${i}" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="adm-icon" data-act="prof-job-down" data-index="${i}" ${i === p.jobs.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="adm-icon danger" data-act="prof-job-del" data-index="${i}">×</button>
          </div>
        </div>
        <div class="adm-grid-2">
          <label class="adm-field"><span>公司名称</span><input data-prof-job="company" data-index="${i}" value="${esc(j.company)}" placeholder="如：北京牛客科技" /></label>
          <label class="adm-field"><span>时间区间</span><input data-prof-job="period" data-index="${i}" value="${esc(j.period)}" placeholder="如：2022.04 – 2023.06" /></label>
        </div>
        <label class="adm-field"><span>担任角色</span><input data-prof-job="role" data-index="${i}" value="${esc(j.role)}" placeholder="如：AI 产品经理 / 交互设计" /></label>
        <label class="adm-field">
          <span>核心业绩（每行一条）</span>
          <textarea data-prof-job="bullets" data-index="${i}" rows="3" placeholder="每行写一条成果…">${esc(j.bullets.join('\n'))}</textarea>
        </label>
      </div>`
    )
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>关于与工作经历 <span class="adm-count">同步到 Site 浏览页与 3D 个人介绍</span></h2>
      </div>
      <form class="adm-card adm-form" data-form="profile" style="margin-top: 12px;">
        <div class="adm-field">
          <span>个人照片（展示在前台「关于我」profile.pict 复古窗口中）</span>
          <div style="display:flex;align-items:center;gap:16px;margin-top:6px;">
            <div style="width:92px;height:92px;border-radius:10px;overflow:hidden;border:1px solid rgba(255,255,255,0.14);background:#171d1d;display:grid;place-items:center;flex-shrink:0;">
              ${
                p.avatarUrl
                  ? `<img src="${esc(p.avatarUrl)}" alt="个人照片" style="width:100%;height:100%;object-fit:cover;display:block;" />`
                  : `<span style="font-size:28px;font-weight:700;color:#8fa6a2;">${esc((p.name || '张').slice(0, 1))}</span>`
              }
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;">
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <label class="adm-btn" style="cursor:pointer;">
                  ${p.avatarUrl ? '更换个人照片' : '上传个人照片'}
                  <input type="file" accept="image/*" data-upload="profile-avatar" hidden />
                </label>
                ${
                  p.avatarUrl
                    ? `<button type="button" class="adm-btn ghost" data-act="prof-avatar-clear">移除照片</button>`
                    : ''
                }
              </div>
              <span class="adm-hint">支持 JPG / PNG / WebP，建议上传 1:1 方形或半身人像；上传后记得点底部「保存关于与经历」。</span>
            </div>
          </div>
        </div>
        <div class="adm-grid-2">
          <label class="adm-field"><span>姓名</span><input data-prof="name" value="${esc(p.name)}" maxlength="40" required /></label>
          <label class="adm-field"><span>职位头衔</span><input data-prof="role" value="${esc(p.role)}" maxlength="80" placeholder="如：AI 产品经理 · 交互设计出身" /></label>
          <label class="adm-field"><span>求职状态标语</span><input data-prof="status" value="${esc(p.status)}" maxlength="80" placeholder="如：正在寻找 AI 产品经理机会 · 北京" /></label>
          <label class="adm-field"><span>所在城市</span><input data-prof="city" value="${esc(p.city)}" maxlength="30" /></label>
        </div>

        <label class="adm-field">
          <span>关于我（个人简介）</span>
          <textarea data-prof="intro" rows="4" maxlength="1000" placeholder="展示在首页与关于我模块…">${esc(p.intro)}</textarea>
        </label>

        <label class="adm-field">
          <span>核心技能标签（用逗号或顿号分隔）</span>
          <input data-prof="skills" value="${esc(p.skills.join('、'))}" placeholder="AI 产品设计、交互架构、B端 SaaS、0→1 落地" />
        </label>

        <div class="adm-grid-2">
          <label class="adm-field"><span>邮箱</span><input data-prof="email" value="${esc(p.email)}" placeholder="name@example.com" /></label>
          <label class="adm-field"><span>微信号</span><input data-prof="wechat" value="${esc(p.wechat)}" placeholder="可选" /></label>
          <label class="adm-field"><span>手机号</span><input data-prof="phone" value="${esc(p.phone)}" placeholder="可选" /></label>
        </div>

        <div class="adm-field">
          <div class="adm-section-head">
            <span>外部链接（GitHub / 作品集 / 社媒）</span>
            <button type="button" class="adm-btn small" data-act="prof-link-add">+ 添加链接</button>
          </div>
          <div class="adm-skills">${linksHtml || '<span class="adm-hint">暂无外部链接</span>'}</div>
        </div>

        <div class="adm-field">
          <div class="adm-section-head">
            <span>工作经历（${p.jobs.length} 段）</span>
            <button type="button" class="adm-btn small" data-act="prof-job-add">+ 添加工作经历</button>
          </div>
          <div style="display:grid;gap:10px;">${jobsHtml}</div>
        </div>

        <div class="adm-form-actions">
          <button type="submit" class="adm-btn primary">保存关于与经历</button>
        </div>
      </form>
    </div>
  `;
}

function desktopFilesSectionHtml(): string {
  const items = currentDesktopItems();
  const crumbs = desktopBreadcrumbs();
  const curFolder = findDesktopNode(state.currentFolderId);
  const full = state.desktopFiles.length >= CATALOG_LIMITS.desktopFiles;

  const rows = items
    .map((item, i) => {
      const thumb =
        item.kind === 'image' && item.fileUrl
          ? `<div class="adm-df-badge"><img src="${esc(item.fileUrl)}" alt="${esc(item.name)}" loading="lazy" /></div>`
          : `<div class="adm-df-badge kind-${item.kind}">${desktopBadgeCode(item.kind)}</div>`;

      const childCount =
        item.kind === 'folder' ? state.desktopFiles.filter((d) => d.parentId === item.id).length : 0;
      const meta =
        item.kind === 'folder'
          ? `文件夹 · ${childCount} 项`
          : item.kind === 'text'
            ? `文本笔记 · ${item.textContent.length} 字`
            : `${desktopKindLabel(item.kind)}${item.fileSize ? ` · ${formatBytes(item.fileSize)}` : ''}${item.fileName ? ` · ${esc(item.fileName)}` : ''}`;

      return `
      <li class="adm-item ${isEditing('desktop', item.id) ? 'is-active' : ''}" draggable="true" data-df-id="${item.id}" data-df-kind="${item.kind}">
        ${thumb}
        <div class="adm-item-main">
          <div class="adm-item-title">${esc(item.name)}</div>
          <div class="adm-item-meta">${meta}</div>
        </div>
        <div class="adm-item-actions">
          ${
            item.kind === 'folder'
              ? `<button type="button" class="adm-btn small primary" data-act="df-open" data-id="${item.id}">进入</button>`
              : item.kind === 'pdf' && item.fileUrl && !(item.pages && item.pages.length > 0)
                ? `<button type="button" class="adm-btn small primary" data-act="df-convert-pdf" data-id="${item.id}">转 WebP 省空间</button>`
                : item.kind === 'pdf' && item.pages && item.pages.length > 0
                  ? `<a class="adm-chip on" href="${esc(item.pages[0])}" target="_blank" rel="noopener">WebP · ${item.pages.length}页</a>`
                  : item.fileUrl
                    ? `<a class="adm-chip" href="${esc(item.fileUrl)}" target="_blank" rel="noopener">预览</a>`
                    : ''
          }
          <button type="button" class="adm-chip ${item.published ? 'on' : ''}" data-act="df-toggle" data-id="${item.id}">${item.published ? '显示' : '隐藏'}</button>
          <button type="button" class="adm-icon" data-act="df-up" data-id="${item.id}" ${i === 0 ? 'disabled' : ''} title="上移">↑</button>
          <button type="button" class="adm-icon" data-act="df-down" data-id="${item.id}" ${i === items.length - 1 ? 'disabled' : ''} title="下移">↓</button>
          <button type="button" class="adm-btn small" data-act="df-edit" data-id="${item.id}">编辑</button>
          <button type="button" class="adm-btn small danger" data-act="df-delete" data-id="${item.id}">删除</button>
        </div>
      </li>`;
    })
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>桌面文件配置 <span class="adm-count">${state.desktopFiles.length} / ${CATALOG_LIMITS.desktopFiles}</span></h2>
        <div class="adm-item-actions">
          <button type="button" class="adm-btn" data-act="df-new-folder" ${full ? 'disabled' : ''}>+ 新建文件夹</button>
          <button type="button" class="adm-btn" data-act="df-new-text" ${full ? 'disabled' : ''}>+ 新建文本</button>
          <label class="adm-btn primary ${full ? 'disabled' : ''}">
            + 上传文件
            <input
              type="file"
              accept="image/*,.pdf,application/pdf,audio/*,.mp3,.m4a,.wav,.ogg,.flac,video/*,.mp4,.mov,.webm"
              multiple
              data-upload="desktop"
              hidden
            />
          </label>
        </div>
      </div>
      <p class="adm-muted">
        在这里配置的文件夹和文件，会同步显示到 3D 麦金塔桌面与对应文件夹中。支持直接拖拽文件放进文件夹、拖到上方路径移出、拖拽排序，也支持本地拖入图片/PDF/音乐/视频上传。
      </p>

      <div class="adm-breadcrumb">
        <div class="adm-crumbs">
          <button type="button" class="adm-crumb ${state.currentFolderId === null ? 'is-current' : ''}" data-act="df-goto" data-id="" data-drop-folder="">
            🖥️ 桌面根目录
          </button>
          ${crumbs
            .map(
              (c, idx) => `
            <span class="adm-crumb-sep">/</span>
            <button type="button" class="adm-crumb ${idx === crumbs.length - 1 ? 'is-current' : ''}" data-act="df-goto" data-id="${c.id}" data-drop-folder="${c.id}">
              📁 ${esc(c.name)}
            </button>`
            )
            .join('')}
        </div>
        ${
          curFolder
            ? `<button type="button" class="adm-btn small" data-act="df-goto" data-id="${esc(curFolder.parentId ?? '')}">↑ 返回上一级</button>`
            : ''
        }
      </div>

      ${state.uploading ? `<div class="adm-uploading">${esc(state.uploading)}</div>` : ''}

      <div class="adm-dropzone" data-dropzone="desktop">
        <div>
          <strong>把文件拖到这里上传到「${esc(curFolder?.name ?? '桌面根目录')}」</strong>
          <div class="adm-hint">自动识别图片 / PDF / 音乐 / 视频，单个文件最大 200 MB</div>
        </div>
        <label class="adm-btn small">
          选择本地文件…
          <input
            type="file"
            accept="image/*,.pdf,application/pdf,audio/*,.mp3,.m4a,.wav,.ogg,.flac,video/*,.mp4,.mov,.webm"
            multiple
            data-upload="desktop"
            hidden
          />
        </label>
      </div>

      <ul class="adm-list">
        ${
          rows ||
          `<li class="adm-empty">${
            curFolder ? `「${esc(curFolder.name)}」里还没有文件，点右上角新建或上传即可。` : '桌面上还没有自定义文件。点「+ 新建文件夹」或「+ 上传文件」即可同步到麦金塔桌面。'
          }</li>`
        }
      </ul>
    </div>
  `;
}

function resumeSectionHtml(): string {
  const pdf = state.resume;
  const busy = state.uploading.includes('简历');
  const pageCount = pdf?.pages?.length ?? 0;
  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>个人简历 <span class="adm-count">档案袋 A4</span></h2>
        ${
          pdf
            ? `<label class="adm-btn">换一份 PDF<input type="file" accept="application/pdf,.pdf" data-upload="pdf" hidden /></label>`
            : `<label class="adm-btn primary">上传 PDF<input type="file" accept="application/pdf,.pdf" data-upload="pdf" hidden /></label>`
        }
      </div>
      <p class="adm-muted">上传 PDF 后自动转为 1240×1754 高清 WebP 页图供 3D 档案袋秒开，原 PDF 仅在访客点击「下载简历」时使用。</p>
      ${
        busy
          ? `<div class="adm-uploading">${esc(state.uploading)}</div>`
          : pdf
            ? `<ul class="adm-list">
        <li class="adm-item is-active">
          <div class="adm-item-main">
            <div class="adm-item-title">${esc(pdf.fileName)}</div>
            <div class="adm-item-meta">${
              pageCount > 0
                ? `已生成 ${pageCount} 页 WebP 极速预览 · 前台免加载 pdf.js`
                : '尚未生成 WebP 预览图（点右侧一键转换可提速 10 倍+）'
            }</div>
          </div>
          <div class="adm-item-actions">
            ${
              pageCount === 0
                ? '<button type="button" class="adm-btn small primary" data-act="convert-resume">一键转 WebP</button>'
                : '<button type="button" class="adm-btn small" data-act="convert-resume">重新生成 WebP</button>'
            }
            <a class="adm-chip" href="${esc(pdf.pdfUrl)}" target="_blank" rel="noopener">查看 PDF</a>
            <button type="button" class="adm-btn small danger" data-act="delete-resume">删除</button>
          </div>
        </li>
      </ul>`
            : `<ul class="adm-list"><li class="adm-item">
        <div class="adm-item-main">
          <div class="adm-item-title">还没有 PDF</div>
          <div class="adm-item-meta">前台先用内置那份文字排版兜底</div>
        </div>
      </li></ul>`
      }
    </div>
  `;
}

function itemActions(kind: Kind, id: string, index: number, total: number, published: boolean): string {
  return `
    <div class="adm-item-actions">
      <button type="button" class="adm-chip ${published ? 'on' : ''}" data-act="toggle" data-kind="${kind}" data-id="${id}" title="切换显示 / 隐藏">${published ? '显示' : '隐藏'}</button>
      <button type="button" class="adm-icon" data-act="up" data-kind="${kind}" data-id="${id}" ${index === 0 ? 'disabled' : ''} title="上移">↑</button>
      <button type="button" class="adm-icon" data-act="down" data-kind="${kind}" data-id="${id}" ${index === total - 1 ? 'disabled' : ''} title="下移">↓</button>
      <button type="button" class="adm-btn small" data-act="edit" data-kind="${kind}" data-id="${id}">编辑</button>
      <button type="button" class="adm-btn small danger" data-act="delete" data-kind="${kind}" data-id="${id}">删除</button>
    </div>
  `;
}

function tapeListHtml(): string {
  const rows = state.tapes
    .map(
      (t, i) => `
      <li class="adm-item ${isEditing('tape', t.id) ? 'is-active' : ''}">
        <canvas class="adm-thumb wide" data-thumb="tape" data-id="${t.id}" width="264" height="114"></canvas>
        <div class="adm-item-main">
          <div class="adm-item-title">${esc(t.title)}</div>
          <div class="adm-item-meta">${t.coverUrl ? '有封面' : '无封面'} · ${t.audioUrl ? '有 MP3' : '无音频'} · 第 ${i + 1} 盘</div>
        </div>
        ${itemActions('tape', t.id, i, state.tapes.length, t.published)}
      </li>`
    )
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>磁带音乐 <span class="adm-count">${state.tapes.length} / ${CATALOG_LIMITS.tapes}</span></h2>
        <button type="button" class="adm-btn primary" data-act="new" data-kind="tape" ${state.tapes.length >= CATALOG_LIMITS.tapes ? 'disabled' : ''}>+ 新增磁带</button>
      </div>
      <p class="adm-muted">每盘一首歌：上传封面和 MP3。排在最前面的先放进磁带盒，每 5 盘一盒。</p>
      <ul class="adm-list">${rows || '<li class="adm-empty">还没有上传的磁带。前台会先放内置的 5 盘合成曲。</li>'}</ul>
    </div>
  `;
}

function floppyListHtml(): string {
  const rows = state.floppies
    .map(
      (f, i) => `
      <li class="adm-item ${isEditing('floppy', f.id) ? 'is-active' : ''}">
        <canvas class="adm-thumb" data-thumb="floppy" data-id="${f.id}" width="128" height="128"></canvas>
        <div class="adm-item-main">
          <div class="adm-item-title">${esc(f.title)}</div>
          <div class="adm-item-meta">${f.coverUrl ? '有封面' : '无封面'} · ${f.pages.length} 张图${f.linkUrl ? ' · 有链接' : ''} · 第 ${i + 1} 张</div>
        </div>
        ${itemActions('floppy', f.id, i, state.floppies.length, f.published)}
      </li>`
    )
    .join('');

  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>软盘项目 <span class="adm-count">${state.floppies.length} / ${CATALOG_LIMITS.floppies}</span></h2>
        <button type="button" class="adm-btn primary" data-act="new" data-kind="floppy" ${state.floppies.length >= CATALOG_LIMITS.floppies ? 'disabled' : ''}>+ 新增软盘</button>
      </div>
      <p class="adm-muted">每张软盘一个项目：上传软盘封面和项目图片。封面会作为真实软盘封面摆在桌面上，插进电脑后翻页看图。</p>
      <ul class="adm-list">${rows || '<li class="adm-empty">还没有软盘项目，点击右上角「+ 新增软盘」添加。</li>'}</ul>
    </div>
  `;
}

function editorHtml(): string {
  const d = state.draft;
  if (!d) {
    const tips =
      state.tab === 'desktop'
        ? `
          <li>点击「+ 新建文件夹」可在当前目录建立文件夹，支持多层嵌套。</li>
          <li>点击「+ 上传文件」或把文件拖进虚线框，支持图片 / PDF / 音乐 / 视频。</li>
          <li>保存后的所有文件会同步出现在 3D 麦金塔桌面上，点开即可浏览、播放或查看。</li>`
        : state.tab === 'tapes'
          ? `
          <li>点左侧任意一盘磁带编辑，或点右上角「+ 新增磁带」。</li>
          <li>封面会印在磁带标签上，MP3 会从磁带机里放出来。</li>`
          : `
          <li>点左侧任意一张软盘编辑，或点右上角「+ 新增软盘」。</li>
          <li>封面会作为真实 3D 软盘贴纸，插盘后会在麦金塔屏幕内打开项目内容。</li>`;

    return `
      <div class="adm-card adm-editor-empty">
        <h3>详情与编辑</h3>
        <p class="adm-muted">从左侧列表中选一项进行编辑，或新建内容。</p>
        <ul class="adm-tips">${tips}</ul>
      </div>
    `;
  }
  const uploading = state.uploading ? `<div class="adm-uploading">${esc(state.uploading)}</div>` : '';
  if (d.kind === 'desktop') return uploading + desktopFormHtml(d);
  return uploading + (d.kind === 'tape' ? tapeFormHtml(d) : floppyFormHtml(d));
}

function desktopFormHtml(draft: Extract<Draft, { kind: 'desktop' }>): string {
  const d = draft.data;
  const folders = state.desktopFiles.filter(
    (node) => node.kind === 'folder' && !isDescendantDesktopFolder(node.id, draft.id)
  );
  const parentOptions = [
    `<option value="" ${!d.parentId ? 'selected' : ''}>🖥️ 桌面根目录</option>`,
    ...folders.map(
      (f) => `<option value="${esc(f.id)}" ${d.parentId === f.id ? 'selected' : ''}>📁 ${esc(f.name)}</option>`
    ),
  ].join('');

  let previewHtml = '';
  if (d.kind === 'image' && d.fileUrl) {
    previewHtml = `<div class="adm-df-preview-box"><img src="${esc(d.fileUrl)}" alt="${esc(d.name)}" /></div>`;
  } else if (d.kind === 'audio' && d.fileUrl) {
    previewHtml = `<div class="adm-df-preview-box"><audio class="adm-audio" controls preload="metadata" src="${esc(d.fileUrl)}"></audio></div>`;
  } else if (d.kind === 'video' && d.fileUrl) {
    previewHtml = `<div class="adm-df-preview-box"><video controls preload="metadata" src="${esc(d.fileUrl)}"></video></div>`;
  } else if (d.kind === 'pdf' && d.fileUrl) {
    previewHtml = `<div class="adm-df-preview-box">
      <div class="adm-item-meta">PDF 文档：${esc(d.fileName || d.name)} ${d.fileSize ? `(${formatBytes(d.fileSize)})` : ''}</div>
      <a class="adm-btn small" href="${esc(d.fileUrl)}" target="_blank" rel="noopener">新窗口打开 PDF ↗</a>
    </div>`;
  }

  return `
    <form class="adm-card adm-form" data-form="desktop">
      <h3>${draft.id ? `编辑${desktopKindLabel(d.kind)}` : `新建${desktopKindLabel(d.kind)}`}</h3>
      <label class="adm-field">
        <span>名称（显示在麦金塔图标下方）</span>
        <input data-field="name" value="${esc(d.name)}" maxlength="80" placeholder="例如：设计作品集 / 演示视频.mp4" required />
      </label>

      <label class="adm-field">
        <span>所在位置</span>
        <select data-field="parentId">${parentOptions}</select>
      </label>

      ${previewHtml}

      ${
        d.kind !== 'folder' && d.kind !== 'text'
          ? `<div class="adm-field">
              <span>替换文件（支持图片 / PDF / 音乐 / 视频）</span>
              <label class="adm-btn wide">重新上传文件<input type="file" accept="image/*,.pdf,application/pdf,audio/*,.mp3,.m4a,.wav,.ogg,.flac,video/*,.mp4,.mov,.webm" data-upload="desktop-replace" hidden /></label>
            </div>`
          : ''
      }

      ${
        d.kind === 'text'
          ? `<label class="adm-field">
              <span>文本正文</span>
              <textarea data-field="textContent" rows="8" maxlength="8000" placeholder="在麦金塔里打开后显示的文字…">${esc(d.textContent)}</textarea>
            </label>`
          : ''
      }

      <label class="adm-check"><input type="checkbox" data-field="published" ${d.published ? 'checked' : ''} /> 在前台麦金塔桌面显示</label>

      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存</button>
        <button type="button" class="adm-btn" data-act="cancel">取消</button>
        ${draft.id ? `<button type="button" class="adm-btn danger" data-act="df-delete" data-id="${draft.id}">删除</button>` : ''}
      </div>
    </form>
  `;
}

function passwordFormHtml(): string {
  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>账号安全</h2>
      </div>
      <form class="adm-card adm-form" data-form="password" style="margin-top: 12px;">
        <h3>修改管理员密码</h3>
        <label class="adm-field"><span>当前密码</span><input type="password" name="current" autocomplete="current-password" required /></label>
        <label class="adm-field"><span>新密码（至少 8 位）</span><input type="password" name="next" minlength="8" autocomplete="new-password" required /></label>
        <label class="adm-field"><span>再输一遍</span><input type="password" name="confirm" minlength="8" autocomplete="new-password" required /></label>
        <div class="adm-form-actions">
          <button type="submit" class="adm-btn primary">保存新密码</button>
        </div>
      </form>
    </div>
  `;
}

function tapeFormHtml(draft: Extract<Draft, { kind: 'tape' }>): string {
  const d = draft.data;
  return `
    <form class="adm-card adm-form" data-form="tape">
      <h3>${draft.id ? '编辑磁带' : '新增磁带'}</h3>
      <label class="adm-field">
        <span>标题</span>
        <input data-field="title" value="${esc(d.title)}" maxlength="60" placeholder="比如：夏夜 Lo-Fi" required />
      </label>

      <div class="adm-preview-row">
        <canvas class="adm-preview wide" data-preview="tape" width="528" height="228"></canvas>
        <div class="adm-preview-side">
          <label class="adm-btn wide">上传并裁切封面<input type="file" accept="image/*" data-upload="cover" hidden /></label>
          <p class="adm-hint">标准尺寸 1056 × 456 px（44:19），上传后可拖拽缩放调整位置，并实时预览磁带视窗镂空区。</p>
          ${d.coverUrl ? '<button type="button" class="adm-btn ghost wide" data-act="clear-cover">去掉封面</button>' : ''}
          <label class="adm-btn wide">上传 MP3<input type="file" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac" data-upload="audio" hidden /></label>
          ${d.audioUrl ? `<audio class="adm-audio" controls preload="metadata" src="${esc(d.audioUrl)}"></audio>` : '<p class="adm-hint">还没传音频：没传的话这盘会放内置合成曲。</p>'}
        </div>
      </div>

      <label class="adm-field inline">
        <span>标签底色</span>
        <input type="color" data-field="accentColor" value="${esc(d.accentColor)}" />
        <em class="adm-hint">没上传封面时，标签和侧脊用这个颜色</em>
      </label>

      <label class="adm-check"><input type="checkbox" data-field="published" ${d.published ? 'checked' : ''} /> 在前台显示</label>

      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存</button>
        <button type="button" class="adm-btn" data-act="cancel">取消</button>
        ${draft.id ? `<button type="button" class="adm-btn danger" data-act="delete" data-kind="tape" data-id="${draft.id}">删除</button>` : ''}
      </div>
    </form>
  `;
}

function floppyFormHtml(draft: Extract<Draft, { kind: 'floppy' }>): string {
  const d = draft.data;
  const galleryHtml = d.gallery
    .map(
      (g, i) => `
      <div class="adm-block">
        <div class="adm-block-head">
          <span class="adm-block-no">展示图 #${i + 1}</span>
          <div class="adm-item-actions">
            <button type="button" class="adm-icon" data-act="page-up" data-index="${i}" ${i === 0 ? 'disabled' : ''} title="前移">↑</button>
            <button type="button" class="adm-icon" data-act="page-down" data-index="${i}" ${i === d.gallery.length - 1 ? 'disabled' : ''} title="后移">↓</button>
            <button type="button" class="adm-icon danger" data-act="page-del" data-index="${i}" title="移除">×</button>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:84px minmax(0,1fr);gap:10px;align-items:start;">
          <img src="${esc(g.image)}" alt="第 ${i + 1} 张" loading="lazy" style="width:84px;height:64px;object-fit:cover;border-radius:6px;border:1px solid var(--adm-line);" />
          <div style="display:grid;gap:6px;">
            <input data-gallery="title" data-index="${i}" value="${esc(g.title)}" maxlength="80" placeholder="图片标题（可选）" />
            <textarea data-gallery="caption" data-index="${i}" rows="2" maxlength="600" placeholder="图片说明文字（可选）">${esc(g.caption)}</textarea>
          </div>
        </div>
      </div>`
    )
    .join('');

  const metricsHtml = d.metrics
    .map(
      (m, i) => `
      <div class="adm-skill-row" style="grid-template-columns: 110px minmax(0,1fr) 26px;">
        <input data-metric="value" data-index="${i}" value="${esc(m.value)}" maxlength="30" placeholder="如：+37%" />
        <input data-metric="label" data-index="${i}" value="${esc(m.label)}" maxlength="60" placeholder="如：HR 操作效率提升" />
        <button type="button" class="adm-icon danger" data-act="metric-del" data-index="${i}" title="删除">×</button>
      </div>`
    )
    .join('');

  const challengesHtml = d.challenges
    .map(
      (c, i) => `
      <div class="adm-block">
        <div class="adm-block-head">
          <span class="adm-block-no">难点与方案 #${i + 1}</span>
          <button type="button" class="adm-icon danger" data-act="challenge-del" data-index="${i}" title="删除">×</button>
        </div>
        <input data-challenge="title" data-index="${i}" value="${esc(c.title)}" maxlength="80" placeholder="难点标题（如：复杂招聘状态流转难以一眼看清）" />
        <textarea data-challenge="problem" data-index="${i}" rows="2" maxlength="800" placeholder="遇到的具体难点 / 约束…">${esc(c.problem)}</textarea>
        <textarea data-challenge="solution" data-index="${i}" rows="3" maxlength="1000" placeholder="我的解决方案与设计推导…">${esc(c.solution)}</textarea>
      </div>`
    )
    .join('');

  return `
    <form class="adm-card adm-form" data-form="floppy">
      <h3>${draft.id ? '编辑软盘项目' : '新增软盘项目'}</h3>
      <label class="adm-field">
        <span>项目名称</span>
        <input data-field="title" value="${esc(d.title)}" maxlength="80" placeholder="比如：PPLAI 无限画布 / HR SaaS 候选人管理重构" required />
      </label>

      <div class="adm-preview-row">
        <canvas class="adm-preview" data-preview="floppy" width="384" height="384"></canvas>
        <div class="adm-preview-side">
          <label class="adm-btn wide">上传项目封面<input type="file" accept="image/*" data-upload="cover" hidden /></label>
          ${d.coverUrl ? '<button type="button" class="adm-btn ghost wide" data-act="clear-cover">去掉封面</button>' : ''}
          <label class="adm-field">
            <span>软盘封面贴法</span>
            <select data-field="coverFit">
              <option value="cover" ${d.coverFit === 'cover' ? 'selected' : ''}>铺满盘面（裁掉溢出）</option>
              <option value="contain" ${d.coverFit === 'contain' ? 'selected' : ''}>完整显示（四周露壳）</option>
            </select>
          </label>
          <p class="adm-hint">同时用于 3D 软盘盘面和 Site 列表封面。</p>
        </div>
      </div>

      <div class="adm-grid-2">
        <label class="adm-field">
          <span>盘面短标题</span>
          <input data-field="shortTitle" value="${esc(d.shortTitle)}" maxlength="24" placeholder="没封面时写在标签上" />
        </label>
        <label class="adm-field">
          <span>时间（开始 – 结束）</span>
          <input data-field="period" value="${esc(d.period)}" maxlength="40" placeholder="如：2025.06 – 2026.02" />
        </label>
        <label class="adm-field">
          <span>担任角色</span>
          <input data-field="role" value="${esc(d.role)}" maxlength="60" placeholder="如：AI 产品经理 / 交互设计" />
        </label>
        <label class="adm-field inline">
          <span>主题色</span>
          <input type="color" data-field="accentColor" value="${esc(d.accentColor)}" />
        </label>
      </div>

      <div class="adm-grid-2">
        <label class="adm-field">
          <span>亮点成果徽章（选填）</span>
          <input data-field="highlight" value="${esc(d.highlight)}" maxlength="40" placeholder="如：核心任务耗时 -48% / 已上线" />
        </label>
        <label class="adm-field">
          <span>技能 / 关键词标签（逗号分隔）</span>
          <input data-field="tagsText" value="${esc(d.tagsText)}" maxlength="200" placeholder="AI 产品、信息架构、0→1" />
        </label>
      </div>

      <label class="adm-field">
        <span>一句话项目介绍</span>
        <textarea data-field="summary" rows="2" maxlength="600" placeholder="展示在项目卡片和详情页顶部">${esc(d.summary)}</textarea>
      </label>

      <div class="adm-grid-2">
        <label class="adm-field">
          <span>线上访问地址（选填）</span>
          <input data-field="linkUrl" value="${esc(d.linkUrl)}" placeholder="https://…" inputmode="url" />
        </label>
        <label class="adm-field">
          <span>访问按钮文案（选填）</span>
          <input data-field="linkLabel" value="${esc(d.linkLabel)}" maxlength="30" placeholder="默认：访问线上项目" />
        </label>
      </div>

      <div class="adm-field">
        <div class="adm-section-head">
          <span>核心数据指标（选填，推荐 2~4 项）</span>
          <button type="button" class="adm-btn small" data-act="metric-add">+ 添加指标</button>
        </div>
        <div class="adm-skills">${metricsHtml || '<span class="adm-hint">可选：展示量化成果，如 +37% / 78.79%</span>'}</div>
      </div>

      <label class="adm-field">
        <span>项目背景（选填）</span>
        <textarea data-field="background" rows="3" maxlength="2000" placeholder="产品定位、业务目标与背景…">${esc(d.background)}</textarea>
      </label>

      <label class="adm-field">
        <span>遇到的问题 / 痛点（选填）</span>
        <textarea data-field="problem" rows="3" maxlength="2000" placeholder="旧版卡点、用户痛点或业务核心矛盾…">${esc(d.problem)}</textarea>
      </label>

      <div class="adm-field">
        <div class="adm-section-head">
          <span>项目展示图文（${d.gallery.length} / ${CATALOG_LIMITS.pages}）</span>
          <label class="adm-btn small primary">+ 上传展示图<input type="file" accept="image/*" multiple data-upload="page" hidden /></label>
        </div>
        <div style="display:grid;gap:8px;">${galleryHtml || '<span class="adm-hint">可上传界面截图/流程图，并给每张图配标题与说明；纯线上项目可不传或只传 1~2 张。</span>'}</div>
      </div>

      <div class="adm-field">
        <div class="adm-section-head">
          <span>难点与解决方案（选填）</span>
          <button type="button" class="adm-btn small" data-act="challenge-add">+ 添加难点</button>
        </div>
        <div style="display:grid;gap:8px;">${challengesHtml || '<span class="adm-hint">可选：拆解项目中最有难度的设计/产品问题与你的解法</span>'}</div>
      </div>

      <label class="adm-check"><input type="checkbox" data-field="published" ${d.published ? 'checked' : ''} /> 在前台显示</label>

      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存项目</button>
        <button type="button" class="adm-btn" data-act="cancel">取消</button>
        ${draft.id ? `<button type="button" class="adm-btn danger" data-act="delete" data-kind="floppy" data-id="${draft.id}">删除</button>` : ''}
      </div>
    </form>
  `;
}

function renderEditor(): void {
  const panel = document.getElementById('adm-editor');
  if (!panel) return;
  panel.innerHTML = editorHtml();
  drawPreview();
}

function drawThumbs(): void {
  root.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((canvas) => {
    const id = canvas.dataset.id ?? '';
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (canvas.dataset.thumb === 'tape') {
      const t = state.tapes.find((x) => x.id === id);
      if (!t) return;
      const spec = tapeFromRemote(t, state.tapes.indexOf(t));
      void getCover(t.coverUrl).then((img) => paintTapeLabel(ctx, canvas.width, canvas.height, spec, img));
    } else {
      const f = state.floppies.find((x) => x.id === id);
      if (!f) return;
      void getCover(f.coverUrl).then((img) =>
        paintFloppyFace(ctx, canvas.width, {
          cover: img,
          coverFit: f.coverFit,
          title: f.shortTitle,
          period: f.period,
          accent: f.accentColor,
        })
      );
    }
  });
}

function drawPreview(): void {
  const d = state.draft;
  const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-preview]');
  const ctx = canvas?.getContext('2d');
  if (!d || d.kind === 'desktop' || !canvas || !ctx) return;

  if (d.kind === 'tape') {
    const spec = draftTapeSpec(d.data);
    void getCover(d.data.coverUrl).then((img) => paintTapeLabel(ctx, canvas.width, canvas.height, spec, img));
  } else {
    void getCover(d.data.coverUrl).then((img) =>
      paintFloppyFace(ctx, canvas.width, {
        cover: img,
        coverFit: d.data.coverFit,
        title: d.data.shortTitle || d.data.title || '短标题',
        period: d.data.period || '年份',
        accent: d.data.accentColor,
      })
    );
  }
}

// ———————————————————— 数据与动作 ————————————————————

async function refresh(): Promise<void> {
  const data = await api.catalog();
  state.tapes = data.tapes;
  state.floppies = data.floppies;
  state.ambientTracks = data.ambientTracks ?? [];
  state.ambientDirtyIds.clear();
  state.photoWall = data.photoWall ?? [];
  state.resume = data.resume ?? null;
  state.desktopFiles = data.desktopFiles ?? [];
  state.profile = data.profile ? { ...getDefaultSiteProfile(), ...data.profile } : getDefaultSiteProfile();
  syncAmbientPreviewAudio();
  render();
}

const ambientAudioMap = new Map<string, HTMLAudioElement>();

function syncAmbientPreviewAudio(): void {
  if (!state.ambientPreviewing || state.tab !== 'ambient' || !state.authed) {
    for (const audio of ambientAudioMap.values()) {
      audio.pause();
      audio.src = '';
    }
    ambientAudioMap.clear();
    return;
  }

  const activeIds = new Set<string>();
  for (const track of state.ambientTracks) {
    if (!track.enabled || !track.audioUrl) continue;
    activeIds.add(track.id);
    let audio = ambientAudioMap.get(track.id);
    if (!audio) {
      audio = new Audio(track.audioUrl);
      audio.loop = true;
      audio.preload = 'auto';
      ambientAudioMap.set(track.id, audio);
    } else if (!audio.src.endsWith(track.audioUrl)) {
      audio.src = track.audioUrl;
    }
    audio.volume = Math.max(0, Math.min(1, track.volume));
    if (audio.paused) {
      void audio.play().catch(() => {});
    }
  }

  for (const [id, audio] of ambientAudioMap.entries()) {
    if (!activeIds.has(id)) {
      audio.pause();
      audio.src = '';
      ambientAudioMap.delete(id);
    }
  }
}

/** 打开 3:4 可视化裁切弹窗，拖动/缩放选区后压缩为 600×800 JPEG 上传 */
async function openPhotoCropper(file: File): Promise<void> {
  if (state.photoWall.length >= CATALOG_LIMITS.photoWall) {
    showMessage(`照片墙最多 ${CATALOG_LIMITS.photoWall} 张照片`, 'error');
    return;
  }
  const objectUrl = URL.createObjectURL(file);
  const img = await loadImage(objectUrl);
  if (!img) {
    URL.revokeObjectURL(objectUrl);
    showMessage(`「${file.name}」无法读取，请换一张图片`, 'error');
    return;
  }

  const stageW = 270;
  const stageH = 360; // 严格 3:4
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const minScale = Math.max(stageW / natW, stageH / natH);
  let zoom = 1;
  let offsetX = (stageW - natW * minScale) / 2;
  let offsetY = (stageH - natH * minScale) / 2;

  const clampOffsets = () => {
    const drawW = natW * minScale * zoom;
    const drawH = natH * minScale * zoom;
    offsetX = Math.min(0, Math.max(stageW - drawW, offsetX));
    offsetY = Math.min(0, Math.max(stageH - drawH, offsetY));
  };
  clampOffsets();

  const backdrop = document.createElement('div');
  backdrop.className = 'adm-crop-backdrop';
  backdrop.innerHTML = `
    <div class="adm-crop-dialog" role="dialog" aria-modal="true" aria-label="3:4 照片裁切">
      <div class="adm-crop-head">
        <h3>3:4 拍立得照片裁切</h3>
        <button type="button" class="adm-icon" data-crop-close title="关闭">×</button>
      </div>
      <div class="adm-crop-stage-wrap">
        <div class="adm-crop-stage" data-crop-stage>
          <img src="${objectUrl}" alt="裁切预览" data-crop-img />
          <div class="adm-crop-grid" aria-hidden="true"></div>
        </div>
      </div>
      <div class="adm-crop-controls">
        <div class="adm-crop-zoom-row">
          <span>缩放</span>
          <input type="range" min="100" max="300" step="1" value="100" data-crop-zoom />
          <span data-crop-zoom-label style="width:42px;text-align:right">100%</span>
        </div>
        <label class="adm-field" style="margin:0">
          <span>拍立得底部配文（可选）</span>
          <input type="text" maxlength="40" placeholder="例如：2026 · 夜晚书桌" data-crop-caption />
        </label>
      </div>
      <div class="adm-crop-foot">
        <button type="button" class="adm-btn ghost" data-crop-close>取消</button>
        <button type="button" class="adm-btn primary" data-crop-confirm>裁切并保存</button>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  const stageEl = backdrop.querySelector<HTMLElement>('[data-crop-stage]')!;
  const imgEl = backdrop.querySelector<HTMLImageElement>('[data-crop-img]')!;
  const zoomInput = backdrop.querySelector<HTMLInputElement>('[data-crop-zoom]')!;
  const zoomLabel = backdrop.querySelector<HTMLElement>('[data-crop-zoom-label]')!;
  const capInput = backdrop.querySelector<HTMLInputElement>('[data-crop-caption]')!;
  const confirmBtn = backdrop.querySelector<HTMLButtonElement>('[data-crop-confirm]')!;

  const syncImg = () => {
    const scale = minScale * zoom;
    imgEl.style.width = `${natW * scale}px`;
    imgEl.style.height = `${natH * scale}px`;
    imgEl.style.transform = `translate3d(${offsetX}px, ${offsetY}px, 0)`;
    zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
  };
  syncImg();

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  stageEl.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    stageEl.classList.add('is-dragging');
    stageEl.setPointerCapture(e.pointerId);
  });
  stageEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    offsetX += e.clientX - lastX;
    offsetY += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    clampOffsets();
    syncImg();
  });
  const endDrag = () => {
    dragging = false;
    stageEl.classList.remove('is-dragging');
  };
  stageEl.addEventListener('pointerup', endDrag);
  stageEl.addEventListener('pointercancel', endDrag);

  const applyZoom = (nextZoom: number) => {
    const clamped = Math.max(1, Math.min(3, nextZoom));
    const prevScale = minScale * zoom;
    const nextScale = minScale * clamped;
    const cx = (stageW / 2 - offsetX) / prevScale;
    const cy = (stageH / 2 - offsetY) / prevScale;
    zoom = clamped;
    offsetX = stageW / 2 - cx * nextScale;
    offsetY = stageH / 2 - cy * nextScale;
    clampOffsets();
    zoomInput.value = String(Math.round(zoom * 100));
    syncImg();
  };

  zoomInput.addEventListener('input', () => applyZoom(Number(zoomInput.value) / 100));
  stageEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      applyZoom(zoom + (e.deltaY < 0 ? 0.12 : -0.12));
    },
    { passive: false }
  );

  const cleanup = () => {
    backdrop.remove();
    URL.revokeObjectURL(objectUrl);
  };
  backdrop.querySelectorAll('[data-crop-close]').forEach((b) => b.addEventListener('click', cleanup));

  confirmBtn.addEventListener('click', async () => {
    confirmBtn.disabled = true;
    confirmBtn.textContent = '裁切上传中…';
    try {
      const outW = 600;
      const outH = 800; // 3:4 轻量高清尺寸
      const scale = minScale * zoom;
      const sx = Math.max(0, -offsetX / scale);
      const sy = Math.max(0, -offsetY / scale);
      const sw = Math.min(natW - sx, stageW / scale);
      const sh = Math.min(natH - sy, stageH / scale);

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
      if (!blob) throw new Error('裁切图片生成失败');

      const imageUrl = await api.upload('page', blob, 'photo-3x4.jpg');
      const { item: created } = await api.createPhotoItem({
        imageUrl,
        caption: capInput.value.trim(),
      });
      state.photoWall.push(created);
      cleanup();
      showMessage(`照片已裁切保存（${formatBytes(blob.size)}）`, 'ok');
      render();
    } catch (err) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = '裁切并保存';
      if (handleAuthError(err)) {
        cleanup();
        return;
      }
      showMessage(errText(err), 'error');
    }
  });
}

async function savePhotoCaption(id: string, caption: string): Promise<void> {
  const item = state.photoWall.find((p) => p.id === id);
  if (!item || item.caption === caption) return;
  try {
    const { item: updated } = await api.updatePhotoItem(id, { imageUrl: item.imageUrl, caption });
    const idx = state.photoWall.findIndex((p) => p.id === id);
    if (idx >= 0) state.photoWall[idx] = updated;
    showMessage('配文已保存', 'ok');
    render();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function movePhotoItem(id: string, delta: -1 | 1): Promise<void> {
  const idx = state.photoWall.findIndex((p) => p.id === id);
  const to = idx + delta;
  if (idx < 0 || to < 0 || to >= state.photoWall.length) return;
  const next = state.photoWall.slice();
  next.splice(to, 0, next.splice(idx, 1)[0]);
  try {
    const res = await api.reorder('photoWall', next.map((p) => p.id));
    state.photoWall = res.items as RemotePhotoItem[];
    render();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function removePhotoItem(id: string): Promise<void> {
  if (!window.confirm('确定从照片墙删除这张照片？')) return;
  try {
    await api.deletePhotoItem(id);
    state.photoWall = state.photoWall.filter((p) => p.id !== id);
    showMessage('已删除照片', 'ok');
    render();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function uploadAmbientTracks(files: File[]): Promise<void> {
  const remaining = CATALOG_LIMITS.ambientTracks - state.ambientTracks.length;
  if (remaining <= 0) {
    showMessage(`背景音乐最多 ${CATALOG_LIMITS.ambientTracks} 条音轨`, 'error');
    return;
  }
  const batch = files.slice(0, remaining);
  let added = 0;
  try {
    for (let i = 0; i < batch.length; i += 1) {
      const file = batch[i];
      state.uploading = `正在上传音轨 ${i + 1}/${batch.length}：${file.name}…`;
      render();
      const url = await api.upload('audio', file, file.name);
      const baseTitle = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || `音轨 ${state.ambientTracks.length + 1}`;
      const { item: created } = await api.createAmbientTrack({
        title: baseTitle,
        audioUrl: url,
        volume: 0.5,
        enabled: true,
      });
      state.ambientTracks.push(created);
      added += 1;
    }
    showMessage(`已上传 ${added} 条背景音乐音轨`, 'ok');
    syncAmbientPreviewAudio();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  } finally {
    state.uploading = '';
    render();
  }
}

async function saveAllAmbientTracks(): Promise<void> {
  const ids = [...state.ambientDirtyIds];
  if (ids.length === 0) return;
  try {
    for (const id of ids) {
      const track = state.ambientTracks.find((t) => t.id === id);
      if (!track) continue;
      const { item: updated } = await api.updateAmbientTrack(id, {
        title: track.title,
        audioUrl: track.audioUrl,
        volume: track.volume,
        enabled: track.enabled,
      });
      const idx = state.ambientTracks.findIndex((t) => t.id === id);
      if (idx >= 0) state.ambientTracks[idx] = updated;
      state.ambientDirtyIds.delete(id);
    }
    showMessage('背景音乐混音设置已保存，前台将同步生效', 'ok');
    syncAmbientPreviewAudio();
    render();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function removeAmbientTrack(id: string): Promise<void> {
  const target = state.ambientTracks.find((t) => t.id === id);
  if (!target) return;
  if (!window.confirm(`确定删除音轨「${target.title}」？`)) return;
  try {
    await api.deleteAmbientTrack(id);
    state.ambientTracks = state.ambientTracks.filter((t) => t.id !== id);
    state.ambientDirtyIds.delete(id);
    if (state.ambientTracks.filter((t) => t.enabled).length === 0) {
      state.ambientPreviewing = false;
    }
    syncAmbientPreviewAudio();
    showMessage('已删除音轨', 'ok');
    render();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

function startEdit(kind: Kind, id: string | null): void {
  if (kind === 'tape') {
    const t = id ? (findItem('tape', id) as RemoteTape | null) : null;
    state.draft = {
      kind: 'tape',
      id,
      data: {
        title: t?.title ?? '',
        coverUrl: t?.coverUrl ?? null,
        audioUrl: t?.audioUrl ?? null,
        accentColor: t?.accentColor ?? '#e2622b',
        published: t?.published ?? true,
      },
    };
  } else {
    const f = id ? (findItem('floppy', id) as RemoteFloppy | null) : null;
    const gallery: ProjectGalleryItem[] =
      f?.gallery && f.gallery.length > 0
        ? f.gallery.map((g) => ({ ...g }))
        : (f?.pages ?? []).map((image) => ({ image, title: '', caption: '' }));
    state.draft = {
      kind: 'floppy',
      id,
      data: {
        title: f?.title ?? '',
        shortTitle: f?.shortTitle ?? '',
        period: f?.period ?? '',
        role: f?.role ?? '',
        summary: f?.summary ?? '',
        accentColor: f?.accentColor ?? '#2f6fed',
        coverUrl: f?.coverUrl ?? null,
        coverFit: f?.coverFit ?? 'cover',
        linkUrl: f?.linkUrl ?? '',
        linkLabel: f?.linkLabel ?? '',
        highlight: f?.highlight ?? '',
        tagsText: (f?.tags ?? []).join('、'),
        background: f?.background ?? '',
        problem: f?.problem ?? '',
        metrics: (f?.metrics ?? []).map((m) => ({ ...m })),
        gallery,
        challenges: (f?.challenges ?? []).map((c) => ({ ...c })),
        published: f?.published ?? true,
      },
    };
  }
  render();
  document.getElementById('adm-editor')?.scrollIntoView({ block: 'nearest' });
}

function startDesktopDraft(kind: DesktopFileKind, id: string | null): void {
  const hit = id ? findDesktopNode(id) : null;
  state.draft = {
    kind: 'desktop',
    id,
    data: {
      parentId: hit ? hit.parentId : state.currentFolderId,
      name: hit?.name ?? (kind === 'folder' ? '新建文件夹' : '新建文本.txt'),
      kind: hit?.kind ?? kind,
      fileUrl: hit?.fileUrl ?? null,
      pages: hit?.pages ? [...hit.pages] : undefined,
      fileName: hit?.fileName ?? null,
      fileSize: hit?.fileSize ?? 0,
      textContent: hit?.textContent ?? '',
      published: hit?.published ?? true,
    },
  };
  render();
  document.getElementById('adm-editor')?.scrollIntoView({ block: 'nearest' });
}

async function save(): Promise<void> {
  const d = state.draft;
  if (!d) return;
  try {
    if (d.kind === 'tape') {
      if (d.id) await api.updateTape(d.id, d.data);
      else await api.createTape(d.data);
    } else if (d.kind === 'floppy') {
      const tags = d.data.tagsText
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: Partial<RemoteFloppy> = {
        title: d.data.title,
        shortTitle: d.data.shortTitle,
        period: d.data.period,
        role: d.data.role,
        summary: d.data.summary,
        accentColor: d.data.accentColor,
        coverUrl: d.data.coverUrl,
        coverFit: d.data.coverFit,
        pages: d.data.gallery.map((g) => g.image),
        gallery: d.data.gallery,
        linkUrl: d.data.linkUrl.trim() || null,
        linkLabel: d.data.linkLabel.trim(),
        highlight: d.data.highlight.trim(),
        tags,
        background: d.data.background,
        problem: d.data.problem,
        metrics: d.data.metrics.filter((m) => m.value.trim() || m.label.trim()),
        challenges: d.data.challenges.filter((c) => c.title.trim() || c.problem.trim() || c.solution.trim()),
        published: d.data.published,
      };
      if (d.id) await api.updateFloppy(d.id, payload);
      else await api.createFloppy(payload);
    } else {
      const payload = { ...d.data, parentId: d.data.parentId || null };
      if (d.id) await api.updateDesktopFile(d.id, payload);
      else await api.createDesktopFile(payload);
    }
    state.draft = null;
    await refresh();
    showMessage('已保存，刷新前台就能看到', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

function groupToDesktopKind(group?: string): DesktopFileKind | null {
  if (group === 'image') return 'image';
  if (group === 'doc') return 'pdf';
  if (group === 'audio') return 'audio';
  if (group === 'video') return 'video';
  return null;
}

function isPdfFile(file: File): boolean {
  return /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
}

/** 把桌面文件 PDF 逐页渲染为 1280px 宽高清 WebP 并上传（只保留 WebP 省空间） */
async function convertDesktopPdfToWebpPages(
  source: File | string,
  fileName: string,
  setStatus: (msg: string) => void
): Promise<{ pages: string[]; totalBytes: number }> {
  setStatus(`正在解析 ${fileName}…`);
  const { files, totalPages } = await renderPdfToWebpFiles(source, fileName, {
    maxPages: 80,
    width: 1280,
    fitMode: 'width',
    quality: 0.85,
    onProgress: (done, total) => setStatus(`正在将 ${fileName} 转为 WebP（${done}/${total} 页）…`),
  });
  if (files.length === 0) throw new Error(`「${fileName}」未能解析出任何页面`);

  const pages: string[] = [];
  let totalBytes = 0;
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    setStatus(`正在上传 WebP 页图（${i + 1}/${totalPages}）…`);
    const url = await api.upload('page', f, f.name);
    pages.push(url);
    totalBytes += f.size;
  }
  return { pages, totalBytes };
}

async function uploadDesktopFiles(files: File[]): Promise<void> {
  let okCount = 0;
  const updateBar = (msg: string): void => {
    state.uploading = msg;
    const bar = root.querySelector('.adm-uploading');
    if (bar) bar.textContent = msg;
    else render();
  };
  for (const file of files) {
    if (state.desktopFiles.length + okCount >= CATALOG_LIMITS.desktopFiles) {
      showMessage(`桌面文件与文件夹总数最多 ${CATALOG_LIMITS.desktopFiles} 项`, 'error');
      break;
    }
    state.uploading = `正在处理 ${file.name}…`;
    render();
    try {
      if (isPdfFile(file)) {
        const { pages, totalBytes } = await convertDesktopPdfToWebpPages(file, file.name, updateBar);
        await api.createDesktopFile({
          parentId: state.currentFolderId,
          name: file.name.slice(0, 80),
          kind: 'pdf',
          fileUrl: null,
          pages,
          fileName: file.name,
          fileSize: totalBytes,
          published: true,
        });
      } else {
        const res = await api.uploadFile('desktop', file, file.name, (ratio) => {
          updateBar(`正在上传 ${file.name}… ${Math.round(ratio * 100)}%`);
        });
        const kind = groupToDesktopKind(res.group);
        if (!kind) throw new Error(`「${file.name}」类型不支持`);
        await api.createDesktopFile({
          parentId: state.currentFolderId,
          name: file.name.slice(0, 80),
          kind,
          fileUrl: res.url,
          fileName: file.name,
          fileSize: res.bytes ?? file.size,
          published: true,
        });
      }
      okCount += 1;
    } catch (err) {
      if (handleAuthError(err)) return;
      showMessage(errText(err), 'error');
    }
  }
  state.uploading = '';
  await refresh();
  if (okCount > 0) {
    showMessage(`已上传 ${okCount} 个文件到「${findDesktopNode(state.currentFolderId)?.name ?? '桌面根目录'}」`, 'ok');
  }
}

async function convertExistingDesktopPdf(id: string): Promise<void> {
  const item = findDesktopNode(id);
  if (!item || item.kind !== 'pdf' || !item.fileUrl) return;
  const updateBar = (msg: string): void => {
    state.uploading = msg;
    const bar = root.querySelector('.adm-uploading');
    if (bar) bar.textContent = msg;
    else render();
  };
  state.uploading = `正在转换 ${item.name}…`;
  render();
  try {
    const { pages, totalBytes } = await convertDesktopPdfToWebpPages(
      item.fileUrl,
      item.fileName || item.name,
      updateBar
    );
    await api.updateDesktopFile(item.id, {
      ...item,
      fileUrl: null,
      pages,
      fileSize: totalBytes,
    });
    if (state.draft?.kind === 'desktop' && state.draft.id === item.id) {
      state.draft.data.fileUrl = null;
      state.draft.data.pages = pages;
      state.draft.data.fileSize = totalBytes;
    }
    showMessage(
      `「${item.name}」已转为 ${pages.length} 页 WebP（共 ${(totalBytes / 1024).toFixed(0)} KB），原 PDF 已清理`,
      'ok'
    );
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
  state.uploading = '';
  await refresh();
}

async function replaceDesktopDraftFile(file: File): Promise<void> {
  const d = state.draft;
  if (!d || d.kind !== 'desktop') return;
  const updateBar = (msg: string): void => {
    state.uploading = msg;
    const bar = root.querySelector('#adm-editor .adm-uploading');
    if (bar) bar.textContent = msg;
    else renderEditor();
  };
  state.uploading = `正在处理 ${file.name}…`;
  renderEditor();
  try {
    if (isPdfFile(file)) {
      const { pages, totalBytes } = await convertDesktopPdfToWebpPages(file, file.name, updateBar);
      if (state.draft !== d) return;
      d.data.kind = 'pdf';
      d.data.fileUrl = null;
      d.data.pages = pages;
      d.data.fileName = file.name;
      d.data.fileSize = totalBytes;
    } else {
      const res = await api.uploadFile('desktop', file, file.name, (ratio) => {
        updateBar(`正在上传 ${file.name}… ${Math.round(ratio * 100)}%`);
      });
      const kind = groupToDesktopKind(res.group);
      if (!kind) throw new Error('不支持的文件类型');
      if (state.draft !== d) return;
      d.data.kind = kind;
      d.data.fileUrl = res.url;
      d.data.pages = undefined;
      d.data.fileName = file.name;
      d.data.fileSize = res.bytes ?? file.size;
    }
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
  state.uploading = '';
  renderEditor();
}

async function removeDesktopFile(id: string): Promise<void> {
  const target = findDesktopNode(id);
  if (!target) return;
  const msg =
    target.kind === 'folder'
      ? `删除文件夹「${target.name}」及其里面的所有文件？`
      : `删除桌面文件「${target.name}」？`;
  if (!window.confirm(msg)) return;
  try {
    await api.deleteDesktopFile(id);
    if (state.draft?.kind === 'desktop' && state.draft.id === id) state.draft = null;
    if (state.currentFolderId === id) state.currentFolderId = target.parentId || null;
    await refresh();
    showMessage('已删除', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function toggleDesktopPublished(id: string): Promise<void> {
  const target = findDesktopNode(id);
  if (!target) return;
  try {
    await api.updateDesktopFile(id, { ...target, published: !target.published });
    await refresh();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function moveDesktopFile(id: string, delta: number): Promise<void> {
  const siblings = currentDesktopItems().map((x) => x.id);
  const from = siblings.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= siblings.length) return;
  siblings.splice(to, 0, siblings.splice(from, 1)[0]);
  const siblingSet = new Set(siblings);
  const fullOrder = [...siblings, ...state.desktopFiles.filter((x) => !siblingSet.has(x.id)).map((x) => x.id)];
  try {
    await api.reorder('desktopFiles', fullOrder);
    await refresh();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function moveDesktopItemToFolder(itemId: string, targetFolderId: string | null): Promise<void> {
  const item = findDesktopNode(itemId);
  if (!item) return;
  if ((item.parentId || null) === targetFolderId) return;
  if (targetFolderId && isDescendantDesktopFolder(targetFolderId, item.id)) {
    showMessage('不能把文件夹拖进它自己或子文件夹里', 'error');
    return;
  }
  try {
    await api.updateDesktopFile(item.id, { ...item, parentId: targetFolderId });
    if (state.draft?.kind === 'desktop' && state.draft.id === item.id) {
      state.draft.data.parentId = targetFolderId;
    }
    await refresh();
    const targetName = targetFolderId ? findDesktopNode(targetFolderId)?.name ?? '文件夹' : '桌面根目录';
    showMessage(`已将「${item.name}」移入「${targetName}」`, 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function reorderDesktopSibling(draggedId: string, targetId: string): Promise<void> {
  if (draggedId === targetId) return;
  const siblings = currentDesktopItems().map((x) => x.id);
  const from = siblings.indexOf(draggedId);
  const to = siblings.indexOf(targetId);
  if (from < 0 || to < 0) return;
  siblings.splice(to, 0, siblings.splice(from, 1)[0]);
  const siblingSet = new Set(siblings);
  const fullOrder = [...siblings, ...state.desktopFiles.filter((x) => !siblingSet.has(x.id)).map((x) => x.id)];
  try {
    await api.reorder('desktopFiles', fullOrder);
    await refresh();
    showMessage('已调整顺序', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

/** 把简历 PDF 渲染为 A4（1240×1754）高清 WebP 页图并上传 */
async function buildResumeWebpPages(
  source: File | string,
  fileName: string
): Promise<string[]> {
  const setMsg = (msg: string): void => {
    state.uploading = msg;
    const bar = root.querySelector('.adm-uploading');
    if (bar) bar.textContent = msg;
    else render();
  };
  const { files, totalPages } = await renderPdfToWebpFiles(source, fileName, {
    maxPages: 4,
    width: 1240,
    height: 1754,
    fitMode: 'a4',
    quality: 0.86,
    onProgress: (done, total) => setMsg(`正在将简历转为 WebP（${done}/${total} 页）…`),
  });
  const pages: string[] = [];
  for (let i = 0; i < files.length; i += 1) {
    setMsg(`正在上传简历 WebP（${i + 1}/${totalPages} 页）…`);
    const url = await api.upload('page', files[i], files[i].name);
    pages.push(url);
  }
  return pages;
}

/** 简历 PDF：上传原 PDF（供下载）同时生成 WebP 预览图（供前台 3D 档案袋秒开） */
async function uploadResume(file: File): Promise<void> {
  if (!isPdfFile(file)) {
    showMessage('简历只支持 PDF 文件', 'error');
    return;
  }
  state.uploading = '正在上传简历 PDF…';
  render();
  try {
    const url = await api.upload('pdf', file, file.name, (ratio) => {
      state.uploading = `正在上传简历 PDF… ${Math.round(ratio * 100)}%`;
      const bar = root.querySelector('.adm-uploading');
      if (bar) bar.textContent = state.uploading;
    });
    const pages = await buildResumeWebpPages(file, file.name);
    const { resume } = await api.saveResume({ pdfUrl: url, fileName: file.name, pages });
    state.resume = resume;
    showMessage(`简历已上传并生成 ${pages.length} 页 WebP 极速预览`, 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
  state.uploading = '';
  await refresh();
}

/** 为已上传的现有简历一键生成 WebP 预览页 */
async function convertExistingResume(): Promise<void> {
  const cur = state.resume;
  if (!cur?.pdfUrl) return;
  state.uploading = '正在读取现有简历 PDF…';
  render();
  try {
    const pages = await buildResumeWebpPages(cur.pdfUrl, cur.fileName);
    const { resume } = await api.saveResume({ pdfUrl: cur.pdfUrl, fileName: cur.fileName, pages });
    state.resume = resume;
    showMessage(`已为当前简历生成 ${pages.length} 页 WebP 极速预览`, 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
  state.uploading = '';
  await refresh();
}

async function removeResume(): Promise<void> {
  const ok = window.confirm('删掉这份简历 PDF？前台档案袋会退回内置那份文字排版。');
  if (!ok) return;
  try {
    await api.resetResume();
    state.resume = null;
    await refresh();
    showMessage('已删除简历 PDF', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function remove(kind: Kind, id: string): Promise<void> {
  const target = findItem(kind, id);
  if (!target) return;
  const ok = window.confirm(`删除「${target.title}」？它上传的封面和文件会一起清掉。`);
  if (!ok) return;
  try {
    if (kind === 'tape') await api.deleteTape(id);
    else await api.deleteFloppy(id);
    if (state.draft && state.draft.kind === kind && state.draft.id === id) state.draft = null;
    await refresh();
    showMessage('已删除', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function togglePublished(kind: Kind, id: string): Promise<void> {
  const target = findItem(kind, id);
  if (!target) return;
  const next = { ...target, published: !target.published };
  try {
    if (kind === 'tape') await api.updateTape(id, next);
    else await api.updateFloppy(id, next);
    await refresh();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function move(kind: Kind, id: string, delta: number): Promise<void> {
  const ids = listOf(kind).map((x) => x.id);
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= ids.length) return;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  try {
    await api.reorder(kind === 'tape' ? 'tapes' : 'floppies', ids);
    await refresh();
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function uploadProfileAvatar(file: File): Promise<void> {
  let cropped: File | null = null;
  try {
    cropped = await openImageCropper(file, 'avatar');
  } catch (err) {
    showMessage(errText(err), 'error');
    return;
  }
  if (!cropped) return;
  state.uploading = `正在上传个人照片 ${cropped.name}…`;
  render();
  try {
    const url = await api.upload('cover', cropped, cropped.name);
    state.profile.avatarUrl = url;
    showMessage('头像已裁切为 512 × 512，点击底部「保存关于与经历」后生效', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  } finally {
    state.uploading = '';
    render();
  }
}

async function handleFiles(kind: UploadKind, files: FileList): Promise<void> {
  const d = state.draft;
  if (!d || d.kind === 'desktop' || kind === 'pdf' || kind === 'desktop') return;
  for (const file of Array.from(files)) {
    if (kind === 'page' && d.kind === 'floppy' && d.data.gallery.length >= CATALOG_LIMITS.pages) {
      showMessage(`一个项目最多 ${CATALOG_LIMITS.pages} 张图片`, 'error');
      break;
    }
    try {
      let blob: Blob;
      if (kind === 'audio') blob = file;
      else if (kind === 'cover') {
        const cropped = await openImageCropper(file, d.kind === 'tape' ? 'tape' : 'floppy');
        if (!cropped) continue;
        blob = cropped;
      } else {
        blob = await prepareImage(file, 1800);
      }
      state.uploading = `正在上传 ${file.name}…`;
      renderEditor();
      const url = await api.upload(kind, blob, blob instanceof File ? blob.name : file.name);
      if (state.draft !== d) return;
      if (kind === 'cover') {
        d.data.coverUrl = url;
        showMessage('封面已按比例裁切并压缩，保存后生效', 'ok');
      } else if (kind === 'audio' && d.kind === 'tape') {
        d.data.audioUrl = url;
        const meta = await extractAudioMetadata(file);
        if (state.draft !== d) return;
        let autoTitled = false;
        if (!d.data.title.trim() && meta.title) {
          d.data.title = meta.title.slice(0, 60);
          autoTitled = true;
        }
        state.uploading = '';
        renderEditor();

        if (meta.coverFile) {
          const croppedCover = await openImageCropper(meta.coverFile, 'tape');
          if (state.draft !== d) return;
          if (croppedCover) {
            state.uploading = '正在上传提取并裁切的封面…';
            renderEditor();
            const coverUrl = await api.upload('cover', croppedCover, croppedCover.name);
            if (state.draft !== d) return;
            d.data.coverUrl = coverUrl;
            showMessage(
              autoTitled
                ? '已上传音频，并自动填入标题、提取封面完成裁切，保存后生效'
                : '已上传音频，并自动提取内嵌封面完成裁切，保存后生效',
              'ok'
            );
          } else if (autoTitled) {
            showMessage('已上传音频并自动填入歌名（已取消封面裁切），保存后生效', 'ok');
          }
        } else if (autoTitled) {
          showMessage('已上传音频并自动填入歌名，保存后生效', 'ok');
        }
      } else if (kind === 'page' && d.kind === 'floppy') {
        d.data.gallery.push({ image: url, title: '', caption: '' });
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      showMessage(errText(err), 'error');
    }
    state.uploading = '';
    renderEditor();
  }
}

function movePage(index: number, delta: number): void {
  const d = state.draft;
  if (!d || d.kind !== 'floppy') return;
  const to = index + delta;
  const gallery = d.data.gallery;
  if (to < 0 || to >= gallery.length) return;
  gallery.splice(to, 0, gallery.splice(index, 1)[0]);
  renderEditor();
}

// ———————————————————— 事件 ————————————————————

root.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const kind = btn.dataset.kind as Kind | undefined;
  const id = btn.dataset.id ?? '';

  if (act === 'tab') {
    const nextTab = btn.dataset.tab as Tab;
    if (nextTab && nextTab !== state.tab) {
      if (state.tab === 'ambient' && state.ambientPreviewing) {
        state.ambientPreviewing = false;
        syncAmbientPreviewAudio();
      }
      state.tab = nextTab;
      state.draft = null;
      render();
    }
  } else if (act === 'logout') {
    state.ambientPreviewing = false;
    syncAmbientPreviewAudio();
    void api.logout().finally(() => {
      state.authed = false;
      state.draft = null;
      render();
    });
  } else if (act === 'ambient-preview-toggle') {
    state.ambientPreviewing = !state.ambientPreviewing;
    syncAmbientPreviewAudio();
    render();
  } else if (act === 'ambient-save-all') {
    void saveAllAmbientTracks();
  } else if (act === 'ambient-del') {
    void removeAmbientTrack(id);
  } else if (act === 'photo-up') {
    void movePhotoItem(id, -1);
  } else if (act === 'photo-down') {
    void movePhotoItem(id, 1);
  } else if (act === 'photo-del') {
    void removePhotoItem(id);
  } else if (act === 'df-new-folder') {
    startDesktopDraft('folder', null);
  } else if (act === 'df-new-text') {
    startDesktopDraft('text', null);
  } else if (act === 'df-open' || act === 'df-goto') {
    state.currentFolderId = id || null;
    if (state.draft?.kind === 'desktop' && !state.draft.id) state.draft = null;
    render();
  } else if (act === 'df-edit') {
    startDesktopDraft('folder', id);
  } else if (act === 'df-convert-pdf') {
    void convertExistingDesktopPdf(id);
  } else if (act === 'df-delete') {
    void removeDesktopFile(id);
  } else if (act === 'df-toggle') {
    void toggleDesktopPublished(id);
  } else if (act === 'df-up') {
    void moveDesktopFile(id, -1);
  } else if (act === 'df-down') {
    void moveDesktopFile(id, 1);
  } else if (act === 'new' && kind) {
    startEdit(kind, null);
  } else if (act === 'edit' && kind) {
    startEdit(kind, id);
  } else if (act === 'convert-resume') {
    void convertExistingResume();
  } else if (act === 'delete-resume') {
    void removeResume();
  } else if (act === 'cancel') {
    state.draft = null;
    renderEditor();
  } else if (act === 'delete' && kind) {
    void remove(kind, id);
  } else if (act === 'toggle' && kind) {
    void togglePublished(kind, id);
  } else if (act === 'up' && kind) {
    void move(kind, id, -1);
  } else if (act === 'down' && kind) {
    void move(kind, id, 1);
  } else if (act === 'clear-cover') {
    if (state.draft && state.draft.kind !== 'desktop') {
      state.draft.data.coverUrl = null;
      renderEditor();
    }
  } else if (act === 'page-up') {
    movePage(Number(btn.dataset.index), -1);
  } else if (act === 'page-down') {
    movePage(Number(btn.dataset.index), 1);
  } else if (act === 'page-del') {
    if (state.draft?.kind === 'floppy') {
      state.draft.data.gallery.splice(Number(btn.dataset.index), 1);
      renderEditor();
    }
  } else if (act === 'metric-add' && state.draft?.kind === 'floppy') {
    state.draft.data.metrics.push({ value: '', label: '' });
    renderEditor();
  } else if (act === 'metric-del' && state.draft?.kind === 'floppy') {
    state.draft.data.metrics.splice(Number(btn.dataset.index), 1);
    renderEditor();
  } else if (act === 'challenge-add' && state.draft?.kind === 'floppy') {
    state.draft.data.challenges.push({ title: '', problem: '', solution: '' });
    renderEditor();
  } else if (act === 'challenge-del' && state.draft?.kind === 'floppy') {
    state.draft.data.challenges.splice(Number(btn.dataset.index), 1);
    renderEditor();
  } else if (act === 'prof-link-add') {
    state.profile.links.push({ label: '', url: '' });
    render();
  } else if (act === 'prof-link-del') {
    state.profile.links.splice(Number(btn.dataset.index), 1);
    render();
  } else if (act === 'prof-avatar-clear') {
    state.profile.avatarUrl = null;
    render();
  } else if (act === 'prof-job-add') {
    state.profile.jobs.unshift({ company: '', role: '', period: '', bullets: [] });
    render();
  } else if (act === 'prof-job-del') {
    state.profile.jobs.splice(Number(btn.dataset.index), 1);
    render();
  } else if (act === 'prof-job-up' || act === 'prof-job-down') {
    const idx = Number(btn.dataset.index);
    const to = idx + (act === 'prof-job-up' ? -1 : 1);
    if (to >= 0 && to < state.profile.jobs.length) {
      state.profile.jobs.splice(to, 0, state.profile.jobs.splice(idx, 1)[0]);
      render();
    }
  }
});

root.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

  // 背景音乐多轨实时音量/名称/开关绑定（拖动滑块时实时调节试听音量，不整页重绘）
  const ambVolId = el.dataset.ambientVol;
  if (ambVolId && el instanceof HTMLInputElement) {
    const track = state.ambientTracks.find((t) => t.id === ambVolId);
    if (track) {
      const pct = Math.max(0, Math.min(100, Number(el.value) || 0));
      track.volume = Math.round(pct) / 100;
      state.ambientDirtyIds.add(track.id);
      const label = root.querySelector<HTMLElement>(`[data-ambient-vol-label="${ambVolId}"]`);
      if (label) label.textContent = `${Math.round(pct)}%`;
      const liveAudio = ambientAudioMap.get(ambVolId);
      if (liveAudio) liveAudio.volume = track.volume;
      const saveBtn = root.querySelector<HTMLButtonElement>('[data-act="ambient-save-all"]');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.classList.add('primary');
        saveBtn.textContent = `保存混音设置 (${state.ambientDirtyIds.size})`;
      }
    }
    return;
  }
  const ambTitleId = el.dataset.ambientTitle;
  if (ambTitleId) {
    const track = state.ambientTracks.find((t) => t.id === ambTitleId);
    if (track) {
      track.title = el.value;
      state.ambientDirtyIds.add(track.id);
      const saveBtn = root.querySelector<HTMLButtonElement>('[data-act="ambient-save-all"]');
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.classList.add('primary');
        saveBtn.textContent = `保存混音设置 (${state.ambientDirtyIds.size})`;
      }
    }
    return;
  }
  const ambEnabledId = el.dataset.ambientEnabled;
  if (ambEnabledId && el instanceof HTMLInputElement) {
    const track = state.ambientTracks.find((t) => t.id === ambEnabledId);
    if (track) {
      track.enabled = el.checked;
      state.ambientDirtyIds.add(track.id);
      syncAmbientPreviewAudio();
      render();
    }
    return;
  }

  // 个人与经历表单输入绑定
  const profKey = el.dataset.prof;
  if (profKey) {
    if (profKey === 'skills') {
      state.profile.skills = el.value.split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean);
    } else {
      (state.profile as unknown as Record<string, string>)[profKey] = el.value;
    }
    return;
  }
  const profLink = el.dataset.profLink as 'label' | 'url' | undefined;
  if (profLink) {
    const item = state.profile.links[Number(el.dataset.index)];
    if (item) item[profLink] = el.value;
    return;
  }
  const profJob = el.dataset.profJob as 'company' | 'role' | 'period' | 'bullets' | undefined;
  if (profJob) {
    const job = state.profile.jobs[Number(el.dataset.index)];
    if (job) {
      if (profJob === 'bullets') job.bullets = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
      else job[profJob] = el.value;
    }
    return;
  }

  const d = state.draft;
  if (!d) return;

  if (d.kind === 'floppy') {
    const gKey = el.dataset.gallery as 'title' | 'caption' | undefined;
    if (gKey) {
      const g = d.data.gallery[Number(el.dataset.index)];
      if (g) g[gKey] = el.value;
      return;
    }
    const mKey = el.dataset.metric as 'value' | 'label' | undefined;
    if (mKey) {
      const m = d.data.metrics[Number(el.dataset.index)];
      if (m) m[mKey] = el.value;
      return;
    }
    const cKey = el.dataset.challenge as 'title' | 'problem' | 'solution' | undefined;
    if (cKey) {
      const c = d.data.challenges[Number(el.dataset.index)];
      if (c) c[cKey] = el.value;
      return;
    }
  }

  const field = el.dataset.field;
  if (!field) return;
  const data = d.data as unknown as Record<string, unknown>;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') {
    data[field] = el.checked;
  } else if (field === 'parentId') {
    data[field] = el.value || null;
  } else {
    data[field] = el.value;
  }
  drawPreview();
});

root.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const photoCapId = el.dataset.photoCaption;
  if (photoCapId) {
    void savePhotoCaption(photoCapId, el.value.trim());
    return;
  }
  const uploadType = el.dataset.upload;
  if (uploadType && el.files && el.files.length > 0) {
    if (uploadType === 'pdf') void uploadResume(el.files[0]);
    else if (uploadType === 'profile-avatar') void uploadProfileAvatar(el.files[0]);
    else if (uploadType === 'photo-wall') void openPhotoCropper(el.files[0]);
    else if (uploadType === 'ambient') void uploadAmbientTracks(Array.from(el.files));
    else if (uploadType === 'desktop') void uploadDesktopFiles(Array.from(el.files));
    else if (uploadType === 'desktop-replace') void replaceDesktopDraftFile(el.files[0]);
    else void handleFiles(uploadType as UploadKind, el.files);
    el.value = '';
  }
});

let draggedDfId: string | null = null;

function clearDropHighlights(): void {
  root.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
}

root.addEventListener('dragstart', (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-df-id]');
  if (!row) return;
  draggedDfId = row.dataset.dfId ?? null;
  if (!draggedDfId) return;
  row.classList.add('is-dragging');
  e.dataTransfer?.setData('application/x-desk-df-id', draggedDfId);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
});

root.addEventListener('dragend', () => {
  draggedDfId = null;
  root.querySelectorAll('.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
  clearDropHighlights();
});

root.addEventListener('dragover', (e) => {
  if (draggedDfId) {
    const crumb = (e.target as HTMLElement).closest<HTMLElement>('[data-drop-folder]');
    if (crumb) {
      const targetFolderId = crumb.dataset.dropFolder || null;
      if (targetFolderId !== state.currentFolderId && !isDescendantDesktopFolder(targetFolderId ?? '', draggedDfId)) {
        e.preventDefault();
        clearDropHighlights();
        crumb.classList.add('is-drop-target');
      }
      return;
    }
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-df-id]');
    if (row && row.dataset.dfId && row.dataset.dfId !== draggedDfId) {
      e.preventDefault();
      clearDropHighlights();
      row.classList.add('is-drop-target');
      return;
    }
  }

  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-dropzone="desktop"]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.add('is-dragover');
});

root.addEventListener('dragleave', (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-df-id], [data-drop-folder]');
  if (target) target.classList.remove('is-drop-target');
  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-dropzone="desktop"]');
  if (zone) zone.classList.remove('is-dragover');
});

root.addEventListener('drop', (e) => {
  clearDropHighlights();
  const itemId = draggedDfId || e.dataTransfer?.getData('application/x-desk-df-id') || '';
  if (itemId) {
    const crumb = (e.target as HTMLElement).closest<HTMLElement>('[data-drop-folder]');
    if (crumb) {
      e.preventDefault();
      draggedDfId = null;
      void moveDesktopItemToFolder(itemId, crumb.dataset.dropFolder || null);
      return;
    }
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-df-id]');
    if (row && row.dataset.dfId && row.dataset.dfId !== itemId) {
      e.preventDefault();
      draggedDfId = null;
      if (row.dataset.dfKind === 'folder') {
        void moveDesktopItemToFolder(itemId, row.dataset.dfId);
      } else {
        void reorderDesktopSibling(itemId, row.dataset.dfId);
      }
      return;
    }
  }

  const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-dropzone="desktop"]');
  if (!zone) return;
  e.preventDefault();
  zone.classList.remove('is-dragover');
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length > 0) void uploadDesktopFiles(files);
});

root.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement;
  const name = form.dataset.form;
  e.preventDefault();

  if (name === 'login') {
    const password = new FormData(form).get('password');
    void api
      .login(String(password ?? ''))
      .then(() => {
        state.authed = true;
        state.message = null;
        return refresh();
      })
      .catch((err: unknown) => showMessage(errText(err), 'error'));
  } else if (name === 'password') {
    const data = new FormData(form);
    const current = String(data.get('current') ?? '');
    const next = String(data.get('next') ?? '');
    const confirm = String(data.get('confirm') ?? '');
    if (next !== confirm) {
      showMessage('两次输入的新密码不一样', 'error');
      return;
    }
    void api
      .changePassword(current, next)
      .then(() => {
        form.reset();
        showMessage('密码已改', 'ok');
      })
      .catch((err: unknown) => showMessage(errText(err), 'error'));
  } else if (name === 'profile') {
    void api
      .saveProfile(state.profile)
      .then(({ profile }) => {
        state.profile = profile;
        render();
        showMessage('关于与工作经历已保存，刷新前台即可生效', 'ok');
      })
      .catch((err: unknown) => {
        if (handleAuthError(err)) return;
        showMessage(errText(err), 'error');
      });
  } else if (name === 'tape' || name === 'floppy' || name === 'desktop') {
    void save();
  }
});

// ———————————————————— 启动 ————————————————————

render();
void api
  .session()
  .then(async ({ authed }) => {
    state.authed = authed;
    if (authed) await refresh();
  })
  .catch((err: unknown) => showMessage(errText(err), 'error'))
  .finally(() => {
    state.ready = true;
    render();
  });
