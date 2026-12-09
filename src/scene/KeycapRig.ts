import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * 实体键盘：在 keyboard_base 上扑一层真键帽，并把手上的按键映射到桌面键盘上。
 *
 * 模型里的键盘是一整块带贴图的网格，键帽是画上去的，按不下去。这里按 60% 布局程序化补一层键帽
 * （每颗键独立几何体，共用一张字符图集，只多几十个 draw call），监听 keydown/keyup 让对应键下沉几毫米。
 */

interface KeySpec {
  /** 印在键帽上的字 */
  label: string;
  /** KeyboardEvent.code */
  code: string;
  /** 宽度，以 1u 为单位 */
  u: number;
}

// 60% 布局，每行合计 15u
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
    { label: '⌫', code: 'Backspace', u: 2 },
  ],
  [
    { label: 'tab', code: 'Tab', u: 1.5 },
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
    { label: '\\', code: 'Backslash', u: 1.5 },
  ],
  [
    { label: 'caps', code: 'CapsLock', u: 1.75 },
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
    { label: '↵', code: 'Enter', u: 2.25 },
  ],
  [
    { label: 'shift', code: 'ShiftLeft', u: 2.25 },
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
    { label: 'shift', code: 'ShiftRight', u: 2.75 },
  ],
  [
    { label: 'ctrl', code: 'ControlLeft', u: 1.25 },
    { label: 'alt', code: 'AltLeft', u: 1.25 },
    { label: '⌘', code: 'MetaLeft', u: 1.25 },
    { label: '', code: 'Space', u: 6.25 },
    { label: '⌘', code: 'MetaRight', u: 1.25 },
    { label: 'alt', code: 'AltRight', u: 1.25 },
    { label: 'ctrl', code: 'ControlRight', u: 1.25 },
    { label: '◀', code: 'ArrowLeft', u: 0.75 },
    { label: '▼', code: 'ArrowDown', u: 0.75 },
    { label: '▶', code: 'ArrowRight', u: 0.75 },
  ],
];

/** 字符图集：8×8 格，每格一个键帽印字 */
function buildLegendAtlas(): { texture: THREE.CanvasTexture; cellOf: (label: string) => number } {
  const cell = 64;
  const cols = 8;
  const labels = Array.from(new Set(ROWS.flat().map((k) => k.label))).filter((l) => l.length > 0);
  const canvas = document.createElement('canvas');
  canvas.width = cell * cols;
  canvas.height = cell * cols;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e9e3d4';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const index = new Map<string, number>();
  labels.forEach((label, i) => {
    index.set(label, i);
    const cx = (i % cols) * cell;
    const cy = Math.floor(i / cols) * cell;
    ctx.fillStyle = '#3c352b';
    const size = label.length > 1 ? 20 : 30;
    ctx.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx + cell / 2, cy + cell / 2 + 1);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, cellOf: (label: string) => index.get(label) ?? -1 };
}

/** 把盒子顶面的 UV 改到字符图集里对应的格子 */
function paintTopFace(geo: THREE.BoxGeometry, cellIndex: number, cols = 8): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  // BoxGeometry 总共 6 面 × 4 顶点，顶面是第 3 个面（索引 8..11）
  const u0 = (cellIndex % cols) / cols;
  const v1 = 1 - Math.floor(cellIndex / cols) / cols;
  const u1 = u0 + 1 / cols;
  const v0 = v1 - 1 / cols;
  const corners: Array<[number, number]> = [
    [u0, v1],
    [u1, v1],
    [u0, v0],
    [u1, v0],
  ];
  for (let i = 0; i < 4; i++) {
    uv.setXY(8 + i, corners[i][0], corners[i][1]);
  }
  uv.needsUpdate = true;
}

export class KeycapRig {
  public readonly group = new THREE.Group();
  private readonly keys = new Map<string, { mesh: THREE.Mesh; baseY: number; press: number; target: number }>();
  private readonly listeners: Array<[string, (e: KeyboardEvent) => void]> = [];

  constructor(root: THREE.Object3D, options: { shadows?: boolean } = {}) {
    const board = root.getObjectByName('keyboard_base');
    if (!board) return;

    const box = new THREE.Box3().setFromObject(board);
    if (box.isEmpty()) return;

    const innerW = (box.max.x - box.min.x) * 0.9;
    const innerD = (box.max.z - box.min.z) * 0.84;
    const unit = innerW / 15;
    const gap = unit * 0.07;
    const keyH = Math.min(unit * 0.42, 0.011);
    const topY = box.max.y + keyH / 2 - 0.0015;

    const atlas = buildLegendAtlas();
    const capMat = new THREE.MeshStandardMaterial({
      map: atlas.texture,
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.02,
    });

    const rowD = innerD / ROWS.length;
    const startX = box.getCenter(new THREE.Vector3()).x - innerW / 2;
    const startZ = box.min.z + (box.max.z - box.min.z) * 0.08;

    this.group.name = 'keycap_rig';
    this.group.position.set(0, 0, 0);

    ROWS.forEach((row, rowIndex) => {
      let cursor = 0;
      for (const spec of row) {
        const w = spec.u * unit - gap;
        const d = rowD - gap;
        const geo = new RoundedBoxGeometry(w, keyH, d, 2, Math.min(w, d) * 0.14);
        const cellIndex = atlas.cellOf(spec.label);
        if (cellIndex >= 0) paintTopFace(geo, cellIndex);
        const mesh = new THREE.Mesh(geo, capMat);
        mesh.position.set(
          startX + (cursor + spec.u / 2) * unit,
          topY,
          startZ + (rowIndex + 0.5) * rowD
        );
        mesh.castShadow = options.shadows ?? false;
        mesh.receiveShadow = options.shadows ?? false;
        this.group.add(mesh);
        this.keys.set(spec.code, { mesh, baseY: topY, press: 0, target: 0 });
        cursor += spec.u;
      }
    });

    // 键帽挂在模型根下，跟着桌子的变换走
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

  private setPressed(code: string, pressed: boolean): void {
    const key = this.keys.get(code);
    if (key) key.target = pressed ? 1 : 0;
  }

  public update(dt: number): void {
    const travel = 0.004;
    for (const key of this.keys.values()) {
      if (Math.abs(key.press - key.target) < 0.001 && key.press === key.target) continue;
      // 按下快、回弹慢，接近真实键程手感
      const speed = key.target > key.press ? dt * 34 : dt * 20;
      key.press = THREE.MathUtils.clamp(
        key.press + Math.sign(key.target - key.press) * Math.min(speed, Math.abs(key.target - key.press)),
        0,
        1
      );
      key.mesh.position.y = key.baseY - key.press * travel;
    }
  }

  public dispose(): void {
    for (const [type, fn] of this.listeners) {
      window.removeEventListener(type, fn as EventListener);
    }
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        (obj.material as THREE.Material).dispose();
      }
    });
    this.group.removeFromParent();
  }
}