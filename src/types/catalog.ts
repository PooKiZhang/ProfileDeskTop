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

/** 后台新增的一张软盘：封面 + 对应项目 */
export interface RemoteFloppy {
  id: string;
  title: string;
  /** 盘面标签上的短标题（没上传封面时显示） */
  shortTitle: string;
  period: string;
  role: string;
  summary: string;
  accentColor: string;
  /** 软盘封面（/uploads/cover/…），会作为真实软盘封面渲染在桌面上 */
  coverUrl: string | null;
  /** 封面怎么贴：cover 铺满裁切，contain 完整显示 */
  coverFit: 'cover' | 'contain';
  /** 项目图片，按顺序翻页阅读 */
  pages: string[];
  /** 外部链接（可选）：插盘后可以在屏内窗口里点开 */
  linkUrl: string | null;
  published: boolean;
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
  /** 上传的 PDF（/uploads/pdf/…） */
  pdfUrl: string;
  /** 上传时的文件名，后台列表和提示里显示 */
  fileName: string;
}

export interface CatalogResponse {
  tapes: RemoteTape[];
  floppies: RemoteFloppy[];
  /** 后台上传的简历 PDF；没传是 null，前台用内置那份文字排版 */
  resume?: RemoteResume | null;
}

export type UploadKind = 'cover' | 'page' | 'audio' | 'pdf';

export const CATALOG_LIMITS = { tapes: 15, floppies: 12, pages: 40 } as const;
