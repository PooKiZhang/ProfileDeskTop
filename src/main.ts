import './style.css';
import { DeskExperience } from './scene/DeskExperience';
import { ProjectReader } from './ui/ProjectReader';
import { SiteShell } from './ui/SiteShell';
import { detectQuality, hasWebGL, LITE_PAGE_URL } from './config/quality';
import { loadCatalog, getResumePdf } from './config/catalog';

// 没有 WebGL（老设备、内嵌浏览器、禁用了硬件加速）时，直接走纯 HTML 简版页，
// 不留一个白屏或一句「加载失败」给访客。
if (!hasWebGL()) {
  window.location.replace(LITE_PAGE_URL);
}

async function loadResumeImagesAsCanvases(urls: string[]): Promise<HTMLCanvasElement[]> {
  const results = await Promise.all(
    urls.map(
      (url) =>
        new Promise<HTMLCanvasElement | null>((resolve) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || 1240;
            canvas.height = img.naturalHeight || 1754;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(null);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas);
          };
          img.onerror = () => resolve(null);
          img.src = url;
        })
    )
  );
  return results.filter((c): c is HTMLCanvasElement => c !== null);
}

async function boot(): Promise<void> {
  // 后台目录只需先拉一次；简历优先直接贴后台预生成的 WebP 页图（免加载 1.6MB pdf.js）。
  await loadCatalog();
  const resumePdf = getResumePdf();
  const loadResume = resumePdf
    ? () => {
        if (resumePdf.pages && resumePdf.pages.length > 0) {
          return loadResumeImagesAsCanvases(resumePdf.pages).then((pages) =>
            pages.length > 0
              ? pages
              : import('./config/resumePdf').then((m) => m.loadResumePdf(resumePdf.pdfUrl))
          );
        }
        return import('./config/resumePdf').then((m) => m.loadResumePdf(resumePdf.pdfUrl));
      }
    : undefined;

  const quality = detectQuality();

const appRoot = document.getElementById('app') as HTMLDivElement;
const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const loadingOverlay = document.getElementById('loading-overlay') as HTMLDivElement;
const loadingStatus = document.getElementById('loading-status') as HTMLParagraphElement;
const loadingBar = document.getElementById('loading-bar') as HTMLDivElement;
const loadingPct = document.getElementById('loading-pct') as HTMLSpanElement;
const loadingMode = document.getElementById('loading-mode') as HTMLSpanElement;
const loadingEnterPrompt = document.getElementById('loading-enter-prompt') as HTMLDivElement;
const loadingSoundBox = document.getElementById('loading-sound-box') as HTMLDivElement;

let loadingReady = false;
let loadingEntered = false;
let loadingSoundOn = true;

loadingSoundBox.querySelectorAll<HTMLButtonElement>('[data-load-sound]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    loadingSoundOn = btn.dataset.loadSound === 'on';
    loadingSoundBox.querySelectorAll<HTMLButtonElement>('[data-load-sound]').forEach((b) => {
      const active = (b.dataset.loadSound === 'on') === loadingSoundOn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-checked', String(active));
    });
  });
});

function enterFromLoadingOverlay(): void {
  if (!loadingReady || loadingEntered) return;
  loadingEntered = true;
  loadingOverlay.classList.add('is-hidden');
  if (loadingSoundOn) {
    deskRef?.setSoundOn(true);
  }
}

loadingOverlay.addEventListener('click', () => {
  enterFromLoadingOverlay();
});

window.addEventListener('keydown', (e) => {
  if (loadingReady && !loadingEntered && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    enterFromLoadingOverlay();
  }
});
const hoverTooltip = document.getElementById('hover-tooltip') as HTMLDivElement;
const onboardingHint = document.getElementById('onboarding-hint') as HTMLDivElement;
const dismissHintBtn = document.getElementById('dismiss-hint') as HTMLButtonElement;
const returnDeskBtn = document.getElementById('return-desk-btn') as HTMLButtonElement;
const resumeHint = document.getElementById('resume-hint') as HTMLDivElement;
const deckHud = document.getElementById('deck-hud') as HTMLDivElement;
const deckHudState = document.getElementById('deck-hud-state') as HTMLSpanElement;
const deckHudTape = document.getElementById('deck-hud-tape') as HTMLSpanElement;
const deckHudVol = document.getElementById('deck-hud-vol') as HTMLSpanElement;
const soundToggleBtn = document.getElementById('sound-toggle') as HTMLButtonElement;
const soundToggleLabel = document.getElementById('sound-toggle-label') as HTMLSpanElement;

onboardingHint.hidden = true;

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

