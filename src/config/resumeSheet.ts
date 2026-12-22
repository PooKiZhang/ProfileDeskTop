import { RESUME } from './resume';
import type { ResumeData } from '../types/catalog';

/**
 * A4 简历纸的真实排版。
 *
 * 纯 canvas、不碰 three：3D 里那张纸（CanvasTexture）和后台的实时预览用的是同一份代码，
 * 所见即所得。每页自动挑一个字号倍率，尽量把纸张填满又不溢出。
 */

/** 画布像素尺寸，和 210×297mm 同比例 */
export const SHEET_PX = { width: 1240, height: 1754 };

const NO_LINE_START = '，。、；：？！）】」』%…—·';
const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** 画一页 A4 简历：先按 1.16 倍画（尽量填满纸张），放不下就整体缩一档重画 */
export function paintResumePage(index: number, data: ResumeData = RESUME): HTMLCanvasElement {
  let best = drawResumePage(index, 1.16, data);
  for (let s = 1.16; s >= 0.78; s -= 0.04) {
    const page = drawResumePage(index, s, data);
    if (page.bottom <= 1690) return page.canvas;
    best = page;
  }
  return best.canvas;
}

function drawResumePage(
  index: number,
  scale: number,
  data: ResumeData
): { canvas: HTMLCanvasElement; bottom: number } {
  const W = SHEET_PX.width;
  const H = SHEET_PX.height;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const INK = '#1b1b1b';
  const SUB = '#5f5f5f';
  const ACCENT = '#0f6f6b';
  const LEFT = 96;
  const RIGHT = W - 96;
  const CONTENT_W = RIGHT - LEFT;
  let y = 0;

  const font = (size: number, weight = 400) => `${weight} ${Math.round(size * scale)}px ${FONT}`;

  // 纸底 + 极淡的纸纹
  ctx.fillStyle = '#fdfcf8';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.035;
  for (let i = 0; i < 320; i++) {
    ctx.fillStyle = i % 2 ? '#8a8a8a' : '#ffffff';
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.5, 1.5);
  }
  ctx.globalAlpha = 1;

  /** 按宽度折行（中文按字断，英文按空格断） */
  const wrap = (text: string, maxW: number, f: string): string[] => {
    ctx.font = f;
    const lines: string[] = [];
    let line = '';
    const tokens = text.match(/[A-Za-z0-9%+.,′″:·\-—/()（）]+|\s+|./gu) ?? [];
    for (const tk of tokens) {
      const next = line + tk;
      if (line && ctx.measureText(next).width > maxW) {
        let cut = line;
        let rest = tk.trimStart();
        // 别让「，。、」这些标点跑到行首：把上一行最后一个字带下来
        if (rest && NO_LINE_START.includes(rest[0]) && cut.length > 1) {
          rest = cut.slice(-1) + rest;
          cut = cut.slice(0, -1);
        }
        lines.push(cut.trimEnd());
        line = rest;
      } else {
        line = next;
      }
    }
    if (line.trim()) lines.push(line.trimEnd());
    return lines;
  };

  const paragraph = (text: string, opts: { indent?: number; size?: number; lh?: number; color?: string; weight?: number } = {}) => {
    const { indent = 0, size = 24, lh = 37, color = INK, weight = 400 } = opts;
    const f = font(size, weight);
    const lines = wrap(text, CONTENT_W - indent, f);
    ctx.font = f;
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const ln of lines) {
      ctx.fillText(ln, LEFT + indent, y);
      y += lh * scale;
    }
  };

  const sectionTitle = (text: string) => {
    y += 20 * scale;
    ctx.fillStyle = ACCENT;
    ctx.fillRect(LEFT, y - 21 * scale, 5 * scale, 24 * scale);
    ctx.font = font(29, 700);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(text, LEFT + 18, y);
    y += 12 * scale;
    ctx.strokeStyle = 'rgba(27,27,27,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(LEFT, y);
    ctx.lineTo(RIGHT, y);
    ctx.stroke();
    y += 30 * scale;
  };

  const bullets = (items: string[], startIndex = 1) => {
    items.forEach((text, i) => {
      ctx.font = font(24, 600);
      ctx.fillStyle = ACCENT;
      ctx.textAlign = 'left';
      ctx.fillText(`${startIndex + i}.`, LEFT, y);
      paragraph(text, { indent: 40, size: 24, lh: 36 });
      y += 9 * scale;
    });
  };

  if (index === 0) {
    // —— 抬头 ——
    y = 148 * scale + 60;
    ctx.font = font(74, 700);
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText(data.name, LEFT, y);
    y += 44 * scale;

    ctx.font = font(32, 500);
    ctx.fillStyle = ACCENT;
    ctx.fillText(data.title, LEFT, y);
    y += 40 * scale;

    ctx.font = font(22, 400);
    ctx.fillStyle = SUB;
    ctx.fillText(data.meta, LEFT, y);

    // 右上联系方式
    ctx.textAlign = 'right';
    ctx.font = font(22, 400);
    ctx.fillStyle = SUB;
    let cy = 148 * scale + 30;
    for (const line of data.contact) {
      ctx.fillText(line, RIGHT, cy);
      cy += 32 * scale;
    }

    // 抬头分隔线
    y += 34 * scale;
    ctx.strokeStyle = 'rgba(27,27,27,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LEFT, y);
    ctx.lineTo(RIGHT, y);
    ctx.stroke();

    sectionTitle('个人优势');
    bullets(data.strengths);

    sectionTitle('工作经历');
    for (const job of data.jobs) {
      y += 6 * scale;
      ctx.textAlign = 'left';
      ctx.font = font(26, 700);
      ctx.fillStyle = INK;
      ctx.fillText(`${job.company}｜${job.role}`, LEFT, y);
      ctx.textAlign = 'right';
      ctx.font = font(20, 400);
      ctx.fillStyle = SUB;
      ctx.fillText(job.period, RIGHT, y);
      y += 31 * scale;
      for (const b of job.bullets) {
        ctx.fillStyle = ACCENT;
        ctx.font = font(20, 700);
        ctx.textAlign = 'left';
        ctx.fillText('·', LEFT + 2, y);
        paragraph(b, { indent: 22, size: 22, lh: 33, color: '#232323' });
      }
      y += 8 * scale;
    }
  } else {
    y = 148 * scale + 40;

    sectionTitle('项目经历');
    for (const p of data.projects) {
      y += 2 * scale;
      ctx.textAlign = 'left';
      ctx.font = font(25, 700);
      ctx.fillStyle = INK;
      ctx.fillText(p.name, LEFT, y);
      ctx.textAlign = 'right';
      ctx.font = font(20, 400);
      ctx.fillStyle = SUB;
      ctx.fillText(`${p.role}　${p.period}`, RIGHT, y);
      y += 30 * scale;
      for (const line of p.lines) {
        const [tag, rest] = line.split('：');
        ctx.textAlign = 'left';
        if (rest) {
          ctx.font = font(22, 700);
          ctx.fillStyle = ACCENT;
          ctx.fillText(`${tag}：`, LEFT + 2, y);
          const tagW = ctx.measureText(`${tag}：`).width;
          paragraph(rest, { indent: tagW + 8, size: 22, lh: 33, color: '#232323' });
        } else {
          paragraph(line, { indent: 2, size: 22, lh: 33, color: '#232323' });
        }
      }
      y += 14 * scale;
    }

    sectionTitle('教育经历');
    paragraph(data.education, { size: 23, lh: 34 });

    sectionTitle('技能');
    for (const s of data.skills) {
      ctx.textAlign = 'left';
      ctx.font = font(23, 700);
      ctx.fillStyle = ACCENT;
      ctx.fillText(s.label, LEFT, y);
      paragraph(s.text, { indent: 74, size: 23, lh: 34, color: '#232323' });
      y += 6 * scale;
    }
  }

  return { canvas: c, bottom: y };
}
