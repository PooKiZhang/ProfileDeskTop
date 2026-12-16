import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import { DECK_BUTTON_META, INTERACTIVE_META, type InteractiveTargetMeta } from '../config/siteConfig';
import { detectQuality, type QualitySettings } from '../config/quality';
import { type ProjectItem } from '../config/projects';
import { getAmbientTracks, getTapes } from '../config/catalog';
import { CameraRig, type CameraMode } from './CameraRig';
import { WindowView } from './WindowView';
import { LightingController } from './LightingController';
import { FloppyDeckController, type FloppyPhase } from './FloppyDeckController';
import { CrtDisplayRenderer } from './CrtDisplayRenderer';
import { addDeskBooks, addPenHolder, narrowDeskRight, type PenHolder } from './DeskDecor';
import { buildMacClassic, mountMacClassicFromGltf, type MacClassicParts } from './MacClassicModel';
import { KeycapRig } from './KeycapRig';
import { addRetroMouse, type RetroMouse } from './RetroMouse';
import { addCassettePlayer, type CassettePlayer, type DeckPick } from './CassettePlayer';
import { addCassetteRack, type CassetteRack } from './CassetteRack';
import { TapeAudio, type DeckKey, type TapeState } from '../audio/TapeAudio';
import { AmbientAudio } from '../audio/AmbientAudio';
import { Calculator } from './Calculator';
import { addResumeFolder, RESUME_SHEET, type ResumeFolder } from './ResumeFolder';
import { addWallClock, type WallClockHandle } from './WallClock';
import { replaceDeskLamp, type DeskLampHandle } from './DeskLamp';
import { buildPhotoWall, type PhotoWallHandle } from './PhotoWall';

/** 泛光强度（远离屏幕时）：只给灯泡、烛火、LED 这些高光点加一点光晕 */
const BLOOM_STRENGTH = 0.22;
/**
 * 泛光用画面 0.4 倍的分辨率算：采样量再降 55%，显著减少笔记本 GPU 发热与风扇转速。
 */
const BLOOM_RESOLUTION_SCALE = 0.4;
/** 鼠标/键盘静止多久进入按需休眠（450ms 后停止无效重绘，GPU 占用降至 ~0%） */
const IDLE_AFTER_MS = 450;

/** 桌面全景的曝光 / 磁带机特写时收暗一档 */
const BASE_EXPOSURE = 1.02;
const DECK_EXPOSURE = 0.85;
/** 右下角「开启音乐」时，机器里没磁带就装磁带盒里的这一盘（从 0 数第 3 盘 = LO-FI） */
const SOUND_ON_TAPE = 2;

export interface DeskCallbacks {
  onLoadProgress?: (ratio: number, message: string) => void;
  onReady?: () => void;
  onHoverChange?: (meta: InteractiveTargetMeta | null, clientX: number, clientY: number) => void;
  onModeChange?: (mode: CameraMode) => void;
  onLampToggle?: (isOn: boolean) => void;
  onPowerChange?: (isOn: boolean) => void;
  onTapePhaseChange?: (phase: FloppyPhase, project: ProjectItem | null) => void;
  onProjectLoaded?: (project: ProjectItem) => void;
  onProjectEjected?: () => void;
  onExpandProject?: (project: ProjectItem) => void;
  onZoomImage?: (src: string, caption: string) => void;
  /** 第二阶段（软盘盒特写）下，鼠标移到其他区域时跟随光标显示「返回 / Back」像素标签 */
  onBackCursorChange?: (visible: boolean, clientX: number, clientY: number) => void;
  /** 磁带机的走带状态变了（播放 / 停止 / 倒带 / 快进 / 音量 / 换带） */
  onDeckStateChange?: (state: TapeState, title: string) => void;
}

export class DeskExperience {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass | null;
  private readonly quality: QualitySettings;
  private booksDecor: THREE.Group | null = null;
  private wallClock: WallClockHandle | null = null;
  private deskLamp: DeskLampHandle | null = null;
  private photoWall: PhotoWallHandle | null = null;
  private penHolder: PenHolder | null = null;
  private macClassic: MacClassicParts | null = null;
  private keycapRig: KeycapRig | null = null;
  private retroMouse: RetroMouse | null = null;
  private cassettePlayer: CassettePlayer | null = null;
  private cassetteRack: CassetteRack | null = null;
  private calculator: Calculator | null = null;
  private bokehPass: BokehPass | null = null;
  private calcFocused = false;
  /** 计算器飞到镜头前时补的一盏柔和补光，否则逆光下机身发灰 */
  private calcFillLight: THREE.PointLight | null = null;
  /** 磁带机的声音与走带状态 */
  private readonly tapeAudio: TapeAudio;
  private readonly ambientAudio: AmbientAudio;
  private deckFocused = false;
  /** 磁带机特写时补的一盏柔和补光：桌面右后角偏暗，按键和旋钮要看得清 */
  private deckFillLight: THREE.PointLight | null = null;
  /** 正在拖动音量旋钮 */
  private knobDrag: { x: number; y: number; start: number; moved: boolean } | null = null;
  /** 桌上那只装简历的档案袋 */
  private resumeFolder: ResumeFolder | null = null;
  private resumeFocused = false;
  /** 档案袋特写时的补光：纸面要亮，字才看得清 */
  private resumeFillLight: THREE.PointLight | null = null;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly windowView: WindowView;
  private readonly lighting: LightingController;
  private readonly tapeDeck: FloppyDeckController;
  private readonly crtDisplay: CrtDisplayRenderer;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly clock = new THREE.Clock();
  private readonly callbacks: DeskCallbacks;
  /** 后台 PDF 简历只在用户第一次打开档案袋时加载 */
  private readonly resumeLoader?: () => Promise<HTMLCanvasElement[]>;
  private resumeLoadPromise: Promise<void> | null = null;

  private interactiveObjects: THREE.Object3D[] = [];
  private crtDisplaySurface: THREE.Mesh | null = null;
  private crtPowerBtnMesh: THREE.Object3D | null = null;
  private crtScreenMat: THREE.MeshBasicMaterial | null = null;
  private crtPowerLedMat: THREE.MeshStandardMaterial | null = null;

