import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { plateGeometry, ringGeometry, roundedRectShape } from './geom';

/**
 * 桌面磁带机：照参考项目右下角那台便携卡带机做。
 *
 * 结构（从下往上）：
 *   深蓝机身 → 铺满顶面的白色底板（左右各留一条窄边）
 *   → 上面再架起一块凸台：凸台的侧壁是蓝色（右侧那道从品红渐变到蓝），
 *     顶面白色，中间挖一个凹下去的深色磁带窗，窗下印 "▲ OPEN"
 *   → 凸台前沿靠左一排 4 颗白色按键，按键顶面和凸台齐平、正面和机身正面齐平
 *   → 机身正面印白字 "◀◀ REW ■ STOP ▶ PLAY ▶▶ FF" 和
 *     "STEREO CASSETTE PLAYER · AUTO REVERSE"。
 *
 * 纯装饰物件，不参与交互（点击不会飞起来）。
 *
 * 坐标约定（local）：原点在机身底面中心，+x 向右，+z 朝人（正面），+y 向上。
 */

/** 机身 */
const BODY_W = 0.134;
const BODY_D = 0.094;
const BODY_H = 0.025;
const BODY_R = 0.003;

/** 铺满顶面的白色底板 */
const SHELF_H = 0.0012;
const SHELF_INSET = 0.0012;

/** 底板上架起来的凸台：左右各让出一条窄边，前面让出一条放按键 */
const RAISED_W = BODY_W - 0.024;
const RAISED_D = BODY_D - 0.015;
const RAISED_H = 0.0034;
const RAISED_FRONT_Z = BODY_D / 2 - 0.011;
const RAISED_BACK_Z = RAISED_FRONT_Z - RAISED_D;
const RAISED_CENTER_Z = (RAISED_FRONT_Z + RAISED_BACK_Z) / 2;

/** 凸台顶面挖出来的磁带窗 */
const WINDOW_W = 0.084;
const WINDOW_D = 0.04;
const WINDOW_Z = -0.007;

/** 凸台前沿那一排按键 */
const BUTTON_W = 0.0155;
const BUTTON_D = 0.0102;
const BUTTON_H = RAISED_H;
const BUTTON_GAP = 0.0026;
const BUTTON_COUNT = 4;
const BUTTON_LEFT_X = -RAISED_W / 2 + 0.003;

const BODY_COLOR = 0x213f8c;
const PANEL_COLOR = 0xf1eee6;
const BUTTON_COLOR = 0xe6e2d8;
const LABEL_COLOR = 0xc9347c;

const BODY_CSS = '#213f8c';
const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';

/** 磁带厚度、装进窗里时顶面比凸台顶面低多少 */
const TAPE_THICKNESS = 0.012;
const SLOT_SINK = 0.0022;
/** 磁带躺平后的朝向：绕 x 轴转 -90°，标签面（+z）朝上、顶边（+y）朝里 */
const SLOT_QUAT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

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

/** 正面那排白字：◀◀ REW ■ STOP ▶ PLAY ▶▶ FF + STEREO CASSETTE PLAYER · AUTO REVERSE */
function frontLabelTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 104;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = 'rgba(238,238,232,0.97)';
  ctx.textBaseline = 'middle';
  const cy = H / 2;

  ctx.font = `700 27px ${FONT_STACK}`;
  let x = 16;
  const label = (text: string): void => {
    ctx.fillText(text, x, cy + 1);
    x += ctx.measureText(text).width + 24;
  };

  x = drawTriangle(ctx, x, cy, -1, 11);
  x = drawTriangle(ctx, x + 3, cy, -1, 11);
  x += 8;
  label('REW');

  ctx.fillRect(x, cy - 9, 18, 18);
  x += 26;
  label('STOP');

  x = drawTriangle(ctx, x, cy, 1, 11);
  x += 8;
  label('PLAY');

  x = drawTriangle(ctx, x, cy, 1, 11);
  x = drawTriangle(ctx, x + 3, cy, 1, 11);
  x += 8;
  label('FF');

  ctx.font = `600 19px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.fillText('STEREO CASSETTE PLAYER · AUTO REVERSE', W - 16, cy + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 凸台顶面上那行 "▲ OPEN" */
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

/** 左侧窄边上那枚竖着印的小字 */
function sideLabelTexture(): THREE.CanvasTexture {
  const W = 64;
  const H = 192;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = 'rgba(54,54,58,0.9)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${FONT_STACK}`;
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText('PM', 0, 2);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 凸台侧壁：整体蓝，右后角那一片品红往前往左淡出 */
function wallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = BODY_CSS;
  ctx.fillRect(0, 0, 64, 64);
  // 画布右下角 = 凸台右后角
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 58);
  g.addColorStop(0, '#d6337f');
  g.addColorStop(0.45, 'rgba(160,44,132,0.72)');
  g.addColorStop(1, 'rgba(33,63,140,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 磁带窗：左上角纯黑，右下角带一点暗红 */
function windowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 64, 64, 0);
  g.addColorStop(0, '#050404');
  g.addColorStop(0.55, '#0e0606');
  g.addColorStop(1, '#3d130d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 白色塑料件上那层细颗粒 */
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

/** 按 x/z 平面投影重排 UV（0..1），让贴图沿前后方向渐变 */
function applyPlanarUV(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.computeBoundingBox();
  const box = geo.boundingBox!;
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const sx = box.max.x - box.min.x || 1;
  const sz = box.max.z - box.min.z || 1;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - box.min.x) / sx, (pos.getZ(i) - box.min.z) / sz);
  }
  uv.needsUpdate = true;
  return geo;
}

