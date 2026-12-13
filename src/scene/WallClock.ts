import * as THREE from 'three';

export interface WallClockHandle {
  group: THREE.Group;
  /** 按秒更新红色秒针；仅在秒数跳变时返回 true，以便按需渲染（不拉高 CPU/风扇） */
  update: (elapsedSeconds: number) => boolean;
  dispose: () => void;
}

const CLOCK_RADIUS = 0.16; // 32cm 直径
const CLOCK_DEPTH = 0.044;

function createDialTexture(): THREE.CanvasTexture {
  const size = 1024;
  const cx = size / 2;
  const cy = size / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // 哑光白表盘底色 + 边缘微弱内阴影（还原玻璃罩下真实表盘质感）
  const bgGrad = ctx.createRadialGradient(cx, cy, size * 0.12, cx, cy, size * 0.5);
  bgGrad.addColorStop(0, '#f7f6f2');
  bgGrad.addColorStop(0.84, '#efeee9');
  bgGrad.addColorStop(1, '#d8d7d2');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, size);

  // 经典铁路轨道式外圈刻度（双同心圆 + 60 格刻度，5 分钟加粗）
  const outerR = size * 0.458;
  const innerR = size * 0.422;

  ctx.strokeStyle = '#18191b';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 60; i += 1) {
    const angle = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const isHour = i % 5 === 0;
    const r0 = isHour ? innerR - 4 : innerR;
    const r1 = outerR;
    ctx.strokeStyle = '#151618';
    ctx.lineWidth = isHour ? 7.5 : 2.6;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
    ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
    ctx.stroke();
  }

  // 粗体几何无衬线数字 1–12（对齐参考图）
  const numR = size * 0.335;
  ctx.fillStyle = '#141517';
  ctx.font = '800 84px "SF Pro Display", "Helvetica Neue", "Arial", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let h = 1; h <= 12; h += 1) {
    const angle = (h / 12) * Math.PI * 2 - Math.PI / 2;
    const nx = cx + Math.cos(angle) * numR;
    const ny = cy + Math.sin(angle) * numR + 3;
    ctx.fillText(String(h), nx, ny);
  }

  // 6 点上方小字 quartz
  ctx.fillStyle = '#3a3d42';
  ctx.font = '500 26px "Helvetica Neue", "Arial", sans-serif';
  ctx.fillText('quartz', cx, cy + size * 0.195);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 在左侧墙面挂一只 32cm 银色金属圆框石英挂钟：
 * - 时针与分针固定在 9:21
 * - 红色秒针每秒钟滴答走一格，持续转圈
 */
