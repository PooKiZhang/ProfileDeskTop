import * as THREE from 'three';

/**
 * 桌面静物装饰：一摞随手放的书。
 *
 * 模型文件里没有书本网格，这里用基础几何体现搭——书就是"两块硬壳 + 一叠纸 + 书脊"，
 * 距离远时读者只会看到轮廓和颜色，所以不贴字、不做布纹，只把尺寸、错位角度和哑光质感做对。
 * 位置不写死坐标，而是以 desk_top 的世界包围盒右下角为锚点，这样以后改模型或改机位都不用重新量数。
 */

interface BookSpec {
  /** 宽（沿 x）、厚（沿 y，立起来时的书脊高度）、深（沿 z） */
  width: number;
  thickness: number;
  depth: number;
  /** 封面颜色 */
  color: number;
  /** 纸叠颜色，略微不同的米黄更像旧书 */
  paper: number;
  /** 水平旋转（弧度） */
  yaw: number;
  /** 相对整摞的水平偏移 */
  offsetX: number;
  offsetZ: number;
}

const BOOKS: BookSpec[] = [
  { width: 0.215, thickness: 0.032, depth: 0.152, color: 0x2f4238, paper: 0xe4d9c1, yaw: 0.06, offsetX: 0, offsetZ: 0 },
  { width: 0.198, thickness: 0.024, depth: 0.138, color: 0x8a4a37, paper: 0xe8ddc6, yaw: -0.09, offsetX: 0.008, offsetZ: -0.006 },
  { width: 0.226, thickness: 0.041, depth: 0.158, color: 0xb9a98c, paper: 0xe2d7bf, yaw: 0.14, offsetX: -0.006, offsetZ: 0.007 },
];

function makeBook(spec: BookSpec, shadows: boolean): THREE.Group {
  const group = new THREE.Group();
  const { width: w, thickness: t, depth: d } = spec;

  const coverMat = new THREE.MeshStandardMaterial({
    color: spec.color,
    roughness: 0.82,
    metalness: 0.02,
  });
  const paperMat = new THREE.MeshStandardMaterial({
    color: spec.paper,
    roughness: 0.95,
    metalness: 0,
  });

  // 纸叠：比硬壳略小一圈，从侧面看会露出一道浅色的书口
  const pages = new THREE.Mesh(new THREE.BoxGeometry(w - 0.005, t - 0.004, d - 0.005), paperMat);
  pages.position.set(0.0025, 0, 0);
  group.add(pages);

  // 上下硬壳
  for (const sign of [1, -1]) {
    const board = new THREE.Mesh(new THREE.BoxGeometry(w, 0.0022, d), coverMat);
    board.position.y = sign * (t / 2 - 0.0011);
    group.add(board);
  }

  // 书脊：包在装订侧（-x），比纸叠高一点点，形成那道理所当然的凸起
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.0035, t + 0.0012, d), coverMat);
  spine.position.x = -w / 2 + 0.0015;
  group.add(spine);

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = shadows;
      obj.receiveShadow = shadows;
    }
  });

  return group;
}

/**
 * 把书本摆到桌面右前侧的空地上（当前机位那一块是空的，正好压住画面右下角）。
 * 找不到 desk_top 就静默跳过——装饰不该让场景挂掉。
 */
export function addDeskBooks(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows?: boolean } = {}
): THREE.Group | null {
  const desk = root.getObjectByName('desk_top');
  if (!desk) return null;

  root.updateMatrixWorld(true);
  const deskBox = new THREE.Box3().setFromObject(desk);
  if (deskBox.isEmpty()) return null;

  const shadows = options.shadows ?? true;
  const pile = new THREE.Group();
  pile.name = 'decor_books';

  // 桌面右前角留出内边距，避免书悬在桌沿外
  const anchorX = deskBox.max.x - 0.27;
  const anchorZ = deskBox.max.z - 0.12;
  const topY = deskBox.max.y;

  let cursorY = topY;
  for (const spec of BOOKS) {
    const book = makeBook(spec, shadows);
    book.rotation.y = spec.yaw;
    book.position.set(anchorX + spec.offsetX, cursorY + spec.thickness / 2, anchorZ + spec.offsetZ);
    cursorY += spec.thickness;
    pile.add(book);
  }

  scene.add(pile);
  return pile;
}
/**
 * 桌面笔筒：一只铁皮笔筒 + 插着的铅笔和笔，点击后整只晃动一下。
 *
 * 晃动的做法是"底座为轴的弹簧"：点击时给一个初始角速度，之后靠阻尼把角度收回去，
 * 所以不需要动画曲线，按快慢完全由物理参数决定，看起来像被人碰了一下。
 */
export class PenHolder {
  public readonly group = new THREE.Group();
  public readonly hit: THREE.Mesh;

