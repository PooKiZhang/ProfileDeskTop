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