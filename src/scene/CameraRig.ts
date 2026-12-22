import * as THREE from 'three';
import { SITE_CONFIG } from '../config/siteConfig';

export type CameraMode = 'desk' | 'monitor' | 'calculator' | 'deck' | 'resume' | 'floppies' | 'photowall';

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
  private readonly calcPos = new THREE.Vector3();
  private readonly calcTarget = new THREE.Vector3();
  private readonly deckPos = new THREE.Vector3();
  private readonly deckTarget = new THREE.Vector3();
  /** 磁带机特写：机器在画面里占多宽（半宽），换算视角用 */
  private deckHalfWidth = 0.09;
  private readonly resumePos = new THREE.Vector3();
  private readonly resumeTarget = new THREE.Vector3();
  private readonly floppiesPos = new THREE.Vector3();
  private readonly floppiesTarget = new THREE.Vector3();
  private readonly photoWallPos = new THREE.Vector3();
  private readonly photoWallTarget = new THREE.Vector3();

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

  // 桌面预设机位的 ease-in-out 过渡（抽屉开合、左侧分区滚动时拥有丝滑的缓入缓出曲线）
  private presetProgress = 1;
  private presetDuration = 0.68;
  private presetStartYaw = 0;
  private presetStartPitch = 0;
  private presetStartZoom = 0;

  // 左侧抽屉压在全屏 3D 画布之上时，通过投影视口中心偏移让右侧露出的区域成为视觉中心，并以 ease-in-out 同步滑动
  private viewportW = Math.max(1, window.innerWidth);
  private viewportH = Math.max(1, window.innerHeight);
  private currentShiftX = 0;
  private currentShiftY = 0;
  private startShiftX = 0;
  private startShiftY = 0;
  private targetShiftX = 0;
  private targetShiftY = 0;
  private shiftProgress = 1;
  private shiftDuration = 0.64;

  // Site 抽屉悬停某个项目卡片时：保持在 desk 模式下，平滑推近聚焦到桌面对应软盘（移开时再 ease-in-out 退回原桌面机位）
  private deskPointFocused = false;
  private focusProgress = 1;
  private focusDuration = 0.56;
  private readonly focusStartPos = new THREE.Vector3();
  private readonly focusStartTarget = new THREE.Vector3();
  private focusStartFov = SITE_CONFIG.camera.deskFov;
  private readonly focusEndPos = new THREE.Vector3();
  private readonly focusEndTarget = new THREE.Vector3();
  private focusEndFov = 38;

  // 电脑特写与磁带机特写下的环绕偏移
  private monitorYaw = 0;
  private targetMonitorYaw = 0;
  private monitorPitch = 0;
  private targetMonitorPitch = 0;

  private deckYaw = 0;
  private targetDeckYaw = 0;
  private deckPitch = 0;
  private targetDeckPitch = 0;

  private isDraggingOrbit = false;
  private lastDragX = 0;
  private lastDragY = 0;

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

      // 默认机位：镜头正对显示器中心，屏幕在画面正中
      this.deskTarget.copy(center);
      this.deskPos.copy(center).add(defaultOffset);

      this.monitorTarget.copy(center);
      // 屏幕特写距离：0.385m + 34° FOV，屏幕高度占视口 ~74%，完整贴近 CRT 屏幕与凹槽边框（对齐参考特写图）
      this.monitorPos.copy(center).addScaledVector(screenForward, 0.385);

      if (this.mode === 'desk' && this.transitionProgress >= 1) {
        this.currentTarget.copy(this.deskTarget);
      }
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
    if (
      this.transitionProgress < 1 ||
      this.shiftProgress < 1 ||
      this.presetProgress < 1 ||
      this.focusProgress < 1
    ) {
      return false;
    }
    if (this.mode === 'desk') {
      return (
        Math.abs(this.targetDeskYaw - this.deskYaw) < 0.0008 &&
        Math.abs(this.targetDeskPitch - this.deskPitch) < 0.0008 &&
        Math.abs(this.targetDeskZoom - this.deskZoom) < 0.0008
      );
    }
    if (this.mode === 'monitor') {
      return (
        Math.abs(this.targetMonitorYaw - this.monitorYaw) < 0.0008 &&
        Math.abs(this.targetMonitorPitch - this.monitorPitch) < 0.0008
      );
    }
    if (this.mode === 'deck') {
      return (
        Math.abs(this.targetDeckYaw - this.deckYaw) < 0.0008 &&
        Math.abs(this.targetDeckPitch - this.deckPitch) < 0.0008
      );
    }
    return true;
  }

  /** 桌面视角下是否已经滚轮拉到最近距离（继续往前滚即可自动无缝切入电脑特写） */
  public isAtMinDeskZoom(): boolean {
    if (this.mode !== 'desk') return false;
    const baseDist = this.getBaseDistance();
    const limits = this.getAdaptiveLimits(baseDist + this.targetDeskZoom);
    return baseDist + this.targetDeskZoom <= limits.minDist + 0.015;
  }

  public setViewportSize(width: number, height: number): void {
    this.viewportW = Math.max(1, width);
    this.viewportH = Math.max(1, height);
    this.setAspect(this.viewportW / this.viewportH);
    this.applyCameraViewOffset();
  }

  /**
   * 设置 3D 光学中心相对全屏中心向右/向下的像素偏移（抽屉压在左侧时向右偏移，收起抽屉时回到 0），
   * 并用 cubic ease-in-out 平滑过渡，避免改变 canvas 尺寸产生跳变。
   */
  public setScreenCenterShift(shiftRightPx: number, shiftDownPx: number, animate = true, duration = 0.64): void {
    if (!animate || this.reducedMotion) {
      this.currentShiftX = shiftRightPx;
      this.currentShiftY = shiftDownPx;
      this.startShiftX = shiftRightPx;
      this.startShiftY = shiftDownPx;
      this.targetShiftX = shiftRightPx;
      this.targetShiftY = shiftDownPx;
      this.shiftProgress = 1;
      this.applyCameraViewOffset();
      return;
    }
    if (Math.abs(this.targetShiftX - shiftRightPx) < 0.5 && Math.abs(this.targetShiftY - shiftDownPx) < 0.5) {
      return;
    }
    this.startShiftX = this.currentShiftX;
    this.startShiftY = this.currentShiftY;
    this.targetShiftX = shiftRightPx;
    this.targetShiftY = shiftDownPx;
    this.shiftDuration = duration;
    this.shiftProgress = 0;
  }

  private applyCameraViewOffset(): void {
    // 特写模式（电脑屏幕/磁带机/简历袋/计算器）始终全屏居中，不套抽屉偏移
    if (this.mode !== 'desk' || (Math.abs(this.currentShiftX) < 0.25 && Math.abs(this.currentShiftY) < 0.25)) {
      if (this.camera.view && this.camera.view.enabled) {
        this.camera.clearViewOffset();
      }
      return;
    }
    this.camera.setViewOffset(
      this.viewportW,
      this.viewportH,
      -this.currentShiftX,
      -this.currentShiftY,
      this.viewportW,
      this.viewportH
    );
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
      if (this.mode === 'desk') {
        this.targetFov = this.deskFov;
        this.camera.fov = this.targetFov;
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
    const halfWidth = this.monitorWidth * 0.62;
    const fitFov = THREE.MathUtils.radToDeg(2 * Math.atan(halfWidth / (distance * this.camera.aspect)));
    return Math.max(SITE_CONFIG.camera.monitorFov, fitFov);
  }

  public beginDeskDrag(clientX: number, clientY: number): void {
    this.beginOrbitDrag(clientX, clientY);
  }

  public moveDeskDrag(clientX: number, clientY: number): void {
    this.moveOrbitDrag(clientX, clientY);
  }

  public endDeskDrag(): void {
    this.endOrbitDrag();
  }

  public isDeskDragging(): boolean {
    return this.isDraggingOrbit;
  }

  public beginOrbitDrag(clientX: number, clientY: number): void {
    if (this.mode !== 'desk' && this.mode !== 'monitor' && this.mode !== 'deck') return;
    this.isDraggingOrbit = true;
    this.lastDragX = clientX;
    this.lastDragY = clientY;
  }

  public moveOrbitDrag(clientX: number, clientY: number): void {
    if (!this.isDraggingOrbit) return;
    const dx = clientX - this.lastDragX;
    const dy = clientY - this.lastDragY;
    this.lastDragX = clientX;
    this.lastDragY = clientY;

    if (this.mode === 'desk') {
      if (this.deskPointFocused) this.clearDeskPointFocus(0.35);
      this.presetProgress = 1;
      const dist = this.getBaseDistance() + this.targetDeskZoom;
      const sensScale = THREE.MathUtils.lerp(0.85, 1.05, THREE.MathUtils.clamp((dist - 0.76) / 2.1, 0, 1));
      this.targetDeskYaw -= dx * 0.0019 * sensScale;
      this.targetDeskPitch += dy * 0.0015 * sensScale;
      this.clampTargetsToCurrentDistance();
    } else if (this.mode === 'monitor') {
      this.targetMonitorYaw = THREE.MathUtils.clamp(this.targetMonitorYaw - dx * 0.0016, -0.34, 0.34);
      this.targetMonitorPitch = THREE.MathUtils.clamp(this.targetMonitorPitch + dy * 0.0013, -0.2, 0.24);
    } else if (this.mode === 'deck') {
      this.targetDeckYaw = THREE.MathUtils.clamp(this.targetDeckYaw - dx * 0.0024, -0.72, 0.72);
      this.targetDeckPitch = THREE.MathUtils.clamp(this.targetDeckPitch + dy * 0.0018, -0.22, 0.34);
    }
  }

  public endOrbitDrag(): void {
    this.isDraggingOrbit = false;
  }

  public isOrbitDragging(): boolean {
    return this.isDraggingOrbit;
  }

  /**
   * 以显示器为中心沿视线方向滚轮拉近/拉远，并实时同步当前距离下的安全旋转边界
   */
  public zoomDeskBy(deltaY: number): void {
    if (this.mode !== 'desk') return;
    if (this.deskPointFocused) this.clearDeskPointFocus(0.35);
    this.presetProgress = 1;
    this.targetDeskZoom += deltaY * 0.0011;
    this.clampTargetsToCurrentDistance();
  }

  /**
   * 在保持 desk 模式与抽屉偏移的前提下，把右侧 3D 镜头推近聚焦到某件小物件（如悬停项目对应的软盘）
   */
  public focusDeskPoint(pos: THREE.Vector3, target: THREE.Vector3, fov = 38, duration = 0.56): void {
    if (this.mode !== 'desk') return;
    if (
      this.deskPointFocused &&
      this.focusEndPos.distanceToSquared(pos) < 1e-6 &&
      this.focusEndTarget.distanceToSquared(target) < 1e-6 &&
      Math.abs(this.focusEndFov - fov) < 0.05
    ) {
      return;
    }
    this.focusStartPos.copy(this.currentPos);
    this.focusStartTarget.copy(this.currentTarget);
    this.focusStartFov = this.camera.fov;
    this.focusEndPos.copy(pos);
    this.focusEndTarget.copy(target);
    this.focusEndFov = fov;
    this.deskPointFocused = true;
    this.focusDuration = this.reducedMotion ? 0.001 : duration;
    this.focusProgress = 0;
  }

  /** 结束小物件聚焦，用 ease-in-out 平滑退回当前桌面环绕机位 */
  public clearDeskPointFocus(duration = 0.62): void {
    if (!this.deskPointFocused) return;
    this.deskPointFocused = false;
    this.focusStartPos.copy(this.currentPos);
    this.focusStartTarget.copy(this.currentTarget);
    this.focusStartFov = this.camera.fov;
    this.focusDuration = this.reducedMotion ? 0.001 : duration;
    this.focusProgress = 0;
  }

  /** Site 浏览模式滚动/抽屉切换联动：使用 ease-in-out 平滑转向对应桌面的物件区域 */
  public setDeskViewPreset(yaw: number, pitch: number, zoom: number, animate = true, duration = 0.68): void {
    if (this.mode !== 'desk') return;
    this.targetDeskYaw = yaw;
    this.targetDeskPitch = pitch;
    this.targetDeskZoom = zoom;
    this.clampTargetsToCurrentDistance();
    if (!animate || this.reducedMotion) {
      this.deskYaw = this.targetDeskYaw;
      this.deskPitch = this.targetDeskPitch;
      this.deskZoom = this.targetDeskZoom;
      this.presetProgress = 1;
      return;
    }
    this.presetStartYaw = this.deskYaw;
    this.presetStartPitch = this.deskPitch;
    this.presetStartZoom = this.deskZoom;
    this.presetDuration = duration;
    this.presetProgress = 0;
  }

  /** 计算器特写：机位由调用方按计算器的世界坐标算好传进来 */
  public goToCalculator(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.8): void {
    if (this.mode === 'calculator') return;
    this.mode = 'calculator';
    this.isDraggingOrbit = false;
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
    this.isDraggingOrbit = false;
    this.deckYaw = 0;
    this.targetDeckYaw = 0;
    this.deckPitch = 0;
    this.targetDeckPitch = 0;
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
    this.isDraggingOrbit = false;
    this.monitorYaw = 0;
    this.targetMonitorYaw = 0;
    this.monitorPitch = 0;
    this.targetMonitorPitch = 0;
    this.startTransition(this.monitorPos, this.monitorTarget, this.getMonitorFov(), 0.68);
    this.onModeChange?.('monitor');
  }

  /** 软盘收纳盒第二阶段特写：同时近景容纳右侧分格软盘盒与左侧麦金塔屏幕/软驱口 */
  public goToFloppies(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.68): void {
    if (this.mode === 'floppies') return;
    this.mode = 'floppies';
    this.isDraggingOrbit = false;
    this.deskPointFocused = false;
    this.focusProgress = 1;
    this.floppiesPos.copy(pos);
    this.floppiesTarget.copy(target);
    this.startTransition(pos, target, fov, duration);
    this.onModeChange?.('floppies');
  }

  /** 照片墙第二阶段特写：正面对软木板，支持悬停单张拍立得并点击查看大图 */
  public goToPhotoWall(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.68): void {
    if (this.mode === 'photowall') return;
    this.mode = 'photowall';
    this.isDraggingOrbit = false;
    this.deskPointFocused = false;
    this.focusProgress = 1;
    this.photoWallPos.copy(pos);
    this.photoWallTarget.copy(target);
    this.startTransition(pos, target, fov, duration);
    this.onModeChange?.('photowall');
  }

  /** 档案袋特写：机位由调用方按纸张大小算好传进来 */
  public goToResume(pos: THREE.Vector3, target: THREE.Vector3, fov: number, duration = 0.72): void {
    if (this.mode === 'resume') return;
    this.mode = 'resume';
    this.isDraggingOrbit = false;
    this.resumePos.copy(pos);
    this.resumeTarget.copy(target);
    this.startTransition(pos, target, fov, duration);
    this.onModeChange?.('resume');
  }

  public returnToDesk(fromWheel = false): void {
    if (this.mode === 'desk') return;
    this.mode = 'desk';
    this.isDraggingOrbit = false;
    this.targetDeskYaw = 0;
    this.targetDeskPitch = 0;
    this.deskYaw = 0;
    this.deskPitch = 0;
    if (fromWheel) {
      // 从电脑特写用滚轮拉远退回桌面：落在靠近显示器的平滑衔接点，而不是一下子跳回最远
      const baseDist = this.getBaseDistance();
      const nearZoom = THREE.MathUtils.clamp(0.70 - baseDist, 0.55 - baseDist, 0);
      this.targetDeskZoom = nearZoom;
      this.deskZoom = nearZoom;
      const offset = new THREE.Vector3().subVectors(this.deskPos, this.deskTarget);
      const len = offset.length();
      const targetPos = this.deskTarget.clone().addScaledVector(offset, (baseDist + nearZoom) / Math.max(0.001, len));
      this.startTransition(targetPos, this.deskTarget, this.deskFov, 0.52);
    } else {
      this.targetDeskZoom = this.portraitZoom;
      this.deskZoom = this.portraitZoom;
      this.startTransition(this.deskPos, this.deskTarget, this.deskFov, 0.72);
    }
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
    if (this.shiftProgress < 1) {
      this.shiftProgress = Math.min(1, this.shiftProgress + dt / Math.max(0.001, this.shiftDuration));
      const st = easeInOutCubic(this.shiftProgress);
      this.currentShiftX = THREE.MathUtils.lerp(this.startShiftX, this.targetShiftX, st);
      this.currentShiftY = THREE.MathUtils.lerp(this.startShiftY, this.targetShiftY, st);
      this.applyCameraViewOffset();
    }

    if (this.transitionProgress < 1) {
      this.transitionProgress = Math.min(1, this.transitionProgress + dt / this.transitionDuration);
      const t = easeInOutCubic(this.transitionProgress);

      this.currentPos.lerpVectors(this.startPos, this.targetPos, t);

      this.currentTarget.lerpVectors(this.startTarget, this.targetLook, t);
      this.camera.fov = THREE.MathUtils.lerp(this.startFov, this.targetFov, t);
      this.applyCameraViewOffset();
      this.camera.updateProjectionMatrix();

      if (this.transitionProgress >= 1) {
        this.onTransitionSettled?.(this.mode);
      }
    } else if (this.mode === 'desk') {
      this.clampTargetsToCurrentDistance();

      if (this.presetProgress < 1) {
        this.presetProgress = Math.min(1, this.presetProgress + dt / Math.max(0.001, this.presetDuration));
        const pt = easeInOutCubic(this.presetProgress);
        this.deskYaw = THREE.MathUtils.lerp(this.presetStartYaw, this.targetDeskYaw, pt);
        this.deskPitch = THREE.MathUtils.lerp(this.presetStartPitch, this.targetDeskPitch, pt);
        this.deskZoom = THREE.MathUtils.lerp(this.presetStartZoom, this.targetDeskZoom, pt);
      } else {
        // 平滑阻尼追踪手动拖拽偏航、俯仰与滚轮缩放
        const smooth = Math.min(1, dt * 9);
        this.deskYaw = THREE.MathUtils.lerp(this.deskYaw, this.targetDeskYaw, smooth);
        this.deskPitch = THREE.MathUtils.lerp(this.deskPitch, this.targetDeskPitch, smooth);
        this.deskZoom = THREE.MathUtils.lerp(this.deskZoom, this.targetDeskZoom, smooth);
      }

      // 严格以 CRT 显示器中心 deskTarget 为球面环绕枢轴
      const baseOffset = new THREE.Vector3().subVectors(this.deskPos, this.deskTarget);
      const baseDist = baseOffset.length();
      const baseElev = Math.asin(baseOffset.y / baseDist);
      const baseAzim = Math.atan2(baseOffset.x, baseOffset.z);

      const limits = this.getAdaptiveLimits(baseDist + this.deskZoom);
      const dist = THREE.MathUtils.clamp(baseDist + this.deskZoom, limits.minDist, limits.maxDist);
      const elev = THREE.MathUtils.clamp(baseElev + this.deskPitch, -0.12, 0.76);
      const yaw = baseAzim + THREE.MathUtils.clamp(this.deskYaw, limits.minYaw, limits.maxYaw);

      const rawX = this.deskTarget.x + Math.sin(yaw) * Math.cos(elev) * dist;
      const rawY = this.deskTarget.y + Math.sin(elev) * dist;
      const rawZ = this.deskTarget.z + Math.cos(yaw) * Math.cos(elev) * dist;

      // 分区室内物理包络：仅在靠近后墙置物架/桌面正上方时避让家具，桌前开阔区放开到整间书房墙体内侧
      const minRoomX = rawZ < -0.50 ? -1.24 : -1.93;
      const maxRoomX = rawZ < 0.05 ? 1.58 : 1.68;
      const minRoomY = rawZ < -0.46 ? 0.84 : 0.66;
      const safeX = THREE.MathUtils.clamp(rawX, minRoomX, maxRoomX);
      const safeY = THREE.MathUtils.clamp(rawY, minRoomY, 2.48);
      const safeZ = THREE.MathUtils.clamp(rawZ, -0.62, 3.15);
      const orbitPos = new THREE.Vector3(safeX, safeY, safeZ);

      if (this.deskPointFocused) {
        if (this.focusProgress < 1) {
          this.focusProgress = Math.min(1, this.focusProgress + dt / Math.max(0.001, this.focusDuration));
        }
        const ft = easeInOutCubic(this.focusProgress);
        this.currentPos.lerpVectors(this.focusStartPos, this.focusEndPos, ft);
        this.currentTarget.lerpVectors(this.focusStartTarget, this.focusEndTarget, ft);
        this.camera.fov = THREE.MathUtils.lerp(this.focusStartFov, this.focusEndFov, ft);
        this.applyCameraViewOffset();
        this.camera.updateProjectionMatrix();
      } else if (this.focusProgress < 1) {
        this.focusProgress = Math.min(1, this.focusProgress + dt / Math.max(0.001, this.focusDuration));
        const ft = easeInOutCubic(this.focusProgress);
        this.currentPos.lerpVectors(this.focusStartPos, orbitPos, ft);
        this.currentTarget.lerpVectors(this.focusStartTarget, this.deskTarget, ft);
        this.camera.fov = THREE.MathUtils.lerp(this.focusStartFov, this.deskFov, ft);
        this.applyCameraViewOffset();
        this.camera.updateProjectionMatrix();
      } else {
        this.currentPos.copy(orbitPos);
        this.currentTarget.lerp(this.deskTarget, Math.min(1, dt * 8));
        if (Math.abs(this.camera.fov - this.deskFov) > 0.01) {
          this.camera.fov = this.deskFov;
          this.applyCameraViewOffset();
          this.camera.updateProjectionMatrix();
        }
      }
    } else if (this.mode === 'monitor') {
      const smooth = Math.min(1, dt * 10);
      this.monitorYaw = THREE.MathUtils.lerp(this.monitorYaw, this.targetMonitorYaw, smooth);
      this.monitorPitch = THREE.MathUtils.lerp(this.monitorPitch, this.targetMonitorPitch, smooth);
      const orbitPos = this.computeOrbitAround(this.monitorPos, this.monitorTarget, this.monitorYaw, this.monitorPitch, 0.84);
      this.currentPos.lerp(orbitPos, Math.min(1, dt * 11));
      this.currentTarget.lerp(this.monitorTarget, Math.min(1, dt * 9));
    } else if (this.mode === 'calculator') {
      this.currentPos.lerp(this.calcPos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.calcTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'deck') {
      const smooth = Math.min(1, dt * 10);
      this.deckYaw = THREE.MathUtils.lerp(this.deckYaw, this.targetDeckYaw, smooth);
      this.deckPitch = THREE.MathUtils.lerp(this.deckPitch, this.targetDeckPitch, smooth);
      const orbitPos = this.computeOrbitAround(this.deckPos, this.deckTarget, this.deckYaw, this.deckPitch, 0.81);
      this.currentPos.lerp(orbitPos, Math.min(1, dt * 11));
      this.currentTarget.lerp(this.deckTarget, Math.min(1, dt * 9));
    } else if (this.mode === 'resume') {
      this.currentPos.lerp(this.resumePos, Math.min(1, dt * 7));
      this.currentTarget.lerp(this.resumeTarget, Math.min(1, dt * 7));
    } else if (this.mode === 'floppies') {
      this.currentPos.lerp(this.floppiesPos, Math.min(1, dt * 8));
      this.currentTarget.lerp(this.floppiesTarget, Math.min(1, dt * 8));
    } else if (this.mode === 'photowall') {
      this.currentPos.lerp(this.photoWallPos, Math.min(1, dt * 8));
      this.currentTarget.lerp(this.photoWallTarget, Math.min(1, dt * 8));
    }

    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentTarget);
  }

  /** 以 target 为球心，从基准机位 basePos 出发叠加 yaw/pitch 环绕角，并保证不穿进桌面下方 */
  private computeOrbitAround(
    basePos: THREE.Vector3,
    target: THREE.Vector3,
    yawOffset: number,
    pitchOffset: number,
    minY: number
  ): THREE.Vector3 {
    const offset = new THREE.Vector3().subVectors(basePos, target);
    const dist = Math.max(0.05, offset.length());
    const baseElev = Math.asin(THREE.MathUtils.clamp(offset.y / dist, -0.98, 0.98));
    const baseAzim = Math.atan2(offset.x, offset.z);
    const elev = THREE.MathUtils.clamp(baseElev + pitchOffset, -0.35, 1.15);
    const yaw = baseAzim + yawOffset;
    const x = target.x + Math.sin(yaw) * Math.cos(elev) * dist;
    const y = Math.max(minY, target.y + Math.sin(elev) * dist);
    const z = target.z + Math.cos(yaw) * Math.cos(elev) * dist;
    return new THREE.Vector3(x, y, z);
  }
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
