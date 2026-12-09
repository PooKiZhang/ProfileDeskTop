export interface ProjectPage {
  page: number;
  title: string;
  image: string;
  caption?: string;
}

export interface ProjectItem {
  id: string;
  tapeMeshName: 'project_tape_1' | 'project_tape_2' | 'project_tape_3';
  labelMeshName: 'project_tape_label_1' | 'project_tape_label_2' | 'project_tape_label_3';
  slug: string;
  title: string;
  shortTitle: string;
  period: string;
  role: string;
  summary: string;
  accentColor: string;
  coverImage?: string;
  isPlaceholder?: boolean;
  pages: ProjectPage[];
}

export const PROJECTS: ProjectItem[] = [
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
  {
    id: 'project-slot-2',
    tapeMeshName: 'project_tape_2',
    labelMeshName: 'project_tape_label_2',
    slug: 'project-2',
    title: '作品带 02（待录入正式项目）',
    shortTitle: '02 待录入项目',
    period: '待定',
    role: '待确认',
    summary:
      '这盘作品带用于验证多盘作品带的连续切换、退旧带与入新带机械流程。你可以随时提供第二份 PDF 或图文资料替换此盘内容。',
    accentColor: '#c96f2d',
    isPlaceholder: true,
    pages: [],
  },
  {
    id: 'project-slot-3',
    tapeMeshName: 'project_tape_3',
    labelMeshName: 'project_tape_label_3',
    slug: 'project-3',
    title: '作品带 03（待录入正式项目）',
    shortTitle: '03 待录入项目',
    period: '待定',
    role: '待确认',
    summary:
      '这盘作品带用于验证连续点击三盘作品带时的排队与归位状态机。后续提供第三份作品资料后可直接替换。',
    accentColor: '#3a7d5c',
    isPlaceholder: true,
    pages: [],
  },
];

export function getProjectByTapeMesh(name: string): ProjectItem | undefined {
  return PROJECTS.find((p) => p.tapeMeshName === name || p.labelMeshName === name);
}

export function getProjectById(id: string): ProjectItem | undefined {
  return PROJECTS.find((p) => p.id === id || p.slug === id);
}
