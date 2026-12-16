#!/usr/bin/env node
/**
 * 书桌作品集的配套后台服务。
 *
 * 零依赖：只用 Node 内置模块，一个进程同时管四件事——
 *   1. /api/catalog            公开读取：前台启动时拉一次，拿后台上传的磁带和软盘
 *   2. /api/admin/*            后台接口：登录、磁带 / 软盘的增删改查与排序
 *   3. /api/admin/upload       上传：磁带封面、软盘封面、项目图片、MP3（请求体就是文件本身）
 *   4. /uploads/* 与 dist/     静态文件：上传的文件和构建好的前台
 *
 * 数据落在磁盘上：data/catalog.json 一份目录 + data/uploads/ 一堆文件，不引入数据库。
 * 管理员只有一个：密码来自环境变量 ADMIN_PASSWORD；没设就首次启动时随机生成，
 * 写进 data/admin-password.txt（权限 600）并在终端打印一次。
 */
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.resolve(process.env.DESK_DATA_DIR || path.join(ROOT, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'catalog.json');
const PASSWORD_FILE = path.join(DATA_DIR, 'admin-password.txt');
const DIST_DIR = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || '127.0.0.1';

const COOKIE = 'desk_admin';
const SESSION_TTL = 7 * 24 * 3600 * 1000;
const ADMIN_HEADER = 'x-desk-admin';

/** 容量上限：后台磁带 15 盘（加内置 5 盘，5 盘一盒、最多排 4 盒）；后台软盘 12 张（加内置 3 张，桌上一摞）；桌面文件 120 项 */
const LIMITS = { tapes: 15, floppies: 5, ambientTracks: 12, photoWall: 10, pages: 40, desktopFiles: 120 };
const UPLOAD_KINDS = {
  cover: { dir: 'cover', max: 12 * 1024 * 1024, group: 'image' },
  page: { dir: 'page', max: 12 * 1024 * 1024, group: 'image' },
  audio: { dir: 'audio', max: 80 * 1024 * 1024, group: 'audio' },
  pdf: { dir: 'pdf', max: 24 * 1024 * 1024, group: 'doc' },
  desktop: { dir: 'desktop', max: 200 * 1024 * 1024, group: 'media' },
};

// ———————————————————— 工具 ————————————————————

const sha256 = (s) => createHash('sha256').update(s).digest();
const sameSecret = (a, b) => timingSafeEqual(sha256(String(a)), sha256(String(b)));
const newId = (prefix) => `${prefix}_${randomBytes(5).toString('hex')}`;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const bad = (message) => new HttpError(400, message);

function json(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, '文件太大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  if (buf.length === 0) return {};
  try {
    const value = JSON.parse(buf.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not object');
    return value;
  } catch {
    throw bad('请求体不是合法的 JSON 对象');
  }
}

const text = (value, max) => {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
};

const color = (value, fallback) =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;

/** 后台上传的文件：认站内 /uploads/ 及已迁移的 /projects/ 静态资源地址 */
const uploadUrl = (value) => {
  if (typeof value !== 'string' || value === '') return null;
  if (/^\/uploads\/(cover|page|audio|pdf|desktop)\/[A-Za-z0-9._-]+$/.test(value)) return value;
  if (/^\/projects\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(value)) return value;
  return null;
};

/** 外部链接：只认 http(s) */
const externalUrl = (value) => {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
};

// ———————————————————— 文件类型 ————————————————————

const startsWith = (buf, bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);

/** 靠文件头（魔数）认类型，不信请求头（仅用文件名扩展名辅助区分 ftyp 容器里的 m4a/mp4） */
function sniff(buf, filenameHint = '') {
  if (buf.length < 12) return null;
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { ext: '.jpg', group: 'image' };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { ext: '.png', group: 'image' };
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8))
    return { ext: '.webp', group: 'image' };
  if (startsWith(buf, [0x47, 0x49, 0x46, 0x38])) return { ext: '.gif', group: 'image' };
  if (startsWith(buf, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = buf.subarray(8, 12).toString('latin1');
    if (brand.startsWith('avif') || brand.startsWith('avis')) return { ext: '.avif', group: 'image' };
    if (brand === 'M4A ' || brand === 'M4B ' || brand === 'f4a ' || /\.m4a$/i.test(filenameHint)) {
      return { ext: '.m4a', group: 'audio' };
    }
    if (brand === 'qt  ') return { ext: '.mov', group: 'video' };
    return { ext: '.mp4', group: 'video' };
  }
  if (startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3])) return { ext: '.webm', group: 'video' };
  if (startsWith(buf, [0x49, 0x44, 0x33])) return { ext: '.mp3', group: 'audio' };
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return { ext: '.mp3', group: 'audio' };
  if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x41, 0x56, 0x45], 8))
    return { ext: '.wav', group: 'audio' };
  if (startsWith(buf, [0x4f, 0x67, 0x67, 0x53])) return { ext: '.ogg', group: 'audio' };
  if (startsWith(buf, [0x66, 0x4c, 0x61, 0x43])) return { ext: '.flac', group: 'audio' };
  if (startsWith(buf, [0x25, 0x50, 0x44, 0x46])) return { ext: '.pdf', group: 'doc' };
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.pdf': 'application/pdf',
};

