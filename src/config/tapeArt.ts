import { drawImageFit, inkOn, mix } from './art';
import type { RemoteTape } from '../types/catalog';

/**
 * 一盘磁带长什么样：壳色、标签配色、标题，以及后台上传的封面 / MP3。
 * 内置 5 盘是程序化合成曲；后台新增的带封面和 MP3。
 */
export interface TapeSpec {
  id: string;
  title: string;
  shell: number;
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
const DARK_SHELL = 0x2b2b2e;

/** 内置的 5 盘（顺序和 TapeAudio 里的合成曲编排一一对应） */
export const BUILTIN_TAPES: TapeSpec[] = [
  { id: 'builtin-1', title: "SUMMER '86", shell: LIGHT_SHELL, bg: '#e2622b', accent: '#f6c443', ink: '#fff6e6' },
  { id: 'builtin-2', title: 'CITY POP', shell: DARK_SHELL, bg: '#d24d88', accent: '#7b4bd6', ink: '#fff0f6' },
  { id: 'builtin-3', title: 'LO-FI', shell: 0xd8d2c2, bg: '#2c8a7e', accent: '#f2c14e', ink: '#f2fff9' },
  { id: 'builtin-4', title: 'SYNTH', shell: 0x24262b, bg: '#372b78', accent: '#35c8e8', ink: '#e8f4ff' },
  { id: 'builtin-5', title: 'MIX VOL.1', shell: LIGHT_SHELL, bg: '#c79f24', accent: '#b2302a', ink: '#2a2118' },
];

/** 后台新增的一盘：配色从上传时选的主题色推出来，壳色按序号交替 */
export function tapeFromRemote(remote: RemoteTape, index: number): TapeSpec {
  const bg = remote.accentColor || '#e2622b';
  return {
    id: remote.id,
    title: remote.title,
    shell: index % 2 === 0 ? LIGHT_SHELL : DARK_SHELL,
    bg,
    accent: mix(bg, '#ffffff', 0.45),
    ink: inkOn(bg),
    coverUrl: remote.coverUrl ?? undefined,
    audioUrl: remote.audioUrl ?? undefined,
  };
}

/**
 * 磁带正面的标签（W×H，按 512×228 设计）。
 * 没有封面：左边一整块撞色 + 写着 A 面的大圆，右边一张贴纸写标题；
 * 有封面：整张标签就是封面，不叠字。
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

  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, W, H);

  // 左侧撞色块 + 一个写着 A 面的大圆
  ctx.fillStyle = spec.accent;
  ctx.fillRect(0, 0, 168, H);
  ctx.fillStyle = spec.bg;
  ctx.beginPath();
  ctx.arc(84, H / 2, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = spec.ink;
  ctx.font = `800 44px ${TAPE_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('A', 84, H / 2 + 2);

  // 右侧贴纸
  ctx.fillStyle = '#f4efe2';
  ctx.beginPath();
  ctx.roundRect(194, 22, 296, 124, 10);
  ctx.fill();
  ctx.fillStyle = '#2a2622';
  ctx.textAlign = 'left';
  let size = 44;
  ctx.font = `800 ${size}px ${TAPE_FONT}`;
  const maxW = 262;
  while (ctx.measureText(spec.title).width > maxW && size > 20) {
    size -= 2;
    ctx.font = `800 ${size}px ${TAPE_FONT}`;
  }
  ctx.fillText(spec.title, 212, 70);
  ctx.fillStyle = 'rgba(42,38,34,0.72)';
  ctx.font = `600 18px ${TAPE_FONT}`;
  ctx.fillText('SIDE A · C-60', 212, 118);

  // 贴纸下面两道横线
  ctx.strokeStyle = 'rgba(244,239,226,0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(200, 178);
  ctx.lineTo(486, 178);
  ctx.moveTo(200, 204);
  ctx.lineTo(420, 204);
  ctx.stroke();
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
