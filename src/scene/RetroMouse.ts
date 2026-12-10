import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 桌面鼠标：整只程序化重做，造型照 1984 年麦金塔配的那只 M0100 来。
 *
 * 原 GLB 里的鼠标只是一颗圆角胶囊——没有按键、没有线缆、没有棱角，和参考项目那只
 * 方方正正、顶面斜下去、前面一颗深色按键、还拖着一根线的鼠标完全对不上，所以整只换掉：
 *   楔形机身（靠人一端高、线缆一端低）+ 俯视圆角 + 机身腰线
 *   + 前端一颗深色按键（四周留一圈暗缝）+ 顶面刻印的苹果标
 *   + 从前端引到主机右侧面的一根线。
 *
 * 定位跟着原鼠标的包围盒走：脚落在桌面上，中心沿用原来的中心，只把它朝主机方向
 * 转过去一些——线缆要指向主机才自然。线缆的落点按主机包围盒算，中途绕开笔筒。
 */

/** 机身宽（沿 x）、长（沿 z） */
const BODY_W = 0.064;
const BODY_L = 0.118;
/** 靠人一端（掌托）的高度、线缆一端的高度：顶面是个斜面 */
const BODY_REAR_H = 0.026;
const BODY_FRONT_H = 0.016;
/** 棱边圆角、俯视四角的圆角 */
const EDGE_R = 0.0042;
const FOOT_R = 0.009;
/** 机身腰线离桌面的高度 */
const SEAM_Y = 0.0042;
/** 按键：宽、长、距前端、凸起高度、圆角 */
const BUTTON_W = BODY_W - 0.016;
const BUTTON_L = 0.026;
const BUTTON_FRONT = 0.007;
const BUTTON_H = 0.0011;
const BUTTON_R = 0.0022;
/** 线缆半径、线缆出口离桌面的高度 */
const CABLE_R = 0.0021;
const EXIT_Y = 0.011;
/** 整只鼠标绕 y 轴转的角度：让线缆那一端指向主机 */
const YAW = 0.55;
/** 苹果标边长 */
const LOGO_SIZE = 0.016;

const BODY_COLOR = 0xcdb28b;
const BUTTON_COLOR = 0xa38d62;
const GAP_COLOR = 0x3a2f22;
const SEAM_COLOR = 0x54452f;
const CABLE_COLOR = 0xe2d5b8;

/** 圆角矩形（中心在原点，画在形状的 xy 平面里） */
function roundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hd = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hd - r);
  shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hd);
  shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hd + r);
  shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** 一块贴在顶面上的薄板：挤出方向翻成 +y，形状的 +y 对应 -z（机身前端） */
