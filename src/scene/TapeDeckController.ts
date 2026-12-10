import * as THREE from 'three';
import { BUILTIN_PROJECTS as PROJECTS, type ProjectItem } from '../config/projects';

export type TapeDeckPhase = 'idle' | 'ejecting' | 'inserting' | 'reading' | 'loaded';

interface TapeRig {
  project: ProjectItem;
  group: THREE.Group;
  homePos: THREE.Vector3;
  homeQuat: THREE.Quaternion;
  hoverOffset: number;
}

export interface TapeDeckEvents {
  onPhaseChange?: (phase: TapeDeckPhase, project: ProjectItem | null) => void;
  onLoaded?: (project: ProjectItem) => void;
  onEjected?: () => void;
}

/**
 * 作品带机械控制器：
 * - 为桌面 3 盘作品带贴上清晰的项目短标题标签
 * - 支持悬停微抬、平滑入仓、退旧带归位
 * - 连点多盘带时严格排队收尾，避免槽口与带架重复物件
 */
export class TapeDeckController {
  private readonly rigs = new Map<string, TapeRig>();
  private readonly reducedMotion: boolean;
  private readonly events: TapeDeckEvents;

  // 并排卧式主机读带槽口位于 Three.js (0.105, 0.835, -0.923)
  private readonly slotApproachPos = new THREE.Vector3(0.105, 0.835, -0.76);
  private readonly slotInsertedPos = new THREE.Vector3(0.105, 0.835, -0.96);
  private readonly slotQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0));

  private phase: TapeDeckPhase = 'idle';
  private activeProjectId: string | null = null;
  private queuedProjectId: string | null = null;
  private hoveredProjectId: string | null = null;

  // 当前动画状态
  private animatingRig: TapeRig | null = null;
  private animType: 'insert' | 'eject' | null = null;
  private animElapsed = 0;
  private animDuration = 0.85;
  private readingTimer = 0;

  constructor(events: TapeDeckEvents = {}) {
    this.events = events;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  public bindSceneObjects(root: THREE.Object3D): THREE.Object3D[] {
    const interactiveMeshes: THREE.Object3D[] = [];
    root.updateMatrixWorld(true);

    // 自动读取主机读带槽 pc_tape_slot 的真实世界坐标（兼容用户在 Blender 中移动主机）
    const slotMesh = root.getObjectByName('pc_tape_slot');
    if (slotMesh) {
      const slotBox = new THREE.Box3().setFromObject(slotMesh);
      const slotCenter = slotBox.getCenter(new THREE.Vector3());
      const slotWorldQuat = new THREE.Quaternion();
      slotMesh.getWorldQuaternion(slotWorldQuat);
      const slotForward = new THREE.Vector3(0, 0, 1).applyQuaternion(slotWorldQuat).normalize();

      this.slotQuat.copy(slotWorldQuat);
      this.slotInsertedPos.copy(slotCenter).addScaledVector(slotForward, -0.035);
      this.slotApproachPos.copy(slotCenter).addScaledVector(slotForward, 0.165);
    }

    for (const project of PROJECTS) {
      const body = root.getObjectByName(project.tapeMeshName) as THREE.Mesh | undefined;
      const label = root.getObjectByName(project.labelMeshName) as THREE.Mesh | undefined;
      if (!body) continue;

      // 若用户在 Blender 中对作品带执行过 Apply Location（导致顶点在世界坐标、position 为 0），自动将几何顶点归中到自身中心
      body.geometry.computeBoundingBox();
      if (body.geometry.boundingBox) {
        const localCenter = body.geometry.boundingBox.getCenter(new THREE.Vector3());
        if (localCenter.lengthSq() > 1e-4) {
          body.geometry.translate(-localCenter.x, -localCenter.y, -localCenter.z);
          localCenter.applyQuaternion(body.quaternion);
          body.position.add(localCenter);
        }
      }

      if (label) {
        label.geometry.computeBoundingBox();
        if (label.geometry.boundingBox) {
          const lblCenter = label.geometry.boundingBox.getCenter(new THREE.Vector3());
          if (lblCenter.lengthSq() > 1e-4) {
            label.geometry.translate(-lblCenter.x, -lblCenter.y, -lblCenter.z);
            lblCenter.applyQuaternion(label.quaternion);
            label.position.add(lblCenter);
          }
        }
      }

      const parent = body.parent ?? root;
      const group = new THREE.Group();
      group.name = `tape_rig_${project.id}`;
      group.position.copy(body.position);
      group.quaternion.copy(body.quaternion);
      parent.add(group);

      // 将 body 与 label 挂入同一个 rig group，保持原有相对偏移
      const bodyWorldPos = body.position.clone();
      const bodyInvQuat = body.quaternion.clone().invert();

      body.position.set(0, 0, 0);
      body.quaternion.identity();
      group.add(body);
      interactiveMeshes.push(body);

      if (label) {
        const relPos = label.position.clone().sub(bodyWorldPos).applyQuaternion(bodyInvQuat);
        label.position.copy(relPos);
        label.quaternion.premultiply(bodyInvQuat);
        group.add(label);
        interactiveMeshes.push(label);

        // 给每盘作品带贴上清晰可读的项目短标题标签贴片
        this.attachTapeLabelOverlay(label, project);
      }

      this.rigs.set(project.id, {
        project,
        group,
        homePos: group.position.clone(),
        homeQuat: group.quaternion.clone(),
        hoverOffset: 0,
      });
    }

    return interactiveMeshes;
  }

  private attachTapeLabelOverlay(labelMesh: THREE.Mesh, project: ProjectItem): void {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 48;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ede3cf';
    ctx.fillRect(0, 0, 256, 48);

    // 左侧项目色条
    ctx.fillStyle = project.accentColor;
    ctx.fillRect(0, 0, 14, 48);

    ctx.fillStyle = '#201a14';
    ctx.font = '600 20px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(project.shortTitle, 24, 25);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
    labelMesh.geometry.computeBoundingBox();
    const bb = labelMesh.geometry.boundingBox;
    const frontZ = bb ? bb.max.z + 0.0012 : 0.0026;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.104, 0.0135), mat);
    plane.position.set(0, 0, frontZ);
    labelMesh.add(plane);
  }

  public getPhase(): TapeDeckPhase {
    return this.phase;
  }

  public getActiveProject(): ProjectItem | null {
    if (!this.activeProjectId) return null;
    return this.rigs.get(this.activeProjectId)?.project ?? null;
  }

  public setHoveredProject(projectId: string | null): void {
    this.hoveredProjectId = projectId;
  }

  /**
   * 选中一盘作品带：
   * - 若正在动画中，记录为 queuedProjectId，当前动作完成后立即处理最新选择
   * - 若槽内已有旧带，先退带再插入新带
   * - 若选中的正是当前已在槽内的带，直接触发 onLoaded（方便再次推近屏幕）
   */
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
    this.animDuration = this.reducedMotion ? 0.06 : 0.85;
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
    this.animDuration = this.reducedMotion ? 0.06 : 0.65;
    this.phase = 'ejecting';
    this.events.onPhaseChange?.('ejecting', rig.project);
  }

  public update(dt: number): void {
    // 1. 带架悬停微微抬起反馈
    for (const [id, rig] of this.rigs.entries()) {
      const isIdleOnRack = id !== this.activeProjectId;
      if (!isIdleOnRack) continue;
      const targetHover = this.hoveredProjectId === id ? 0.014 : 0;
      rig.hoverOffset = THREE.MathUtils.lerp(rig.hoverOffset, targetHover, Math.min(1, dt * 12));
      rig.group.position.copy(rig.homePos);
      rig.group.position.y += rig.hoverOffset;
      rig.group.quaternion.copy(rig.homeQuat);
    }

    // 2. 入仓 / 退带机械动画
    if (this.animatingRig && this.animType) {
      this.animElapsed += dt;
      const rawT = Math.min(1, this.animElapsed / this.animDuration);

      if (this.animType === 'insert') {
        this.applyInsertPose(this.animatingRig, rawT);
        if (rawT >= 1) {
          const proj = this.animatingRig.project;
          this.animatingRig = null;
          this.animType = null;

          // 如果用户在入仓途中又点了别的带或退带，立刻处理排队指令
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

          // 进入简短读带状态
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

    // 3. 读带倒计时结束 -> 正式进入已加载状态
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
        if (proj) {
          this.events.onLoaded?.(proj);
        }
      }
    }
  }

  private applyInsertPose(rig: TapeRig, t: number): void {
    // 0 ~ 0.62：离开带架抬起并平移转正到读带口正前方；0.62 ~ 1.0：沿水平直线推入读带槽
    if (t < 0.62) {
      const u = easeInOutCubic(t / 0.62);
      rig.group.position.lerpVectors(rig.homePos, this.slotApproachPos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.09;
      rig.group.quaternion.slerpQuaternions(rig.homeQuat, this.slotQuat, u);
    } else {
      const u = easeOutCubic((t - 0.62) / 0.38);
      rig.group.position.lerpVectors(this.slotApproachPos, this.slotInsertedPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    }
  }

  private applyEjectPose(rig: TapeRig, t: number): void {
    // 0 ~ 0.36：从槽口滑出；0.36 ~ 1.0：弧线归位到带架原位
    if (t < 0.36) {
      const u = easeOutCubic(t / 0.36);
      rig.group.position.lerpVectors(this.slotInsertedPos, this.slotApproachPos, u);
      rig.group.quaternion.copy(this.slotQuat);
    } else {
      const u = easeInOutCubic((t - 0.36) / 0.64);
      rig.group.position.lerpVectors(this.slotApproachPos, rig.homePos, u);
      rig.group.position.y += Math.sin(u * Math.PI) * 0.08;
      rig.group.quaternion.slerpQuaternions(this.slotQuat, rig.homeQuat, u);
    }
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
