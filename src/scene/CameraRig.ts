import * as THREE from 'three';
import { SITE_CONFIG } from '../config/siteConfig';

export type CameraMode = 'desk' | 'window' | 'monitor' | 'calculator' | 'deck' | 'resume';

interface OrbitLimits {
  minDist: number;
  maxDist: number;
  minYaw: number;
  maxYaw: number;
  minPitch: number;
  maxPitch: number;
}

export class CameraRig {
  public readonly camera: THREE.PerspectiveCamera;
  private mode: CameraMode = 'desk';
  private readonly reducedMotion: boolean;

  private readonly deskPos = new THREE.Vector3(...SITE_CONFIG.camera.deskPosition);
  private readonly deskTarget = new THREE.Vector3(...SITE_CONFIG.camera.deskTarget);
  private readonly monitorPos = new THREE.Vector3(...SITE_CONFIG.camera.monitorPosition);
  private readonly monitorTarget = new THREE.Vector3(...SITE_CONFIG.camera.monitorTarget);
  private readonly windowPos = new THREE.Vector3(...SITE_CONFIG.camera.windowPosition);
  private readonly windowTarget = new THREE.Vector3(...SITE_CONFIG.camera.windowTarget);
  private readonly calcPos = new THREE.Vector3();
  private readonly calcTarget = new THREE.Vector3();
  private readonly deckPos = new THREE.Vector3();
  private readonly deckTarget = new THREE.Vector3();
  /** 磁带机特写：机器在画面里占多宽（半宽），换算视角用 */
  private deckHalfWidth = 0.09;
  private readonly resumePos = new THREE.Vector3();
  private readonly resumeTarget = new THREE.Vector3();

  private currentPos = new THREE.Vector3().copy(this.deskPos);
  private currentTarget = new THREE.Vector3().copy(this.deskTarget);
  private targetPos = new THREE.Vector3().copy(this.deskPos);
  private targetLook = new THREE.Vector3().copy(this.deskTarget);

  private monitorWidth = 0.38;
  private deskFov: number = SITE_CONFIG.camera.deskFov;
  /** 竖屏时相机额外后退的距离：手机横向视野窄，只放宽 FOV 会显得贴脸，配合后退才自然 */
  private portraitZoom = 0;
  private targetFov = SITE_CONFIG.camera.deskFov;
  private transitionProgress = 1;
  private transitionDuration = 0.75;
  private useWindowArc = false;
  private startPos = new THREE.Vector3().copy(this.deskPos);
  private startTarget = new THREE.Vector3().copy(this.deskTarget);
  private startFov = SITE_CONFIG.camera.deskFov;

  // 桌面主视角：始终以显示器为中心（deskTarget），支持任意距离自适应范围的拖拽环绕与滚轮缩放
  private deskYaw = 0;
  private targetDeskYaw = 0;
  private deskPitch = 0;
  private targetDeskPitch = 0;
  private deskZoom = 0; // 负值拉近向显示器，正值拉远看全屋
  private targetDeskZoom = 0;
  private isDraggingDesk = false;
  private lastDragX = 0;
  private lastDragY = 0;

  // 桌面微弱指针视差
  private pointerX = 0;
  private pointerY = 0;

  // 窗前小幅视角转动（始终保持在室内窗框视野内）
  private windowYaw = 0;
  private windowPitch = -0.06;
  private isDraggingWindow = false;

  private onModeChange?: (mode: CameraMode) => void;
  private onTransitionSettled?: (mode: CameraMode) => void;

