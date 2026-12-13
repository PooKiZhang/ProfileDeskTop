import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { plateGeometry, roundedRectShape } from './geom';
import type { CassettePlayer } from './CassettePlayer';
import type { InteractiveTargetMeta } from '../config/siteConfig';
import { getTapes } from '../config/catalog';
import { loadImage } from '../config/art';
import { paintTapeLabel, paintTapeSpine, type TapeSpec } from '../config/tapeArt';

/**
 * 磁带盒 + 竖着插在里面的磁带。
 *
 * 内置 5 盘；后台新增的磁带会自动加进来，每 5 盘一盒，多出来的盒子在第一盒右边排成一排。
 *
 * 交互：
 *   - 鼠标移到某个盒子上：这一盒的磁带一起升起来、沿盒子排开、转过来露出标签（摊开）
 *   - 指到其中一盘：那盘再往外探出来一截，整张标签都看得清
 *   - 点一盘：它飞到磁带机上方、翻平、落进磁带窗；窗上浮出一层茶色玻璃，
 *     磁带机开始放这盘带子（带盘转多快、磁带卷谁胖谁瘦，都由磁带机的走带状态决定）
 *   - 再点另一盘：原先那盘飞回盒子，新的一盘装进去
 *
 * 坐标约定（每个盒子自己的 local）：原点在盒子底面中心，+x 沿着盒子长边（磁带排开的方向），
 * +z 朝人，+y 向上。磁带自身：+z 是标签面，+y 是顶边，x 是长边。
 */

/** 一盘磁带 */
const TAPE_W = 0.1;
const TAPE_H = 0.064;
const TAPE_D = 0.012;

/** 盒子 */
const BOX_W = 0.082;
const BOX_D = 0.108;
const BOX_H = 0.034;
const WALL = 0.003;
const FLOOR = 0.003;
const BOX_COLOR = 0xe6e3dc;
/** 多出来的盒子沿世界 +x 排开，盒子中心之间的间距 */
const BOX_PITCH = 0.096;
/** 桌子角落放得下的一排几个盒子；再多的往后叠一行 */
const PER_ROW = 2;
const ROW_PITCH = BOX_D + 0.016;

/** 每个盒子装几盘 / 盒内间距 */
const PER_BOX = 5;
const SLOT_GAP = 0.014;
/**
 * 摊开：整盒磁带先整体抬出盒口，再像一摞扑克牌那样朝人摊开 ——
 * 标签面朝盒子正前方（人站的那一侧），越靠后的盘越往里、越高。
 * 所有磁带都留在盒子自己的占地范围内，不会飞到邻盒或盒子外面去。
 */
const SPREAD_LIFT = 0.046;
const SPREAD_STEP = 0.018;
const SPREAD_DEPTH = 0.024;
/** 摊开时标签面再往后仰一点，正对着俯视的镜头 */
const SPREAD_TILT = -0.3;
/** 指到的那盘再往外探 */
const POP_OUT = 0.016;
const POP_RISE = 0.004;

/** 飞行时长（秒） */
const FLY_IN = 1.15;
const FLY_OUT = 1.0;
/**
 * 仓口在机身正前方，磁带要先进到仓口前面那个中转点，再平推进仓里：
 * 离仓口多远、抬高多少。
 */
const WAY_OUT = 0.062;
const WAY_UP = 0.098;
/** 途中再拱起多高，免得从盒子里出来时蹭到翻开的门 */
const FLIGHT_ARC = 0.045;
/** 磁带落进托架之后停一下再合盖（秒） */
const LID_HOLD = 0.14;

/** 带盘上的磁带卷：满盘 / 空盘时的半径（米） */
const PACK_MAX = 0.0094;
const PACK_MIN = 0.0056;
/** 正常播放时带子走多快（只影响带盘转得多快，和声音无关） */
const TAPE_SPEED = 0.026;

/** 磁带卷半径：left 是这只带盘上还剩多少带（0..1） */
const packRadius = (left: number): number =>
  Math.sqrt(PACK_MIN * PACK_MIN + left * (PACK_MAX * PACK_MAX - PACK_MIN * PACK_MIN));

export interface CassetteRackOptions {
  shadows?: boolean;
  /** 某盘磁带落进磁带机了 */
  onLoaded?: (index: number) => void;
  /** 某盘磁带从磁带机里退出来了 */
  onEjected?: (index: number) => void;
  /** 磁带机当前的走带速度与左盘余量（每帧问一次） */
  getTransport?: () => { speed: number; left: number };
}

