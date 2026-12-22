/**
 * 磁带机的「声音」。
 *
 * 不带任何音频文件：5 盘磁带各自的曲子都用 WebAudio 现场合成（和弦铺底 + 贝斯 + 鼓 + 琶音），
 * 再过一遍「磁带」这条链路（轻微饱和 → 高频滚降 → 抖晃），听感上像一台真的卡带机。
 *
 * 后台上传的磁带带 MP3：走 <audio> 元素，接进同一条磁带链路（同样有底噪和抖晃），
 * 快进靠倍速播放（音调拔高，和真机一样），倒带靠逐帧回拨（只有底噪），播完从头再来。
 * 没传音频的磁带回落到内置的合成曲。
 *
 * 走带模型：
 *   - 整盘磁带按 16 分音符切成「步」，A 面 32 小节（512 步），B 面再 512 步；
 *     播放到一面的尽头会自动翻面掉头接着放（机身印着 AUTO REVERSE）。
 *   - 快进 / 倒带时走带速度 ×7：曲子按同样的位置加速播放、音调拔高，
 *     听感就是真机快进时那种「吱——」的尖啸。
 *   - 画面上的带盘角度、磁带卷大小都从这个位置算出来，所以声音和画面永远对得上。
 *
 * 浏览器要求先有用户手势才能出声，所以 unlock() 必须在点击回调里同步调用。
 */

export type Transport = 'stop' | 'play' | 'rew' | 'ff';
export type DeckKey = 'rew' | 'stop' | 'play' | 'ff';

export interface TapeState {
  transport: Transport;
  /** 0 = A 面，1 = B 面 */
  side: 0 | 1;
  /** 机器里装的是第几盘磁带，-1 = 没装 */
  tape: number;
  /** 0..1 */
  volume: number;
  muted: boolean;
}

/** 一面磁带的编排：每小节一个和弦，16 步一组鼓点 / 贝斯 / 琶音 */
interface SideSpec {
  /** 每小节的和弦：音阶上的度数（0 起，可以超过 7 表示高八度） */
  progression: number[][];
  /** 16 步：0 休止 / 1 根音 / 2 五度 / 3 高八度 */
  bass: number[];
  kick: number[];
  snare: number[];
  /** 16 步：0 不敲 / 1 闭镲 / 2 开镲 */
  hat: number[];
  /** 16 步：和弦里第几个音（0 起，可以超过和弦音数表示高八度），-1 休止 */
  arp: number[];
}

/** 写编排时用 16 个字符的字符串，载入时再解析成数组 */
interface SideDraft {
  progression: number[][];
  bass: string;
  kick: string;
  snare: string;
  hat: string;
  arp: number[];
}

const pat = (s: string): number[] => Array.from(s, (c) => (c === '.' ? 0 : c === 'o' ? 2 : 1));

const side = (d: SideDraft): SideSpec => ({
  progression: d.progression,
  bass: pat(d.bass),
  kick: pat(d.kick),
  snare: pat(d.snare),
  hat: pat(d.hat),
  arp: d.arp,
});

interface TapeProgram {
  title: string;
  bpm: number;
  /** 主音的 MIDI 音高 */
  root: number;
  scale: number[];
  /** 摇摆：反拍 16 分音符往后拖多少（0..0.3） */
  swing: number;
  padWave: OscillatorType;
  padCutoff: number;
  leadWave: OscillatorType;
  leadCutoff: number;
  drumLevel: number;
  sideA: SideSpec;
  sideB: SideSpec;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];