/** 发文件：支持 Range（Safari 的 <audio> 拖进度必须有 206）、ETag 与静态资源缓存 */
function sendFile(req, res, filePath, { immutable = false, cacheable = false } = {}) {
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('not file');
  } catch {
    json(res, 404, { error: '文件不存在' });
    return;
  }

  const type = MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
  const etag = `"${stat.size.toString(16)}-${Math.round(stat.mtimeMs).toString(16)}"`;
  const headers = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    etag,
    'last-modified': stat.mtime.toUTCString(),
    'cache-control': immutable
      ? 'public, max-age=31536000, immutable'
      : cacheable
        ? 'public, max-age=2592000, stale-while-revalidate=86400'
        : 'no-cache',
  };

  const validators = String(req.headers['if-none-match'] ?? '').split(/\s*,\s*/);
  if (validators.includes(etag)) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    let start = range[1] === '' ? NaN : Number(range[1]);
    let end = range[2] === '' ? NaN : Number(range[2]);
    if (Number.isNaN(start)) {
      // bytes=-N：最后 N 字节
      start = Math.max(0, stat.size - (Number.isNaN(end) ? 0 : end));
      end = stat.size - 1;
    } else if (Number.isNaN(end) || end >= stat.size) {
      end = stat.size - 1;
    }
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'content-range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      'content-range': `bytes ${start}-${end}/${stat.size}`,
      'content-length': end - start + 1,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, 'content-length': stat.size });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

// ———————————————————— 目录存储 ————————————————————

function emptyDb() {
  return {
    version: 1,
    tapes: [],
    floppies: [],
    ambientTracks: [],
    photoWall: [],
    resume: null,
    desktopFiles: [],
    profile: null,
  };
}

function loadDb() {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    const db = emptyDb();
    for (const key of ['tapes', 'floppies', 'ambientTracks', 'photoWall', 'desktopFiles']) {
      if (Array.isArray(raw[key])) db[key] = raw[key].filter((item) => item && typeof item.id === 'string');
    }
    if (raw.resume && typeof raw.resume === 'object') db.resume = raw.resume;
    if (raw.profile && typeof raw.profile === 'object') db.profile = raw.profile;
    return db;
  } catch {
    return emptyDb();
  }
}

const db = loadDb();

/** 写盘串行化：临时文件写完再改名，断电也不会留下半份 JSON */
let writeChain = Promise.resolve();
function saveDb() {
  const payload = JSON.stringify(db, null, 2);
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  writeChain = writeChain
    .then(() => fsp.writeFile(tmp, payload))
    .then(() => fsp.rename(tmp, DB_FILE))
    .catch((err) => console.error('[db] 保存失败：', err));
  return writeChain;
}

const byOrder = (a, b) => a.order - b.order || a.createdAt - b.createdAt;
const sorted = (list) => list.slice().sort(byOrder);

function referencedUrls() {
  const urls = new Set();
  for (const t of db.tapes) {
    if (t.coverUrl) urls.add(t.coverUrl);
    if (t.audioUrl) urls.add(t.audioUrl);
  }
  for (const f of db.floppies) {
    if (f.coverUrl) urls.add(f.coverUrl);
    for (const p of f.pages ?? []) urls.add(p);
    for (const g of f.gallery ?? []) {
      if (g?.image) urls.add(g.image);
    }
  }
  for (const a of db.ambientTracks) {
    if (a.audioUrl) urls.add(a.audioUrl);
  }
  for (const ph of db.photoWall) {
    if (ph.imageUrl) urls.add(ph.imageUrl);
  }
  if (db.resume?.pdfUrl) urls.add(db.resume.pdfUrl);
  for (const p of db.resume?.pages ?? []) urls.add(p);
  if (db.profile?.avatarUrl) urls.add(db.profile.avatarUrl);
  for (const d of db.desktopFiles) {
    if (d.fileUrl) urls.add(d.fileUrl);
    for (const p of d.pages ?? []) urls.add(p);
  }
  return urls;
}

