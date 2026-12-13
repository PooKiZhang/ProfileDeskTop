import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * 一体机「麦金塔」：照参考站 c-na.dev 的台机（1984 年紧凑型 Mac 那一代）程序化搭出来的。
 *
 * 参考模型的关键特征，逐条对齐：
 * - 比例：宽 24 / 高 34.6 / 深 28（真机 24.6×34.5×27.5），不是薄饼，侧看很厚；
 * - 侧影：正面垂直，顶面水平，顶后角斜切一刀；底部一圈比机身略宽的底座，前后都探出来一点；
 * - 正面：一整块略凸的前脸，屏幕是带倒角凹槽的方形开窗；左下角彩虹苹果，右中偏上软驱口（右边一个退盘缺口）；
 * - 顶面：左右两块抬起的凸台各刻一片散热栅，中间一道贯通到前缘的提手槽；
 * - 左侧下后方一片横向散热栅，底座前脸一排竖散热栅 + 一个小开关；
 * - 背面：顶部两块凸台带栅、中间小栅加螺丝，底部一排接口 + 电源座。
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

/** 整体尺寸：宽 34.5cm，高 48.8cm（含底座），深 39.1cm —— 严格按 1984 Macintosh M0001 的 24.4 : 34.5 : 27.7 比例 */
const W = 0.345;
const H = 0.495;
const D = 0.391;

/** 底座：脚下 6mm，底座高 34mm，机身从 40mm 起，顶面（凸台上沿）到 495mm */
const FOOT_H = 0.006;
const PLINTH_H = 0.034;
const BODY_BOTTOM = FOOT_H + PLINTH_H;
const BODY_TOP = 0.477;
const PAD_H = H - BODY_TOP;

/** 机身前后：正面比底座缩进一点，背面缩得更多，顶后角再斜切 */
const BODY_FRONT_Z = 0.166;
const BODY_BACK_Z = -0.174;
const BACK_CHAMFER = 0.045;
const BACK_CHAMFER_DEPTH = 0.03;

/** 屏幕（4:3）：占机身宽度 78%，中心偏上 */
const SCREEN_W = 0.271;
const SCREEN_H = 0.203;
const SCREEN_CY = 0.336;

const CASE_DARK = 0x201c17;

