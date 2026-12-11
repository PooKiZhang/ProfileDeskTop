import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { roundedRectShape } from './geom';
import type { DeckKey, Transport } from '../audio/TapeAudio';

/**
 * 桌面磁带随身听：照真机（便携卡带机）的结构做。
 *
 *   - 银色铝壳扁盒子立着放：正面（朝人那一面 +z）是整块磁带仓门
 *   - 磁带竖着插进机身里的磁带仓，标签面朝外，透过门上的茶色玻璃窗能看到
 *   - 走带键（PLAY / REW / FF / 红色 STOP）和音量旋钮都在机身顶部那条窄面上
 *   - 仓门沿底边用铰链挂住，开盖时朝人那边翻下来约 93°，敞出整个仓口
 *
 * 坐标约定（local）：原点在机身底面中心，+x 向右，+y 向上，+z 朝人。
 */

/** 机身 */
const BODY_W = 0.118;
const BODY_H = 0.088;
const BODY_D = 0.030;
const BODY_R = 0.0024;
/** 底部四个脚垫把机身托起来多高（门翻平时才有缝） */
const FOOT_H = 0.0018;

/** 机身正面开口（磁带仓口） */
const WALL_SIDE = 0.0055;
/** 顶部那条放按键的窄带 */
const WALL_TOP = 0.0125;
const WALL_BOTTOM = 0.0042;
const WELL_W = BODY_W - WALL_SIDE * 2;
const WELL_H = BODY_H - WALL_TOP - WALL_BOTTOM;
const WELL_TOP = BODY_H / 2 - WALL_TOP;
const WELL_BOTTOM = -BODY_H / 2 + WALL_BOTTOM;
const WELL_CY = (WELL_TOP + WELL_BOTTOM) / 2;
/** 机身背板厚 */
const BACK_WALL = 0.004;

/** 仓门：板厚、门的内表面贴在机身正面 */
const DOOR_T = 0.0024;
/** 门的外表面比机身正面内凹 1mm，四周留出一圈缝 */
const DOOR_SINK = 0.001;
const DOOR_FACE_Z = BODY_D / 2 - DOOR_SINK;
const DOOR_W = WELL_W + 0.0034;
const DOOR_H = WELL_H + 0.0034;
const DOOR_HINGE_Y = WELL_BOTTOM - 0.0002;
/** 翻开角度：约 70°，门朝人斜举着敞开，内侧的卡扣朝上 */
const DOOR_OPEN_ANGLE = 1.22;
/** 开 / 合各用多久（秒） */
const DOOR_TIME = 0.34;

/** 门上的茶色玻璃窗（门局部坐标：原点在门中心） */
const GLASS_W = 0.084;
const GLASS_H = 0.046;
const GLASS_CY = 0.004;
const GLASS_T = 0.0009;

/** 磁带在仓里的位置与厚度（竖着放，标签面朝外） */
const TAPE_THICKNESS = 0.012;
const TAPE_CY = DOOR_HINGE_Y + DOOR_H / 2 + GLASS_CY;
const TAPE_CZ = DOOR_FACE_Z - DOOR_T - 0.0035 - TAPE_THICKNESS / 2;

/** 顶面上的走带键：从左到右 PLAY / REW / FF / STOP（STOP 是红的） */
const BUTTONS: readonly { key: DeckKey; x: number; w: number; red?: boolean }[] = [
  { key: 'play', x: -0.044, w: 0.026 },
  { key: 'rew', x: -0.018, w: 0.012 },
  { key: 'ff', x: -0.002, w: 0.012 },
  { key: 'stop', x: 0.014, w: 0.014, red: true },
];
const BUTTON_KEYS: DeckKey[] = BUTTONS.map((b) => b.key);
const BUTTON_COUNT = BUTTONS.length;
/** 键帽伸出顶面多少 / 本身多厚 */
const BTN_RISE = 0.0028;
const BTN_DEPTH = 0.0046;
const BTN_D = 0.0105;
const BTN_BASE_Y = BODY_H / 2 + BTN_RISE - BTN_DEPTH / 2;
/** 按键自锁时缩进去多少 */
const PRESS_DEPTH = 0.0014;

/** 音量旋钮：顶面靠右，轴朝上 */
const KNOB_R = 0.0056;
const KNOB_H = 0.0042;
const KNOB_X = 0.0415;