/** 顺序和磁带盒里内置的那 5 盘一一对应 */
const PROGRAMS: TapeProgram[] = [
  {
    title: "SUMMER '86",
    bpm: 104,
    root: 53, // F
    scale: MAJOR,
    swing: 0.05,
    padWave: 'sawtooth',
    padCutoff: 1150,
    leadWave: 'triangle',
    leadCutoff: 2600,
    drumLevel: 1,
    // I – V – vi – IV
    sideA: side({
      progression: [[0, 2, 4], [4, 6, 8], [5, 7, 9], [3, 5, 7]],
      bass: '1.....1.2.....3.',
      kick: 'x.......x.x.....',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.',
      arp: [0, -1, 1, -1, 2, -1, 1, -1, 0, -1, 1, -1, 2, -1, 3, -1],
    }),
    // IV – V – iii – vi
    sideB: side({
      progression: [[3, 5, 7], [4, 6, 8], [2, 4, 6], [5, 7, 9]],
      bass: '1..1..1.2..1..3.',
      kick: 'x.......x.x.....',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.',
      arp: [0, -1, 2, -1, 1, -1, 3, -1, 2, -1, 1, -1, 0, -1, -1, -1],
    }),
  },
  {
    title: 'CITY POP',
    bpm: 112,
    root: 50, // D
    scale: MAJOR,
    swing: 0.04,
    padWave: 'sawtooth',
    padCutoff: 1500,
    leadWave: 'square',
    leadCutoff: 1900,
    drumLevel: 1,
    // IVmaj7 – V – iii7 – vi7
    sideA: side({
      progression: [[3, 5, 7, 9], [4, 6, 8], [2, 4, 6, 8], [5, 7, 9, 11]],
      bass: '1..1..2.1..1.32.',
      kick: 'x.....x.x.....x.',
      snare: '....x.......x...',
      hat: 'xxx.xxx.xxx.xxxo',
      arp: [0, 2, 1, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 1, 3, -1],
    }),
    // I – V – IV – V
    sideB: side({
      progression: [[0, 2, 4, 6], [4, 6, 8], [3, 5, 7], [4, 6, 8, 10]],
      bass: '1..1..2.1..1.32.',
      kick: 'x.....x.x.....x.',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.',
      arp: [3, 2, 1, 0, 2, 1, 0, -1, 3, 2, 1, 0, 4, 3, 2, 1],
    }),
  },
  {
    title: 'LO-FI',
    bpm: 76,
    root: 48, // C
    scale: MAJOR,
    swing: 0.16,
    padWave: 'triangle',
    padCutoff: 820,
    leadWave: 'sine',
    leadCutoff: 2200,
    drumLevel: 0.72,
    // ii7 – V7 – Imaj7 – vi7
    sideA: side({
      progression: [[1, 3, 5, 7], [4, 6, 8, 10], [0, 2, 4, 6], [5, 7, 9, 11]],
      bass: '1.......2..1....',
      kick: 'x......xx.......',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.xx',
      arp: [0, -1, -1, 1, -1, -1, 2, -1, -1, 1, -1, -1, 3, -1, -1, -1],
    }),
    // IVmaj7 – iii7 – ii7 – Imaj7
    sideB: side({
      progression: [[3, 5, 7, 9], [2, 4, 6, 8], [1, 3, 5, 7], [0, 2, 4, 6]],
      bass: '1.......2..1..2.',
      kick: 'x......xx.......',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.xx',
      arp: [3, -1, 2, -1, -1, 1, -1, -1, 2, -1, -1, 0, -1, 1, -1, -1],
    }),
  },
  {
    title: 'SYNTH',
    bpm: 96,
    root: 57, // A
    scale: MINOR,
    swing: 0,
    padWave: 'sawtooth',
    padCutoff: 1300,
    leadWave: 'sawtooth',
    leadCutoff: 2300,
    drumLevel: 1,
    // i – VI – III – VII
    sideA: side({
      progression: [[0, 2, 4], [5, 7, 9], [2, 4, 6], [6, 8, 10]],
      bass: '1.1.1.1.1.1.1.1.',
      kick: 'x...x...x...x...',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.',
      arp: [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 4, 3, 2, 1],
    }),
    // i – VII – VI – VII
    sideB: side({
      progression: [[0, 2, 4], [6, 8, 10], [5, 7, 9], [6, 8, 10]],
      bass: '1.1.1.1.2.2.2.2.',
      kick: 'x...x...x...x...',
      snare: '....x.......x...',
      hat: 'x.xxx.xxx.xxx.xx',
      arp: [3, 2, 1, 0, 3, 2, 1, 0, 4, 3, 2, 1, 4, 3, 2, 1],
    }),
  },
  {
    title: 'MIX VOL.1',
    bpm: 120,
    root: 55, // G
    scale: MAJOR,
    swing: 0.03,
    padWave: 'triangle',
    padCutoff: 1400,
    leadWave: 'square',
    leadCutoff: 2100,
    drumLevel: 1,
    // I – IV – I – V
    sideA: side({
      progression: [[0, 2, 4], [3, 5, 7], [0, 2, 4], [4, 6, 8]],
      bass: '1..1..1.1..1..2.',
      kick: 'x.......xx......',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.x.',
      arp: [0, 1, 2, -1, 1, 2, 0, -1, 0, 1, 2, -1, 3, 2, 1, -1],
    }),
    // vi – IV – I – V
    sideB: side({
      progression: [[5, 7, 9], [3, 5, 7], [0, 2, 4], [4, 6, 8]],
      bass: '1..1..1.1..1..2.',
      kick: 'x.......xx......',
      snare: '....x.......x...',
      hat: 'x.x.x.x.x.x.x.o.',
      arp: [2, -1, 1, 0, 2, -1, 1, 0, 2, 3, 2, 1, 0, -1, 1, 2],
    }),
  },
];