export function mountMacClassicFromGltf(
  parent: THREE.Object3D,
  gltfScene: THREE.Object3D,
  { x, deskY, frontZ, shadows = true }: MacClassicOptions
): MacClassicParts | null {
  const group = new THREE.Group();
  group.name = 'mac_classic';
  group.add(gltfScene);

  gltfScene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltfScene);
  const centerX = (box.min.x + box.max.x) / 2;
  const minY = box.min.y;
  const maxZ = box.max.z;

  // 对齐到桌面上方（脚底严丝合缝落在 deskY，正面前缘对齐 frontZ）
  gltfScene.position.x -= centerX;
  gltfScene.position.y -= minY;
  gltfScene.position.z -= maxZ;
  group.position.set(x, deskY, frontZ);
  parent.add(group);

  let screen: THREE.Mesh | null = null;
  let body: THREE.Mesh | null = null;
  let powerButton: THREE.Mesh | null = null;
  let powerLed: THREE.Mesh | null = null;
  let driveSlot: THREE.Mesh | null = null;

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.name === 'pc_slot_frame') {
      driveSlot = obj;
      obj.visible = false;
      obj.castShadow = false;
      obj.receiveShadow = false;
      return;
    }
    if (obj.name === 'crt_screen') screen = obj;
    else if (obj.name === 'mac_classic_body') body = obj;
    else if (obj.name === 'crt_power_btn') powerButton = obj;
    else if (obj.name === 'crt_power_led') powerLed = obj;

    obj.castShadow = shadows && obj.name !== 'crt_screen' && obj.name !== 'crt_power_led';
    obj.receiveShadow = shadows;
  });

  if (!screen || !body || !powerButton || !powerLed || !driveSlot) {
    group.removeFromParent();
    return null;
  }

  return {
    group,
    screen,
    body,
    powerButton,
    powerLed,
    driveSlot,
    dispose: () => {
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m?.dispose());
        }
      });
      group.removeFromParent();
    },
  };
}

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
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    geoms.push(g);
    return g;
  };

  // 米黄 ABS 外壳：主壳、前脸、栅缝深色、金属接口，够用
  const shellMat = new THREE.MeshStandardMaterial({ color: 0xdad0b8, roughness: 0.76, metalness: 0.02 });
  // 带开孔的前脸是挤出体，背面剔除会让下半块变暗，这里双面渲染
  const faceMat = new THREE.MeshStandardMaterial({
    color: 0xe0d7c1,
    roughness: 0.7,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: CASE_DARK, roughness: 0.8, metalness: 0.05 });
  const grooveMat = new THREE.MeshStandardMaterial({ color: 0x8d7f68, roughness: 0.85 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0xb9b2a2, roughness: 0.45, metalness: 0.35 });
  mats.push(shellMat, faceMat, darkMat, grooveMat, metalMat);

  // ———————————————————— 1. 底座 + 四只脚 ————————————————————
  const plinthGeo = track(new RoundedBoxGeometry(W, PLINTH_H, D, 3, 0.008));
  const plinth = new THREE.Mesh(plinthGeo, shellMat);
  plinth.position.y = FOOT_H + PLINTH_H / 2;
  plinth.castShadow = shadows;
  plinth.receiveShadow = shadows;
  group.add(plinth);

  const footGeo = track(new THREE.CylinderGeometry(0.013, 0.013, FOOT_H, 12));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const foot = new THREE.Mesh(footGeo, darkMat);
      foot.position.set(sx * (W / 2 - 0.035), FOOT_H / 2, sz * (D / 2 - 0.04));
      group.add(foot);
    }
  }

  // ———————————————————— 2. 机身：按侧影拉伸 ————————————————————
  // 侧影 (z, y)：正立面垂直 → 顶面水平 → 顶后角斜切 → 背面垂直 → 底面
  const profile = new THREE.Shape();
  profile.moveTo(BODY_FRONT_Z, BODY_BOTTOM);
  profile.lineTo(BODY_FRONT_Z, BODY_TOP);
  profile.lineTo(BODY_BACK_Z + BACK_CHAMFER_DEPTH, BODY_TOP);
  profile.lineTo(BODY_BACK_Z, BODY_TOP - BACK_CHAMFER);
  profile.lineTo(BODY_BACK_Z, BODY_BOTTOM);
  profile.closePath();

  const bodyGeo = track(
    new THREE.ExtrudeGeometry(profile, {
      depth: W - 0.007,
      bevelEnabled: true,
      bevelThickness: 0.0035,
      bevelSize: 0.0035,
      bevelSegments: 2,
      curveSegments: 6,
    })
  );
  const body = new THREE.Mesh(bodyGeo, shellMat);
  body.name = 'mac_classic_body';
  // 侧影的 x 轴转成世界 z 轴：绕 y 转 -90°，拉伸方向变成 -x，再挪半宽进来
  body.rotation.y = -Math.PI / 2;
  body.position.x = W / 2;
  body.castShadow = shadows;
  body.receiveShadow = shadows;
  group.add(body);

  // ———————————————————— 3. 前脸：一整块略凸的面板，屏幕位置是真开孔 ————————————————————
  const FASCIA_H = BODY_TOP - BODY_BOTTOM - 0.012;
  const FASCIA_CY = (BODY_BOTTOM + BODY_TOP) / 2;
  const FASCIA_W = W - 0.012;

  /** 屏幕开孔：外框圆角，往下是 1cm 深的洞 */
  const WELL_OPEN_W = SCREEN_W + 0.012;
  const WELL_OPEN_H = SCREEN_H + 0.012;

  const fasciaShape = roundedRect(FASCIA_W, FASCIA_H, 0.014);
  // 开孔是相对前脸局部坐标画的，必须补上它自己抬到 FASCIA_CY 的那段偏移
  fasciaShape.holes.push(roundedRectPath(WELL_OPEN_W, WELL_OPEN_H, 0.018, SCREEN_CY - FASCIA_CY));
  const fasciaGeo = track(
    new THREE.ExtrudeGeometry(fasciaShape, {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.0025,
      bevelSize: 0.0025,
      bevelSegments: 2,
      curveSegments: 6,
    })
  );
  const fascia = new THREE.Mesh(fasciaGeo, faceMat);
  fascia.position.set(0, FASCIA_CY, BODY_FRONT_Z - 0.001);
  fascia.castShadow = shadows;
  group.add(fascia);
  const FACIA_FRONT_Z = BODY_FRONT_Z - 0.001 + 0.014 + 0.0025;

  // 开孔外再压一圈斜面唇：从面板平面往里斜下去，形成真机的倒角凹槽
  const wellShape = roundedRect(WELL_OPEN_W + 0.024, WELL_OPEN_H + 0.024, 0.026);
  wellShape.holes.push(roundedRectPath(WELL_OPEN_W, WELL_OPEN_H, 0.018));
  const wellGeo = track(
    new THREE.ExtrudeGeometry(wellShape, {
      depth: 0.004,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.006,
      bevelSegments: 3,
      curveSegments: 6,
    })
  );
  const well = new THREE.Mesh(wellGeo, faceMat);
  well.position.set(0, SCREEN_CY, FACIA_FRONT_Z - 0.003);
  well.castShadow = shadows;
  group.add(well);

  // 洞底的黑色内腔（连同屏幕四周一圈暗边）；必须盖满整块开口，别让机身正面透出来
  const cavityGeo = track(new RoundedBoxGeometry(WELL_OPEN_W + 0.006, WELL_OPEN_H + 0.006, 0.02, 2, 0.016));
  const cavity = new THREE.Mesh(cavityGeo, darkMat);
  cavity.position.set(0, SCREEN_CY, BODY_FRONT_Z - 0.004);
  group.add(cavity);

  // 屏幕：微微鼓起的 CRT 玻璃，名字留给外部挂画布
  const screenGeo = track(new THREE.PlaneGeometry(SCREEN_W, SCREEN_H, 20, 20));
  const pos = screenGeo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i) / (SCREEN_W / 2);
    const py = pos.getY(i) / (SCREEN_H / 2);
    pos.setZ(i, (1 - px * px) * (1 - py * py) * 0.0035);
  }
  pos.needsUpdate = true;
  screenGeo.computeVertexNormals();
  // 外部会对 crt_screen 的 V 轴翻一次（给原 GLB 的曲面玻璃准备的），这里先预翻，两次抵消
  const screenUv = screenGeo.getAttribute('uv');
  for (let i = 0; i < screenUv.count; i++) screenUv.setY(i, 1 - screenUv.getY(i));
  screenUv.needsUpdate = true;

  const screenMat = new THREE.MeshStandardMaterial({ color: 0x0a1310, roughness: 0.2, metalness: 0.08 });
  mats.push(screenMat);
  const screen = new THREE.Mesh(screenGeo, screenMat);
  screen.name = 'crt_screen';
  // 屏幕要整个浮在机身正面之前，否则会被外壳的斜面切成一圈圆角
  screen.position.set(0, SCREEN_CY, BODY_FRONT_Z + 0.0075);
  group.add(screen);

  // ———————————————————— 4. 下巴：软驱口、退盘缺口、彩虹苹果、电源开关 ————————————————————
  const slotW = 0.086;
  const slotCY = 0.150;
  const slotX = 0.050;

  // 软驱口：面板上一条浅凹槽，槽里一道黑缝 + 右边一个方形退盘键
  const lipGeo = track(new RoundedBoxGeometry(slotW + 0.016, 0.0165, 0.003, 2, 0.0055));
  const lip = new THREE.Mesh(lipGeo, grooveMat);
  lip.position.set(slotX, slotCY, FACIA_FRONT_Z - 0.0006);
  group.add(lip);

  const slotHoleGeo = track(new RoundedBoxGeometry(slotW - 0.012, 0.0068, 0.004, 2, 0.003));
  const slotHole = new THREE.Mesh(slotHoleGeo, darkMat);
  slotHole.position.set(slotX - 0.005, slotCY, FACIA_FRONT_Z + 0.0004);
  group.add(slotHole);

  // 退盘键：缝右端一个小小的方形凸起（真机上是往下按的退盘钮）
  const ejectGeo = track(new RoundedBoxGeometry(0.008, 0.011, 0.0035, 2, 0.0015));
  const eject = new THREE.Mesh(ejectGeo, faceMat);
  eject.position.set(slotX + slotW / 2 - 0.004, slotCY, FACIA_FRONT_Z + 0.0012);
  group.add(eject);

  // 软驱口的锚点：透明薄片，名字沿用旧的，插盘动画还能找得到
  const driveAnchorGeo = track(new THREE.BoxGeometry(slotW + 0.02, 0.02, 0.002));
  const driveAnchorMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  mats.push(driveAnchorMat);
  const driveSlot = new THREE.Mesh(driveAnchorGeo, driveAnchorMat);
  driveSlot.name = 'pc_slot_frame';
  driveSlot.position.set(slotX, slotCY, FACIA_FRONT_Z + 0.002);
  group.add(driveSlot);

  // 彩虹苹果标
  const badgeGeo = track(new THREE.PlaneGeometry(0.03, 0.036));
  const badgeTex = makeRainbowApple();
  const badgeMat = new THREE.MeshStandardMaterial({ map: badgeTex, transparent: true, roughness: 0.55 });
  mats.push(badgeMat);
  const badge = new THREE.Mesh(badgeGeo, badgeMat);
  badge.position.set(-0.121, 0.064, FACIA_FRONT_Z + 0.0012);
  group.add(badge);

  // 电源开关：真机在底座前脸右侧，一个深色小方块，旁边一颗绿灯
  const powerGeo = track(new RoundedBoxGeometry(0.019, 0.013, 0.006, 2, 0.002));
  const powerButton = new THREE.Mesh(powerGeo, faceMat);
  powerButton.name = 'crt_power_btn';
  powerButton.position.set(0.104, FOOT_H + PLINTH_H / 2 + 0.001, D / 2 + 0.001);
  group.add(powerButton);

  const powerInsetGeo = track(new THREE.BoxGeometry(0.013, 0.008, 0.002));
  const powerInset = new THREE.Mesh(powerInsetGeo, darkMat);
  powerInset.position.set(0.104, FOOT_H + PLINTH_H / 2 + 0.001, D / 2 + 0.0035);
  group.add(powerInset);

  const ledGeo = track(new THREE.SphereGeometry(0.0034, 10, 8));
  const ledMat = new THREE.MeshStandardMaterial({
    color: 0x2a3a2a,
    emissive: new THREE.Color(0x46f08a),
    emissiveIntensity: 1.1,
    roughness: 0.3,
  });
  mats.push(ledMat);
  const powerLed = new THREE.Mesh(ledGeo, ledMat);
  powerLed.name = 'crt_power_led';
  powerLed.position.set(0.124, FOOT_H + PLINTH_H / 2 + 0.006, D / 2 + 0.002);
  group.add(powerLed);

  // ———————————————————— 5. 顶面：两侧凸台 + 中间提手槽 ————————————————————
  const PAD_W = 0.112;
  const PAD_D = 0.286;
  const PAD_CZ = -0.014;
  for (const sx of [-1, 1]) {
    const padGeo = track(new RoundedBoxGeometry(PAD_W, PAD_H + 0.02, PAD_D, 3, 0.012));
    const pad = new THREE.Mesh(padGeo, shellMat);
    pad.position.set(sx * (W / 2 - PAD_W / 2 - 0.008), BODY_TOP + PAD_H / 2 - 0.01, PAD_CZ);
    pad.castShadow = shadows;
    pad.receiveShadow = shadows;
    group.add(pad);

    // 凸台上的散热栅：凹进去一块深色底，再排一排细缝
    const grilleW = PAD_W - 0.028;
    const grilleD = PAD_D - 0.12;
    const padX = sx * (W / 2 - PAD_W / 2 - 0.008);
    const grilleGeo = track(new RoundedBoxGeometry(grilleW, 0.006, grilleD, 2, 0.004));
    const grille = new THREE.Mesh(grilleGeo, darkMat);
    grille.position.set(padX, H - 0.004, PAD_CZ - 0.012);
    group.add(grille);

    const slatGeo = track(new THREE.BoxGeometry(0.0035, 0.004, grilleD - 0.014));
    for (let i = 0; i < 11; i++) {
      const slat = new THREE.Mesh(slatGeo, grooveMat);
      slat.position.set(padX + (i - 5) * ((grilleW - 0.012) / 11), H - 0.0015, PAD_CZ - 0.012);
      group.add(slat);
    }
  }

  // 提手槽：两块凸台之间本身就是一道 18mm 的深槽，只需在前缘补一条暗缝
  const handleW = W - 2 * PAD_W - 0.016;
  const handleMouthGeo = track(new RoundedBoxGeometry(handleW - 0.01, 0.007, 0.008, 2, 0.003));
  const handleMouth = new THREE.Mesh(handleMouthGeo, darkMat);
  handleMouth.position.set(0, BODY_TOP + 0.001, BODY_FRONT_Z - 0.004);
  group.add(handleMouth);

  // ———————————————————— 6. 侧面与背面细节 ————————————————————
  // 左侧下后方：散热栅（只是浅浅凸起的横条，跟机身同色，不要整块贴片）
  const sideSlatGeo = track(new THREE.BoxGeometry(0.0035, 0.0032, 0.175));
  for (let row = 0; row < 5; row++) {
    const slat = new THREE.Mesh(sideSlatGeo, darkMat);
    slat.position.set(-W / 2 - 0.0006, 0.058 + row * 0.0102, -0.128);
    group.add(slat);
  }

  // 右侧靠后一小片
  for (let row = 0; row < 4; row++) {
    const slat = new THREE.Mesh(sideSlatGeo, darkMat);
    slat.scale.z = 0.52;
    slat.position.set(W / 2 + 0.0006, 0.062 + row * 0.0102, -0.166);
    group.add(slat);
  }

  // 底座前脸：一排竖散热栅
  const plinthSlatGeo = track(new THREE.BoxGeometry(0.0034, 0.015, 0.003));
  for (let i = 0; i < 16; i++) {
    const slat = new THREE.Mesh(plinthSlatGeo, darkMat);
    slat.position.set(-0.058 + i * 0.0074, FOOT_H + 0.017, D / 2 + 0.0005);
    group.add(slat);
  }

  // 背面：顶部中间凹槽带栅 + 两颗螺丝，底部接口排 + 电源座
  const backZ = BODY_BACK_Z - 0.001;
  const backGrilleGeo = track(new RoundedBoxGeometry(0.086, 0.05, 0.008, 2, 0.008));
  const backGrille = new THREE.Mesh(backGrilleGeo, grooveMat);
  backGrille.position.set(0, 0.442, backZ);
  group.add(backGrille);

  const backSlatGeo = track(new THREE.BoxGeometry(0.0026, 0.03, 0.003));
  for (let i = 0; i < 12; i++) {
    const slat = new THREE.Mesh(backSlatGeo, darkMat);
    slat.position.set(-0.03 + i * 0.0055, 0.442, backZ - 0.004);
    group.add(slat);
  }

  const screwGeo = track(new THREE.CylinderGeometry(0.0045, 0.0045, 0.003, 10));
  for (const sx of [-0.062, 0.062]) {
    const screw = new THREE.Mesh(screwGeo, darkMat);
    screw.rotation.x = Math.PI / 2;
    screw.position.set(sx, 0.452, backZ - 0.004);
    group.add(screw);
  }

  // 底部接口：ADB、两个串口、两个小圆口
  const adbGeo = track(new RoundedBoxGeometry(0.017, 0.013, 0.006, 2, 0.003));
  const adb = new THREE.Mesh(adbGeo, metalMat);
  adb.position.set(-0.086, 0.016, backZ - 0.002);
  group.add(adb);

  const dbShape = new THREE.Shape();
  dbShape.moveTo(-0.014, -0.006);
  dbShape.lineTo(0.014, -0.006);
  dbShape.lineTo(0.018, 0.006);
  dbShape.lineTo(-0.018, 0.006);
  dbShape.closePath();
  const dbGeo = track(new THREE.ExtrudeGeometry(dbShape, { depth: 0.005, bevelEnabled: false }));
  const dbHoleGeo = track(new THREE.BoxGeometry(0.026, 0.008, 0.002));
  for (const dx of [-0.03, 0.03]) {
    const port = new THREE.Mesh(dbGeo, metalMat);
    port.position.set(dx, 0.016, backZ - 0.005);
    group.add(port);
    const hole = new THREE.Mesh(dbHoleGeo, darkMat);
    hole.position.set(dx, 0.016, backZ - 0.005);
    group.add(hole);
  }

  const roundPortGeo = track(new THREE.CylinderGeometry(0.0055, 0.0055, 0.005, 10));
  for (const dx of [0.072, 0.09]) {
    const port = new THREE.Mesh(roundPortGeo, metalMat);
    port.rotation.x = Math.PI / 2;
    port.position.set(dx, 0.016, backZ - 0.003);
    group.add(port);
  }

  // 电源插座：右侧一块深色方座
  const socketGeo = track(new RoundedBoxGeometry(0.034, 0.026, 0.008, 2, 0.004));
  const socket = new THREE.Mesh(socketGeo, darkMat);
  socket.position.set(0.118, 0.086, backZ - 0.002);
  group.add(socket);

  return {
    group,
    screen,
    body,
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

/** 圆角矩形的采样点（逆时针，从右下角开始），cy 是整体在 y 方向的偏移 */
function roundedRectPoints(w: number, h: number, r: number, cy = 0, segs = 7): THREE.Vector2[] {
  const hw = w / 2;
  const hh = h / 2;
  const corners: [number, number, number][] = [
    [hw - r, -hh + r, -Math.PI / 2],
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, Math.PI / 2],
    [-hw + r, -hh + r, Math.PI],
  ];
  const pts: THREE.Vector2[] = [];
  for (const [cx, cyy, a0] of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + (i / segs) * (Math.PI / 2);
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cyy + Math.sin(a) * r + cy));
    }
  }
  return pts;
}