/** 镜头推近磁带机时的机位（local）：从左前上方俯看，顶面的键和仓口都看得清 */
const VIEW_POS: [number, number, number] = [-0.015, 0.112, 0.208];
const VIEW_TARGET: [number, number, number] = [0.0, 0.008, 0.006];

const ALU_COLOR = 0xd2d5d9;
const DARK_COLOR = 0x17191c;
const RED_COLOR = 0xcf2430;
const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** 鼠标指到磁带机的哪里 */
export interface DeckPick {
  /** 指到的控件：4 颗按键之一、旋钮，或者 null（没指到控件） */
  control: DeckKey | 'knob' | null;
  /** 是否指在机身上（不含控件） */
  onBody: boolean;
}

interface Disposable {
  dispose: () => void;
}

/** 画一个指向 dir 的三角，返回它右边的 x */
function drawTriangle(
  ctx: CanvasRenderingContext2D,
  x: number,
  cy: number,
  dir: 1 | -1,
  size: number
): number {
  const w = size * 1.2;
  ctx.beginPath();
  if (dir === 1) {
    ctx.moveTo(x, cy - size);
    ctx.lineTo(x + w, cy);
    ctx.lineTo(x, cy + size);
  } else {
    ctx.moveTo(x + w, cy - size);
    ctx.lineTo(x, cy);
    ctx.lineTo(x + w, cy + size);
  }
  ctx.closePath();
  ctx.fill();
  return x + w;
}

