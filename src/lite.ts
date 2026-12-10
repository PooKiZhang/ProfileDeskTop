import { BUILTIN_PROJECTS, type ProjectItem } from './config/projects';
import { getProjects, loadCatalog } from './config/catalog';
import { PROFILE } from './config/profile';
import { SITE_CONFIG } from './config/siteConfig';
import { CalculatorWidget } from './ui/CalculatorWidget';

const root = document.getElementById('lite-root') as HTMLElement;

/** 计算器实例（hero 里的入口要能把下面那台叫起来） */
let calcWidget: CalculatorWidget | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function renderHero(): HTMLElement {
  const hero = el('section', 'hero');

  hero.appendChild(el('p', 'eyebrow', SITE_CONFIG.title));

  const heading = PROFILE.name || PROFILE.role || '作品集';
  hero.appendChild(el('h1', 'hero-name', heading));

  // 没有填姓名时，标题已经用了职位，这里不再重复一遍
  const metaParts: string[] = [];
  if (PROFILE.name && PROFILE.role) metaParts.push(PROFILE.role);
  if (PROFILE.city) metaParts.push(PROFILE.city);
  const meta = metaParts.join(' · ');
  if (meta) hero.appendChild(el('p', 'hero-role', meta));

  if (PROFILE.intro) hero.appendChild(el('p', 'hero-intro', PROFILE.intro));

  const contact = el('div', 'hero-contact');
  if (PROFILE.email) {
    const a = el('a', 'contact-link', PROFILE.email);
    a.href = `mailto:${PROFILE.email}`;
    contact.appendChild(a);
  }
  if (PROFILE.wechat) {
    contact.appendChild(el('span', 'contact-link', `微信 ${PROFILE.wechat}`));
  }
  PROFILE.links.forEach((link) => {
    const a = el('a', 'contact-link', link.label);
    a.href = link.url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    contact.appendChild(a);
  });
  if (!contact.childElementCount) {
    contact.appendChild(el('span', 'contact-empty', '联系方式待补充'));
  }
  hero.appendChild(contact);

  // 彩蛋入口：把页面底部那台计算器叫到眼前
  const calcEntry = el('button', 'calc-entry', '算点东西 →');
  calcEntry.type = 'button';
  calcEntry.addEventListener('click', () => {
    const section = document.getElementById('calculator');
    section?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => calcWidget?.openFrom(null), 460);
  });
  hero.appendChild(calcEntry);

  return hero;
}

function renderProject(project: ProjectItem): HTMLElement {
  const card = el('article', 'project');
  card.style.setProperty('--accent', project.accentColor);

  const head = el('header', 'project-head');
  head.appendChild(el('h3', 'project-title', project.title));
  const metaLine = [project.period, project.role].filter(Boolean).join(' · ');
  if (metaLine) head.appendChild(el('p', 'project-meta', metaLine));
  card.appendChild(head);

  card.appendChild(el('p', 'project-summary', project.summary));

  if (project.isPlaceholder || !project.pages.length) {
    const link = project.linkUrl && /^(https?:\/\/|mailto:)/i.test(project.linkUrl) ? project.linkUrl : null;
    if (link) {
      const a = el('a', 'project-link', '打开项目链接 ↗');
      a.href = link;
      a.target = '_blank';
      a.rel = 'noreferrer';
      card.appendChild(a);
    } else {
      card.appendChild(el('p', 'project-pending', '内容整理中'));
    }
    return card;
  }

  const cover = project.coverImage ?? project.pages[0].image;
  const figure = el('figure', 'project-cover');
  const img = el('img');
  img.src = cover;
  img.alt = `${project.title} 封面`;
  img.loading = 'lazy';
  img.decoding = 'async';
  figure.appendChild(img);
  card.appendChild(figure);

  const details = el('details', 'project-pages');
  const summary = el('summary', undefined, `查看全部 ${project.pages.length} 页`);
  details.appendChild(summary);

  const strip = el('div', 'page-strip');
  project.pages.forEach((page) => {
    const item = el('a', 'page-item');
    item.href = page.image;
    item.target = '_blank';
    item.rel = 'noreferrer';
    const thumb = el('img');
    thumb.src = page.image;
    thumb.alt = page.caption ?? `${project.title} 第 ${page.page} 页`;
    thumb.loading = 'lazy';
    thumb.decoding = 'async';
    item.appendChild(thumb);
    item.appendChild(el('span', 'page-index', String(page.page).padStart(2, '0')));
    strip.appendChild(item);
  });
  details.appendChild(strip);
  card.appendChild(details);

  return card;
}

function renderResume(): HTMLElement {
  const section = el('section', 'block');
  section.id = 'resume';
  section.appendChild(el('h2', 'block-title', '简历'));

  if (PROFILE.resumeUrl) {
    const a = el('a', 'resume-link', '下载 A4 简历（PDF）');
    a.href = PROFILE.resumeUrl;
    section.appendChild(a);
  } else {
    section.appendChild(
      el('p', 'block-note', 'A4 版简历整理中，需要完整版可以直接邮件联系我。')
    );
  }
  return section;
}

function renderCalculator(): HTMLElement {
  const section = el('section', 'block');
  section.id = 'calculator';
  section.appendChild(el('h2', 'block-title', '随手算点东西'));
  section.appendChild(
    el(
      'p',
      'block-note',
      '桌上那台 Braun 计算器，简版里也留着：点一下拿起来，屏幕会飞到你眼前，背景自动虚掉。'
    )
  );
  const host = el('div');
  section.appendChild(host);
  calcWidget = new CalculatorWidget({ mount: host });
  section.appendChild(el('p', 'calc-hint', '键盘也能直接敲：数字、+ − × ÷、回车等于、Esc 放回桌上'));
  return section;
}

function render(): void {
  root.appendChild(renderHero());

  const projects = el('section', 'block');
  projects.id = 'projects';
  projects.appendChild(el('h2', 'block-title', '作品'));
  const list = el('div', 'project-list');
  getProjects().forEach((project) => list.appendChild(renderProject(project)));
  projects.appendChild(list);
  root.appendChild(projects);

  root.appendChild(renderResume());
  root.appendChild(renderCalculator());
}

// 先用内置内容渲染（不等后台，弱网也不会白屏）；后台目录拉回来后如果有新增的软盘，再整页重画一次
render();
void loadCatalog().then(() => {
  if (getProjects().length === BUILTIN_PROJECTS.length) return;
  root.replaceChildren();
  render();
});
