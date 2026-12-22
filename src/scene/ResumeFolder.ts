import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { paintResumePage } from '../config/resumeSheet';

/**
 * 桌角那只牛皮纸档案袋，里面夹着 A4 简历（后台传的 PDF，一页页翻）。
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
  /** 后台 PDF 渲染好的纸面（每页一张 canvas）；没有就用内置文字排版 */
  pages?: HTMLCanvasElement[];
}

/** A4 纸 */
const SHEET_W = 0.21;
const SHEET_H = 0.297;
/** 牛皮纸档案袋（真实尺寸 238×325mm，比 A4 大一圈） */
const FOLD_W = 0.238;
const FOLD_H = 0.325;
/** 三边压合折边宽度（约 9.5mm，跟真袋子一样） */
const SEAM = 0.0095;
/** 顶部翻盖高度（袋口那块布拉下来多少） */
const FLAP_H = 0.066;
/** 翻盖掀起的终角：绕袋口上缘往上翻约 134° */
const FLAP_OPEN = 1.95;
/** 绕线扣：横向位置略偏右，跟真袋子一样不在正中 */
const CLASP_X = 0.014;
const CLASP_R = 0.0115;
/** 袋子各层的厚度位置：背板 → 两页纸 → 袋身正面那张纸 → 翻盖 */
const BACK_T = 0.0012;
const SHEET_Z_A = 0.0018;
const SHEET_Z_B = 0.0014;
const FACE_Z = 0.0036;
const FLAP_Z = 0.0052;

/**
 * 抽纸三段：竖直拔出袋口 → 整体往前递到袋外 → 落回原高度（各段占抽纸总时长的比例）。
 * 必须「先出袋口、再往前」：边落边往前的话，纸的下半截会从袋面和绕线扣中间穿过去。
 */