/** 键帽上的印字（俯视看是正的）：PLAY 是字，REW / FF 是双三角，STOP 是一个方块 */
function buttonLabelTexture(key: DeckKey): THREE.CanvasTexture {
  const W = 256;
  const H = 96;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = 'rgba(204,206,210,0.9)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const cy = H / 2;

  if (key === 'play') {
    ctx.font = `700 48px ${FONT_STACK}`;
    ctx.fillText('PLAY', W / 2, cy + 3);
  } else if (key === 'stop') {
    ctx.fillRect(W / 2 - 22, cy - 22, 44, 44);
  } else {
    const size = 19;
    const w = size * 1.2;
    const gap = 9;
    const x0 = W / 2 - (w * 2 + gap) / 2;
    const dir = key === 'rew' ? -1 : 1;
    drawTriangle(ctx, x0, cy, dir, size);
    drawTriangle(ctx, x0 + w + gap, cy, dir, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 顶部窄带前沿那行小字 */
function bandLabelTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 40;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = 'rgba(52,54,58,0.88)';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.font = `600 26px ${FONT_STACK}`;
  ctx.fillText('STEREO CASSETTE PLAYER', W - 4, H / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 仓门上那行 "▲ OPEN" */
function openLabelTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 64;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = 'rgba(58,58,62,0.92)';
  ctx.textBaseline = 'middle';
  ctx.font = `700 30px ${FONT_STACK}`;

  ctx.beginPath();
  ctx.moveTo(24, 46);
  ctx.lineTo(42, 20);
  ctx.lineTo(60, 46);
  ctx.closePath();
  ctx.fill();
  ctx.fillText('OPEN', 76, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 喷砂铝壳上那层细颗粒 */
function grainTexture(repeat: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(64, 64);
  // 固定种子，免得每次刷新颗粒都不一样
  let seed = 20240607;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + Math.floor(rand() * 90);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

/**
 * 机身：外框减掉正面那个仓口，沿 z 挤出进深（除了背板），
 * 于是四周仓壁、正面开口和背面封底都在一个几何里。
 */
function shellGeometry(): THREE.BufferGeometry {
  const shape = roundedRectShape(BODY_W, BODY_H, BODY_R);
  const hole = roundedRectShape(WELL_W, WELL_H, 0.0012);
  shape.holes.push(
    new THREE.Path(hole.getPoints(6).map((p) => new THREE.Vector2(p.x, p.y + WELL_CY)))
  );
  const depth = BODY_D - BACK_WALL;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments: 6,
  });
  // 挤出沿 +z：先在几何里居中，摆放时再对到机身正面
  geo.translate(0, 0, -depth / 2);
  return geo;
}

export class CassettePlayer {
  public readonly group = new THREE.Group();

  private readonly disposables: Disposable[] = [];
  /** 顶部那排走带键（顺序同 BUTTONS） */
  private readonly buttons: THREE.Mesh[] = [];
  private readonly buttonBaseY: number;
  /** 仓门：沿底边铰接，绕 x 轴朝人翻下来 */
  private readonly doorPivot = new THREE.Group();
  /** 门上的茶色玻璃 */
  private readonly glassMat: THREE.MeshStandardMaterial;
  /** 门开合的程度：0 = 关严，1 = 完全翻开 */
  private doorLid = 0;
  private doorTarget = 0;
  /** 音量旋钮（绕 y 轴转） */
  private readonly knob = new THREE.Group();
  /** 拾取用的隐形件：旋钮的命中圆柱、整机的命中盒 */
  private readonly knobHit: THREE.Mesh;
  public readonly hit: THREE.Mesh;
  /** 每颗键自锁的程度（播放 / 倒带 / 快进按下后一直锁着） */
  private readonly latch = new Float32Array(BUTTON_COUNT);
  /** 每颗键瞬时按下的程度（STOP 键按一下就弹起来） */
  private readonly tap = new Float32Array(BUTTON_COUNT);
  private readonly press = new Float32Array(BUTTON_COUNT);

  constructor(options: { shadows?: boolean } = {}) {
    const shadows = options.shadows ?? true;
    this.group.name = 'cassette_player_rig';

    const track = <T extends Disposable>(item: T): T => {
      this.disposables.push(item);
      return item;
    };
    const addTo = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadows;
      m.receiveShadow = shadows;
      parent.add(m);
      return m;
    };
    const add = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number
    ): THREE.Mesh => addTo(this.group, geo, mat, x, y, z);
    /** 贴在面上的一张印字：flat = 贴水平面（朝上），否则贴朝人的立面 */
    const decal = (
      parent: THREE.Object3D,
      w: number,
      h: number,
      tex: THREE.Texture,
      x: number,
      y: number,
      z: number,
      flat: boolean
    ): THREE.Mesh => {
      const mat = track(
        new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          roughness: 0.7,
        })
      );
      const m = new THREE.Mesh(track(new THREE.PlaneGeometry(w, h)), mat);
      if (flat) m.rotation.x = -Math.PI / 2;
      m.position.set(x, y, z);
      m.receiveShadow = shadows;
      parent.add(m);
      return m;
    };

    const aluMat = track(
      new THREE.MeshStandardMaterial({
        color: ALU_COLOR,
        roughness: 0.4,
        metalness: 0.55,
        bumpMap: track(grainTexture(120)),
        bumpScale: 0.28,
      })
    );
    const darkMat = track(
      new THREE.MeshStandardMaterial({ color: DARK_COLOR, roughness: 0.55, metalness: 0.1 })
    );
    const steelMat = track(
      new THREE.MeshStandardMaterial({ color: 0x5d6268, roughness: 0.36, metalness: 0.72 })
    );
    const redMat = track(
      new THREE.MeshStandardMaterial({ color: RED_COLOR, roughness: 0.48, metalness: 0.05 })
    );

    // 机身：四周仓壁 + 背板一体；正面落在 BODY_D/2
    add(track(shellGeometry()), aluMat, 0, 0, BODY_D / 2 - (BODY_D - BACK_WALL) / 2);

    // 磁带仓底：一块银色机芯底板，四周留一点深色缝
    const mechMat = track(
      new THREE.MeshStandardMaterial({ color: 0x8d949b, roughness: 0.44, metalness: 0.62 })
    );
    add(
      track(new THREE.BoxGeometry(WELL_W - 0.002, WELL_H - 0.002, 0.0012)),
      darkMat,
      0,
      WELL_CY,
      -BODY_D / 2 + BACK_WALL + 0.0006
    );
    add(
      track(new THREE.BoxGeometry(WELL_W - 0.005, WELL_H - 0.005, 0.0008)),
      mechMat,
      0,
      WELL_CY,
      -BODY_D / 2 + BACK_WALL + 0.0016
    );
    // 两根带轴（轴线朝 +z，穿进磁带的两个主轴孔）
    const spindleGeo = track(new THREE.CylinderGeometry(0.0036, 0.0038, 0.009, 20));
    spindleGeo.rotateX(Math.PI / 2);
    for (const x of [-0.021, 0.021]) {
      add(spindleGeo, steelMat, x, TAPE_CY - 0.009, -BODY_D / 2 + BACK_WALL + 0.005);
    }
    // 磁头和压带轮：磁带底边那一带
    const headGeo = track(new THREE.BoxGeometry(0.016, 0.0066, 0.006));
    add(headGeo, steelMat, 0, TAPE_CY - 0.033, -BODY_D / 2 + BACK_WALL + 0.0035);
    const pinchGeo = track(new THREE.CylinderGeometry(0.0028, 0.0028, 0.006, 16));
    pinchGeo.rotateX(Math.PI / 2);
    add(pinchGeo, darkMat, 0.0135, TAPE_CY - 0.033, -BODY_D / 2 + BACK_WALL + 0.0037);

    // 顶部窄带前沿那行小字
    decal(
      this.group,
      0.048,
      0.0038,
      track(bandLabelTexture()),
      0.028,
      BODY_H / 2 - WALL_TOP / 2,
      BODY_D / 2 + 0.0002,
      false
    );

    // 仓门：沿底边挂住，整块板绕铰链朝人翻下来
    this.doorPivot.name = 'cassette_door';
    this.doorPivot.position.set(0, DOOR_HINGE_Y, DOOR_FACE_Z);
    this.group.add(this.doorPivot);

    // 门板：上下左右四根铝边条围出玻璃窗，往里挤出 DOOR_T
    const glassCY = DOOR_H / 2 + GLASS_CY;
    const barS = (DOOR_W - GLASS_W) / 2;
    const barT = DOOR_H - (glassCY + GLASS_H / 2);
    const barB = glassCY - GLASS_H / 2;
    const doorZ = -DOOR_T / 2;
    /** 门框上的一根条 */
    const bar = (w: number, h: number, x: number, y: number): THREE.Mesh =>
      addTo(
        this.doorPivot,
        track(new THREE.BoxGeometry(w, h, DOOR_T)),
        aluMat,
        x,
        y,
        doorZ
      );
    bar(DOOR_W, barT, 0, DOOR_H - barT / 2);
    bar(DOOR_W, barB, 0, barB / 2);
    bar(barS, GLASS_H, -(GLASS_W + barS) / 2, glassCY);
    bar(barS, GLASS_H, (GLASS_W + barS) / 2, glassCY);

    // 铰链：门底边两截转轴
    const hingeGeo = track(new THREE.CylinderGeometry(0.0014, 0.0014, 0.018, 12));
    hingeGeo.rotateZ(Math.PI / 2);
    for (const x of [-0.036, 0.036]) {
      addTo(this.doorPivot, hingeGeo, steelMat, x, 0.0004, -0.0008);
    }

    // 门上的茶色玻璃：嵌在窗里，和门面齐平
    this.glassMat = track(
      new THREE.MeshPhysicalMaterial({
        color: 0x0a0d10,
        roughness: 0.06,
        metalness: 0.25,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
      })
    );
    const glass = addTo(
      this.doorPivot,
      track(new THREE.BoxGeometry(GLASS_W, GLASS_H, GLASS_T)),
      this.glassMat,
      0,
      glassCY,
      -DOOR_T / 2
    );
    glass.castShadow = false;
    glass.receiveShadow = false;


    // 门内侧那排压带的白色卡扣（真机开门后朝上那一面）
    const clipMat = track(
      new THREE.MeshStandardMaterial({ color: 0xe8e8e4, roughness: 0.5, metalness: 0.05 })
    );
    const clipGeo = track(new THREE.BoxGeometry(0.006, 0.0055, 0.0032));
    for (const x of [-0.038, -0.014, 0.014, 0.038]) {
      for (const y of [DOOR_H - barT / 2]) {
        addTo(this.doorPivot, clipGeo, clipMat, x, y, -DOOR_T - 0.0016);
      }
    }

    // 门上那行 "▲ OPEN"：印在窗下面那条门边上，跟着门一起翻
    decal(
      this.doorPivot,
      0.024,
      0.006,
      track(openLabelTexture()),
      0,
      barB / 2,
      0.0002,
      false
    );

    // 顶面上的走带键：键帽从顶面伸出来，按下时缩回去
    this.buttonBaseY = BTN_BASE_Y;
    for (const b of BUTTONS) {
      const geo = track(new RoundedBoxGeometry(b.w, BTN_DEPTH, BTN_D, 2, 0.0009));
      const mesh = add(geo, b.red ? redMat : darkMat, b.x, this.buttonBaseY, -0.001);
      this.buttons.push(mesh);
      decal(
        mesh,
        b.w * 0.78,
        b.w * 0.78 * (96 / 256),
        track(buttonLabelTexture(b.key)),
        0,
        BTN_DEPTH / 2 + 0.0002,
        0,
        true
      );
    }

    // 顶面四角的小螺丝
    const screwGeo = track(new THREE.CylinderGeometry(0.0019, 0.0019, 0.0007, 16));
    const screwMat = track(
      new THREE.MeshStandardMaterial({ color: 0xb4b7ba, roughness: 0.32, metalness: 0.85 })
    );
    for (const x of [-0.052, 0.052]) {
      for (const z of [-0.0115, 0.0115]) {
        add(screwGeo, screwMat, x, BODY_H / 2 + 0.0002, z);
      }
    }

    // 底部四个橡胶脚垫
    const footGeo = track(new THREE.CylinderGeometry(0.0048, 0.0048, FOOT_H, 14));
    const footMat = track(
      new THREE.MeshStandardMaterial({ color: 0x232528, roughness: 0.9, metalness: 0.05 })
    );
    for (const x of [-0.047, 0.047]) {
      for (const z of [-0.0095, 0.0095]) {
        add(footGeo, footMat, x, -FOOT_H / 2, z);
      }
    }

    // 顶面靠右那枚音量旋钮：轴朝上，顶面一道刻线
    this.knob.position.set(KNOB_X, BODY_H / 2, -0.001);
    this.group.add(this.knob);
    addTo(
      this.knob,
      track(new THREE.CylinderGeometry(KNOB_R, KNOB_R * 0.94, KNOB_H, 32)),
      darkMat,
      0,
      KNOB_H / 2 - 0.0006,
      0
    );
    const mark = addTo(
      this.knob,
      track(new THREE.BoxGeometry(0.0008, 0.0004, KNOB_R * 0.7)),
      track(new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.5 })),
      0,
      KNOB_H - 0.0004,
      -KNOB_R * 0.42
    );
    mark.castShadow = false;

    // 隐形命中件：旋钮周围放宽一圈，整机一个盒子
    const hitMat = track(new THREE.MeshBasicMaterial());
    this.knobHit = new THREE.Mesh(
      track(new THREE.CylinderGeometry(KNOB_R + 0.0022, KNOB_R + 0.0022, KNOB_H + 0.003, 16)),
      hitMat
    );
    this.knobHit.position.set(KNOB_X, BODY_H / 2 + (KNOB_H + 0.003) / 2 - 0.001, -0.001);
    this.knobHit.visible = false;
    this.group.add(this.knobHit);

    this.hit = new THREE.Mesh(track(new THREE.BoxGeometry(BODY_W, BODY_H, BODY_D)), hitMat);
    this.hit.name = 'cassette_player';
    this.hit.visible = false;
    this.group.add(this.hit);
  }

  /**
   * 磁带装进仓里的程度（0 = 空，1 = 装好）：门上的茶色玻璃略微加深。
   */
  public setLoaded(amount: number): void {
    const a = THREE.MathUtils.clamp(amount, 0, 1);
    this.glassMat.opacity = 0.36 + 0.08 * a;
  }

  /** 仓门要开还是要关（0 = 关，1 = 全开）；真正翻到哪儿由 update 平滑推进 */
  public setLidTarget(open: number): void {
    this.doorTarget = THREE.MathUtils.clamp(open, 0, 1);
  }

  /** 门是否已经翻到位（编排换带时用来等开盖 / 等合盖） */
  public isLidAtTarget(): boolean {
    return Math.abs(this.doorLid - this.doorTarget) < 0.001;
  }

  public isLidOpen(): boolean {
    return this.doorTarget > 0.999 && this.isLidAtTarget();
  }

  /** 门是否正在开合 */
  public isLidMoving(): boolean {
    return !this.isLidAtTarget();
  }

  /** 走带状态：对应的那颗键自锁缩进去；STOP 让所有键弹起来（STOP 键自己按一下就回弹） */
  public setTransport(transport: Transport): void {
    for (let i = 0; i < BUTTON_COUNT; i++) {
      this.latch[i] = BUTTON_KEYS[i] === transport ? 1 : 0;
    }
    if (transport === 'stop') this.tap[BUTTON_KEYS.indexOf('stop')] = 1;
  }

  /** 音量旋钮的指向：0% 在 7 点钟方向，100% 在 5 点钟方向，顺时针扫 270° */
  public setVolume(volume: number, muted: boolean): void {
    const v = muted ? 0 : THREE.MathUtils.clamp(volume, 0, 1);
    this.knob.rotation.y = -THREE.MathUtils.degToRad(210 + 270 * v);
  }

  public update(dt: number): void {
    // 仓门开合：匀速推到目标，开合两端各收一下速度
    const step = dt / DOOR_TIME;
    if (this.doorLid < this.doorTarget) {
      this.doorLid = Math.min(this.doorTarget, this.doorLid + step);
    } else if (this.doorLid > this.doorTarget) {
      this.doorLid = Math.max(this.doorTarget, this.doorLid - step);
    }
    const lid = this.doorLid;
    const eased = lid < 0.5 ? 4 * lid * lid * lid : 1 - Math.pow(-2 * lid + 2, 3) / 2;
    this.doorPivot.rotation.x = DOOR_OPEN_ANGLE * eased;

    // 按键自锁 / 回弹：键帽沿 y 缩进机身
    const k = 1 - Math.exp(-dt * 30);
    for (let i = 0; i < BUTTON_COUNT; i++) {
      this.tap[i] = Math.max(0, this.tap[i] - dt * 5);
      const target = Math.max(this.latch[i], this.tap[i]);
      this.press[i] += (target - this.press[i]) * k;
      this.buttons[i].position.y = this.buttonBaseY - PRESS_DEPTH * this.press[i];
    }
  }

  /** 鼠标射线指到了哪里 */
  public pick(raycaster: THREE.Raycaster): DeckPick {
    const hit = raycaster.intersectObjects([...this.buttons, this.knobHit], false)[0];
    if (hit) {
      const index = this.buttons.indexOf(hit.object as THREE.Mesh);
      return { control: index >= 0 ? BUTTON_KEYS[index] : 'knob', onBody: true };
    }
    return { control: null, onBody: raycaster.intersectObject(this.hit, false).length > 0 };
  }

  /**
   * 镜头推近磁带机时的机位（世界坐标）：相机从左前上方俯看，顶面的键和仓口都点得到。
   */
  public getFocusPose(): { position: THREE.Vector3; target: THREE.Vector3; distance: number } {
    this.group.updateWorldMatrix(true, false);
    const scale = this.group.scale.x;
    const position = new THREE.Vector3(...VIEW_POS).multiplyScalar(scale);
    const target = new THREE.Vector3(...VIEW_TARGET).multiplyScalar(scale);
    this.group.localToWorld(position);
    this.group.localToWorld(target);
    return { position, target, distance: position.distanceTo(target) };
  }

  /** 磁带机在画面里占多宽（含两侧留白），用来换算特写时的镜头视角 */
  public getFocusHalfWidth(): number {
    return 0.082 * this.group.scale.x;
  }

  /**
   * 一盘磁带插进仓里的落点（世界坐标）：竖着放、标签面朝外正对仓门，
   * 长边顺着机身，整盘沉在仓里。
   *
   * @param outPos 磁带中心的位置
   * @param outQuat 磁带的朝向（磁带自身 +z 是标签面、+y 是顶边）
   */
  public getSlotPose(outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
    this.group.updateWorldMatrix(true, false);
    outPos.set(0, TAPE_CY, TAPE_CZ);
    this.group.localToWorld(outPos);
    this.group.getWorldQuaternion(outQuat);
  }

  /** 磁带进仓 / 出仓的方向（世界坐标）：从仓口正前方进出 */
  public getSlotOutNormal(out: THREE.Vector3): void {
    this.group.updateWorldMatrix(true, false);
    out.set(0, 0, 1).transformDirection(this.group.matrixWorld);
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.group.removeFromParent();
  }
}

/**
 * 把磁带机摆到桌面上：左前角那块空地——台灯底座前面、档案袋左边、靠近桌沿。
 * 位置按 desk_top 的包围盒算，模型整体跟着桌面走。
 */
export function addCassettePlayer(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows?: boolean } = {}
): CassettePlayer | null {
  const desk = root.getObjectByName('desk_top');
  if (!desk) return null;
  const deskBox = new THREE.Box3().setFromObject(desk);
  const player = new CassettePlayer(options);
  // 机身几何的原点在机身正中，所以要抬半个机身高度才坐得住
  player.group.position.set(
    deskBox.min.x + 0.16,
    deskBox.max.y + (BODY_H / 2 + FOOT_H) * 1.08,
    deskBox.max.z - 0.11
  );
  // 正面朝人站的方向：默认机位在它右前方，所以略微往右偏
  player.group.rotation.y = 0.16;
  // 整体放大到约 12.7cm 宽，和参考项目里那台的体量对齐
  player.group.scale.setScalar(1.08);
  scene.add(player.group);
  return player;
}
