import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * 桌上那台 Braun 风格计算器：程序化建模 + 真实四则运算。
 *
 * 造型参照 1987 年 Braun ET66（白色机身、灰绿 LCD、圆形按键、深灰功能列、
 * 黄色等号、左上两颗绿色/红色小键和一颗滑动开关）。尺寸按真机比例，长 13.8cm、
 * 宽 7.2cm、厚 1.0cm，摆在桌面上不会比鼠标更抢眼。
 *
 * 交互分两段：
 * 1) 平放在桌上，点一下 → 飞起来悬停在镜头前，机身翻成正面朝人；
 * 2) 悬停状态点按键真的参与计算，点背景飞回原位。
 * 飞行动画由本类自己驱动（focusOn / flyHome），相机只负责在同一时间推到特写机位。
 */

type Operator = '+' | '-' | '*' | '/' | null;

export interface CalculatorButton {
  id: string;
  mesh: THREE.Mesh;
  baseY: number;
  pressAt: number;
  label: string;
}

interface CalculatorOptions {
  /** 桌面放置点（世界坐标，机身底面中心） */
  x: number;
  z: number;
  deskY: number;
  /** 平放时的水平旋转 */
  rotationY?: number;
  shadows?: boolean;
}

const W = 0.072; // x 方向：宽
const L = 0.138; // z 方向：长
const T = 0.01; // 厚度

const BODY_COLOR = 0xe4e1d8;
const KEY_DARK = 0x3c3b39;
const KEY_LIGHT = 0xf4f3ee;
const KEY_YELLOW = 0xe6b52c;
const LCD_BG = '#9aa693';
const LCD_INK = '#17200f';

interface KeySpec {
  id: string;
  glyph: string;
  /** 'dark' 功能列 / 'light' 数字 / 'yellow' 等号 */
  tone: 'dark' | 'light' | 'yellow';
}

/** 5 列 × 5 行，按真机排布 */
const KEYPAD: KeySpec[][] = [
  [
    { id: 'memAdd', glyph: 'M+', tone: 'dark' },
    { id: 'memSub', glyph: 'M−', tone: 'dark' },
    { id: 'memRecall', glyph: 'MR', tone: 'dark' },
    { id: 'memClear', glyph: 'MC', tone: 'dark' },
    { id: 'divide', glyph: '÷', tone: 'dark' },
  ],
  [
    { id: 'sqrt', glyph: '√', tone: 'dark' },
    { id: '7', glyph: '7', tone: 'light' },
    { id: '8', glyph: '8', tone: 'light' },
    { id: '9', glyph: '9', tone: 'light' },
    { id: 'multiply', glyph: '×', tone: 'dark' },
  ],
  [
    { id: 'percent', glyph: '%', tone: 'dark' },
    { id: '4', glyph: '4', tone: 'light' },
    { id: '5', glyph: '5', tone: 'light' },
    { id: '6', glyph: '6', tone: 'light' },
    { id: 'minus', glyph: '−', tone: 'dark' },
  ],
  [
    { id: 'reciprocal', glyph: '1/x', tone: 'dark' },
    { id: '1', glyph: '1', tone: 'light' },
    { id: '2', glyph: '2', tone: 'light' },
    { id: '3', glyph: '3', tone: 'light' },
    { id: 'plus', glyph: '+', tone: 'dark' },
  ],
  [
    { id: 'clear', glyph: 'C', tone: 'dark' },
    { id: '0', glyph: '0', tone: 'light' },
    { id: 'dot', glyph: '·', tone: 'light' },
    { id: 'equals', glyph: '=', tone: 'yellow' },
    { id: 'plus', glyph: '+', tone: 'dark' },
  ],
];

const COL_X = [-0.024, -0.012, 0, 0.012, 0.024];
const ROW_Z = [0.002, 0.0165, 0.031, 0.0455, 0.06];
const KEY_R = 0.0056;
const KEY_H = 0.0034;

