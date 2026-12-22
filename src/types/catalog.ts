/**
 * 后台目录的数据形状。
 * 服务端返回什么、前台和后台页面怎么读，都以这里为准。
 */

/** 后台新增的一盘磁带：封面 + MP3 */
export interface RemoteTape {
  id: string;
  title: string;
  /** 磁带标签上的封面图（/uploads/cover/…），没有就画程序化标签 */
  coverUrl: string | null;
  /** MP3 / M4A 等音频（/uploads/audio/…），没有就放内置的合成曲 */
  audioUrl: string | null;
  /** 标签和侧脊的底色 */
  accentColor: string;
  published: boolean;
}

export interface ProjectMetric {
  value: string;
  label: string;
}

export interface ProjectGalleryItem {
  image: string;
  title: string;
  caption: string;
}

export interface ProjectChallenge {
  title: string;
  problem: string;
  solution: string;
}

/** 后台新增的一张软盘：封面 + 结构化项目案例 */
export interface RemoteFloppy {
  id: string;
  title: string;
  /** 盘面标签上的短标题（没上传封面时显示） */
  shortTitle: string;
  period: string;
  role: string;
  summary: string;
  accentColor: string;
  /** 软盘封面（/uploads/cover/…），会作为真实软盘封面和列表主图 */
  coverUrl: string | null;
  /** 封面怎么贴：cover 铺满裁切，contain 完整显示 */
  coverFit: 'cover' | 'contain';
  /** 项目图片（向后兼容旧版纯图列表） */
  pages: string[];
  /** 外部线上地址（可选） */
  linkUrl: string | null;
  /** 线上按钮文案（可选，默认「访问线上项目」） */
  linkLabel?: string;
  /** 亮点成果徽章（如「HR 效率 +37%」） */
  highlight?: string;
  /** 技能 / 关键词标签 */
  tags?: string[];
  /** 项目背景 */
  background?: string;
  /** 遇到的问题 / 痛点 */
  problem?: string;
  /** 核心数据成果 */
  metrics?: ProjectMetric[];
  /** 结构化图文展示（每张图可配标题与说明文字） */
  gallery?: ProjectGalleryItem[];
  /** 难点与解决方案 */
  challenges?: ProjectChallenge[];
  published: boolean;
}

export interface SiteProfileLink {
  label: string;
  url: string;
}

export interface SiteProfileJob {
  company: string;
  role: string;
  period: string;
  bullets: string[];
}

/** 后台可配置的「关于与经历」完整信息（供 Site 浏览模式与 3D 个人介绍同步使用） */
export interface SiteProfile {
  name: string;
  role: string;
  status: string;
  city: string;
  intro: string;
  avatarUrl?: string | null;
  email: string;
  wechat: string;
  phone: string;
  links: SiteProfileLink[];
  skills: string[];
  jobs: SiteProfileJob[];
}

/** 档案袋里那份简历：后台上传一个 PDF 就完事，前台按页渲染进袋子 */
export interface ResumeJobItem {
  company: string;
  role: string;
  period: string;
  bullets: string[];
}

export interface ResumeProjectItem {
  name: string;
  role: string;
  period: string;
  lines: string[];
}

export interface ResumeSkillItem {
  label: string;
  text: string;
}

export interface ResumeData {
  name: string;
  title: string;
  meta: string;
  contact: string[];
  strengths: string[];
  jobs: ResumeJobItem[];
  projects: ResumeProjectItem[];
  education: string;
  skills: ResumeSkillItem[];
}

export interface RemoteResume {
  /** 上传的 PDF（/uploads/pdf/…），保留供「下载简历」使用 */
  pdfUrl: string;
  /** 上传时的文件名，后台列表和提示里显示 */
  fileName: string;
  /** 后台预先转好的 A4 WebP 预览图（/uploads/page/…），前台 3D 档案袋直接贴图 */
  pages?: string[];
}

export type DesktopFileKind = 'folder' | 'image' | 'pdf' | 'audio' | 'video' | 'text';

/** 后台「桌面文件」配置条目：会同步到 3D 显示器里的麦金塔桌面 */
export interface DesktopNode {
  id: string;
  /** 父文件夹 id；null 表示直接摆在桌面第一层 */
  parentId: string | null;
  name: string;
  kind: DesktopFileKind;
  /** 上传文件站内地址（/uploads/desktop/…）；文件夹、文本文件及已转 WebP 的 PDF 为 null */
  fileUrl: string | null;
  /** PDF 逐页转换后的 WebP 图片列表（/uploads/page/…），只留 WebP 省空间 */
  pages?: string[];
  /** 原始文件名 */
  fileName: string | null;
  /** 文件大小（字节） */
  fileSize: number;
  /** 纯文本内容（kind === 'text' 时生效） */
  textContent: string;
  published: boolean;
  order?: number;
}

export interface RemoteAmbientTrack {
  id: string;
  /** 音轨名称（如「深夜雨声」「窗外风声」「Lo-Fi 底噪」） */
  title: string;
  /** 站内音频文件地址（/uploads/audio/…） */
  audioUrl: string;
  /** 独立音量 0..1 */
  volume: number;
  /** 是否参与混音播放 */
  enabled: boolean;
  order?: number;
}

export interface RemotePhotoItem {
  id: string;
  /** 3:4 裁切后的站内图片地址 */
  imageUrl: string;
  /** 拍立得底部白边上的简短配文（可选） */
  caption: string;
  order?: number;
}

export interface CatalogResponse {
  tapes: RemoteTape[];
  floppies: RemoteFloppy[];
  /** 后台上传的多轨背景音乐（环境音混音） */
  ambientTracks?: RemoteAmbientTrack[];
  /** 后台上传的软木板照片墙（最多 10 张，3:4 拍立得） */
  photoWall?: RemotePhotoItem[];
  /** 后台上传的简历 PDF；没传是 null，前台用内置那份文字排版 */
  resume?: RemoteResume | null;
  /** 后台配置的桌面文件夹与媒体文件 */
  desktopFiles?: DesktopNode[];
  /** 后台配置的个人简介与工作经历 */
  profile?: SiteProfile | null;
}

export type UploadKind = 'cover' | 'page' | 'audio' | 'pdf' | 'desktop';

export const CATALOG_LIMITS = {
  tapes: 15,
  floppies: 5,
  ambientTracks: 12,
  photoWall: 10,
  pages: 40,
  desktopFiles: 120,
} as const;
