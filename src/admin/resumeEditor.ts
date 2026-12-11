import { paintResumePage, SHEET_PX } from '../config/resumeSheet';
import { RESUME } from '../config/resume';
import type { ResumeData } from '../types/catalog';

/**
 * 后台的简历编辑器：档案袋里两页 A4 的全部文字都在这里改。
 *
 * 排版用的是前台那张纸的同一套 canvas 代码（src/config/resumeSheet.ts），
 * 所以右边看到的两页缩略图就是 3D 里抽出来的样子，不用来回切换页面校对。
 */

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const lines = (items: string[]): string => items.join('\n');

/** 深拷贝一份，编辑草稿不污染全局那份 */
export function cloneResume(src: ResumeData): ResumeData {
  return {
    name: src.name,
    title: src.title,
    meta: src.meta,
    contact: [...src.contact],
    strengths: [...src.strengths],
    jobs: src.jobs.map((j) => ({ ...j, bullets: [...j.bullets] })),
    projects: src.projects.map((p) => ({ ...p, lines: [...p.lines] })),
    education: src.education,
    skills: src.skills.map((s) => ({ ...s })),
  };
}

/** 后台还没有存过简历时，拿内置那份当草稿 */
export const defaultResume = (): ResumeData => cloneResume(RESUME);

const blockHead = (index: number, total: number, label: string, removeAct: string): string => `
  <div class="adm-block-head">
    <span class="adm-block-no">${label} ${index + 1}</span>
    <div class="adm-item-actions">
      <button type="button" class="adm-chip" data-rb="${removeAct}-up" data-index="${index}" ${index === 0 ? 'disabled' : ''} title="上移">↑</button>
      <button type="button" class="adm-chip" data-rb="${removeAct}-down" data-index="${index}" ${index === total - 1 ? 'disabled' : ''} title="下移">↓</button>
      <button type="button" class="adm-chip danger" data-rb="${removeAct}-del" data-index="${index}">删掉这段</button>
    </div>
  </div>`;

export function resumeFormHtml(d: ResumeData): string {
  const jobs = d.jobs
    .map(
      (job, i) => `
    <div class="adm-block">
      ${blockHead(i, d.jobs.length, '工作', 'job')}
      <div class="adm-grid-2">
        <label class="adm-field"><span>公司</span><input data-rf="jobs.${i}.company" value="${esc(job.company)}" maxlength="40" placeholder="山西胖胖龙寰宇数字科技" /></label>
        <label class="adm-field"><span>时间</span><input data-rf="jobs.${i}.period" value="${esc(job.period)}" maxlength="24" placeholder="2026.04 – 至今" /></label>
      </div>
      <label class="adm-field"><span>职位</span><input data-rf="jobs.${i}.role" value="${esc(job.role)}" maxlength="60" placeholder="产品设计师（交互方向 · 项目负责人）" /></label>
      <label class="adm-field">
        <span>做过什么（一行一条）</span>
        <textarea data-rf="jobs.${i}.bullets" rows="5" placeholder="每条一行，会排成一段带圆点的说明">${esc(lines(job.bullets))}</textarea>
      </label>
    </div>`
    )
    .join('');

  const projects = d.projects
    .map(
      (p, i) => `
    <div class="adm-block">
      ${blockHead(i, d.projects.length, '项目', 'proj')}
      <div class="adm-grid-2">
        <label class="adm-field"><span>项目名</span><input data-rf="projects.${i}.name" value="${esc(p.name)}" maxlength="60" /></label>
        <label class="adm-field"><span>时间</span><input data-rf="projects.${i}.period" value="${esc(p.period)}" maxlength="24" /></label>
      </div>
      <label class="adm-field"><span>角色</span><input data-rf="projects.${i}.role" value="${esc(p.role)}" maxlength="40" /></label>
      <label class="adm-field">
        <span>说明（一行一条，写成「背景：…」「结果：…」会自动加粗前半句）</span>
        <textarea data-rf="projects.${i}.lines" rows="4">${esc(lines(p.lines))}</textarea>
      </label>
    </div>`
    )
    .join('');

  const skills = d.skills
    .map(
      (s, i) => `
    <div class="adm-skill-row">
      <input class="adm-skill-label" data-rf="skills.${i}.label" value="${esc(s.label)}" maxlength="12" placeholder="产品" />
      <input data-rf="skills.${i}.text" value="${esc(s.text)}" maxlength="200" placeholder="需求分析 / 业务流程梳理 / PRD 与原型" />
      <button type="button" class="adm-icon danger" data-rb="skill-del" data-index="${i}" title="删掉这条">×</button>
    </div>`
    )
    .join('');

  return `
    <form class="adm-card adm-form" data-form="resume">
      <h3>简历</h3>
      <p class="adm-muted">桌上那只档案袋里抽出来的两页 A4。改完保存，刷新前台点档案袋就能看到。</p>

      <div class="adm-resume-pages">
        <figure><canvas data-resume-page="0" width="${SHEET_PX.width}" height="${SHEET_PX.height}"></canvas><figcaption>第 1 页 · 点开看大图</figcaption></figure>
        <figure><canvas data-resume-page="1" width="${SHEET_PX.width}" height="${SHEET_PX.height}"></canvas><figcaption>第 2 页 · 点开看大图</figcaption></figure>
      </div>

      <h4 class="adm-sub">抬头</h4>
      <label class="adm-field"><span>姓名</span><input data-rf="name" value="${esc(d.name)}" maxlength="20" required /></label>
      <label class="adm-field"><span>头衔</span><input data-rf="title" value="${esc(d.title)}" maxlength="60" placeholder="AI 产品经理 · 交互设计出身" /></label>
      <label class="adm-field"><span>一行说明</span><input data-rf="meta" value="${esc(d.meta)}" maxlength="120" placeholder="11 年工作经验 · 期望城市：北京" /></label>
      <label class="adm-field">
        <span>联系方式（一行一条，排在右上角）</span>
        <textarea data-rf="contact" rows="2" maxlength="120">${esc(lines(d.contact))}</textarea>
      </label>

      <h4 class="adm-sub">个人优势</h4>
      <label class="adm-field">
        <span>一行一条，会自动编号</span>
        <textarea data-rf="strengths" rows="6">${esc(lines(d.strengths))}</textarea>
      </label>

      <h4 class="adm-sub">工作经历</h4>
      ${jobs || '<p class="adm-hint">还没有工作经历。</p>'}
      <button type="button" class="adm-btn wide" data-rb="job-add">+ 加一段工作经历</button>

      <h4 class="adm-sub">项目经历（第二页）</h4>
      ${projects || '<p class="adm-hint">还没有项目。</p>'}
      <button type="button" class="adm-btn wide" data-rb="proj-add">+ 加一个项目</button>

      <h4 class="adm-sub">教育与技能（第二页）</h4>
      <label class="adm-field"><span>教育</span><input data-rf="education" value="${esc(d.education)}" maxlength="120" placeholder="洛阳师范学院｜本科 · 动画设计　2010 – 2014" /></label>
      <div class="adm-skills">${skills}</div>
      <button type="button" class="adm-btn wide" data-rb="skill-add">+ 加一条技能</button>

      <div class="adm-form-actions">
        <button type="submit" class="adm-btn primary">保存简历</button>
        <button type="button" class="adm-btn" data-rb="resume-reset" title="丢掉后台存的版本，回到代码里的那份">恢复默认</button>
        <a class="adm-btn ghost" href="/?debug" target="_blank" rel="noopener">前台看看 ↗</a>
      </div>
    </form>
  `;
}

