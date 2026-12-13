import * as THREE from 'three';
import { getProjects } from '../config/catalog';
import { type ProjectItem } from '../config/projects';
import { loadImage } from '../config/art';
import { paintFloppyFace } from '../config/floppyArt';
import type { InteractiveTargetMeta } from '../config/siteConfig';

export type FloppyPhase = 'idle' | 'ejecting' | 'inserting' | 'reading' | 'loaded';

interface DiskRig {
  project: ProjectItem;
  group: THREE.Group;
  diskMesh: THREE.Mesh;
  hitMesh: THREE.Mesh;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  stage2HoverQuat: THREE.Quaternion;
  showcaseQuat: THREE.Quaternion;
  badgeSprite: THREE.Sprite;
  badgeMat: THREE.SpriteMaterial;
  /** 第二阶段（软盘盒特写）单张软盘悬停抽出进度 0..1 */
  hover: number;
  /** Site 列表悬停项目时软盘升空展示进度 0..1 */
  showcase: number;
}

export interface FloppyDeckEvents {
  onPhaseChange?: (phase: FloppyPhase, project: ProjectItem | null) => void;
  onLoaded?: (project: ProjectItem) => void;
  onEjected?: () => void;
}

/** 竖立 3.5 寸软盘标准尺寸：宽 90mm × 高 94mm × 厚 3.4mm */
const DISK_W = 0.09;
const DISK_H = 0.094;
const DISK_T = 0.0034;

/** 收纳盒卡槽中心距（14mm）与底部托板高度；盒体斜转约 -47° 并带轻微后仰倾角，让前后每一张软盘都从左到右清晰错开外露，方便逐张悬停点选 */
const SLOT_PITCH = 0.014;
const BASE_H = 0.0065;
const HOLDER_YAW = -0.82;
const DISK_REST_LEAN = -0.05;

/** 第二阶段（Zoom in 特写）悬停单张软盘：高浮升空 124mm 并向前倾斜转正，完整亮出封面与像素气泡框（对齐 c-na.dev Solsta / Maileroo 效果） */
const STAGE2_HOVER_LIFT = 0.124;
/** Site 抽屉悬停项目卡片：整张软盘从橙色收纳盒上方升出 112mm 完整亮出盘面 */
const SHOWCASE_LIFT = 0.112;

/**
 * 分格软盘收纳盒 + 两段式软盘作品驱动器：
 * - 外观：橙色复古分格软盘收纳盒（左侧弧形护板 + 右侧圆头卡槽齿），所有 3.5 寸黑色软盘竖直插在槽位内，顶部露出成排银色金属滑盖。
 * - 第一阶段（桌面全景）：整个收纳盒与软盘作为一个整体拾取（action = 'floppy_box'），悬停不触发单盘弹起，点击后镜头推近进入第二阶段特写。
 * - 第二阶段（软盘盒特写）：悬停某张软盘时该盘从卡槽平滑上移抽出并浮现像素铭牌，点击后飞入麦金塔软驱口读取作品。
 */
export class FloppyDeckController {
  private readonly rigs = new Map<string, DiskRig>();
  private readonly meshToProject = new Map<THREE.Object3D, ProjectItem>();
  private readonly holderObjects = new Set<THREE.Object3D>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly reducedMotion: boolean;
  private readonly events: FloppyDeckEvents;

  private holderGroup: THREE.Group | null = null;
  private boxHitMesh: THREE.Mesh | null = null;
  private holderWorldCenter = new THREE.Vector3();
  private surfaceY = 0.75;

  private slotApproachPos = new THREE.Vector3();
  private slotInsertedPos = new THREE.Vector3();
  private slotQuat = new THREE.Quaternion();

  private phase: FloppyPhase = 'idle';
  private activeProjectId: string | null = null;
  private queuedProjectId: string | null = null;
  private hoveredProjectId: string | null = null;
  private showcaseHover = false;

  private animatingRig: DiskRig | null = null;
  private animType: 'insert' | 'eject' | null = null;
  private animElapsed = 0;
  private animDuration = 0.85;
  private readingTimer = 0;