/** 删掉不再被任何条目引用的上传文件 */
async function sweepUploads(candidates) {
  const keep = referencedUrls();
  const uniq = [...new Set(candidates)].filter(
    (url) => typeof url === 'string' && url.startsWith('/uploads/') && !keep.has(url)
  );
  await Promise.all(
    uniq.map(async (url) => {
      const file = path.join(UPLOAD_DIR, url.replace(/^\/uploads\//, ''));
      if (!file.startsWith(UPLOAD_DIR + path.sep)) return;
      await fsp.rm(file, { force: true }).catch(() => {});
    })
  );
}

function urlsOf(kind, item) {
  if (kind === 'tapes') return [item.coverUrl, item.audioUrl];
  if (kind === 'ambientTracks') return [item.audioUrl];
  if (kind === 'photoWall') return [item.imageUrl];
  if (kind === 'desktopFiles') return [item.fileUrl, ...(item.pages ?? [])];
  return [item.coverUrl, ...(item.pages ?? []), ...(item.gallery ?? []).map((g) => g?.image)];
}

// ———————————————————— 校验 ————————————————————

function normPhotoItem(input, existing) {
  const imageUrl = uploadUrl(input?.imageUrl ?? existing?.imageUrl);
  if (!imageUrl || !/^\/uploads\/(cover|page)\//.test(imageUrl)) {
    throw bad('照片墙条目必须包含有效的图片文件');
  }
  return {
    id: existing?.id ?? newId('photo'),
    imageUrl,
    caption: text(input?.caption ?? existing?.caption ?? '', 40),
    order: existing?.order ?? db.photoWall.length,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

function normAmbientTrack(input, existing) {
  const title = text(input?.title ?? '', 60) || existing?.title || '未命名音轨';
  const audioUrl = uploadUrl(input?.audioUrl ?? existing?.audioUrl);
  if (!audioUrl || !audioUrl.startsWith('/uploads/audio/')) {
    throw bad('背景音乐音轨必须包含有效的音频文件');
  }
  const rawVol = Number(input?.volume);
  const volume = Number.isFinite(rawVol)
    ? Math.max(0, Math.min(1, Math.round(rawVol * 100) / 100))
    : existing?.volume ?? 0.5;
  return {
    id: existing?.id ?? newId('ambient'),
    title,
    audioUrl,
    volume,
    enabled: input?.enabled !== false,
    order: existing?.order ?? db.ambientTracks.length,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

function normTape(input, existing) {
  const title = text(input.title, 60);
  if (!title) throw bad('磁带标题不能为空');
  return {
    id: existing?.id ?? newId('tape'),
    title,
    coverUrl: uploadUrl(input.coverUrl),
    audioUrl: uploadUrl(input.audioUrl),
    accentColor: color(input.accentColor, existing?.accentColor ?? '#e2622b'),
    published: input.published !== false,
    order: existing?.order ?? db.tapes.length,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

function normFloppy(input, existing) {
  const title = text(input.title, 80);
  if (!title) throw bad('项目标题不能为空');

  const rawGallery = Array.isArray(input.gallery)
    ? input.gallery
        .map((g) => {
          const image = uploadUrl(g?.image);
          if (!image) return null;
          return {
            image,
            title: text(g?.title ?? '', 80),
            caption: typeof g?.caption === 'string' ? g.caption.trim().slice(0, 600) : '',
          };
        })
        .filter(Boolean)
        .slice(0, LIMITS.pages)
    : [];

  const pages = Array.isArray(input.pages)
    ? [...new Set(input.pages.map(uploadUrl).filter(Boolean))].slice(0, LIMITS.pages)
    : rawGallery.map((g) => g.image);

  if (Array.isArray(input.pages) && input.pages.length > LIMITS.pages) {
    throw bad(`一个项目最多 ${LIMITS.pages} 张图片`);
  }

  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => text(t, 28)).filter(Boolean).slice(0, 12)
    : [];

  const metrics = Array.isArray(input.metrics)
    ? input.metrics
        .map((m) => ({ value: text(m?.value ?? '', 30), label: text(m?.label ?? '', 60) }))
        .filter((m) => m.value || m.label)
        .slice(0, 8)
    : [];

  const challenges = Array.isArray(input.challenges)
    ? input.challenges
        .map((c) => ({
          title: text(c?.title ?? '', 80),
          problem: typeof c?.problem === 'string' ? c.problem.trim().slice(0, 800) : '',
          solution: typeof c?.solution === 'string' ? c.solution.trim().slice(0, 1000) : '',
        }))
        .filter((c) => c.title || c.problem || c.solution)
        .slice(0, 10)
    : [];

  return {
    id: existing?.id ?? newId('floppy'),
    title,
    shortTitle: text(input.shortTitle, 24) || title.slice(0, 12),
    period: text(input.period, 40),
    role: text(input.role, 60),
    summary: typeof input.summary === 'string' ? input.summary.trim().slice(0, 600) : '',
    accentColor: color(input.accentColor, existing?.accentColor ?? '#2f6fed'),
    coverUrl: uploadUrl(input.coverUrl),
    coverFit: input.coverFit === 'contain' ? 'contain' : 'cover',
    pages: rawGallery.length > 0 ? rawGallery.map((g) => g.image) : pages,
    linkUrl: externalUrl(input.linkUrl),
    linkLabel: text(input.linkLabel ?? '', 30),
    highlight: text(input.highlight ?? '', 40),
    tags,
    background: typeof input.background === 'string' ? input.background.trim().slice(0, 2000) : '',
    problem: typeof input.problem === 'string' ? input.problem.trim().slice(0, 2000) : '',
    metrics,
    gallery: rawGallery,
    challenges,
    published: input.published !== false,
    order: existing?.order ?? db.floppies.length,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

function normProfile(input) {
  const name = text(input?.name ?? '', 40);
  if (!name) throw bad('姓名不能为空');
  const links = Array.isArray(input?.links)
    ? input.links
        .map((l) => ({ label: text(l?.label ?? '', 30), url: externalUrl(l?.url ?? '') }))
        .filter((l) => l.label && l.url)
        .slice(0, 8)
    : [];
  const skills = Array.isArray(input?.skills)
    ? input.skills.map((s) => text(s, 30)).filter(Boolean).slice(0, 24)
    : [];
  const jobs = Array.isArray(input?.jobs)
    ? input.jobs
        .map((j) => ({
          company: text(j?.company ?? '', 60),
          role: text(j?.role ?? '', 60),
          period: text(j?.period ?? '', 40),
          bullets: Array.isArray(j?.bullets)
            ? j.bullets.map((b) => (typeof b === 'string' ? b.trim().slice(0, 300) : '')).filter(Boolean).slice(0, 8)
            : [],
        }))
        .filter((j) => j.company || j.role)
        .slice(0, 15)
    : [];
  return {
    name,
    role: text(input?.role ?? '', 80),
    status: text(input?.status ?? '', 80),
    city: text(input?.city ?? '', 30),
    intro: typeof input?.intro === 'string' ? input.intro.trim().slice(0, 1000) : '',
    avatarUrl: uploadUrl(input?.avatarUrl),
    email: text(input?.email ?? '', 80),
    wechat: text(input?.wechat ?? '', 60),
    phone: text(input?.phone ?? '', 40),
    links,
    skills,
    jobs,
  };
}

const DESKTOP_KINDS = new Set(['folder', 'image', 'pdf', 'audio', 'video', 'text']);

function isAncestorDesktopFolder(possibleAncestorId, nodeId) {
  let cur = possibleAncestorId;
  const seen = new Set();
  while (cur) {
    if (cur === nodeId) return true;
    if (seen.has(cur)) return true;
    seen.add(cur);
    const hit = db.desktopFiles.find((d) => d.id === cur);
    cur = hit?.parentId ?? null;
  }
  return false;
}

function normDesktopFile(input, existing) {
  const kind = DESKTOP_KINDS.has(input.kind) ? input.kind : existing?.kind;
  if (!kind) throw bad('桌面条目类型不合法');
  const name = text(input.name, 80);
  if (!name) throw bad('名称不能为空');

  let parentId = null;
  if (typeof input.parentId === 'string' && input.parentId.trim() !== '') {
    const pid = input.parentId.trim();
    const folder = db.desktopFiles.find((d) => d.id === pid && d.kind === 'folder');
    if (!folder) throw bad('目标父文件夹不存在');
    if (existing && isAncestorDesktopFolder(pid, existing.id)) {
      throw bad('不能把文件夹移动到它自己或子文件夹里');
    }
    parentId = pid;
  }

  let fileUrl = null;
  let pages = [];
  if (kind === 'pdf') {
    if (Array.isArray(input.pages)) {
      pages = input.pages
        .map((p) => uploadUrl(p))
        .filter((u) => u && /^\/uploads\/(page|desktop)\//.test(u))
        .slice(0, 120);
    } else if (existing?.pages) {
      pages = existing.pages.slice(0, 120);
    }
    fileUrl = uploadUrl(input.fileUrl);
    if (!fileUrl && pages.length === 0) throw bad('PDF 需要先上传或转换为 WebP 页图');
  } else if (kind !== 'folder' && kind !== 'text') {
    fileUrl = uploadUrl(input.fileUrl);
    if (!fileUrl) throw bad('媒体文件需要先上传');
  }

  return {
    id: existing?.id ?? newId('df'),
    parentId,
    name,
    kind,
    fileUrl,
    ...(kind === 'pdf' && pages.length > 0 ? { pages } : {}),
    fileName: kind === 'folder' || kind === 'text' ? null : text(input.fileName ?? '', 120) || name,
    fileSize: kind === 'folder' || kind === 'text' ? 0 : Math.max(0, Number(input.fileSize) || 0),
    textContent: kind === 'text' && typeof input.textContent === 'string' ? input.textContent.slice(0, 8000) : '',
    published: input.published !== false,
    order: existing?.order ?? db.desktopFiles.length,
    createdAt: existing?.createdAt ?? Date.now(),
    updatedAt: Date.now(),
  };
}

const publicItem = (item) => {
  const { order, createdAt, updatedAt, ...rest } = item;
  void order;
  void createdAt;
  void updatedAt;
  return rest;
};

const publicCatalog = () => ({
  tapes: sorted(db.tapes.filter((t) => t.published)).map(publicItem),
  floppies: sorted(db.floppies.filter((f) => f.published)).map(publicItem),
  ambientTracks: sorted(db.ambientTracks.filter((a) => a.enabled && a.audioUrl)).map(publicItem),
  photoWall: sorted(db.photoWall.filter((ph) => ph.imageUrl)).map(publicItem),
  resume: db.resume,
  desktopFiles: sorted(db.desktopFiles.filter((d) => d.published)).map(publicItem),
  profile: db.profile,
});

// ———————————————————— 简历 ————————————————————

/** 纯文本：空白折叠 + 长度封顶 */
const para = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** 简历：保留原 PDF（供下载），并可选附带预先转好的 WebP 预览页（供 3D 档案袋极速贴图） */
function normResume(input) {
  const pdfUrl = typeof input?.pdfUrl === 'string' ? input.pdfUrl.trim() : '';
  if (!pdfUrl) throw bad('简历需要一份 PDF');
  if (!/^\/uploads\/pdf\/[A-Za-z0-9._-]+\.pdf$/i.test(pdfUrl)) throw bad('简历只接受上传的 PDF 文件');
  const fileName = para(input.fileName, 80).replace(/[\\/]/g, '') || '简历.pdf';
  const pages = Array.isArray(input.pages)
    ? input.pages
        .map((p) => uploadUrl(p))
        .filter((u) => u && /^\/uploads\/page\/[A-Za-z0-9._-]+$/i.test(u))
        .slice(0, 6)
    : [];
  return pages.length > 0 ? { pdfUrl, fileName, pages } : { pdfUrl, fileName };
}

// ———————————————————— 登录 ————————————————————

function loadPassword() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (process.env.ADMIN_PASSWORD) return { value: process.env.ADMIN_PASSWORD, source: 'env' };
  try {
    const value = fs.readFileSync(PASSWORD_FILE, 'utf8').trim();
    if (value) return { value, source: 'file' };
  } catch {
    // 还没有密码文件：下面生成
  }
  const value = randomBytes(9).toString('base64url');
  fs.writeFileSync(PASSWORD_FILE, `${value}\n`, { mode: 0o600 });
  return { value, source: 'file', generated: true };
}

let password = loadPassword();

const sessions = new Map();
const failures = new Map();

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthed(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return false;
  const until = sessions.get(token);
  if (!until) return false;
  if (until < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function isSecure(req) {
  return process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
}

function sessionCookie(token, req) {
  const parts = [
    `${COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL / 1000)}`,
  ];
  if (isSecure(req)) parts.push('Secure');
  return parts.join('; ');
}

/** 写操作必须带自定义头 + 同源：挡住别的网站拿你的登录态发请求 */
function guardMutation(req) {
  if (req.headers[ADMIN_HEADER] !== '1') throw new HttpError(403, '缺少后台请求头');
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    originHost = '';
  }
  // 反向代理（Vite 开发代理、nginx）可能改写 Host：优先信它转发过来的原 Host。
  // 代理把 Host 改掉了、又没转发原 Host 的话，用 ADMIN_ORIGINS 显式放行。
  const forwarded = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
  const expected = forwarded || String(req.headers.host ?? '');
  const allowed = String(process.env.ADMIN_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (originHost !== expected && !allowed.includes(originHost)) {
    console.warn(`[csrf] 拒绝：Origin=${originHost} Host=${req.headers.host} X-Forwarded-Host=${forwarded}`);
    throw new HttpError(403, '跨站请求被拒绝');
  }
}

function requireAdmin(req) {
  if (!isAuthed(req)) throw new HttpError(401, '请先登录后台');
}

// ———————————————————— 路由 ————————————————————

async function handleApi(req, res, url) {
  const { pathname } = url;
  const method = req.method ?? 'GET';

  if (pathname === '/api/health' && method === 'GET') {
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/catalog' && method === 'GET') {
    json(res, 200, publicCatalog());
    return;
  }

  if (pathname === '/api/admin/session' && method === 'GET') {
    json(res, 200, { authed: isAuthed(req) });
    return;
  }

  if (pathname === '/api/admin/login' && method === 'POST') {
    guardMutation(req);
    const ip = req.socket.remoteAddress ?? '?';
    const now = Date.now();
    const record = failures.get(ip);
    if (record && record.until > now && record.count >= 8) {
      throw new HttpError(429, '试错次数太多，请 5 分钟后再试');
    }
    const body = await readJson(req);
    if (!sameSecret(body.password ?? '', password.value)) {
      const next = record && record.until > now ? record : { count: 0, until: now + 5 * 60 * 1000 };
      next.count += 1;
      failures.set(ip, next);
      throw new HttpError(401, '密码不对');
    }
    failures.delete(ip);
    const token = randomBytes(32).toString('hex');
    sessions.set(token, now + SESSION_TTL);
    json(res, 200, { authed: true }, { 'set-cookie': sessionCookie(token, req) });
    return;
  }

  if (pathname === '/api/admin/logout' && method === 'POST') {
    guardMutation(req);
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) sessions.delete(token);
    json(res, 200, { authed: false }, { 'set-cookie': sessionCookie('', req).replace(/Max-Age=\d+/, 'Max-Age=0') });
    return;
  }

  if (pathname === '/api/admin/password' && method === 'PUT') {
    guardMutation(req);
    requireAdmin(req);
    const body = await readJson(req);
    if (!sameSecret(body.current ?? '', password.value)) throw new HttpError(401, '当前密码不对');
    if (password.source === 'env') throw bad('密码由环境变量 ADMIN_PASSWORD 管理，请改环境变量后重启');
    const next = typeof body.next === 'string' ? body.next.trim() : '';
    if (next.length < 8) throw bad('新密码至少 8 位');
    await fsp.writeFile(PASSWORD_FILE, `${next}\n`, { mode: 0o600 });
    password = { value: next, source: 'file' };
    json(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/admin/upload' && method === 'PUT') {
    guardMutation(req);
    requireAdmin(req);
    const kind = url.searchParams.get('kind') ?? '';
    const filenameHint = url.searchParams.get('filename') ?? '';
    const spec = UPLOAD_KINDS[kind];
    if (!spec) throw bad('上传类型只能是 cover / page / audio / pdf / desktop');
    const buf = await readBody(req, spec.max);
    if (buf.length === 0) throw bad('文件是空的');
    let type = sniff(buf, filenameHint);
    if (type && spec.group === 'audio' && type.ext === '.mp4') {
      type = { ext: '.m4a', group: 'audio' };
    }
    const valid =
      type &&
      (spec.group === 'media'
        ? type.group === 'image' || type.group === 'doc' || type.group === 'audio' || type.group === 'video'
        : type.group === spec.group);
    if (!valid) {
      throw bad(
        spec.group === 'image'
          ? '只支持 JPG / PNG / WebP / GIF / AVIF 图片'
          : spec.group === 'audio'
            ? '只支持 MP3 / M4A / WAV / OGG / FLAC 音频'
            : spec.group === 'media'
              ? '只支持 图片 / PDF / 音乐 / 视频（MP4 / MOV / WebM）文件'
              : '只支持 PDF 文件'
      );
    }
    const dir = path.join(UPLOAD_DIR, spec.dir);
    await fsp.mkdir(dir, { recursive: true });
    const name = `${Date.now().toString(36)}-${randomBytes(4).toString('hex')}${type.ext}`;
    await fsp.writeFile(path.join(dir, name), buf);
    json(res, 201, { url: `/uploads/${spec.dir}/${name}`, group: type.group, ext: type.ext, bytes: buf.length });
    return;
  }

  if (pathname === '/api/admin/reorder' && method === 'POST') {
    guardMutation(req);
    requireAdmin(req);
    const body = await readJson(req);
    const kind =
      body.kind === 'tapes' ||
      body.kind === 'floppies' ||
      body.kind === 'photoWall' ||
      body.kind === 'desktopFiles'
        ? body.kind
        : null;
    if (!kind || !Array.isArray(body.ids)) throw bad('kind 只能是 tapes / floppies / photoWall / desktopFiles，ids 必须是数组');
    const rank = new Map(body.ids.map((id, i) => [id, i]));
    db[kind].forEach((item) => {
      if (rank.has(item.id)) item.order = rank.get(item.id);
    });
    // 没出现在 ids 里的条目排到后面，保持相对顺序
    db[kind]
      .filter((item) => !rank.has(item.id))
      .sort(byOrder)
      .forEach((item, i) => {
        item.order = body.ids.length + i;
      });
    await saveDb();
    json(res, 200, { items: sorted(db[kind]) });
    return;
  }

  if (pathname === '/api/admin/catalog' && method === 'GET') {
    requireAdmin(req);
    json(res, 200, {
      tapes: sorted(db.tapes),
      floppies: sorted(db.floppies),
      ambientTracks: sorted(db.ambientTracks),
      photoWall: sorted(db.photoWall),
      resume: db.resume,
      desktopFiles: sorted(db.desktopFiles),
      profile: db.profile,
    });
    return;
  }

  if (pathname === '/api/admin/profile') {
    guardMutation(req);
    requireAdmin(req);
    if (method === 'GET') {
      json(res, 200, { profile: db.profile });
      return;
    }
    if (method === 'PUT') {
      const oldAvatar = db.profile?.avatarUrl ?? null;
      db.profile = normProfile(await readJson(req));
      await saveDb();
      if (oldAvatar && oldAvatar !== db.profile.avatarUrl) await sweepUploads([oldAvatar]);
      json(res, 200, { profile: db.profile });
      return;
    }
  }

  if (pathname === '/api/admin/resume') {
    guardMutation(req);
    requireAdmin(req);
    if (method === 'GET') {
      json(res, 200, { resume: db.resume });
      return;
    }
    if (method === 'PUT') {
      const oldUrls = [db.resume?.pdfUrl, ...(db.resume?.pages ?? [])];
      db.resume = normResume(await readJson(req));
      await saveDb();
      await sweepUploads(oldUrls);
      json(res, 200, { resume: db.resume });
      return;
    }
  }

  if (pathname === '/api/admin/resume/reset' && method === 'POST') {
    guardMutation(req);
    requireAdmin(req);
    const oldUrls = [db.resume?.pdfUrl, ...(db.resume?.pages ?? [])];
    db.resume = null;
    await saveDb();
    await sweepUploads(oldUrls);
    json(res, 200, { resume: null });
    return;
  }

  const itemMatch = /^\/api\/admin\/(tapes|floppies)(?:\/([A-Za-z0-9_-]+))?$/.exec(pathname);
  if (itemMatch) {
    guardMutation(req);
    requireAdmin(req);
    const kind = itemMatch[1];
    const id = itemMatch[2];
    const list = db[kind];
    const norm = kind === 'tapes' ? normTape : normFloppy;

    if (!id && method === 'POST') {
      if (list.length >= LIMITS[kind]) {
        throw bad(kind === 'tapes' ? `磁带最多 ${LIMITS.tapes} 盘` : `软盘最多 ${LIMITS.floppies} 张`);
      }
      const item = norm(await readJson(req), null);
      list.push(item);
      await saveDb();
      json(res, 201, { item });
      return;
    }

    if (id) {
      const index = list.findIndex((item) => item.id === id);
      if (index < 0) throw new HttpError(404, '条目不存在');

      if (method === 'PUT') {
        const before = list[index];
        const item = norm(await readJson(req), before);
        list[index] = item;
        await saveDb();
        await sweepUploads(urlsOf(kind, before));
        json(res, 200, { item });
        return;
      }

      if (method === 'DELETE') {
        const [removed] = list.splice(index, 1);
        await saveDb();
        await sweepUploads(urlsOf(kind, removed));
        json(res, 200, { ok: true });
        return;
      }
    }
  }

  const ambientMatch = /^\/api\/admin\/ambient-tracks(?:\/([A-Za-z0-9_-]+))?$/.exec(pathname);
  if (ambientMatch) {
    guardMutation(req);
    requireAdmin(req);
    const id = ambientMatch[1];

    if (!id && method === 'GET') {
      json(res, 200, { items: sorted(db.ambientTracks) });
      return;
    }

    if (!id && method === 'POST') {
      if (db.ambientTracks.length >= LIMITS.ambientTracks) {
        throw bad(`背景音乐最多 ${LIMITS.ambientTracks} 条音轨`);
      }
      const item = normAmbientTrack(await readJson(req), null);
      db.ambientTracks.push(item);
      await saveDb();
      json(res, 201, { item });
      return;
    }

    if (id) {
      const index = db.ambientTracks.findIndex((item) => item.id === id);
      if (index < 0) throw new HttpError(404, '音轨不存在');

      if (method === 'PUT') {
        const before = db.ambientTracks[index];
        const item = normAmbientTrack(await readJson(req), before);
        db.ambientTracks[index] = item;
        await saveDb();
        await sweepUploads(urlsOf('ambientTracks', before));
        json(res, 200, { item });
        return;
      }

      if (method === 'DELETE') {
        const [removed] = db.ambientTracks.splice(index, 1);
        await saveDb();
        await sweepUploads(urlsOf('ambientTracks', removed));
        json(res, 200, { ok: true });
        return;
      }
    }
  }

  const photoWallMatch = /^\/api\/admin\/photo-wall(?:\/([A-Za-z0-9_-]+))?$/.exec(pathname);
  if (photoWallMatch) {
    guardMutation(req);
    requireAdmin(req);
    const id = photoWallMatch[1];

    if (!id && method === 'GET') {
      json(res, 200, { items: sorted(db.photoWall) });
      return;
    }

    if (!id && method === 'POST') {
      if (db.photoWall.length >= LIMITS.photoWall) {
        throw bad(`照片墙最多 ${LIMITS.photoWall} 张照片`);
      }
      const item = normPhotoItem(await readJson(req), null);
      db.photoWall.push(item);
      await saveDb();
      json(res, 201, { item });
      return;
    }

    if (id) {
      const index = db.photoWall.findIndex((item) => item.id === id);
      if (index < 0) throw new HttpError(404, '照片不存在');

      if (method === 'PUT') {
        const before = db.photoWall[index];
        const item = normPhotoItem(await readJson(req), before);
        db.photoWall[index] = item;
        await saveDb();
        await sweepUploads(urlsOf('photoWall', before));
        json(res, 200, { item });
        return;
      }

      if (method === 'DELETE') {
        const [removed] = db.photoWall.splice(index, 1);
        await saveDb();
        await sweepUploads(urlsOf('photoWall', removed));
        json(res, 200, { ok: true });
        return;
      }
    }
  }

  const desktopMatch = /^\/api\/admin\/desktop-files(?:\/([A-Za-z0-9_-]+))?$/.exec(pathname);
  if (desktopMatch) {
    guardMutation(req);
    requireAdmin(req);
    const id = desktopMatch[1];

    if (!id && method === 'GET') {
      json(res, 200, { items: sorted(db.desktopFiles) });
      return;
    }

    if (!id && method === 'POST') {
      if (db.desktopFiles.length >= LIMITS.desktopFiles) {
        throw bad(`桌面文件与文件夹总数最多 ${LIMITS.desktopFiles} 项`);
      }
      const item = normDesktopFile(await readJson(req), null);
      db.desktopFiles.push(item);
      await saveDb();
      json(res, 201, { item });
      return;
    }

    if (id) {
      const index = db.desktopFiles.findIndex((item) => item.id === id);
      if (index < 0) throw new HttpError(404, '条目不存在');

      if (method === 'PUT') {
        const before = db.desktopFiles[index];
        const item = normDesktopFile(await readJson(req), before);
        db.desktopFiles[index] = item;
        await saveDb();
        await sweepUploads([before.fileUrl, ...(before.pages ?? [])]);
        json(res, 200, { item });
        return;
      }

      if (method === 'DELETE') {
        // 删文件夹时把里面的子条目一起删掉，并清理孤立的上传文件
        const removeIds = new Set([id]);
        let added = true;
        while (added) {
          added = false;
          for (const d of db.desktopFiles) {
            if (d.parentId && removeIds.has(d.parentId) && !removeIds.has(d.id)) {
              removeIds.add(d.id);
              added = true;
            }
          }
        }
        const candidateUrls = [];
        db.desktopFiles = db.desktopFiles.filter((d) => {
          if (removeIds.has(d.id)) {
            if (d.fileUrl) candidateUrls.push(d.fileUrl);
            for (const p of d.pages ?? []) candidateUrls.push(p);
            return false;
          }
          return true;
        });
        await saveDb();
        await sweepUploads(candidateUrls);
        json(res, 200, { ok: true, deleted: [...removeIds] });
        return;
      }
    }
  }

  throw new HttpError(404, '接口不存在');
}

function handleStatic(req, res, url) {
  const { pathname } = url;
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    json(res, 405, { error: '方法不允许' });
    return;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    json(res, 400, { error: '路径不合法' });
    return;
  }

  if (decoded.startsWith('/uploads/')) {
    const file = path.resolve(UPLOAD_DIR, decoded.slice('/uploads/'.length));
    if (!file.startsWith(UPLOAD_DIR + path.sep)) {
      json(res, 403, { error: '越界访问' });
      return;
    }
    sendFile(req, res, file, { immutable: true });
    return;
  }

  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    json(res, 503, { error: '还没有构建前台（先运行 npm run build），或用 Vite 开发服务器访问' });
    return;
  }

  let rel = decoded === '/' ? 'index.html' : decoded === '/admin' || decoded === '/admin/' ? 'admin.html' : decoded.slice(1);
  let file = path.resolve(DIST_DIR, rel);
  if (!file.startsWith(DIST_DIR + path.sep)) {
    json(res, 403, { error: '越界访问' });
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    // 未知路径回首页；后台是单页应用，/admin/xxx 也回后台页
    file = decoded.startsWith('/admin/')
      ? path.join(DIST_DIR, 'admin.html')
      : path.join(DIST_DIR, 'index.html');
  }
  const cacheable = ['/models/', '/textures/', '/images/', '/projects/'].some((prefix) => decoded.startsWith(prefix));
  sendFile(req, res, file, { immutable: decoded.startsWith('/assets/'), cacheable });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const run = url.pathname.startsWith('/api/') ? handleApi : handleStatic;
  Promise.resolve(run(req, res, url)).catch((err) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    const status = err instanceof HttpError ? err.status : 500;
    if (status >= 500) console.error('[error]', req.method, url.pathname, err);
    json(res, status, { error: status >= 500 ? '服务器内部错误' : err.message });
  });
});

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
server.listen(PORT, HOST, () => {
  console.log(`书桌后台已启动：http://${HOST}:${PORT}`);
  console.log(`  后台页面  http://${HOST}:${PORT}/admin`);
  console.log(`  数据目录  ${DATA_DIR}`);
  if (password.generated) {
    console.log(`  管理员密码（首次生成，已写入 ${PASSWORD_FILE}）：${password.value}`);
  } else if (password.source === 'env') {
    console.log('  管理员密码来自环境变量 ADMIN_PASSWORD');
  } else {
    console.log(`  管理员密码见 ${PASSWORD_FILE}`);
  }
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.log('  提示：dist/ 还没构建，前台请继续用 Vite（npm run dev），接口已可访问');
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
