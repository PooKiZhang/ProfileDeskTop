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
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  hoverQuat: THREE.Quaternion;
  /** 悬停进度 0..1 */
  hover: number;
}

export interface FloppyDeckEvents {
  onPhaseChange?: (phase: FloppyPhase, project: ProjectItem | null) => void;
  onLoaded?: (project: ProjectItem) => void;
  onEjected?: () => void;
}

/** 软盘标准尺寸：90 × 94 × 3.3mm */
const DISK_W = 0.09;
const DISK_T = 0.0034;
const DISK_D = 0.094;

/** 悬停：朝人滑出来一截、后面翘起来，把盘面亮给镜头看 */
const HOVER_SLIDE = 0.07;
const HOVER_TILT = 0.5;
/** 翘起来时前半截会往下沉，抬这么多才不会穿进下面几盘 */
const HOVER_LIFT = 0.024;
/** 每一摞最多往后错开多远（盘多了就错得薄一点） */
const STAIR_MAX = 0.08;

/**
 * 软盘作品驱动器：
 * 模型里原本的三盘磁带（project_tape_1..3）在这里被换成 3.5 寸软盘——磁带的几何与贴图全部隐藏，
 * 原位换成程序化生成的软盘。后台新增的软盘也在这里生成：整摞按「楼梯」错开，每盘露出前一条边，
 * 上传的封面直接画在盘面上。
 * 选中后软盘从桌面飞起、立正、插进 Mac 机身正面的软驱口，读完再弹回原位。
 */
export class FloppyDeckController {
  private readonly rigs = new Map<string, DiskRig>();
  private readonly meshToProject = new Map<THREE.Object3D, ProjectItem>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private readonly reducedMotion: boolean;
  private readonly events: FloppyDeckEvents;

  private slotApproachPos = new THREE.Vector3();
  private slotInsertedPos = new THREE.Vector3();
  private slotQuat = new THREE.Quaternion();

  private phase: FloppyPhase = 'idle';
  private activeProjectId: string | null = null;
  private queuedProjectId: string | null = null;
  private hoveredProjectId: string | null = null;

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
    const projects = getProjects();
    root.updateMatrixWorld(true);
    const desk = root.getObjectByName('desk_top');
    const deskBox = desk ? new THREE.Box3().setFromObject(desk) : new THREE.Box3();

    // 原磁带所在区域：作为软盘堆的落点，避免自己另找一块空地
    const tapeBox = new THREE.Box3();
    const tapeBodies: THREE.Mesh[] = [];
    for (const project of projects) {
      const body = root.getObjectByName(project.tapeMeshName);
      if (body) {
        tapeBox.union(new THREE.Box3().setFromObject(body));
        if (body instanceof THREE.Mesh) tapeBodies.push(body);
      }
      // 旧标签贴片一并隐藏，避免和新软盘标签打架
      const label = root.getObjectByName(project.labelMeshName);
      if (label) label.visible = false;
    }
    for (const body of tapeBodies) body.visible = false;

    const stackCenter = tapeBox.isEmpty()
      ? new THREE.Vector3(0, 0, 0)
      : tapeBox.getCenter(new THREE.Vector3());
    const surfaceY = deskBox.isEmpty() ? stackCenter.y : deskBox.max.y;