export class Calculator {
  public readonly group = new THREE.Group();
  /** 桌面状态下用来接收点击的机身网格 */
  public readonly hit: THREE.Mesh;
  public readonly buttons: CalculatorButton[] = [];
  /** 特写状态下参与射线检测的所有网格（机身 + 键帽） */
  public readonly pickables: THREE.Mesh[] = [];

  private readonly lcdTexture: THREE.CanvasTexture;
  private readonly lcdCanvas: HTMLCanvasElement;
  private readonly lcdCtx: CanvasRenderingContext2D;

  private readonly restPos = new THREE.Vector3();
  private readonly restQuat = new THREE.Quaternion();
  private flight: 'idle' | 'out' | 'back' = 'idle';
  private flightT = 0;
  private flightDuration = 0.62;
  private readonly flyStartPos = new THREE.Vector3();
  private readonly flyStartQuat = new THREE.Quaternion();
  private readonly flyEndPos = new THREE.Vector3();
  private readonly flyEndQuat = new THREE.Quaternion();
  private hoveredId: string | null = null;
  private focused = false;

  // —— 运算状态 ——
  private entry = '0';
  private stored: number | null = null;
  private op: Operator = null;
  private freshEntry = true;
  private memory = 0;
  private hasMemory = false;
  private justEvaluated = false;

  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  constructor(parent: THREE.Object3D, opts: CalculatorOptions) {
    const { x, z, deskY, rotationY = 0, shadows = true } = opts;
    this.group.name = 'calculator';
    this.group.position.set(x, deskY, z);
    this.group.rotation.y = rotationY;

    const bodyMat = new THREE.MeshStandardMaterial({
      color: BODY_COLOR,
      roughness: 0.62,
      metalness: 0.03,
    });
    this.mats.push(bodyMat);

    const bodyGeo = new RoundedBoxGeometry(W, T, L, 3, 0.004);
    this.geoms.push(bodyGeo);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.name = 'calculator_body';
    body.position.y = T / 2;
    body.castShadow = shadows;
    body.receiveShadow = shadows;
    this.group.add(body);
    this.hit = body;
    this.pickables.push(body);

    // LCD 凹槽 + 屏
    const bezelMat = new THREE.MeshStandardMaterial({ color: 0xa9a59a, roughness: 0.78 });
    this.mats.push(bezelMat);
    const bezelGeo = new THREE.BoxGeometry(0.054, 0.0016, 0.031);
    this.geoms.push(bezelGeo);
    const bezel = new THREE.Mesh(bezelGeo, bezelMat);
    bezel.position.set(0, T + 0.0006, -0.039);
    bezel.receiveShadow = shadows;
    this.group.add(bezel);

    const lcdCanvas = document.createElement('canvas');
    lcdCanvas.width = 384;
    lcdCanvas.height = 128;
    this.lcdCanvas = lcdCanvas;
    this.lcdCtx = lcdCanvas.getContext('2d')!;
    this.lcdTexture = new THREE.CanvasTexture(lcdCanvas);
    this.lcdTexture.colorSpace = THREE.SRGBColorSpace;
    this.lcdTexture.anisotropy = 4;

    const lcdMat = new THREE.MeshStandardMaterial({
      map: this.lcdTexture,
      emissiveMap: this.lcdTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.26,
      roughness: 0.32,
      metalness: 0,
    });
    this.mats.push(lcdMat);
    const lcdGeo = new THREE.PlaneGeometry(0.0465, 0.021);
    this.geoms.push(lcdGeo);
    const lcd = new THREE.Mesh(lcdGeo, lcdMat);
    lcd.rotation.x = -Math.PI / 2;
    lcd.position.set(0, T + 0.0015, -0.039);
    lcd.name = 'calculator_lcd_screen';
    this.group.add(lcd);
    this.pickables.push(lcd);

    // 左上两颗小键 + 右侧滑动开关
    this.buildSmallKey(-0.0165, -0.0145, 0x2f8a5c);
    this.buildSmallKey(-0.0055, -0.0145, 0xc0392b);
    const slotMat = new THREE.MeshStandardMaterial({ color: 0x8d897e, roughness: 0.9 });
    this.mats.push(slotMat);
    const slotGeo = new THREE.BoxGeometry(0.0095, 0.0012, 0.016);
    this.geoms.push(slotGeo);
    const slot = new THREE.Mesh(slotGeo, slotMat);
    slot.position.set(0.021, T + 0.0006, -0.0145);
    slot.receiveShadow = shadows;
    this.group.add(slot);

    const switchMat = new THREE.MeshStandardMaterial({ color: 0xd9d5c9, roughness: 0.42, metalness: 0.12 });
    this.mats.push(switchMat);
    const switchGeo = new THREE.BoxGeometry(0.0062, 0.0024, 0.0072);
    this.geoms.push(switchGeo);
    const slide = new THREE.Mesh(switchGeo, switchMat);
    slide.position.set(0.021, T + 0.0016, -0.0165);
    this.group.add(slide);

    // BRAUN 铭牌
    const brandCanvas = document.createElement('canvas');
    brandCanvas.width = 256;
    brandCanvas.height = 64;
    const bctx = brandCanvas.getContext('2d')!;
    bctx.clearRect(0, 0, 256, 64);
    bctx.fillStyle = '#6f6a5f';
    bctx.font = '600 44px "Helvetica Neue", Arial, sans-serif';
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    bctx.fillText('BRAUN', 128, 34);
    const brandTex = new THREE.CanvasTexture(brandCanvas);
    brandTex.colorSpace = THREE.SRGBColorSpace;
    const brandMat = new THREE.MeshStandardMaterial({
      map: brandTex,
      transparent: true,
      roughness: 0.7,
      depthWrite: false,
    });
    this.mats.push(brandMat);
    const brandGeo = new THREE.PlaneGeometry(0.024, 0.006);
    this.geoms.push(brandGeo);
    const brand = new THREE.Mesh(brandGeo, brandMat);
    brand.rotation.x = -Math.PI / 2;
    brand.position.set(-0.014, T + 0.0008, -0.0645);
    this.group.add(brand);

    this.buildKeypad(shadows);
    this.renderLcd();

    parent.add(this.group);
    this.group.updateWorldMatrix(true, true);
    this.restPos.copy(this.group.position);
    this.restQuat.copy(this.group.quaternion);
  }