interface Disposable {
  dispose: () => void;
}

type TapeState = 'slot' | 'flying-in' | 'loaded' | 'flying-out';

interface Flight {
  dir: 'in' | 'out';
  t: number;
  duration: number;
  startPos: THREE.Vector3;
  startQuat: THREE.Quaternion;
}

interface Shared {
  shadows: boolean;
  shellGeo: THREE.BufferGeometry;
  labelGeo: THREE.BufferGeometry;
  windowGeo: THREE.BufferGeometry;
  trapGeo: THREE.BufferGeometry;
  hubGeo: THREE.BufferGeometry;
  packGeo: THREE.BufferGeometry;
  toothGeo: THREE.BufferGeometry;
  holeGeo: THREE.BufferGeometry;
  screwGeo: THREE.BufferGeometry;
  spineGeo: THREE.BufferGeometry;
  packMat: THREE.Material;
  hubMat: THREE.Material;
  darkMat: THREE.Material;
  windowMat: THREE.Material;
  trapMat: THREE.Material;
}

/** 一个盒子：自己的坐标、命中盒、摊开程度，以及磁带机落点（换算到这个盒子的坐标系） */
interface BoxRig {
  group: THREE.Group;
  hitBox: THREE.Mesh;
  hover: boolean;
  spreadAvg: number;
  /** 盒子自己坐标系 ← 世界坐标系（盒子不动，换算一次就够） */
  invMatrix: THREE.Matrix4;
  invQuat: THREE.Quaternion;
  slotPos: THREE.Vector3;
  slotQuat: THREE.Quaternion;
  slotHover: THREE.Vector3;
}

const yawQuat = (angle: number): THREE.Quaternion =>
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);

/** 绕磁带自己的长边往后仰（负角度 = 标签面朝上仰） */
const tiltQuat = (angle: number): THREE.Quaternion =>
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), angle);

const WORLD_UP = new THREE.Vector3(0, 1, 0);

const easeInOut = (u: number): number =>
  u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;

/** 磁带正面的标签贴图；后台上传了封面的，图片加载完后重画一次 */
function labelTexture(spec: TapeSpec, track: <T extends Disposable>(item: T) => T): THREE.CanvasTexture {
  const W = 512;
  const H = 228;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);

  const tex = track(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;

  const paint = (cover: CanvasImageSource | null): void => {
    paintTapeLabel(ctx, W, H, spec, cover);
    tex.needsUpdate = true;
  };
  paint(null);
  if (spec.coverUrl) {
    void loadImage(spec.coverUrl).then((img) => {
      if (img) paint(img);
    });
  }
  return tex;
}

/** 磁带侧脊上的小标签：竖着写标题，插在盒子里时朝外 */
function spineTexture(spec: TapeSpec, track: <T extends Disposable>(item: T) => T): THREE.CanvasTexture {
  const W = 48;
  const H = 320;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  paintTapeSpine(ctx, W, H, spec);

  const tex = track(new THREE.CanvasTexture(canvas));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 磁带底部那块梯形（磁头开口那一圈） */
function trapGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.03, -0.0205);
  s.lineTo(0.03, -0.0205);
  s.lineTo(0.036, -0.0312);
  s.lineTo(-0.036, -0.0312);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.0004, bevelEnabled: false });
}

