import './admin.css';
import { api, ApiError } from './api';
import { inkOn, loadImage, mix } from '../config/art';
import { paintFloppyFace } from '../config/floppyArt';
import { paintTapeLabel, tapeFromRemote, type TapeSpec } from '../config/tapeArt';
import { applyResumeAction, applyResumeField, cloneResume, defaultResume, drawResumePreviews, resumeFormHtml } from './resumeEditor';
import {
  CATALOG_LIMITS,
  type RemoteFloppy,
  type RemoteTape,
  type ResumeData,
  type UploadKind,
} from '../types/catalog';

/**
 * 书桌后台：管理后台上传的磁带（封面 + MP3）、软盘（封面 + 项目图片 / 链接），
 * 以及档案袋里那份简历的文字。
 */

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
  pages: string[];
  linkUrl: string;
  published: boolean;
}

type Draft =
  | { kind: 'tape'; id: string | null; data: TapeDraft }
  | { kind: 'floppy'; id: string | null; data: FloppyDraft }
  | { kind: 'resume'; data: ResumeData }
  | { kind: 'password' };

const root = document.getElementById('admin-root') as HTMLElement;

const state = {
  ready: false,
  authed: false,
  tapes: [] as RemoteTape[],
  floppies: [] as RemoteFloppy[],
  /** 后台存过的简历；null = 前台用代码里那份 */
  resume: null as ResumeData | null,
  draft: null as Draft | null,
  /** 正在上传什么（显示在编辑面板顶部） */
  uploading: '',
  message: null as { text: string; tone: 'ok' | 'error' } | null,
};

// ———————————————————— 小工具 ————————————————————

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const errText = (err: unknown): string => (err instanceof Error ? err.message : '出了点问题');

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

/** 登录态过期：退回登录页 */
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

/** 上传前把大图缩一缩：封面最长边 1400，项目图片 2400；本来就小的图原样上传 */
async function prepareImage(file: File, maxEdge: number): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    if (!img) throw new Error(`「${file.name}」读不出来，换一张图试试`);
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w <= maxEdge && h <= maxEdge && file.size <= 1.5 * 1024 * 1024) return file;
    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
    return blob ?? file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const listOf = (kind: Kind): Array<RemoteTape | RemoteFloppy> => (kind === 'tape' ? state.tapes : state.floppies);
const findItem = (kind: Kind, id: string | null) => listOf(kind).find((x) => x.id === id) ?? null;
const isEditing = (kind: Kind, id: string): boolean =>
  state.draft?.kind === kind && (state.draft as { id: string | null }).id === id;