  private buildSmallKey(x: number, z: number, color: number): void {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.04 });
    this.mats.push(mat);
    const geo = new THREE.CylinderGeometry(0.0038, 0.0038, 0.003, 20);
    this.geoms.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, T + 0.0015, z);
    this.group.add(mesh);
    this.pickables.push(mesh);
  }

  private buildKeypad(shadows: boolean): void {
    KEYPAD.forEach((row, r) => {
      row.forEach((spec, c) => {
        // 右列在真机上是深灰的运算符列，行内位置固定，这里直接按 tone 上色
        const color =
          spec.tone === 'dark' ? KEY_DARK : spec.tone === 'yellow' ? KEY_YELLOW : KEY_LIGHT;
        const mat = new THREE.MeshStandardMaterial({
          color,
          roughness: spec.tone === 'light' ? 0.52 : 0.46,
          metalness: 0.02,
        });
        this.mats.push(mat);

        const geo = new THREE.CylinderGeometry(KEY_R, KEY_R, KEY_H, 24);
        this.geoms.push(geo);
        const mesh = new THREE.Mesh(geo, mat);
        const baseY = T + KEY_H / 2;
        mesh.position.set(COL_X[c], baseY, ROW_Z[r]);
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
        mesh.userData.buttonId = `${spec.id}_${r}_${c}`;
        this.group.add(mesh);

        // 键帽印字：透明贴图压一个圆片，避免给每颗键都烤一张整面材质
        const glyphCanvas = document.createElement('canvas');
        glyphCanvas.width = 96;
        glyphCanvas.height = 96;
        const gctx = glyphCanvas.getContext('2d')!;
        gctx.clearRect(0, 0, 96, 96);
        gctx.fillStyle = spec.tone === 'dark' ? '#f7f6f1' : '#3a3833';
        const glyphSize = spec.glyph.length > 1 ? 34 : 46;
        gctx.font = `600 ${glyphSize}px "Helvetica Neue", Arial, sans-serif`;
        gctx.textAlign = 'center';
        gctx.textBaseline = 'middle';
        gctx.fillText(spec.glyph, 48, 52);
        const glyphTex = new THREE.CanvasTexture(glyphCanvas);
        glyphTex.colorSpace = THREE.SRGBColorSpace;
        const glyphMat = new THREE.MeshBasicMaterial({
          map: glyphTex,
          transparent: true,
          depthWrite: false,
        });
        this.mats.push(glyphMat);
        const glyphGeo = new THREE.CircleGeometry(KEY_R * 0.94, 24);
        this.geoms.push(glyphGeo);
        const glyph = new THREE.Mesh(glyphGeo, glyphMat);
        glyph.rotation.x = -Math.PI / 2;
        glyph.position.set(0, KEY_H / 2 + 0.0002, 0);
        glyph.raycast = () => undefined;
        mesh.add(glyph);

        const label =
          spec.id === 'equals'
            ? '='
            : spec.glyph;
        this.buttons.push({ id: mesh.userData.buttonId as string, mesh, baseY, pressAt: -1, label });
        this.pickables.push(mesh);
      });
    });
  }

  // —— 运算 ——

  private get current(): number {
    const v = Number.parseFloat(this.entry);
    return Number.isFinite(v) ? v : 0;
  }

  private applyOp(a: number, b: number, op: Operator): number {
    switch (op) {
      case '+':
        return a + b;
      case '-':
        return a - b;
      case '*':
        return a * b;
      case '/':
        return b === 0 ? Number.NaN : a / b;
      default:
        return b;
    }
  }

  private format(value: number): string {
    if (!Number.isFinite(value)) return 'Error';
    const abs = Math.abs(value);
    if (abs !== 0 && (abs >= 1e10 || abs < 1e-7)) {
      return value
        .toExponential(5)
        .replace('e', 'E')
        .replace('E+', 'E');
    }
    const rounded = Number.parseFloat(value.toPrecision(11));
    let text = String(rounded);
    if (text.length > 12) text = rounded.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
    return text;
  }

  /** 按键入口：id 形如 '7_1_1'（含行列）或 'plus_3_4' */
  public press(meshId: string, time: number): void {
    const btn = this.buttons.find((b) => b.id === meshId);
    if (!btn) return;
    btn.pressAt = time;
    const key = meshId.split('_')[0];
    if (typeof window !== 'undefined' && (window as unknown as { __calcLog?: string[] }).__calcLog) {
      (window as unknown as { __calcLog: string[] }).__calcLog.push(key);
    }
    this.handleKey(key);
  }

  private handleKey(key: string): void {
    if (/^\d$/.test(key)) {
      if (this.freshEntry || this.justEvaluated) {
        this.entry = key;
        this.freshEntry = false;
        this.justEvaluated = false;
      } else if (this.entry.replace('-', '').replace('.', '').length < 10) {
        this.entry = this.entry === '0' ? key : this.entry + key;
      }
      this.renderLcd();
      return;
    }

    if (key === 'dot') {
      if (this.freshEntry || this.justEvaluated) {
        this.entry = '0.';
        this.freshEntry = false;
        this.justEvaluated = false;
      } else if (!this.entry.includes('.')) {
        this.entry += '.';
      }
      this.renderLcd();
      return;
    }

    if (key === 'plus' || key === 'minus' || key === 'multiply' || key === 'divide') {
      const op: Operator = key === 'plus' ? '+' : key === 'minus' ? '-' : key === 'multiply' ? '*' : '/';
      const current = this.current;
      if (this.stored !== null && this.op && !this.freshEntry) {
        const result = this.applyOp(this.stored, current, this.op);
        this.entry = this.format(result);
        this.stored = result;
      } else {
        this.stored = current;
      }
      this.op = op;
      this.freshEntry = true;
      this.justEvaluated = false;
      this.renderLcd();
      return;
    }

    if (key === 'equals') {
      if (this.stored !== null && this.op) {
        const result = this.applyOp(this.stored, this.current, this.op);
        this.entry = this.format(result);
        this.stored = null;
        this.op = null;
        this.freshEntry = true;
        this.justEvaluated = true;
      }
      this.renderLcd();
      return;
    }

    if (key === 'clear') {
      this.entry = '0';
      this.stored = null;
      this.op = null;
      this.freshEntry = true;
      this.justEvaluated = false;
      this.renderLcd();
      return;
    }

    if (key === 'sqrt') {
      const v = this.current;
      this.entry = this.format(v < 0 ? Number.NaN : Math.sqrt(v));
      this.freshEntry = true;
      this.justEvaluated = true;
      this.renderLcd();
      return;
    }

    if (key === 'percent') {
      this.entry = this.format(this.current / 100);
      this.freshEntry = true;
      this.justEvaluated = true;
      this.renderLcd();
      return;
    }

    if (key === 'reciprocal') {
      const v = this.current;
      this.entry = this.format(v === 0 ? Number.NaN : 1 / v);
      this.freshEntry = true;
      this.justEvaluated = true;
      this.renderLcd();
      return;
    }

    if (key === 'memAdd' || key === 'memSub') {
      this.memory += key === 'memAdd' ? this.current : -this.current;
      this.hasMemory = true;
      this.freshEntry = true;
      this.renderLcd();
      return;
    }

    if (key === 'memRecall') {
      this.entry = this.format(this.memory);
      this.freshEntry = true;
      this.justEvaluated = true;
      this.renderLcd();
      return;
    }

    if (key === 'memClear') {
      this.memory = 0;
      this.hasMemory = false;
      this.renderLcd();
    }
  }

  private renderLcd(): void {
    const ctx = this.lcdCtx;
    const w = this.lcdCanvas.width;
    const h = this.lcdCanvas.height;

    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, LCD_BG);
    bg.addColorStop(1, '#8d9985');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 顶角一点暗角，模拟真实 LCD 的边框阴影
    ctx.strokeStyle = 'rgba(30,40,26,0.28)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    const opGlyph =
      this.op === '*' ? '×' : this.op === '/' ? '÷' : this.op === '-' ? '−' : this.op === '+' ? '+' : '';

    ctx.fillStyle = LCD_INK;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '600 40px ui-monospace, "SF Mono", Menlo, monospace';
    if (this.hasMemory) ctx.fillText('M', 18, 34);
    ctx.font = '600 44px ui-monospace, "SF Mono", Menlo, monospace';
    if (opGlyph) ctx.fillText(opGlyph, 18, h - 38);

    let text = this.entry;
    if (text === 'Error') text = 'ERROR';
    ctx.textAlign = 'right';
    ctx.font = `600 ${text.length > 7 ? 62 : 78}px ui-monospace, "SF Mono", Menlo, monospace`;
    ctx.fillText(text, w - 22, h / 2 + 4);

    this.lcdTexture.needsUpdate = true;
  }

  /**
   * 把射线打到机身上再换算成本地坐标取最近的键：
   * 比直接命中 5.6mm 的小圆柱稳得多（键帽表面反光/微小位移都不会导致点空），
   * 也顺手把"点到机身但没点到键"和"点到背景"区分开——前者不该让计算器飞走。
   */
  public resolvePress(raycaster: THREE.Raycaster): { buttonId: string | null; onBody: boolean } {
    const hits = raycaster.intersectObject(this.hit, false);
    if (hits.length === 0) return { buttonId: null, onBody: false };

    const local = this.group.worldToLocal(hits[0].point.clone());
    let best: CalculatorButton | null = null;
    let bestDist = KEY_R * 1.45;
    for (const btn of this.buttons) {
      const dx = local.x - btn.mesh.position.x;
      const dz = local.z - btn.mesh.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < bestDist) {
        bestDist = dist;
        best = btn;
      }
    }
    return { buttonId: best?.id ?? null, onBody: true };
  }

  // —— 悬停 / 按下反馈 ——

  public setHovered(meshId: string | null): void {
    if (this.hoveredId === meshId) return;
    this.hoveredId = meshId;
    for (const btn of this.buttons) {
      const mat = btn.mesh.material as THREE.MeshStandardMaterial;
      const active = btn.id === meshId;
      mat.emissive.setHex(active ? 0xffffff : 0x000000);
      mat.emissiveIntensity = active ? 0.16 : 0;
    }
  }

  public isFocused(): boolean {
    return this.focused;
  }

  /** 计算焦点姿态：机身翻正、正面朝向相机 */
  private faceQuaternion(targetPos: THREE.Vector3, camPos: THREE.Vector3): THREE.Quaternion {
    const normal = new THREE.Vector3().subVectors(camPos, targetPos).normalize();
    const worldDown = new THREE.Vector3(0, -1, 0);
    const down = worldDown.clone().addScaledVector(normal, -worldDown.dot(normal)).normalize();
    const right = new THREE.Vector3().crossVectors(normal, down).normalize();
    const basis = new THREE.Matrix4().makeBasis(right, normal, down);
    const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
    // 轻微前倾，避免正对镜头显得像贴纸
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.12);
    return quat.multiply(tilt);
  }

  public focusOn(anchor: THREE.Vector3, camPos: THREE.Vector3, duration = 0.66): void {
    this.flyStartPos.copy(this.group.position);
    this.flyStartQuat.copy(this.group.quaternion);
    this.flyEndPos.copy(anchor);
    this.flyEndQuat.copy(this.faceQuaternion(anchor, camPos));
    this.flight = 'out';
    this.flightT = 0;
    this.flightDuration = duration;
    this.focused = true;
    this.group.scale.setScalar(1);
  }

  public flyHome(duration = 0.62): void {
    this.flyStartPos.copy(this.group.position);
    this.flyStartQuat.copy(this.group.quaternion);
    this.flyEndPos.copy(this.restPos);
    this.flyEndQuat.copy(this.restQuat);
    this.flight = 'back';
    this.flightT = 0;
    this.flightDuration = duration;
    this.focused = false;
    this.setHovered(null);
  }

  public isFlying(): boolean {
    return this.flight !== 'idle';
  }

  public update(dt: number, time: number): void {
    if (this.flight !== 'idle') {
      this.flightT = Math.min(1, this.flightT + dt / this.flightDuration);
      const t = this.flightT;
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      this.group.position.lerpVectors(this.flyStartPos, this.flyEndPos, eased);
      // 抛物线：起飞时先抬高一点再落到焦点，读起来像"被拿起来"
      this.group.position.y += Math.sin(eased * Math.PI) * 0.11;
      this.group.quaternion.slerpQuaternions(this.flyStartQuat, this.flyEndQuat, eased);

      if (t >= 1) {
        this.flight = 'idle';
        this.group.position.copy(this.flyEndPos);
        this.group.quaternion.copy(this.flyEndQuat);
      }
    } else if (this.focused) {
      // 悬停时轻微呼吸浮动，别让画面死掉
      this.group.position.y = this.flyEndPos.y + Math.sin(time * 1.3) * 0.0026;
      this.group.rotation.z = 0;
    }

    // 按键回弹
    for (const btn of this.buttons) {
      if (btn.pressAt < 0) continue;
      const age = time - btn.pressAt;
      if (age > 0.16) {
        btn.mesh.position.y = btn.baseY;
        btn.pressAt = -1;
      } else {
        const k = age < 0.05 ? age / 0.05 : 1 - (age - 0.05) / 0.11;
        btn.mesh.position.y = btn.baseY - 0.0013 * k;
      }
    }
  }

  public dispose(): void {
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats) m.dispose();
    this.lcdTexture.dispose();
    this.group.removeFromParent();
  }
}

export function buildCalculator(parent: THREE.Object3D, opts: CalculatorOptions): Calculator {
  return new Calculator(parent, opts);
}