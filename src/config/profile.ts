/**
 * 简版页面用到的个人信息。
 * 留空的字段不会渲染成空行——填了才会出现在页面上。
 * 这里就是简历/联系方式的唯一数据源，3D 场景和简版页都读它。
 */
export interface Profile {
  name: string;
  role: string;
  city: string;
  intro: string;
  email: string;
  wechat: string;
  links: { label: string; url: string }[];
  /** A4 简历 PDF 的地址，例如 /resume.pdf；留空则显示「整理中」 */
  resumeUrl: string;
}

export const PROFILE: Profile = {
  name: '',
  role: 'AI 产品经理',
  city: '北京',
  intro: '',
  email: '',
  wechat: '',
  links: [],
  resumeUrl: '',
};