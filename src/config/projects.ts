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
 * 内置的 3 张软盘。它们的盘面、堆叠位置都写在代码里；
 * 后台新增的软盘在运行时从 /api/catalog 拉回来，合并在它们上面（见 config/catalog.ts）。
 */
export const BUILTIN_PROJECTS: ProjectItem[] = [
  {
    id: 'nanbei-app',
    tapeMeshName: 'project_tape_1',
    labelMeshName: 'project_tape_label_1',
    slug: 'nanbei-app',
    title: '南北天地：外贸云平台 APP 端',
    shortTitle: '01 南北云贸 APP',
    period: '2021',
    role: '需求分析 / 交互设计 / 界面设计',
    summary:
      '南北外贸软件云服务平台移动端产品，覆盖 CRM 与出口业务全流程管理，帮助外贸业务员随时随地处理约 70% 的云平台日常工作。',
    accentColor: '#2f6fed',
    coverImage: '/projects/nanbei-app/page-01.jpg',
    highlight: '覆盖 70% 外贸日常移动办公场景',
    tags: ['移动端 APP', '外贸 SaaS', 'CRM', 'B端工作流', '交互架构', 'UI 设计规范'],
    metrics: [
      { value: '70%', label: '日常云平台业务移动化覆盖' },
      { value: '12+', label: '核心外贸单证与审批流模块' },
      { value: '0→1', label: '移动端组件库与交互体系搭建' },
    ],
    background:
      '外贸业务员与管理层高频处于出差、展会、工厂验货及跨时区沟通场景，传统 PC 端外贸 ERP/云平台操作链路长、字段密集，无法满足移动场景下的即时报价、客户跟进与单证审批需求。',
    problem:
      'PC 端外贸单据字段动辄数十项、多级子表嵌套深；若直接照搬到手机屏幕，会导致信息过载、录入易错、审批决策效率低下。同时外贸业务涉及海关编码、汇率换算、信用证节点等强专业校验。',
    challenges: [
      {
        title: '高密度外贸单据的移动端降维重构',
        problem: '出口合同、报关单与报价单包含多层商品明细、费用拆分与汇率条款，小屏阅读和核对极易迷失上下文。',
        solution: '采用「决策摘要置顶 + 分段折叠子表 + 异常高亮提示」三层信息架构，将移动端高频动作聚焦于审阅、批注与快捷流转，重度录入留存 PC 协同。',
      },
      {
        title: '跨时区移动跟进与 CRM 审批闭环',
        problem: '业务员在展会或外出途中收到外商询盘时，难以及时调取历史往来邮件、报价记录与库存价格底线。',
        solution: '打通客户时间轴、往来邮件与待办审批卡片，支持一键由询盘穿透查看历史成交价并发起特批申请，显著缩短外商响应周期。',
      },
    ],
    pages: Array.from({ length: 14 }, (_, idx) => {
      const n = idx + 1;
      const num = String(n).padStart(2, '0');
      return {
        page: n,
        title: n === 1 ? '项目背景与产品定位' : `作品展示 · 第 ${n} 部分`,
        image: `/projects/nanbei-app/page-${num}.jpg`,
        caption: `南北天地：外贸云平台 APP 端 — 第 ${n} / 14 页`,
      };
    }),
  },
];