    // 整摞按楼梯错开：越靠上的盘越往后，每盘露出前一条边，指得到、点得着
    // （错开量要盖过偏转和摆放误差，否则上面那盘会把下面那盘的前边盖住）
    const step = Math.min(0.013, STAIR_MAX / Math.max(1, projects.length - 1));
    const yaws = [-0.06, 0.02, 0.09];
    const jitters: Array<[number, number]> = [
      [-0.004, 0.001],
      [0.005, -0.001],
      [-0.002, 0.0005],
    ];
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), HOVER_TILT);

    projects.forEach((project, index) => {
      const group = new THREE.Group();
      group.name = `floppy_rig_${project.id}`;
      const disk = this.createDisk(project);
      disk.name = project.tapeMeshName;
      group.add(disk);

      const yaw = yaws[index % yaws.length];
      const [jx, jz] = jitters[index % jitters.length];
      group.position.set(
        stackCenter.x + jx,
        surfaceY + DISK_T / 2 + index * (DISK_T + 0.0011),
        stackCenter.z - index * step + jz
      );
      group.rotation.y = yaw;

      (desk?.parent ?? root).add(group);

      const homeQuat = group.quaternion.clone();
      this.rigs.set(project.id, {
        project,
        group,
        homePos: group.position.clone(),
        homeQuat,
        hoverQuat: homeQuat.clone().multiply(tilt),
        hover: 0,
      });
      this.meshToProject.set(disk, project);
      interactiveMeshes.push(disk);
    });

    this.bindSlot(root);
    return interactiveMeshes;
  }

  /**
   * 画出正面软盘：塑料外壳 + 金属滑盖 + 纸标签，全部烘进一张顶面贴图。
   * 后台上传了封面的，整张盘面就是那张封面（图片异步加载，加载完重画一次）。
   */
  private createDisk(project: ProjectItem): THREE.Mesh {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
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

    const plastic = new THREE.MeshStandardMaterial({ color: 0x2b2e36, roughness: 0.62, metalness: 0.06 });
    // 台灯只照亮桌面中部，右前角偏暗——给标签一点自发光，保证在暗处也能读清项目名
    const top = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0x555049),
      roughness: 0.58,
      metalness: 0.08,
    });
    const bottom = new THREE.MeshStandardMaterial({ color: 0x1c1c1f, roughness: 0.7 });
    const materials = [plastic, plastic, top, bottom, plastic, plastic];
    const geometry = new THREE.BoxGeometry(DISK_W, DISK_T, DISK_D);
    this.disposables.push(geometry, ...materials);

    // BoxGeometry 面序：+x, -x, +y, -y, +z, -z
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  /** 射线拾取到软盘时，悬停提示和点击都按这张盘的项目来 */
  public metaForMesh(object: THREE.Object3D | null): InteractiveTargetMeta | null {
    const project = object ? this.meshToProject.get(object) : undefined;
    if (!project) return null;
    return {
      id: project.tapeMeshName,
      label: `查看项目｜${project.title}`,
      action: 'tape',
      projectId: project.id,
    };
  }

  /**
   * 插盘目标取机箱正面那个宽槽（pc_slot_frame / pc_tape_slot）。
   * 3.5 寸盘是水平插进去的——盘面朝上、不翻面，所以目标姿态就是"放平"，只沿进深方向平移。
   * 槽口所在的薄片最小的一边就是进深方向，正负号取背离机箱中心的一侧。
   */
  private bindSlot(root: THREE.Object3D): void {
    const slot = root.getObjectByName('pc_slot_frame') ?? root.getObjectByName('pc_tape_slot');
    const body = root.getObjectByName('crt_base_stand') ?? root.getObjectByName('crt_monitor');
    if (!slot) return;

    const slotBox = new THREE.Box3().setFromObject(slot);
    if (slotBox.isEmpty()) return;
    const center = slotBox.getCenter(new THREE.Vector3());
    const size = slotBox.getSize(new THREE.Vector3());

    // 槽口是一块薄板：最薄的那一轴就是插入方向
    let dir: THREE.Vector3;
    if (size.x <= size.y && size.x <= size.z) dir = new THREE.Vector3(1, 0, 0);
    else if (size.z <= size.y) dir = new THREE.Vector3(0, 0, 1);
    else dir = new THREE.Vector3(0, 1, 0);

    if (body) {
      const bodyCenter = new THREE.Box3().setFromObject(body).getCenter(new THREE.Vector3());
      if (dir.dot(center.clone().sub(bodyCenter)) < 0) dir.negate();
    }
    dir.normalize();

    // 放平插进去：只消掉原位的轻微偏转，让盘沿正对槽口
    this.slotQuat.identity();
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

  public setHoveredProject(projectId: string | null): void {
    this.hoveredProjectId = projectId;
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
    this.activeProjectId = projectId;
    this.animatingRig = rig;
    this.animType = 'insert';
    this.animElapsed = 0;
    this.animDuration = this.reducedMotion ? 0.06 : 0.9;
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
    this.animDuration = this.reducedMotion ? 0.06 : 0.7;
    this.phase = 'ejecting';
    this.events.onPhaseChange?.('ejecting', rig.project);
  }

  public update(dt: number): void {
    // 1. 桌面上的软盘：指到哪盘，哪盘就朝人滑出来、翘起来亮出盘面
    for (const [id, rig] of this.rigs.entries()) {
      if (id === this.activeProjectId) continue;
      const target = this.hoveredProjectId === id && !this.animatingRig ? 1 : 0;
      rig.hover = THREE.MathUtils.lerp(rig.hover, target, Math.min(1, dt * 12));
      rig.group.position.copy(rig.homePos);
      rig.group.position.y += HOVER_LIFT * rig.hover;
      rig.group.position.z += HOVER_SLIDE * rig.hover;
      rig.group.quaternion.copy(rig.homeQuat).slerp(rig.hoverQuat, rig.hover);
    }

    // 2. 插盘 / 弹盘动画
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

  /** 0~0.55 抬起并立正到软驱口前，0.55~1 沿进深方向推入 */
  private applyInsertPose(rig: DiskRig, t: number): void {
    if (t < 0.55) {
      const u = easeInOutCubic(t / 0.55);
      rig.group.position.lerpVectors(rig.homePos, this.slotApproachPos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.075;
      rig.group.quaternion.slerpQuaternions(rig.homeQuat, this.slotQuat, u);
    } else {
      const u = easeOutCubic((t - 0.55) / 0.45);
      rig.group.position.lerpVectors(this.slotApproachPos, this.slotInsertedPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    }
  }

  private applyEjectPose(rig: DiskRig, t: number): void {
    if (t < 0.42) {
      const u = easeOutCubic(t / 0.42);
      rig.group.position.lerpVectors(this.slotInsertedPos, this.slotApproachPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    } else {
      const u = easeInOutCubic((t - 0.42) / 0.58);
      rig.group.position.lerpVectors(this.slotApproachPos, rig.homePos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.07;
      rig.group.quaternion.slerpQuaternions(this.slotQuat, rig.homeQuat, u);
    }
  }

  public dispose(): void {
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    for (const rig of this.rigs.values()) rig.group.removeFromParent();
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
