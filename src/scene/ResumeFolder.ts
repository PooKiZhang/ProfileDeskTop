import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { paintResumePage } from '../config/resumeSheet';

/**
 * 桌角那只牛皮纸档案袋，里面夹着两页 A4 简历。
 *
 * 交互分三段：
 * 1) 平躺在桌上，点一下 → 整只袋子飞到镜头前、翻成正面朝人（相机同时推到特写、背景开景深）；
 * 2) 到位后，封面沿左脊翻开，最上面那页 A4 从袋里抽出来往前浮，露出简历正文；
 * 3) 点纸张 → 像翻页一样把第一页转过去看第二页，再点转回来。Esc / 点背景飞回原位、合盖。
 *
 * 几何全部用真实尺寸：A4 210×297mm，袋子 238×325mm，比纸略大一圈。
 */

export interface ResumeFolderOptions {
  /** 桌面放置点（世界坐标，袋子底面中心） */
  x: number;
  z: number;
  deskY: number;
  /** 平放时的水平旋转（弧度） */
  rotationY?: number;
  shadows?: boolean;
}

/** A4 纸 */
const SHEET_W = 0.21;
const SHEET_H = 0.297;
/** 牛皮纸档案袋 */
const FOLD_W = 0.238;
const FOLD_H = 0.325;
const PANEL_T = 0.0042;
/** 封面翻开的终角（沿左侧书脊往外翻，约 130°） */
const COVER_OPEN = -2.28;
/** 两页纸在袋子里的前后位置 */
const SHEET_Z_A = PANEL_T + 0.0055;
const SHEET_Z_B = PANEL_T + 0.0048;

const KRAFT = 0x9d7a4b;
const KRAFT_IN = 0x8f6f43;
const KRAFT_DARK = 0x6b5230;
const PAPER = 0xfbf9f4;

/** 简历纸张尺寸，外面算相机视角要用 */
export const RESUME_SHEET = { width: SHEET_W, height: SHEET_H };

export type ResumePick = 'sheet' | 'folder' | null;

export class ResumeFolder {
  public readonly group = new THREE.Group();
  /** 桌面状态下接点击的网格（名字对齐 INTERACTIVE_META 的 resume_folder） */
  public readonly hit: THREE.Mesh;

  private readonly body = new THREE.Group();
  private readonly sheets = new THREE.Group();
  private readonly coverPivot = new THREE.Group();
  private readonly sheetAPivot = new THREE.Group();
  private readonly sheetBPivot = new THREE.Group();

  private readonly restPos = new THREE.Vector3();
  private readonly restQuat = new THREE.Quaternion();
  private readonly focusPos = new THREE.Vector3();
  private readonly focusQuat = new THREE.Quaternion();

  private flying: 'idle' | 'out' | 'back' = 'idle';
  private flightT = 0;
  private flightDuration = 0.72;
  private readonly flyStartPos = new THREE.Vector3();
  private readonly flyStartQuat = new THREE.Quaternion();