const SHEET_RISE_END = 0.4;
const SHEET_FORWARD_START = 0.36;
const SHEET_FORWARD_END = 0.58;
const SHEET_DROP_START = 0.56;
/** 抽纸 / 收纸总时长（秒）。收纸得比袋子飞回桌面（0.66s）快，不然纸还露在外面袋子就落到桌上了 */
const SHEET_OUT_DURATION = 1.35;
const SHEET_IN_DURATION = 0.55;
/** 纸完全拔出袋口要抬多高（袋高 325mm，纸高 297mm，抬 335mm 才整张出袋口） */
const SHEET_RISE = 0.335;
/** 纸递到袋外后离袋面多远（要盖过袋面上的折边、标签、绕线扣） */
const SHEET_FORWARD = 0.026;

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
  /** 棉线整组：解开时向扣子收回去 */
  private readonly threadGroup = new THREE.Group();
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
  /** 袋子里的页数：一页就不给翻 */
  private pageCount: number;
  /** PDF 每一页的纸面；翻完一轮就把下一页装到转到背面的那张纸上 */
  private pageCanvases: HTMLCanvasElement[];
  private sheetMatA: THREE.MeshStandardMaterial | null = null;
  private sheetMatB: THREE.MeshStandardMaterial | null = null;
  private nextPageIndex = 2;
  private pendingSwap = false;

  constructor(parent: THREE.Object3D, opts: ResumeFolderOptions) {
    const { x, z, deskY, rotationY = 0.14, shadows = true } = opts;

    this.group.name = 'resume_folder_group';
    this.group.position.set(x, deskY, z);
    // 先绕本地 Z 在桌面内转个角，再放平（本地 +Z 变成世界 +Y）
    this.group.rotation.set(-Math.PI / 2, 0, rotationY);

    const kraftMat = new THREE.MeshStandardMaterial({ color: KRAFT, roughness: 0.95, metalness: 0 });
    const kraftInMat = new THREE.MeshStandardMaterial({ color: KRAFT_IN, roughness: 0.97 });
    const kraftDarkMat = new THREE.MeshStandardMaterial({ color: KRAFT_DARK, roughness: 0.94 });
    // 压合折边比袋面亮一点点，才看得出是压出来的棱
    const kraftSeamMat = new THREE.MeshStandardMaterial({ color: 0xa8824f, roughness: 0.93 });
    this.mats.push(kraftMat, kraftInMat, kraftDarkMat, kraftSeamMat);

    // —— 袋身：背板 + 印刷面 + 三边压合折边 + 袋口露出的纸边 ——
    const backGeo = new RoundedBoxGeometry(FOLD_W, FOLD_H, BACK_T, 2, 0.003);
    this.geoms.push(backGeo);
    const back = new THREE.Mesh(backGeo, kraftMat);
    back.position.set(0, 0, BACK_T / 2);
    back.castShadow = shadows;
    back.receiveShadow = shadows;
    back.userData.role = 'folder';
    this.body.add(back);

    // 袋身正面：印好的一张牛皮纸（「档 案 袋」、编号栏、红章都在贴图里）
    const faceTex = new THREE.CanvasTexture(paintFolderFace());
    faceTex.colorSpace = THREE.SRGBColorSpace;
    faceTex.anisotropy = 8;
    this.textures.push(faceTex);
    const faceMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      // 台灯正打在这块桌面，纯贴图会被照到发白：整体乘一层米棕压一压
      color: 0xc2ad8b,
      roughness: 0.96,
      metalness: 0,
    });
    this.mats.push(faceMat);
    const faceGeo = new THREE.PlaneGeometry(FOLD_W, FOLD_H);
    this.geoms.push(faceGeo);
    const face = new THREE.Mesh(faceGeo, faceMat);
    face.position.set(0, 0, FACE_Z);
    face.receiveShadow = shadows;
    face.userData.role = 'folder';
    face.name = 'resume_folder';
    this.body.add(face);
    this.pickables.push(face);
    this.hit = face;

    // 三边压合折边：左、右、底。比袋面高一线，压出来的那道棱要看得见
    const seamVGeo = new RoundedBoxGeometry(SEAM, FOLD_H - SEAM, 0.0012, 1, 0.0004);
    const seamHGeo = new RoundedBoxGeometry(FOLD_W, SEAM, 0.0012, 1, 0.0004);
    this.geoms.push(seamVGeo, seamHGeo);
    for (const sx of [-1, 1]) {
      const seam = new THREE.Mesh(seamVGeo, kraftSeamMat);
      seam.position.set(sx * (FOLD_W / 2 - SEAM / 2), SEAM / 2, FACE_Z + 0.0006);
      seam.castShadow = shadows;
      seam.receiveShadow = shadows;
      this.body.add(seam);
    }
    const seamBottom = new THREE.Mesh(seamHGeo, kraftSeamMat);
    seamBottom.position.set(0, -FOLD_H / 2 + SEAM / 2, FACE_Z + 0.0006);
    seamBottom.castShadow = shadows;
    seamBottom.receiveShadow = shadows;
    this.body.add(seamBottom);

    // 袋口：里面那张纸的边缘露出来一点（袋口有三层纸的厚度）
    const mouthGeo = new THREE.BoxGeometry(FOLD_W - SEAM * 2, 0.0024, 0.0018);
    this.geoms.push(mouthGeo);
    const mouth = new THREE.Mesh(mouthGeo, kraftDarkMat);
    mouth.position.set(0, FOLD_H / 2 - 0.0028, FACE_Z - 0.0006);
    mouth.castShadow = shadows;
    this.body.add(mouth);

    // 「简 历」白标签：一张贴在袋面上的纸贴
    const tagTex = new THREE.CanvasTexture(paintLabel());
    tagTex.colorSpace = THREE.SRGBColorSpace;
    tagTex.anisotropy = 8;
    this.textures.push(tagTex);
    const tagMat = new THREE.MeshStandardMaterial({ map: tagTex, color: 0xd9cdb4, roughness: 0.95 });
    this.mats.push(tagMat);
    const tagGeo = new THREE.PlaneGeometry(0.08, 0.031);
    this.geoms.push(tagGeo);
    const tag = new THREE.Mesh(tagGeo, tagMat);
    tag.position.set(-0.05, 0.0, FACE_Z + 0.0012);
    tag.rotation.z = -0.012;
    tag.userData.role = 'folder';
    this.body.add(tag);

    // —— 顶部翻盖：沿袋口上缘整片掀起来 ——
    this.coverPivot.position.set(0, FOLD_H / 2 - 0.0012, FLAP_Z);
    this.body.add(this.coverPivot);

    const flapHW = (FOLD_W - 0.004) / 2;
    const flapShape = new THREE.Shape();
    flapShape.moveTo(-flapHW, 0.0015);
    flapShape.lineTo(flapHW, 0.0015);
    flapShape.lineTo(flapHW, -FLAP_H + 0.014);
    // 底边是浅 V：中间压得最低，跟真的档案袋一样
    flapShape.quadraticCurveTo(flapHW * 0.5, -FLAP_H + 0.002, 0, -FLAP_H);
    flapShape.quadraticCurveTo(-flapHW * 0.5, -FLAP_H + 0.002, -flapHW, -FLAP_H + 0.014);
    flapShape.closePath();

    const flapMat = new THREE.MeshStandardMaterial({
      map: new THREE.CanvasTexture(paintFlap()),
      color: 0xc2ad8b,
      roughness: 0.96,
      metalness: 0,
    });
    this.textures.push(flapMat.map as THREE.CanvasTexture);
    (flapMat.map as THREE.CanvasTexture).colorSpace = THREE.SRGBColorSpace;
    (flapMat.map as THREE.CanvasTexture).anisotropy = 8;
    this.mats.push(flapMat);

    const flapGeo = new THREE.ShapeGeometry(flapShape, 24);
    remapFlapUV(flapGeo, flapHW);
    this.geoms.push(flapGeo);
    const flap = new THREE.Mesh(flapGeo, flapMat);
    flap.castShadow = shadows;
    flap.receiveShadow = shadows;
    flap.userData.role = 'folder';
    flap.name = 'resume_folder';
    this.coverPivot.add(flap);
    this.pickables.push(flap);

    // 翻盖背面：掀起来正对镜头的那面，也是牛皮纸（有压合痕迹）
    const flapBackTex = new THREE.CanvasTexture(paintFlapBack());
    flapBackTex.colorSpace = THREE.SRGBColorSpace;
    flapBackTex.anisotropy = 8;
    this.textures.push(flapBackTex);
    const flapBackMat = new THREE.MeshStandardMaterial({ map: flapBackTex, color: 0xb8a382, roughness: 0.97 });
    this.mats.push(flapBackMat);
    const flapBackGeo = new THREE.ShapeGeometry(flapShape, 24);
    remapFlapUV(flapBackGeo, flapHW);
    this.geoms.push(flapBackGeo);
    const flapBack = new THREE.Mesh(flapBackGeo, flapBackMat);
    flapBack.rotation.y = Math.PI;
    flapBack.position.z = -0.0013;
    flapBack.userData.role = 'folder';
    this.coverPivot.add(flapBack);
    this.pickables.push(flapBack);

    // 绕线扣：翻盖上一颗、袋身下一颗，扣面一圈亮边 + 中间一个孔
    const claspGeo = new THREE.CylinderGeometry(CLASP_R, CLASP_R * 1.04, 0.0018, 28);
    const claspRingGeo = new THREE.TorusGeometry(CLASP_R * 0.74, 0.0011, 6, 26);
    const claspHoleGeo = new THREE.CylinderGeometry(CLASP_R * 0.2, CLASP_R * 0.2, 0.0024, 12);
    this.geoms.push(claspGeo, claspRingGeo, claspHoleGeo);
    const claspMat = new THREE.MeshStandardMaterial({ color: 0xcbb08a, roughness: 0.5, metalness: 0.05 });
    const claspRingMat = new THREE.MeshStandardMaterial({ color: 0xa88c63, roughness: 0.55 });
    const claspHoleMat = new THREE.MeshStandardMaterial({ color: 0x2f2418, roughness: 0.9 });
    this.mats.push(claspMat, claspRingMat, claspHoleMat);

    const claspOnFlap = new THREE.Group();
    const topDisc = new THREE.Mesh(claspGeo, claspMat);
    topDisc.rotation.x = Math.PI / 2;
    topDisc.castShadow = shadows;
    const topRing = new THREE.Mesh(claspRingGeo, claspRingMat);
    topRing.position.z = 0.001;
    const topHole = new THREE.Mesh(claspHoleGeo, claspHoleMat);
    topHole.rotation.x = Math.PI / 2;
    claspOnFlap.add(topDisc, topRing, topHole);
    claspOnFlap.position.set(CLASP_X, -FLAP_H * 0.62, 0.0014);
    this.coverPivot.add(claspOnFlap);

    const claspY = FOLD_H / 2 - FLAP_H - 0.016;
    const claspOnBody = new THREE.Group();
    const lowDisc = new THREE.Mesh(claspGeo, claspMat);
    lowDisc.rotation.x = Math.PI / 2;
    lowDisc.castShadow = shadows;
    const lowRing = new THREE.Mesh(claspRingGeo, claspRingMat);
    lowRing.position.z = 0.001;
    const lowHole = new THREE.Mesh(claspHoleGeo, claspHoleMat);
    lowHole.rotation.x = Math.PI / 2;
    claspOnBody.add(lowDisc, lowRing, lowHole);
    claspOnBody.position.set(CLASP_X, claspY, FACE_Z + 0.0012);
    this.body.add(claspOnBody);

    // 棉线：两个扣之间交叉绕成 8 字，末端留一截线头垂在扣上
    const threadMat = new THREE.MeshStandardMaterial({ color: 0xefe7d6, roughness: 0.98 });
    this.mats.push(threadMat);
    const yA = FOLD_H / 2 - FLAP_H * 0.62;
    this.threadGroup.position.set(0, claspY, 0);
    this.body.add(this.threadGroup);
    const strand = (pts: THREE.Vector3[]) => {
      const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p.x, p.y - claspY, p.z)));
      const geo = new THREE.TubeGeometry(curve, 36, 0.00055, 5, false);
      this.geoms.push(geo);
      const m = new THREE.Mesh(geo, threadMat);
      m.castShadow = shadows;
      this.threadGroup.add(m);
    };
    const zOnFlap = FLAP_Z + 0.0014;
    const zOnBody = FACE_Z + 0.0017;
    strand([
      new THREE.Vector3(CLASP_X - 0.003, yA + 0.005, zOnFlap),
      new THREE.Vector3(CLASP_X - 0.018, yA - 0.016, zOnFlap - 0.0002),
      new THREE.Vector3(CLASP_X - 0.011, claspY + 0.02, zOnBody + 0.0002),
      new THREE.Vector3(CLASP_X + 0.002, claspY + 0.001, zOnBody),
    ]);
    strand([
      new THREE.Vector3(CLASP_X + 0.003, yA + 0.005, zOnFlap),
      new THREE.Vector3(CLASP_X + 0.019, yA - 0.018, zOnFlap - 0.0002),
      new THREE.Vector3(CLASP_X + 0.012, claspY + 0.018, zOnBody + 0.0002),
      new THREE.Vector3(CLASP_X - 0.002, claspY + 0.001, zOnBody),
    ]);
    strand([
      new THREE.Vector3(CLASP_X + 0.001, claspY + 0.001, zOnBody),
      new THREE.Vector3(CLASP_X + 0.009, claspY - 0.02, zOnBody),
      new THREE.Vector3(CLASP_X + 0.004, claspY - 0.042, zOnBody),
    ]);

    // —— 两页 A4 简历：后台传了 PDF 就贴 PDF 那几页，否则用内置的文字排版 ——
    const uploaded = opts.pages ?? [];
    this.pageCount = uploaded.length > 0 ? uploaded.length : 2;
    const pageA = uploaded[0] ?? paintResumePage(0);
    const pageB = uploaded[1] ?? (uploaded.length > 0 ? pageA : paintResumePage(1));
    this.pageCanvases = uploaded;
    this.sheetMatA = this.makeSheetMaterial(pageA, shadows);
    this.sheetMatB = this.makeSheetMaterial(pageB, shadows);
    this.buildSheet(this.sheetAPivot, this.sheets, this.sheetMatA, SHEET_Z_A, shadows);
    this.buildSheet(this.sheetBPivot, this.sheets, this.sheetMatB, SHEET_Z_B, shadows);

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

  private makeSheetMaterial(canvas: HTMLCanvasElement, shadows: boolean): THREE.MeshStandardMaterial {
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
    this.pendingSwap = false;
  }

  public flyHome(duration = 0.66): void {
    this.flyStartPos.copy(this.group.position);
    this.flyStartQuat.copy(this.group.quaternion);
    this.flying = 'back';
    this.flightT = 0;
    this.flightDuration = duration;
    this.focused = false;
    // 收回口袋时翻回第一页，不然第二页会停在袋面外
    this.turnTarget = 0;
  }

  public isFocused(): boolean {
    return this.focused;
  }

  public isBusy(): boolean {
    return this.flying !== 'idle' || this.coverT > 0.001 || this.sheetT > 0.001;
  }

  /** PDF 延迟加载完成后，把已创建的纸张贴图替换为后台简历 */
  public setPages(pages: HTMLCanvasElement[]): void {
    if (pages.length === 0) return;
    this.pageCanvases = pages;
    this.pageCount = pages.length;
    this.nextPageIndex = 2;
    this.pendingSwap = false;
    const pageA = pages[0];
    const pageB = pages[1] ?? pageA;
    if (this.sheetMatA?.map) {
      this.sheetMatA.map.image = pageA;
      this.sheetMatA.map.needsUpdate = true;
    }
    if (this.sheetMatB?.map) {
      this.sheetMatB.map.image = pageB;
      this.sheetMatB.map.needsUpdate = true;
    }
  }

  /** 点纸张：翻到下一页 / 翻回来 */
  /** 里面有没有第二页可翻（只有一页的 PDF 就别提示「点纸张翻页」） */
  public canFlip(): boolean {
    return this.pageCount > 1;
  }

  public flipPage(): void {
    // 只有一页（后台那份 PDF 只有一页）就别翻，翻过去是同一张纸
    if (this.pageCount < 2) return;
    this.turnTarget = this.turnTarget > 0.5 ? 0 : 1;
    this.pendingSwap = true;
  }

  /** 翻页停下后，把刚转到背面的那张纸换成还没读到的那一页（PDF 三页以上才用得到） */
  private mountPendingPage(): void {
    if (!this.pendingSwap) return;
    if (this.turnT !== this.turnTarget) return; // 还在翻，等它停稳
    this.pendingSwap = false;
    const canvas = this.pageCanvases[this.nextPageIndex];
    if (!canvas) return;
    this.nextPageIndex += 1;
    const mat = this.turnTarget === 1 ? this.sheetMatA : this.sheetMatB;
    const tex = mat?.map;
    if (!tex) return;
    tex.image = canvas;
    tex.needsUpdate = true;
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
      this.sheetT = Math.min(1, this.sheetT + dt / SHEET_OUT_DURATION);
    } else if (!this.focused) {
      this.sheetT = Math.max(0, this.sheetT - dt / SHEET_IN_DURATION);
    }

    // 4. 翻页
    const turnSpeed = dt / 0.62;
    if (this.turnT < this.turnTarget) this.turnT = Math.min(this.turnTarget, this.turnT + turnSpeed);
    else if (this.turnT > this.turnTarget) this.turnT = Math.max(this.turnTarget, this.turnT - turnSpeed);

    this.mountPendingPage();

    const coverEase = easeInOut(this.coverT);
    const sheetEase = easeInOut(this.sheetT);
    const turnEase = easeInOut(this.turnT);

    this.coverPivot.rotation.x = FLAP_OPEN * coverEase;
    // 解开绕线：线往袋身扣上缩回去，不留一根悬空的"提手"
    this.threadGroup.scale.set(1, 1 - 0.66 * coverEase, 1);
    // 翻盖掀到一半时整体往前递一点，像纸片被手指带起来，不至于糊在袋口
    this.coverPivot.position.z = FLAP_Z + 0.016 * coverEase;
    this.coverPivot.position.y = FOLD_H / 2 - 0.0012 + 0.004 * coverEase;

    // 袋子往后下方让一点，让抽出来的纸占满画面
    this.body.position.set(0, -0.02 * sheetEase, -0.05 * sheetEase);
    this.body.rotation.x = 0.06 * sheetEase;

    // 第一页退到第二页后面（不是像书本那样绕脊翻：翘起来的下半页会穿到前面去）
    this.sheetAPivot.rotation.x = 0;
    this.sheetAPivot.rotation.z = 0.055 * turnEase;
    this.sheetAPivot.position.y = 0.009 * turnEase;
    this.sheetAPivot.position.z = SHEET_Z_A - 0.014 * turnEase;
    // 第二页顶到最前面
    this.sheetBPivot.position.z = SHEET_Z_B + (SHEET_Z_A + 0.0016 - SHEET_Z_B) * turnEase;
    // 抽纸：先竖直往上拔出袋口（露出得越多越好），再整体往前递到袋外，最后才落回原高度
    const rise = easeInOut(clamp01(this.sheetT / SHEET_RISE_END)) * SHEET_RISE;
    const forward = easeInOut(
      clamp01((this.sheetT - SHEET_FORWARD_START) / (SHEET_FORWARD_END - SHEET_FORWARD_START))
    );
    const drop =
      easeInOut(clamp01((this.sheetT - SHEET_DROP_START) / (1 - SHEET_DROP_START))) * SHEET_RISE;
    this.sheets.position.set(
      0,
      rise - drop,
      forward * SHEET_FORWARD + 0.004 * Math.sin(Math.PI * turnEase)
    );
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

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

