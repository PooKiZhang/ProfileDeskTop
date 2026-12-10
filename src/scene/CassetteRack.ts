import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { plateGeometry, roundedRectShape } from './geom';
import type { CassettePlayer } from './CassettePlayer';
import type { InteractiveTargetMeta } from '../config/siteConfig';

/**
 * 磁带盒 + 5 盘竖着插在里面的磁带。
 *
 * 交互：
 *   - 鼠标移到盒子上：5 盘磁带一起升起来、沿盒子排开、转过来露出标签（摊开）
 *   - 指到其中一盘：那盘再往外探出来一截，整张标签都看得清
 *   - 点一盘：它飞到磁带机上方、翻平、落进磁带窗；窗上浮出一层茶色玻璃，
 *     磁带机开始放这盘带子（带盘转多快、磁带卷谁胖谁瘦，都由磁带机的走带状态决定）
 *   - 再点另一盘：原先那盘飞回盒子，新的一盘装进去
 *
 * 坐标约定（盒子自己的 local）：原点在盒子底面中心，+x 沿着盒子长边（磁带排开的方向），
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

/** 盒内间距 / 摊开后的间距 */
const COUNT = 5;
const SLOT_GAP = 0.014;
const SPREAD_GAP = 0.04;
/** 摊开时升起的高度，逐盘再高一点，排成一道台阶 */
const SPREAD_RISE = 0.034;
const SPREAD_STEP = 0.007;
/** 摊开时绕竖轴转过来露出标签（0 = 标签面朝盒子长边方向，像书架上的书脊） */
const SPREAD_YAW = 0.9;
/** 指到的那盘再往外探 */
const POP_OUT = 0.022;
const POP_RISE = 0.01;
const POP_YAW = 0.08;

/** 飞行时长（秒） */
const FLY_IN = 1.0;
const FLY_OUT = 0.85;
/** 飞进磁带机时，先在窗上方悬停一下再落下去 */
const HOVER_HEIGHT = 0.055;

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

const FONT_STACK = '"Helvetica Neue", Helvetica, Arial, sans-serif';

interface TapeSpec {
  title: string;
  shell: number;
  bg: string;
  accent: string;
  ink: string;
}

const TAPES: TapeSpec[] = [
  { title: "SUMMER '86", shell: 0xe9e3d2, bg: '#e2622b', accent: '#f6c443', ink: '#fff6e6' },
  { title: 'CITY POP', shell: 0x2b2b2e, bg: '#d24d88', accent: '#7b4bd6', ink: '#fff0f6' },
  { title: 'LO-FI', shell: 0xd8d2c2, bg: '#2c8a7e', accent: '#f2c14e', ink: '#f2fff9' },
  { title: 'SYNTH', shell: 0x24262b, bg: '#372b78', accent: '#35c8e8', ink: '#e8f4ff' },
  { title: 'MIX VOL.1', shell: 0xe9e3d2, bg: '#c79f24', accent: '#b2302a', ink: '#2a2118' },
];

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

const yawQuat = (angle: number): THREE.Quaternion =>
  new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle);

const easeInOut = (u: number): number =>
  u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;

