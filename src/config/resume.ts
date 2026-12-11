/**
 * 桌上那只档案袋里抽出来的 A4 简历。
 *
 * 页面内容全部来自这里：改文字只需要改这个文件，3D 里那张纸会跟着重画。
 * 第一页放基本信息 / 个人优势 / 工作经历，第二页放项目经历 / 教育 / 技能。
 * 后台改过之后由 applyResume() 覆盖，这里只是兜底默认值。
 */
import type { ResumeData } from '../types/catalog';

export interface ResumeJob {
  company: string;
  role: string;
  period: string;
  bullets: string[];
}

export interface ResumeProject {
  name: string;
  role: string;
  period: string;
  lines: string[];
}

/**
 * 内置那份简历 = 兜底。后台上传过简历就以后台为准（见 applyResume）。
 * 字段直接就地改：档案袋里的纸只在场景初始化时画一次，所以必须在这之前覆盖。
 */
export const RESUME: ResumeData = {
  name: '张海鹏',
  title: 'AI 产品经理 · 交互设计出身',
  /** 名字下面那行小字 */
  meta: '11 年工作经验 · 其中 8 年+ 产品与体验设计 · 期望城市：北京',
  /** 右侧联系方式，行数随意 */
  contact: ['15236290644', '2814039185@qq.com'],
  strengths: [
    '8 年+ 产品与体验设计经验，完整走过 UI → 交互 → 产品：既有视觉与规范意识，也有交互方法论沉淀，近 4 年以产品视角对业务结果负责，能独立闭环「需求洞察 → 方案设计 → 落地验证 → 数据迭代」。',
    '改版成果可量化：主导牛客 B 端笔试答题改版，改版后 78.79% 的用户更愿意使用新版；负责 APP 题库改版，公司面试真题渗透 +18.53%；推动主站新用户信息完善率提升至 90%+。',
    '兼具产品操盘能力：在微微、淘鲜生主导招聘管理 1→2、兼职小时工 0-1 等项目，累计交付 20+ 核心功能，企业 HR 操作效率提升 37%，运营平台配置效率提升 65%。',
    '数据驱动决策：把满意度/易用度问卷、可用性测试、漏斗分析等方法嵌进设计与迭代流程，牵头搭过「指标定义 → 调研 → 监测 → 优化」的体验度量闭环。',
  ],
  jobs: [
    {
      company: '山西胖胖龙寰宇数字科技',
      role: '产品设计师（交互方向 · 项目负责人）',
      period: '2026.04 – 至今',
      bullets: [
        '胖胖龙小程序 0→1：与业务方共同梳理场景与用户，完成信息架构、核心业务流程与主链路设计；无既有资产下从零建立设计规范与组件库。',
        'PPLAI 无限画布项目负责人：双人团队完成需求、设计、开发到上线，梳理节点组织、连线关系与生成流程的交互模型，把控设计还原度。',
      ],
    },
    {
      company: '山西淘鲜生人力资源服务',
      role: '产品经理',
      period: '2025.03 – 2026.04',
      bullets: [
        '0→1 落地「兼职小时工」：完成需求收集、分析与方案设计，上线后累计任务发布 1200+ 条，用户日访问 6000–8000。',
        '搭建「代招聘」活动专题，补齐求职者来源，上线至今新增 50+ 代招聘订单。',
      ],
    },
    {
      company: '北京微微科技',
      role: '产品经理',
      period: '2023.07 – 2024.07',
      bullets: [
        '主导招聘业务线 1→2 规划与招聘管理体验重构：HR 操作效率 +37%，满意度 +0.9，易用度 +1.2。',
        '主导运营平台 1.0 组件化架构设计：功能复用率 78%，支撑 3 条业务线接入并完成 MVP 验证。',
      ],
    },
    {
      company: '北京牛客科技',
      role: 'UX / 交互设计师',
      period: '2022.04 – 2023.06',
      bullets: [
        '负责 B 端（笔试、面试、海外产品）交互设计与主站题库、注册留资的体验设计，输出研究报告与改进方案。',
        '自主推动主站注册信息完善项目，新用户核心字段完善率提升至 90%+，为用户分层运营打下基础。',
      ],
    },
    {
      company: '北京南北天地科技',
      role: 'UX / 交互设计师',
      period: '2018.04 – 2022.04',
      bullets: [
        '制定交互规范并持续跟进落地，保障多产品交互一致性；以动态 Demo 验证优化方案，组织工具培训与经验分享。',
      ],
    },
  ],
  projects: [
    {
      name: '牛客 APP 题库改版',
      role: '交互设计',
      period: '2023.02 – 2023.04',
      lines: [
        '背景：牛客从服务软开用户扩展到机械制造、硬件芯片、生物医疗等行业，用刚需题库承接新用户。',
        '结果：双端全量上线——大盘渗透 +6.12%，专项练习 +2.46%，公司笔试真题 +6.34%，面试真题 +18.53%。',
      ],
    },
    {
      name: '牛客注册信息完善',
      role: '需求撰写 · 体验设计',
      period: '2022.09 – 2022.12',
      lines: [
        '目标：资料完善率（职位口径）> 85%，其他已有数据不掉。',
        '结果：新用户核心字段完善率——意向职位 +23.51%，专业 +13.19%，毕业时间 +6.56%，学历 +5.16%。',
      ],
    },
    {
      name: '牛客 B 端笔试答题改版',
      role: '交互设计',
      period: '2022.09 – 2022.12',
      lines: [
        '背景：PC 端与 H5 端作答页做 UI 交互改版，提升专业度与品牌形象。',
        '结果：双端全量上线——78.79% 认为新版更清晰，75.76% 认为更易浏览，78.79% 更愿意使用新版。',
      ],
    },
    {
      name: '微微招聘管理改版',
      role: '产品设计',
      period: '2023.11 – 2024.02',
      lines: [
        '结果：易用度 +1.2，满意度 +0.9，平均任务完成时间 −1′19″，初步建立满意度/易用度数据基线。',
      ],
    },
  ],
  education: '洛阳师范学院｜本科 · 动画设计　2010 – 2014',
  skills: [
    { label: '产品', text: '需求分析 / 业务流程梳理 / PRD 与原型 / 数据驱动迭代' },
    { label: '设计', text: 'Figma / 交互与视觉规范 / 可用性测试与问卷调研' },
    { label: 'AI', text: 'Vibe Coding、多 AI 工具链落地（无限画布、对话式电商、短剧创作）' },
  ],
};

/** 后台存过的简历覆盖内置那份；必须赶在 DeskExperience 建场景之前调用 */
export function applyResume(data: ResumeData | null | undefined): void {
  if (!data || typeof data !== 'object' || !data.name) return;
  RESUME.name = data.name;
  RESUME.title = data.title ?? '';
  RESUME.meta = data.meta ?? '';
  RESUME.contact = Array.isArray(data.contact) ? [...data.contact] : [];
  RESUME.strengths = Array.isArray(data.strengths) ? [...data.strengths] : [];
  RESUME.jobs = Array.isArray(data.jobs) ? data.jobs.map((j) => ({ ...j, bullets: [...(j.bullets ?? [])] })) : [];
  RESUME.projects = Array.isArray(data.projects)
    ? data.projects.map((p) => ({ ...p, lines: [...(p.lines ?? [])] }))
    : [];
  RESUME.education = data.education ?? '';
  RESUME.skills = Array.isArray(data.skills) ? data.skills.map((s) => ({ ...s })) : [];
}