/** 磁带机里现在有哪些磁带：id、标题，以及后台上传的音频（没有就是内置合成曲） */
export interface TapeSource {
  /** 磁带 id：builtin_1…builtin_5 对应内置的那 5 首合成曲 */
  id?: string;
  title: string;
  audioUrl?: string;
}

const STEPS = 16;
const SIDE_BARS = 32;
const SIDE_STEPS = SIDE_BARS * STEPS;
/** 快进 / 倒带的走带倍速 */
const WIND = 7;
/** 文件磁带快进时的播放倍速（音调跟着拔高） */
const FILE_WIND = 4;
/** 提前多久把音符排进时间线（秒） */
const LOOKAHEAD = 0.16;
/** 快进时音调拔高多少（真机是整倍速，7 倍会高到听不见，取个折中） */
const WIND_PITCH = 1.8;

const mtof = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12);

/** 音阶上的第 deg 度（0 起）对应哪个 MIDI 音 */
function degreeToMidi(root: number, scale: number[], deg: number): number {
  const n = scale.length;
  const oct = Math.floor(deg / n);
  return root + scale[((deg % n) + n) % n] + 12 * oct;
}

export class TapeAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: GainNode | null = null;
  private tone: BiquadFilterNode | null = null;
  private hiss: GainNode | null = null;
  private echoIn: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noise: AudioBuffer | null = null;

  private tape = -1;
  private transport: Transport = 'stop';
  private volume = 0.6;
  private muted = false;

  /** 磁带机里有哪些磁带（内置 5 盘 + 后台新增），顺序和磁带盒一致 */
  private sources: TapeSource[] = PROGRAMS.map((p) => ({ title: p.title }));
  /** 当前这盘的文件音频（有就是后台上传的那盘） */
  private el: HTMLAudioElement | null = null;
  private elNode: MediaElementAudioSourceNode | null = null;

  /** 走带位置（浮点，0..512）：磁带从头到尾的物理位置。A 面正着放，B 面反着放 */
  private g = 0;
  /** 当前在放哪一面：走到一面的尽头自动翻面，A → B → A 循环 */
  private side: 0 | 1 = 0;
  /** 时钟锚点：时钟 t0 时刻走到 g0；走带方向与倍速由 clockDir / rate 决定 */
  private t0 = 0;
  private g0 = 0;
  private clockDir = 0;
  private rate = 0;
  private nextStep = 0;
  /** 走到哪一步自动弹键（快进到头 / 倒带到头）；null = 不停 */
  private endStep: number | null = null;
  private timer = 0;
  private disposed = false;
  private readonly onChange?: (state: TapeState) => void;

  constructor(onChange?: (state: TapeState) => void) {
    this.onChange = onChange;
  }

  public get state(): TapeState {
    return {
      transport: this.transport,
      side: this.side,
      tape: this.tape,
      volume: this.volume,
      muted: this.muted,
    };
  }

  /** 当前面里的走带位置 0..1 */
  public get position(): number {
    return Math.min(1, Math.max(0, this.g / SIDE_STEPS));
  }

  /** 带符号的走带速度：播放 ±1，快进 / 倒带 ±7，停止 0（负值 = 反着走） */
  public get speed(): number {
    if (this.tape < 0) return 0;
    if (this.transport === 'ff') return WIND;
    if (this.transport === 'rew') return -WIND;
    if (this.transport === 'play') return this.el ? 1 : this.clockDir;
    return 0;
  }

  /** 左边那只带盘上还剩多少带（0..1） */
  public get leftFraction(): number {
    return 1 - this.position;
  }

  public get tapeTitle(): string {
    return this.tape >= 0 ? this.sources[this.tape]?.title ?? '' : '';
  }

  /** 告诉磁带机现在有哪些磁带（顺序要和磁带盒一致）；在装带之前调用 */
  public setTapes(sources: TapeSource[]): void {
    this.sources = sources.length > 0 ? sources : PROGRAMS.map((p) => ({ title: p.title }));
  }

  /** 必须在用户手势里调用：建 AudioContext 并放行 */
  public unlock(): void {
    if (this.disposed) return;
    if (!this.ctx) this.build();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** 按一颗键：播放 / 停止 / 倒带 / 快进 */
  public press(key: DeckKey): void {
    this.unlock();
    this.clunk(key === 'stop' ? 0.8 : 1);
    if (key === 'stop') {
      this.engage('stop');
      return;
    }
    // 真机的按键是自锁的：已经按下的键再按一次不会有任何变化
    if (key === this.transport) return;
    this.engage(key);
  }

  /** 装进一盘磁带：从头开始放 */
  public loadTape(index: number): void {
    this.unlock();
    this.releaseElement();
    this.tape = index;
    this.g = 0;
    this.side = 0;
    const url = this.sources[index]?.audioUrl;
    if (url) this.attachElement(url);
    this.engage('play');
  }

  /** 磁带退出来 */
  public ejectTape(): void {
    if (this.tape < 0) return;
    this.releaseElement();
    this.tape = -1;
    this.g = 0;
    this.engage('stop');
  }

  public setVolume(v: number): void {
    const next = Math.min(1, Math.max(0, v));
    if (next === this.volume && !this.muted) return;
    this.volume = next;
    this.muted = false;
    this.applyVolume();
    this.emit();
  }

  public toggleMute(): void {
    this.muted = !this.muted;
    this.applyVolume();
    this.emit();
  }

  /** 每帧调用：推进走带位置，并把接下来的音符排进时间线 */
  public update(dt = 1 / 60): void {
    if (this.el) {
      this.updateFile(dt);
      return;
    }
    const t = this.now();
    if (this.clockDir !== 0) {
      const sps = this.stepsPerSecond() * this.rate * this.clockDir;
      this.g = Math.min(SIDE_STEPS, Math.max(0, this.g0 + (t - this.t0) * sps));
    }
    this.pump();
  }

  public dispose(): void {
    this.disposed = true;
    window.clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.releaseElement();
    void this.ctx?.close();
    this.ctx = null;
  }

  /** 调试 / 验收用：当前输出的均方根电平 */
  public debugLevel(): number {
    const an = this.analyser;
    if (!an) return 0;
    const buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.sqrt(sum / buf.length);
  }

  public debugContextState(): string {
    return this.ctx ? this.ctx.state : 'none';
  }

  // ———————————————————— 走带 ————————————————————

  private now(): number {
    // 没有音频设备时退回系统时钟，画面照常走带
    return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
  }

  private stepsPerSecond(): number {
    const prog = this.program;
    return prog ? (prog.bpm / 60) * 4 : 0;
  }

  private get program(): TapeProgram | null {
    if (this.tape < 0) return null;
    // 内置那 5 盘（id 是 builtin_1…builtin_5）：各放各的合成曲，改顺序、删掉别的都不受影响；
    // 其它没传音频的磁带按序号轮流借一首
    const m = /^builtin[-_](\d)$/.exec(this.sources[this.tape]?.id ?? '');
    if (m) return PROGRAMS[Number(m[1]) - 1] ?? null;
    return PROGRAMS[this.tape % PROGRAMS.length] ?? null;
  }

  private engage(t: Transport): void {
    this.transport = t;
    this.clockDir = 0;
    this.rate = 0;
    this.endStep = null;

    if (this.el) {
      this.engageFile(this.el, t);
      this.applyTone();
      this.emit();
      return;
    }

    if (t !== 'stop' && this.program) {
      this.clockDir = t === 'rew' ? -1 : t === 'ff' ? 1 : this.side === 0 ? 1 : -1;
      this.rate = t === 'play' ? 1 : WIND;
      this.t0 = this.now() + 0.03;
      this.g0 = this.g;
      this.nextStep =
        this.clockDir > 0 ? Math.ceil(this.g0 + 1e-6) : Math.floor(this.g0 - 1e-6);
      if (t === 'ff') this.endStep = SIDE_STEPS;
      else if (t === 'rew') this.endStep = 0;
    }
    this.applyTone();
    this.emit();
  }

  private pump = (): void => {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.clockDir === 0) return;
    const base = this.stepsPerSecond() * this.rate;

    for (let guard = 0; guard < 96; guard++) {
      const sps = base * this.clockDir;
      const step = this.nextStep;
      const t = this.t0 + (step - this.g0) / sps;
      if (t > ctx.currentTime + LOOKAHEAD) break;

      // 播放走到一面的尽头：自动翻面，掉头放另一面（A → B → A 一直循环）
      if (this.transport === 'play') {
        const atEnd = this.clockDir > 0 ? step >= SIDE_STEPS : step < 0;
        if (atEnd) {
          const tFlip = Math.max(ctx.currentTime, t);
          this.side = this.side === 0 ? 1 : 0;
          this.clockDir = -this.clockDir;
          this.t0 = tFlip;
          this.g0 = this.clockDir > 0 ? 0 : SIDE_STEPS;
          this.nextStep = this.clockDir > 0 ? 0 : SIDE_STEPS - 1;
          this.clunkAt(tFlip, 0.7);
          this.emit();
          continue;
        }
      } else if (this.endStep !== null) {
        // 倒带走到磁带最开头，或快进走到这一面的尽头：自动弹键
        const stopAt = this.endStep;
        if (this.clockDir < 0 ? step <= stopAt : step >= stopAt) {
          this.autoStop(stopAt, Math.max(ctx.currentTime, t));
          return;
        }
      }
      this.schedule(step, Math.max(t, ctx.currentTime + 0.004));
      this.nextStep += this.clockDir;
    }
  };

  private autoStop(step: number, t: number): void {
    this.g = step;
    this.engage('stop');
    this.clunkAt(t, 0.9);
  }

  // ———————————————————— 文件磁带（后台上传的 MP3） ————————————————————

  private attachElement(url: string): void {
    const el = new Audio();
    el.preload = 'auto';
    el.src = url;
    // 接进磁带那条链路：同样有饱和、高频滚降和抖晃
    if (this.ctx && this.music) {
      try {
        this.elNode = this.ctx.createMediaElementSource(el);
        this.elNode.connect(this.music);
      } catch (err) {
        console.warn('MP3 接不进磁带链路，改为直接播放：', err);
        this.elNode = null;
      }
    }
    this.el = el;
    this.applyVolume();
  }

  private releaseElement(): void {
    const el = this.el;
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
    this.elNode?.disconnect();
    this.elNode = null;
    this.el = null;
  }

  private engageFile(el: HTMLAudioElement, t: Transport): void {
    if (t === 'stop') {
      el.pause();
      return;
    }
    if (t === 'rew') {
      // 倒带：磁带往回卷，没有声音，只有底噪
      el.pause();
      return;
    }
    // 快进：整倍速播放，音调跟着拔高，和真机一样「吱——」
    const elAny = el as HTMLAudioElement & { webkitPreservesPitch?: boolean };
    el.preservesPitch = false;
    elAny.webkitPreservesPitch = false;
    el.playbackRate = t === 'ff' ? FILE_WIND : 1;
    if (el.ended || (el.duration > 0 && el.currentTime >= el.duration - 0.02)) el.currentTime = 0;
    void el.play().catch(() => {
      /* 浏览器拦了自动播放：等下一次点击再试 */
    });
  }

  private updateFile(dt: number): void {
    const el = this.el;
    if (!el) return;
    const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;

    if (this.transport === 'rew') {
      el.currentTime = Math.max(0, el.currentTime - dt * WIND);
      if (el.currentTime <= 0) {
        this.g = 0;
        this.engage('stop');
        this.clunk(0.9);
        return;
      }
    } else if (this.transport === 'ff') {
      if (el.ended) {
        this.g = SIDE_STEPS;
        this.engage('stop');
        this.clunk(0.9);
        return;
      }
    } else if (this.transport === 'play' && el.ended) {
      // 播完从头再来
      el.currentTime = 0;
      void el.play().catch(() => {});
    }

    this.g = dur > 0 ? Math.min(SIDE_STEPS, (el.currentTime / dur) * SIDE_STEPS) : 0;
  }

  private emit(): void {
    this.onChange?.(this.state);
  }

  // ———————————————————— 音频链路 ————————————————————

  private build(): void {
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor();
      this.ctx = ctx;

      // 白噪声：军鼓、踩镲、底噪、机械声共用
      const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noise = noise;

      const master = ctx.createGain();
      master.gain.value = 0;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.18;
      master.connect(comp).connect(ctx.destination);
      this.master = master;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      comp.connect(analyser);
      this.analyser = analyser;

      // 磁带链路：音乐 → 去直流 → 轻微饱和 → 高频滚降 → 抖晃 → 总音量
      const music = ctx.createGain();
      music.gain.value = 0.75;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 38;
      const sat = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = Math.tanh(x * 1.7) / Math.tanh(1.7);
      }
      sat.curve = curve;
      sat.oversample = '2x';
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 5200;
      tone.Q.value = 0.5;
      const wow = ctx.createDelay(0.05);
      wow.delayTime.value = 0.011;
      // 抖晃：慢的走带起伏 + 快的马达颤动
      const lfo = (freq: number, depth: number): void => {
        const o = ctx.createOscillator();
        o.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.value = depth;
        o.connect(g).connect(wow.delayTime);
        o.start();
      };
      lfo(0.55, 0.0007);
      lfo(6.3, 0.00009);
      music.connect(hp).connect(sat).connect(tone).connect(wow).connect(master);
      this.music = music;
      this.tone = tone;

      // 琶音的延时回声
      const echoIn = ctx.createGain();
      echoIn.gain.value = 1;
      const echo = ctx.createDelay(1);
      echo.delayTime.value = 0.29;
      const fb = ctx.createGain();
      fb.gain.value = 0.3;
      const wet = ctx.createGain();
      wet.gain.value = 0.3;
      echoIn.connect(echo);
      echo.connect(fb).connect(echo);
      echo.connect(wet).connect(music);
      this.echoIn = echoIn;

      // 磁带底噪
      const hissSrc = ctx.createBufferSource();
      hissSrc.buffer = noise;
      hissSrc.loop = true;
      const hissHp = ctx.createBiquadFilter();
      hissHp.type = 'highpass';
      hissHp.frequency.value = 2400;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0;
      hissSrc.connect(hissHp).connect(hissGain).connect(master);
      hissSrc.start();
      this.hiss = hissGain;

      // 页面切到后台时暂停时钟，回来时接着放
      document.addEventListener('visibilitychange', this.handleVisibility);
      this.timer = window.setInterval(this.pump, 30);
      this.applyVolume();
      this.applyTone();
    } catch (err) {
      console.warn('磁带机音频不可用，改为静音走带：', err);
      this.ctx = null;
    }
  }

  private handleVisibility = (): void => {
    const ctx = this.ctx;
    const el = this.el;
    const winding = this.transport === 'play' || this.transport === 'ff';
    if (document.hidden) {
      el?.pause();
      if (ctx) void ctx.suspend();
    } else {
      if (ctx) void ctx.resume();
      if (el && winding && !this.disposed) void el.play().catch(() => {});
    }
  };

  private applyVolume(): void {
    const ctx = this.ctx;
    const target = this.muted ? 0 : Math.pow(this.volume, 1.6) * 0.85;
    // 音频链路没建成时，文件磁带直接用元素自己的音量
    if (this.el && !this.elNode) this.el.volume = Math.min(1, target);
    if (!ctx || !this.master) return;
    // 音量旋钮走指数曲线，手感上更均匀
    this.master.gain.setTargetAtTime(target, ctx.currentTime, 0.03);
  }

  private applyTone(): void {
    const ctx = this.ctx;
    if (!ctx || !this.music || !this.tone || !this.hiss) return;
    const t = ctx.currentTime;
    const running = this.transport !== 'stop' && this.tape >= 0;
    const winding = this.transport === 'ff' || this.transport === 'rew';
    this.tone.frequency.setTargetAtTime(winding ? 8200 : 5200, t, 0.04);
    this.music.gain.setTargetAtTime(winding ? 0.42 : 0.75, t, 0.04);
    this.hiss.gain.setTargetAtTime(running ? (winding ? 0.02 : 0.011) : 0, t, 0.05);
  }

  // ———————————————————— 合成 ————————————————————

  private schedule(g: number, t: number): void {
    const ctx = this.ctx;
    const prog = this.program;
    if (!ctx || !prog) return;
    const local = Math.min(SIDE_STEPS - 1, Math.max(0, g));
    // B 面是反着走的：磁带往回退，音乐按它自己的顺序往前走
    const music = this.side === 0 ? local : SIDE_STEPS - 1 - local;
    const bar = Math.floor(music / STEPS);
    const s = music % STEPS;
    const spec = this.side === 0 ? prog.sideA : prog.sideB;
    const wind = this.rate > 1;
    const stepDur = 1 / (this.stepsPerSecond() * this.rate);
    const tt = t + (s % 2 === 1 ? prog.swing * stepDur : 0);
    const chord = spec.progression[bar % spec.progression.length];
    const tones = chord.map((d) => degreeToMidi(prog.root, prog.scale, d));
    const drums = prog.drumLevel * (wind ? 0.55 : 1);

    if (spec.kick[s]) this.kick(tt, drums, wind);
    if (spec.snare[s]) this.snare(tt, drums, wind);
    const hat = spec.hat[s];
    if (hat) this.hatNoise(tt, drums * (hat === 2 ? 0.5 : s % 4 === 2 ? 1 : 0.7), wind, hat === 2);

    const bass = spec.bass[s];
    if (bass) {
      const note = tones[0] - 12 + (bass === 2 ? 7 : bass === 3 ? 12 : 0);
      this.bassNote(tt, note, wind ? WIND_PITCH : 1, wind ? stepDur * 1.3 : 0.3);
    }

    if (s === 0 && !wind) this.pad(tt, tones, prog, stepDur * STEPS);

    const a = spec.arp[s];
    if (a >= 0) {
      const note = tones[a % tones.length] + 12 * (1 + Math.floor(a / tones.length));
      this.lead(tt, note, prog, wind ? WIND_PITCH : 1, wind ? stepDur : stepDur * 1.8);
    }
  }

  private env(gain: GainNode, t: number, peak: number, attack: number, decay: number): void {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private kick(t: number, level: number, wind: boolean): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(wind ? 190 : 128, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.09);
    this.env(g, t, 0.5 * level, 0.004, wind ? 0.06 : 0.2);
    o.connect(g).connect(this.music!);
    o.start(t);
    o.stop(t + 0.35);
  }

  private noiseHit(
    t: number,
    dur: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    gain: number,
    dest: AudioNode
  ): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, gain, 0.002, dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.6, dur + 0.05);
  }

  private snare(t: number, level: number, wind: boolean): void {
    this.noiseHit(t, wind ? 0.05 : 0.14, 'bandpass', 1900, 0.8, 0.2 * level, this.music!);
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.06);
    this.env(g, t, 0.12 * level, 0.002, wind ? 0.03 : 0.07);
    o.connect(g).connect(this.music!);
    o.start(t);
    o.stop(t + 0.2);
  }

  private hatNoise(t: number, level: number, wind: boolean, open: boolean): void {
    const dur = wind ? 0.02 : open ? 0.16 : 0.035;
    this.noiseHit(t, dur, 'highpass', 7200, 0.7, 0.075 * level, this.music!);
  }

  private bassNote(t: number, midi: number, pitch: number, dur: number): void {
    const ctx = this.ctx!;
    const f = mtof(midi) * pitch;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 620;
    this.env(g, t, 0.3, 0.008, dur);

    const o1 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = f;
    const o2 = ctx.createOscillator();
    o2.type = 'square';
    o2.frequency.value = f;
    const g2 = ctx.createGain();
    g2.gain.value = 0.22;
    o1.connect(lp);
    o2.connect(g2).connect(lp);
    lp.connect(g).connect(this.music!);
    o1.start(t);
    o2.start(t);
    o1.stop(t + dur + 0.05);
    o2.stop(t + dur + 0.05);
  }

  private pad(t: number, tones: number[], prog: TapeProgram, dur: number): void {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 0.7;
    lp.frequency.setValueAtTime(prog.padCutoff * 0.55, t);
    lp.frequency.linearRampToValueAtTime(prog.padCutoff, t + dur * 0.4);
    lp.frequency.linearRampToValueAtTime(prog.padCutoff * 0.7, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.034, t + 0.07);
    g.gain.setValueAtTime(0.034, t + Math.max(0.08, dur - 0.14));
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.1);
    lp.connect(g).connect(this.music!);

    for (const midi of tones) {
      for (const cents of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = prog.padWave;
        o.frequency.value = mtof(midi);
        o.detune.value = cents;
        o.connect(lp);
        o.start(t);
        o.stop(t + dur + 0.15);
      }
    }
  }

  private lead(t: number, midi: number, prog: TapeProgram, pitch: number, dur: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = prog.leadWave;
    o.frequency.value = mtof(midi) * pitch;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = prog.leadCutoff;
    const g = ctx.createGain();
    this.env(g, t, 0.06, 0.006, dur);
    o.connect(lp).connect(g);
    g.connect(this.music!);
    if (this.echoIn) g.connect(this.echoIn);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** 按键的机械声：一声闷响 + 一下回弹，不走磁带那条链路 */
  private clunk(strength: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.clunkAt(ctx.currentTime, strength);
  }

  private clunkAt(t: number, strength: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    this.noiseHit(t, 0.05, 'lowpass', 900, 0.7, 0.3 * strength, this.master);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(96, t);
    o.frequency.exponentialRampToValueAtTime(48, t + 0.06);
    this.env(g, t, 0.34 * strength, 0.003, 0.08);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.2);
    this.noiseHit(t + 0.075, 0.03, 'bandpass', 2600, 1.2, 0.07 * strength, this.master);
  }
}