/** 盒子的四壁：外框减掉内框 */
function wallsGeometry(): THREE.BufferGeometry {
  const outer = roundedRectShape(BOX_W, BOX_D, 0.006);
  const inner = roundedRectShape(BOX_W - WALL * 2, BOX_D - WALL * 2, 0.0035);
  outer.holes.push(new THREE.Path(inner.getPoints(6)));
  const geo = new THREE.ExtrudeGeometry(outer, { depth: BOX_H, bevelEnabled: false, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

class Cassette {
  public readonly group = new THREE.Group();
  /** 拾取用：整盘磁带的壳 */
  public readonly shell: THREE.Mesh;
  public state: TapeState = 'slot';
  /** 摊开程度、往外探的程度（0..1） */
  public spread = 0;
  public pop = 0;
  public flight: Flight | null = null;

  private readonly reelL = new THREE.Group();
  private readonly reelR = new THREE.Group();
  private readonly packL: THREE.Mesh;
  private readonly packR: THREE.Mesh;
  /** 左边带盘上还剩多少带（0..1）：没拆封的磁带左边是满的 */
  public left = 1;

  constructor(
    public readonly index: number,
    /** 在自己那个盒子里的格位（0..4） */
    public readonly slot: number,
    public readonly box: number,
    public readonly spec: TapeSpec,
    shared: Shared,
    track: <T extends Disposable>(item: T) => T
  ) {
    this.group.name = `cassette_${index}`;
    const front = TAPE_D / 2;

    const shellMat = track(new THREE.MeshStandardMaterial({ color: spec.shell, roughness: 0.5 }));
    this.shell = new THREE.Mesh(shared.shellGeo, shellMat);
    this.shell.castShadow = shared.shadows;
    this.shell.receiveShadow = shared.shadows;
    this.group.add(this.shell);

    // 标签
    const label = new THREE.Mesh(
      shared.labelGeo,
      track(
        new THREE.MeshStandardMaterial({ map: labelTexture(spec, track), roughness: 0.62 })
      )
    );
    label.position.set(0, 0.011, front + 0.0002);
    label.receiveShadow = shared.shadows;
    this.group.add(label);

    // 中间的视窗
    const win = new THREE.Mesh(shared.windowGeo, shared.windowMat);
    win.position.set(0, -0.009, front + 0.0001);
    this.group.add(win);

    // 两个带盘：左边供带、右边收带
    this.reelL.position.set(-0.021, -0.009, front + 0.0004);
    this.reelR.position.set(0.021, -0.009, front + 0.0004);
    this.packL = this.fillReel(this.reelL, shared);
    this.packR = this.fillReel(this.reelR, shared);
    this.packL.scale.set(1, 1, 1);
    this.packR.scale.set(PACK_MIN / PACK_MAX, PACK_MIN / PACK_MAX, 1);
    this.group.add(this.reelL, this.reelR);

    // 底部梯形 + 定位孔
    const trap = new THREE.Mesh(shared.trapGeo, shared.trapMat);
    trap.position.set(0, 0, front);
    this.group.add(trap);
    for (const x of [-0.024, -0.008, 0.008, 0.024]) {
      const hole = new THREE.Mesh(shared.holeGeo, shared.darkMat);
      hole.position.set(x, -0.0262, front + 0.0004);
      this.group.add(hole);
    }

    // 四角螺丝
    for (const [x, y] of [
      [-0.045, 0.027],
      [0.045, 0.027],
      [-0.045, -0.027],
      [0.045, -0.027],
    ]) {
      const screw = new THREE.Mesh(shared.screwGeo, shared.darkMat);
      screw.position.set(x, y, front + 0.0001);
      this.group.add(screw);
    }

    // 背面：一条小视窗、两个轴孔、四角螺丝
    // （仓门翻开时磁带是坐在门里的，朝人的是这一面）
    const back = -front - 0.0001;
    const backWin = new THREE.Mesh(shared.windowGeo, shared.windowMat);
    backWin.position.set(0, -0.009, back);
    this.group.add(backWin);
    for (const x of [-0.021, 0.021]) {
      const hub = new THREE.Mesh(shared.hubGeo, shared.darkMat);
      hub.position.set(x, -0.009, back - 0.0001);
      this.group.add(hub);
    }
    for (const [x, y] of [
      [-0.045, 0.027],
      [0.045, 0.027],
      [-0.045, -0.027],
      [0.045, -0.027],
    ]) {
      const screw = new THREE.Mesh(shared.screwGeo, shared.darkMat);
      screw.position.set(x, y, back);
      this.group.add(screw);
    }

    // 侧脊标签（朝 +x，插在盒子里时正好朝人）
    const spine = new THREE.Mesh(
      shared.spineGeo,
      track(
        new THREE.MeshStandardMaterial({ map: spineTexture(spec, track), roughness: 0.62 })
      )
    );
    spine.rotation.y = Math.PI / 2;
    spine.position.set(TAPE_W / 2 + 0.0002, 0, 0);
    this.group.add(spine);
  }

  private fillReel(reel: THREE.Group, shared: Shared): THREE.Mesh {
    // 磁带卷（按满盘做，靠缩放变胖变瘦）
    const pack = new THREE.Mesh(shared.packGeo, shared.packMat);
    reel.add(pack);
    // 轮毂
    const hub = new THREE.Mesh(shared.hubGeo, shared.hubMat);
    hub.rotation.x = Math.PI / 2;
    reel.add(hub);
    // 轮毂上六个齿
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const tooth = new THREE.Mesh(shared.toothGeo, shared.hubMat);
      tooth.position.set(Math.cos(a) * 0.0056, Math.sin(a) * 0.0056, 0);
      tooth.rotation.z = a;
      reel.add(tooth);
    }
    return pack;
  }

  /**
   * 带盘：speed 是带符号的走带速度（1 = 正常播放，7 = 快进，-7 = 倒带，0 = 停），
   * left 是左边带盘上还剩多少带。带子从左盘抽出来绕到右盘，
   * 所以磁带卷一瘦一胖，转速也一快一慢。
   */
  public drive(dt: number, speed: number, left: number): void {
    this.left = left;
    const k = 1 - Math.exp(-dt * 7);
    const rL = packRadius(left);
    const rR = packRadius(1 - left);
    const sL = this.packL.scale.x + (rL / PACK_MAX - this.packL.scale.x) * k;
    const sR = this.packR.scale.x + (rR / PACK_MAX - this.packR.scale.x) * k;
    this.packL.scale.set(sL, sL, 1);
    this.packR.scale.set(sR, sR, 1);
    if (speed === 0) return;
    this.reelL.rotation.z += (dt * speed * TAPE_SPEED) / rL;
    this.reelR.rotation.z += (dt * speed * TAPE_SPEED) / rR;
  }
}

export class CassetteRack {
  public readonly group = new THREE.Group();

  private readonly cassettes: Cassette[] = [];
  private readonly boxes: BoxRig[] = [];
  private readonly deck: CassettePlayer;
  private readonly options: CassetteRackOptions;
  private readonly disposables: Disposable[] = [];

  private hoverIndex: number | null = null;
  private loadedAmount = 0;
  /** 排队等装进去的那盘（盖先开、旧带先退，才轮到它） */
  private pendingInsert: number | null = null;
  /** 磁带刚落进去，压一会儿再合盖 */
  private lidHold = 0;

  private readonly idleQuat = yawQuat(-Math.PI / 2);
  /** 摊开：标签面朝盒子正前方，再往后仰一点正对镜头 */
  private readonly spreadQuat = yawQuat(0).multiply(tiltQuat(SPREAD_TILT));
  private readonly popQuat = yawQuat(0).multiply(tiltQuat(SPREAD_TILT));
  /** 摊开后标签面朝哪边（往外探就沿这个方向） */
  private readonly popNormal = new THREE.Vector3(0, 0, 1);

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpQuat2 = new THREE.Quaternion();

  constructor(deck: CassettePlayer, options: CassetteRackOptions = {}) {
    const shadows = options.shadows ?? true;
    this.deck = deck;
    this.options = options;
    this.group.name = 'cassette_rack_rig';

    const track = <T extends Disposable>(item: T): T => {
      this.disposables.push(item);
      return item;
    };

    const boxMat = track(new THREE.MeshStandardMaterial({ color: BOX_COLOR, roughness: 0.62 }));
    const wallsGeo = track(wallsGeometry());
    const floorGeo = track(plateGeometry(BOX_W, BOX_D, 0.006, FLOOR));
    const hitGeo = track(new THREE.BoxGeometry(BOX_W + 0.024, 0.08, BOX_D + 0.024));
    const hitMat = track(new THREE.MeshBasicMaterial());

    // —— 磁带共用的小零件 ——
    const windowGeo = plateGeometry(0.06, 0.02, 0.002, 0.0002);
    windowGeo.rotateX(Math.PI / 2);
    const hubGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.001, 20);
    hubGeo.rotateX(Math.PI / 2);
    const packGeo = new THREE.CylinderGeometry(PACK_MAX, PACK_MAX, 0.0005, 32);
    packGeo.rotateX(Math.PI / 2);
    const holeGeo = new THREE.CylinderGeometry(0.0017, 0.0017, 0.0003, 14);
    holeGeo.rotateX(Math.PI / 2);
    const screwGeo = new THREE.CylinderGeometry(0.0011, 0.0011, 0.0003, 10);
    screwGeo.rotateX(Math.PI / 2);
    const shared: Shared = {
      shadows,
      shellGeo: track(new RoundedBoxGeometry(TAPE_W, TAPE_H, TAPE_D, 3, 0.0016)),
      labelGeo: track(new THREE.PlaneGeometry(0.09, 0.04)),
      windowGeo: track(windowGeo),
      trapGeo: track(trapGeometry()),
      hubGeo: track(hubGeo),
      packGeo: track(packGeo),
      toothGeo: track(new THREE.BoxGeometry(0.0026, 0.0012, 0.001)),
      holeGeo: track(holeGeo),
      screwGeo: track(screwGeo),
      spineGeo: track(new THREE.PlaneGeometry(0.0096, 0.056)),
      packMat: track(new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.7 })),
      hubMat: track(new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.5 })),
      darkMat: track(new THREE.MeshStandardMaterial({ color: 0x1c1a18, roughness: 0.6 })),
      windowMat: track(
        new THREE.MeshStandardMaterial({ color: 0x15100e, roughness: 0.2, metalness: 0.2 })
      ),
      trapMat: track(new THREE.MeshStandardMaterial({ color: 0xbdb7a8, roughness: 0.6 })),
    };

    // —— 磁带：内置 5 盘 + 后台新增的，每 5 盘一盒 ——
    const tapes = getTapes();
    const boxCount = Math.max(1, Math.ceil(tapes.length / PER_BOX));
    for (let b = 0; b < boxCount; b++) {
      const boxGroup = new THREE.Group();
      boxGroup.name = `cassette_box_${b}`;
      boxGroup.position.set((b % PER_ROW) * BOX_PITCH, 0, -Math.floor(b / PER_ROW) * ROW_PITCH);

      const walls = new THREE.Mesh(wallsGeo, boxMat);
      walls.castShadow = shadows;
      walls.receiveShadow = shadows;
      boxGroup.add(walls);
      const floor = new THREE.Mesh(floorGeo, boxMat);
      floor.receiveShadow = shadows;
      boxGroup.add(floor);

      // 命中盒：看不见，只管"鼠标是不是在盒子这一片"
      const hitBox = new THREE.Mesh(hitGeo, hitMat);
      hitBox.position.y = 0.04;
      hitBox.visible = false;
      boxGroup.add(hitBox);

      this.group.add(boxGroup);
      this.boxes.push({
        group: boxGroup,
        hitBox,
        hover: false,
        spreadAvg: 0,
        invMatrix: new THREE.Matrix4(),
        invQuat: new THREE.Quaternion(),
        slotPos: new THREE.Vector3(),
        slotQuat: new THREE.Quaternion(),
        slotHover: new THREE.Vector3(),
      });
    }

    tapes.forEach((spec, i) => {
      const box = Math.floor(i / PER_BOX);
      const slot = i % PER_BOX;
      const tape = new Cassette(i, slot, box, spec, shared, track);
      tape.group.position.copy(this.idlePos(slot));
      tape.group.quaternion.copy(this.idleQuat);
      this.boxes[box].group.add(tape.group);
      this.cassettes.push(tape);
    });
  }

  /** 盒子整体的朝向（多出来的盒子共用同一个朝向，沿世界 +x 排开） */
  public setYaw(yaw: number): void {
    for (const box of this.boxes) box.group.rotation.y = yaw;
  }

  /** 这个盒子里有几盘 */
  private countInBox(box: number): number {
    return Math.min(PER_BOX, this.cassettes.length - box * PER_BOX);
  }

  private idlePos(slot: number): THREE.Vector3 {
    return new THREE.Vector3((slot - (PER_BOX - 1) / 2) * SLOT_GAP, FLOOR + TAPE_H / 2, 0);
  }

  private spreadPos(slot: number): THREE.Vector3 {
    // 0 号盘在最前、最低，往后一盘就往里错一点、再抬高一点
    const k = slot - (PER_BOX - 1) / 2;
    return new THREE.Vector3(0, FLOOR + TAPE_H / 2 + SPREAD_LIFT + slot * SPREAD_STEP, -k * SPREAD_DEPTH);
  }

  /**
   * 把磁带机里的落点换算到每个盒子自己的坐标系里。盒子或磁带机挪过位置要重新算一次。
   * 落点跟着仓门走（门一翻开就变），所以每帧用之前都会重新向磁带机要一次。
   */
  public syncSlot(): void {
    this.group.updateWorldMatrix(true, false);
    for (const box of this.boxes) {
      box.group.updateWorldMatrix(true, false);
      box.invMatrix.copy(box.group.matrixWorld).invert();
      box.invQuat.copy(box.group.getWorldQuaternion(this.tmpQuat2)).invert();
    }
    this.readSlot(this.boxes[0]);
  }

  /**
   * 向磁带机要一次"磁带坐在仓门托架上"的位置，换算到这个盒子的坐标系里，
   * 顺手算出飞行途中那个中转点（门立着的时候要绕到门前再落进去）。
   */
  private readSlot(box: BoxRig): void {
    this.deck.getSlotPose(this.tmpPos, this.tmpQuat);
    this.deck.getSlotOutNormal(this.tmpNormal);

    box.slotPos.copy(this.tmpPos).applyMatrix4(box.invMatrix);
    box.slotQuat.copy(box.invQuat).multiply(this.tmpQuat);
    box.slotHover
      .copy(this.tmpPos)
      .addScaledVector(this.tmpNormal, WAY_OUT)
      .addScaledVector(WORLD_UP, WAY_UP)
      .applyMatrix4(box.invMatrix);
  }

  /** 鼠标指在哪：over = 是否在某个盒子这一片，index = 指到的是哪盘磁带，box = 哪个盒子 */
  public pick(raycaster: THREE.Raycaster): { over: boolean; index: number | null; box: number | null } {
    const shells: THREE.Mesh[] = [];
    for (const c of this.cassettes) if (c.state === 'slot') shells.push(c.shell);
    const hits = raycaster.intersectObjects(shells, false);
    if (hits.length > 0) {
      const index = this.cassettes.findIndex((c) => c.shell === hits[0].object);
      return { over: true, index, box: this.cassettes[index].box };
    }
    for (let b = 0; b < this.boxes.length; b++) {
      if (raycaster.intersectObject(this.boxes[b].hitBox, false).length > 0) {
        return { over: true, index: null, box: b };
      }
    }
    return { over: false, index: null, box: null };
  }

  /**
   * 算「整组入镜」机位用的参考点（世界坐标）：盒子四壁 + 每盘磁带摊开后的四个角。
   * 摊开后的磁带比收拢时高出一大截，按收拢状态取景会把它切掉。
   */
  public getFramingPoints(out: THREE.Vector3[]): void {
    this.group.updateWorldMatrix(true, true);
    const corner = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3(1, 1, 1);
    for (const box of this.boxes) {
      for (const x of [-BOX_W / 2, BOX_W / 2]) {
        for (const y of [0, BOX_H]) {
          for (const z of [-BOX_D / 2, BOX_D / 2]) {
            out.push(corner.set(x, y, z).applyMatrix4(box.group.matrixWorld).clone());
          }
        }
      }
    }
    for (const c of this.cassettes) {
      const box = this.boxes[c.box];
      const spread = c.state === 'slot';
      const pos = spread ? this.spreadPos(c.slot) : this.idlePos(c.slot);
      if (spread) pos.addScaledVector(this.popNormal, POP_OUT);
      matrix
        .compose(pos, spread ? this.spreadQuat : this.idleQuat, scale)
        .premultiply(box.group.matrixWorld);
      for (const x of [-TAPE_W / 2, TAPE_W / 2]) {
        for (const y of [-TAPE_H / 2, TAPE_H / 2]) {
          for (const z of [-TAPE_D / 2, TAPE_D / 2]) {
            out.push(corner.set(x, y, z).applyMatrix4(matrix).clone());
          }
        }
      }
    }
  }

  public setHover(box: number | null, index: number | null): void {
    this.boxes.forEach((b, i) => {
      b.hover = box === i;
    });
    this.hoverIndex = box !== null ? index : null;
  }

  /** 悬停提示：直接复用桌面上那套 tooltip */
  public metaOf(index: number): InteractiveTargetMeta {
    return {
      id: `cassette_rack_${index}`,
      label: `放进磁带机｜${this.cassettes[index]?.spec.title ?? ''}`,
      action: 'cassette',
    };
  }

  /** 这一盘现在能不能装进机器（已经装着 / 正在飞的都不行） */
  public isLoadable(index: number): boolean {
    const target = this.cassettes[index];
    return !!target && target.state === 'slot' && this.pendingInsert !== index;
  }

  /**
   * 点一盘：像真磁带机那样换带——先把盖斜着翻开，旧带退回盒子，
   * 新带落进窗里，再合盖。
   */
  public play(index: number): void {
    const target = this.cassettes[index];
    if (!target || target.state !== 'slot') return;
    this.pendingInsert = index;
    this.lidHold = 0;
    this.deck.setLidTarget(1);
    this.stepLidSequence();
  }

  /** 开盖 / 退带 / 装带的排队：盖开到位才动磁带，磁带落稳了才合盖 */
  private stepLidSequence(): void {
    const flying = this.cassettes.some((c) => c.state === 'flying-in' || c.state === 'flying-out');

    if (this.pendingInsert === null) {
      if (!flying && this.lidHold <= 0) this.deck.setLidTarget(0);
      return;
    }

    // 盖还没翻到位，先等
    if (!this.deck.isLidOpen()) {
      this.deck.setLidTarget(1);
      return;
    }

    // 窗里还有带（装着或者正飞进去），先全退出来
    const inside = this.cassettes.filter((c) => c.state === 'loaded' || c.state === 'flying-in');
    if (inside.length > 0) {
      for (const c of inside) {
        if (c.state !== 'loaded') continue;
        this.startFlight(c, 'out');
        this.options.onEjected?.(c.index);
      }
      return;
    }

    const target = this.cassettes[this.pendingInsert];
    this.pendingInsert = null;
    if (target && target.state === 'slot') this.startFlight(target, 'in');
  }

  private startFlight(c: Cassette, dir: 'in' | 'out'): void {
    c.flight = {
      dir,
      t: 0,
      duration: dir === 'in' ? FLY_IN : FLY_OUT,
      startPos: c.group.position.clone(),
      startQuat: c.group.quaternion.clone(),
    };
    c.state = dir === 'in' ? 'flying-in' : 'flying-out';
    if (dir === 'out') {
      // 落回盒子时按"收拢"的姿态接住，别从摊开的位置弹回去
      c.spread = 0;
      c.pop = 0;
    }
  }

  private advanceFlight(c: Cassette, dt: number): void {
    const f = c.flight;
    if (!f) return;
    f.t = Math.min(1, f.t + dt / f.duration);
    const g = c.group;
    const box = this.boxes[c.box];
    // 仓门此刻开合到哪儿，托架上的落点就在哪儿
    this.readSlot(box);

    if (f.dir === 'in') {
      // 先从盒子里飞到门上方那个中转点，再落进托架
      if (f.t < 0.6) {
        const a = easeInOut(f.t / 0.6);
        g.position.lerpVectors(f.startPos, box.slotHover, a);
        g.position.y += Math.sin(a * Math.PI) * FLIGHT_ARC;
        g.quaternion.slerpQuaternions(f.startQuat, box.slotQuat, a);
      } else {
        const b = easeInOut((f.t - 0.6) / 0.4);
        g.position.lerpVectors(box.slotHover, box.slotPos, b);
        g.quaternion.copy(box.slotQuat);
      }
      if (f.t >= 1) {
        c.state = 'loaded';
        c.flight = null;
        g.position.copy(box.slotPos);
        g.quaternion.copy(box.slotQuat);
        // 落稳了停一下，再让门合上
        this.lidHold = LID_HOLD;
        this.options.onLoaded?.(c.index);
      }
      return;
    }

    // 退带：先从托架里抽出来升到中转点，再飞回自己的格子
    if (f.t < 0.4) {
      const a = easeInOut(f.t / 0.4);
      g.position.lerpVectors(f.startPos, box.slotHover, a);
      g.quaternion.slerpQuaternions(f.startQuat, box.slotQuat, a);
    } else {
      const b = easeInOut((f.t - 0.4) / 0.6);
      this.tmpPos.copy(this.idlePos(c.slot));
      g.position.lerpVectors(box.slotHover, this.tmpPos, b);
      g.position.y += Math.sin(b * Math.PI) * FLIGHT_ARC;
      g.quaternion.slerpQuaternions(box.slotQuat, this.idleQuat, b);
    }
    if (f.t >= 1) {
      c.state = 'slot';
      c.flight = null;
    }
  }

  public update(dt: number): void {
    const k = (rate: number): number => 1 - Math.exp(-dt * rate);
    const transport = this.options.getTransport?.() ?? null;
    let loaded = false;
    const spreadSum = this.boxes.map(() => 0);

    for (const c of this.cassettes) {
      const box = this.boxes[c.box];
      if (c.state === 'slot') {
        const spreadTarget = box.hover ? 1 : 0;
        // 靠左的先动，逐盘跟上，摊开时像一道波浪
        c.spread += (spreadTarget - c.spread) * k(11 - c.slot * 1.2);
        c.pop += ((this.hoverIndex === c.index ? 1 : 0) - c.pop) * k(14);
        spreadSum[c.box] += c.spread;

        // 先整盘抬出盒口，再转过来摊开：抬的时候不转，转的时候人已经在盒子上方，
        // 这样过渡途中不会蹭到盒壁，也不会从邻盒上穿过去
        const lift = easeInOut(Math.min(1, c.spread / 0.55));
        const turn = easeInOut(Math.max(0, Math.min(1, (c.spread - 0.3) / 0.7)));
        this.tmpPos.copy(this.idlePos(c.slot));
        this.tmpPos.x = THREE.MathUtils.lerp(this.tmpPos.x, this.spreadPos(c.slot).x, turn);
        this.tmpPos.z = THREE.MathUtils.lerp(this.tmpPos.z, this.spreadPos(c.slot).z, turn);
        this.tmpPos.y = THREE.MathUtils.lerp(this.tmpPos.y, this.spreadPos(c.slot).y, lift);
        this.tmpQuat.copy(this.idleQuat).slerp(this.spreadQuat, turn);
        if (c.pop > 0.001) {
          // 探出去的动作等摊开到位了再做，否则还在盒里就往前拱，会顶到盒壁
          this.tmpPos.addScaledVector(this.popNormal, POP_OUT * c.pop * turn);
          this.tmpPos.y += POP_RISE * c.pop * turn;
          this.tmpQuat.slerp(this.popQuat, c.pop * turn);
        }
        c.group.position.lerp(this.tmpPos, k(18));
        c.group.quaternion.slerp(this.tmpQuat, k(18));
        c.drive(dt, 0, c.left);
      } else if (c.state === 'flying-in' || c.state === 'flying-out') {
        this.advanceFlight(c, dt);
        c.drive(dt, 0, c.left);
      } else {
        // 装在仓门托架上的那盘：门怎么翻，它就怎么跟着走
        loaded = true;
        this.readSlot(box);
        c.group.position.copy(box.slotPos);
        c.group.quaternion.copy(box.slotQuat);
        c.drive(dt, transport?.speed ?? 0, transport?.left ?? 1);
      }
    }

    // 摊开时命中范围跟着一起放宽，免得鼠标在两盘之间晃一下就收拢
    this.boxes.forEach((box, i) => {
      box.spreadAvg = spreadSum[i] / Math.max(1, this.countInBox(i));
      box.hitBox.scale.set(1 + 0.5 * box.spreadAvg, 1 + 1.5 * box.spreadAvg, 1 + 0.3 * box.spreadAvg);
      box.hitBox.position.y = 0.04 + 0.055 * box.spreadAvg;
    });

    this.loadedAmount += ((loaded ? 1 : 0) - this.loadedAmount) * k(9);
    this.deck.setLoaded(this.loadedAmount);

    // 开盖 / 退带 / 装带 / 合盖的排队
    if (this.lidHold > 0) this.lidHold = Math.max(0, this.lidHold - dt);
    this.stepLidSequence();
  }

  /** 换带或摊开/收拢动作是不是还在进行：这时候画面不能降帧、阴影要跟着重算 */
  public isBusy(): boolean {
    if (this.pendingInsert !== null || this.lidHold > 0 || this.deck.isLidMoving()) return true;
    for (const c of this.cassettes) {
      if (c.state === 'flying-in' || c.state === 'flying-out') return true;
      if (c.state === 'slot') {
        const targetSpread = this.boxes[c.box]?.hover ? 1 : 0;
        const targetPop = this.hoverIndex === c.index ? 1 : 0;
        if (Math.abs(c.spread - targetSpread) > 0.012 || Math.abs(c.pop - targetPop) > 0.012) {
          return true;
        }
      }
    }
    return false;
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.group.removeFromParent();
  }
}

/**
 * 把磁带盒摆到磁带机正后方（台灯底座前面），位置跟着磁带机走。
 * 一排两个、整排以磁带机为中；再多的盒子往后叠一行。
 */
export function addCassetteRack(
  scene: THREE.Scene,
  root: THREE.Object3D,
  deck: CassettePlayer,
  options: CassetteRackOptions = {}
): CassetteRack | null {
  const desk = root.getObjectByName('desk_top');
  if (!desk) return null;
  const deskBox = new THREE.Box3().setFromObject(desk);
  const rack = new CassetteRack(deck, options);
  rack.group.position.set(
    deck.group.position.x - ((PER_ROW - 1) * BOX_PITCH) / 2,
    deskBox.max.y,
    deck.group.position.z - 0.155
  );
  rack.setYaw(0.12);
  scene.add(rack.group);
  rack.syncSlot();
  return rack;
}
