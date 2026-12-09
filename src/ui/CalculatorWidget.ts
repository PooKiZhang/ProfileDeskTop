import './calculatorWidget.css';
import { CALC_KEYPAD, CalculatorEngine } from '../core/calculatorEngine';

/**
 * 网页版计算器：简版页（lite.html）里直接躺在正文中，手机端主场景里挂在悬浮按钮上。
 *
 * 交互照着 3D 那台来：
 * - 平时缩小、歪着身子放在页面上；
 * - 点一下 → 从原位飞起来并且摆正，落到屏幕中央，背景压暗 + 虚化；
 * - 点背景任意位置或按 Esc → 沿原路飞回原处。
 *
 * 计算逻辑走 core/calculatorEngine，和 3D 场景里那台是同一套状态机。
 */

export interface CalculatorWidgetOptions {
  /** 挂载位置 */
  mount: HTMLElement;
  /**
   * inline：页面里有一份常驻的缩略形态（简版页）。
   * deferred：平时不占位，只从外部传入的起点方块（手机端的悬浮按钮）飞出来。
   */
  mode?: 'inline' | 'deferred';
  onOpenChange?: (open: boolean) => void;
}

export class CalculatorWidget {
  public readonly layer: HTMLDivElement;
  public readonly shell: HTMLDivElement;

  private readonly engine = new CalculatorEngine();
  private readonly mode: 'inline' | 'deferred';
  private readonly valueEl: HTMLSpanElement;
  private readonly memEl: HTMLSpanElement;
  private readonly opEl: HTMLSpanElement;
  private readonly onOpenChange?: (open: boolean) => void;

  private open = false;
  private restRect: DOMRect | null = null;
  private closeTimer = 0;

