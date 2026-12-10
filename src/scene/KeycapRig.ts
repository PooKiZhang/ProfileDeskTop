import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * 实体键盘：整只程序化重做，造型照 1984 年麦金塔配的那只 M0110 来。
 *
 * 为什么整只换掉：原 GLB 里的键盘是一整块底板 + 一堆独立键帽网格，键帽比底板高出一截，
 * 只藏底板会露出"第二层"；而且它的布局、键帽形状都和参考项目对不上。
 * 这里把原键盘的所有网格按包围盒整体隐藏，再用几何体重建：
 *   楔形外壳（后高前低，前脸留一整块掌托）+ 深色键床 + 带锥度的圆角键帽。
 *
 * 键位按真机：5 行、每行 14.5u，没有方向键和功能键，底行是
 * 旋钮 / Option / ⌘ / 空格 / Enter / Option；印字在键帽顶面左上角。
 * 监听 keydown/keyup 让对应键下沉几毫米。
 */

interface KeySpec {
  /** 印在键帽左上角的字，空串表示不印 */
  label: string;
  /** KeyboardEvent.code；空串表示这一格不是键 */
  code: string;
  /** 宽度，以 1u 为单位 */
  u: number;
  /** 这一格是左下角那颗旋钮 */
  dial?: boolean;
}

/** 每行合计 14.5u */
const ROW_U = 14.5;

const ROWS: KeySpec[][] = [
  [
    { label: '`', code: 'Backquote', u: 1 },
    { label: '1', code: 'Digit1', u: 1 },
    { label: '2', code: 'Digit2', u: 1 },
    { label: '3', code: 'Digit3', u: 1 },
    { label: '4', code: 'Digit4', u: 1 },
    { label: '5', code: 'Digit5', u: 1 },
    { label: '6', code: 'Digit6', u: 1 },
    { label: '7', code: 'Digit7', u: 1 },
    { label: '8', code: 'Digit8', u: 1 },
    { label: '9', code: 'Digit9', u: 1 },
    { label: '0', code: 'Digit0', u: 1 },
    { label: '-', code: 'Minus', u: 1 },
    { label: '=', code: 'Equal', u: 1 },
    { label: 'Backspace', code: 'Backspace', u: 1.5 },
  ],
  [
    { label: 'Tab', code: 'Tab', u: 1.5 },
    { label: 'Q', code: 'KeyQ', u: 1 },
    { label: 'W', code: 'KeyW', u: 1 },
    { label: 'E', code: 'KeyE', u: 1 },
    { label: 'R', code: 'KeyR', u: 1 },
    { label: 'T', code: 'KeyT', u: 1 },
    { label: 'Y', code: 'KeyY', u: 1 },
    { label: 'U', code: 'KeyU', u: 1 },
    { label: 'I', code: 'KeyI', u: 1 },
    { label: 'O', code: 'KeyO', u: 1 },
    { label: 'P', code: 'KeyP', u: 1 },
    { label: '[', code: 'BracketLeft', u: 1 },
    { label: ']', code: 'BracketRight', u: 1 },
    { label: '\\', code: 'Backslash', u: 1 },
  ],
  [
    { label: 'Caps Lock', code: 'CapsLock', u: 1.75 },
    { label: 'A', code: 'KeyA', u: 1 },
    { label: 'S', code: 'KeyS', u: 1 },
    { label: 'D', code: 'KeyD', u: 1 },
    { label: 'F', code: 'KeyF', u: 1 },
    { label: 'G', code: 'KeyG', u: 1 },
    { label: 'H', code: 'KeyH', u: 1 },
    { label: 'J', code: 'KeyJ', u: 1 },
    { label: 'K', code: 'KeyK', u: 1 },
    { label: 'L', code: 'KeyL', u: 1 },
    { label: ';', code: 'Semicolon', u: 1 },
    { label: "'", code: 'Quote', u: 1 },
    { label: 'Return', code: 'Enter', u: 1.75 },
  ],
  [
    { label: 'Shift', code: 'ShiftLeft', u: 2.25 },
    { label: 'Z', code: 'KeyZ', u: 1 },
    { label: 'X', code: 'KeyX', u: 1 },
    { label: 'C', code: 'KeyC', u: 1 },
    { label: 'V', code: 'KeyV', u: 1 },
    { label: 'B', code: 'KeyB', u: 1 },
    { label: 'N', code: 'KeyN', u: 1 },
    { label: 'M', code: 'KeyM', u: 1 },
    { label: ',', code: 'Comma', u: 1 },
    { label: '.', code: 'Period', u: 1 },
    { label: '/', code: 'Slash', u: 1 },
    { label: 'Shift', code: 'ShiftRight', u: 2.25 },
  ],
  [
    { label: '', code: '', u: 1.25, dial: true },
    { label: 'Option', code: 'AltLeft', u: 1.5 },
    { label: '⌘', code: 'MetaLeft', u: 1.75 },
    { label: '', code: 'Space', u: 6.75 },
    { label: 'Enter', code: 'NumpadEnter', u: 1.75 },
    { label: 'Option', code: 'AltRight', u: 1.5 },
  ],
];

