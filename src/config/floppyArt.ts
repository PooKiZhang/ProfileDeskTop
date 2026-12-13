import { drawImageFit, type Fit } from './art';

/**
 * 3.5 寸软盘正面：黑色塑料盘壳 + 顶部银灰金属滑盖 + 下方纸质贴纸标签 + 底角写保护孔。
 * 无论后台是否上传了项目封面，顶部金属滑盖与黑色盘壳边缘都完整保留（封面印在贴纸区域上），
 * 竖插在橙色分格收纳盒里时一眼就是真实的 3.5 寸软盘（对齐 c-na.dev 参考图质感）。
 */
export interface FloppyFaceSpec {
  /** 封面图；null = 没上传，画经典纸质标签 */
  cover: CanvasImageSource | null;
  coverFit: Fit;
  /** 纸质标签上的短标题 */
  title: string;
  /** 纸质标签上的年份 */
  period: string;
  /** 纸质标签顶部的色条 */
  accent: string;
}

const CJK_FONT = '"SF Mono", Menlo, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

export function paintFloppyFace(
  ctx: CanvasRenderingContext2D,
  size: number,
  spec: FloppyFaceSpec
): void {
  const k = size / 256;
  ctx.save();
  ctx.scale(k, k);

  // 1. 黑色磨砂塑料盘壳
  ctx.fillStyle = '#1b1d20';
  ctx.fillRect(0, 0, 256, 256);

  // 外圈轻微高光倒角线，增强暗部轮廓清晰度
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 254, 254);

  // 顶部滑盖凹槽底盘
  ctx.fillStyle = '#121316';
  ctx.fillRect(50, 0, 154, 86);

  // 2. 顶部经典拉丝银白金属滑盖（竖插在收纳盒里时完整露在最上方）
  ctx.fillStyle = '#ccc9bf';
  ctx.fillRect(54, 0, 144, 82);
  // 滑盖顶沿折边与侧边阴影
  ctx.fillStyle = '#dedcd3';
  ctx.fillRect(54, 0, 144, 6);
  ctx.fillStyle = '#aba89e';
  ctx.fillRect(54, 77, 144, 5);
  // 金属滑盖右侧长方形读写窗口开孔
  ctx.fillStyle = '#141619';
  ctx.fillRect(142, 16, 32, 54);

  // 3. 下方贴纸凹槽与圆角纸质标签区（x: 24..232, y: 94..238）
  const lx = 24;
  const ly = 94;
  const lw = 208;
  const lh = 144;
  const lr = 7;

  ctx.save();
  roundRectPath(ctx, lx, ly, lw, lh, lr);
  ctx.fillStyle = '#eae6da';
  ctx.fill();
  ctx.clip();

  if (spec.cover) {
    drawImageFit(ctx, spec.cover, lx, ly, lw, lh, spec.coverFit);
  } else {
    // 顶部项目主题色条
    ctx.fillStyle = spec.accent || '#0e8580';
    ctx.fillRect(lx, ly, lw, 16);

    ctx.fillStyle = '#161818';
    ctx.font = `800 22px ${CJK_FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const cleanTitle = spec.title.replace(/^\d+\s+/, '').trim() || spec.title;
    const title = cleanTitle.length > 10 ? `${cleanTitle.slice(0, 10)}…` : cleanTitle;
    ctx.fillText(title, lx + 14, ly + 30);

    ctx.fillStyle = 'rgba(24, 24, 22, 0.65)';
    ctx.font = `700 14px ${CJK_FONT}`;
    const meta = [spec.period, '3.5" HD'].filter(Boolean).join(' · ');
    ctx.fillText(meta, lx + 14, ly + 66);

    ctx.strokeStyle = 'rgba(30, 28, 24, 0.25)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 2; i += 1) {
      ctx.beginPath();
      ctx.moveTo(lx + 14, ly + 98 + i * 18);
      ctx.lineTo(lx + lw - 14, ly + 98 + i * 18);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 标签贴纸细描边
  ctx.save();
  roundRectPath(ctx, lx, ly, lw, lh, lr);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 4. 左右下角经典方形写保护孔与定位孔（插在橙色卡槽齿间时刚好露出）
  ctx.fillStyle = '#0b0c0e';
  ctx.fillRect(10, 226, 9, 14);
  ctx.fillRect(237, 226, 9, 14);

  ctx.restore();
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