  private hoveredMeta: InteractiveTargetMeta | null = null;
  private powerOn = true;
  private pointerDownPos = { x: 0, y: 0 };
  private isDraggingCrtScroll = false;
  private lastTouchY = 0;
  private animId = 0;
  /** 最近一次真实输入（鼠标 / 键盘 / 滚轮）的时间，用来判断场景是不是「静止」了 */
  private lastActiveAt = 0;
  /** 还有几帧需要重绘 WebGL 画面（平时按需渲染，0 帧时彻底休眠省电） */
  private renderFramesLeft = 4;
  /** 还有几帧需要重算阴影（仅在光源开关或阴影实体移动时才触发，鼠标悬停/屏内滚动绝不重算） */
  private shadowFramesLeft = 0;
  /** 桌面「往前滚」自动进入电脑特写的累计量，避免手一抖误触发 */
  private monitorEnterAccum = 0;
  private monitorEnterAt = 0;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: DeskCallbacks = {},
    quality: QualitySettings = detectQuality(),
    /** 用户打开档案袋时才加载后台 PDF，避免阻塞首屏 3D 场景 */
    resumeLoader?: () => Promise<HTMLCanvasElement[]>
  ) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.quality = quality;
    this.resumeLoader = resumeLoader;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      powerPreference: 'high-performance',
    });
    const initW = canvas.clientWidth || window.innerWidth;
    const initH = canvas.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.pixelRatioCap));
    this.renderer.setSize(initW, initH, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = BASE_EXPOSURE;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // 阴影不每帧重算：场景是静止的，只有交互物件（软盘、磁带、按键）才需要新阴影。
    // 有东西在动时由渲染循环把 needsUpdate 打开，静止时直接复用上一帧的阴影贴图。
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.shadowFramesLeft = 3;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1220);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.14;
    pmrem.dispose();

    this.cameraRig = new CameraRig(initW / initH, (mode) => {
      this.callbacks.onModeChange?.(mode);
    });
    this.cameraRig.setViewportSize(initW, initH);

    // 电影级后处理：克制的光学微泛光（仅作用于灯泡、烛火、LED 等高光点）+ ACES 色彩输出
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, quality.pixelRatioCap));
    this.composer.addPass(new RenderPass(this.scene, this.cameraRig.camera));
    // 计算器特写用的景深：平时关闭，点开计算器才开，避免全程多一遍深度渲染
    if (quality.bloom) {
      this.bokehPass = new BokehPass(this.scene, this.cameraRig.camera, {
        focus: 0.3,
        aperture: 0.0045,
        maxblur: 0.009,
      });
      this.bokehPass.enabled = false;
      this.composer.addPass(this.bokehPass);
    } else {
      this.bokehPass = null;
    }
    // 泛光只在完整画质档开启：它是全屏模糊，移动端最贵的一笔开销
    if (quality.bloom) {
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(
          window.innerWidth * BLOOM_RESOLUTION_SCALE,
          window.innerHeight * BLOOM_RESOLUTION_SCALE
        ),
        BLOOM_STRENGTH,
        0.42,
        0.88
      );
      this.composer.addPass(this.bloomPass);
    } else {
      this.bloomPass = null;
    }
    this.composer.addPass(new OutputPass());

    this.windowView = new WindowView();
    this.scene.add(this.windowView.group);

    this.lighting = new LightingController(this.scene);

    this.calcFillLight = new THREE.PointLight(0xfff1dc, 0, 2.2, 2);
    this.calcFillLight.visible = false;
    this.scene.add(this.calcFillLight);

    this.deckFillLight = new THREE.PointLight(0xfff1dc, 0, 1.6, 2);
    this.deckFillLight.visible = false;
    this.scene.add(this.deckFillLight);

    this.resumeFillLight = new THREE.PointLight(0xfff4e2, 0, 1.8, 2);
    this.resumeFillLight.visible = false;
    this.scene.add(this.resumeFillLight);

    // 多轨背景音乐（环境音混音）：播放磁带时自动平滑压低音量
    this.ambientAudio = new AmbientAudio(getAmbientTracks());

    // 磁带机：声音、走带位置都在这里；按键和旋钮只是它的"手"
    this.tapeAudio = new TapeAudio((state) => {
      this.cassettePlayer?.setTransport(state.transport);
      this.cassettePlayer?.setVolume(state.volume, state.muted);
      this.ambientAudio.setDucked(state.transport === 'play' && !state.muted);
      this.callbacks.onDeckStateChange?.(state, this.tapeAudio.tapeTitle);
    });
    // 磁带机里有哪些磁带：就是磁带盒里那些（后台目录里的磁带；带 MP3 的走文件）
    this.tapeAudio.setTapes(
      getTapes().map((t) => ({ id: t.id, title: t.title, audioUrl: t.audioUrl }))
    );

    this.crtDisplay = new CrtDisplayRenderer({
      onEjectTape: () => this.ejectProjectTape(),
      onZoomImage: (src, caption) => this.callbacks.onZoomImage?.(src, caption),
      onOpenExternal: (url) => window.open(url, '_blank', 'noopener'),
      onNeedsRender: () => this.requestRender(2),
    });

    // ?debug 时把屏内渲染器挂到 window，方便本地验收（不影响线上）
    if (new URLSearchParams(window.location.search).has('debug')) {
      (window as unknown as Record<string, unknown>).__crt = this.crtDisplay;
      (window as unknown as Record<string, unknown>).__desk = this;
      (window as unknown as Record<string, unknown>).__tape = this.tapeAudio;
      (window as unknown as Record<string, unknown>).__calcLog = [];
      // 把某个键投影成屏幕坐标，验收脚本据此做真实鼠标点击
      (window as unknown as Record<string, unknown>).__calcKeyPos = (id: string) => {
        const btn = this.calculator?.buttons.find((b) => b.id === id);
        if (!btn) return null;
        const v = new THREE.Vector3();
        btn.mesh.getWorldPosition(v);
        v.project(this.cameraRig.camera);
        const rect = this.canvas.getBoundingClientRect();
        return [Math.round((v.x * 0.5 + 0.5) * rect.width), Math.round((-v.y * 0.5 + 0.5) * rect.height)];
      };
    }

    this.tapeDeck = new FloppyDeckController({
      onPhaseChange: (phase, project) => {
        this.crtDisplay.setState(phase, project);
        this.callbacks.onTapePhaseChange?.(phase, project);
      },
      onLoaded: (project) => {
        this.crtDisplay.setState('loaded', project);
        this.callbacks.onProjectLoaded?.(project);
        // 插盘读取完成后保持当前机位不变（不返回桌面，也不自动推近电脑屏幕；只有用户主动点击显示器时才聚焦到显示器）
        this.requestRender(6);
      },
      onEjected: () => {
        this.crtDisplay.setState('idle', null);
        this.callbacks.onProjectEjected?.();
      },
    });

    this.bindEvents();
    this.loadDeskModel();
    this.animate();
  }

  private loadDeskModel(): void {
    const loader = new GLTFLoader();
    // 模型已用 Meshopt 压缩几何体（30MB → 6.5MB），必须挂上解码器才能解析
    loader.setMeshoptDecoder(MeshoptDecoder);
    this.callbacks.onLoadProgress?.(0.25, '正在加载三楼书桌 3D 模型与烘焙光影…');

    const macPromise = loader
      .loadAsync('/models/mac_128k.glb?v=m0001_4')
      .then((g) => g.scene)
      .catch((err) => {
        console.warn('Failed to load mac_128k.glb, using procedural fallback:', err);
        return null;
      });

    loader.load(
      this.quality.modelUrl,
      async (gltf) => {
        const macGltfScene = await macPromise;
        const root = gltf.scene;
        root.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            const isGlass =
              obj.name === 'window_interactive' ||
              obj.name === 'org_clear_lid' ||
              obj.name === 'cd_dust_cover';
            // 墙体与天花板（16~18cm 实体厚度网格）必须开启 castShadow，这样窗外月光只从真实窗户洞口照入室内，绝不会穿墙把挂画影子投到侧墙上
            obj.castShadow = !isGlass && obj.name !== 'room_floor' && obj.name !== 'persian_rug';
            obj.receiveShadow = !isGlass;

            if (isGlass && obj.material instanceof THREE.MeshStandardMaterial) {
              obj.material.transparent = true;
              obj.material.opacity = obj.name === 'window_interactive' ? 0.025 : 0.24;
              obj.material.depthWrite = false;
            }

            if (
              (obj.name === 'lamp_head' || obj.name.startsWith('lamp_head_')) &&
              obj.material instanceof THREE.MeshStandardMaterial
            ) {
              // 金属灯罩双面实体化并开启双面投影，彻底杜绝台灯光线从薄壁金属罩背面穿透漏光
              obj.material.side = THREE.DoubleSide;
              obj.material.shadowSide = THREE.DoubleSide;
            }

            if (obj.name in INTERACTIVE_META || obj.name.startsWith('lamp_head_') || obj.name === 'lamp_bulb') {
              this.interactiveObjects.push(obj);
            }
          }
        });

        this.scene.add(root);

        // 用程序化麦金塔替换原模型里的显示器 + 机箱：先量出旧机箱的位置和尺寸，再把它藏起来
        const oldCase = root.getObjectByName('pc_case');
        const deskTop = root.getObjectByName('desk_top');
        if (oldCase && deskTop) {
          oldCase.updateWorldMatrix(true, true);
          const caseBox = new THREE.Box3().setFromObject(oldCase);
          const deskBox = new THREE.Box3().setFromObject(deskTop);

          // 旧网格先改名再隐藏，否则后面按名字找 crt_screen / 驱动口会拿到不可见的老物件
          [
            'pc_case',
            'pc_slot_frame',
            'pc_tape_slot',
            'Cube002',
            'Cube003',
            'Cube004',
            'Cube005',
            'Cube006',
            'Cube007',
            'Cube008',
            'Cube009',
            'Cube.002',
            'Cube.003',
            'Cube.004',
            'Cube.005',
            'Cube.006',
            'Cube.007',
            'Cube.008',
            'Cube.009',
            'Cylinder004',
            'Cylinder005',
            'Cylinder006',
            'Cylinder007',
            'Cylinder.004',
            'Cylinder.005',
            'Cylinder.006',
            'Cylinder.007',
            'crt_screen',
            'crt_power_btn',
            'crt_power_led',
            'crt_monitor',
            'crt_monitor_1',
            'crt_monitor_2',
            'crt_monitor_3',
            'crt_base_stand',
            'crt_neck',
          ].forEach((name) => {
            const node = root.getObjectByName(name);
            if (!node) return;
            node.name = `${name}_old`;
            node.visible = false;
          });

          const macOptions = {
            x: (caseBox.min.x + caseBox.max.x) / 2,
            deskY: deskBox.max.y,
            frontZ: caseBox.max.z - 0.02,
            shadows: this.quality.shadows,
          };
          this.macClassic =
            (macGltfScene ? mountMacClassicFromGltf(root, macGltfScene, macOptions) : null) ??
            buildMacClassic(root, macOptions);
        }

        // 桌上那本摊开的笔记本换成真正的牛皮纸档案袋：先按笔记本的位置量一下，再把旧网格藏掉
        const notebookAnchor = root.getObjectByName('notebook_cover_base');
        const notebookBox = notebookAnchor ? new THREE.Box3().setFromObject(notebookAnchor) : null;
        ['notebook_cover_base', 'notebook_page_l', 'resume_folder', 'resume_label', 'desk_pencil'].forEach(
          (name) => {
            const node = root.getObjectByName(name);
            if (node) node.visible = false;
          }
        );
        if (notebookBox) {
          const deskTopForFolder = root.getObjectByName('desk_top');
          const deskTopY = deskTopForFolder ? new THREE.Box3().setFromObject(deskTopForFolder).max.y : 0.76;
          this.resumeFolder = addResumeFolder(this.scene, {
            x: (notebookBox.min.x + notebookBox.max.x) / 2,
            z: (notebookBox.min.z + notebookBox.max.z) / 2,
            deskY: deskTopY,
            rotationY: 0.14,
            shadows: this.quality.shadows,
          });
          this.interactiveObjects.push(this.resumeFolder.hit);
        }

        this.cameraRig.syncSceneAnchors(root);
        this.deskLamp = replaceDeskLamp(root, { shadows: this.quality.shadows });
        this.interactiveObjects.push(...this.deskLamp.interactiveMeshes);
        this.lighting.bindSceneObjects(root);
        const diskMeshes = this.tapeDeck.bindSceneObjects(root);
        // 原磁带网格已被软盘取代并隐藏，从可点击列表里剔除，换成新的软盘
        this.interactiveObjects = this.interactiveObjects.filter((obj) => obj.visible !== false);
        this.interactiveObjects.push(...diskMeshes);
        if (this.macClassic) {
          this.interactiveObjects.push(
            this.macClassic.body,
            this.macClassic.screen,
            this.macClassic.powerButton
          );
        }
        this.booksDecor = addDeskBooks(this.scene, root, { shadows: this.quality.shadows });
        this.wallClock = addWallClock(this.scene, root, { shadows: this.quality.shadows });
        this.photoWall = buildPhotoWall(this.scene, root, { shadows: this.quality.shadows });
        this.interactiveObjects.push(this.photoWall.boardHitMesh);
        this.penHolder = addPenHolder(this.scene, root, { shadows: this.quality.shadows });
        if (this.penHolder) this.interactiveObjects.push(this.penHolder.hit);
        this.keycapRig = new KeycapRig(root, { shadows: this.quality.shadows });
        this.retroMouse = addRetroMouse(this.scene, root, { shadows: this.quality.shadows });
        this.cassettePlayer = addCassettePlayer(this.scene, root, {
          shadows: this.quality.shadows,
        });
        // 磁带机：点它镜头会推近；4 颗按键和音量旋钮在特写里可以操作
        if (this.cassettePlayer) {
          this.interactiveObjects.push(this.cassettePlayer.hit);
          const deckState = this.tapeAudio.state;
          this.cassettePlayer.setVolume(deckState.volume, deckState.muted);
          // 磁带机旁边那只磁带盒：悬停摊开，点一盘就装进磁带机
          this.cassetteRack = addCassetteRack(this.scene, root, this.cassettePlayer, {
            shadows: this.quality.shadows,
            onLoaded: (index) => this.tapeAudio.loadTape(index),
            onEjected: () => this.tapeAudio.ejectTape(),
            getTransport: () => ({
              speed: this.tapeAudio.speed,
              left: this.tapeAudio.leftFraction,
            }),
          });
        }

        // 桌面上摆一台计算器：随手压在左边那本笔记本上，位置跟着笔记本包围盒走
        const notebook = root.getObjectByName('notebook_cover_base');
        const deskTopBox = root.getObjectByName('desk_top');
        const anchorBox = notebook ? new THREE.Box3().setFromObject(notebook) : null;
        if (anchorBox || deskTopBox) {
          const deskBox2 = deskTopBox ? new THREE.Box3().setFromObject(deskTopBox) : null;
          const cx = deskBox2 ? deskBox2.max.x - 0.56 : -0.4;
          const cz = deskBox2 ? deskBox2.max.z - 0.26 : -0.66;
          const topY = deskBox2 ? deskBox2.max.y : 0.768;
          void anchorBox;
          this.calculator = new Calculator(this.scene, {
            x: cx,
            z: cz,
            deskY: topY,
            rotationY: 0.24,
            shadows: this.quality.shadows,
          });
          this.interactiveObjects.push(this.calculator.hit);
        }

        // 桌面右侧收窄：桌沿往左收，右侧那一组（电话、马克杯、计算器、书堆、抽屉柜）跟着往左挪
        narrowDeskRight(root, {
          decor_books: this.booksDecor,
          calculator: this.calculator?.group ?? null,
          penHolder: this.penHolder?.group ?? null,
          mouse: this.retroMouse?.group ?? null,
        });

        this.setupRetroScreens(root);

        this.crtPowerBtnMesh = root.getObjectByName('crt_power_btn') ?? null;
        const led = root.getObjectByName('crt_power_led') as THREE.Mesh | undefined;
        if (led && led.material instanceof THREE.MeshStandardMaterial) {
          this.crtPowerLedMat = led.material;
        }
        this.applyPowerVisuals();

        this.callbacks.onLoadProgress?.(1, '场景已就绪');
        // 模型是异步挂上来的：贴图和几何刚换过，强制补几帧阴影，否则静止时阴影会缺
        this.shadowFramesLeft = 6;
        this.callbacks.onReady?.();
      },
      (xhr) => {
        if (xhr.total > 0) {
          const ratio = 0.25 + (xhr.loaded / xhr.total) * 0.7;
          this.callbacks.onLoadProgress?.(ratio, '正在载入书桌模型与材质…');
        }
      },
      (err) => {
        console.error('Failed to load desk_scene.glb:', err);
        this.callbacks.onLoadProgress?.(1, '模型加载失败，请检查构建输出');
      }
    );
  }

  private attachOverlayPlane(
    target: THREE.Mesh,
    width: number,
    height: number,
    mat: THREE.Material,
    face: 'front' | 'top',
    offset = 0.002,
    name?: string
  ): THREE.Mesh {
    target.geometry.computeBoundingBox();
    const bbox = target.geometry.boundingBox;
    const cx = bbox ? (bbox.min.x + bbox.max.x) * 0.5 : 0;
    const cy = bbox ? (bbox.min.y + bbox.max.y) * 0.5 : 0;
    const cz = bbox ? (bbox.min.z + bbox.max.z) * 0.5 : 0;
    const frontZ = bbox ? bbox.max.z + offset : offset;
    const topY = bbox ? bbox.max.y + offset : offset;

    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    if (name) plane.name = name;
    if (face === 'top') {
      plane.rotation.x = -Math.PI / 2;
      plane.position.set(cx, topY, cz);
    } else {
      plane.position.set(cx, cy, frontZ);
    }
    target.add(plane);
    return plane;
  }

  private setupRetroScreens(root: THREE.Object3D): void {
    // The model's curved glass carries both the canvas texture and the input UVs.
    const crtScreen = root.getObjectByName('crt_screen');
    if (crtScreen instanceof THREE.Mesh) {
      const uv = crtScreen.geometry.getAttribute('uv');
      // glTF stores V from the top edge. Canvas textures and the display's hit tests use V from the bottom.
      for (let i = 0; i < uv.count; i++) {
        uv.setY(i, 1 - uv.getY(i));
      }
      uv.needsUpdate = true;

      // 使用 toneMapped: false 的纯自发光贴图材质，跳过 ACES 灰化与环境反光，保证纯白菜单栏与锐利黑字
      this.crtScreenMat = new THREE.MeshBasicMaterial({
        map: this.crtDisplay.texture,
        toneMapped: false,
      });
      crtScreen.material = this.crtScreenMat;
      this.crtDisplaySurface = crtScreen;
    }

    // 2. 小电视正面像素画面
    const miniScreen = root.getObjectByName('mini_tv_screen') as THREE.Mesh | undefined;
    if (miniScreen) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 192;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#4e9be6';
      ctx.fillRect(0, 0, 256, 128);
      ctx.fillStyle = '#53a645';
      ctx.fillRect(0, 128, 256, 64);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(36, 28, 42, 16);
      ctx.fillRect(156, 40, 54, 14);
      ctx.fillStyle = '#d9483b';
      ctx.fillRect(114, 108, 16, 24);
      ctx.fillStyle = '#f2c9a0';
      ctx.fillRect(116, 94, 12, 14);

      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.68,
        roughness: 0.18,
      });
      this.attachOverlayPlane(miniScreen, 0.138, 0.112, mat, 'front', 0.0075);
    }

    // 3. 简历档案袋上的「简历」标签
    const resumeLabel = root.getObjectByName('resume_label') as THREE.Mesh | undefined;
    if (resumeLabel) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 112;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#f2ecdf';
      ctx.fillRect(0, 0, 256, 112);
      ctx.fillStyle = '#2d241b';
      ctx.font = '600 50px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('简 历', 128, 58);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82 });
      this.attachOverlayPlane(resumeLabel, 0.084, 0.035, mat, 'top', 0.0018);
    }

    // 4. CD 机数字显示屏（书架 CD 音响）
    const cdGlow = (root.getObjectByName('cd_display_glow') ?? root.getObjectByName('shelf_cd_lcd_glow')) as
      | THREE.Mesh
      | undefined;
    if (cdGlow && cdGlow.name === 'cd_display_glow') {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#15120d';
      ctx.fillRect(0, 0, 256, 64);
      ctx.fillStyle = '#ff9c2a';
      ctx.font = 'bold 34px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('▶ 01  00:24', 128, 34);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xff9c2a),
        emissiveIntensity: 1.35,
        roughness: 0.2,
      });
      this.attachOverlayPlane(cdGlow, 0.086, 0.0155, mat, 'front', 0.003);
    }

    // 5. 计算器 LCD 屏显示 128.5
    const calcLcd = root.getObjectByName('calculator_lcd') as THREE.Mesh | undefined;
    if (calcLcd) {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 80;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#8b967f';
      ctx.fillRect(0, 0, 256, 80);
      ctx.fillStyle = '#1d241a';
      ctx.font = 'bold 52px monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('128.5', 238, 44);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.25 });
      this.attachOverlayPlane(calcLcd, 0.112, 0.034, mat, 'top', 0.0028);
    }
  }

  private applyPowerVisuals(): void {
    this.crtDisplay.setPower(this.powerOn);
    if (this.crtScreenMat) {
      this.crtScreenMat.color.setHex(this.powerOn ? 0xffffff : 0x05080a);
    }
    if (this.crtPowerLedMat) {
      this.crtPowerLedMat.emissiveIntensity = this.powerOn ? 6.0 : 0.06;
    }
  }

  public isPowerOn(): boolean {
    return this.powerOn;
  }

  public togglePower(): boolean {
    this.powerOn = !this.powerOn;
    this.applyPowerVisuals();
    this.requestRender(3);
    this.callbacks.onPowerChange?.(this.powerOn);
    return this.powerOn;
  }

  public selectProjectTape(projectId: string): void {
    if (!this.powerOn) {
      this.powerOn = true;
      this.applyPowerVisuals();
      this.callbacks.onPowerChange?.(true);
    }
    const curMode = this.cameraRig.getMode();
    // 在软盘盒特写 (floppies) 或桌面全景 (desk) 点击软盘时，严格保持当前镜头位置观看插盘动画，绝不跳回桌面或自动推近显示器
    if (curMode !== 'desk' && curMode !== 'floppies') {
      this.focusFloppyBox();
    }
    this.requestShadowUpdate(4);
    this.tapeDeck.selectProject(projectId);
  }

  public ejectProjectTape(): void {
    if (this.cameraRig.getMode() === 'monitor') {
      this.cameraRig.returnToDesk();
    }
    this.requestShadowUpdate(4);
    this.tapeDeck.eject();
  }

  public getActiveProject(): ProjectItem | null {
    return this.tapeDeck.getActiveProject();
  }

  public getCameraMode(): CameraMode {
    return this.cameraRig.getMode();
  }

  public goToMonitor(): void {
    this.monitorEnterAccum = 0;
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    this.tapeDeck.setHoveredProject(null, false);
    this.requestRender(4);
    this.cameraRig.goToMonitor();
  }

  /** 第一阶段点击软盘收纳盒整体 -> Zoom in 进入第二阶段（软盘盒 + 麦金塔同框特写） */
  public focusFloppyBox(): void {
    if (this.cameraRig.getMode() === 'floppies') return;
    if (this.calcFocused) this.exitCalculator();
    if (this.deckFocused) this.exitDeck();
    if (this.resumeFocused) this.exitResume();

    this.sitePreviewProjectId = null;
    this.tapeDeck.setHoveredProject(null, false);
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);

    const screenBox = this.crtDisplaySurface ? new THREE.Box3().setFromObject(this.crtDisplaySurface) : null;
    const pose = this.tapeDeck.getStage2BoxCameraPose(screenBox, this.cameraRig.camera.aspect);
    this.cameraRig.goToFloppies(pose.camPos, pose.target, pose.fov, 0.68);
    this.requestRender(6);
  }

  /** 第二阶段点击空白处 / 按 Esc / 点返回按钮 -> 退出软盘盒特写回到桌面全景 */
  public exitFloppyBox(): void {
    if (this.cameraRig.getMode() !== 'floppies') return;
    this.tapeDeck.setHoveredProject(null, false);
    this.tapeDeck.eject();
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
    this.cameraRig.returnToDesk();
    this.requestRender(6);
  }

  /** 第一阶段点击墙面软木板 -> 第二阶段镜头聚焦照片墙 */
  public focusPhotoWall(): void {
    if (!this.photoWall || this.cameraRig.getMode() === 'photowall') return;
    if (this.calcFocused) this.exitCalculator();
    if (this.deckFocused) this.exitDeck();
    if (this.resumeFocused) this.exitResume();
    const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const pose = this.photoWall.getStage2CameraPose(aspect);
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
    this.cameraRig.goToPhotoWall(pose.pos, pose.target, pose.fov, 0.68);
    this.requestRender(8);
  }

  public exitPhotoWall(): void {
    if (this.cameraRig.getMode() !== 'photowall') return;
    this.photoWall?.setHoveredPhoto(null);
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
    this.cameraRig.returnToDesk();
    this.requestRender(6);
  }

  public returnToDesk(fromWheel = false): void {
    const prevMode = this.cameraRig.getMode();
    this.monitorEnterAccum = 0;
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    this.requestRender(6);
    // 只要电脑里插着软盘，返回桌面时统一自动弹出归位
    this.tapeDeck.eject();
    if (prevMode === 'floppies') {
      this.exitFloppyBox();
      return;
    }
    if (prevMode === 'photowall') {
      this.exitPhotoWall();
      return;
    }
    if (this.resumeFocused) {
      this.exitResume();
      return;
    }
    if (this.calcFocused) {
      this.exitCalculator();
      return;
    }
    if (this.deckFocused) {
      this.exitDeck();
      return;
    }
    this.cameraRig.returnToDesk(fromWheel);
  }

  public isDeckFocused(): boolean {
    return this.deckFocused;
  }

  /**
   * 点桌上的磁带机：镜头推近到「磁带机 + 磁带盒」这一组。
   *
   * 机位不是写死的：把磁带机和磁带盒的包围盒并起来，从磁带机正前上方俯看，
   * 按当前画面比例反算相机离多远才能把这一整组框进去（竖屏自动退远）。
   * 这样特写里既看得清机身和仓门，也能直接点磁带盒换带，不用退回桌面再点。
   */
  public focusDeck(): void {
    if (!this.cassettePlayer || this.deckFocused) return;
    if (this.calcFocused) this.exitCalculator();
    const pose = this.computeDeckGroupPose() ?? {
      ...this.cassettePlayer.getFocusPose(),
      halfWidth: this.cassettePlayer.getFocusHalfWidth(),
    };
    this.deckFocused = true;
    this.cameraRig.goToDeck(pose.position, pose.target, pose.halfWidth, 0.85);

    if (this.deckFillLight) {
      this.deckFillLight.position.copy(pose.position).add(new THREE.Vector3(-0.06, 0.1, 0.04));
      this.deckFillLight.intensity = 0.15;
      this.deckFillLight.visible = true;
    }
    if (this.bokehPass) {
      this.bokehPass.enabled = true;
      // 对焦在磁带机上；光圈收小一点，后面的磁带盒也要看得清
      this.bokehPass.materialBokeh.uniforms['focus'].value = pose.distance;
      this.bokehPass.materialBokeh.uniforms['aperture'].value = 0.0035;
    }
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
  }

  /**
   * 磁带机 + 磁带盒一起入镜的机位。
   *
   * 视角固定（竖直 34°），相机沿「磁带机正前上方」这条线往后退，
   * 退到整组刚好落在画面安全区里为止；顶栏状态条和底部返回按钮各占一条边。
   */
  private computeDeckGroupPose(): {
    position: THREE.Vector3;
    target: THREE.Vector3;
    distance: number;
    halfWidth: number;
  } | null {
    const player = this.cassettePlayer;
    if (!player) return null;
    player.group.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(player.group);
    if (box.isEmpty()) return null;

    const camera = this.cameraRig.camera;
    const aspect = Math.max(camera.aspect, 0.3);
    const FOV = 34;
    // 画面安全区（NDC）：左右留边，上面让开状态条，下面让开返回按钮
    const LIMIT = { left: -0.86, right: 0.86, top: 0.6, bottom: -0.8 };

    // 相机相对目标的方位：磁带机正前方偏左一点、俯角 38°（够陡，才不会被机身挡住后面的盒子）
    const front = new THREE.Vector3(0, 0, 1).transformDirection(player.group.matrixWorld);
    front.y = 0;
    front.normalize();
    const side = new THREE.Vector3(-front.z, 0, front.x); // 画面里的左手边
    const elev = THREE.MathUtils.degToRad(38);
    const dir = front
      .clone()
      .multiplyScalar(Math.cos(elev))
      .addScaledVector(side, Math.cos(elev) * 0.12)
      .add(new THREE.Vector3(0, Math.sin(elev), 0))
      .normalize();

    const probe = new THREE.PerspectiveCamera(FOV, aspect, 0.01, 10);
    // 取景用参考点：机身八个角 + 磁带盒和磁带「摊开后」的位置，
    // 这样磁带升起来摊开时也不会被切到画面外
    const corners: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y])
        for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    if (this.cassetteRack) this.cassetteRack.getFramingPoints(corners);
    const group = new THREE.Box3().setFromPoints(corners);

    const target = group.getCenter(new THREE.Vector3());
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const v = new THREE.Vector3();

    /** 当前目标点下，把整组投影到画面上，返回投影范围和是否越界 */
    const project = (distance: number) => {
      probe.position.copy(target).addScaledVector(dir, distance);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      probe.updateProjectionMatrix();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const c of corners) {
        v.copy(c).project(probe);
        minX = Math.min(minX, v.x);
        maxX = Math.max(maxX, v.x);
        minY = Math.min(minY, v.y);
        maxY = Math.max(maxY, v.y);
      }
      const fits = minX >= LIMIT.left && maxX <= LIMIT.right && minY >= LIMIT.bottom && maxY <= LIMIT.top;
      return { minX, maxX, minY, maxY, fits };
    };

    // 先把整组挪到安全区正中，再退到刚好装得下：来回两轮就够了
    let distance = 0.5;
    for (let round = 0; round < 3; round += 1) {
      let lo = 0.15;
      let hi = 2.4;
      for (let i = 0; i < 24; i += 1) {
        const mid = (lo + hi) / 2;
        if (project(mid).fits) hi = mid;
        else lo = mid;
      }
      distance = hi;
      const p = project(distance);
      // 画面里偏了多少，就沿相机的右 / 上方向把目标点往反方向挪多少
      // （目标点往右挪，画面里的东西就往左走）
      const shiftX = (p.minX + p.maxX) / 2 - (LIMIT.left + LIMIT.right) / 2;
      const shiftY = (p.minY + p.maxY) / 2 - (LIMIT.top + LIMIT.bottom) / 2;
      if (Math.abs(shiftX) < 0.004 && Math.abs(shiftY) < 0.004) break;
      const halfH = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * distance;
      probe.position.copy(target).addScaledVector(dir, distance);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      right.setFromMatrixColumn(probe.matrixWorld, 0);
      up.setFromMatrixColumn(probe.matrixWorld, 1);
      target.addScaledVector(right, shiftX * halfH * aspect).addScaledVector(up, shiftY * halfH);
    }

    const position = target.clone().addScaledVector(dir, distance);
    // CameraRig 用「机器占多宽」反算视角：这里直接给成固定 34° 对应的宽度
    const halfWidth = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * distance * aspect;
    return { position, target, distance, halfWidth };
  }

  /** 点空白处 / Esc / 点返回：收拢磁带盒、隐藏返回标签、镜头退回书桌，景深关掉（磁带机照常在放） */
  public exitDeck(): void {
    if (!this.deckFocused) return;
    this.deckFocused = false;
    this.knobDrag = null;
    this.cassetteRack?.setHover(null, null);
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    if (this.bokehPass) this.bokehPass.enabled = false;
    if (this.deckFillLight) {
      this.deckFillLight.visible = false;
      this.deckFillLight.intensity = 0;
    }
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
    this.cameraRig.returnToDesk();
    this.requestRender(6);
  }

  /** 键盘快捷键：空格 播放/停止，← 倒带，→ 快进，↑↓ 音量 */
  public deckPress(key: DeckKey): void {
    this.tapeAudio.press(key);
  }

  public deckTogglePlay(): void {
    this.tapeAudio.press(this.tapeAudio.state.transport === 'play' ? 'stop' : 'play');
  }

  public deckAdjustVolume(delta: number): void {
    this.tapeAudio.setVolume(this.tapeAudio.state.volume + delta);
  }

  /** 现在有没有音乐在响：背景音乐在放，或磁带机在放且没静音 */
  public isSoundOn(): boolean {
    const s = this.tapeAudio.state;
    return this.ambientAudio.isPlaying() || (s.transport === 'play' && !s.muted);
  }

  /**
   * 声音总开关：
   * 开 —— 优先开启后台配置的多轨背景音乐（若未配置背景音乐则自动放一盘 LO-FI 磁带）；同时取消磁带静音
   * 关 —— 暂停背景音乐并静音磁带
   */
  public setSoundOn(on: boolean): void {
    this.tapeAudio.unlock(); // 浏览器只认点击回调里的同步调用
    const s = this.tapeAudio.state;
    if (!on) {
      this.ambientAudio.setMasterOn(false);
      if (!s.muted) this.tapeAudio.toggleMute();
      this.callbacks.onDeckStateChange?.(this.tapeAudio.state, this.tapeAudio.tapeTitle);
      return;
    }
    if (s.muted) this.tapeAudio.toggleMute();
    if (this.ambientAudio.hasTracks()) {
      this.ambientAudio.setDucked(this.tapeAudio.state.transport === 'play' && !this.tapeAudio.state.muted);
      this.ambientAudio.setMasterOn(true);
      this.callbacks.onDeckStateChange?.(this.tapeAudio.state, this.tapeAudio.tapeTitle);
      return;
    }
    if (s.tape < 0) {
      // 磁带盒在、那一盘也还在盒里：让它飞进机器；否则至少让声音先响起来
      if (this.cassetteRack?.isLoadable(SOUND_ON_TAPE)) this.cassetteRack.play(SOUND_ON_TAPE);
      else this.tapeAudio.loadTape(SOUND_ON_TAPE);
    } else if (s.transport !== 'play') {
      this.tapeAudio.press('play');
    }
  }

  private pickDeck(): DeckPick | null {
    if (!this.cassettePlayer) return null;
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    return this.cassettePlayer.pick(this.raycaster);
  }

  private setDeckHover(control: DeckPick['control'], x: number, y: number): void {
    let meta: InteractiveTargetMeta | null = null;
    if (control === 'knob') {
      const state = this.tapeAudio.state;
      meta = {
        id: 'deck_volume',
        label: `音量 ${Math.round(state.volume * 100)}%${state.muted ? '（已静音）' : ''} · 上下拖动`,
        action: 'deck_knob',
      };
    } else if (control) {
      meta = DECK_BUTTON_META[control];
    }
    this.hoveredMeta = meta;
    this.callbacks.onHoverChange?.(meta, x, y);
  }

  public isCalculatorFocused(): boolean {
    return this.calcFocused;
  }

  public isResumeFocused(): boolean {
    return this.resumeFocused;
  }

  /** PDF 和 pdf.js 都推迟到第一次打开档案袋时下载；加载前使用内置简历纸面 */
  private ensureResumePages(): void {
    if (!this.resumeLoader || this.resumeLoadPromise) return;
    this.resumeLoadPromise = this.resumeLoader()
      .then((pages) => {
        if (pages.length > 0) this.resumeFolder?.setPages(pages);
        this.markActive();
      })
      .catch((err) => {
        console.warn('[resume] 延迟加载失败，继续使用内置简历', err);
      });
  }

  /**
   * 点桌上的档案袋（或顶栏「简历」）：袋子飞到镜头前、翻成正面朝人，
   * 相机推到特写并开景深，到位后自己开盖、把 A4 简历抽出来。
   */
  public focusResume(): void {
    if (!this.resumeFolder || this.resumeFocused) return;
    void this.ensureResumePages();
    if (this.calcFocused) this.exitCalculator();
    if (this.deckFocused) this.exitDeck();

    const cam = this.cameraRig.camera;
    const forward = new THREE.Vector3();
    cam.getWorldDirection(forward);

    // 焦点取相机正前方 0.62m，稍微压到桌面高度一带，纸面正对人
    const anchor = cam.position.clone().addScaledVector(forward, 0.62);
    anchor.y = THREE.MathUtils.clamp(anchor.y - 0.08, 1.0, 1.26);
    const dist = 0.57;
    const camTarget = anchor.clone().addScaledVector(forward, -dist);

    this.resumeFocused = true;
    this.resumeFolder.focusOn(anchor, camTarget, 0.72);
    this.cameraRig.goToResume(camTarget, anchor, this.getSheetFov(dist - 0.05), 0.72);

    if (this.resumeFillLight) {
      this.resumeFillLight.position.copy(camTarget).add(new THREE.Vector3(0.1, 0.16, 0.3));
      this.resumeFillLight.intensity = 1.15;
      this.resumeFillLight.visible = true;
    }
    if (this.bokehPass) {
      this.bokehPass.enabled = true;
      this.bokehPass.materialBokeh.uniforms['focus'].value = dist - 0.05;
      this.bokehPass.materialBokeh.uniforms['aperture'].value = 0.007;
    }
    this.markActive();
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
  }

  /** 点背景 / Esc：把纸收回袋子、合盖，袋子飞回桌面，景深关掉 */
  public exitResume(): void {
    if (!this.resumeFocused) return;
    this.resumeFocused = false;
    this.resumeFolder?.flyHome(0.66);
    if (this.bokehPass) this.bokehPass.enabled = false;
    if (this.resumeFillLight) {
      this.resumeFillLight.visible = false;
      this.resumeFillLight.intensity = 0;
    }
    this.cameraRig.returnToDesk();
  }

  /** 特写里点纸张：翻到第二页 / 翻回来 */
  public flipResumePage(): void {
    this.resumeFolder?.flipPage();
    this.markActive();
  }

  /** 袋子里还有没有第二页可翻（只有一页的 PDF 就别提示「点纸张翻页」） */
  public resumeCanFlip(): boolean {
    return this.resumeFolder?.canFlip() ?? false;
  }

  /** 按纸张在画面里占多大换算垂直视角，竖屏也不会把纸裁掉 */
  private getSheetFov(distance: number): number {
    const aspect = Math.max(this.cameraRig.camera.aspect, 0.35);
    const halfH = RESUME_SHEET.height * 0.5;
    const halfW = RESUME_SHEET.width * 0.56;
    const fovV = THREE.MathUtils.radToDeg(2 * Math.atan((halfH * 1.06) / distance));
    const fovH = THREE.MathUtils.radToDeg(2 * Math.atan((halfW * 1.06) / (distance * aspect)));
    return THREE.MathUtils.clamp(Math.max(fovV, fovH), 26, 74);
  }

  /** 点桌上的计算器：机身飞到镜头前，相机推到特写，背景开景深虚化 */
  public focusCalculator(): void {
    if (!this.calculator || this.calcFocused) return;
    const cam = this.cameraRig.camera;
    const forward = new THREE.Vector3();
    cam.getWorldDirection(forward);

    // 焦点固定取相机正前方 0.62m，再让相机推到 0.30m 处，无论用户从哪个角度环视都成立
    const anchor = cam.position.clone().addScaledVector(forward, 0.62);
    anchor.y = THREE.MathUtils.clamp(anchor.y, 1.02, 1.3);
    const camTarget = anchor.clone().addScaledVector(forward, -0.345);

    this.calcFocused = true;
    this.calculator.focusOn(anchor, camTarget, 0.66);
    this.cameraRig.goToCalculator(camTarget, anchor, 34, 0.86);

    if (this.calcFillLight) {
      this.calcFillLight.position.copy(camTarget).add(new THREE.Vector3(0.16, 0.2, 0.26));
      this.calcFillLight.intensity = 1.5;
      this.calcFillLight.visible = true;
    }

    if (this.bokehPass) {
      this.bokehPass.enabled = true;
      this.bokehPass.materialBokeh.uniforms['focus'].value = 0.345;
      this.bokehPass.materialBokeh.uniforms['aperture'].value = 0.008;
    }
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
  }

  /** 点背景 / Esc：计算器飞回桌面，景深关掉 */
  public exitCalculator(): void {
    if (!this.calcFocused) return;
    this.calcFocused = false;
    this.calculator?.setHovered(null);
    this.calculator?.flyHome(0.7);
    if (this.bokehPass) this.bokehPass.enabled = false;
    if (this.calcFillLight) {
      this.calcFillLight.visible = false;
      this.calcFillLight.intensity = 0;
    }
    this.cameraRig.returnToDesk();
  }

  private pickCalculatorButton(): string | null {
    if (!this.calculator) return null;
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    return this.calculator.resolvePress(this.raycaster).buttonId;
  }

  public stepCrtPage(delta: number): void {
    this.crtDisplay.stepPage(delta);
  }

  public scrollCrtBy(deltaY: number): void {
    this.crtDisplay.scrollBy(deltaY);
  }

  public wantsCrtTextInput(): boolean {
    return this.cameraRig.getMode() === 'monitor' && this.crtDisplay.wantsTextInput();
  }

  public handleCrtKeyDown(e: KeyboardEvent): boolean {
    if (this.cameraRig.getMode() !== 'monitor') return false;
    return this.crtDisplay.handleKeyDown(e);
  }

  public insertCrtText(text: string): void {
    if (this.cameraRig.getMode() !== 'monitor') return;
    this.crtDisplay.insertText(text);
  }

  private requestRender(frames = 2): void {
    this.renderFramesLeft = Math.max(this.renderFramesLeft, frames);
  }

  private requestShadowUpdate(frames = 2): void {
    this.shadowFramesLeft = Math.max(this.shadowFramesLeft, frames);
    this.requestRender(frames);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('pointermove', this.markActive, { passive: true });
    window.addEventListener('keydown', this.markActive);
    window.addEventListener('wheel', this.markActive, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private drawerLayoutMode: 'drawer' | 'case' | 'full' = 'drawer';
  private sitePreviewProjectId: string | null = null;

  public setDrawerLayout(mode: 'drawer' | 'case' | 'full', animate = true): void {
    this.drawerLayoutMode = mode;
    this.applyDrawerLayout(animate);
    this.requestRender(6);
  }

  private applyDrawerLayout(animate: boolean): void {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    let shiftRightPx = 0;
    let shiftDownPx = 0;
    if (this.drawerLayoutMode === 'drawer') {
      if (w >= 960) {
        const drawerW = Math.min(Math.round(w * 0.475), 720);
        shiftRightPx = drawerW * 0.5;
        shiftDownPx = 24;
      } else {
        shiftRightPx = 0;
        shiftDownPx = Math.round(48 + h * 0.17 - h * 0.5);
      }
    } else if (this.drawerLayoutMode === 'case') {
      if (w >= 960) {
        shiftRightPx = Math.round(w * 0.18);
        shiftDownPx = Math.round(-h * 0.06);
      }
    }
    this.cameraRig.setScreenCenterShift(shiftRightPx, shiftDownPx, animate, 0.64);
  }

  public focusSiteSection(
    section: 'hero' | 'work' | 'about' | 'music' | 'contact' | 'explore',
    animate = true
  ): void {
    if (this.cameraRig.getMode() !== 'desk') return;
    if (section !== 'work') {
      this.sitePreviewProjectId = null;
      this.tapeDeck.setHoveredProject(null, false);
      this.cameraRig.clearDeskPointFocus(0.62);
    }
    if (section === 'hero') this.cameraRig.setDeskViewPreset(0, 0.02, -0.18, animate, 0.64);
    else if (section === 'explore') this.cameraRig.setDeskViewPreset(0, 0, 0, animate, 0.64);
    else if (section === 'work') this.cameraRig.setDeskViewPreset(0.24, 0.22, -0.24, animate, 0.68);
    else if (section === 'about') this.cameraRig.setDeskViewPreset(-0.26, 0.24, -0.2, animate, 0.68);
    else if (section === 'music') this.cameraRig.setDeskViewPreset(-0.42, 0.18, -0.16, animate, 0.68);
    else if (section === 'contact') this.cameraRig.setDeskViewPreset(0.42, 0.14, -0.14, animate, 0.68);
    this.requestRender(6);
  }

  public previewFloppy(projectId: string | null, zoomCamera = true): void {
    this.sitePreviewProjectId = projectId;
    if (!projectId) {
      this.tapeDeck.setHoveredProject(null, false);
      this.cameraRig.clearDeskPointFocus(0.62);
      this.requestRender(6);
      return;
    }
    this.tapeDeck.setHoveredProject(projectId, zoomCamera);
    if (zoomCamera && this.cameraRig.getMode() === 'desk') {
      const pose = this.tapeDeck.getShowcaseCameraPose(projectId);
      if (pose) {
        this.cameraRig.focusDeskPoint(pose.camPos, pose.target, pose.fov, 0.56);
      }
    }
    this.requestRender(6);
  }

  public playTapeByIndex(index: number): void {
    this.tapeAudio.unlock();
    this.cassetteRack?.play(index);
    this.requestRender(4);
  }

  public resize(): void {
    this.handleResize();
  }

  private handleResize = (): void => {
    const w = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    if (this.bloomPass) {
      const pr = Math.min(window.devicePixelRatio, this.quality.pixelRatioCap);
      this.bloomPass.setSize(w * pr * BLOOM_RESOLUTION_SCALE, h * pr * BLOOM_RESOLUTION_SCALE);
    }
    this.requestShadowUpdate(2);
    this.cameraRig.setViewportSize(w, h);
    this.applyDrawerLayout(false);
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.deckFocused) {
      e.preventDefault();
      // 滚轮停在旋钮上：调音量
      if (this.pickDeck()?.control === 'knob') {
        this.tapeAudio.setVolume(this.tapeAudio.state.volume - e.deltaY * 0.0008);
        this.setDeckHover('knob', e.clientX, e.clientY);
      }
      return;
    }
    if (this.calcFocused) {
      e.preventDefault();
      return;
    }
    const mode = this.cameraRig.getMode();
    if (mode === 'monitor') {
      e.preventDefault();
      // 最大化显示器状态下，滚轮只滚动屏内画面内容，不退出特写（只有点击「返回桌面」或按 Esc 才返回）
      this.crtDisplay.scrollBy(e.deltaY * 1.15);
      return;
    }

    if (mode === 'desk') {
      e.preventDefault();
      // 滚轮一直往前拉到最近距离后，继续往前滚自动无缝切入电脑特写（无需额外点击）
      if (e.deltaY < 0 && this.cameraRig.isAtMinDeskZoom()) {
        const now = performance.now();
        if (now - this.monitorEnterAt > 500) this.monitorEnterAccum = 0;
        this.monitorEnterAt = now;
        this.monitorEnterAccum += -e.deltaY;
        if (this.monitorEnterAccum >= 50) {
          this.monitorEnterAccum = 0;
          this.markActive();
          this.goToMonitor();
        }
        return;
      }
      this.monitorEnterAccum = 0;
      this.cameraRig.zoomDeskBy(e.deltaY);
    }
  };

  /** 把鼠标 / 手指位置换算成画布上的归一化坐标（触屏点按没有 pointermove，得在这里补上） */
  private updatePointer(e: PointerEvent | WheelEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointer.set(nx, ny);
  }

  private handlePointerMove = (e: PointerEvent): void => {
    this.updatePointer(e);

    const mode = this.cameraRig.getMode();
    // 两段式交互：只有进入磁带机第二阶段特写 (deckFocused) 后才允许磁带盒摊开与单盘探出
    if (!this.deckFocused) {
      this.cassetteRack?.setHover(null, null);
    }

    if (this.deckFocused) {
      if (this.knobDrag) {
        const drag = this.knobDrag;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        // 往上 / 往右拖是调大
        this.tapeAudio.setVolume(drag.start + (dx - dy) / 170);
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.setDeckHover('knob', e.clientX, e.clientY);
        return;
      }
      if (this.cameraRig.isOrbitDragging()) {
        const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        if (moved > 4) {
          this.cameraRig.moveOrbitDrag(e.clientX, e.clientY);
          this.canvas.style.cursor = 'grabbing';
          this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
          this.setDeckHover(null, e.clientX, e.clientY);
          return;
        }
      }
      const pick = this.pickDeck();
      if (pick?.control || pick?.onBody) {
        // 机身和按键优先：磁带盒在机身后面，被挡住的部分不该被点穿
        this.cassetteRack?.setHover(null, null);
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.canvas.style.cursor = pick.control ? 'pointer' : 'grab';
        this.setDeckHover(pick.control ?? null, e.clientX, e.clientY);
        this.requestRender(4);
        return;
      }
      // 第二阶段磁带盒：指到磁带盒才摊开，指到具体某盘磁带才探出，点一下装带
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const rackPick = this.cassetteRack?.pick(this.raycaster) ?? null;
      this.cassetteRack?.setHover(rackPick?.box ?? null, rackPick?.index ?? null);
      this.setDeckHover(null, e.clientX, e.clientY);
      if (rackPick?.over) {
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        const index = rackPick.index;
        this.canvas.style.cursor = index !== null ? 'pointer' : 'default';
        if (index !== null && this.cassetteRack) {
          this.callbacks.onHoverChange?.(this.cassetteRack.metaOf(index), e.clientX, e.clientY);
        } else {
          this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
        }
        this.requestRender(4);
        return;
      }
      // 悬停在磁带机与磁带盒以外的其他位置：显示跟随光标的「← 返回」标签，点击返回桌面（按住拖拽仍可环绕视角）
      this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
      this.callbacks.onBackCursorChange?.(true, e.clientX, e.clientY);
      this.canvas.style.cursor = 'pointer';
      this.requestRender(4);
      return;
    }

    if (this.calcFocused) {
      const buttonId = this.pickCalculatorButton();
      this.calculator?.setHovered(buttonId);
      this.canvas.style.cursor = buttonId ? 'pointer' : 'default';
      this.clearHover(e.clientX, e.clientY);
      return;
    }

    if (mode === 'monitor') {
      if (this.isDraggingCrtScroll) {
        const dy = this.lastTouchY - e.clientY;
        this.lastTouchY = e.clientY;
        this.crtDisplay.scrollBy(dy * 2.2);
        return;
      }

      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);

      // 1. 检测 3D 显示器画面 UV 悬停
      if (this.crtDisplaySurface) {
        const screenHits = this.raycaster.intersectObject(this.crtDisplaySurface, false);
        if (screenHits[0]?.uv) {
          const state = this.crtDisplay.setPointerUv(screenHits[0].uv);
          this.canvas.style.cursor = state.cursor;
          this.clearHover(e.clientX, e.clientY);
          return;
        }
      }
      this.crtDisplay.setPointerUv(null);

      // 2. 在特写模式下依然允许点击实体电源键！
      if (this.crtPowerBtnMesh) {
        const powerHits = this.raycaster.intersectObject(this.crtPowerBtnMesh, false);
        if (powerHits.length > 0) {
          const meta = INTERACTIVE_META.crt_power_btn;
          this.hoveredMeta = meta;
          this.canvas.style.cursor = 'pointer';
          this.callbacks.onHoverChange?.(meta, e.clientX, e.clientY);
          return;
        }
      }

      this.canvas.style.cursor = 'default';
      this.clearHover(e.clientX, e.clientY);
      return;
    }

    // 第二阶段（照片墙特写）：悬停单张拍立得浮起高亮，移到空白处显示「← 返回」
    if (mode === 'photowall') {
      this.crtDisplay.setPointerUv(null);
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.photoWall?.pickInStage2(this.raycaster) ?? null;

      if (pick?.kind === 'photo' && pick.photo) {
        this.photoWall?.setHoveredPhoto(pick.photo.id);
        const photoMeta: InteractiveTargetMeta = {
          id: `photo_${pick.photo.id}`,
          label: pick.photo.caption ? `${pick.photo.caption} · 点击查看大图` : '点击查看大图',
          action: 'photowall',
        };
        this.hoveredMeta = photoMeta;
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.callbacks.onHoverChange?.(photoMeta, e.clientX, e.clientY);
        this.canvas.style.cursor = 'pointer';
        this.requestRender(6);
        return;
      }

      this.photoWall?.setHoveredPhoto(null);
      if (this.hoveredMeta) {
        this.hoveredMeta = null;
        this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
      }
      if (pick?.kind === 'board') {
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.canvas.style.cursor = 'default';
        this.requestRender(4);
        return;
      }
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onBackCursorChange?.(true, e.clientX, e.clientY);
      this.requestRender(2);
      return;
    }

    // 第二阶段（软盘收纳盒特写）：悬停某张软盘时单盘抽出，悬停其他空白位置时显示跟随光标的 Back 返回标签
    if (mode === 'floppies') {
      this.crtDisplay.setPointerUv(null);
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.tapeDeck.pickInStage2(this.raycaster);

      if (pick?.kind === 'disk') {
        this.tapeDeck.setHoveredProject(pick.project.id, false);
        this.hoveredMeta = null;
        this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.canvas.style.cursor = 'pointer';
        this.requestRender(4);
        return;
      }

      this.tapeDeck.setHoveredProject(null, false);
      if (pick?.kind === 'holder') {
        this.hoveredMeta = null;
        this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.canvas.style.cursor = 'default';
        this.requestRender(4);
        return;
      }

      // 左侧麦金塔电脑整体（屏幕或机身正面）可直接点击推近阅读，其余所有位置一律显示「← 返回」提示
      const macTargets = [this.crtDisplaySurface, this.macClassic?.body].filter(Boolean) as THREE.Object3D[];
      if (macTargets.length > 0 && this.raycaster.intersectObjects(macTargets, false).length > 0) {
        const screenMeta: InteractiveTargetMeta = {
          id: 'crt_screen',
          label: '查看电脑桌面',
          action: 'computer',
        };
        this.hoveredMeta = screenMeta;
        this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);
        this.callbacks.onHoverChange?.(screenMeta, e.clientX, e.clientY);
        this.canvas.style.cursor = 'pointer';
        return;
      }

      if (this.hoveredMeta) {
        this.hoveredMeta = null;
        this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
      }
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onBackCursorChange?.(true, e.clientX, e.clientY);
      this.requestRender(2);
      return;
    }

    this.callbacks.onBackCursorChange?.(false, e.clientX, e.clientY);

    // 桌面主视角：支持按住拖拽微调视角（带安全范围限制）
    if (this.cameraRig.isDeskDragging()) {
      this.cameraRig.moveDeskDrag(e.clientX, e.clientY);
      this.canvas.style.cursor = 'grabbing';
      this.clearHover(e.clientX, e.clientY);
      return;
    }

    this.crtDisplay.setPointerUv(null);
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, false);
    const hit = hits[0]?.object;
    const hitKey =
      hit?.name.startsWith('lamp_head_') || hit?.name === 'lamp_bulb' ? 'lamp_head' : hit?.name;
    // 第一阶段桌面全景：整个收纳盒与盒内所有软盘一律作为整体识别（不触发单盘移动）
    const meta = this.tapeDeck.metaForMesh(hit, false) ?? (hitKey ? INTERACTIVE_META[hitKey] ?? null : null);

    if (meta) {
      this.cassetteRack?.setHover(null, null);
      this.hoveredMeta = meta;
      if (!this.sitePreviewProjectId) {
        this.tapeDeck.setHoveredProject(null, false);
      }
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onHoverChange?.(meta, e.clientX, e.clientY);
      return;
    }

    // 第一阶段桌面全景：磁带盒与磁带播放器视为一个整体（悬停不摊开磁带，只提示点击进入特写）
    const rackPick = this.cassetteRack?.pick(this.raycaster) ?? null;
    this.cassetteRack?.setHover(null, null);
    if (!this.sitePreviewProjectId) {
      this.tapeDeck.setHoveredProject(null, false);
    }
    if (rackPick?.over) {
      const deckMeta = INTERACTIVE_META['cassette_player'];
      this.hoveredMeta = deckMeta;
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onHoverChange?.(deckMeta, e.clientX, e.clientY);
      return;
    }
    this.hoveredMeta = null;
    this.canvas.style.cursor = 'grab';
    this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
  };

  private clearHover(x: number, y: number): void {
    if (!this.sitePreviewProjectId) {
      this.tapeDeck.setHoveredProject(null, false);
    }
    if (this.hoveredMeta) {
      this.hoveredMeta = null;
      this.callbacks.onHoverChange?.(null, x, y);
    }
  }

  private handlePointerLeave = (): void => {
    this.cassetteRack?.setHover(null, null);
    this.callbacks.onBackCursorChange?.(false, 0, 0);
    if (this.cameraRig.getMode() === 'floppies') {
      this.tapeDeck.setHoveredProject(null, false);
      this.requestRender(4);
    }
    if (this.deckFocused && !this.knobDrag) {
      this.hoveredMeta = null;
      this.callbacks.onHoverChange?.(null, 0, 0);
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    const mode = this.cameraRig.getMode();
    if (mode !== 'monitor' && !this.crtDisplaySurface) return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    const hits = this.crtDisplaySurface ? this.raycaster.intersectObject(this.crtDisplaySurface, false) : [];
    if (hits[0]?.uv) {
      e.preventDefault();
      this.markActive();
      this.crtDisplay.handleRightClickAtUv(hits[0].uv);
    } else if (mode === 'monitor') {
      e.preventDefault();
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.button === 2) return;
    this.markActive();
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.updatePointer(e);
    if (this.deckFocused) {
      // 按住旋钮开始拖：上下拖调音量，单纯点一下是静音；其他区域按住拖动围绕磁带机环绕镜头
      if (this.pickDeck()?.control === 'knob') {
        this.knobDrag = {
          x: e.clientX,
          y: e.clientY,
          start: this.tapeAudio.state.volume,
          moved: false,
        };
        this.canvas.setPointerCapture?.(e.pointerId);
        this.canvas.style.cursor = 'ns-resize';
      } else {
        this.cameraRig.beginOrbitDrag(e.clientX, e.clientY);
      }
      return;
    }
    if (this.calcFocused) return;

    // 档案袋特写：鼠标在纸上显示可点（翻页）
    if (this.resumeFocused) {
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.resumeFolder?.pick(this.raycaster) ?? null;
      this.canvas.style.cursor = pick === 'sheet' ? 'pointer' : 'default';
      this.clearHover(e.clientX, e.clientY);
      return;
    }

    const mode = this.cameraRig.getMode();
    if (mode === 'desk') {
      this.cameraRig.beginOrbitDrag(e.clientX, e.clientY);
    } else if (mode === 'monitor') {
      // 最大化显示器状态下只操作屏内画面：按标题栏拖窗口，其余按住拖动滚动屏内内容，不移动镜头
      this.isDraggingCrtScroll = !this.crtPointerDown();
      this.lastTouchY = e.clientY;
    }
  };

  /** 按下时如果正好在屏内窗口的标题栏上，返回 true（交给屏内系统拖窗口） */
  private crtPointerDown(): boolean {
    if (!this.crtDisplaySurface) return false;
    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    const hits = this.raycaster.intersectObject(this.crtDisplaySurface, false);
    return hits[0]?.uv ? this.crtDisplay.pointerDownAtUv(hits[0].uv) : false;
  }

  private handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 2) return;
    this.markActive();
    const mode = this.cameraRig.getMode();
    this.updatePointer(e);

    if (this.deckFocused) {
      this.cameraRig.endOrbitDrag();
      if (this.knobDrag) {
        const moved = this.knobDrag.moved;
        this.knobDrag = null;
        if (this.canvas.hasPointerCapture?.(e.pointerId)) {
          this.canvas.releasePointerCapture(e.pointerId);
        }
        if (!moved) this.tapeAudio.toggleMute();
        this.canvas.style.cursor = 'pointer';
        return;
      }
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist > 6) return;
      const pick = this.pickDeck();
      if (pick?.control === 'knob') return;
      if (pick?.control) {
        this.tapeAudio.press(pick.control);
        return;
      }
      if (pick?.onBody) return;
      // 特写里直接点磁带盒里的磁带：当场换带，保持在当前特写机位
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const rackPick = this.cassetteRack?.pick(this.raycaster);
      if (rackPick?.over) {
        if (rackPick.index !== null) {
          this.tapeAudio.unlock();
          this.cassetteRack?.play(rackPick.index);
          this.markActive();
        }
        return;
      }
      // 点击磁带机与磁带盒以外的其他位置（非拖拽）：与项目软盘盒一致，退回桌面全景
      this.exitDeck();
      return;
    }

    if (this.calcFocused) {
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist > 6) return;
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const hit = this.calculator?.resolvePress(this.raycaster);
      if (hit?.buttonId && this.calculator) {
        this.calculator.press(hit.buttonId, this.clock.elapsedTime);
        return;
      }
      // 点在机身上（比如屏幕区域）不销毁焦点，只有点背景才飞回桌面
      if (hit?.onBody) return;
      this.exitCalculator();
      return;
    }
    if (this.resumeFocused) {
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.resumeFolder?.pick(this.raycaster) ?? null;
      if (pick === 'sheet') {
        if (dist <= 6) this.resumeFolder?.flipPage();
        return;
      }
      if (pick === 'folder') return;
      // 点背景才退回书桌
      this.exitResume();
      return;
    }

    this.cameraRig.endOrbitDrag();

    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);

    if (mode === 'monitor') {
      this.isDraggingCrtScroll = false;
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);

      // 优先命中 3D 显示器屏幕内部的按钮、窗口拖放或桌面图标拖放
      if (this.crtDisplaySurface) {
        const screenHits = this.raycaster.intersectObject(this.crtDisplaySurface, false);
        if (screenHits[0]?.uv) {
          if (dist <= 6 || this.crtDisplay.isDragging()) {
            this.crtDisplay.pointerUpAtUv(screenHits[0].uv);
          } else {
            this.crtDisplay.cancelDrag();
          }
          return;
        }
      }
      this.crtDisplay.cancelDrag();
      if (dist > 6) return;

      // 命中实体 Power 键
      if (this.crtPowerBtnMesh) {
        const powerHits = this.raycaster.intersectObject(this.crtPowerBtnMesh, false);
        if (powerHits.length > 0) {
          this.togglePower();
          return;
        }
      }
      return;
    }

    if (dist > 6) return;

    // 第二阶段（照片墙特写）点击分发：点拍立得查看大图，点软木板空白保持，点外侧返回桌面
    if (mode === 'photowall') {
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.photoWall?.pickInStage2(this.raycaster) ?? null;
      if (pick?.kind === 'photo' && pick.photo) {
        this.callbacks.onZoomImage?.(pick.photo.imageUrl, pick.photo.caption || '照片墙');
        return;
      }
      if (pick?.kind === 'board') {
        return;
      }
      this.exitPhotoWall();
      return;
    }

    // 第二阶段（软盘收纳盒特写）点击分发：点软盘插入电脑，点屏幕推近阅读，点其余任意位置返回桌面全景
    if (mode === 'floppies') {
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const pick = this.tapeDeck.pickInStage2(this.raycaster);
      if (pick?.kind === 'disk') {
        this.tapeDeck.setHoveredProject(null, false);
        this.selectProjectTape(pick.project.id);
        return;
      }
      if (pick?.kind === 'holder') {
        return;
      }
      const macTargets = [this.crtDisplaySurface, this.macClassic?.body].filter(Boolean) as THREE.Object3D[];
      if (macTargets.length > 0 && this.raycaster.intersectObjects(macTargets, false).length > 0) {
        this.goToMonitor();
        return;
      }
      this.exitFloppyBox();
      return;
    }

    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, false);
    const hit = hits[0]?.object;
    if (!hit) {
      // 第一阶段桌面全景：点击磁带盒或盒内磁带与点击磁带机一致，作为整体先聚焦推近到第二阶段特写
      const rackPick = this.cassetteRack?.pick(this.raycaster);
      if (rackPick?.over) {
        this.clearHover(e.clientX, e.clientY);
        this.focusDeck();
      }
      return;
    }

    const hitKey =
      hit.name.startsWith('lamp_head_') || hit.name === 'lamp_bulb' ? 'lamp_head' : hit.name;
    const meta = this.tapeDeck.metaForMesh(hit, false) ?? INTERACTIVE_META[hitKey];
    if (!meta) return;

    if (meta.action === 'lamp') {
      const on = this.lighting.toggleLamp();
      this.requestShadowUpdate(2);
      this.callbacks.onLampToggle?.(on);
    } else if (meta.action === 'floor_lamp') {
      this.lighting.toggleFloorLamp();
      this.requestShadowUpdate(2);
    } else if (meta.action === 'power') {
      this.togglePower();
    } else if (meta.action === 'computer') {
      this.clearHover(e.clientX, e.clientY);
      this.goToMonitor();
    } else if (meta.action === 'calculator') {
      this.clearHover(e.clientX, e.clientY);
      this.focusCalculator();
    } else if (meta.action === 'resume') {
      this.clearHover(e.clientX, e.clientY);
      this.focusResume();
    } else if (meta.action === 'penholder') {
      this.penHolder?.shake();
    } else if (meta.action === 'photowall') {
      this.clearHover(e.clientX, e.clientY);
      this.focusPhotoWall();
    } else if (meta.action === 'deck') {
      this.clearHover(e.clientX, e.clientY);
      this.focusDeck();
    } else if (meta.action === 'floppy_box') {
      this.clearHover(e.clientX, e.clientY);
      this.focusFloppyBox();
    } else if (meta.action === 'tape' && meta.projectId) {
      this.clearHover(e.clientX, e.clientY);
      this.selectProjectTape(meta.projectId);
    }
  };

  private animate = (): void => {
    this.animId = requestAnimationFrame(this.animate);
    if (document.hidden) return;

    const now = performance.now();
    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    // 音频播放仍保留硬件线程驱动；只在需要动画/输入时更新视觉控制器
    this.tapeAudio.update(dt);
    this.ambientAudio.update(dt);
    const crtUpdated = this.crtDisplay.update(dt, elapsed);
    const clockTicked = this.wallClock?.update(elapsed) ?? false;

    const bloomSettling =
      this.bloomPass !== null &&
      Math.abs(this.bloomPass.strength - (this.cameraRig.getMode() === 'monitor' ? 0 : BLOOM_STRENGTH)) > 0.002;
    const exposureSettling =
      Math.abs(this.renderer.toneMappingExposure - (this.deckFocused ? DECK_EXPOSURE : BASE_EXPOSURE)) > 0.002;

    const shadowsMoving =
      this.tapeDeck.isBusy() ||
      !!this.cassetteRack?.isBusy() ||
      !!this.resumeFolder?.isBusy() ||
      !!this.photoWall?.isBusy() ||
      this.calcFocused;

    const active =
      this.isBusy(now) ||
      crtUpdated ||
      clockTicked ||
      bloomSettling ||
      exposureSettling ||
      shadowsMoving ||
      this.renderFramesLeft > 0 ||
      this.shadowFramesLeft > 0;

    // 关键节能逻辑：没有任何动画、输入或 CRT 变更时彻底跳过 WebGL 渲染（0 FPS），CPU/GPU 与风扇立即降温
    if (!active) return;

    if (this.renderFramesLeft > 0) this.renderFramesLeft -= 1;

    this.cameraRig.update(dt);
    this.lighting.update(elapsed);
    this.tapeDeck.update(dt);
    this.photoWall?.update(dt);
    this.keycapRig?.update(dt);
    this.penHolder?.update(dt);
    this.cassettePlayer?.update(dt);
    this.cassetteRack?.update(dt);
    this.calculator?.update(dt, elapsed);
    this.resumeFolder?.update(dt, elapsed);

    if (this.bloomPass) {
      const target = this.cameraRig.getMode() === 'monitor' ? 0 : BLOOM_STRENGTH;
      const next = THREE.MathUtils.lerp(this.bloomPass.strength, target, Math.min(1, dt * 6));
      this.bloomPass.strength = next;
      this.bloomPass.enabled = next > 0.004;
    }

    const exposureTarget = this.deckFocused ? DECK_EXPOSURE : BASE_EXPOSURE;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      this.renderer.toneMappingExposure,
      exposureTarget,
      Math.min(1, dt * 5)
    );

    // 阴影只在物理物件/光源实际变化时才重算（鼠标悬停、屏内操作、放音乐绝不重算阴影）
    if (shadowsMoving || this.shadowFramesLeft > 0) {
      this.renderer.shadowMap.needsUpdate = true;
      if (this.shadowFramesLeft > 0) this.shadowFramesLeft -= 1;
    }

    // 电脑特写且后处理关闭时，直出 WebGL 硬件 MSAA 渲染，跳过 EffectComposer 离屏二次采样，文字最锐利且更省电
    const directCrisp =
      this.cameraRig.getMode() === 'monitor' &&
      (!this.bloomPass || !this.bloomPass.enabled) &&
      (!this.bokehPass || !this.bokehPass.enabled);
    if (directCrisp) {
      this.renderer.render(this.scene, this.cameraRig.camera);
    } else {
      this.composer.render();
    }
  };

  /**
   * 场景现在是否「真正在动」：相机未到位、拖拽中、CRT 视频/读盘动画、或最近 450ms 内有交互，才满帧渲染；
   * 静止阅读屏幕或静止听歌时自动休眠，不空烧显卡。
   */
  private isBusy(now: number): boolean {
    if (document.hidden) return false;
    if (!this.cameraRig.isSettled()) return true;
    if (this.tapeDeck.isBusy() || this.cassetteRack?.isBusy()) return true;
    if (this.deckFocused && this.tapeAudio.speed !== 0) return true;
    if (this.isDraggingCrtScroll || this.knobDrag || this.isDeskDragging()) return true;
    if (this.crtDisplay.isAnimating()) return true;
    return now - this.lastActiveAt < IDLE_AFTER_MS;
  }

  private isDeskDragging(): boolean {
    return this.cameraRig.isDeskDragging();
  }

  /** 任何真实输入都标记一下，让渲染循环唤醒；450ms 后自动回到零功耗休眠 */
  private markActive = (): void => {
    this.lastActiveAt = performance.now();
    this.requestRender(2);
  };

  /** 切到后台就停帧，回来再续上：后台页面不该继续烧 GPU */
  private handleVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.animId);
      this.animId = 0;
    } else if (!this.animId) {
      this.clock.getDelta(); // 丢掉暂停期间累积的时间，避免回来时动画瞬移
      this.requestShadowUpdate(2);
      this.animate();
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.animId);
    this.bloomPass?.dispose();
    this.crtDisplay.dispose();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointermove', this.markActive);
    window.removeEventListener('keydown', this.markActive);
    window.removeEventListener('wheel', this.markActive);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.calculator?.dispose();
    this.calculator = null;
    this.keycapRig?.dispose();
    this.retroMouse?.dispose();
    this.retroMouse = null;
    this.tapeAudio.dispose();
    this.ambientAudio.dispose();
    this.tapeDeck.dispose();
    this.cassetteRack?.dispose();
    this.cassetteRack = null;
    this.cassettePlayer?.dispose();
    this.cassettePlayer = null;
    this.penHolder?.dispose();
    this.penHolder?.group.removeFromParent();
    this.penHolder = null;
    if (this.booksDecor) {
      this.booksDecor.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
      this.booksDecor.removeFromParent();
      this.booksDecor = null;
    }
    this.photoWall?.dispose();
    this.photoWall = null;
    this.deskLamp?.dispose();
    this.deskLamp = null;
    this.wallClock?.dispose();
    this.wallClock = null;
    this.macClassic?.dispose();
    this.macClassic = null;
    this.renderer.dispose();
  }
}
