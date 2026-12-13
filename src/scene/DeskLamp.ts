import * as THREE from 'three';

export interface DeskLampHandle {
  group: THREE.Group;
  interactiveMeshes: THREE.Object3D[];
  dispose: () => void;
}

/**
 * 经典宜家 FORSÅ 风格黑色半圆工作台灯：
 * - 哑光黑金属圆底座 + 实体开关钮
 * - 双杆弹簧折叠臂 + 金属关节旋钮 + 黑色编织软线
 * - 半圆球形黑色灯罩（内壁哑光暖白反光）+ 灯头连接颈 + 经典小拨杆
 * - 罩内磨砂暖光灯泡（命名为 lamp_bulb，供 LightingController 自动绑定聚光与开关）
 */
export function replaceDeskLamp(
  root: THREE.Object3D,
  options: { shadows: boolean }
): DeskLampHandle {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  root.updateMatrixWorld(true);
  const oldBase = root.getObjectByName('lamp_base');
  const deskTop = root.getObjectByName('desk_top');

  const baseBox = oldBase ? new THREE.Box3().setFromObject(oldBase) : null;
  const deskBox = deskTop ? new THREE.Box3().setFromObject(deskTop) : null;

  const baseX = baseBox ? (baseBox.min.x + baseBox.max.x) * 0.5 : -1.04;
  const baseZ = baseBox ? (baseBox.min.z + baseBox.max.z) * 0.5 : -0.98;
  const deskY = deskBox ? deskBox.max.y : 0.76;

  // 隐藏旧台灯网格并改名，避免按名字查到旧 lamp_bulb / lamp_head
  ['lamp_head', 'lamp_head.001', 'lamp_head001', 'lamp_bulb', 'lamp_base', 'lamp_switch'].forEach((name) => {
    const node = root.getObjectByName(name);
    if (!node) return;
    node.name = `${name}_old`;
    node.visible = false;
  });

  const blackMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x1b1d21,
      roughness: 0.36,
      metalness: 0.48,
    })
  );
  const darkCollarMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x121316,
      roughness: 0.52,
      metalness: 0.32,
    })
  );
  const chromeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xc8ccd2,
      roughness: 0.22,
      metalness: 0.88,
    })
  );
  const innerWhiteMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf7f1e3,
      roughness: 0.75,
      metalness: 0.02,
      side: THREE.BackSide,
    })
  );
  const cordMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x16171a,
      roughness: 0.72,
      metalness: 0.05,
    })
  );
  const bulbMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xfff8e6,
      emissive: new THREE.Color(0xffc778),
      emissiveIntensity: 3.4,
      roughness: 0.25,
      metalness: 0.0,
    })
  );

  const group = new THREE.Group();
  group.name = 'desk_lamp_forsa';
  group.position.set(baseX, deskY, baseZ);
  // 朝向桌面前右方（照亮简历档案袋与键盘左侧）
  group.rotation.y = -0.32;

  const interactiveMeshes: THREE.Object3D[] = [];
  const registerHit = (mesh: THREE.Mesh, name: string) => {
    mesh.name = name;
    mesh.castShadow = options.shadows;
    mesh.receiveShadow = options.shadows;
    interactiveMeshes.push(mesh);
    return mesh;
  };

  // 1. 圆形加重底座（带圆润倒角）
  const baseProfile = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.088, 0.0),
    new THREE.Vector2(0.088, 0.015),
    new THREE.Vector2(0.083, 0.023),
    new THREE.Vector2(0.072, 0.026),
    new THREE.Vector2(0.0, 0.026),
  ];
  const baseGeo = track(new THREE.LatheGeometry(baseProfile, 48));
  const baseMesh = registerHit(new THREE.Mesh(baseGeo, blackMat), 'lamp_base');
  group.add(baseMesh);

  // 底座上的按压开关按钮
  const swGeo = track(new THREE.CylinderGeometry(0.0085, 0.0095, 0.012, 20));
  const swMesh = registerHit(new THREE.Mesh(swGeo, chromeMat), 'lamp_switch');
  swMesh.position.set(0.044, 0.029, 0.036);
  group.add(swMesh);

  // 底座立柱转轴
  const stemGeo = track(new THREE.CylinderGeometry(0.011, 0.013, 0.044, 24));
  const stemMesh = new THREE.Mesh(stemGeo, blackMat);
  stemMesh.position.set(-0.022, 0.046, 0);
  stemMesh.castShadow = options.shadows;
  group.add(stemMesh);

  // 工具函数：在两点之间生成细金属杆
  const addRod = (a: THREE.Vector3, b: THREE.Vector3, radius: number, mat: THREE.Material, name?: string) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const geo = track(new THREE.CylinderGeometry(radius, radius, len, 12));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.castShadow = options.shadows;
    if (name) {
      mesh.name = name;
      interactiveMeshes.push(mesh);
    }
    group.add(mesh);
    return mesh;
  };

  // 关节节点坐标（本地坐标系：+X 向右朝向电脑/桌面，+Y 向上）
  const pBase = new THREE.Vector3(-0.022, 0.068, 0);
  const pElbow = new THREE.Vector3(-0.145, 0.295, 0);
  const pWrist = new THREE.Vector3(0.028, 0.448, 0);

  // 2. 下段双杆折叠臂 + 两侧拉簧
  for (const dz of [-0.011, 0.011]) {
    addRod(
      pBase.clone().add(new THREE.Vector3(0, 0, dz)),
      pElbow.clone().add(new THREE.Vector3(0, 0, dz)),
      0.0042,
      blackMat,
      'lamp_head_arm_l'
    );
    // 并行辅助细杆
    addRod(
      pBase.clone().add(new THREE.Vector3(-0.018, 0.004, dz * 0.7)),
      pElbow.clone().add(new THREE.Vector3(-0.018, 0.004, dz * 0.7)),
      0.0026,
      blackMat
    );
    // 弹簧段（镀铬金属质感）
    const sA = pBase.clone().lerp(pElbow, 0.14).add(new THREE.Vector3(-0.009, 0.002, dz * 1.15));
    const sB = pBase.clone().lerp(pElbow, 0.52).add(new THREE.Vector3(-0.009, 0.002, dz * 1.15));
    addRod(sA, sB, 0.0048, chromeMat);
  }

  // 3. 上段双杆折叠臂 + 拉簧
  for (const dz of [-0.0095, 0.0095]) {
    addRod(
      pElbow.clone().add(new THREE.Vector3(0, 0, dz)),
      pWrist.clone().add(new THREE.Vector3(0, 0, dz)),
      0.0038,
      blackMat,
      'lamp_head_arm_u'
    );
    const sA = pElbow.clone().lerp(pWrist, 0.15).add(new THREE.Vector3(0, -0.014, dz * 1.1));
    const sB = pElbow.clone().lerp(pWrist, 0.56).add(new THREE.Vector3(0, -0.014, dz * 1.1));
    addRod(sA, sB, 0.0044, chromeMat);
  }

  // 肘关节 & 腕关节镀铬旋钮
  const knobGeo = track(new THREE.CylinderGeometry(0.011, 0.011, 0.032, 20));
  knobGeo.rotateX(Math.PI / 2);
  for (const pt of [pBase, pElbow, pWrist]) {
    const knob = new THREE.Mesh(knobGeo, chromeMat);
    knob.position.copy(pt);
    knob.castShadow = options.shadows;
    group.add(knob);
  }

  // 腕部上方小弯曲黑线（参考图标志性细节）
  const cordCurve = new THREE.CatmullRomCurve3([
    pWrist.clone().add(new THREE.Vector3(-0.016, 0.002, 0)),
    pWrist.clone().add(new THREE.Vector3(0.004, 0.048, 0)),
    pWrist.clone().add(new THREE.Vector3(0.036, 0.032, 0)),
    pWrist.clone().add(new THREE.Vector3(0.052, 0.004, 0)),
  ]);
  const cordGeo = track(new THREE.TubeGeometry(cordCurve, 18, 0.0026, 8, false));
  const cordMesh = new THREE.Mesh(cordGeo, cordMat);
  group.add(cordMesh);

  // 4. 经典宜家半圆球形灯头组件（挂在腕关节前方，灯罩底口自然水平并微微抬头）
  const headGroup = new THREE.Group();
  headGroup.name = 'lamp_head_pivot';
  headGroup.position.copy(pWrist).add(new THREE.Vector3(0.098, -0.008, 0));
  // 绕 Z 轴轻度逆时针抬头（+0.12 rad ≈ +7°），露出一点罩内暖光并自然照亮下方与右前方桌面
  headGroup.rotation.z = 0.12;
  group.add(headGroup);

  // 4a. 灯头后侧连接颈 + 黑色紧固环 + 支架叉
  const neckGroup = new THREE.Group();
  neckGroup.position.set(-0.074, 0.032, 0);
  neckGroup.rotation.z = 0.22;
  headGroup.add(neckGroup);

  const socketGeo = track(new THREE.CylinderGeometry(0.021, 0.024, 0.048, 28));
  socketGeo.rotateZ(Math.PI / 2);
  const socketMesh = registerHit(new THREE.Mesh(socketGeo, blackMat), 'lamp_head_neck');
  neckGroup.add(socketMesh);

  const collarGeo = track(new THREE.CylinderGeometry(0.0245, 0.0245, 0.016, 28));
  collarGeo.rotateZ(Math.PI / 2);
  const collarMesh = new THREE.Mesh(collarGeo, darkCollarMat);
  collarMesh.position.x = -0.006;
  neckGroup.add(collarMesh);

  // 连接腕关节到灯头颈部的短金属叉臂
  const yokeGeo = track(new THREE.BoxGeometry(0.044, 0.008, 0.028));
  const yokeMesh = new THREE.Mesh(yokeGeo, chromeMat);
  yokeMesh.position.set(-0.036, 0, 0);
  neckGroup.add(yokeMesh);

  // 4b. 半圆球形黑色灯罩（从下往上排列轮廓点，确保 LatheGeometry 外表面法线朝外！）
  const domeR = 0.084;
  const skirtH = 0.022;
  const domePts: THREE.Vector2[] = [];
  // 底部轻微内卷收边 -> 垂直裙边
  domePts.push(new THREE.Vector2(domeR - 0.003, -skirtH - 0.002));
  domePts.push(new THREE.Vector2(domeR, -skirtH));
  // 平滑半球弧面（phi 从 PI/2 升到 0，y 从 0 升到 domeR）
  const arcSteps = 24;
  for (let i = arcSteps; i >= 0; i -= 1) {
    const phi = (i / arcSteps) * (Math.PI / 2);
    domePts.push(new THREE.Vector2(Math.sin(phi) * domeR, Math.cos(phi) * domeR));
  }

  const outerDomeGeo = track(new THREE.LatheGeometry(domePts, 48));
  const outerDomeMesh = registerHit(new THREE.Mesh(outerDomeGeo, blackMat), 'lamp_head');
  outerDomeMesh.position.y = 0.012;
  headGroup.add(outerDomeMesh);

  // 灯罩内壁（略缩 2.5mm，暖白反光面朝内）
  const innerPts = domePts.map((pt) => new THREE.Vector2(Math.max(0, pt.x - 0.0025), pt.y - 0.001));
  const innerDomeGeo = track(new THREE.LatheGeometry(innerPts, 40));
  const innerDomeMesh = new THREE.Mesh(innerDomeGeo, innerWhiteMat);
  innerDomeMesh.position.y = 0.012;
  headGroup.add(innerDomeMesh);

  // 4c. 经典灯罩后下方的细长小调节拨杆 + 末端金属圆珠（参考图标志性细节）
  const handleLen = 0.082;
  const handleGeo = track(new THREE.CylinderGeometry(0.0019, 0.0019, handleLen, 10));
  const handleMesh = new THREE.Mesh(handleGeo, chromeMat);
  handleMesh.position.set(-domeR + 0.004, -skirtH - handleLen * 0.42, 0);
  handleMesh.rotation.z = -0.18;
  handleMesh.castShadow = options.shadows;
  headGroup.add(handleMesh);

  const tipGeo = track(new THREE.SphereGeometry(0.0046, 14, 14));
  const tipMesh = new THREE.Mesh(tipGeo, chromeMat);
  tipMesh.position.set(-domeR - 0.003, -skirtH - handleLen * 0.84, 0);
  headGroup.add(tipMesh);

  // 4d. 罩内暖光磨砂灯泡（下半球网格，使 LightingController 按法线解算出的聚光方向精准沿着灯罩开口向下！）
  const bulbGeo = track(new THREE.SphereGeometry(0.032, 24, 16, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.52));
  const bulbMesh = new THREE.Mesh(bulbGeo, bulbMat);
  bulbMesh.name = 'lamp_bulb';
  bulbMesh.position.set(0, 0.032, 0);
  interactiveMeshes.push(bulbMesh);
  headGroup.add(bulbMesh);

  root.add(group);
  group.updateMatrixWorld(true);

  return {
    group,
    interactiveMeshes,
    dispose() {
      group.removeFromParent();
      disposables.forEach((d) => d.dispose());
    },
  };
}