function plateGeometry(w: number, d: number, r: number, h: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, r), {
    depth: h,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** 机身腰线：一圈比机身略大的深色细环，贴在机身上像一道分模线 */
function seamGeometry(): THREE.BufferGeometry {
  const outer = roundedRectShape(BODY_W + 0.0006, BODY_L + 0.0006, FOOT_R + 0.0003);
  const inner = roundedRectShape(BODY_W - 0.004, BODY_L - 0.004, Math.max(0.001, FOOT_R - 0.002));
  outer.holes.push(new THREE.Path(inner.getPoints(6)));
  const geo = new THREE.ExtrudeGeometry(outer, { depth: 0.0004, bevelEnabled: false, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * 楔形机身：圆角盒子的顶面高度按前后位置线性变化（前端低、后端高），底面贴桌面；
 * 俯视的四个角再压成圆角——比棱边圆角大一圈，轮廓才像真鼠标而不是一块肥皂。
 */
function bodyGeometry(): THREE.BufferGeometry {
  const geo = new RoundedBoxGeometry(BODY_W, BODY_REAR_H, BODY_L, 6, EDGE_R);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const hw = BODY_W / 2;
  const hl = BODY_L / 2;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let z = pos.getZ(i);
    const up = (pos.getY(i) + BODY_REAR_H / 2) / BODY_REAR_H; // 0 = 底面，1 = 顶面

    // 角上的方形区域映射到四分之一圆（保持半径不变）
    const dx = Math.abs(x) - (hw - FOOT_R);
    const dz = Math.abs(z) - (hl - FOOT_R);
    if (dx > 0 && dz > 0) {
      const u = Math.min(1, dx / FOOT_R);
      const v = Math.min(1, dz / FOOT_R);
      const u2 = u * Math.sqrt(Math.max(0, 1 - (v * v) / 2));
      const v2 = v * Math.sqrt(Math.max(0, 1 - (u * u) / 2));
      x = Math.sign(x) * (hw - FOOT_R + u2 * FOOT_R);
      z = Math.sign(z) * (hl - FOOT_R + v2 * FOOT_R);
    }

    const t = (z + hl) / BODY_L; // 0 = 线缆一端，1 = 掌托一端
    pos.setXYZ(i, x, up * (BODY_FRONT_H + (BODY_REAR_H - BODY_FRONT_H) * t), z);
  }
  pos.needsUpdate = true;
  // 圆角盒是拆开的三角形，直接重算法线会变成一片片平面；按夹角合并才平滑
  return toCreasedNormals(geo, Math.PI / 3);
}

/** 机身表面的细颗粒：给高光一点破碎感，远看不会是一块塑料 */
function grainTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = 112 + Math.floor(Math.random() * 48);
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(9, 13);
  return texture;
}

/** 顶面刻印的苹果标：一圈细细的凹线，右侧被咬一口 */
function logoTexture(): THREE.CanvasTexture {
  const s = 256;
  const canvas = document.createElement('canvas');
  canvas.width = s;
  canvas.height = s;
  const ctx = canvas.getContext('2d')!;
  ctx.strokeStyle = 'rgba(52,38,22,0.72)';
  ctx.lineWidth = 8;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const body = new Path2D();
  body.moveTo(128, 98);
  body.bezierCurveTo(150, 70, 210, 76, 212, 132);
  body.bezierCurveTo(214, 180, 186, 226, 160, 226);
  body.bezierCurveTo(146, 226, 140, 218, 128, 218);
  body.bezierCurveTo(116, 218, 110, 226, 96, 226);
  body.bezierCurveTo(70, 226, 42, 180, 44, 132);
  body.bezierCurveTo(46, 76, 106, 70, 128, 98);
  body.closePath();

  // 先描出完整轮廓，再把咬口那一块擦掉，最后补上咬口的内弧
  ctx.stroke(body);
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(216, 146, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  ctx.save();
  ctx.clip(body);
  ctx.beginPath();
  ctx.arc(216, 146, 30, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 叶子
  ctx.beginPath();
  ctx.moveTo(130, 82);
  ctx.bezierCurveTo(132, 54, 152, 40, 172, 38);
  ctx.bezierCurveTo(170, 62, 152, 78, 130, 82);
  ctx.closePath();
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class RetroMouse {
  public readonly group = new THREE.Group();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly hidden: THREE.Object3D[] = [];

  constructor(
    anchor: { x: number; z: number; deskY: number; macBox: THREE.Box3 | null },
    options: { shadows?: boolean } = {}
  ) {
    const shadows = options.shadows ?? true;
    const { x: cx, z: cz, deskY } = anchor;
    this.group.name = 'retro_mouse_rig';
    this.group.position.set(cx, deskY, cz);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: BODY_COLOR,
      roughness: 0.46,
      metalness: 0,
      bumpMap: grainTexture(),
      bumpScale: 0.6,
    });
    const buttonMat = new THREE.MeshStandardMaterial({ color: BUTTON_COLOR, roughness: 0.6, metalness: 0 });
    const gapMat = new THREE.MeshStandardMaterial({ color: GAP_COLOR, roughness: 0.9, metalness: 0 });
    const cableMat = new THREE.MeshStandardMaterial({ color: CABLE_COLOR, roughness: 0.55, metalness: 0 });
    const logoTex = logoTexture();
    const logoMat = new THREE.MeshBasicMaterial({
      map: logoTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.disposables.push(bodyMat, buttonMat, gapMat, cableMat, logoTex, logoMat);
    if (bodyMat.bumpMap) this.disposables.push(bodyMat.bumpMap);

    // —— 机身（绕 y 轴转一点，线缆一端指向主机）——
    const body = new THREE.Group();
    body.name = 'retro_mouse_body';
    body.rotation.y = YAW;
    this.group.add(body);

    const shellGeo = bodyGeometry();
    this.disposables.push(shellGeo);
    const shell = new THREE.Mesh(shellGeo, bodyMat);
    shell.name = 'retro_mouse_shell';
    shell.castShadow = shadows;
    shell.receiveShadow = shadows;
    body.add(shell);

    const seamGeo = seamGeometry();
    this.disposables.push(seamGeo);
    const seamMat = new THREE.MeshStandardMaterial({ color: SEAM_COLOR, roughness: 0.85, metalness: 0 });
    this.disposables.push(seamMat);
    const seam = new THREE.Mesh(seamGeo, seamMat);
    seam.position.y = SEAM_Y;
    body.add(seam);

    // —— 顶面：按键和苹果标都挂在斜面上，跟着斜面一起转 ——
    const slope = Math.atan2(BODY_REAR_H - BODY_FRONT_H, BODY_L);
    const top = new THREE.Group();
    top.position.y = (BODY_FRONT_H + BODY_REAR_H) / 2;
    top.rotation.x = -slope;
    body.add(top);

    const buttonZ = -BODY_L / 2 + BUTTON_FRONT + BUTTON_L / 2;
    const gapGeo = plateGeometry(BUTTON_W + 0.001, BUTTON_L + 0.001, BUTTON_R + 0.0005, 0.0005);
    const buttonGeo = plateGeometry(BUTTON_W, BUTTON_L, BUTTON_R, BUTTON_H);
    const logoGeo = new THREE.PlaneGeometry(LOGO_SIZE, LOGO_SIZE);
    this.disposables.push(gapGeo, buttonGeo, logoGeo);

    const gap = new THREE.Mesh(gapGeo, gapMat);
    gap.position.set(0, 0, buttonZ);
    top.add(gap);

    const button = new THREE.Mesh(buttonGeo, buttonMat);
    button.name = 'retro_mouse_button';
    button.position.set(0, 0.0003, buttonZ);
    // 按键只有 1mm 高，自己投影会把顶面压暗一截（看起来比实际颜色黑），所以只收不投
    button.receiveShadow = shadows;
    top.add(button);

    const logo = new THREE.Mesh(logoGeo, logoMat);
    logo.rotation.x = -Math.PI / 2; // 放平，贴图的"上"指向线缆一端
    logo.position.set(0, 0.0004, 0.008);
    top.add(logo);

    // —— 线缆：从前端出线口引到主机右侧面 ——
    const front = new THREE.Vector3(-Math.sin(YAW), 0, -Math.cos(YAW));
    const exit = new THREE.Vector3(cx, deskY + EXIT_Y, cz).addScaledVector(front, BODY_L / 2 + 0.008);

    // 出线口那截护套：比线粗一点，套在机身上
    const bootGeo = new THREE.CylinderGeometry(0.0034, 0.0026, 0.012, 12);
    this.disposables.push(bootGeo);
    const boot = new THREE.Mesh(bootGeo, bodyMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(0, EXIT_Y, -BODY_L / 2 - 0.004);
    boot.castShadow = shadows;
    body.add(boot);

    const mac = anchor.macBox;
    const macX = mac ? mac.max.x : cx - 0.18;
    const macZ = mac ? mac.max.z : cz - 0.15;
    const lying = deskY + CABLE_R;
    const points = [
      exit,
      exit.clone().addScaledVector(front, 0.024).setY(deskY + 0.0098),
      // 拐向主机、落到桌面；再从笔筒左前角绕过去，钻进键盘背后与主机正面之间的空隙
      new THREE.Vector3(cx - 0.06, deskY + 0.003, cz - 0.095),
      new THREE.Vector3(cx - 0.105, lying, cz - 0.11),
      new THREE.Vector3(cx - 0.145, lying, cz - 0.145),
      new THREE.Vector3(macX + 0.012, lying, macZ - 0.04),
      // 末端扎进主机右侧面，被机身挡住
      new THREE.Vector3(macX - 0.03, deskY + 0.01, macZ - 0.09),
    ].map((p) => p.sub(this.group.position));

    const cableGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.5),
      120,
      CABLE_R,
      10,
      false
    );
    this.disposables.push(cableGeo);
    const cable = new THREE.Mesh(cableGeo, cableMat);
    cable.name = 'retro_mouse_cable';
    cable.castShadow = shadows;
    cable.receiveShadow = shadows;
    this.group.add(cable);
  }

  /** 把原模型里的鼠标藏起来（销毁时再放回去） */
  public hideOriginal(node: THREE.Object3D): void {
    node.visible = false;
    this.hidden.push(node);
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    for (const node of this.hidden) node.visible = true;
    this.group.removeFromParent();
  }
}

/**
 * 用程序化鼠标替换原模型里的那颗胶囊。
 * 找不到原鼠标就静默跳过——装饰不该让场景挂掉。
 */
export function addRetroMouse(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows?: boolean } = {}
): RetroMouse | null {
  const old = root.getObjectByName('retro_mouse');
  if (!old) return null;

  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(old);
  if (box.isEmpty()) return null;

  const desk = root.getObjectByName('desk_top');
  const deskY = desk ? new THREE.Box3().setFromObject(desk).max.y : box.min.y;
  const mac = root.getObjectByName('mac_body');
  const macBox = mac ? new THREE.Box3().setFromObject(mac) : null;

  const mouse = new RetroMouse(
    { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, deskY, macBox },
    options
  );
  mouse.hideOriginal(old);
  scene.add(mouse.group);
  return mouse;
}
