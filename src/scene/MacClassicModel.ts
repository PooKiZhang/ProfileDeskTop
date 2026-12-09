import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * 一体机「麦金塔」：用几何体直接搭一台 1984 年风格的紧凑型 Mac。
 *
 * 为什么不用 Blender 重做：原 GLB 是单一模型 + 烘焙贴图，重导要重烘焙、重压缩、重接节点；
 * 而这台机器的造型本质就是"圆角方箱 + 内凹屏框 + 软驱口 + 顶部提手槽 + 侧面散热栅"，
 * 用 RoundedBoxGeometry 加起来不到一百行，改尺寸即时生效，屏幕管线也能直接复用。
 *
 * 尺寸取真机比例（宽 24.6cm、高 34.5cm、深 27.5cm），为了配合现有书桌与相机，
 * 整体等比放大到宽 36cm —— 屏幕仍是标准 4:3，只是比真机大一号。
 */

export interface MacClassicParts {
  group: THREE.Group;
  screen: THREE.Mesh;
  body: THREE.Mesh;
  powerButton: THREE.Mesh;
  powerLed: THREE.Mesh;
  driveSlot: THREE.Mesh;
  dispose: () => void;
}

interface MacClassicOptions {
  /** 机箱正面中心的 x */
  x: number;
  /** 桌面高度（机身底面所在 y） */
  deskY: number;
  /** 正面所在的 z（机身向 -z 延伸） */
  frontZ: number;
  shadows?: boolean;
}

const W = 0.36;
const H = 0.46;
const D = 0.31;
/** 下巴高度：屏幕以下那块留白，放软驱口和铭牌 */
const CHIN = 0.19;
const SCREEN_W = 0.3;
const SCREEN_H = 0.225;

