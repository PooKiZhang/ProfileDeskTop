/**
 * Braun 计算器的运算内核与键位表。
 *
 * 单独抽出来的原因：3D 场景里那台（scene/Calculator.ts）和简版页 / 手机端
 * 的网页版（ui/CalculatorWidget.ts）必须是同一套逻辑——同一份键位排布、
 * 同一套 12 位截断规则、同样的 Error 表现，不然同一台计算器在两处算出两个答案
 * 会很怪。这里不依赖 three，也不碰 DOM，纯状态机。
 */

export type CalcOperator = '+' | '-' | '*' | '/' | null;

export interface CalcKeySpec {
  id: string;
  glyph: string;
  /** 'dark' 功能列 / 'light' 数字 / 'yellow' 等号 */
  tone: 'dark' | 'light' | 'yellow';
}

/** 5 列 × 5 行，按真机（Braun ET66）排布 */
export const CALC_KEYPAD: CalcKeySpec[][] = [
  [
    { id: 'memAdd', glyph: 'M+', tone: 'dark' },
    { id: 'memSub', glyph: 'M−', tone: 'dark' },
    { id: 'memRecall', glyph: 'MR', tone: 'dark' },
    { id: 'memClear', glyph: 'MC', tone: 'dark' },
    { id: 'divide', glyph: '÷', tone: 'dark' },
  ],
  [
    { id: 'sqrt', glyph: '√', tone: 'dark' },
    { id: '7', glyph: '7', tone: 'light' },
    { id: '8', glyph: '8', tone: 'light' },
    { id: '9', glyph: '9', tone: 'light' },
    { id: 'multiply', glyph: '×', tone: 'dark' },
  ],
  [
    { id: 'percent', glyph: '%', tone: 'dark' },
    { id: '4', glyph: '4', tone: 'light' },
    { id: '5', glyph: '5', tone: 'light' },
    { id: '6', glyph: '6', tone: 'light' },
    { id: 'minus', glyph: '−', tone: 'dark' },
  ],
  [
    { id: 'reciprocal', glyph: '1/x', tone: 'dark' },
    { id: '1', glyph: '1', tone: 'light' },
    { id: '2', glyph: '2', tone: 'light' },
    { id: '3', glyph: '3', tone: 'light' },
    { id: 'plus', glyph: '+', tone: 'dark' },
  ],
  [
    { id: 'clear', glyph: 'C', tone: 'dark' },
    { id: '0', glyph: '0', tone: 'light' },
    { id: 'dot', glyph: '·', tone: 'light' },
    { id: 'equals', glyph: '=', tone: 'yellow' },
    { id: 'plus', glyph: '+', tone: 'dark' },
  ],
];

export interface CalcDisplayState {
  /** 屏幕上要显示的文字（已格式化） */
  value: string;
  /** 左下角的等待运算符，没有则为空串 */
  opGlyph: string;
  hasMemory: boolean;
  error: boolean;
}

const OP_GLYPH: Record<string, string> = { '*': '×', '/': '÷', '-': '−', '+': '+' };

export class CalculatorEngine {
  private entry = '0';
  private stored: number | null = null;
  private op: CalcOperator = null;
  private freshEntry = true;
  private memory = 0;
  private hasMemory = false;
  private justEvaluated = false;

  get state(): CalcDisplayState {
    return {
      value: this.entry,
      opGlyph: this.op ? OP_GLYPH[this.op] ?? '' : '',
      hasMemory: this.hasMemory,
      error: this.entry === 'Error',
    };
  }

  private get current(): number {
    const v = Number.parseFloat(this.entry);
    return Number.isFinite(v) ? v : 0;
  }

  private applyOp(a: number, b: number, op: CalcOperator): number {
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? Number.NaN : a / b;
      default:
        return b;
    }
  }

  /** 12 位截断：整数太长就退到科学计数法，和真实计算器屏幕一致 */
  private format(value: number): string {
    if (!Number.isFinite(value)) return 'Error';
    const abs = Math.abs(value);
    if (abs !== 0 && (abs >= 1e10 || abs < 1e-7)) {
      return value.toExponential(5).replace('e', 'E').replace('E+', 'E');
    }
    const rounded = Number.parseFloat(value.toPrecision(11));
    let text = String(rounded);
    if (text.length > 12) text = rounded.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    return text;
  }

  /** 键名入口，例如 '7'、'plus'、'equals' */
  press(key: string): void {
    if (/^\d$/.test(key)) {
      if (this.freshEntry || this.justEvaluated) {
        this.entry = key;
        this.freshEntry = false;
        this.justEvaluated = false;
      } else if (this.entry.replace('-', '').replace('.', '').length < 10) {
        this.entry = this.entry === '0' ? key : this.entry + key;
      }
      return;
    }

    if (key === 'dot') {
      if (this.freshEntry || this.justEvaluated) {
        this.entry = '0.';
        this.freshEntry = false;
        this.justEvaluated = false;
      } else if (!this.entry.includes('.')) {
        this.entry += '.';
      }
      return;
    }

    if (key === 'plus' || key === 'minus' || key === 'multiply' || key === 'divide') {
      const op: CalcOperator =
        key === 'plus' ? '+' : key === 'minus' ? '-' : key === 'multiply' ? '*' : '/';
      const current = this.current;
      if (this.stored !== null && this.op && !this.freshEntry) {
        const result = this.applyOp(this.stored, current, this.op);
        this.entry = this.format(result);
        this.stored = result;
      } else {
        this.stored = current;
      }
      this.op = op;
      this.freshEntry = true;
      this.justEvaluated = false;
      return;
    }

    if (key === 'equals') {
      if (this.stored !== null && this.op) {
        const result = this.applyOp(this.stored, this.current, this.op);
        this.entry = this.format(result);
        this.stored = null;
        this.op = null;
        this.freshEntry = true;
        this.justEvaluated = true;
      }
      return;
    }

    if (key === 'clear') {
      this.entry = '0';
      this.stored = null;
      this.op = null;
      this.freshEntry = true;
      this.justEvaluated = false;
      return;
    }

    if (key === 'sqrt') {
      const v = this.current;
      this.entry = this.format(v < 0 ? Number.NaN : Math.sqrt(v));
      this.freshEntry = true;
      this.justEvaluated = true;
      return;
    }

    if (key === 'percent') {
      this.entry = this.format(this.current / 100);
      this.freshEntry = true;
      this.justEvaluated = true;
      return;
    }

    if (key === 'reciprocal') {
      const v = this.current;
      this.entry = this.format(v === 0 ? Number.NaN : 1 / v);
      this.freshEntry = true;
      this.justEvaluated = true;
      return;
    }

    if (key === 'memAdd' || key === 'memSub') {
      this.memory += key === 'memAdd' ? this.current : -this.current;
      this.hasMemory = true;
      this.freshEntry = true;
      return;
    }

    if (key === 'memRecall') {
      this.entry = this.format(this.memory);
      this.freshEntry = true;
      this.justEvaluated = true;
      return;
    }

    if (key === 'memClear') {
      this.memory = 0;
      this.hasMemory = false;
    }
  }
}