function draftTapeSpec(draft: TapeDraft): TapeSpec {
  const bg = draft.accentColor || '#e2622b';
  return {
    id: 'draft',
    title: draft.title || '磁带标题',
    shell: 0xe9e3d2,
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
          <p class="adm-muted">管理磁带（封面 + MP3）、软盘（封面 + 项目）和档案袋里那份简历。</p>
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

  root.innerHTML = `
    <header class="adm-top">
      <div class="adm-brand">书桌后台</div>
      <div class="adm-top-actions">
        <a class="adm-btn" href="/" target="_blank" rel="noopener">看前台 ↗</a>
        <button type="button" class="adm-btn" data-act="password">改密码</button>
        <button type="button" class="adm-btn" data-act="logout">退出</button>
      </div>
    </header>
    <main class="adm-main">
      <section class="adm-lists">
        ${resumeSectionHtml()}
        ${tapeListHtml()}
        ${floppyListHtml()}
        <p class="adm-footnote">
          内置内容不在这里：5 盘合成曲磁带、3 张内置软盘写在
          <code>src/config/</code> 里，改完重新构建即可。
        </p>
      </section>
      <aside class="adm-editor" id="adm-editor">${editorHtml()}</aside>
    </main>
    <div id="adm-toast" class="adm-toast"></div>
  `;
  drawThumbs();
  drawPreview();
  drawResume();
  if (state.message) {
    const bar = document.getElementById('adm-toast');
    if (bar) {
      bar.textContent = state.message.text;
      bar.className = `adm-toast is-${state.message.tone}`;
    }
  }
}

function resumeSectionHtml(): string {
  const custom = state.resume;
  const jobs = custom?.jobs.length ?? 0;
  const meta = custom
    ? `已改过 · ${custom.name} · ${jobs} 段工作经历`
    : '还没改过：前台用的是代码里那份';
  return `
    <div class="adm-section">
      <div class="adm-section-head">
        <h2>简历 <span class="adm-count">档案袋 A4</span></h2>
        <button type="button" class="adm-btn ${state.draft?.kind === 'resume' ? '' : 'primary'}" data-act="edit-resume">编辑简历</button>
      </div>
      <p class="adm-muted">桌上那只档案袋里抽出来的两页纸，文字全在这里改，保存后刷新前台即可。</p>
      <ul class="adm-list">
        <li class="adm-item ${state.draft?.kind === 'resume' ? 'is-active' : ''}">
          <div class="adm-item-main">
            <div class="adm-item-title">${esc(custom?.name ?? '张海鹏')} · ${esc(custom?.title ?? 'AI 产品经理 · 交互设计出身')}</div>
            <div class="adm-item-meta">${esc(meta)}</div>
          </div>
        </li>
      </ul>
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
        <canvas class="adm-thumb wide" data-thumb="tape" data-id="${t.id}" width="256" height="114"></canvas>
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
        <h2>磁带 <span class="adm-count">${state.tapes.length} / ${CATALOG_LIMITS.tapes}</span></h2>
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
        <h2>软盘 <span class="adm-count">${state.floppies.length} / ${CATALOG_LIMITS.floppies}</span></h2>
        <button type="button" class="adm-btn primary" data-act="new" data-kind="floppy" ${state.floppies.length >= CATALOG_LIMITS.floppies ? 'disabled' : ''}>+ 新增软盘</button>
      </div>
      <p class="adm-muted">每张软盘一个项目：上传软盘封面和项目图片。封面会作为真实软盘封面摆在桌面上，插进电脑后翻页看图。</p>
      <ul class="adm-list">${rows || '<li class="adm-empty">还没有上传的软盘。前台会先放内置的 3 张软盘。</li>'}</ul>
    </div>
  `;
}

function editorHtml(): string {
  const d = state.draft;
  if (!d) {
    return `
      <div class="adm-card adm-editor-empty">
        <h3>编辑</h3>
        <p class="adm-muted">左边选一条来编辑，或者新增一盘磁带 / 一张软盘。</p>
        <ul class="adm-tips">
          <li>简历：档案袋里那两页 A4，改完保存，前台点档案袋就能看到。</li>
          <li>磁带：封面 + MP3。封面会印在磁带标签上，MP3 会从磁带机里放出来。</li>
          <li>软盘：封面 + 项目图片。封面就是桌面上那张软盘的盘面。</li>
          <li>保存后刷新前台即可看到。</li>
        </ul>
      </div>
    `;
  }
  const uploading = state.uploading ? `<div class="adm-uploading">${esc(state.uploading)}</div>` : '';
  if (d.kind === 'password') return uploading + passwordFormHtml();
  if (d.kind === 'resume') return uploading + resumeFormHtml(d.data);
  return uploading + (d.kind === 'tape' ? tapeFormHtml(d) : floppyFormHtml(d));
}

function passwordFormHtml(): string {
  return `
    <form class="adm-card adm-form" data-form="password">
      <h3>改密码</h3>
      <label class="adm-field"><span>当前密码</span><input type="password" name="current" autocomplete="current-password" required /></label>
      <label class="adm-field"><span>新密码（至少 8 位）</span><input type="password" name="next" minlength="8" autocomplete="new-password" required /></label>
      <label class="adm-field"><span>再输一遍</span><input type="password" name="confirm" minlength="8" autocomplete="new-password" required /></label>
      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存</button>
        <button type="button" class="adm-btn" data-act="cancel">取消</button>
      </div>
    </form>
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
        <canvas class="adm-preview wide" data-preview="tape" width="512" height="228"></canvas>
        <div class="adm-preview-side">
          <label class="adm-btn wide">上传封面<input type="file" accept="image/*" data-upload="cover" hidden /></label>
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
  const pages = d.pages
    .map(
      (url, i) => `
      <div class="adm-page">
        <img src="${esc(url)}" alt="第 ${i + 1} 张" loading="lazy" />
        <span class="adm-page-no">${i + 1}</span>
        <div class="adm-page-actions">
          <button type="button" class="adm-icon" data-act="page-up" data-index="${i}" ${i === 0 ? 'disabled' : ''} title="前移">‹</button>
          <button type="button" class="adm-icon" data-act="page-down" data-index="${i}" ${i === d.pages.length - 1 ? 'disabled' : ''} title="后移">›</button>
          <button type="button" class="adm-icon danger" data-act="page-del" data-index="${i}" title="移除">×</button>
        </div>
      </div>`
    )
    .join('');

  return `
    <form class="adm-card adm-form" data-form="floppy">
      <h3>${draft.id ? '编辑软盘' : '新增软盘'}</h3>
      <label class="adm-field">
        <span>项目标题</span>
        <input data-field="title" value="${esc(d.title)}" maxlength="80" placeholder="比如：AI 对话式电商" required />
      </label>

      <div class="adm-preview-row">
        <canvas class="adm-preview" data-preview="floppy" width="384" height="384"></canvas>
        <div class="adm-preview-side">
          <label class="adm-btn wide">上传软盘封面<input type="file" accept="image/*" data-upload="cover" hidden /></label>
          ${d.coverUrl ? '<button type="button" class="adm-btn ghost wide" data-act="clear-cover">去掉封面</button>' : ''}
          <label class="adm-field">
            <span>封面贴法</span>
            <select data-field="coverFit">
              <option value="cover" ${d.coverFit === 'cover' ? 'selected' : ''}>铺满盘面（裁掉溢出）</option>
              <option value="contain" ${d.coverFit === 'contain' ? 'selected' : ''}>完整显示（四周露壳）</option>
            </select>
          </label>
          <p class="adm-hint">封面会盖住整张盘面，右上角保留金属滑盖。</p>
        </div>
      </div>

      <div class="adm-grid-2">
        <label class="adm-field">
          <span>盘面短标题</span>
          <input data-field="shortTitle" value="${esc(d.shortTitle)}" maxlength="24" placeholder="没封面时写在标签上" />
        </label>
        <label class="adm-field">
          <span>时间</span>
          <input data-field="period" value="${esc(d.period)}" maxlength="24" placeholder="2026" />
        </label>
        <label class="adm-field">
          <span>角色</span>
          <input data-field="role" value="${esc(d.role)}" maxlength="60" placeholder="产品经理 / 交互设计" />
        </label>
        <label class="adm-field inline">
          <span>主题色</span>
          <input type="color" data-field="accentColor" value="${esc(d.accentColor)}" />
        </label>
      </div>

      <label class="adm-field">
        <span>一句话简介</span>
        <textarea data-field="summary" rows="3" maxlength="600" placeholder="插盘后显示在项目开头">${esc(d.summary)}</textarea>
      </label>

      <div class="adm-field">
        <span>项目图片（${d.pages.length} / ${CATALOG_LIMITS.pages}）</span>
        <div class="adm-pages">
          ${pages}
          <label class="adm-btn adm-page-add">+ 上传图片<input type="file" accept="image/*" multiple data-upload="page" hidden /></label>
        </div>
        <em class="adm-hint">按顺序翻页阅读；可以一次选多张。</em>
      </div>

      <label class="adm-field">
        <span>外部链接（可选）</span>
        <input data-field="linkUrl" value="${esc(d.linkUrl)}" placeholder="https://…" inputmode="url" />
        <em class="adm-hint">填了的话，插盘后可以在屏内窗口里点开。</em>
      </label>

      <label class="adm-check"><input type="checkbox" data-field="published" ${d.published ? 'checked' : ''} /> 在前台显示</label>

      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存</button>
        <button type="button" class="adm-btn" data-act="cancel">取消</button>
        ${draft.id ? `<button type="button" class="adm-btn danger" data-act="delete" data-kind="floppy" data-id="${draft.id}">删除</button>` : ''}
      </div>
    </form>
  `;
}

/** 只重画编辑面板（上传、排序图片之后用），不动左边的列表 */
function renderEditor(): void {
  const panel = document.getElementById('adm-editor');
  if (!panel) return;
  panel.innerHTML = editorHtml();
  drawPreview();
  drawResume();
}

/** 简历草稿的两页预览（没有在编辑简历就跳过） */
function drawResume(): void {
  const d = state.draft;
  if (!d || d.kind !== 'resume') return;
  drawResumePreviews(root, d.data);
}

let resumePreviewTimer = 0;
/** 打字时别每敲一下就重排两页纸 */
function scheduleResumePreview(): void {
  window.clearTimeout(resumePreviewTimer);
  resumePreviewTimer = window.setTimeout(drawResume, 200);
}

/** 列表里的缩略图：和 3D 场景用的是同一套画法 */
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

/** 编辑面板里的大预览：跟着表单内容实时重画 */
function drawPreview(): void {
  const d = state.draft;
  const canvas = root.querySelector<HTMLCanvasElement>('canvas[data-preview]');
  const ctx = canvas?.getContext('2d');
  if (!d || d.kind === 'password' || d.kind === 'resume' || !canvas || !ctx) return;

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

// ———————————————————— 数据 ————————————————————

async function refresh(): Promise<void> {
  const data = await api.catalog();
  state.tapes = data.tapes;
  state.floppies = data.floppies;
  state.resume = data.resume ?? null;
  render();
}

/** 打开简历编辑器：后台存过的就载入那份，没存过就用代码里的默认值 */
function startResumeEdit(): void {
  // 已经在编辑就别重来，免得冲掉没保存的改动
  if (state.draft?.kind !== 'resume') {
    state.draft = { kind: 'resume', data: cloneResume(state.resume ?? defaultResume()) };
    render();
  }
  document.getElementById('adm-editor')?.scrollIntoView({ block: 'nearest' });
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
        pages: f ? [...f.pages] : [],
        linkUrl: f?.linkUrl ?? '',
        published: f?.published ?? true,
      },
    };
  }
  render();
  document.getElementById('adm-editor')?.scrollIntoView({ block: 'nearest' });
}

async function save(): Promise<void> {
  const d = state.draft;
  if (!d || d.kind === 'password') return;
  try {
    if (d.kind === 'resume') {
      const { resume } = await api.saveResume(d.data);
      state.resume = resume;
      await refresh();
      showMessage('简历已保存，刷新前台点档案袋就能看到', 'ok');
      return;
    }
    if (d.kind === 'tape') {
      if (d.id) await api.updateTape(d.id, d.data);
      else await api.createTape(d.data);
    } else {
      const payload = { ...d.data, linkUrl: d.data.linkUrl.trim() || null };
      if (d.id) await api.updateFloppy(d.id, payload);
      else await api.createFloppy(payload);
    }
    state.draft = null;
    await refresh();
    showMessage('已保存，刷新前台就能看到', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

/** 丢掉后台存的简历，回到代码里那份 */
async function resetResume(): Promise<void> {
  const ok = window.confirm('恢复默认会清掉后台存的这份简历（前台回到代码里那份），继续？');
  if (!ok) return;
  try {
    await api.resetResume();
    state.resume = null;
    state.draft = { kind: 'resume', data: defaultResume() };
    await refresh();
    showMessage('已恢复默认简历', 'ok');
  } catch (err) {
    if (handleAuthError(err)) return;
    showMessage(errText(err), 'error');
  }
}

async function remove(kind: Kind, id: string): Promise<void> {  const target = findItem(kind, id);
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

async function handleFiles(kind: UploadKind, files: FileList): Promise<void> {
  const d = state.draft;
  if (!d || d.kind === 'password' || d.kind === 'resume') return;
  for (const file of Array.from(files)) {
    if (kind === 'page' && d.kind === 'floppy' && d.data.pages.length >= CATALOG_LIMITS.pages) {
      showMessage(`一个项目最多 ${CATALOG_LIMITS.pages} 张图片`, 'error');
      break;
    }
    state.uploading = `正在上传 ${file.name}…`;
    renderEditor();
    try {
      const blob = kind === 'audio' ? file : await prepareImage(file, kind === 'cover' ? 1400 : 2400);
      const url = await api.upload(kind, blob, file.name);
      // 上传期间如果已经切去编辑别的条目，就别把文件挂到旧草稿上
      if (state.draft !== d) return;
      if (kind === 'cover') d.data.coverUrl = url;
      else if (kind === 'audio' && d.kind === 'tape') d.data.audioUrl = url;
      else if (kind === 'page' && d.kind === 'floppy') d.data.pages.push(url);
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
  const pages = d.data.pages;
  if (to < 0 || to >= pages.length) return;
  pages.splice(to, 0, pages.splice(index, 1)[0]);
  renderEditor();
}

// ———————————————————— 事件 ————————————————————

root.addEventListener('click', (e) => {
  // 点简历预览 → 原尺寸打开，方便看清排版
  const preview = (e.target as HTMLElement).closest<HTMLCanvasElement>('canvas[data-resume-page]');
  if (preview) {
    preview.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    }, 'image/png');
    return;
  }

  // 简历面板里的「加一段 / 删掉这段 / 上移下移」
  const rbtn = (e.target as HTMLElement).closest<HTMLElement>('[data-rb]');
  if (rbtn && state.draft?.kind === 'resume') {
    const act = rbtn.dataset.rb ?? '';
    const index = Number(rbtn.dataset.index ?? -1);
    if (act === 'resume-reset') {
      void resetResume();
      return;
    }
    if (applyResumeAction(state.draft.data, act, index)) renderEditor();
    return;
  }

  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!btn) return;
  const act = btn.dataset.act;
  const kind = btn.dataset.kind as Kind | undefined;
  const id = btn.dataset.id ?? '';

  if (act === 'logout') {
    void api.logout().finally(() => {
      state.authed = false;
      state.draft = null;
      render();
    });
  } else if (act === 'password') {
    state.draft = { kind: 'password' };
    renderEditor();
  } else if (act === 'new' && kind) {
    startEdit(kind, null);
  } else if (act === 'edit' && kind) {
    startEdit(kind, id);
  } else if (act === 'edit-resume') {
    startResumeEdit();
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
    if (state.draft && state.draft.kind !== 'password' && state.draft.kind !== 'resume') {
      state.draft.data.coverUrl = null;
      renderEditor();
    }
  } else if (act === 'page-up') {
    movePage(Number(btn.dataset.index), -1);
  } else if (act === 'page-down') {
    movePage(Number(btn.dataset.index), 1);
  } else if (act === 'page-del') {
    if (state.draft?.kind === 'floppy') {
      state.draft.data.pages.splice(Number(btn.dataset.index), 1);
      renderEditor();
    }
  }
});

root.addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const d = state.draft;
  if (!d || d.kind === 'password') return;

  const rpath = el.dataset.rf;
  if (rpath && d.kind === 'resume') {
    applyResumeField(d.data, rpath, el.value);
    scheduleResumePreview();
    return;
  }

  const field = el.dataset.field;
  if (!field) return;
  const data = d.data as unknown as Record<string, unknown>;
  data[field] = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
  drawPreview();
});

root.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const kind = el.dataset.upload as UploadKind | undefined;
  if (kind && el.files && el.files.length > 0) {
    void handleFiles(kind, el.files);
    el.value = '';
  }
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
        state.draft = null;
        renderEditor();
        showMessage('密码已改', 'ok');
      })
      .catch((err: unknown) => showMessage(errText(err), 'error'));
  } else if (name === 'tape' || name === 'floppy' || name === 'resume') {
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