  private focused = false;
  /** 封面翻开进度 0..1 */
  private coverT = 0;
  /** 纸张抽出进度 0..1 */
  private sheetT = 0;
  /** 翻页进度 0..1：0 = 第一页在前，1 = 第二页在前 */
  private turnT = 0;
  private turnTarget = 0;

  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];
  private readonly pickables: THREE.Mesh[] = [];

  constructor(parent: THREE.Object3D, opts: ResumeFolderOptions) {
    const { x, z, deskY, rotationY = 0.14, shadows = true } = opts;

    this.group.name = 'resume_folder_group';
    this.group.position.set(x, deskY, z);
    // 先绕本地 Z 在桌面内转个角，再放平（本地 +Z 变成世界 +Y）
    this.group.rotation.set(-Math.PI / 2, 0, rotationY);

    const kraftMat = new THREE.MeshStandardMaterial({ color: KRAFT, roughness: 0.95, metalness: 0 });
    const kraftInMat = new THREE.MeshStandardMaterial({ color: KRAFT_IN, roughness: 0.97 });
    const kraftDarkMat = new THREE.MeshStandardMaterial({ color: KRAFT_DARK, roughness: 0.94 });
    this.mats.push(kraftMat, kraftInMat, kraftDarkMat);

    // —— 袋身：背板 + 内衬 + 袋口压边 ——
    const backGeo = new RoundedBoxGeometry(FOLD_W, FOLD_H, PANEL_T, 2, 0.005);
    this.geoms.push(backGeo);
    const back = new THREE.Mesh(backGeo, kraftMat);
    back.position.set(0, 0, PANEL_T / 2);
    back.castShadow = shadows;
    back.receiveShadow = shadows;
    back.userData.role = 'folder';
    this.body.add(back);

    const innerGeo = new THREE.PlaneGeometry(FOLD_W - 0.012, FOLD_H - 0.012);
    this.geoms.push(innerGeo);
    const inner = new THREE.Mesh(innerGeo, kraftInMat);
    inner.position.set(0, 0, PANEL_T + 0.0004);
    inner.receiveShadow = shadows;
    this.body.add(inner);

    // 袋口内侧那条压边：纸像是塞进这条缝里
    const lipGeo = new RoundedBoxGeometry(FOLD_W - 0.014, 0.016, 0.0026, 2, 0.0012);
    this.geoms.push(lipGeo);
    const lip = new THREE.Mesh(lipGeo, kraftDarkMat);
    lip.position.set(0, -FOLD_H / 2 + 0.013, PANEL_T + 0.0062);
    lip.castShadow = shadows;
    this.body.add(lip);

    // —— 封面（沿左侧书脊翻开）——
    this.coverPivot.position.set(-FOLD_W / 2, 0, PANEL_T + 0.0016);
    this.body.add(this.coverPivot);

    const coverGeo = new RoundedBoxGeometry(FOLD_W, FOLD_H, PANEL_T, 2, 0.005);
    this.geoms.push(coverGeo);
    const coverMat = new THREE.MeshStandardMaterial({ color: KRAFT, roughness: 0.93, metalness: 0 });
    this.mats.push(coverMat);
    const cover = new THREE.Mesh(coverGeo, coverMat);
    cover.position.set(FOLD_W / 2, 0, PANEL_T / 2);
    cover.castShadow = shadows;
    cover.receiveShadow = shadows;
    cover.userData.role = 'folder';
    cover.name = 'resume_folder';
    this.coverPivot.add(cover);
    this.hit = cover;
    this.pickables.push(cover);

    // 封面印刷：白标签 +「简 历」
    const coverTex = new THREE.CanvasTexture(paintCover());
    coverTex.colorSpace = THREE.SRGBColorSpace;
    coverTex.anisotropy = 8;
    this.textures.push(coverTex);
    const labelMat = new THREE.MeshStandardMaterial({
      map: coverTex,
      // 台灯正打在这块桌面上，纯贴图会被照到发白：整体乘一层米棕压一压
      color: 0xb9a98f,
      roughness: 0.9,
      metalness: 0,
    });
    this.mats.push(labelMat);
    const labelGeo = new THREE.PlaneGeometry(FOLD_W * 0.82, FOLD_H * 0.82);
    this.geoms.push(labelGeo);
    const label = new THREE.Mesh(labelGeo, labelMat);
    label.position.set(FOLD_W / 2, 0, PANEL_T + 0.0009);
    this.coverPivot.add(label);

    // 封面背面：翻开来对着人，别让它是一块空白牛皮纸
    const backTex = new THREE.CanvasTexture(paintCoverBack());
    backTex.colorSpace = THREE.SRGBColorSpace;
    backTex.anisotropy = 8;
    this.textures.push(backTex);
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.95, metalness: 0 });
    this.mats.push(backMat);
    const backPlaneGeo = new THREE.PlaneGeometry(FOLD_W * 0.9, FOLD_H * 0.9);
    this.geoms.push(backPlaneGeo);
    const coverBack = new THREE.Mesh(backPlaneGeo, backMat);
    coverBack.rotation.y = Math.PI;
    coverBack.position.set(FOLD_W / 2, 0, -0.0004);
    this.coverPivot.add(coverBack);

    // 封面上的绕绳扣：一颗圆扣 + 一圈棉线
    const discGeo = new THREE.CylinderGeometry(0.0115, 0.0115, 0.0026, 20);
    this.geoms.push(discGeo);
    const discMat = new THREE.MeshStandardMaterial({ color: 0xd8c9a8, roughness: 0.62 });
    this.mats.push(discMat);
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.rotation.x = Math.PI / 2;
    disc.position.set(FOLD_W / 2 + 0.055, FOLD_H / 2 - 0.052, PANEL_T + 0.0032);
    disc.castShadow = shadows;
    this.coverPivot.add(disc);

    const threadGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(FOLD_W / 2 + 0.055, FOLD_H / 2 - 0.062, PANEL_T + 0.0034),
        new THREE.Vector3(FOLD_W / 2 + 0.028, FOLD_H / 2 - 0.088, PANEL_T + 0.0034),
        new THREE.Vector3(FOLD_W / 2 + 0.058, FOLD_H / 2 - 0.128, PANEL_T + 0.0034),
        new THREE.Vector3(FOLD_W / 2 + 0.086, FOLD_H / 2 - 0.086, PANEL_T + 0.0034),
        new THREE.Vector3(FOLD_W / 2 + 0.058, FOLD_H / 2 - 0.042, PANEL_T + 0.0034),
      ]),
      24,
      0.0011,
      6,
      false
    );
    this.geoms.push(threadGeo);
    const threadMat = new THREE.MeshStandardMaterial({ color: 0xe6dcc2, roughness: 0.95 });
    this.mats.push(threadMat);
    const thread = new THREE.Mesh(threadGeo, threadMat);
    thread.castShadow = shadows;
    this.coverPivot.add(thread);

    // —— 两页 A4 简历 ——
    const sheetMatA = this.makeSheetMaterial(paintResumePage(0), shadows);
    const sheetMatB = this.makeSheetMaterial(paintResumePage(1), shadows);
    this.buildSheet(this.sheetAPivot, this.sheets, sheetMatA, SHEET_Z_A, shadows);
    this.buildSheet(this.sheetBPivot, this.sheets, sheetMatB, SHEET_Z_B, shadows);

    this.group.add(this.body, this.sheets);
    parent.add(this.group);
    this.group.updateWorldMatrix(true, true);
    this.restPos.copy(this.group.position);
    this.restQuat.copy(this.group.quaternion);
  }

  private buildSheet(
    pivot: THREE.Group,
    parent: THREE.Group,
    mat: THREE.Material,
    z: number,
    shadows: boolean
  ): void {
    // 书脊在纸的左边：翻页绕这条边转
    const offsetX = 0.006;
    pivot.position.set(offsetX - SHEET_W / 2, 0, z);
    parent.add(pivot);

    const paperMat = new THREE.MeshStandardMaterial({ color: PAPER, roughness: 0.9 });
    this.mats.push(paperMat);
    const geo = new THREE.BoxGeometry(SHEET_W, SHEET_H, 0.0007);
    this.geoms.push(geo);
    const sheet = new THREE.Mesh(geo, [paperMat, paperMat, paperMat, paperMat, mat, paperMat]);
    sheet.position.set(SHEET_W / 2, 0, 0);
    sheet.castShadow = shadows;
    sheet.receiveShadow = shadows;
    sheet.userData.role = 'sheet';
    sheet.name = 'resume_sheet';
    pivot.add(sheet);
    this.pickables.push(sheet);
  }

  private makeSheetMaterial(canvas: HTMLCanvasElement, shadows: boolean): THREE.Material {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    this.textures.push(tex);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, metalness: 0 });
    this.mats.push(mat);
    void shadows;
    return mat;
  }

  // ———————————————————— 姿态与飞行 ————————————————————

  /** 焦点姿态：纸面正对镜头，略微歪一点，不像贴纸 */
  private faceQuaternion(targetPos: THREE.Vector3, camPos: THREE.Vector3): THREE.Quaternion {
    const normal = new THREE.Vector3().subVectors(camPos, targetPos).normalize();
    const worldUp = new THREE.Vector3(0, 1, 0);
    const up = worldUp.clone().addScaledVector(normal, -worldUp.dot(normal)).normalize();
    const right = new THREE.Vector3().crossVectors(up, normal).normalize();
    const basis = new THREE.Matrix4().makeBasis(right, up, normal);
    const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
    // 轻微扭一下 + 后仰一点，避免正对镜头显得死板
    const twist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.045);
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.05);
    return quat.multiply(tilt).multiply(twist);
  }

  public focusOn(anchor: THREE.Vector3, camPos: THREE.Vector3, duration = 0.72): void {
    this.flyStartPos.copy(this.group.position);
    this.flyStartQuat.copy(this.group.quaternion);
    this.focusPos.copy(anchor);
    this.focusQuat.copy(this.faceQuaternion(anchor, camPos));
    this.flying = 'out';
    this.flightT = 0;
    this.flightDuration = duration;
    this.focused = true;
    this.turnTarget = 0;
    this.turnT = 0;
  }

  public flyHome(duration = 0.66): void {
    this.flyStartPos.copy(this.group.position);
    this.flyStartQuat.copy(this.group.quaternion);
    this.flying = 'back';
    this.flightT = 0;
    this.flightDuration = duration;
    this.focused = false;
  }

  public isFocused(): boolean {
    return this.focused;
  }

  public isBusy(): boolean {
    return this.flying !== 'idle' || this.coverT > 0.001 || this.sheetT > 0.001;
  }

  /** 点纸张：翻到下一页 / 翻回来 */
  public flipPage(): void {
    this.turnTarget = this.turnTarget > 0.5 ? 0 : 1;
  }

  public pick(raycaster: THREE.Raycaster): ResumePick {
    const hits = raycaster.intersectObjects(this.pickables, false);
    if (hits.length === 0) return null;
    const role = hits[0].object.userData.role;
    return role === 'sheet' ? 'sheet' : 'folder';
  }

  // ———————————————————— 每帧 ————————————————————

  public update(dt: number, time: number): void {
    // 1. 飞行（去程 / 回程）
    if (this.flying !== 'idle') {
      this.flightT = Math.min(1, this.flightT + dt / this.flightDuration);
      const t = this.flightT;
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      if (this.flying === 'out') {
        this.group.position.lerpVectors(this.flyStartPos, this.focusPos, eased);
        this.group.position.y += Math.sin(eased * Math.PI) * 0.09;
        this.group.quaternion.slerpQuaternions(this.flyStartQuat, this.focusQuat, eased);
      } else {
        this.group.position.lerpVectors(this.flyStartPos, this.restPos, eased);
        this.group.position.y += Math.sin(eased * Math.PI) * 0.07;
        this.group.quaternion.slerpQuaternions(this.flyStartQuat, this.restQuat, eased);
      }

      if (t >= 1) {
        const wasOut = this.flying === 'out';
        this.flying = 'idle';
        this.group.position.copy(wasOut ? this.focusPos : this.restPos);
        this.group.quaternion.copy(wasOut ? this.focusQuat : this.restQuat);
      }
    } else if (this.focused) {
      // 悬停时的轻微呼吸
      this.group.position.copy(this.focusPos);
      this.group.position.y += Math.sin(time * 1.15) * 0.0022;
    }

    // 2. 封面开合：先飞到，再翻开；收起时先收纸，再合盖
    if (this.focused && this.flying === 'idle') {
      this.coverT = Math.min(1, this.coverT + dt / 0.52);
    } else if (!this.focused && this.sheetT <= 0.001 && this.flying !== 'out') {
      this.coverT = Math.max(0, this.coverT - dt / 0.44);
    }

    // 3. 纸抽出来：等盖子开到差不多才动
    if (this.focused && this.coverT > 0.9 && this.flying === 'idle') {
      this.sheetT = Math.min(1, this.sheetT + dt / 0.55);
    } else if (!this.focused) {
      this.sheetT = Math.max(0, this.sheetT - dt / 0.34);
    }

    // 4. 翻页
    const turnSpeed = dt / 0.62;
    if (this.turnT < this.turnTarget) this.turnT = Math.min(this.turnTarget, this.turnT + turnSpeed);
    else if (this.turnT > this.turnTarget) this.turnT = Math.max(this.turnTarget, this.turnT - turnSpeed);

    const coverEase = easeInOut(this.coverT);
    const sheetEase = easeInOut(this.sheetT);
    const turnEase = easeInOut(this.turnT);

    this.coverPivot.rotation.y = COVER_OPEN * coverEase;
    // 盖子翻开后往袋子后面沉下去一点，别整片糊在画面左侧抢戏
    this.coverPivot.position.z = PANEL_T + 0.0016 - 0.052 * coverEase;
    this.coverPivot.position.y = -0.022 * coverEase;
    this.coverPivot.rotation.z = -0.12 * coverEase;

    // 袋子往后下方让一点，纸往前浮出来
    this.body.position.set(0, -0.018 * sheetEase, -0.05 * sheetEase);
    this.body.rotation.x = 0.06 * sheetEase;

    // 第一页退到第二页后面（不是像书本那样绕脊翻：翘起来的下半页会穿到前面去）
    this.sheetAPivot.rotation.x = 0;
    this.sheetAPivot.rotation.z = 0.055 * turnEase;
    this.sheetAPivot.position.y = 0.009 * turnEase;
    this.sheetAPivot.position.z = SHEET_Z_A - 0.014 * turnEase;
    // 第二页顶到最前面
    this.sheetBPivot.position.z = SHEET_Z_B + (SHEET_Z_A + 0.0016 - SHEET_Z_B) * turnEase;
    // 翻页瞬间两张纸一起往前浮一点，"抽换"的手感
    this.sheets.position.set(0, 0.014 * sheetEase, 0.03 * sheetEase + 0.005 * Math.sin(Math.PI * turnEase));
  }

  public dispose(): void {
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.textures) t.dispose();
    this.group.removeFromParent();
  }
}