// —— 造型常量（单位：米）——
const CASE_W = 0.436;
const CASE_D = 0.196;
/** 外壳后沿 / 前沿高度：楔形 */
const CASE_BACK_H = 0.034;
const CASE_FRONT_H = 0.018;
const CASE_RADIUS = 0.008;
/** 键床左右留边、后沿留边 */
const SIDE_MARGIN = 0.026;
const BACK_MARGIN = 0.012;
/** 键帽高、顶面相对底面的收缩比例、圆角、键程 */
const KEY_H = 0.0088;
const TAPER = 0.84;
const CORNER_SEG = 4;
const TRAVEL = 0.004;

const CASE_COLOR = 0xd3b88f;
const KEY_SIDE_COLOR = 0x3f3b35;
const WELL_COLOR = 0x241e16;
const KEY_TOP_FILL = '#6b6860';
const LEGEND_INK = 'rgba(38,29,20,0.95)';

/** 圆角矩形轮廓（中心在原点，从上方看一圈闭合点） */
function roundedOutline(w: number, d: number, r: number): Array<[number, number]> {
  const hw = Math.max(0, w / 2 - r);
  const hd = Math.max(0, d / 2 - r);
  const pts: Array<[number, number]> = [];
  const corners: Array<[number, number, number]> = [
    [hw, hd, 0],
    [-hw, hd, Math.PI / 2],
    [-hw, -hd, Math.PI],
    [hw, -hd, Math.PI * 1.5],
  ];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= CORNER_SEG; i++) {
      const a = a0 + (i / CORNER_SEG) * (Math.PI / 2);
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
  }
  return pts;
}

/**
 * 单颗键帽：底面 w×d、顶面按 TAPER 收进去的四棱台，圆角处用弧线过渡。
 * 两个材质组：0 = 四周斜面（深色），1 = 顶面（浅色 + 左上角印字）。
 * 顶点法线手工给，绕向不保证正确，所以材质用双面。
 */