export function addWallClock(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows: boolean }
): WallClockHandle {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  root.updateMatrixWorld(true);
  const leftWall = root.getObjectByName('wall_side_left');
  const turntable = root.getObjectByName('cd_record_player_root');

  const wallBox = leftWall ? new THREE.Box3().setFromObject(leftWall) : null;
  const ttBox = turntable ? new THREE.Box3().setFromObject(turntable) : null;

  const wallInnerX = wallBox ? wallBox.max.x : -2.04;
  const clockZ = ttBox ? (ttBox.min.z + ttBox.max.z) * 0.5 + 0.06 : -0.82;
  const clockY = 1.54;

  const group = new THREE.Group();
  group.name = 'wall_clock';
  // 本地 +Z 朝向房间内部（+X）
  group.position.set(wallInnerX + 0.002, clockY, clockZ);
  group.rotation.y = Math.PI / 2;

  // 1. 银色拉丝/镀铬圆弧金属外框（LatheGeometry 围绕 Y 轴旋转后转到 +Z 朝前）
  const rimProfile = [
    new THREE.Vector2(CLOCK_RADIUS * 0.94, 0),
    new THREE.Vector2(CLOCK_RADIUS, 0.004),
    new THREE.Vector2(CLOCK_RADIUS + 0.002, CLOCK_DEPTH * 0.68),
    new THREE.Vector2(CLOCK_RADIUS - 0.002, CLOCK_DEPTH * 0.92),
    new THREE.Vector2(CLOCK_RADIUS - 0.011, CLOCK_DEPTH),
    new THREE.Vector2(CLOCK_RADIUS - 0.015, CLOCK_DEPTH - 0.006),
    new THREE.Vector2(CLOCK_RADIUS - 0.015, CLOCK_DEPTH * 0.42),
  ];
  const rimGeo = track(new THREE.LatheGeometry(rimProfile, 64));
  rimGeo.rotateX(Math.PI / 2);
  const rimMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd4d7dc,
      metalness: 0.86,
      roughness: 0.24,
    })
  );
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.castShadow = options.shadows;
  rimMesh.receiveShadow = options.shadows;
  group.add(rimMesh);

  // 2. 背面封闭底壳
  const backGeo = track(new THREE.CylinderGeometry(CLOCK_RADIUS * 0.95, CLOCK_RADIUS * 0.95, 0.008, 48));
  backGeo.rotateX(Math.PI / 2);
  const backMat = track(new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: 0.72, metalness: 0.1 }));
  const backMesh = new THREE.Mesh(backGeo, backMat);
  backMesh.position.z = 0.004;
  backMesh.castShadow = options.shadows;
  group.add(backMesh);

  // 3. 表盘外圈黑色细内框
  const innerRingGeo = track(new THREE.RingGeometry(CLOCK_RADIUS - 0.018, CLOCK_RADIUS - 0.013, 64));
  const innerRingMat = track(new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.45, metalness: 0.1 }));
  const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
  innerRing.position.z = CLOCK_DEPTH * 0.56;
  group.add(innerRing);

  // 4. 白色表盘面
  const dialTex = track(createDialTexture());
  const dialGeo = track(new THREE.CircleGeometry(CLOCK_RADIUS - 0.014, 64));
  const dialMat = track(
    new THREE.MeshStandardMaterial({
      map: dialTex,
      roughness: 0.65,
      metalness: 0.02,
    })
  );
  const dialMesh = new THREE.Mesh(dialGeo, dialMat);
  dialMesh.position.z = CLOCK_DEPTH * 0.54;
  dialMesh.receiveShadow = options.shadows;
  group.add(dialMesh);

  const handBaseZ = CLOCK_DEPTH * 0.54;
  const blackHandMat = track(new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.42, metalness: 0.18 }));
  const redHandMat = track(new THREE.MeshStandardMaterial({ color: 0xd92626, roughness: 0.35, metalness: 0.12 }));

  // 5. 时针（固定在 9:21 -> 9 + 21/60 = 9.35 小时）
  const hourPivot = new THREE.Group();
  hourPivot.position.z = handBaseZ + 0.0032;
  const hourLen = CLOCK_RADIUS * 0.49;
  const hourTail = CLOCK_RADIUS * 0.12;
  const hourGeo = track(new THREE.BoxGeometry(0.0082, hourLen + hourTail, 0.0018));
  hourGeo.translate(0, (hourLen - hourTail) / 2, 0);
  const hourMesh = new THREE.Mesh(hourGeo, blackHandMat);
  hourPivot.add(hourMesh);
  hourPivot.rotation.z = -((9 + 21 / 60) / 12) * Math.PI * 2;
  group.add(hourPivot);

  // 6. 分针（固定在 21 分）
  const minPivot = new THREE.Group();
  minPivot.position.z = handBaseZ + 0.0058;
  const minLen = CLOCK_RADIUS * 0.72;
  const minTail = CLOCK_RADIUS * 0.15;
  const minGeo = track(new THREE.BoxGeometry(0.006, minLen + minTail, 0.0016));
  minGeo.translate(0, (minLen - minTail) / 2, 0);
  const minMesh = new THREE.Mesh(minGeo, blackHandMat);
  minPivot.add(minMesh);
  minPivot.rotation.z = -(21 / 60) * Math.PI * 2;
  group.add(minPivot);

  // 7. 红色秒针（持续顺时针转圈）
  const secPivot = new THREE.Group();
  secPivot.position.z = handBaseZ + 0.0086;
  const secLen = CLOCK_RADIUS * 0.80;
  const secTail = CLOCK_RADIUS * 0.21;
  const secGeo = track(new THREE.BoxGeometry(0.0024, secLen + secTail, 0.0014));
  secGeo.translate(0, (secLen - secTail) / 2, 0);
  const secMesh = new THREE.Mesh(secGeo, redHandMat);
  secPivot.add(secMesh);

  // 秒针中心红帽 + 尾部小圆点
  const capGeo = track(new THREE.CylinderGeometry(0.0055, 0.0055, 0.0036, 20));
  capGeo.rotateX(Math.PI / 2);
  const capMesh = new THREE.Mesh(capGeo, redHandMat);
  secPivot.add(capMesh);

  const tailDotGeo = track(new THREE.CylinderGeometry(0.0042, 0.0042, 0.0016, 16));
  tailDotGeo.rotateX(Math.PI / 2);
  const tailDot = new THREE.Mesh(tailDotGeo, redHandMat);
  tailDot.position.y = -secTail + 0.004;
  secPivot.add(tailDot);
  group.add(secPivot);

  // 8. 微微凸起的透明玻璃表镜
  const glassGeo = track(new THREE.CircleGeometry(CLOCK_RADIUS - 0.013, 64));
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.13,
      roughness: 0.06,
      metalness: 0.08,
      reflectivity: 0.85,
      depthWrite: false,
    })
  );
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.position.z = CLOCK_DEPTH - 0.003;
  group.add(glassMesh);

  scene.add(group);

  let lastSec = -1;
  const startOffsetSec = new Date().getSeconds();

  const update = (elapsedSeconds: number): boolean => {
    const curSec = Math.floor(elapsedSeconds + startOffsetSec) % 60;
    if (curSec === lastSec) return false;
    lastSec = curSec;
    secPivot.rotation.z = -(curSec / 60) * Math.PI * 2;
    return true;
  };
  update(0);

  return {
    group,
    update,
    dispose() {
      group.removeFromParent();
      disposables.forEach((d) => d.dispose());
    },
  };
}
