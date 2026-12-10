import { drawImageFit, type Fit } from './art';

/**
 * 3.5 寸软盘正面：塑料外壳 + 金属滑盖 + 纸标签。
 * 内置软盘画的是纸质标签（色条 + 短标题 + 年份）；
 * 后台上传了封面的软盘，整张盘面就是那张封面，只在它上面盖金属滑盖和写保护缺口。
 */
export interface FloppyFaceSpec {
  /** 封面图；null = 没上传，画纸质标签 */
  cover: CanvasImageSource | null;
  coverFit: Fit;
  /** 纸质标签上的短标题 */
  title: string;
  /** 纸质标签上的年份 */
  period: string;
  /** 纸质标签顶部的色条 */
  accent: string;
}

const CJK_FONT = '"PingFang SC", "Hiragino Sans GB", sans-serif';

export function paintFloppyFace(
  ctx: CanvasRenderingContext2D,
  size: number,
  spec: FloppyFaceSpec
): void {
  const k = size / 256;
  ctx.save();
  ctx.scale(k, k);

  // 塑料外壳
  ctx.fillStyle = '#232326';
  ctx.fillRect(0, 0, 256, 256);

  if (spec.cover) {
    // 整张盘面贴封面：cover 铺满裁切，contain 完整显示、四周露出壳色
    drawImageFit(ctx, spec.cover, 0, 0, 256, 256, spec.coverFit);
  } else {
    // 纸标签
    ctx.fillStyle = '#efe6d4';
    ctx.fillRect(22, 76, 212, 116);
    ctx.strokeStyle = 'rgba(60,48,32,0.22)';
    ctx.lineWidth = 2;
    ctx.strokeRect(22, 76, 212, 116);

    // 顶部项目色条
    ctx.fillStyle = spec.accent;
    ctx.fillRect(22, 76, 212, 12);

    ctx.fillStyle = '#241d15';
    ctx.font = `600 22px ${CJK_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const title = spec.title.length > 12 ? `${spec.title.slice(0, 12)}…` : spec.title;
    ctx.fillText(title, 32, 98);

    ctx.fillStyle = 'rgba(40,32,22,0.62)';
    ctx.font = `500 15px ${CJK_FONT}`;
    ctx.fillText(`${spec.period} · 1.44MB`, 32, 132);

    // 手写感的下划线，别让标签太空
    ctx.strokeStyle = 'rgba(40,32,22,0.35)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.moveTo(32, 162 + i * 18);
      ctx.lineTo(224, 162 + i * 18);
      ctx.stroke();
    }
  }

  // 金属滑盖（永远盖在最上面）
  ctx.fillStyle = '#aeb4bb';
  ctx.fillRect(146, 18, 84, 46);
  ctx.fillStyle = '#8d939a';
  ctx.fillRect(146, 18, 84, 6);
  ctx.fillStyle = '#3a3d42';
  ctx.fillRect(196, 30, 26, 22);

  // 右下角的写保护缺口
  ctx.fillStyle = '#232326';
  ctx.fillRect(196, 196, 26, 18);

  ctx.restore();
}
