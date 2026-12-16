import { drawImageFit, inkOn, mix } from './art';
import type { RemoteTape } from '../types/catalog';

export type TapeShellStyle = 'clear' | 'smoked' | 'solid';

/**
 * 磁带封面标签标准尺寸（与 3D 物理标签 88mm × 38mm 严格 1:1 对应，比例 44:19）
 */
export const TAPE_LABEL_W = 1056;
export const TAPE_LABEL_H = 456;

/**
 * 一盘磁带长什么样：壳色、外壳风格（透明/茶色半透明/经典实色）、标签配色、标题，以及后台上传的封面 / MP3。
 * 内置 5 盘是程序化合成曲；后台新增的带封面和 MP3。
 */
export interface TapeSpec {
  id: string;
  title: string;
  shell: number;
  shellStyle: TapeShellStyle;
  bg: string;
  accent: string;
  ink: string;
  /** 后台上传的封面：画满整张标签 */
  coverUrl?: string;
  /** 后台上传的音频：有就走文件，没有就放内置的合成曲 */
  audioUrl?: string;
}

export const TAPE_FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';

const LIGHT_SHELL = 0xe9e3d2;
const DARK_SHELL = 0x222327;
const CLEAR_SHELL = 0xdce2e8;
const SMOKED_SHELL = 0x2a2726;

/** 内置的 5 盘（顺序和 TapeAudio 里的合成曲编排一一对应，混合透明/茶色/实色外壳） */
export const BUILTIN_TAPES: TapeSpec[] = [
  { id: 'builtin-1', title: "SUMMER '86", shell: CLEAR_SHELL, shellStyle: 'clear', bg: '#e2622b', accent: '#f6c443', ink: '#fff6e6' },
  { id: 'builtin-2', title: 'CITY POP', shell: SMOKED_SHELL, shellStyle: 'smoked', bg: '#d24d88', accent: '#7b4bd6', ink: '#fff0f6' },
  { id: 'builtin-3', title: 'LO-FI', shell: LIGHT_SHELL, shellStyle: 'solid', bg: '#2c8a7e', accent: '#f2c14e', ink: '#f2fff9' },
  { id: 'builtin-4', title: 'SYNTH', shell: DARK_SHELL, shellStyle: 'solid', bg: '#eab308', accent: '#dc2626', ink: '#18181b' },
  { id: 'builtin-5', title: 'MIX VOL.1', shell: SMOKED_SHELL, shellStyle: 'smoked', bg: '#c79f24', accent: '#b2302a', ink: '#2a2118' },
];

const REMOTE_STYLES: readonly { shellStyle: TapeShellStyle; shell: number }[] = [
  { shellStyle: 'clear', shell: CLEAR_SHELL },
  { shellStyle: 'smoked', shell: SMOKED_SHELL },
  { shellStyle: 'solid', shell: DARK_SHELL },
  { shellStyle: 'solid', shell: LIGHT_SHELL },
];

/** 后台新增的一盘：配色从上传时选的主题色推出来，外壳按透明/茶色/实色交替 */
export function tapeFromRemote(remote: RemoteTape, index: number): TapeSpec {
  const bg = remote.accentColor || '#e2622b';
  const style = REMOTE_STYLES[index % REMOTE_STYLES.length];
  return {
    id: remote.id,
    title: remote.title,
    shell: style.shell,
    shellStyle: style.shellStyle,
    bg,
    accent: mix(bg, '#ffffff', 0.45),
    ink: inkOn(bg),
    coverUrl: remote.coverUrl ?? undefined,
    audioUrl: remote.audioUrl ?? undefined,
  };
}

/**
 * 磁带正面的标签（比例 44:19，默认 528×228 或 1056×456）。
 * 中间偏下为视窗与双卷带轮镂空区（y: 36%~79%, x: 17%~83%），
 * 无封面时自动避开镂空区排布标题、横线与 A 面标识；
 * 有封面时整张铺满封面（3D 贴纸几何会自动挖空视窗与 45° 斜切顶角）。
 */