  constructor(
    aspect: number,
    onModeChange?: (mode: CameraMode) => void,
    onTransitionSettled?: (mode: CameraMode) => void
  ) {
    this.camera = new THREE.PerspectiveCamera(SITE_CONFIG.camera.deskFov, aspect, 0.04, 120);
    this.deskFov = this.computeDeskFov(aspect);
    this.portraitZoom = aspect < 0.8 ? 0.35 : 0;
    this.deskZoom = this.portraitZoom;
    this.targetDeskZoom = this.portraitZoom;
    this.camera.fov = this.deskFov;
    this.targetFov = this.deskFov;
    this.startFov = this.deskFov;
    this.camera.updateProjectionMatrix();
    this.camera.position.copy(this.deskPos);
    this.camera.lookAt(this.deskTarget);
    this.onModeChange = onModeChange;
    this.onTransitionSettled = onTransitionSettled;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * 从实际加载的 GLB 场景同步显示器与窗户的真实世界坐标：
   * 用户在 Blender 中微调显示器或窗户位置后，镜头旋转中心与特写机位自动跟随。
   */
  public syncSceneAnchors(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);

    const crtScreen = root.getObjectByName('crt_screen') ?? root.getObjectByName('crt_monitor');
    if (crtScreen) {
      const box = new THREE.Box3().setFromObject(crtScreen);
      const center = box.getCenter(new THREE.Vector3());
      this.monitorWidth = box.max.x - box.min.x;
      const defaultOffset = new THREE.Vector3().subVectors(this.deskPos, this.deskTarget);

      // 计算显示器屏幕正前方朝向（本地 +Z 轴转世界方向）
      const worldQuat = new THREE.Quaternion();
      crtScreen.getWorldQuaternion(worldQuat);
      const screenForward = new THREE.Vector3(0, 0, 1).applyQuaternion(worldQuat).normalize();
      if (screenForward.z < 0.2 && Math.abs(screenForward.x) < 0.2) {
        screenForward.set(0, 0, 1);
      }

      // 默认机位整体往左下挪一点：磁带机和磁带盒放在桌面左前角，
      // 不挪的话这一组会被画面左边缘和下边缘切掉一半
      const framing = new THREE.Vector3(...SITE_CONFIG.camera.deskFramingOffset);
      this.deskTarget.copy(center).add(framing);
      this.deskPos.copy(center).add(defaultOffset).add(framing);

      this.monitorTarget.copy(center);
      // 屏幕特写距离：0.57 → 0.44。屏幕在画面里的占比从约 54% 宽提到约 73% 宽，
      // 菜单栏、窗口标题栏和内容都更清楚，再近就会把机壳和荧幕圆角挤进画面边缘
      this.monitorPos.copy(center).addScaledVector(screenForward, 0.44);

      if (this.mode === 'desk' && this.transitionProgress >= 1) {
        this.currentTarget.copy(this.deskTarget);
      }
    }

    const winMesh = root.getObjectByName('window_interactive');
    if (winMesh) {
      const box = new THREE.Box3().setFromObject(winMesh);
      const winCenter = box.getCenter(new THREE.Vector3());
      this.windowPos.set(winCenter.x, Math.min(1.48, winCenter.y - 0.05), winCenter.z + 0.41);
      this.windowTarget.set(winCenter.x, winCenter.y - 0.14, winCenter.z - 2.2);
    }
  }

  private getBaseDistance(): number {
    return this.deskPos.distanceTo(this.deskTarget);
  }

  /**
   * 根据当前镜头到显示器的距离，动态计算宽裕、顺滑且不穿墙的环绕移动范围：
   * - 支持大幅度左右环视（总横向环绕角约 100° ~ 125°）：既能大幅转到左侧看整个窗景与右侧阅读角，也能大幅转到右侧看整张书桌、电话、手作架与洞洞板
   * - 支持从低平视一直拉高到约 36° 俯瞰桌面全景
   */
  private getAdaptiveLimits(dist: number): OrbitLimits {
    const minDist = 0.55;
    // 后退上限：3.30 → 2.20 → 1.70 → 1.20。1.20 大约卡在「桌子占满画面、还能看见窗景」的位置，
    // 再往外拉就会露出地板、转椅，像退到房间中间，桌面反而变小
    const maxDist = 1.20;
    const clampedDist = THREE.MathUtils.clamp(dist, minDist, maxDist);
    const t = (clampedDist - minDist) / (maxDist - minDist); // 0 = 最近，1 = 最远

    // yaw 减小时相机向 -X（左侧）大幅环绕；yaw 增大时相机向 +X（房间中央与右侧阅读区）大幅环绕
    const minYaw = THREE.MathUtils.lerp(-0.88, -0.58, t);
    const maxYaw = THREE.MathUtils.lerp(1.30, 1.02, t);
    const minPitch = THREE.MathUtils.lerp(-0.22, -0.26, t);
    const maxPitch = THREE.MathUtils.lerp(0.64, 0.48, t);

    return { minDist, maxDist, minYaw, maxYaw, minPitch, maxPitch };
  }