function keycapGeometry(w: number, d: number, h: number, taper: number, r: number): THREE.BufferGeometry {
  const base = roundedOutline(w, d, r);
  const top = roundedOutline(w * taper, d * taper, r * taper);
  const n = base.length;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const inset = (w * (1 - taper)) / 2;
  const topW = w * taper;
  const topD = d * taper;

  // —— 侧面 ——
  for (let i = 0; i < n; i++) {
    const [bx, bz] = base[i];
    const [tx, tz] = top[i];
    // 轮廓外法线：切线转 90°，再保证背离中心
    const prev = base[(i - 1 + n) % n];
    const next = base[(i + 1) % n];
    let nx = next[1] - prev[1];
    let nz = -(next[0] - prev[0]);
    const len = Math.hypot(nx, nz) || 1;
    nx /= len;
    nz /= len;
    if (nx * bx + nz * bz < 0) {
      nx = -nx;
      nz = -nz;
    }
    // 斜面法线：水平分量按高度缩放，竖直分量取内收量
    const nl = Math.hypot(nx * h, inset, nz * h) || 1;
    const sx = (nx * h) / nl;
    const sy = inset / nl;
    const sz = (nz * h) / nl;

    positions.push(bx, 0, bz, tx, h, tz);
    normals.push(sx, sy, sz, sx, sy, sz);
    uvs.push(0, 0, 0, 1);
  }
  for (let i = 0; i < n; i++) {
    const b0 = i * 2;
    const t0 = b0 + 1;
    const b1 = ((i + 1) % n) * 2;
    const t1 = b1 + 1;
    // 轮廓是俯视顺时针，侧面要逆时针朝外
    indices.push(b0, t1, b1, b0, t0, t1);
  }
  const sideIndexCount = indices.length;

  // —— 顶面 ——
  const topStart = positions.length / 3;
  positions.push(0, h, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  for (let i = 0; i < n; i++) {
    const [tx, tz] = top[i];
    positions.push(tx, h, tz);
    normals.push(0, 1, 0);
    // -z 是远离人的方向，对应贴图的上边
    uvs.push(tx / topW + 0.5, 0.5 - tz / topD);
  }
  for (let i = 0; i < n; i++) {
    const a = topStart + 1 + i;
    const b = topStart + 1 + ((i + 1) % n);
    // 顶面同理：俯视顺时针的轮廓要反过来才是朝上的正面
    indices.push(topStart, b, a);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.addGroup(0, sideIndexCount, 0);
  geo.addGroup(sideIndexCount, indices.length - sideIndexCount, 1);
  return geo;
}

/** 楔形外壳：把圆角盒子的高度按前后位置线性压缩，底面保持贴桌面 */
function wedgeCaseGeometry(w: number, d: number, backH: number, frontH: number): THREE.BufferGeometry {
  const geo = new RoundedBoxGeometry(w, backH, d, 4, CASE_RADIUS);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getY(i) + backH / 2) / backH; // 0 = 底面，1 = 顶面
    const t = (d / 2 - pos.getZ(i)) / d; // 0 = 前沿，1 = 后沿
    pos.setY(i, u * (frontH + (backH - frontH) * t));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export class KeycapRig {
  public readonly group = new THREE.Group();
  private readonly keys = new Map<
    string,
    { mesh: THREE.Mesh; baseY: number; press: number; target: number }
  >();
  private readonly listeners: Array<[string, (e: KeyboardEvent) => void]> = [];
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly hidden: THREE.Object3D[] = [];
  private readonly legendCache = new Map<string, THREE.MeshStandardMaterial>();

  constructor(root: THREE.Object3D, options: { shadows?: boolean } = {}) {
    const board = root.getObjectByName('keyboard_base');
    if (!board) return;

    const box = new THREE.Box3().setFromObject(board);
    if (box.isEmpty()) return;

    // 1) 把原键盘整只藏掉：底板 + 每一颗键帽。
    //    键帽比底板高出一截，只按底板包围盒判断会漏掉它们（就是之前"两层"的来源），
    //    这里把判定区域向上放宽，并要求网格中心落在区域里，避免误伤桌面和主机。
    const region = box.clone();
    region.min.x -= 0.012;
    region.max.x += 0.012;
    region.min.z -= 0.012;
    region.max.z += 0.012;
    region.min.y -= 0.004;
    region.max.y += 0.05;
    const center = new THREE.Vector3();
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
      const bb = new THREE.Box3().setFromObject(obj);
      if (bb.isEmpty()) return;
      if (region.intersectsBox(bb) && region.containsPoint(bb.getCenter(center))) {
        obj.visible = false;
        this.hidden.push(obj);
      }
    });
    board.visible = false;

    const shadows = options.shadows ?? false;
    this.group.name = 'keycap_rig';

    // 2) 定位：贴着桌面、跟着主机居中，前沿沿用原键盘的前沿
    const desk = root.getObjectByName('desk_top');
    const deskY = desk ? new THREE.Box3().setFromObject(desk).max.y : box.min.y;
    const mac = root.getObjectByName('mac_body');
    const macBox = mac ? new THREE.Box3().setFromObject(mac) : null;
    const centerX = macBox
      ? (macBox.min.x + macBox.max.x) / 2
      : (box.min.x + box.max.x) / 2;
    const frontZ = box.max.z;

    // 3) 外壳
    const caseMat = new THREE.MeshStandardMaterial({
      color: CASE_COLOR,
      roughness: 0.78,
      metalness: 0.02,
    });
    this.disposables.push(caseMat);
    const caseGeo = wedgeCaseGeometry(CASE_W, CASE_D, CASE_BACK_H, CASE_FRONT_H);
    this.disposables.push(caseGeo);
    const shell = new THREE.Mesh(caseGeo, caseMat);
    shell.name = 'keyboard_case';
    shell.position.set(centerX, deskY, frontZ - CASE_D / 2);
    shell.castShadow = shadows;
    shell.receiveShadow = shadows;
    this.group.add(shell);

    // 4) 键床：铺在外壳的斜面上，跟着斜面一起转
    const unit = (CASE_W - SIDE_MARGIN * 2) / ROW_U;
    const wellW = unit * ROW_U;
    const wellD = unit * ROWS.length;
    const gap = unit * 0.085;
    const slope = Math.atan2(CASE_BACK_H - CASE_FRONT_H, CASE_D);
    const wellCenterZ = frontZ - CASE_D + BACK_MARGIN + wellD / 2;
    const surfaceY =
      deskY + CASE_FRONT_H + (CASE_BACK_H - CASE_FRONT_H) * ((frontZ - wellCenterZ) / CASE_D);

    const keyGroup = new THREE.Group();
    keyGroup.name = 'keyboard_keys';
    keyGroup.position.set(centerX, surfaceY, wellCenterZ);
    keyGroup.rotation.x = slope;
    this.group.add(keyGroup);

    const plateH = 0.0014;
    const wellMat = new THREE.MeshStandardMaterial({ color: WELL_COLOR, roughness: 0.9 });
    this.disposables.push(wellMat);
    const plateGeo = new THREE.BoxGeometry(wellW + 0.008, plateH, wellD + 0.008);
    this.disposables.push(plateGeo);
    const plate = new THREE.Mesh(plateGeo, wellMat);
    plate.position.y = plateH / 2;
    plate.receiveShadow = shadows;
    keyGroup.add(plate);

    const sideMat = new THREE.MeshStandardMaterial({
      color: KEY_SIDE_COLOR,
      roughness: 0.82,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.disposables.push(sideMat);

    const keyTopY = plateH;
    ROWS.forEach((row, rowIndex) => {
      let cursor = 0;
      for (const spec of row) {
        const w = spec.u * unit - gap;
        const d = unit - gap;
        const px = -wellW / 2 + (cursor + spec.u / 2) * unit;
        const pz = -wellD / 2 + (rowIndex + 0.5) * unit;
        cursor += spec.u;

        if (spec.dial) {
          this.buildDial(keyGroup, caseMat, px, pz, w, d, unit, plateH, shadows);
          continue;
        }

        const geo = keycapGeometry(w, d, KEY_H, TAPER, unit * 0.16);
        this.disposables.push(geo);
        const topMat = this.legendMaterial(spec.label, w * TAPER, d * TAPER);
        const mesh = new THREE.Mesh(geo, [sideMat, topMat]);
        mesh.name = `key_${spec.code}`;
        mesh.position.set(px, keyTopY, pz);
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
        keyGroup.add(mesh);

        if (spec.code) {
          this.keys.set(spec.code, { mesh, baseY: keyTopY, press: 0, target: 0 });
        }
      }
    });

    // 键盘挂在原键盘的父节点下，跟着桌子的变换走
    (board.parent ?? root).add(this.group);

    const onDown = (e: KeyboardEvent) => this.setPressed(e.code, true);
    const onUp = (e: KeyboardEvent) => this.setPressed(e.code, false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    // 切走窗口时全部弹起，避免"卡键"
    const onBlur = () => this.keys.forEach((k) => (k.target = 0));
    window.addEventListener('blur', onBlur);
    this.listeners.push(['keydown', onDown], ['keyup', onUp], ['blur', onBlur]);
  }

  /** 左下角那颗旋钮：浅色方座 + 圆钮 + 一道指示线（纯装饰，不参与按键） */
  private buildDial(
    parent: THREE.Group,
    caseMat: THREE.MeshStandardMaterial,
    px: number,
    pz: number,
    w: number,
    d: number,
    unit: number,
    plateH: number,
    shadows: boolean
  ): void {
    const seatMat = new THREE.MeshStandardMaterial({
      color: 0xc7ac84,
      roughness: 0.8,
      metalness: 0.02,
    });
    this.disposables.push(seatMat);
    const seatGeo = new THREE.BoxGeometry(w, plateH, d);
    const knobGeo = new THREE.CylinderGeometry(unit * 0.33, unit * 0.36, 0.006, 28);
    const notchGeo = new THREE.BoxGeometry(0.0012, 0.0006, unit * 0.24);
    const notchMat = new THREE.MeshStandardMaterial({ color: 0x3a2f22, roughness: 0.7 });
    this.disposables.push(seatGeo, knobGeo, notchGeo, notchMat);

    const seat = new THREE.Mesh(seatGeo, seatMat);
    seat.position.set(px, plateH * 1.5, pz);
    seat.receiveShadow = shadows;
    parent.add(seat);

    const knob = new THREE.Mesh(knobGeo, caseMat);
    knob.position.set(px, plateH * 2 + 0.003, pz);
    knob.castShadow = shadows;
    parent.add(knob);

    const notch = new THREE.Mesh(notchGeo, notchMat);
    notch.position.set(px, plateH * 2 + 0.0062, pz - unit * 0.1);
    parent.add(notch);
  }

  /** 键帽顶面贴图：浅色底 + 左上角印字；同字同宽的键共用一张 */
  private legendMaterial(label: string, topW: number, topD: number): THREE.MeshStandardMaterial {
    const aspect = Math.round((topW / topD) * 10);
    const cacheKey = `${label}|${aspect}`;
    const cached = this.legendCache.get(cacheKey);
    if (cached) return cached;

    const h = 96;
    const w = Math.max(96, Math.min(512, Math.round((96 * topW) / topD)));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = KEY_TOP_FILL;
    ctx.fillRect(0, 0, w, h);

    // 顶面微凹：上下各压一道很浅的暗边，远看不会是一块纯色平板
    const edge = ctx.createLinearGradient(0, 0, 0, h);
    edge.addColorStop(0, 'rgba(40,30,18,0.22)');
    edge.addColorStop(0.22, 'rgba(40,30,18,0)');
    edge.addColorStop(0.8, 'rgba(40,30,18,0)');
    edge.addColorStop(1, 'rgba(40,30,18,0.16)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, w, h);

    if (label) {
      const size = label.length > 1 ? 23 : 32;
      ctx.font = `600 ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.fillStyle = LEGEND_INK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, Math.round(w * 0.13), Math.round(h * 0.15));
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.7,
      metalness: 0.02,
      side: THREE.DoubleSide,
      // 桌灯只照亮左半边，右半边在主机阴影里会黑成一团；
      // 给顶面一点点自发光，让阴影里的键帽仍然读得出形状和印字
      emissive: new THREE.Color(KEY_TOP_FILL),
      emissiveMap: texture,
      emissiveIntensity: 0.1,
    });
    this.disposables.push(texture, material);
    this.legendCache.set(cacheKey, material);
    return material;
  }

  private setPressed(code: string, pressed: boolean): void {
    const key = this.keys.get(code);
    if (key) key.target = pressed ? 1 : 0;
  }

  public update(dt: number): void {
    for (const key of this.keys.values()) {
      if (key.press === key.target) continue;
      // 按下快、回弹慢，接近真实键程手感
      const speed = key.target > key.press ? dt * 34 : dt * 20;
      key.press = THREE.MathUtils.clamp(
        key.press + Math.sign(key.target - key.press) * Math.min(speed, Math.abs(key.target - key.press)),
        0,
        1
      );
      key.mesh.position.y = key.baseY - key.press * TRAVEL;
    }
  }

  public dispose(): void {
    for (const [type, fn] of this.listeners) {
      window.removeEventListener(type, fn as EventListener);
    }
    for (const item of this.disposables) item.dispose();
    this.hidden.forEach((obj) => (obj.visible = true));
    this.group.removeFromParent();
  }
}