export function buildMacClassic(
  parent: THREE.Object3D,
  { x, deskY, frontZ, shadows = true }: MacClassicOptions
): MacClassicParts {
  const group = new THREE.Group();
  group.name = 'mac_classic';
  group.position.set(x, deskY, frontZ - D / 2);
  parent.add(group);

  const geoms: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const shellMat = new THREE.MeshStandardMaterial({ color: 0xd9c9ac, roughness: 0.74, metalness: 0.02 });
  const faceMat = new THREE.MeshStandardMaterial({ color: 0xded0b4, roughness: 0.68, metalness: 0.02 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1d1a17, roughness: 0.85 });
  const grooveMat = new THREE.MeshStandardMaterial({ color: 0x9c8d75, roughness: 0.8 });
  mats.push(shellMat, faceMat, darkMat, grooveMat);

  const front = D / 2;
  const screenCY = CHIN + SCREEN_H / 2;

  // 1. 机身：一个大圆角箱，正面再叠一层薄面板做出"前脸微凸"的层次
  const shellGeo = new RoundedBoxGeometry(W, H, D, 5, 0.026);
  const shell = new THREE.Mesh(shellGeo, shellMat);
  shell.position.y = H / 2;
  shell.name = 'mac_body';
  shell.castShadow = shadows;
  shell.receiveShadow = shadows;
  group.add(shell);
  geoms.push(shellGeo);

  const faceGeo = new RoundedBoxGeometry(W - 0.022, H - 0.02, 0.016, 4, 0.016);
  const face = new THREE.Mesh(faceGeo, faceMat);
  face.position.set(0, H / 2, front - 0.006);
  face.castShadow = shadows;
  group.add(face);
  geoms.push(faceGeo);

  // 2. 屏幕：深色内凹框 + 略微鼓起的玻璃面
  const recessGeo = new RoundedBoxGeometry(SCREEN_W + 0.026, SCREEN_H + 0.026, 0.014, 4, 0.02);
  const recess = new THREE.Mesh(recessGeo, darkMat);
  recess.position.set(0, screenCY, front + 0.001);
  group.add(recess);
  geoms.push(recessGeo);

  const screenGeo = new THREE.PlaneGeometry(SCREEN_W, SCREEN_H, 18, 18);
  // 老 CRT 的玻璃是微微鼓出来的：按归一化坐标推一点点 z，不做复杂曲面也够像
  const pos = screenGeo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) / (SCREEN_W / 2);
    const py = pos.getY(i) / (SCREEN_H / 2);
    pos.setZ(i, (1 - px * px) * (1 - py * py) * 0.003);
  }
  pos.needsUpdate = true;
  screenGeo.computeVertexNormals();

  // DeskExperience 会对 crt_screen 的 V 轴做一次翻转（那是给原 GLB 曲面玻璃准备的）。
  // 这里先把 UV 预翻一次，两次抵消，贴图才是正的。
  const screenUv = screenGeo.getAttribute('uv');
  for (let i = 0; i < screenUv.count; i++) {
    screenUv.setY(i, 1 - screenUv.getY(i));
  }
  screenUv.needsUpdate = true;

  const screenMat = new THREE.MeshStandardMaterial({ color: 0x0a1310, roughness: 0.18, metalness: 0.1 });
  mats.push(screenMat);
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.position.set(0, screenCY, front + 0.012);
  screen.name = 'crt_screen';
  group.add(screen);
  geoms.push(screenGeo);

  // 3. 下巴：软驱口、亮度旋钮、彩虹铭牌、电源键
  const slotGeo = new RoundedBoxGeometry(0.08, 0.0105, 0.006, 3, 0.004);
  const driveSlot = new THREE.Mesh(slotGeo, darkMat);
  driveSlot.position.set(0.062, 0.118, front + 0.008);
  driveSlot.name = 'pc_slot_frame';
  group.add(driveSlot);
  geoms.push(slotGeo);

  const knobGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.009, 20);
  const knobMat = new THREE.MeshStandardMaterial({ color: 0xa1937b, roughness: 0.55, metalness: 0.15 });
  mats.push(knobMat);
  const knob = new THREE.Mesh(knobGeo, knobMat);
  knob.rotation.x = Math.PI / 2;
  knob.position.set(-0.118, 0.118, front + 0.008);
  group.add(knob);
  geoms.push(knobGeo);

  const badgeGeo = new THREE.PlaneGeometry(0.04, 0.033);
  const badgeTex = makeRainbowBadge();
  const badgeMat = new THREE.MeshStandardMaterial({ map: badgeTex, roughness: 0.6 });
  mats.push(badgeMat);
  const badge = new THREE.Mesh(badgeGeo, badgeMat);
  badge.position.set(-0.128, 0.052, front + 0.006);
  group.add(badge);
  geoms.push(badgeGeo);

  const powerGeo = new RoundedBoxGeometry(0.024, 0.014, 0.007, 3, 0.004);
  const powerButton = new THREE.Mesh(powerGeo, faceMat);
  powerButton.position.set(0.078, 0.046, front + 0.008);
  powerButton.name = 'crt_power_btn';
  group.add(powerButton);
  geoms.push(powerGeo);

  const ledGeo = new THREE.SphereGeometry(0.0042, 12, 10);
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x2a3a2a,
    emissive: new THREE.Color(0x46f08a),
    emissiveIntensity: 1.1,
    roughness: 0.3,
  });
  mats.push(ledMat);
  const powerLed = new THREE.Mesh(ledGeo, ledMat);
  powerLed.position.set(0.114, 0.046, front + 0.006);
  powerLed.name = 'crt_power_led';
  group.add(powerLed);
  geoms.push(ledGeo);

  // 4. 顶部提手凹槽：真机就是掀开顶盖这里搬机器的
  const handleGeo = new RoundedBoxGeometry(0.2, 0.02, 0.058, 3, 0.009);
  const handle = new THREE.Mesh(handleGeo, grooveMat);
  handle.position.set(0, H - 0.004, -0.01);
  group.add(handle);
  geoms.push(handleGeo);

  // 5. 两侧散热栅：薄薄一片陷进侧壁里，远看就是几道暗线
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 7; i++) {
      const ventGeo = new THREE.BoxGeometry(0.004, 0.0055, 0.072);
      const vent = new THREE.Mesh(ventGeo, grooveMat);
      vent.position.set(side * (W / 2 - 0.002), 0.115 + i * 0.0135, -0.088);
      group.add(vent);
      geoms.push(ventGeo);
    }
  }

  return {
    group,
    screen,
    body: shell,
    powerButton,
    powerLed,
    driveSlot,
    dispose: () => {
      geoms.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      badgeTex.dispose();
      group.removeFromParent();
    },
  };
}

/** 左下角那块小彩虹铭牌：六道横条纹，不画商标字形，只保留年代感 */
function makeRainbowBadge(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ded0b4';
  ctx.fillRect(0, 0, 128, 112);

  const stripes = ['#61bb46', '#fdb827', '#f5821f', '#e03a3e', '#963d97', '#009ddc'];
  const top = 8;
  const height = 14;
  const gap = 3;
  stripes.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(10, top + i * (height + gap), 108, height);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}