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

/** 每个字符单独出一张小贴图，靠缓存复用同字的材质（比图集省心：UV 永远是 0~1） */
const legendCache = new Map<string, THREE.MeshBasicMaterial>();

function legendMaterial(label: string): THREE.MeshBasicMaterial {
  const cached = legendCache.get(label);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#e4dbc6';
  ctx.fillRect(0, 0, 64, 64);
  // 四周压一圈很浅的暗边，假装键帽顶面是微凹的，远看就不会是一块纯色平板
  const edge = ctx.createLinearGradient(0, 0, 0, 64);
  edge.addColorStop(0, 'rgba(90,78,60,0.18)');
  edge.addColorStop(0.28, 'rgba(90,78,60,0)');
  edge.addColorStop(0.78, 'rgba(90,78,60,0)');
  edge.addColorStop(1, 'rgba(90,78,60,0.22)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = 'rgba(120,106,84,0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, 62, 62);
  ctx.fillStyle = '#4a4034';
  const size = label.length > 1 ? 18 : 30;
  ctx.font = `600 ${size}px "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 32, 32);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    // 贴片只比键帽高零点几毫米，靠深度偏移避开和键帽顶面的 z-fighting
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
    depthWrite: false,
  });
  legendCache.set(label, material);
  return material;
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

    // 原模型的键盘是一整块带贴图的网格，键帽画在贴图上、位置也和真布局对不上，
    // 叠一层新键帽只会露出"第二层"。这里索性把整只键盘换成程序化的：外壳 + 键床 + 实体键帽。
    board.visible = false;

    // 模型里键盘不只是 keyboard_base：每一颗键帽都是独立网格（Cube010…），只藏底板会露出"第二层"。
    // 这里把落在键盘包围盒里的所有网格一起隐藏，再由本类整只重建。
    const cull = box.clone().expandByScalar(0.004);
    const hidden: THREE.Object3D[] = [];
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
      const box3 = new THREE.Box3().setFromObject(obj);
      if (box3.isEmpty()) return;
      if (cull.containsBox(box3)) {
        obj.visible = false;
        hidden.push(obj);
      }
    });

    const shadows = options.shadows ?? false;
    const caseW = box.max.x - box.min.x;
    const caseD = box.max.z - box.min.z;
    const caseH = 0.024;
    const center = box.getCenter(new THREE.Vector3());

    const caseMat = new THREE.MeshStandardMaterial({ color: 0xd9c9ac, roughness: 0.8, metalness: 0.02 });
    const shell = new THREE.Mesh(new RoundedBoxGeometry(caseW, caseH, caseD, 3, Math.min(caseW, caseD) * 0.055), caseMat);
    shell.position.set(center.x, box.min.y + caseH / 2, center.z);
    shell.castShadow = shadows;
    shell.receiveShadow = shadows;

    this.group.name = 'keycap_rig';
    this.group.add(shell);

    const innerW = caseW * 0.92;
    const innerD = caseD * 0.8;
    const unit = innerW / 15;
    const gap = unit * 0.08;
    const keyH = 0.0075;
    const plateH = 0.003;
    const plateY = box.min.y + caseH - plateH;
    const plateCenterZ = center.z - caseD * 0.03;

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(innerW + gap * 2, plateH, innerD + gap * 2),
      caseMat
    );
    plate.position.set(center.x, plateY + plateH / 2, plateCenterZ);
    plate.receiveShadow = shadows;
    this.group.add(plate);

    const capMat = new THREE.MeshStandardMaterial({ color: 0xe4dbc6, roughness: 0.74, metalness: 0.02 });

    const topY = plateY + plateH + keyH / 2;
    const rowD = innerD / ROWS.length;
    const startX = center.x - innerW / 2;
    const startZ = plateCenterZ - innerD / 2;

    ROWS.forEach((row, rowIndex) => {
      let cursor = 0;
      for (const spec of row) {
        const w = spec.u * unit - gap;
        const d = rowD - gap;
        // 键帽直接用盒子：BoxGeometry 每个面的 UV 都是 0~1，印字面天然对齐，不会再串位
        const geo = new THREE.BoxGeometry(w, keyH, d);
        const px = startX + (cursor + spec.u / 2) * unit;
        const pz = startZ + (rowIndex + 0.5) * rowD;
        const mats: THREE.Material[] = spec.label
          ? [capMat, capMat, legendMaterial(spec.label), capMat, capMat, capMat]
          : [capMat, capMat, capMat, capMat, capMat, capMat];
        const mesh = new THREE.Mesh(geo, mats);
        mesh.position.set(px, topY, pz);
        mesh.castShadow = shadows;
        mesh.receiveShadow = shadows;
        this.group.add(mesh);

        this.keys.set(spec.code, { mesh, baseY: topY, press: 0, target: 0 });
        cursor += spec.u;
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