/** 磁带正面的标签：左边一整块撞色，右边一张贴纸写标题 */
function labelTexture(spec: TapeSpec): THREE.CanvasTexture {
  const W = 512;
  const H = 228;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);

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
  ctx.font = `800 44px ${FONT_STACK}`;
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
  ctx.font = `800 ${size}px ${FONT_STACK}`;
  const maxW = 262;
  while (ctx.measureText(spec.title).width > maxW && size > 20) {
    size -= 2;
    ctx.font = `800 ${size}px ${FONT_STACK}`;
  }
  ctx.fillText(spec.title, 212, 70);
  ctx.fillStyle = 'rgba(42,38,34,0.72)';
  ctx.font = `600 18px ${FONT_STACK}`;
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

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** 磁带侧脊上的小标签：竖着写标题，插在盒子里时朝外 */
function spineTexture(spec: TapeSpec): THREE.CanvasTexture {
  const W = 48;
  const H = 320;
  const S = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * S;
  canvas.height = H * S;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(S, S);
  ctx.fillStyle = spec.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = spec.ink;
  ctx.font = `700 26px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.title, 0, 1);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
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
    spec: TapeSpec,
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
        new THREE.MeshStandardMaterial({ map: track(labelTexture(spec)), roughness: 0.62 })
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

    // 侧脊标签（朝 +x，插在盒子里时正好朝人）
    const spine = new THREE.Mesh(
      shared.spineGeo,
      track(
        new THREE.MeshStandardMaterial({ map: track(spineTexture(spec)), roughness: 0.62 })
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
  private readonly hitBox: THREE.Mesh;
  private readonly deck: CassettePlayer;
  private readonly options: CassetteRackOptions;
  private readonly disposables: Disposable[] = [];

  private hover = false;
  private hoverIndex: number | null = null;
  private loadedAmount = 0;
  private spreadAvg = 0;

  /** 磁带机里的落点（已经换算到盒子自己的坐标系） */
  private readonly slotPos = new THREE.Vector3();
  private readonly slotQuat = new THREE.Quaternion();
  private readonly slotHover = new THREE.Vector3();

  private readonly idleQuat = yawQuat(-Math.PI / 2);
  private readonly spreadQuat = yawQuat(-Math.PI / 2 + SPREAD_YAW);
  private readonly popQuat = yawQuat(-Math.PI / 2 + SPREAD_YAW + POP_YAW);
  /** 摊开后标签面朝哪边（往外探就沿这个方向） */
  private readonly popNormal = new THREE.Vector3(
    Math.sin(-Math.PI / 2 + SPREAD_YAW),
    0,
    Math.cos(-Math.PI / 2 + SPREAD_YAW)
  );

  private readonly tmpPos = new THREE.Vector3();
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

    // —— 盒子 ——
    const boxMat = track(new THREE.MeshStandardMaterial({ color: BOX_COLOR, roughness: 0.62 }));
    const walls = new THREE.Mesh(track(wallsGeometry()), boxMat);
    walls.castShadow = shadows;
    walls.receiveShadow = shadows;
    this.group.add(walls);
    const floor = new THREE.Mesh(track(plateGeometry(BOX_W, BOX_D, 0.006, FLOOR)), boxMat);
    floor.receiveShadow = shadows;
    this.group.add(floor);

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

    TAPES.forEach((spec, i) => {
      const tape = new Cassette(i, spec, shared, track);
      tape.group.position.copy(this.idlePos(i));
      tape.group.quaternion.copy(this.idleQuat);
      this.group.add(tape.group);
      this.cassettes.push(tape);
    });

    // —— 命中盒：看不见，只管"鼠标是不是在盒子这一片" ——
    this.hitBox = new THREE.Mesh(
      track(new THREE.BoxGeometry(BOX_W + 0.024, 0.08, BOX_D + 0.024)),
      track(new THREE.MeshBasicMaterial())
    );
    this.hitBox.position.y = 0.04;
    this.hitBox.visible = false;
    this.group.add(this.hitBox);
  }

  private idlePos(i: number): THREE.Vector3 {
    return new THREE.Vector3((i - (COUNT - 1) / 2) * SLOT_GAP, FLOOR + TAPE_H / 2, 0);
  }

  private spreadPos(i: number): THREE.Vector3 {
    return new THREE.Vector3(
      (i - (COUNT - 1) / 2) * SPREAD_GAP,
      FLOOR + TAPE_H / 2 + SPREAD_RISE + i * SPREAD_STEP,
      0
    );
  }

  /**
   * 把磁带机里的落点换算到盒子自己的坐标系里。盒子或磁带机挪过位置要重新算一次。
   */
  public syncSlot(): void {
    this.group.updateWorldMatrix(true, false);
    this.deck.getSlotPose(this.tmpPos, this.tmpQuat);
    this.slotPos.copy(this.group.worldToLocal(this.tmpPos));
    this.slotQuat
      .copy(this.group.getWorldQuaternion(this.tmpQuat2).invert())
      .multiply(this.tmpQuat);
    this.slotHover.copy(this.slotPos);
    this.slotHover.y += HOVER_HEIGHT;
  }

  /** 鼠标指在哪：over = 是否在盒子这一片，index = 指到的是哪盘磁带 */
  public pick(raycaster: THREE.Raycaster): { over: boolean; index: number | null } {
    const shells: THREE.Mesh[] = [];
    for (const c of this.cassettes) if (c.state === 'slot') shells.push(c.shell);
    const hits = raycaster.intersectObjects(shells, false);
    if (hits.length > 0) {
      const index = this.cassettes.findIndex((c) => c.shell === hits[0].object);
      return { over: true, index };
    }
    return { over: raycaster.intersectObject(this.hitBox, false).length > 0, index: null };
  }

  public setHover(over: boolean, index: number | null): void {
    this.hover = over;
    this.hoverIndex = over ? index : null;
  }

  /** 悬停提示：直接复用桌面上那套 tooltip */
  public metaOf(index: number): InteractiveTargetMeta {
    return {
      id: `cassette_rack_${index}`,
      label: `放进磁带机｜${TAPES[index].title}`,
      action: 'cassette',
    };
  }

  /** 这一盘现在能不能装进机器（已经装着 / 正在飞进去的就不行） */
  public isLoadable(index: number): boolean {
    const target = this.cassettes[index];
    return !!target && target.state !== 'loaded' && target.state !== 'flying-in';
  }

  /** 点一盘：装进磁带机。原先装着的那盘（或者正在飞进去的那盘）先退出来。 */
  public play(index: number): void {
    const target = this.cassettes[index];
    if (!target || target.state === 'loaded' || target.state === 'flying-in') return;
    for (const c of this.cassettes) {
      if (c !== target && (c.state === 'loaded' || c.state === 'flying-in')) {
        this.startFlight(c, 'out');
        this.options.onEjected?.(c.index);
      }
    }
    this.startFlight(target, 'in');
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

    if (f.dir === 'in') {
      if (f.t < 0.62) {
        const a = easeInOut(f.t / 0.62);
        g.position.lerpVectors(f.startPos, this.slotHover, a);
        g.position.y += Math.sin(a * Math.PI) * 0.04;
        g.quaternion.slerpQuaternions(f.startQuat, this.slotQuat, a);
      } else {
        const b = easeInOut((f.t - 0.62) / 0.38);
        g.position.lerpVectors(this.slotHover, this.slotPos, b);
        g.quaternion.copy(this.slotQuat);
      }
      if (f.t >= 1) {
        c.state = 'loaded';
        c.flight = null;
        g.position.copy(this.slotPos);
        g.quaternion.copy(this.slotQuat);
        this.options.onLoaded?.(c.index);
      }
      return;
    }

    // 飞回盒子：先从窗里升起来，再落到自己的格子里
    if (f.t < 0.38) {
      const a = easeInOut(f.t / 0.38);
      g.position.lerpVectors(f.startPos, this.slotHover, a);
      g.quaternion.slerpQuaternions(f.startQuat, this.slotQuat, a);
    } else {
      const b = easeInOut((f.t - 0.38) / 0.62);
      this.tmpPos.copy(this.idlePos(c.index));
      g.position.lerpVectors(this.slotHover, this.tmpPos, b);
      g.position.y += Math.sin(b * Math.PI) * 0.04;
      g.quaternion.slerpQuaternions(this.slotQuat, this.idleQuat, b);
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
    let spreadSum = 0;

    for (const c of this.cassettes) {
      if (c.state === 'slot') {
        const spreadTarget = this.hover ? 1 : 0;
        // 靠左的先动，逐盘跟上，摊开时像一道波浪
        c.spread += (spreadTarget - c.spread) * k(11 - c.index * 1.2);
        c.pop += ((this.hoverIndex === c.index ? 1 : 0) - c.pop) * k(14);
        spreadSum += c.spread;

        this.tmpPos.copy(this.idlePos(c.index)).lerp(this.spreadPos(c.index), c.spread);
        this.tmpQuat.copy(this.idleQuat).slerp(this.spreadQuat, c.spread);
        if (c.pop > 0.001) {
          this.tmpPos.addScaledVector(this.popNormal, POP_OUT * c.pop);
          this.tmpPos.y += POP_RISE * c.pop;
          this.tmpQuat.slerp(this.popQuat, c.pop);
        }
        c.group.position.lerp(this.tmpPos, k(18));
        c.group.quaternion.slerp(this.tmpQuat, k(18));
        c.drive(dt, 0, c.left);
      } else if (c.state === 'flying-in' || c.state === 'flying-out') {
        this.advanceFlight(c, dt);
        c.drive(dt, 0, c.left);
      } else {
        loaded = true;
        c.drive(dt, transport?.speed ?? 0, transport?.left ?? 1);
      }
    }

    // 摊开时命中范围跟着一起放宽，免得鼠标在两盘之间晃一下就收拢
    this.spreadAvg = spreadSum / COUNT;
    this.hitBox.scale.set(1 + 1.6 * this.spreadAvg, 1 + 0.9 * this.spreadAvg, 1);

    this.loadedAmount += ((loaded ? 1 : 0) - this.loadedAmount) * k(9);
    this.deck.setLoaded(this.loadedAmount);
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.group.removeFromParent();
  }
}

/**
 * 把磁带盒摆到磁带机正后方偏左（软盘后面那块空地），位置跟着磁带机走。
 * 往右让开一点，免得从默认机位看过去被笔筒挡住。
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
    deck.group.position.x - 0.04,
    deskBox.max.y,
    deck.group.position.z - 0.18
  );
  rack.group.rotation.y = 0.35;
  scene.add(rack.group);
  rack.syncSlot();
  return rack;
}