  constructor(events: FloppyDeckEvents = {}) {
    this.events = events;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  public bindSceneObjects(root: THREE.Object3D): THREE.Object3D[] {
    const interactiveMeshes: THREE.Object3D[] = [];
    const allProjects = getProjects();
    const realProjects = allProjects.filter((p) => !p.isPlaceholder);
    const activeProjects = (realProjects.length > 0 ? realProjects : allProjects).slice(0, 5);

    root.updateMatrixWorld(true);
    const desk = root.getObjectByName('desk_top');
    const deskBox = desk ? new THREE.Box3().setFromObject(desk) : new THREE.Box3();

    // 隐藏旧版平铺磁带网格，并取其桌面落点摆放橙色软盘收纳盒
    const tapeBox = new THREE.Box3();
    const legacyTapeNames = ['project_tape_1', 'project_tape_2', 'project_tape_3'];
    const legacyLabelNames = ['project_tape_label_1', 'project_tape_label_2', 'project_tape_label_3'];
    for (const name of legacyTapeNames) {
      const body = root.getObjectByName(name);
      if (body) {
        tapeBox.union(new THREE.Box3().setFromObject(body));
        body.visible = false;
      }
    }
    for (const name of legacyLabelNames) {
      const label = root.getObjectByName(name);
      if (label) label.visible = false;
    }
    for (const project of allProjects) {
      const body = root.getObjectByName(project.tapeMeshName);
      if (body) {
        tapeBox.union(new THREE.Box3().setFromObject(body));
        body.visible = false;
      }
      const label = root.getObjectByName(project.labelMeshName);
      if (label) label.visible = false;
    }

    const rawCenter = tapeBox.isEmpty()
      ? new THREE.Vector3(-0.08, 0.76, -0.78)
      : tapeBox.getCenter(new THREE.Vector3());
    const surfaceY = deskBox.isEmpty() ? rawCenter.y : deskBox.max.y;
    this.surfaceY = surfaceY;

    // 橙色收纳盒固定 5 个卡槽，有几个软盘项目就放几张真实软盘（不再塞入多余空白装饰盘）
    const slotCount = 5;
    const parent = desk?.parent ?? root;

    const holderCenter = new THREE.Vector3(rawCenter.x + 0.012, surfaceY, rawCenter.z + 0.008);
    this.holderWorldCenter.copy(holderCenter);

    const { holderGroup, boxHitMesh, slotLocalZ } = this.buildOrangeHolder(slotCount);
    holderGroup.position.copy(holderCenter);
    holderGroup.rotation.y = HOLDER_YAW;
    holderGroup.updateMatrixWorld(true);
    parent.add(holderGroup);

    this.holderGroup = holderGroup;
    this.boxHitMesh = boxHitMesh;
    holderGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) this.holderObjects.add(obj);
    });
    interactiveMeshes.push(boxHitMesh);

    const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), HOLDER_YAW);
    const leanQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), DISK_REST_LEAN);
    const homeQuat = yawQuat.clone().multiply(leanQuat);
    // 第二阶段悬停与 Site 抽屉展示：把斜插在盒里的软盘转回正对镜头，并带 ~16° 逆时针复古俏皮倾角（参考 Solsta / Maileroo）
    const stage2WorldQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.04, -0.14, 0.28, 'YXZ'));
    const showcaseWorldQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.04, -0.18, 0.24, 'YXZ'));

    for (let slotIdx = 0; slotIdx < slotCount; slotIdx += 1) {
      const project = activeProjects[slotIdx] ?? null;
      const localPos = new THREE.Vector3(0, BASE_H + DISK_H / 2 + 0.0005, slotLocalZ(slotIdx));
      const worldPos = localPos.clone().applyMatrix4(holderGroup.matrixWorld);

      if (!project) continue;

      const group = new THREE.Group();
      group.name = `floppy_rig_${project.id}`;
      const diskMesh = this.createDisk(project);
      diskMesh.name = project.tapeMeshName;
      group.add(diskMesh);
      group.position.copy(worldPos);
      group.quaternion.copy(homeQuat);
      parent.add(group);

      // 关键：槽位拾取体固定在橙色收纳盒原位（不跟着浮空的软盘跑），这样软盘高浮升空 12cm 时光标留在卡槽上绝不会闪烁抖动
      const hitGeo = new THREE.BoxGeometry(DISK_W + 0.004, DISK_H + 0.008, SLOT_PITCH * 0.94);
      const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
      const hitMesh = new THREE.Mesh(hitGeo, hitMat);
      hitMesh.name = `floppy_slot_hit_${project.id}`;
      hitMesh.position.copy(worldPos);
      hitMesh.quaternion.copy(homeQuat);
      parent.add(hitMesh);
      this.disposables.push(hitGeo, hitMat);

      const { sprite: badgeSprite, mat: badgeMat } = this.createBadgeSprite(project);
      badgeSprite.position.set(worldPos.x, worldPos.y + DISK_H / 2 + 0.03, worldPos.z);
      badgeSprite.visible = false;
      parent.add(badgeSprite);

      this.rigs.set(project.id, {
        project,
        group,
        diskMesh,
        hitMesh,
        homePos: worldPos.clone(),
        homeQuat: homeQuat.clone(),
        stage2HoverQuat: stage2WorldQuat.clone(),
        showcaseQuat: showcaseWorldQuat.clone(),
        badgeSprite,
        badgeMat,
        hover: 0,
        showcase: 0,
      });

      this.meshToProject.set(diskMesh, project);
      this.meshToProject.set(hitMesh, project);
      interactiveMeshes.push(hitMesh, diskMesh);
    }

    this.bindSlot(root);
    return interactiveMeshes;
  }

  /**
   * 构建橙色 3D 打印质感分格软盘收纳盒（对齐 c-na.dev 参考图：左侧圆弧侧护板 + 后挡板 + 右侧成排圆头卡槽分隔齿）
   */
  private buildOrangeHolder(slotCount: number): {
    holderGroup: THREE.Group;
    boxHitMesh: THREE.Mesh;
    slotLocalZ: (index: number) => number;
  } {
    const holderGroup = new THREE.Group();
    holderGroup.name = 'floppy_holder_group';

    const orangeMat = new THREE.MeshStandardMaterial({
      color: 0xdc5a12,
      roughness: 0.52,
      metalness: 0.04,
    });
    const orangeDarkMat = new THREE.MeshStandardMaterial({
      color: 0xb8470c,
      roughness: 0.62,
      metalness: 0.03,
    });
    this.disposables.push(orangeMat, orangeDarkMat);

    const totalSlotsSpan = (slotCount - 1) * SLOT_PITCH;
    const frontSlotZ = totalSlotsSpan / 2;
    const slotLocalZ = (index: number): number => frontSlotZ - index * SLOT_PITCH;

    const innerW = DISK_W + 0.003;
    const leftWallT = 0.0055;
    const rightToeOut = 0.0065;
    const frontZ = frontSlotZ + SLOT_PITCH * 0.56;
    const backZ = slotLocalZ(slotCount - 1) - SLOT_PITCH * 0.58;
    const totalDepth = frontZ - backZ;
    const centerZ = (frontZ + backZ) / 2;

    // 1. 底部托盘基板
    const baseW = innerW + leftWallT + rightToeOut;
    const baseCenterX = (-innerW / 2 - leftWallT + (innerW / 2 + rightToeOut)) / 2;
    const baseGeo = new THREE.BoxGeometry(baseW, BASE_H, totalDepth);
    const baseMesh = new THREE.Mesh(baseGeo, orangeMat);
    baseMesh.position.set(baseCenterX, BASE_H / 2, centerZ);
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    holderGroup.add(baseMesh);
    this.disposables.push(baseGeo);

    // 2. 左侧弧形高护板（在 Y-Z 平面画圆角轮廓后沿 X 挤出）
    const wallH = 0.044;
    const r = 0.008;
    const wallShape = new THREE.Shape();
    wallShape.moveTo(backZ, 0);
    wallShape.lineTo(frontZ - 0.003, 0);
    wallShape.lineTo(frontZ - 0.003, BASE_H + 0.012);
    wallShape.quadraticCurveTo(frontZ - 0.003, wallH, frontZ - 0.016, wallH);
    wallShape.lineTo(backZ + r, wallH);
    wallShape.quadraticCurveTo(backZ, wallH, backZ, wallH - r);
    wallShape.closePath();

    const wallGeo = new THREE.ExtrudeGeometry(wallShape, {
      depth: leftWallT,
      bevelEnabled: true,
      bevelThickness: 0.0008,
      bevelSize: 0.0008,
      bevelSegments: 2,
    });
    // Extrude 默认在 X-Y 平面并沿 +Z 挤出：旋转 -90° Y 后，原 X -> +Z，原 Y -> +Y，挤出方向 -> -X
    wallGeo.rotateY(-Math.PI / 2);
    const leftWall = new THREE.Mesh(wallGeo, orangeMat);
    leftWall.position.set(-innerW / 2, 0, 0);
    leftWall.castShadow = true;
    leftWall.receiveShadow = true;
    holderGroup.add(leftWall);
    this.disposables.push(wallGeo);

    // 3. 后侧矮挡板（托住最后一盘软盘）
    const backWallGeo = new THREE.BoxGeometry(innerW + leftWallT, wallH * 0.78, 0.0045);
    const backWall = new THREE.Mesh(backWallGeo, orangeDarkMat);
    backWall.position.set(-leftWallT / 2, (wallH * 0.78) / 2, backZ + 0.0022);
    backWall.castShadow = true;
    backWall.receiveShadow = true;
    holderGroup.add(backWall);
    this.disposables.push(backWallGeo);

    // 4. 每格之间的底部分隔脊 + 右侧突出的圆头卡槽齿（参考图标志性的成排橙色齿）
    const ribT = SLOT_PITCH - DISK_T - 0.0014;
    const lowRibGeo = new THREE.BoxGeometry(innerW, 0.006, ribT);
    const toeH = 0.0155;
    const toeW = 0.012;
    const toeShape = new THREE.Shape();
    toeShape.moveTo(0, 0);
    toeShape.lineTo(toeW, 0);
    toeShape.lineTo(toeW, toeH - 0.0045);
    toeShape.quadraticCurveTo(toeW, toeH, toeW - 0.0045, toeH);
    toeShape.lineTo(0.002, toeH);
    toeShape.quadraticCurveTo(0, toeH, 0, toeH - 0.002);
    toeShape.closePath();

    const toeGeo = new THREE.ExtrudeGeometry(toeShape, {
      depth: ribT,
      bevelEnabled: true,
      bevelThickness: 0.0006,
      bevelSize: 0.0006,
      bevelSegments: 2,
    });
    toeGeo.translate(0, 0, -ribT / 2);

    this.disposables.push(lowRibGeo, toeGeo);

    for (let i = 0; i <= slotCount; i += 1) {
      const rz = frontSlotZ + SLOT_PITCH * 0.5 - i * SLOT_PITCH;
      const lowRib = new THREE.Mesh(lowRibGeo, orangeDarkMat);
      lowRib.position.set(0, BASE_H + 0.0025, rz);
      lowRib.receiveShadow = true;
      holderGroup.add(lowRib);

      const toe = new THREE.Mesh(toeGeo, orangeMat);
      toe.position.set(innerW / 2 - 0.0045, BASE_H - 0.001, rz);
      toe.castShadow = true;
      toe.receiveShadow = true;
      holderGroup.add(toe);
    }

    // 5. 第一阶段整体透明拾取包围盒（覆盖整个收纳盒 + 竖立软盘）
    const hitH = BASE_H + DISK_H + 0.012;
    const boxHitGeo = new THREE.BoxGeometry(baseW + 0.014, hitH, totalDepth + 0.016);
    const boxHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const boxHitMesh = new THREE.Mesh(boxHitGeo, boxHitMat);
    boxHitMesh.name = 'floppy_holder_box_hit';
    boxHitMesh.position.set(baseCenterX, hitH / 2, centerZ);
    holderGroup.add(boxHitMesh);
    this.disposables.push(boxHitGeo, boxHitMat);

    return { holderGroup, boxHitMesh, slotLocalZ };
  }

  private createTopShutterEdgeMaterial(): THREE.MeshStandardMaterial {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1b1d20';
    ctx.fillRect(0, 0, 256, 32);
    // 与正面 x: 54..198 对齐的银色金属滑盖顶脊折边
    ctx.fillStyle = '#d4d1c7';
    ctx.fillRect(54, 0, 144, 32);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.42,
      metalness: 0.22,
    });
    this.disposables.push(tex, mat);
    return mat;
  }

  private createDisk(project: ProjectItem): THREE.Mesh {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 16;
    this.disposables.push(tex);

    const paint = (cover: CanvasImageSource | null): void => {
      paintFloppyFace(ctx, size, {
        cover,
        coverFit: project.floppyCoverFit ?? 'cover',
        title: project.shortTitle,
        period: project.period,
        accent: project.accentColor,
      });
      tex.needsUpdate = true;
    };
    paint(null);
    if (project.floppyCover) {
      void loadImage(project.floppyCover).then((img) => {
        if (img) paint(img);
      });
    }

    const plastic = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.62, metalness: 0.06 });
    const topEdge = this.createTopShutterEdgeMaterial();
    const frontFace = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0x46423c),
      roughness: 0.56,
      metalness: 0.08,
    });
    const backFace = new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.68 });
    // BoxGeometry(DISK_W, DISK_H, DISK_T) 面序：+x, -x, +y(顶边金属滑盖), -y, +z(正面标签), -z(背面)
    const materials = [plastic, plastic, topEdge, plastic, frontFace, backFace];
    const geometry = new THREE.BoxGeometry(DISK_W, DISK_H, DISK_T);
    this.disposables.push(geometry, plastic, frontFace, backFace);

    const mesh = new THREE.Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /**
   * 生成悬浮在抽出软盘正上方的像素复古铭牌
   */
  private createBadgeSprite(project: ProjectItem): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
    const font = '"SF Mono", Menlo, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace';
    const rawLabel = (project.shortTitle || project.title).replace(/^\d+\s+/, '').trim();
    const label = rawLabel.length > 14 ? `${rawLabel.slice(0, 14)}…` : rawLabel;

    const measureCanvas = document.createElement('canvas');
    const mctx = measureCanvas.getContext('2d')!;
    mctx.font = `900 36px ${font}`;
    const textW = Math.ceil(mctx.measureText(label).width);

    const boxW = Math.max(196, textW + 58);
    const boxH = 74;
    const tipH = 20;
    const pad = 8;
    const W = boxW + pad * 2;
    const H = boxH + tipH + pad * 2;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    const bx = pad;
    const by = pad;

    ctx.fillStyle = '#0f1111';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.fillStyle = '#f6f4ea';
    ctx.fillRect(bx + 5, by + 5, boxW - 10, boxH - 10);
    ctx.fillStyle = '#b9b7ae';
    ctx.fillRect(bx + 5, by + boxH - 11, boxW - 10, 6);
    ctx.fillRect(bx + boxW - 11, by + 5, 6, boxH - 10);
    ctx.fillStyle = '#efede3';
    ctx.fillRect(bx + 9, by + 9, boxW - 20, boxH - 20);

    const cx = Math.round(W / 2);
    const ty = by + boxH;
    ctx.beginPath();
    ctx.moveTo(cx - 15, ty - 1);
    ctx.lineTo(cx + 15, ty - 1);
    ctx.lineTo(cx, ty + tipH);
    ctx.closePath();
    ctx.fillStyle = '#0f1111';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(cx - 9, ty - 3);
    ctx.lineTo(cx + 9, ty - 3);
    ctx.lineTo(cx, ty + tipH - 6);
    ctx.closePath();
    ctx.fillStyle = '#efede3';
    ctx.fill();

    ctx.fillStyle = '#111313';
    ctx.font = `900 35px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, by + boxH / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const worldH = 0.03;
    const worldW = worldH * (W / H);
    sprite.scale.set(worldW, worldH, 1);
    sprite.renderOrder = 20;
    this.disposables.push(tex, mat);
    return { sprite, mat };
  }

  /**
   * 第一阶段（桌面全景）：无论是点到收纳盒还是任意软盘，统一识别为「整个项目软盘盒」
   */
  public isPartOfHolderOrDisks(object: THREE.Object3D | null): boolean {
    if (!object) return false;
    if (this.holderObjects.has(object) || this.meshToProject.has(object)) return true;
    let cur: THREE.Object3D | null = object.parent;
    while (cur) {
      if (cur === this.holderGroup) return true;
      cur = cur.parent;
    }
    return false;
  }

  public getWholeBoxMeta(): InteractiveTargetMeta {
    return {
      id: 'floppy_holder_box',
      label: '项目软盘盒 · 点击走近挑选软盘',
      action: 'floppy_box',
    };
  }

  /**
   * 第二阶段（软盘盒特写）精确射线拾取：
   * - 返回 `{ kind: 'disk', project }`：命中具体某张软盘（上移抽出 + 可点击插入电脑）
   * - 返回 `{ kind: 'holder' }`：在橙色收纳盒底座上（不误触发点击空白返回桌面）
   * - 返回 `null`：在软盘盒以外的其他区域（显示 Back 返回提示，点击返回桌面）
   */
  public pickInStage2(
    raycaster: THREE.Raycaster
  ): { kind: 'disk'; project: ProjectItem } | { kind: 'holder' } | null {
    const diskTargets: THREE.Object3D[] = [];
    for (const [id, rig] of this.rigs.entries()) {
      if (id === this.activeProjectId) continue;
      diskTargets.push(rig.hitMesh, rig.diskMesh);
    }
    const diskHits = raycaster.intersectObjects(diskTargets, false);
    if (diskHits.length > 0) {
      const proj = this.meshToProject.get(diskHits[0].object);
      if (proj) return { kind: 'disk', project: proj };
    }

    if (this.holderGroup) {
      // 排除覆盖全盒的大透明包围盒 boxHitMesh，只测实体橙色盒身
      const holderMeshes: THREE.Object3D[] = [];
      this.holderGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj !== this.boxHitMesh) {
          holderMeshes.push(obj);
        }
      });
      if (raycaster.intersectObjects(holderMeshes, false).length > 0) {
        return { kind: 'holder' };
      }
    }
    return null;
  }

  /** 兼容旧版网格查询 */
  public metaForMesh(object: THREE.Object3D | null, stage2 = false): InteractiveTargetMeta | null {
    if (!object) return null;
    if (!stage2) {
      return this.isPartOfHolderOrDisks(object) ? this.getWholeBoxMeta() : null;
    }
    const project = this.meshToProject.get(object);
    if (!project) return null;
    return {
      id: project.tapeMeshName,
      label: `插入软盘｜${project.title}`,
      action: 'tape',
      projectId: project.id,
    };
  }

  /**
   * 第二阶段（点击软盘盒整体后 Zoom in）特写机位：
   * 参考 c-na.dev 双主体构图——右侧近距离完整呈现橙色分格软盘盒，左侧同框带入麦金塔屏幕与软驱口，
   * 选中软盘后可亲眼看见软盘从盒中抽出、横转插入麦金塔并在左侧屏幕亮起作品。
   */
  public getStage2BoxCameraPose(
    macScreenBox: THREE.Box3 | null,
    aspect: number
  ): { camPos: THREE.Vector3; target: THREE.Vector3; fov: number } {
    const hx = this.holderWorldCenter.x;
    const hy = this.surfaceY + 0.055;
    const hz = this.holderWorldCenter.z;

    if (macScreenBox && !macScreenBox.isEmpty()) {
      const macCenter = macScreenBox.getCenter(new THREE.Vector3());
      const leftEdge = macScreenBox.min.x - 0.05;
      const rightEdge = hx + 0.095;
      const spanW = Math.max(0.36, rightEdge - leftEdge);
      const midX = (leftEdge + rightEdge) * 0.5 + 0.015;
      const midY = THREE.MathUtils.lerp(hy + 0.03, macCenter.y - 0.03, 0.52);
      const midZ = (hz + macScreenBox.max.z) * 0.5;

      const fov = 37;
      const halfV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
      const halfH = halfV * Math.max(aspect, 0.75);
      const distForWidth = (spanW * 0.54) / Math.max(0.2, halfH);
      const dist = THREE.MathUtils.clamp(distForWidth, 0.46, 0.72);

      const target = new THREE.Vector3(midX, midY, midZ);
      const camPos = new THREE.Vector3(midX + 0.035, midY + 0.092, midZ + dist);
      return { camPos, target, fov };
    }

    const target = new THREE.Vector3(hx - 0.08, hy + 0.04, hz);
    const camPos = new THREE.Vector3(hx - 0.03, hy + 0.11, hz + 0.46);
    return { camPos, target, fov: 37 };
  }

  /**
   * Site 抽屉悬停某个项目卡片时：右侧 3D 镜头推近聚焦到橙色软盘盒与升空立起的对应软盘
   */
  public getShowcaseCameraPose(projectId: string): {
    camPos: THREE.Vector3;
    target: THREE.Vector3;
    fov: number;
  } | null {
    const rig = this.rigs.get(projectId);
    if (!rig) return null;
    const target = new THREE.Vector3(
      this.holderWorldCenter.x - 0.008,
      this.surfaceY + 0.118,
      this.holderWorldCenter.z + 0.01
    );
    const camPos = new THREE.Vector3(
      target.x - 0.075,
      target.y + 0.072,
      target.z + 0.435
    );
    return { camPos, target, fov: 38 };
  }

  /**
   * 绑定麦金塔正面软驱口：竖立软盘飞出收纳盒后，绕 X 轴旋转 -90° 放平（金属滑盖朝软驱内部，标签朝上）推入槽口
   */
  private bindSlot(root: THREE.Object3D): void {
    const slot = root.getObjectByName('pc_slot_frame') ?? root.getObjectByName('pc_tape_slot');
    const body = root.getObjectByName('crt_base_stand') ?? root.getObjectByName('crt_monitor');
    if (!slot) return;

    const slotBox = new THREE.Box3().setFromObject(slot);
    if (slotBox.isEmpty()) return;
    const center = slotBox.getCenter(new THREE.Vector3());
    const size = slotBox.getSize(new THREE.Vector3());

    let dir: THREE.Vector3;
    if (size.x <= size.y && size.x <= size.z) dir = new THREE.Vector3(1, 0, 0);
    else if (size.z <= size.y) dir = new THREE.Vector3(0, 0, 1);
    else dir = new THREE.Vector3(0, 1, 0);

    if (body) {
      const bodyCenter = new THREE.Box3().setFromObject(body).getCenter(new THREE.Vector3());
      if (dir.dot(center.clone().sub(bodyCenter)) < 0) dir.negate();
    }
    dir.normalize();

    // 竖立软盘 (+Y 滑盖, +Z 标签) 绕 X 轴转 -90° -> -Z 滑盖朝软驱内，+Y 标签朝上水平插入
    this.slotQuat.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    this.slotInsertedPos.copy(center).addScaledVector(dir, -0.032);
    this.slotApproachPos.copy(center).addScaledVector(dir, 0.165);
  }

  public getPhase(): FloppyPhase {
    return this.phase;
  }

  public getActiveProject(): ProjectItem | null {
    if (!this.activeProjectId) return null;
    return this.rigs.get(this.activeProjectId)?.project ?? null;
  }

  public setHoveredProject(projectId: string | null, showcase = false): void {
    this.hoveredProjectId = projectId;
    this.showcaseHover = Boolean(projectId && showcase);
  }

  public selectProject(projectId: string): void {
    const rig = this.rigs.get(projectId);
    if (!rig) return;

    if (this.phase === 'inserting' || this.phase === 'ejecting' || this.phase === 'reading') {
      this.queuedProjectId = projectId;
      return;
    }

    if (this.activeProjectId === projectId && this.phase === 'loaded') {
      this.events.onLoaded?.(rig.project);
      return;
    }

    if (this.activeProjectId && this.activeProjectId !== projectId) {
      this.queuedProjectId = projectId;
      this.startEject();
      return;
    }

    this.startInsert(projectId);
  }

  public eject(): void {
    if (!this.activeProjectId) return;
    if (this.phase === 'ejecting') return;
    if (this.phase === 'inserting' || this.phase === 'reading') {
      this.queuedProjectId = '__EJECT__';
      return;
    }
    this.queuedProjectId = null;
    this.startEject();
  }

  private startInsert(projectId: string): void {
    const rig = this.rigs.get(projectId);
    if (!rig) return;
    rig.badgeSprite.visible = false;
    this.activeProjectId = projectId;
    this.animatingRig = rig;
    this.animType = 'insert';
    this.animElapsed = 0;
    this.animDuration = this.reducedMotion ? 0.06 : 0.92;
    this.phase = 'inserting';
    this.events.onPhaseChange?.('inserting', rig.project);
  }

  private startEject(): void {
    if (!this.activeProjectId) return;
    const rig = this.rigs.get(this.activeProjectId);
    if (!rig) return;
    this.animatingRig = rig;
    this.animType = 'eject';
    this.animElapsed = 0;
    this.animDuration = this.reducedMotion ? 0.06 : 0.74;
    this.phase = 'ejecting';
    this.events.onPhaseChange?.('ejecting', rig.project);
  }

  public update(dt: number): void {
    // 1. 收纳盒里的软盘：仅在第二阶段特写 (hover) 或 Site 抽屉联动 (showcase) 时向上抽出并显示像素铭牌
    for (const [id, rig] of this.rigs.entries()) {
      if (id === this.activeProjectId) {
        rig.badgeSprite.visible = false;
        continue;
      }
      const isTarget = this.hoveredProjectId === id && !this.animatingRig;
      const targetHover = isTarget && !this.showcaseHover ? 1 : 0;
      const targetShowcase = isTarget && this.showcaseHover ? 1 : 0;

      rig.hover = THREE.MathUtils.lerp(rig.hover, targetHover, Math.min(1, dt * 13));
      rig.showcase = THREE.MathUtils.lerp(rig.showcase, targetShowcase, Math.min(1, dt * 10));

      const activeAmt = Math.max(rig.hover, rig.showcase);
      rig.group.position.copy(rig.homePos);
      rig.group.position.y += STAGE2_HOVER_LIFT * rig.hover + SHOWCASE_LIFT * rig.showcase;
      rig.group.position.x -= 0.012 * rig.hover;
      rig.group.position.z += 0.022 * rig.hover + 0.012 * rig.showcase;

      rig.group.quaternion.copy(rig.homeQuat);
      if (rig.hover > 0.001) {
        rig.group.quaternion.slerp(rig.stage2HoverQuat, rig.hover);
      }
      if (rig.showcase > 0.001) {
        rig.group.quaternion.slerp(rig.showcaseQuat, rig.showcase);
      }

      if (activeAmt > 0.03) {
        rig.badgeSprite.visible = true;
        rig.badgeMat.opacity = THREE.MathUtils.clamp((activeAmt - 0.08) / 0.72, 0, 1);
        rig.badgeSprite.position.set(
          rig.group.position.x - 0.012,
          rig.group.position.y + DISK_H / 2 + 0.032,
          rig.group.position.z + 0.006
        );
      } else {
        rig.badgeSprite.visible = false;
        rig.badgeMat.opacity = 0;
      }
    }

    // 2. 插盘 / 弹盘动画（先垂直拔出橙色卡槽，再横转飞向软驱口）
    if (this.animatingRig && this.animType) {
      this.animElapsed += dt;
      const rawT = Math.min(1, this.animElapsed / this.animDuration);

      if (this.animType === 'insert') {
        this.applyInsertPose(this.animatingRig, rawT);
        if (rawT >= 1) {
          const proj = this.animatingRig.project;
          this.animatingRig = null;
          this.animType = null;

          if (this.queuedProjectId === '__EJECT__') {
            this.queuedProjectId = null;
            this.startEject();
            return;
          }
          if (this.queuedProjectId && this.queuedProjectId !== proj.id) {
            this.startEject();
            return;
          }
          this.queuedProjectId = null;

          this.phase = 'reading';
          this.readingTimer = this.reducedMotion ? 0.08 : 0.42;
          this.events.onPhaseChange?.('reading', proj);
        }
      } else if (this.animType === 'eject') {
        this.applyEjectPose(this.animatingRig, rawT);
        if (rawT >= 1) {
          const rig = this.animatingRig;
          rig.group.position.copy(rig.homePos);
          rig.group.quaternion.copy(rig.homeQuat);
          this.animatingRig = null;
          this.animType = null;
          this.activeProjectId = null;

          const nextId = this.queuedProjectId;
          this.queuedProjectId = null;
          if (nextId && nextId !== '__EJECT__' && this.rigs.has(nextId)) {
            this.startInsert(nextId);
          } else {
            this.phase = 'idle';
            this.events.onPhaseChange?.('idle', null);
            this.events.onEjected?.();
          }
        }
      }
      return;
    }

    // 3. 读盘结束 -> 打开项目
    if (this.phase === 'reading' && this.activeProjectId) {
      this.readingTimer -= dt;
      if (this.readingTimer <= 0) {
        const proj = this.rigs.get(this.activeProjectId)?.project ?? null;
        if (this.queuedProjectId === '__EJECT__') {
          this.queuedProjectId = null;
          this.startEject();
          return;
        }
        if (this.queuedProjectId && this.queuedProjectId !== this.activeProjectId) {
          this.startEject();
          return;
        }
        this.queuedProjectId = null;
        this.phase = 'loaded';
        this.events.onPhaseChange?.('loaded', proj);
        if (proj) this.events.onLoaded?.(proj);
      }
    }
  }

  /** 0~0.24 先垂直从卡槽拔出避免穿模，0.24~0.62 飞向软驱口并翻平，0.62~1 水平推入 */
  private applyInsertPose(rig: DiskRig, t: number): void {
    const liftedPos = rig.homePos.clone().add(new THREE.Vector3(0, 0.095, 0));
    if (t < 0.24) {
      const u = easeOutCubic(t / 0.24);
      rig.group.position.lerpVectors(rig.homePos, liftedPos, u);
      rig.group.quaternion.copy(rig.homeQuat);
    } else if (t < 0.62) {
      const u = easeInOutCubic((t - 0.24) / 0.38);
      rig.group.position.lerpVectors(liftedPos, this.slotApproachPos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.04;
      rig.group.quaternion.slerpQuaternions(rig.homeQuat, this.slotQuat, u);
    } else {
      const u = easeOutCubic((t - 0.62) / 0.38);
      rig.group.position.lerpVectors(this.slotApproachPos, this.slotInsertedPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    }
  }

  private applyEjectPose(rig: DiskRig, t: number): void {
    const liftedPos = rig.homePos.clone().add(new THREE.Vector3(0, 0.095, 0));
    if (t < 0.34) {
      const u = easeOutCubic(t / 0.34);
      rig.group.position.lerpVectors(this.slotInsertedPos, this.slotApproachPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    } else if (t < 0.74) {
      const u = easeInOutCubic((t - 0.34) / 0.4);
      rig.group.position.lerpVectors(this.slotApproachPos, liftedPos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.04;
      rig.group.quaternion.slerpQuaternions(this.slotQuat, rig.homeQuat, u);
    } else {
      const u = easeInOutCubic((t - 0.74) / 0.26);
      rig.group.position.lerpVectors(liftedPos, rig.homePos, u);
      rig.group.quaternion.copy(rig.homeQuat);
    }
  }

  public isBusy(): boolean {
    if (this.animatingRig !== null) return true;
    for (const [id, rig] of this.rigs.entries()) {
      if (id === this.activeProjectId) continue;
      const isTarget = this.hoveredProjectId === id;
      const targetHover = isTarget && !this.showcaseHover ? 1 : 0;
      const targetShowcase = isTarget && this.showcaseHover ? 1 : 0;
      if (Math.abs(rig.hover - targetHover) > 0.012 || Math.abs(rig.showcase - targetShowcase) > 0.012) {
        return true;
      }
    }
    return false;
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.holderGroup?.removeFromParent();
    this.holderGroup = null;
    this.boxHitMesh = null;
    this.holderObjects.clear();
    for (const rig of this.rigs.values()) {
      rig.group.removeFromParent();
      rig.hitMesh.removeFromParent();
      rig.badgeSprite.removeFromParent();
    }
    this.rigs.clear();
    this.meshToProject.clear();
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