/** 把两页纸画到面板里的缩略图上 */
export function drawResumePreviews(root: HTMLElement, d: ResumeData): void {
  root.querySelectorAll<HTMLCanvasElement>('canvas[data-resume-page]').forEach((canvas) => {
    const index = Number(canvas.dataset.resumePage ?? 0);
    const page = paintResumePage(index, d);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(page, 0, 0, canvas.width, canvas.height);
  });
}

/** 从 data-rf 路径写回草稿：多行字段按换行拆成数组 */
export function applyResumeField(draft: ResumeData, path: string, value: string): void {
  const parts = path.split('.');
  const last = parts[parts.length - 1];

  if (parts.length === 1) {
    if (path === 'contact') {
      draft.contact = value.split('\n').map((s) => s.trim()).filter(Boolean);
      return;
    }
    if (path === 'strengths') {
      draft.strengths = value.split('\n').map((s) => s.trim()).filter(Boolean);
      return;
    }
    if (path === 'name') draft.name = value;
    else if (path === 'title') draft.title = value;
    else if (path === 'meta') draft.meta = value;
    else if (path === 'education') draft.education = value;
    return;
  }

  const listKey = parts[0];
  const index = Number(parts[1]);
  if (listKey === 'jobs') {
    const job = draft.jobs[index];
    if (!job) return;
    if (last === 'company' || last === 'role' || last === 'period') job[last] = value;
    else if (last === 'bullets') job.bullets = value.split('\n').map((s) => s.trim()).filter(Boolean);
  } else if (listKey === 'projects') {
    const p = draft.projects[index];
    if (!p) return;
    if (last === 'name' || last === 'role' || last === 'period') p[last] = value;
    else if (last === 'lines') p.lines = value.split('\n').map((s) => s.trim()).filter(Boolean);
  } else if (listKey === 'skills') {
    const s = draft.skills[index];
    if (!s) return;
    if (last === 'label' || last === 'text') s[last] = value;
  }
}

const moveIn = <T,>(list: T[], index: number, delta: number): void => {
  const to = index + delta;
  if (to < 0 || to >= list.length) return;
  list.splice(to, 0, list.splice(index, 1)[0]);
};

/** 数组块上的增删移：返回是否改动了草稿 */
export function applyResumeAction(draft: ResumeData, act: string, index: number): boolean {
  switch (act) {
    case 'job-add':
      draft.jobs.push({ company: '', role: '', period: '', bullets: [] });
      return true;
    case 'job-del':
      draft.jobs.splice(index, 1);
      return true;
    case 'job-up':
      moveIn(draft.jobs, index, -1);
      return true;
    case 'job-down':
      moveIn(draft.jobs, index, 1);
      return true;
    case 'proj-add':
      draft.projects.push({ name: '', role: '', period: '', lines: [] });
      return true;
    case 'proj-del':
      draft.projects.splice(index, 1);
      return true;
    case 'proj-up':
      moveIn(draft.projects, index, -1);
      return true;
    case 'proj-down':
      moveIn(draft.projects, index, 1);
      return true;
    case 'skill-add':
      draft.skills.push({ label: '', text: '' });
      return true;
    case 'skill-del':
      draft.skills.splice(index, 1);
      return true;
    default:
      return false;
  }
}
