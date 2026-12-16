import { BUILTIN_PROJECTS, type ProjectItem } from './projects';
import { BUILTIN_TAPES, tapeFromRemote, type TapeSpec } from './tapeArt';
import { RESUME } from './resume';
import { PROFILE } from './profile';
import type {
  CatalogResponse,
  DesktopNode,
  RemoteAmbientTrack,
  RemoteFloppy,
  RemotePhotoItem,
  RemoteResume,
  SiteProfile,
} from '../types/catalog';

let projects: ProjectItem[] = [...BUILTIN_PROJECTS];
let tapes: TapeSpec[] = [...BUILTIN_TAPES];
let ambientTracks: RemoteAmbientTrack[] = [];
let photoWall: RemotePhotoItem[] = [];
let resumePdf: RemoteResume | null = null;
let desktopFiles: DesktopNode[] = [];

export function getDefaultSiteProfile(): SiteProfile {
  const email = PROFILE.email || RESUME.contact.find((c) => c.includes('@')) || '';
  const phone = RESUME.contact.find((c) => !c.includes('@')) || '';
  return {
    name: PROFILE.name || RESUME.name,
    role: PROFILE.role || RESUME.title,
    status: '正在寻找 AI 产品经理 / 交互设计机会 · 北京',
    city: PROFILE.city || '北京',
    intro: PROFILE.intro || RESUME.strengths[0] || '',
    avatarUrl: null,
    email,
    wechat: PROFILE.wechat || '',
    phone,
    links: PROFILE.links.length ? [...PROFILE.links] : [],
    skills: ['AI 产品设计', '交互架构', 'B端 SaaS', '无限画布', '0→1 落地', '数据度量', '设计规范', 'Figma'],
    jobs: RESUME.jobs.map((j) => ({ ...j, bullets: [...j.bullets] })),
  };
}

let siteProfile: SiteProfile = getDefaultSiteProfile();

export const getProjects = (): ProjectItem[] => projects;
export const getTapes = (): TapeSpec[] => tapes;
export const getAmbientTracks = (): RemoteAmbientTrack[] => ambientTracks;
export const getPhotoWall = (): RemotePhotoItem[] => photoWall;
export const getResumePdf = (): RemoteResume | null => resumePdf;
export const getDesktopFiles = (): DesktopNode[] => desktopFiles;
export const getSiteProfile = (): SiteProfile => siteProfile;

export function getProjectById(id: string): ProjectItem | undefined {
  return projects.find((p) => p.id === id || p.slug === id);
}

/** 后台上传的一张软盘 -> 前台的 ProjectItem */
export function floppyToProject(f: RemoteFloppy): ProjectItem {
  const gallery = Array.isArray(f.gallery) && f.gallery.length > 0 ? f.gallery : null;
  const pageList = gallery
    ? gallery.map((g, i) => ({
        page: i + 1,
        title: g.title || `作品展示 · 第 ${i + 1} 部分`,
        image: g.image,
        caption: g.caption || `${f.title} — 第 ${i + 1} / ${gallery.length} 页`,
      }))
    : f.pages.map((image, i) => ({
        page: i + 1,
        title: `作品展示 · 第 ${i + 1} 部分`,
        image,
        caption: `${f.title} — 第 ${i + 1} / ${f.pages.length} 页`,
      }));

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
    coverImage: f.coverUrl ?? pageList[0]?.image,
    floppyCover: f.coverUrl ?? undefined,
    floppyCoverFit: f.coverFit,
    linkUrl: f.linkUrl ?? undefined,
    linkLabel: f.linkLabel || undefined,
    highlight: f.highlight || undefined,
    tags: Array.isArray(f.tags) ? f.tags : undefined,
    background: f.background || undefined,
    problem: f.problem || undefined,
    metrics: Array.isArray(f.metrics) ? f.metrics : undefined,
    gallery: gallery ?? undefined,
    challenges: Array.isArray(f.challenges) ? f.challenges : undefined,
    isRemote: true,
    pages: pageList,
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
    // 软盘与磁带都只认后台这份目录，确保前后台增删改与排序完全同步
    projects = data.floppies.map(floppyToProject);
    tapes = data.tapes.map(tapeFromRemote);
    ambientTracks = Array.isArray(data.ambientTracks) ? data.ambientTracks : [];
    photoWall = Array.isArray(data.photoWall) ? data.photoWall : [];
    // 后台传过简历 PDF 就贴 PDF，没传就保持内置那份文字排版
    resumePdf = data.resume && typeof data.resume.pdfUrl === 'string' ? data.resume : null;
    desktopFiles = Array.isArray(data.desktopFiles) ? data.desktopFiles : [];
    if (data.profile && typeof data.profile === 'object') {
      siteProfile = { ...getDefaultSiteProfile(), ...data.profile };
    }
  } catch {
    // 后台没开 / 纯静态托管：只用内置内容
  }
}