/** 圆角矩形 Shape（居中，宽高，圆角半径） */
function roundedRect(w: number, h: number, r: number): THREE.Shape {
  return new THREE.Shape(roundedRectPoints(w, h, r));
}

/** 同上，但当成挖洞用的 Path（点序反过来，顺时针） */
function roundedRectPath(w: number, h: number, r: number, cy = 0): THREE.Path {
  return new THREE.Path(roundedRectPoints(w, h, r, cy).reverse());
}

/** 彩虹苹果标：苹果轮廓 + 叶子 + 六色横条 */
function makeRainbowApple(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // 苹果本体：顶上凹一口、右边被咬掉一块
  const body = new Path2D();
  body.moveTo(128, 82);
  body.bezierCurveTo(106, 58, 58, 66, 50, 120);
  body.bezierCurveTo(42, 176, 84, 224, 128, 224);
  body.bezierCurveTo(172, 224, 214, 176, 206, 120);
  body.bezierCurveTo(198, 66, 150, 58, 128, 82);
  body.closePath();

  ctx.save();
  ctx.beginPath();
  ctx.clip(body, 'evenodd');

  const stripes = ['#61bb46', '#fdb827', '#f5821f', '#e03a3e', '#963d97', '#009ddc'];
  const top = 50;
  const bandH = 176 / stripes.length;
  stripes.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, top + i * bandH, size, bandH + 1.5);
  });

  // 咬痕：用 destination-out 从苹果上咬掉一块
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(232, 150, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 叶子
  const leaf = new Path2D();
  leaf.moveTo(130, 66);
  leaf.bezierCurveTo(146, 28, 182, 24, 194, 30);
  leaf.bezierCurveTo(188, 62, 156, 76, 130, 66);
  leaf.closePath();
  ctx.fillStyle = '#61bb46';
  ctx.fill(leaf);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}