const siteShell = new SiteShell(appRoot, {
  onFocusSection(sec, animate = true) {
    deskRef?.focusSiteSection(sec, animate);
  },
  onLayoutChange(mode, animate = true) {
    deskRef?.setDrawerLayout(mode, animate);
  },
  onPreviewFloppy(projectId) {
    deskRef?.previewFloppy(projectId);
  },
  onInsertProjectIn3D(projectId) {
    deskRef?.selectProjectTape(projectId);
  },
  onOpenResumeIn3D() {
    deskRef?.focusResume();
  },
  onPlayTape(index) {
    deskRef?.playTapeByIndex(index);
  },
  onToggleTapePlay() {
    deskRef?.deckTogglePlay();
  },
  onToggleSound() {
    if (!deskRef) return;
    deskRef.setSoundOn(!deskRef.isSoundOn());
  },
  onToggleHelpHint() {
    onboardingHint.hidden = !onboardingHint.hidden;
  },
  onReturnDeskCamera() {
    if (deskRef && deskRef.getCameraMode() !== 'desk') {
      deskRef.returnToDesk();
    }
  },
  onZoomImage(src, caption) {
    reader.openLightbox(src, caption);
  },
});

const experience = new DeskExperience(canvas, {
  onLoadProgress(ratio, message) {
    const pct = Math.max(4, Math.min(100, Math.round(ratio * 100)));
    loadingBar.style.width = `${pct}%`;
    loadingPct.textContent = `${pct}%`;
    loadingStatus.textContent = message;
  },
  onReady() {
    experience.resize();
    const openedHash = siteShell.syncFromHash();
    if (!openedHash) {
      experience.setDrawerLayout('drawer', false);
      experience.focusSiteSection('hero', false);
    }
    loadingReady = true;
    loadingBar.style.width = '100%';
    loadingPct.textContent = '100%';
    loadingMode.textContent = '▶ READY';
    loadingStatus.hidden = true;
    loadingEnterPrompt.hidden = false;
    loadingSoundBox.hidden = false;
    loadingOverlay.classList.add('is-ready');
  },
  onHoverChange(meta, x, y) {
    siteShell.setHoverLabel(meta ? meta.label : null, x, y);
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
    siteShell.notifyCameraMode(mode);
    // 左下角 #desk-back-bar 统一承接所有 3D 模式的返回与状态提示，不再显示重复的底部居中按钮
    returnDeskBtn.hidden = true;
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
    // 声音开关同步背景音乐与磁带机状态
    const soundOn = deskRef ? deskRef.isSoundOn() : state.transport === 'play' && !state.muted;
    soundToggleBtn.setAttribute('aria-pressed', String(soundOn));
    soundToggleLabel.textContent = soundOn ? '音乐 开' : '音乐 关';
    siteShell.updateTapeState(state, soundOn);
  },
  onProjectLoaded(project) {
    reader.setActiveProject(project);
  },
  onProjectEjected() {
    reader.setActiveProject(null);
  },
  onExpandProject(project) {
    siteShell.openCaseStudy(project.id);
  },
  onZoomImage(src, caption) {
    reader.openLightbox(src, caption);
  },
  onBackCursorChange(visible, x, y) {
    siteShell.setBackCursor(visible, x, y);
  },
}, quality, loadResume);

deskRef = experience;

// 隐藏 IME 桥接框：在 3D 麦金塔屏内新建文本或重命名时，支持中文拼音等输入法完整录入（例如输入“你好”）
const crtImeBridge = document.createElement('textarea');
crtImeBridge.id = 'crt-ime-bridge';
crtImeBridge.setAttribute('aria-hidden', 'true');
crtImeBridge.style.cssText =
  'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0;padding:0;';
document.body.appendChild(crtImeBridge);

let imeComposing = false;
crtImeBridge.addEventListener('compositionstart', () => {
  imeComposing = true;
});
crtImeBridge.addEventListener('compositionend', () => {
  imeComposing = false;
  const text = crtImeBridge.value;
  crtImeBridge.value = '';
  if (text) experience.insertCrtText(text);
});
crtImeBridge.addEventListener('input', () => {
  if (imeComposing) return;
  const text = crtImeBridge.value;
  crtImeBridge.value = '';
  if (text) experience.insertCrtText(text);
});

canvas.addEventListener('pointerup', () => {
  if (experience.wantsCrtTextInput()) {
    window.setTimeout(() => crtImeBridge.focus({ preventScroll: true }), 0);
  } else if (document.activeElement === crtImeBridge) {
    crtImeBridge.blur();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (experience.wantsCrtTextInput() && experience.handleCrtKeyDown(e)) return;
    if (reader.handleEscape()) return;
    if (siteShell.handleEscape()) return;
    if (experience.getCameraMode() !== 'desk') {
      crtImeBridge.blur();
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
    if (imeComposing || e.isComposing || e.key === 'Process') return;
    if (document.activeElement === crtImeBridge && e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      // 常规字符交由 crtImeBridge 的 input/composition 事件处理，避免与英文输入重复或拦截中文输入法
      return;
    }
    if (experience.handleCrtKeyDown(e)) return;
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
  if (hintText) hintText.textContent = '轻点画面里的物件：电脑看作品、台灯开关、磁带放音乐';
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