  private clampTargetsToCurrentDistance(): void {
    const baseDist = this.getBaseDistance();
    const prelimLimits = this.getAdaptiveLimits(baseDist + this.targetDeskZoom);
    this.targetDeskZoom = THREE.MathUtils.clamp(
      this.targetDeskZoom,
      prelimLimits.minDist - baseDist,
      prelimLimits.maxDist - baseDist
    );
    const limits = this.getAdaptiveLimits(baseDist + this.targetDeskZoom);
    this.targetDeskYaw = THREE.MathUtils.clamp(this.targetDeskYaw, limits.minYaw, limits.maxYaw);
    this.targetDeskPitch = THREE.MathUtils.clamp(this.targetDeskPitch, limits.minPitch, limits.maxPitch);
  }

  public getMode(): CameraMode {
    return this.mode;
  }

  public isSettled(): boolean {
    return this.transitionProgress >= 1;
  }

  public setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.deskFov = this.computeDeskFov(aspect);
    this.portraitZoom = aspect < 0.8 ? 0.35 : 0;
    if (this.mode === 'monitor') {
      this.targetFov = this.getMonitorFov();
      if (this.transitionProgress >= 1) this.camera.fov = this.targetFov;
    } else if (this.mode === 'deck') {
      this.targetFov = this.getDeckFov();
      if (this.transitionProgress >= 1) this.camera.fov = this.targetFov;
    } else if (this.transitionProgress >= 1) {
      // 竖屏手机上保持横向视野不丢：按宽高比换算出更大的垂直 FOV，否则只能看到桌子中间一小块
      this.targetFov = this.mode === 'desk' ? this.deskFov : SITE_CONFIG.camera.windowFov;
      this.camera.fov = this.targetFov;
      if (this.mode === 'desk') {
        this.targetDeskZoom = this.portraitZoom;
        this.deskZoom = this.portraitZoom;
      }
    }
    this.camera.updateProjectionMatrix();
  }

  /**
   * 以「横向视野恒定」为目标换算垂直 FOV：
   * 16:9 桌面上约等于原来的 45°，越接近竖屏垂直 FOV 越大（上限 78°，再大就会明显透视变形）。
   */
  private computeDeskFov(aspect: number): number {
    const targetHorizontalFov = 68;
    const vRaw = THREE.MathUtils.radToDeg(
      2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(targetHorizontalFov) / 2) / Math.max(aspect, 0.35))
    );
    return THREE.MathUtils.clamp(vRaw, SITE_CONFIG.camera.deskFov, 78);
  }

  private getMonitorFov(): number {
    const distance = this.monitorPos.distanceTo(this.monitorTarget);
    const halfWidth = this.monitorWidth * 0.59; // Leave room for the bezel and the nearer curve.
    const fitFov = THREE.MathUtils.radToDeg(2 * Math.atan(halfWidth / (distance * this.camera.aspect)));
    return Math.max(SITE_CONFIG.camera.monitorFov, fitFov);
  }

  public setPointerNormalized(nx: number, ny: number): void {
    this.pointerX = THREE.MathUtils.clamp(nx, -1, 1);
    this.pointerY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  public beginDeskDrag(clientX: number, clientY: number): void {
    if (this.mode !== 'desk') return;
    this.isDraggingDesk = true;
    this.lastDragX = clientX;
    this.lastDragY = clientY;
  }

  public moveDeskDrag(clientX: number, clientY: number): void {
    if (!this.isDraggingDesk || this.mode !== 'desk') return;
    const dx = clientX - this.lastDragX;
    const dy = clientY - this.lastDragY;
    this.lastDragX = clientX;
    this.lastDragY = clientY;

    // 灵敏度随视距微调：近距离更细腻，远距离顺畅跟手
    const dist = this.getBaseDistance() + this.targetDeskZoom;
    const sensScale = THREE.MathUtils.lerp(0.85, 1.05, THREE.MathUtils.clamp((dist - 0.76) / 2.1, 0, 1));

    this.targetDeskYaw -= dx * 0.0019 * sensScale;
    this.targetDeskPitch += dy * 0.0015 * sensScale;
    this.clampTargetsToCurrentDistance();
  }

  public endDeskDrag(): void {
    this.isDraggingDesk = false;
  }

  public isDeskDragging(): boolean {
    return this.isDraggingDesk;
  }

  /**
   * 以显示器为中心沿视线方向滚轮拉近/拉远，并实时同步当前距离下的安全旋转边界
   */
  public zoomDeskBy(deltaY: number): void {
    if (this.mode !== 'desk') return;
    this.targetDeskZoom += deltaY * 0.0011;
    this.clampTargetsToCurrentDistance();
  }

  public beginWindowDrag(clientX: number, clientY: number): void {
    if (this.mode !== 'window') return;
    this.isDraggingWindow = true;
    this.lastDragX = clientX;
    this.lastDragY = clientY;
  }

  public moveWindowDrag(clientX: number, clientY: number): void {
    if (!this.isDraggingWindow || this.mode !== 'window') return;
    const dx = clientX - this.lastDragX;
    const dy = clientY - this.lastDragY;
    this.lastDragX = clientX;
    this.lastDragY = clientY;

    this.windowYaw = THREE.MathUtils.clamp(this.windowYaw - dx * 0.0022, -0.44, 0.44);
    this.windowPitch = THREE.MathUtils.clamp(this.windowPitch - dy * 0.0020, -0.34, 0.14);
  }

  public endWindowDrag(): void {
    this.isDraggingWindow = false;
  }

  public goToWindow(): void {
    if (this.mode === 'window') return;
    this.mode = 'window';
    this.isDraggingDesk = false;
    this.windowYaw = 0;
    this.windowPitch = -0.06;
    this.useWindowArc = true;
    this.startTransition(this.windowPos, this.windowTarget, SITE_CONFIG.camera.windowFov, 0.92);
    this.onModeChange?.('window');
  }

  /** 计算器特写：机位由调用方按计算器的世界坐标算好传进来 */
  public goToCalculator(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.8): void {
    if (this.mode === 'calculator') return;
    this.mode = 'calculator';
    this.isDraggingDesk = false;
    this.isDraggingWindow = false;
    this.useWindowArc = false;
    this.calcPos.copy(pos);
    this.calcTarget.copy(target);
    this.startTransition(pos, target, fov, duration);
    this.onModeChange?.('calculator');
  }

  /**
   * 磁带机特写：机位由调用方按磁带机的世界坐标算好传进来；
   * 视角按「机器在画面里占多宽」换算，竖屏也不会把机器裁掉。
   */
  public goToDeck(pos: THREE.Vector3, target: THREE.Vector3, halfWidth: number, duration = 0.85): void {
    if (this.mode === 'deck') return;
    this.mode = 'deck';
    this.isDraggingDesk = false;
    this.isDraggingWindow = false;
    this.useWindowArc = false;
    this.deckPos.copy(pos);
    this.deckTarget.copy(target);
    this.deckHalfWidth = halfWidth;
    this.startTransition(pos, target, this.getDeckFov(), duration);
    this.onModeChange?.('deck');
  }

  private getDeckFov(): number {
    const distance = this.deckPos.distanceTo(this.deckTarget);
    const fit = THREE.MathUtils.radToDeg(
      2 * Math.atan(this.deckHalfWidth / (distance * Math.max(this.camera.aspect, 0.3)))
    );
    return THREE.MathUtils.clamp(fit, 30, 72);
  }

  public goToMonitor(): void {
    if (this.mode === 'monitor') return;
    this.mode = 'monitor';
    this.isDraggingDesk = false;
    this.isDraggingWindow = false;
    this.useWindowArc = false;
    this.startTransition(this.monitorPos, this.monitorTarget, this.getMonitorFov(), 0.68);
    this.onModeChange?.('monitor');
  }

  /** 档案袋特写：机位由调用方按纸张大小算好传进来 */
  public goToResume(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.72): void {
    if (this.mode === 'resume') return;
    this.mode = 'resume';
    this.isDraggingDesk = false;
    this.isDraggingWindow = false;
    this.useWindowArc = false;
    this.resumePos.copy(pos);
    this.resumeTarget.copy(target);
    this.startTransition(pos, target, fov, duration);
    this.onModeChange?.('resume');
  }

  public returnToDesk(): void {
    if (this.mode === 'desk') return;
    const prev = this.mode;
    this.mode = 'desk';
    this.isDraggingWindow = false;
    this.isDraggingDesk = false;
    this.useWindowArc = prev === 'window';
    this.targetDeskYaw = 0;
    this.targetDeskPitch = 0;
    this.targetDeskZoom = this.portraitZoom;
    this.deskYaw = 0;
    this.deskPitch = 0;
    this.deskZoom = this.portraitZoom;
    this.startTransition(this.deskPos, this.deskTarget, this.deskFov, 0.72);
    this.onModeChange?.('desk');
  }

  private startTransition(pos: THREE.Vector3, look: THREE.Vector3, fov: number, duration: number): void {
    this.startPos.copy(this.currentPos);
    this.startTarget.copy(this.currentTarget);
    this.startFov = this.camera.fov;
    this.targetPos.copy(pos);
    this.targetLook.copy(look);
    this.targetFov = fov;
    this.transitionDuration = this.reducedMotion ? 0.001 : duration;
    this.transitionProgress = 0;
  }

  public update(dt: number): void {
    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + dt / this.transitionDuration);
      const t = easeInOutCubic(this.transitionProgress);

      this.currentPos.lerpVectors(this.startPos, this.targetPos, t);
      if (this.useWindowArc) {
        this.currentPos.y += Math.sin(t * Math.PI) * 0.07;
        this.currentPos.x += Math.sin(t * Math.PI) * 0.14;
      }

      this.currentTarget.lerpVectors(this.startTarget, this.targetLook, t);
      this.camera.fov = THREE.MathUtils.lerp(this.startFov, this.targetFov, t);
      this.camera.updateProjectionMatrix();

      if (this.transitionProgress >= 1) {
        this.onTransitionSettled?.(this.mode);
      }
    } else if (this.mode === 'desk') {
      this.clampTargetsToCurrentDistance();

      // 平滑阻尼追踪拖拽偏航、俯仰与滚轮缩放
      const smooth = Math.min(1, dt * 9);
      this.deskYaw = THREE.MathUtils.lerp(this.deskYaw, this.targetDeskYaw, smooth);
      this.deskPitch = THREE.MathUtils.lerp(this.deskPitch, this.targetDeskPitch, smooth);
      this.deskZoom = THREE.MathUtils.lerp(this.deskZoom, this.targetDeskZoom, smooth);

      // 严格以 CRT 显示器中心 deskTarget 为球面环绕枢轴
      const baseOffset = new THREE.Vector3().subVectors(this.deskPos, this.deskTarget);
      const baseDist = baseOffset.length();
      const baseElev = Math.asin(baseOffset.y / baseDist);
      const baseAzim = Math.atan2(baseOffset.x, baseOffset.z);

      const limits = this.getAdaptiveLimits(baseDist + this.deskZoom);
      const dist = THREE.MathUtils.clamp(baseDist + this.deskZoom, limits.minDist, limits.maxDist);
      const elev = THREE.MathUtils.clamp(baseElev + this.deskPitch, -0.12, 0.76);
      const yaw = baseAzim + THREE.MathUtils.clamp(this.deskYaw, limits.minYaw, limits.maxYaw);

      const parallax = this.reducedMotion || this.isDraggingDesk ? 0 : 1;
      const rawX = this.deskTarget.x + Math.sin(yaw) * Math.cos(elev) * dist + this.pointerX * 0.014 * parallax;
      const rawY = this.deskTarget.y + Math.sin(elev) * dist - this.pointerY * 0.009 * parallax;
      const rawZ = this.deskTarget.z + Math.cos(yaw) * Math.cos(elev) * dist;

      // 分区室内物理包络：仅在靠近后墙置物架/桌面正上方时避让家具，桌前开阔区放开到整间书房墙体内侧
      const minRoomX = rawZ < -0.50 ? -1.24 : -1.93;
      const maxRoomX = rawZ < 0.05 ? 1.58 : 1.68;
      const minRoomY = rawZ < -0.46 ? 0.84 : 0.66;
      const safeX = THREE.MathUtils.clamp(rawX, minRoomX, maxRoomX);
      const safeY = THREE.MathUtils.clamp(rawY, minRoomY, 2.48);
      const safeZ = THREE.MathUtils.clamp(rawZ, -0.62, 3.15);

      this.currentPos.set(safeX, safeY, safeZ);
      this.currentTarget.lerp(this.deskTarget, Math.min(1, dt * 8));
    } else if (this.mode === 'monitor') {
      this.currentPos.lerp(this.monitorPos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.monitorTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'calculator') {
      this.currentPos.lerp(this.calcPos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.calcTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'deck') {
      this.currentPos.lerp(this.deckPos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.deckTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'resume') {
      this.currentPos.lerp(this.resumePos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.resumeTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'window') {
      this.currentPos.lerp(this.windowPos, Math.min(1, dt * 6));
      const radius = 2.4;
      const lookX = this.windowPos.x + Math.sin(this.windowYaw) * radius;
      const lookY = this.windowPos.y + Math.sin(this.windowPitch) * radius;
      const lookZ = this.windowPos.z - Math.cos(this.windowYaw) * Math.cos(this.windowPitch) * radius;
      this.currentTarget.lerp(new THREE.Vector3(lookX, lookY, lookZ), Math.min(1, dt * 8));
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
