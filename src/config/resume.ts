/**
 * 桌上那只档案袋里抽出来的 A4 简历。
 *
 * 这里只是兜底：后台上传了 PDF（一份文件搞定），档案袋里贴的就是 PDF 那几页；
 * 没上传时才用这份文字排版，保证桌上永远有东西可看。
 *
 * 默认全部留空——简历内容请在后台「简历」里上传 PDF，
 * 或按下面的结构自行填写，字段与后台表单一一对应。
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

/** 内置那份简历 = 没有 PDF 时的兜底 */
export const RESUME: ResumeData = {
  name: '',
  title: '',
  /** 名字下面那行小字 */
  meta: '',
  /** 右侧联系方式，行数随意 */
  contact: [],
  strengths: [],
  jobs: [],
  projects: [],
  education: '',
  skills: [],
};