export function paintTapeLabel(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  spec: TapeSpec,
  cover: CanvasImageSource | null = null
): void {
  if (cover) {
    ctx.fillStyle = '#1c1a18';
    ctx.fillRect(0, 0, W, H);
    drawImageFit(ctx, cover, 0, 0, W, H, 'cover');
    return;
  }

  // 底色
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, W, H);

  // 顶部米白色手写横线区（避开中间视窗镂空区，类似经典卡带贴纸）
  const topBandH = H * 0.34;
  ctx.fillStyle = '#f5f1e6';
  ctx.fillRect(0, 0, W, topBandH);

  // 顶部装饰细线
  ctx.strokeStyle = 'rgba(42,38,34,0.22)';
  ctx.lineWidth = Math.max(1, H * 0.006);
  ctx.beginPath();
  ctx.moveTo(W * 0.04, topBandH * 0.36);
  ctx.lineTo(W * 0.96, topBandH * 0.36);
  ctx.moveTo(W * 0.04, topBandH * 0.72);
  ctx.lineTo(W * 0.96, topBandH * 0.72);
  ctx.stroke();

  // 标题写在顶部横线区居中偏左
  ctx.fillStyle = '#1e1c1a';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let size = Math.round(H * 0.175);
  ctx.font = `800 ${size}px ${TAPE_FONT}`;
  const maxW = W * 0.66;
  while (ctx.measureText(spec.title).width > maxW && size > 12) {
    size -= 1;
    ctx.font = `800 ${size}px ${TAPE_FONT}`;
  }
  ctx.fillText(spec.title, W * 0.06, topBandH * 0.54);

  // 右上角 A 面圆章
  const badgeR = H * 0.11;
  const badgeX = W * 0.88;
  const badgeY = topBandH * 0.52;
  ctx.fillStyle = spec.accent;
  ctx.beginPath();
  ctx.arc(badgeX, badgeY, badgeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = inkOn(spec.accent);
  ctx.font = `800 ${Math.round(H * 0.125)}px ${TAPE_FONT}`;
  ctx.textAlign = 'center';
  ctx.fillText('A', badgeX, badgeY + H * 0.008);

  // 视窗左侧：时长标识 "60" / "90"
  ctx.fillStyle = spec.ink;
  ctx.textAlign = 'center';
  ctx.font = `800 ${Math.round(H * 0.15)}px ${TAPE_FONT}`;
  ctx.fillText('60', W * 0.088, H * 0.58);

  // 视窗右侧：偏磁/立体声小标
  ctx.strokeStyle = spec.ink;
  ctx.lineWidth = Math.max(1, H * 0.006);
  ctx.strokeRect(W * 0.855, H * 0.48, W * 0.105, H * 0.21);
  ctx.font = `700 ${Math.round(H * 0.055)}px ${TAPE_FONT}`;
  ctx.fillText('STEREO', W * 0.907, H * 0.545);
  ctx.fillText('TYPE I', W * 0.907, H * 0.635);

  // 视窗下方色带 + 编号
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  ctx.fillRect(0, H * 0.82, W, H * 0.18);
  ctx.fillStyle = spec.ink;
  ctx.textAlign = 'left';
  ctx.font = `700 ${Math.round(H * 0.072)}px ${TAPE_FONT}`;
  ctx.fillText('LOW NOISE · HIGH OUTPUT', W * 0.05, H * 0.91);
  ctx.textAlign = 'right';
  ctx.fillText('SIDE A', W * 0.95, H * 0.91);
}

/** 磁带侧脊上的小标签（按 48×320 设计）：竖着写标题，插在盒子里时朝外 */
export function paintTapeSpine(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  spec: TapeSpec
): void {
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = spec.ink;
  ctx.font = `700 26px ${TAPE_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.title, 0, 1);
  ctx.restore();
}
