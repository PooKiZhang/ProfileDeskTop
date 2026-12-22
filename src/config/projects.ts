import type { ProjectChallenge, ProjectGalleryItem, ProjectMetric } from '../types/catalog';

export interface ProjectPage {
  page: number;
  title: string;
  image: string;
  caption?: string;
}

/** 一张软盘 = 一个项目 */
export interface ProjectItem {
  id: string;
  /** 3D 场景里这张软盘的网格名（射线拾取、悬停提示都按它找） */
  tapeMeshName: string;
  labelMeshName: string;
  slug: string;
  title: string;
  shortTitle: string;
  period: string;
  role: string;
  summary: string;
  accentColor: string;
  /** 项目封面图（阅读器、分享卡片用） */
  coverImage?: string;
  /** 软盘盘面的真实封面（后台上传）；没有就画纸质标签 */
  floppyCover?: string;
  /** 软盘封面怎么贴：cover 铺满裁切，contain 完整显示 */
  floppyCoverFit?: 'cover' | 'contain';
  /** 外部线上地址（后台上传） */
  linkUrl?: string;
  /** 线上地址按钮文案 */
  linkLabel?: string;
  /** 亮点成果徽章 */
  highlight?: string;
  /** 技能/关键词标签 */
  tags?: string[];
  /** 项目背景 */
  background?: string;
  /** 遇到的问题 */
  problem?: string;
  /** 核心量化指标 */
  metrics?: ProjectMetric[];
  /** 图文展示画廊 */
  gallery?: ProjectGalleryItem[];
  /** 难点与解决方案 */
  challenges?: ProjectChallenge[];
  isPlaceholder?: boolean;
  /** true = 后台上传的软盘（内容在后台改，不在代码里） */
  isRemote?: boolean;
  pages: ProjectPage[];
}

/**
 * 内置软盘：默认留空。
 *
 * 项目内容一律在后台「软盘」模块录入，运行时从 /api/catalog 拉回来
 * （合并逻辑见 config/catalog.ts）。要做纯静态托管时，按上面的结构
 * 往这个数组里加对象即可，字段与后台表单一一对应。
 */
export const BUILTIN_PROJECTS: ProjectItem[] = [];