  private angleZ = 0;
  private velZ = 0;
  private angleX = 0;
  private velX = 0;

  private readonly disposeables: Array<THREE.BufferGeometry | THREE.Material> = [];

  constructor(shadows: boolean) {
    const cupMat = new THREE.MeshStandardMaterial({ color: 0x6d7a6a, roughness: 0.55, metalness: 0.35 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x8d9a86, roughness: 0.4, metalness: 0.5 });
    this.disposeables.push(cupMat, rimMat);

    const cupGeo = new THREE.CylinderGeometry(0.031, 0.027, 0.088, 28, 1, true);
    const cup = new THREE.Mesh(cupGeo, cupMat);
    cup.position.y = 0.044;
    cup.castShadow = shadows;
    cup.receiveShadow = shadows;
    cup.name = 'decor_pen_holder';
    this.group.add(cup);
    this.disposeables.push(cupGeo);
    this.hit = cup;

    const bottomGeo = new THREE.CylinderGeometry(0.027, 0.027, 0.008, 28);
    const bottom = new THREE.Mesh(bottomGeo, cupMat);
    bottom.position.y = 0.004;
    this.group.add(bottom);
    this.disposeables.push(bottomGeo);

    const rimGeo = new THREE.TorusGeometry(0.031, 0.002, 10, 32);
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.088;
    this.group.add(rim);
    this.disposeables.push(rimGeo);

    // 笔：铅笔 + 三支笔，长度和倾角都不一样，堆着才像真的用过。
    // 每支笔自成一个小组，笔尖挂在组内顶部，倾斜时不会和笔杆脱开。
    const sticks: Array<{ color: number; radius: number; length: number; tilt: [number, number]; offset: [number, number]; tip?: number }> = [
      { color: 0xc8a45c, radius: 0.0034, length: 0.16, tilt: [0.16, 0.1], offset: [-0.009, 0.004], tip: 0x2a2622 },
      { color: 0x2f2f33, radius: 0.003, length: 0.175, tilt: [-0.12, 0.16], offset: [0.008, -0.007] },
      { color: 0x7a2f2a, radius: 0.0036, length: 0.14, tilt: [0.05, -0.19], offset: [-0.004, -0.01] },
      { color: 0x33506b, radius: 0.0026, length: 0.19, tilt: [-0.2, -0.06], offset: [0.011, 0.009] },
    ];

    sticks.forEach((s) => {
      const pen = new THREE.Group();
      const geo = new THREE.CylinderGeometry(s.radius, s.radius * 0.94, s.length, 8);
      const mat = new THREE.MeshStandardMaterial({ color: s.color, roughness: 0.6, metalness: 0.1 });
      const shaft = new THREE.Mesh(geo, mat);
      shaft.castShadow = shadows;
      pen.add(shaft);
      this.disposeables.push(geo, mat);

      if (s.tip) {
        const tipGeo = new THREE.ConeGeometry(s.radius, s.radius * 3.4, 8);
        const tipMat = new THREE.MeshStandardMaterial({ color: s.tip, roughness: 0.75 });
        const tipMesh = new THREE.Mesh(tipGeo, tipMat);
        tipMesh.position.y = s.length / 2 + s.radius * 1.6;
        pen.add(tipMesh);
        this.disposeables.push(tipGeo, tipMat);
      }

      pen.position.set(s.offset[0], 0.062 + s.length * 0.42, s.offset[1]);
      pen.rotation.set(s.tilt[0], 0, s.tilt[1]);
      this.group.add(pen);
    });
  }

  /** 被点一下：给一个角速度，让它自己晃回来 */
  public shake(): void {
    this.velZ += 3.2;
    this.velX += 1.1;
  }

  public update(dt: number): void {
    // 弹簧 + 阻尼：k=90 决定晃得快不快，c=5.5 决定几下停住
    const k = 90;
    const c = 5.5;
    this.velZ += (-k * this.angleZ - c * this.velZ) * dt;
    this.velX += (-k * this.angleX - c * this.velX) * dt;
    this.angleZ += this.velZ * dt;
    this.angleX += this.velX * dt;
    this.group.rotation.z = this.angleZ;
    this.group.rotation.x = this.angleX;
  }

  public dispose(): void {
    this.disposeables.forEach((d) => d.dispose());
  }
}

export function addPenHolder(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows?: boolean } = {}
): PenHolder | null {
  const desk = root.getObjectByName('desk_top');
  if (!desk) return null;

  const box = new THREE.Box3().setFromObject(desk);
  const holder = new PenHolder(options.shadows ?? true);
  holder.group.position.y = box.max.y;
  holder.group.position.x = box.max.x - 0.78;
  holder.group.position.z = box.max.z - 0.30;
  holder.group.rotation.y = -0.5;
  scene.add(holder.group);
  return holder;
}
