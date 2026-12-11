import './style.css';
import { DeskExperience } from './scene/DeskExperience';
import { ProjectReader } from './ui/ProjectReader';
import { detectQuality, hasWebGL, LITE_PAGE_URL } from './config/quality';
import { mountCalculatorFab } from './ui/CalculatorWidget';
import { loadCatalog, getResumePdf } from './config/catalog';

// 没有 WebGL（老设备、内嵌浏览器、禁用了硬件加速）时，直接走纯 HTML 简版页，
// 不留一个白屏或一句「加载失败」给访客。
if (!hasWebGL()) {
  window.location.replace(LITE_PAGE_URL);
}

async function boot(): Promise<void> {
  // 先把后台新增的磁带、软盘拉进来（后台没开就只用内置内容），再搭场景
  await loadCatalog();

  // 档案袋里的简历：后台传过 PDF 就把每页画成纸面，没传就用内置那份文字排版。
  // pdf.js 体积不小，只有真传了 PDF 才去加载它。
  const resumePdf = getResumePdf();
  const resumePages = resumePdf
    ? await import('./config/resumePdf').then((m) => m.loadResumePdf(resumePdf.pdfUrl))
    : [];

const quality = detectQuality();

const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const loadingOverlay = document.getElementById('loading-overlay') as HTMLDivElement;
const loadingStatus = document.getElementById('loading-status') as HTMLParagraphElement;
const loadingBar = document.getElementById('loading-bar') as HTMLDivElement;
const hoverTooltip = document.getElementById('hover-tooltip') as HTMLDivElement;
const onboardingHint = document.getElementById('onboarding-hint') as HTMLDivElement;
const dismissHintBtn = document.getElementById('dismiss-hint') as HTMLButtonElement;
const returnDeskBtn = document.getElementById('return-desk-btn') as HTMLButtonElement;
const windowHint = document.getElementById('window-hint') as HTMLDivElement;
const resumeHint = document.getElementById('resume-hint') as HTMLDivElement;
const deckHud = document.getElementById('deck-hud') as HTMLDivElement;
const deckHudState = document.getElementById('deck-hud-state') as HTMLSpanElement;
const deckHudTape = document.getElementById('deck-hud-tape') as HTMLSpanElement;
const deckHudVol = document.getElementById('deck-hud-vol') as HTMLSpanElement;
const soundToggleBtn = document.getElementById('sound-toggle') as HTMLButtonElement;
const soundToggleLabel = document.getElementById('sound-toggle-label') as HTMLSpanElement;

/** 场景实例。档案袋是 GLB 加载完才建的，所以「能不能翻页」得等进来再问它 */
let deskRef: DeskExperience | null = null;

const DECK_STATE_TEXT: Record<string, string> = {
  stop: '■ 已停止',
  play: '▶ 播放中',
  rew: '◀◀ 倒带中',
  ff: '▶▶ 快进中',
};

const reader = new ProjectReader({
  onSelectTape(projectId) {
    experience.selectProjectTape(projectId);
  },
});

const experience = new DeskExperience(canvas, {
  onLoadProgress(ratio, message) {
    loadingBar.style.width = `${Math.round(ratio * 100)}%`;
    loadingStatus.textContent = message;
  },
  onReady() {
    setTimeout(() => {
      loadingOverlay.classList.add('is-hidden');
      reader.openProjectFromHash();
    }, 220);
  },
  onHoverChange(meta, x, y) {
    if (!meta) {
      hoverTooltip.hidden = true;
      return;
    }
    hoverTooltip.textContent = meta.label;
    hoverTooltip.style.left = `${x}px`;
    hoverTooltip.style.top = `${y}px`;
    hoverTooltip.hidden = false;
  },
  onModeChange(mode) {
    const isCloseView =
      mode === 'window' || mode === 'monitor' || mode === 'calculator' || mode === 'deck' || mode === 'resume';
    returnDeskBtn.hidden = !isCloseView;
    windowHint.hidden = mode !== 'window';
    resumeHint.hidden = mode !== 'resume';
    if (mode === 'resume') {
      resumeHint.textContent =
        (deskRef?.resumeCanFlip() ?? true) ? '点纸张翻到下一页 · Esc 返回桌面' : 'Esc 返回桌面';
    }
    deckHud.hidden = mode !== 'deck';
    if (mode !== 'desk') {
      onboardingHint.hidden = true;
    }
  },
  onDeckStateChange(state, title) {
    deckHudState.textContent = DECK_STATE_TEXT[state.transport] ?? '';
    deckHudTape.textContent =
      state.tape >= 0 ? `SIDE ${state.side === 0 ? 'A' : 'B'} · ${title}` : '没装磁带';
    deckHudVol.textContent = state.muted
      ? '已静音'
      : `音量 ${Math.round(state.volume * 100)}%`;
    // 右下角的声音开关跟着磁带机走：在放且没静音 = 开
    const soundOn = state.transport === 'play' && !state.muted;
    soundToggleBtn.setAttribute('aria-pressed', String(soundOn));
    soundToggleLabel.textContent = soundOn ? '音乐 开' : '音乐 关';
  },
  onProjectLoaded(project) {
    reader.setActiveProject(project);
  },
  onProjectEjected() {
    reader.setActiveProject(null);
  },
  onExpandProject(project) {
    reader.openExpanded(project);
  },
  onZoomImage(src, caption) {
    reader.openLightbox(src, caption);
  },
}, quality, resumePages);

deskRef = experience;

// 手机端：桌面上那台计算器在画面里太小，给一个悬浮入口把同一个计算器叫到眼前
const calculatorWidget = mountCalculatorFab(document.body);

window.addEventListener('keydown', (e) => {
  // 计算器开着时键盘归它用，别再触发「返回桌面」
  if (calculatorWidget.isOpen()) return;

  if (e.key === 'Escape') {
    if (reader.handleEscape()) return;
    if (experience.getCameraMode() !== 'desk') {
      experience.returnToDesk();
    }
    return;
  }

  // 磁带机特写：空格 播放/停止，← 倒带，→ 快进，↑↓ 音量
  if (experience.getCameraMode() === 'deck' && !reader.hasOpenModal()) {
    if (e.key === ' ') {
      e.preventDefault();
      experience.deckTogglePlay();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      experience.deckPress('rew');
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      experience.deckPress('ff');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      experience.deckAdjustVolume(0.05);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      experience.deckAdjustVolume(-0.05);
    }
    return;
  }

  if (experience.getCameraMode() === 'monitor' && !reader.hasOpenModal()) {
    if (e.key === 'ArrowLeft') {
      experience.stepCrtPage(-1);
    } else if (e.key === 'ArrowRight') {
      experience.stepCrtPage(1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      experience.scrollCrtBy(180);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      experience.scrollCrtBy(-180);
    }
  }
});

// 手机上软盘不在画面里，把首屏提示换成触摸场景下真正可用的引导
if (window.innerWidth < 900) {
  const hintText = onboardingHint.querySelector('span');
  if (hintText) hintText.textContent = '轻点画面里的物件：电脑看作品、台灯开关、窗户看夜景';
}

dismissHintBtn.addEventListener('click', () => {
  onboardingHint.hidden = true;
});

returnDeskBtn.addEventListener('click', () => {
  experience.returnToDesk();
});

// 右下角：静音 / 开启音乐
soundToggleBtn.addEventListener('click', () => {
  experience.setSoundOn(!experience.isSoundOn());
});

document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.action;
    if (action === 'projects') {
      reader.openProjectsList();
      return;
    }
    // 顶栏「简历」= 桌上那只档案袋：飞起来、开盖、抽出 A4 简历
    if (action === 'resume') {
      experience.focusResume();
      return;
    }
    const labelMap: Record<string, string> = {
      contact: '「联系」选邮票写信将在阶段三接入',
    };
    if (action && labelMap[action]) {
      onboardingHint.hidden = false;
      const span = onboardingHint.querySelector('span');
      if (span) span.textContent = labelMap[action];
    }
  });
});
}

void boot();
