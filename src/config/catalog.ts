import { BUILTIN_PROJECTS, type ProjectItem } from './projects';
import { BUILTIN_TAPES, tapeFromRemote, type TapeSpec } from './tapeArt';
import type { CatalogResponse, RemoteFloppy, RemoteResume } from '../types/catalog';

/**
 * 运行时目录 = 内置内容 + 后台上传的内容。
 *
 * 页面启动时先 await loadCatalog()：拉 /api/catalog，把后台新增的软盘、磁带合并进来；
 * 之后场景、屏内桌面、阅读器、简版页都从这里读。拉不到（纯静态托管、后台没开）就只用内置内容，
 * 前台照常能用。
 *
 * 磁带是例外：只要后台连得上，磁带盒里就只放后台那份（原来那 5 盘内置磁带已经导进后台，
 * 可以在后台改标题、换音乐、删除），内置 5 盘只在后台连不上时兜底。
 */

let projects: ProjectItem[] = [...BUILTIN_PROJECTS];
let tapes: TapeSpec[] = [...BUILTIN_TAPES];
/** 后台上传的那份简历 PDF；没有就是 null */
let resumePdf: RemoteResume | null = null;

export const getProjects = (): ProjectItem[] => projects;
export const getTapes = (): TapeSpec[] => tapes;
export const getResumePdf = (): RemoteResume | null => resumePdf;

export function getProjectById(id: string): ProjectItem | undefined {
  return projects.find((p) => p.id === id || p.slug === id);
}

/** 后台上传的一张软盘 -> 前台的 ProjectItem */
export function floppyToProject(f: RemoteFloppy): ProjectItem {
  const total = f.pages.length;
  return {
    id: f.id,
    tapeMeshName: `floppy_${f.id}`,
    labelMeshName: `floppy_label_${f.id}`,
    slug: f.id,
    title: f.title,
    shortTitle: f.shortTitle,
    period: f.period,
    role: f.role,
    summary: f.summary,
    accentColor: f.accentColor,
    floppyCover: f.coverUrl ?? undefined,
    floppyCoverFit: f.coverFit,
    linkUrl: f.linkUrl ?? undefined,
    isRemote: true,
    pages: f.pages.map((image, i) => ({
      page: i + 1,
      title: `作品展示 · 第 ${i + 1} 部分`,
      image,
      caption: `${f.title} — 第 ${i + 1} / ${total} 页`,
    })),
  };
}

/** 拉一次后台目录并合并；任何失败都静默退回内置内容 */
export async function loadCatalog(): Promise<void> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    const res = await fetch('/api/catalog', { cache: 'no-store', signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return;
    const data = (await res.json()) as CatalogResponse;
    if (!Array.isArray(data.tapes) || !Array.isArray(data.floppies)) return;
    projects = [...BUILTIN_PROJECTS, ...data.floppies.map(floppyToProject)];
    // 磁带只认后台这份：原来那 5 盘内置磁带已经在后台目录里，可以改、可以换音乐、可以删
    tapes = data.tapes.map(tapeFromRemote);
    // 后台传过简历 PDF 就贴 PDF，没传就保持内置那份文字排版
    resumePdf = data.resume && typeof data.resume.pdfUrl === 'string' ? data.resume : null;
  } catch {
    // 后台没开 / 纯静态托管：只用内置内容
  }
}