// ———————————————————— 贴图绘制 ————————————————————

const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const SONG = '"Songti SC", "STSong", "SimSun", serif';

/** 铺一层牛皮纸：底色 + 斑驳 + 纤维 + 边缘压暗 */
function kraftBase(ctx: CanvasRenderingContext2D, W: number, H: number, seedTone: number): void {
  ctx.fillStyle = '#b2874f';
  ctx.fillRect(0, 0, W, H);

  // 大块的深浅不均（纸浆分布本来就匀不了）
  for (let i = 0; i < 26; i++) {
    const r = 90 + Math.random() * 260;
    const cx = Math.random() * W;
    const cy = Math.random() * H;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    const dark = Math.random() > 0.45;
    g.addColorStop(0, dark ? 'rgba(122,86,44,0.10)' : 'rgba(240,219,180,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // 纸纤维：横向短丝
  ctx.globalAlpha = 0.5;
  for (let i = 0; i < 1600; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    const w = 4 + Math.random() * 46;
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(120,84,42,0.10)' : 'rgba(246,226,190,0.09)';
    ctx.fillRect(x, y, w, 1.2);
  }
  // 一点点粗纤维
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * W;
    const y = Math.random() * H;
    ctx.strokeStyle = Math.random() > 0.5 ? 'rgba(108,74,36,0.16)' : 'rgba(250,232,198,0.14)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + 10, y - 2 + Math.random() * 4, x + 20 + Math.random() * 26, y + Math.random() * 3);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // 边缘压暗 + 少量白毛边：纸是裁出来的，边口会泛白
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(58,38,16,0.22)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);

  ctx.globalAlpha = 0.5 + seedTone * 0.1;
  ctx.strokeStyle = 'rgba(246,232,206,0.5)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(1.2, 1.2, W - 2.4, H - 2.4);
  ctx.globalAlpha = 1;
}

/**
 * 袋身正面：「档 案 袋」四个宋体字、题名横线、竖排编号、右下红章。
 * 上面那块（顶部约 1/5）会被翻盖盖住，所以只在那儿留一枚斜盖的淡章。
 */
function paintFolderFace(): HTMLCanvasElement {
  const W = 1024;
  const H = 1400;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  kraftBase(ctx, W, H, 0);

  // 三边压合的那道线（距边 SEAM）
  const seamX = Math.round((SEAM / FOLD_W) * W);
  const seamY = Math.round((SEAM / FOLD_H) * H);
  ctx.strokeStyle = 'rgba(92,62,28,0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(seamX, seamY, W - seamX * 2, H - seamY * 2);
  ctx.strokeStyle = 'rgba(250,234,206,0.35)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(seamX + 2, seamY + 2, W - (seamX + 2) * 2, H - (seamY + 2) * 2);

  // 翻盖压过的那一圈痕
  const flapPx = Math.round((FLAP_H / FOLD_H) * H);
  ctx.strokeStyle = 'rgba(88,58,24,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(seamX, flapPx + 4);
  ctx.quadraticCurveTo(W / 2, flapPx + 26, W - seamX, flapPx + 4);
  ctx.stroke();

  // 盖住那块里的一枚斜章（翻起来才看得见）
  ctx.save();
  ctx.translate(690, 150);
  ctx.rotate(-0.22);
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = '#a3352b';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 92, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 78, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#a3352b';
  ctx.font = `700 46px ${SONG}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('归 档', 0, -6);
  ctx.font = `500 26px ${SONG}`;
  ctx.fillText('PERSONAL', 0, 46);
  ctx.restore();

  // 主标题
  ctx.fillStyle = 'rgba(36,26,14,0.86)';
  ctx.font = `700 96px ${SONG}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.letterSpacing = '34px';
  ctx.fillText('档 案 袋', W / 2 - 15, 470);
  ctx.letterSpacing = '0px';

  // 一条长横线 + 小字「题　名」
  ctx.strokeStyle = 'rgba(46,32,16,0.5)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(150, 604);
  ctx.lineTo(W - 150, 604);
  ctx.stroke();
  ctx.fillStyle = 'rgba(46,32,16,0.5)';
  ctx.font = `500 34px ${SONG}`;
  ctx.textAlign = 'left';
  ctx.fillText('题　名', 150, 574);

  // 竖排「编　号」两栏
  ctx.save();
  ctx.translate(W - 96, 700);
  ctx.font = `500 34px ${SONG}`;
  ctx.textAlign = 'center';
  const col = ['编', '号'];
  col.forEach((ch, i) => ctx.fillText(ch, 0, i * 46));
  ctx.restore();

  // 右下红章
  ctx.save();
  ctx.translate(806, 1210);
  ctx.rotate(-0.15);
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = '#a8352a';
  ctx.fillStyle = '#a8352a';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(0, 0, 108, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(0, 0, 94, 0, Math.PI * 2);
  ctx.stroke();
  ctx.font = `700 52px ${SONG}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('个 人', 0, -22);
  ctx.fillText('档 案', 0, 34);
  ctx.font = `500 20px ${SONG}`;
  ctx.fillText('RESUME', 0, 84);
  ctx.restore();

  // 底部小字
  ctx.fillStyle = 'rgba(52,36,18,0.55)';
  ctx.font = `400 30px ${SONG}`;
  ctx.textAlign = 'left';
  ctx.fillText('请勿折叠 · 勿受潮', 150, 1300);
  ctx.textAlign = 'right';
  ctx.fillText('保存期限　长期', W - 150, 1300);

  return c;
}

/** 翻盖正面：牛皮纸 + 一圈压合线 + 扣子周围的压痕，几乎不印字 */
function paintFlap(): HTMLCanvasElement {
  const W = 1024;
  const H = Math.round((FLAP_H / FOLD_H) * 1400); // 284
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  kraftBase(ctx, W, H, 1);

  // 压合边（翻盖四周压出来的那圈）
  const pad = 26;
  ctx.strokeStyle = 'rgba(92,62,28,0.38)';
  ctx.lineWidth = 2;
  ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);

  // 扣子底下的压痕
  const cx = ((CLASP_X + (FOLD_W - 0.004) / 2) / (FOLD_W - 0.004)) * W;
  const cy = H * 0.52;
  ctx.strokeStyle = 'rgba(80,52,22,0.32)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, 44, 0, Math.PI * 2);
  ctx.stroke();

  // 右侧竖排小字
  ctx.fillStyle = 'rgba(48,32,14,0.45)';
  ctx.font = `500 22px ${SONG}`;
  ctx.textAlign = 'center';
  ['卷', '宗'].forEach((ch, i) => ctx.fillText(ch, W - 92, H * 0.5 + i * 30));

  return c;
}

/** 翻盖背面：掀起来正对镜头的那面，纸色略深，有一条折痕 + 一枚淡印 */
function paintFlapBack(): HTMLCanvasElement {
  const W = 1024;
  const H = Math.round((FLAP_H / FOLD_H) * 1400);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  kraftBase(ctx, W, H, 2);

  // 折痕
  ctx.strokeStyle = 'rgba(70,46,20,0.26)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, H * 0.34);
  ctx.lineTo(W - 40, H * 0.32);
  ctx.stroke();

  // 淡淡的印刷
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = 'rgba(56,38,18,0.5)';
  ctx.font = `500 30px ${SONG}`;
  ctx.textAlign = 'center';
  ctx.fillText('个 人 档 案 · 请 勿 折 叠', W / 2, H * 0.66);
  ctx.font = `400 20px ${FONT}`;
  ctx.fillText('PERSONAL DOSSIER', W / 2, H * 0.82);
  ctx.restore();

  return c;
}

/** 袋面上那张白标签：手写「简 历」+ 双线框，纸边有点翘 */
function paintLabel(): HTMLCanvasElement {
  const W = 512;
  const H = 200;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#f2ead8';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.08;
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? '#9a8f76' : '#ffffff';
    ctx.fillRect(Math.random() * W, Math.random() * H, 1.6, 1.6);
  }
  ctx.globalAlpha = 1;

  ctx.strokeStyle = 'rgba(38,30,20,0.75)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, W - 36, H - 36);
  ctx.lineWidth = 1.4;
  ctx.strokeRect(30, 30, W - 60, H - 60);

  ctx.fillStyle = 'rgba(28,22,14,0.88)';
  ctx.font = `700 104px ${SONG}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.letterSpacing = '16px';
  ctx.fillText('简 历', W / 2 - 8, H / 2 + 2);
  ctx.letterSpacing = '0px';

  return c;
}

/** 翻盖是挖出来的形状（底边浅 V），默认 UV 用的是世界坐标，这里换成 0..1 */
function remapFlapUV(geo: THREE.BufferGeometry, halfW: number): void {
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + halfW) / (halfW * 2), 1 + pos.getY(i) / FLAP_H);
  }
  uv.needsUpdate = true;
}