/** 凸台：外框减掉磁带窗那个孔，挤出后孔壁就是窗的内壁 */
function raisedGeometry(): THREE.BufferGeometry {
  const shape = roundedRectShape(RAISED_W, RAISED_D, 0.0015);
  const hole = roundedRectShape(WINDOW_W, WINDOW_D, 0.0015);
  // 形状的 +y 翻成 -z，所以孔要往反方向挪
  const offset = -(WINDOW_Z - RAISED_CENTER_Z);
  shape.holes.push(new THREE.Path(hole.getPoints(6).map((p) => new THREE.Vector2(p.x, p.y + offset))));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: RAISED_H,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export class CassettePlayer {
  public readonly group = new THREE.Group();

  private readonly disposables: Disposable[] = [];
  /** 顶盖前沿那排按键（顺序：REW / STOP / PLAY / FF） */
  private readonly buttons: THREE.Mesh[] = [];
  private readonly buttonBaseY: number;
  /** 装进磁带后盖在窗上的那层茶色玻璃 */
  private readonly glass: THREE.Mesh;
  private readonly glassMat: THREE.MeshStandardMaterial;

  constructor(options: { shadows?: boolean } = {}) {
    const shadows = options.shadows ?? true;
    this.group.name = 'cassette_player_rig';

    const track = <T extends Disposable>(item: T): T => {
      this.disposables.push(item);
      return item;
    };
    const add = (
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
      this.group.add(m);
      return m;
    };
    /** 贴在面上的一张印字 */
    const decal = (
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
      this.group.add(m);
      return m;
    };

    const bodyMat = track(
      new THREE.MeshStandardMaterial({ color: BODY_COLOR, roughness: 0.46, metalness: 0.08 })
    );
    const panelGrain = track(grainTexture(110));
    const panelMat = track(
      new THREE.MeshStandardMaterial({
        color: PANEL_COLOR,
        roughness: 0.66,
        bumpMap: panelGrain,
        bumpScale: 0.9,
      })
    );
    const buttonGrain = track(grainTexture(2));
    const buttonMat = track(
      new THREE.MeshStandardMaterial({
        color: BUTTON_COLOR,
        roughness: 0.6,
        bumpMap: buttonGrain,
        bumpScale: 0.9,
      })
    );
    const windowMat = track(
      new THREE.MeshStandardMaterial({
        map: track(windowTexture()),
        roughness: 0.16,
        metalness: 0.25,
      })
    );
    const wallMat = track(
      new THREE.MeshStandardMaterial({
        map: track(wallTexture()),
        roughness: 0.46,
        metalness: 0.08,
      })
    );
    const labelMat = track(new THREE.MeshStandardMaterial({ color: LABEL_COLOR, roughness: 0.6 }));

    // 机身
    add(
      track(new RoundedBoxGeometry(BODY_W, BODY_H, BODY_D, 4, BODY_R)),
      bodyMat,
      0,
      BODY_H / 2,
      0
    );

    // 铺满顶面的白色底板
    const shelfY = BODY_H;
    const shelfTop = BODY_H + SHELF_H;
    add(
      track(plateGeometry(BODY_W - SHELF_INSET * 2, BODY_D - SHELF_INSET * 2, 0.002, SHELF_H)),
      panelMat,
      0,
      shelfY,
      0
    );

    // 凸台：白色顶面（中间挖出磁带窗）+ 一圈蓝色侧壁
    add(track(raisedGeometry()), panelMat, 0, shelfTop, RAISED_CENTER_Z);
    const raisedTop = shelfTop + RAISED_H;
    add(
      track(
        applyPlanarUV(
          ringGeometry(RAISED_W + 0.0012, RAISED_D + 0.0012, 0.002, 0.0008, RAISED_H - 0.0004)
        )
      ),
      wallMat,
      0,
      shelfTop,
      RAISED_CENTER_Z
    );

    // 磁带窗底：一片深色窗片，躺在孔底
    add(
      track(applyPlanarUV(plateGeometry(WINDOW_W + 0.001, WINDOW_D + 0.001, 0.0015, 0.0003))),
      windowMat,
      0,
      shelfTop,
      WINDOW_Z
    );

    // "▲ OPEN"
    decal(
      0.024,
      0.006,
      track(openLabelTexture()),
      0,
      raisedTop + 0.0002,
      (WINDOW_Z + WINDOW_D / 2 + RAISED_FRONT_Z) / 2,
      true
    );

    // 凸台前沿靠左一排 4 颗白色按键
    const buttonGeo = track(new RoundedBoxGeometry(BUTTON_W, BUTTON_H, BUTTON_D, 2, 0.0008));
    this.buttonBaseY = shelfTop + BUTTON_H / 2;
    for (let i = 0; i < BUTTON_COUNT; i++) {
      const x = BUTTON_LEFT_X + BUTTON_W / 2 + i * (BUTTON_W + BUTTON_GAP);
      this.buttons.push(
        add(buttonGeo, buttonMat, x, this.buttonBaseY, RAISED_FRONT_Z + 0.0002 + BUTTON_D / 2)
      );
    }

    // 茶色玻璃：平时不显示，磁带装进去才浮出来，盖在磁带上面
    this.glassMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x1b0e0e,
        roughness: 0.12,
        metalness: 0.3,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    this.glass = add(
      track(plateGeometry(WINDOW_W, WINDOW_D, 0.0015, 0.0002)),
      this.glassMat,
      0,
      raisedTop - 0.0003,
      WINDOW_Z
    );
    this.glass.castShadow = false;
    this.glass.visible = false;

    // 左侧窄边上竖着印的小字
    decal(
      0.004,
      0.012,
      track(sideLabelTexture()),
      -BODY_W / 2 + (BODY_W - RAISED_W) / 4 + 0.0005,
      shelfTop + 0.0002,
      -0.012,
      true
    );

    // 右后角那枚品红小标
    add(
      track(plateGeometry(0.0085, 0.0048, 0.0008, 0.0003)),
      labelMat,
      BODY_W / 2 - (BODY_W - RAISED_W) / 4 - 0.0005,
      shelfTop,
      -BODY_D / 2 + 0.0058
    );

    // 正面白字
    decal(
      BODY_W - 0.012,
      0.0125,
      track(frontLabelTexture()),
      0,
      BODY_H * 0.5,
      BODY_D / 2 + 0.0003,
      false
    );
  }

  /**
   * 磁带装进窗里的程度（0 = 空，1 = 装好）：茶色玻璃浮出来、PLAY 键按下去。
   */
  public setLoaded(amount: number): void {
    const a = THREE.MathUtils.clamp(amount, 0, 1);
    this.glass.visible = a > 0.01;
    this.glassMat.opacity = 0.4 * a;
    const play = this.buttons[2];
    if (play) play.position.y = this.buttonBaseY - 0.0014 * a;
  }

  /**
   * 一盘磁带躺进磁带窗后的落点（世界坐标）：标签朝上、长边顺着机身、顶边朝里，
   * 整盘沉在凸台顶面以下，只有窗洞里那一截露出来。
   *
   * @param outPos 磁带中心的位置
   * @param outQuat 磁带的朝向（磁带自身 +z 是标签面、+y 是顶边）
   */
  public getSlotPose(outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
    this.group.updateWorldMatrix(true, false);
    const top = BODY_H + SHELF_H + RAISED_H;
    outPos.set(0, top - SLOT_SINK - TAPE_THICKNESS / 2, WINDOW_Z);
    this.group.localToWorld(outPos);
    this.group.getWorldQuaternion(outQuat);
    outQuat.multiply(SLOT_QUAT);
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.group.removeFromParent();
  }
}

/**
 * 把磁带机摆到桌面上：右侧靠里那块空地——软盘和计算器后面、电话左边。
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
  player.group.position.set(deskBox.min.x + 1.465, deskBox.max.y, deskBox.max.z - 0.47);
  player.group.rotation.y = -0.18;
  // 整体放大到约 14.5cm 宽，和参考项目里那台的体量对齐
  player.group.scale.setScalar(1.08);
  scene.add(player.group);
  return player;
}