  constructor(opts: CalculatorWidgetOptions) {
    this.mode = opts.mode ?? 'inline';
    this.onOpenChange = opts.onOpenChange;

    this.layer = document.createElement('div');
    this.layer.className = 'calc-layer';
    this.layer.dataset.mode = this.mode === 'inline' ? 'rest' : 'hidden';

    const scrim = document.createElement('div');
    scrim.className = 'calc-scrim';
    this.layer.appendChild(scrim);

    const shell = document.createElement('div');
    shell.className = 'calc-shell';
    shell.setAttribute('role', 'dialog');
    shell.setAttribute('aria-label', '计算器');
    this.shell = shell;
    this.layer.appendChild(shell);

    // 顶部：绿/红小键 + 滑槽
    const head = document.createElement('div');
    head.className = 'calc-head';
    const dotG = document.createElement('span');
    dotG.className = 'calc-dot calc-dot--green';
    const dotR = document.createElement('span');
    dotR.className = 'calc-dot calc-dot--red';
    const slider = document.createElement('span');
    slider.className = 'calc-slider';
    head.append(dotG, dotR, slider);
    shell.appendChild(head);

    // LCD
    const lcd = document.createElement('div');
    lcd.className = 'calc-lcd';
    this.memEl = document.createElement('span');
    this.memEl.className = 'calc-lcd-mem';
    this.memEl.textContent = 'M';
    this.opEl = document.createElement('span');
    this.opEl.className = 'calc-lcd-op';
    this.valueEl = document.createElement('span');
    this.valueEl.className = 'calc-lcd-value';
    this.valueEl.textContent = '0';
    lcd.append(this.memEl, this.opEl, this.valueEl);
    shell.appendChild(lcd);

    const brand = document.createElement('div');
    brand.className = 'calc-brand';
    brand.textContent = 'BRAUN';
    shell.appendChild(brand);

    // 键位：和 3D 那台同一张表
    const keys = document.createElement('div');
    keys.className = 'calc-keys';
    CALC_KEYPAD.forEach((row) => {
      row.forEach((spec) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `calc-key calc-key--${spec.tone}`;
        btn.textContent = spec.glyph;
        btn.dataset.key = spec.id;
        btn.setAttribute('aria-label', spec.glyph);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          // 躺着的时候第一下只是把它拿起来，别悄悄改了数字
          if (!this.open) {
            this.openFrom(null);
            return;
          }
          this.press(spec.id);
        });
        keys.appendChild(btn);
      });
    });
    shell.appendChild(keys);

    const tip = document.createElement('p');
    tip.className = 'calc-tip';
    tip.textContent = '点背景任意位置 · 放回桌上';
    shell.appendChild(tip);

    // 点机身不关闭，点背景才飞回去
    shell.addEventListener('click', (e) => e.stopPropagation());
    scrim.addEventListener('click', () => this.close());
    if (this.mode === 'inline') {
      shell.addEventListener('click', () => {
        if (!this.open) this.openFrom(null);
      });
    }

    opts.mount.appendChild(this.layer);
    window.addEventListener('keydown', this.handleKeydown);
    window.addEventListener('resize', this.handleResize);
  }

  private press(key: string): void {
    this.engine.press(key);
    this.renderLcd();
    const btn = this.layer.querySelector<HTMLButtonElement>(`[data-key="${key}"]`);
    if (btn) {
      btn.classList.add('is-down');
      window.setTimeout(() => btn.classList.remove('is-down'), 110);
    }
  }

  private renderLcd(): void {
    const state = this.engine.state;
    const text = state.error ? 'ERROR' : state.value;
    this.valueEl.textContent = text;
    this.valueEl.classList.toggle('is-long', text.length > 7 && text.length <= 10);
    this.valueEl.classList.toggle('is-very-long', text.length > 10);
    this.memEl.classList.toggle('is-on', state.hasMemory);
    this.opEl.textContent = state.opGlyph || '+';
    this.opEl.classList.toggle('is-on', Boolean(state.opGlyph));
  }

  /** 从页面里的原位（或外部给的起点方块）飞到屏幕中央 */
  public openFrom(origin: DOMRect | null): void {
    if (this.open) return;
    this.open = true;
    window.clearTimeout(this.closeTimer);

    const shell = this.shell;
    // 起飞前的落脚点：inline 模式就是它现在待着的那个位置
    const from = origin ?? shell.getBoundingClientRect();
    this.restRect = from;

    // deferred 模式下容器是 display:none，量之前先切成浮层并让 CSS 宽度生效
    this.layer.dataset.mode = 'float';
    shell.style.transition = 'none';
    shell.style.transform = 'none';
    shell.style.width = '';
    const w = shell.offsetWidth || 320;
    const h = shell.offsetHeight;

    shell.style.width = `${w}px`;
    shell.style.transformOrigin = 'top left';
    shell.style.transition = 'none';

    const fromScale = from.width / w;
    shell.style.transform = `translate(${from.left}px, ${from.top}px) scale(${fromScale})`;
    void shell.offsetWidth;

    const { tx, ty, scale } = this.targetTransform(w, h);
    shell.style.transition = '';
    shell.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    this.layer.classList.add('is-open');
    document.documentElement.style.overflow = 'hidden';
    this.onOpenChange?.(true);
  }

  private targetTransform(w: number, h: number): { tx: number; ty: number; scale: number } {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxW = Math.min(360, vw - 32);
    const maxH = vh - 90;
    const scale = Math.min(maxW / w, maxH / h, 1.7);
    return {
      tx: (vw - w * scale) / 2,
      ty: (vh - h * scale) / 2,
      scale,
    };
  }

  /** 飞回原位；deferred 模式（手机端）飞回悬浮按钮的方块 */
  public close(origin?: DOMRect | null): void {
    if (!this.open) return;
    this.open = false;
    this.layer.classList.remove('is-open');
    document.documentElement.style.overflow = '';

    const shell = this.shell;
    const back = this.restRect ?? origin ?? null;
    if (back) {
      const w = shell.offsetWidth;
      shell.style.transform = `translate(${back.left}px, ${back.top}px) scale(${back.width / w})`;
    } else {
      shell.style.transform = `translate(${window.innerWidth / 2}px, ${window.innerHeight / 2}px) scale(0.2)`;
    }

    this.onOpenChange?.(false);
    this.closeTimer = window.setTimeout(() => {
      shell.style.transform = '';
      shell.style.transition = '';
      shell.style.width = '';
      shell.style.transformOrigin = '';
      this.layer.dataset.mode = this.mode === 'inline' ? 'rest' : 'hidden';
    }, 700);
  }

  public toggle(origin?: DOMRect | null): void {
    if (this.open) this.close(origin);
    else this.openFrom(origin ?? null);
  }

  public isOpen(): boolean {
    return this.open;
  }

  private handleKeydown = (e: KeyboardEvent): void => {
    if (!this.open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      // 主场景的 Esc 是「返回桌面」，这里必须抢在它前面吃掉
      e.stopImmediatePropagation();
      this.close();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Backspace' || e.key === '/') e.preventDefault();
    const map: Record<string, string> = {
      '+': 'plus',
      '-': 'minus',
      '*': 'multiply',
      x: 'multiply',
      '/': 'divide',
      Enter: 'equals',
      '=': 'equals',
      '.': 'dot',
      ',': 'dot',
      '%': 'percent',
      c: 'clear',
      C: 'clear',
      Backspace: 'clear',
      r: 'sqrt',
      m: 'memAdd',
    };
    if (/^\d$/.test(e.key)) {
      this.press(e.key);
      return;
    }
    const key = map[e.key];
    if (key) this.press(key);
  };

  private handleResize = (): void => {
    if (!this.open) return;
    const w = this.shell.offsetWidth;
    const h = this.shell.offsetHeight;
    const { tx, ty, scale } = this.targetTransform(w, h);
    this.shell.style.transition = 'none';
    this.shell.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
    window.setTimeout(() => {
      this.shell.style.transition = '';
    }, 30);
  };
}

/** 手机端主场景的悬浮入口：按钮 → 计算器从按钮位置飞出来 */
export function mountCalculatorFab(host: HTMLElement): CalculatorWidget {
  const widget = new CalculatorWidget({
    mount: document.body,
    mode: 'deferred',
    onOpenChange(open) {
      fab.setAttribute('aria-expanded', String(open));
    },
  });

  const fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'calc-fab';
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = '<span aria-hidden="true">🧮</span><span>算点东西</span>';
  fab.addEventListener('click', () => {
    if (widget.isOpen()) {
      widget.close(fab.getBoundingClientRect());
      return;
    }
    const rect = fab.getBoundingClientRect();
    // 从按钮的位置长出来，读起来像"从桌上拿起来"
    widget.openFrom(new DOMRect(rect.left, rect.top, 24, 24));
  });
  // 按钮挂在页面层，不能塞进 widget.layer：那个容器在 deferred 模式下是 display:none
  host.appendChild(fab);
  host.appendChild(widget.layer);
  return widget;
}