export function addResumeFolder(parent: THREE.Object3D, opts: ResumeFolderOptions): ResumeFolder {
  return new ResumeFolder(parent, opts);
}

function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

// ———————————————————— 贴图绘制 ————————————————————

const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/** 封面印刷：牛皮纸底色 + 白色标签 +「简 历」 */
function paintCover(): HTMLCanvasElement {
  const W = 1024;
  const H = 1400;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#b08a55';
  ctx.fillRect(0, 0, W, H);

  // 纸纤维：一点点斑驳，别让牛皮纸太平
  ctx.globalAlpha = 0.06;
  for (let i = 0; i < 900; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const w = 6 + Math.random() * 42;
    ctx.fillStyle = Math.random() > 0.5 ? '#7a5a30' : '#f0dfbe';
    ctx.fillRect(x, y, w, 1.4);
  }
  ctx.globalAlpha = 1;

  // 印刷边框
  ctx.strokeStyle = '#8a6a3d';
  ctx.lineWidth = 7;
  ctx.strokeRect(46, 46, W - 92, H - 92);

  // 白色标签
  const lw = 470;
  const lh = 250;
  const lx = (W - lw) / 2;
  const ly = 330;
  ctx.fillStyle = '#efe7d4';
  ctx.fillRect(lx, ly, lw, lh);
  ctx.strokeStyle = '#2d241b';
  ctx.lineWidth = 4;
  ctx.strokeRect(lx + 12, ly + 12, lw - 24, lh - 24);

  ctx.fillStyle = '#1f1a14';
  ctx.font = `700 132px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('简 历', W / 2, ly + lh / 2 - 18);

  ctx.font = `500 34px ${FONT}`;
  ctx.fillStyle = '#6d5a40';
  ctx.fillText('RESUME · A4', W / 2, ly + lh / 2 + 78);

  // 底部小字
  ctx.font = `500 40px ${FONT}`;
  ctx.fillStyle = '#7a5f3b';
  ctx.textAlign = 'left';
  ctx.fillText('个人档案', 110, H - 210);
  ctx.font = `400 30px ${FONT}`;
  ctx.fillStyle = '#8a6f49';
  ctx.fillText('PRODUCT · INTERACTION · 2026', 110, H - 160);

  return c;
}

/** 封面背面：牛皮纸 + 一枚淡淡的档案戳 */
function paintCoverBack(): HTMLCanvasElement {
  const W = 1024;
  const H = 1400;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#a8804f';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.05;
  for (let i = 0; i < 700; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#6a4c26' : '#e8d4ac';
    ctx.fillRect(Math.random() * W, Math.random() * H, 6 + Math.random() * 40, 1.3);
  }
  ctx.globalAlpha = 1;

  // 中间一枚圆角戳
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.rotate(-0.04);
  ctx.strokeStyle = 'rgba(74,52,26,0.5)';
  ctx.lineWidth = 6;
  ctx.strokeRect(-320, -150, 640, 300);
  ctx.fillStyle = 'rgba(74,52,26,0.62)';
  ctx.font = `700 58px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('个人档案', 0, -46);
  ctx.font = `500 34px ${FONT}`;
  ctx.fillText('CAREER DOSSIER', 0, 22);
  ctx.font = `400 26px ${FONT}`;
  ctx.fillText('PRODUCT · INTERACTION · DESIGN', 0, 78);
  ctx.restore();

  return c;
}
