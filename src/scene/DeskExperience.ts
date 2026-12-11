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
import { getTapes } from '../config/catalog';
import { CameraRig, type CameraMode } from './CameraRig';
import { WindowView } from './WindowView';
import { LightingController } from './LightingController';
import { FloppyDeckController, type FloppyPhase } from './FloppyDeckController';
import { CrtDisplayRenderer } from './CrtDisplayRenderer';
import { addDeskBooks, addPenHolder, narrowDeskRight, type PenHolder } from './DeskDecor';
import { buildMacClassic, type MacClassicParts } from './MacClassicModel';
import { KeycapRig } from './KeycapRig';
import { addRetroMouse, type RetroMouse } from './RetroMouse';
import { addCassettePlayer, type CassettePlayer, type DeckPick } from './CassettePlayer';
import { addCassetteRack, type CassetteRack } from './CassetteRack';
import { TapeAudio, type DeckKey, type TapeState } from '../audio/TapeAudio';
import { Calculator } from './Calculator';
import { addResumeFolder, RESUME_SHEET, type ResumeFolder } from './ResumeFolder';

/** 泛光强度（远离屏幕时）：只给灯泡、烛火、LED 这些高光点加一点光晕 */
const BLOOM_STRENGTH = 0.22;
/**
 * 泛光用画面 0.6 倍的分辨率算：它本来就是全屏模糊，降分辨率后肉眼几乎看不出，
 * 但采样量少 64%，这是整页最贵的一笔开销。
 */
const BLOOM_RESOLUTION_SCALE = 0.6;
/** 空闲（没有交互、没走带、镜头静止）时降到 30 帧，省一半 GPU */
const IDLE_FRAME_INTERVAL = 1000 / 30;

/** 桌面全景的曝光 / 磁带机特写时收暗一档 */
const BASE_EXPOSURE = 1.02;
const DECK_EXPOSURE = 0.85;
/** 鼠标/键盘静止多久算「空闲」 */
const IDLE_AFTER_MS = 1500;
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
  /** 后台那份 PDF 简历渲染好的纸面 */
  private readonly resumePages: HTMLCanvasElement[];

  private interactiveObjects: THREE.Object3D[] = [];
  private crtDisplaySurface: THREE.Mesh | null = null;
  private crtPowerBtnMesh: THREE.Object3D | null = null;
  private crtScreenMat: THREE.MeshStandardMaterial | null = null;
  private crtPowerLedMat: THREE.MeshStandardMaterial | null = null;

  private hoveredMeta: InteractiveTargetMeta | null = null;
  private powerOn = true;
  private pointerDownPos = { x: 0, y: 0 };
  private isDraggingCrtScroll = false;
  private lastTouchY = 0;
  private animId = 0;
  /** 最近一次真实输入（鼠标 / 键盘 / 滚轮）的时间，用来判断场景是不是「静止」了 */
  private lastActiveAt = 0;
  private lastFrameAt = 0;
  /** 还有几帧需要重算阴影（刚加载完、刚切换到某机位时补几帧） */
  private shadowFramesLeft = 0;
  /** 屏幕特写里「往回滚」的累计量，攒够一截就退出特写回到桌面，避免手一抖就弹出去 */
  private monitorExitAccum = 0;
  private monitorExitAt = 0;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks: DeskCallbacks = {},
    quality: QualitySettings = detectQuality(),
    /** 后台那份 PDF 简历渲染好的纸面（每页一张 canvas） */
    resumePages: HTMLCanvasElement[] = []
  ) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.quality = quality;
    this.resumePages = resumePages;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.pixelRatioCap));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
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

    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight, (mode) => {
      this.callbacks.onModeChange?.(mode);
    });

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

    // 磁带机：声音、走带位置都在这里；按键和旋钮只是它的"手"
    this.tapeAudio = new TapeAudio((state) => {
      this.cassettePlayer?.setTransport(state.transport);
      this.cassettePlayer?.setVolume(state.volume, state.muted);
      this.callbacks.onDeckStateChange?.(state, this.tapeAudio.tapeTitle);
    });
    // 磁带机里有哪些磁带：内置 5 盘 + 后台新增的（带 MP3 的走文件）
    this.tapeAudio.setTapes(
      getTapes().map((t) => ({ title: t.title, audioUrl: t.audioUrl }))
    );

    this.crtDisplay = new CrtDisplayRenderer({
      onEjectTape: () => this.ejectProjectTape(),
      onZoomImage: (src, caption) => this.callbacks.onZoomImage?.(src, caption),
      onOpenExternal: (url) => window.open(url, '_blank', 'noopener'),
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
        // 装带读取完成后自动推近大显示器，直接在 3D 显示器内浏览项目
        if (this.powerOn) {
          this.monitorExitAccum = 0;
          this.cameraRig.goToMonitor();
        }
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

    loader.load(
      this.quality.modelUrl,
      (gltf) => {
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
            'crt_screen',
            'crt_power_btn',
            'crt_power_led',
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

          this.macClassic = buildMacClassic(root, {
            x: (caseBox.min.x + caseBox.max.x) / 2,
            deskY: deskBox.max.y,
            frontZ: caseBox.max.z - 0.02,
            shadows: this.quality.shadows,
          });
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
            pages: this.resumePages,
          });
          this.interactiveObjects.push(this.resumeFolder.hit);
        }

        this.cameraRig.syncSceneAnchors(root);
        this.lighting.bindSceneObjects(root);
        const diskMeshes = this.tapeDeck.bindSceneObjects(root);
        // 原磁带网格已被软盘取代并隐藏，从可点击列表里剔除，换成新的软盘
        this.interactiveObjects = this.interactiveObjects.filter((obj) => obj.visible !== false);
        this.interactiveObjects.push(...diskMeshes);
        if (this.macClassic) {
          this.interactiveObjects.push(this.macClassic.body, this.macClassic.powerButton);
        }
        this.booksDecor = addDeskBooks(this.scene, root, { shadows: this.quality.shadows });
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

      this.crtScreenMat = new THREE.MeshPhysicalMaterial({
        map: this.crtDisplay.texture,
        emissiveMap: this.crtDisplay.texture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.92,
        roughness: 0.24,
        specularIntensity: 0.45,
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
      this.crtScreenMat.emissiveIntensity = this.powerOn ? 0.92 : 0.02;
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
    this.callbacks.onPowerChange?.(this.powerOn);
    return this.powerOn;
  }

  public selectProjectTape(projectId: string): void {
    if (!this.powerOn) {
      this.powerOn = true;
      this.applyPowerVisuals();
      this.callbacks.onPowerChange?.(true);
    }
    if (this.cameraRig.getMode() !== 'desk') {
      this.cameraRig.returnToDesk();
    }
    this.tapeDeck.selectProject(projectId);
  }

  public ejectProjectTape(): void {
    if (this.cameraRig.getMode() === 'monitor') {
      this.cameraRig.returnToDesk();
    }
    this.tapeDeck.eject();
  }

  public getActiveProject(): ProjectItem | null {
    return this.tapeDeck.getActiveProject();
  }

  public getCameraMode(): CameraMode {
    return this.cameraRig.getMode();
  }

  public goToMonitor(): void {
    this.monitorExitAccum = 0;
    this.cameraRig.goToMonitor();
  }

  public returnToDesk(): void {
    this.monitorExitAccum = 0;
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
    this.cameraRig.returnToDesk();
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

  /** 点空白处 / Esc：镜头退回书桌，景深关掉（磁带机照常在放） */
  public exitDeck(): void {
    if (!this.deckFocused) return;
    this.deckFocused = false;
    this.knobDrag = null;
    if (this.bokehPass) this.bokehPass.enabled = false;
    if (this.deckFillLight) {
      this.deckFillLight.visible = false;
      this.deckFillLight.intensity = 0;
    }
    this.clearHover(window.innerWidth / 2, window.innerHeight / 2);
    this.cameraRig.returnToDesk();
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

  /** 现在有没有音乐在响：磁带机在放，而且没静音 */
  public isSoundOn(): boolean {
    const s = this.tapeAudio.state;
    return s.transport === 'play' && !s.muted;
  }

  /**
   * 右下角的声音开关：
   * 开 —— 取消静音；机器里没磁带就装一盘（LO-FI），装了没在放就按下播放键
   * 关 —— 静音（磁带照常走带）
   */
  public setSoundOn(on: boolean): void {
    this.tapeAudio.unlock(); // 浏览器只认点击回调里的同步调用
    const s = this.tapeAudio.state;
    if (!on) {
      if (!s.muted) this.tapeAudio.toggleMute();
      return;
    }
    if (s.muted) this.tapeAudio.toggleMute();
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

  /**
   * 点桌上的档案袋（或顶栏「简历」）：袋子飞到镜头前、翻成正面朝人，
   * 相机推到特写并开景深，到位后自己开盖、把 A4 简历抽出来。
   */
  public focusResume(): void {
    if (!this.resumeFolder || this.resumeFocused) return;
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

  public goToWindow(): void {
    this.cameraRig.goToWindow();
  }

  public stepCrtPage(delta: number): void {
    this.crtDisplay.stepPage(delta);
  }

  public scrollCrtBy(deltaY: number): void {
    this.crtDisplay.scrollBy(deltaY);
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
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    if (this.bloomPass) {
      const pr = Math.min(window.devicePixelRatio, this.quality.pixelRatioCap);
      this.bloomPass.setSize(w * pr * BLOOM_RESOLUTION_SCALE, h * pr * BLOOM_RESOLUTION_SCALE);
    }
    this.shadowFramesLeft = 2;
    this.cameraRig.setAspect(w / h);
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
      // 往回滚（滚轮缩小方向）：屏幕里已经滚到顶了，就顺势退出屏幕特写、回到桌面全景。
      // 还在往下翻内容时，滚轮继续交给屏幕里的窗口用。
      if (e.deltaY > 0 && this.crtDisplay.isAtScrollTop()) {
        const now = performance.now();
        if (now - this.monitorExitAt > 500) this.monitorExitAccum = 0;
        this.monitorExitAt = now;
        this.monitorExitAccum += e.deltaY;
        if (this.monitorExitAccum >= 60) {
          this.monitorExitAccum = 0;
          this.markActive();
          this.returnToDesk();
        }
        return;
      }
      this.monitorExitAccum = 0;
      this.crtDisplay.scrollBy(e.deltaY * 1.15);
      return;
    }

    if (mode === 'desk') {
      // 如果鼠标正好指在 3D 显示器屏幕上，滚轮优先滚动屏幕里打开的窗口；其余区域滚轮缩放相机距离
      if (this.crtDisplaySurface) {
        this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
        const hits = this.raycaster.intersectObject(this.crtDisplaySurface, false);
        if (hits.length > 0) {
          e.preventDefault();
          this.crtDisplay.scrollBy(e.deltaY * 1.15);
          return;
        }
      }
      e.preventDefault();
      this.cameraRig.zoomDeskBy(e.deltaY);
    }
  };

  /** 把鼠标 / 手指位置换算成画布上的归一化坐标（触屏点按没有 pointermove，得在这里补上） */
  private updatePointer(e: PointerEvent | WheelEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointer.set(nx, ny);
    this.cameraRig.setPointerNormalized(nx, ny);
  }

  private handlePointerMove = (e: PointerEvent): void => {
    this.updatePointer(e);

    const mode = this.cameraRig.getMode();
    // 磁带机特写里磁带盒也要能指、要点，所以只在别的特写里才收掉它的悬停
    if (this.calcFocused || (mode !== 'desk' && !this.deckFocused)) {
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
        this.setDeckHover('knob', e.clientX, e.clientY);
        return;
      }
      const pick = this.pickDeck();
      if (pick?.control || pick?.onBody) {
        // 机身和按键优先：磁带盒在机身后面，被挡住的部分不该被点穿
        this.cassetteRack?.setHover(null, null);
        this.canvas.style.cursor = pick.control ? 'pointer' : 'default';
        this.setDeckHover(pick.control ?? null, e.clientX, e.clientY);
        return;
      }
      // 磁带盒：特写里也能直接指到某盘磁带、点一下就换带
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
      const rackPick = this.cassetteRack?.pick(this.raycaster) ?? null;
      this.cassetteRack?.setHover(rackPick?.box ?? null, rackPick?.index ?? null);
      this.setDeckHover(null, e.clientX, e.clientY);
      if (rackPick?.over) {
        const index = rackPick.index;
        this.canvas.style.cursor = index !== null ? 'pointer' : 'default';
        if (index !== null && this.cassetteRack) {
          this.callbacks.onHoverChange?.(this.cassetteRack.metaOf(index), e.clientX, e.clientY);
        }
        return;
      }
      this.canvas.style.cursor = 'default';
      return;
    }

    if (this.calcFocused) {
      const buttonId = this.pickCalculatorButton();
      this.calculator?.setHovered(buttonId);
      this.canvas.style.cursor = buttonId ? 'pointer' : 'default';
      this.clearHover(e.clientX, e.clientY);
      return;
    }

    if (mode === 'window') {
      this.cameraRig.moveWindowDrag(e.clientX, e.clientY);
      this.canvas.style.cursor = 'grab';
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
    // 软盘按网格反查项目（后台新增的软盘不在 INTERACTIVE_META 里）
    const meta = this.tapeDeck.metaForMesh(hit) ?? (hitKey ? INTERACTIVE_META[hitKey] ?? null : null);

    if (meta) {
      this.cassetteRack?.setHover(null, null);
      this.hoveredMeta = meta;
      this.tapeDeck.setHoveredProject(meta.action === 'tape' ? meta.projectId ?? null : null);
      this.canvas.style.cursor = 'pointer';
      this.callbacks.onHoverChange?.(meta, e.clientX, e.clientY);
      return;
    }

    // 磁带盒：鼠标移上去，这一盒的磁带升起来摊开；指到哪盘，哪盘往外探
    const rackPick = this.cassetteRack?.pick(this.raycaster) ?? null;
    this.cassetteRack?.setHover(rackPick?.box ?? null, rackPick?.index ?? null);
    this.hoveredMeta = null;
    this.tapeDeck.setHoveredProject(null);
    if (rackPick?.over) {
      const index = rackPick.index;
      this.canvas.style.cursor = index !== null ? 'pointer' : 'grab';
      this.callbacks.onHoverChange?.(
        index !== null && this.cassetteRack ? this.cassetteRack.metaOf(index) : null,
        e.clientX,
        e.clientY
      );
      return;
    }
    this.canvas.style.cursor = 'grab';
    this.callbacks.onHoverChange?.(null, e.clientX, e.clientY);
  };

  private clearHover(x: number, y: number): void {
    this.tapeDeck.setHoveredProject(null);
    if (this.hoveredMeta) {
      this.hoveredMeta = null;
      this.callbacks.onHoverChange?.(null, x, y);
    }
  }

  private handlePointerLeave = (): void => {
    this.cassetteRack?.setHover(null, null);
    if (this.deckFocused && !this.knobDrag) {
      this.hoveredMeta = null;
      this.callbacks.onHoverChange?.(null, 0, 0);
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.updatePointer(e);
    if (this.deckFocused) {
      // 按住旋钮开始拖：上下拖调音量，单纯点一下是静音
      if (this.pickDeck()?.control === 'knob') {
        this.knobDrag = {
          x: e.clientX,
          y: e.clientY,
          start: this.tapeAudio.state.volume,
          moved: false,
        };
        this.canvas.setPointerCapture?.(e.pointerId);
        this.canvas.style.cursor = 'ns-resize';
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
    if (mode === 'window') {
      this.cameraRig.beginWindowDrag(e.clientX, e.clientY);
      this.canvas.style.cursor = 'grabbing';
    } else if (mode === 'desk') {
      this.cameraRig.beginDeskDrag(e.clientX, e.clientY);
    } else if (mode === 'monitor') {
      // 按在窗口标题栏上 = 拖窗口；否则按住拖动 = 滚动屏幕内容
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
    const mode = this.cameraRig.getMode();
    this.updatePointer(e);

    if (this.deckFocused) {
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
      // 点在机身上不退出，只有点背景才退回书桌
      if (pick?.onBody) return;
      // 特写里直接点磁带盒里的磁带：当场换带，不用先退回桌面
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

    if (mode === 'window') {
      this.cameraRig.endWindowDrag();
      this.canvas.style.cursor = 'grab';
      return;
    }

    if (mode === 'desk') {
      this.cameraRig.endDeskDrag();
    }

    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);

    if (mode === 'monitor') {
      this.isDraggingCrtScroll = false;
      this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);

      // 优先命中 3D 显示器屏幕内部的按钮或图片；拖过窗口标题栏的话这里只收尾不点击
      if (this.crtDisplaySurface) {
        const screenHits = this.raycaster.intersectObject(this.crtDisplaySurface, false);
        if (screenHits[0]?.uv) {
          if (dist <= 6) this.crtDisplay.pointerUpAtUv(screenHits[0].uv);
          else this.crtDisplay.cancelDrag();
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

    this.raycaster.setFromCamera(this.pointer, this.cameraRig.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveObjects, false);
    const hit = hits[0]?.object;
    if (!hit) {
      // 没点到别的物件：看看是不是点中了磁带盒里的某盘磁带（这次点击同时放行音频）
      const rackPick = this.cassetteRack?.pick(this.raycaster);
      if (rackPick && rackPick.index !== null) {
        this.tapeAudio.unlock();
        this.cassetteRack?.play(rackPick.index);
      }
      return;
    }

    const hitKey =
      hit.name.startsWith('lamp_head_') || hit.name === 'lamp_bulb' ? 'lamp_head' : hit.name;
    const meta = this.tapeDeck.metaForMesh(hit) ?? INTERACTIVE_META[hitKey];
    if (!meta) return;

    if (meta.action === 'window') {
      this.clearHover(e.clientX, e.clientY);
      this.cameraRig.goToWindow();
    } else if (meta.action === 'lamp') {
      const on = this.lighting.toggleLamp();
      this.callbacks.onLampToggle?.(on);
    } else if (meta.action === 'floor_lamp') {
      this.lighting.toggleFloorLamp();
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
    } else if (meta.action === 'deck') {
      this.clearHover(e.clientX, e.clientY);
      this.focusDeck();
    } else if (meta.action === 'tape' && meta.projectId) {
      this.clearHover(e.clientX, e.clientY);
      this.selectProjectTape(meta.projectId);
    }
  };

  private animate = (): void => {
    this.animId = requestAnimationFrame(this.animate);
    const now = performance.now();
    const busy = this.isBusy(now);
    // 空闲时降到 30 帧：画面基本静止，帧率减半，GPU 占用和发热也跟着降
    if (!busy && now - this.lastFrameAt < IDLE_FRAME_INTERVAL) return;
    this.lastFrameAt = now;

    const dt = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.elapsedTime;

    this.cameraRig.update(dt);
    this.windowView.update(elapsed);
    this.lighting.update(elapsed);
    this.tapeDeck.update(dt);
    this.keycapRig?.update(dt);
    this.penHolder?.update(dt);
    this.tapeAudio.update(dt);
    this.cassettePlayer?.update(dt);
    this.cassetteRack?.update(dt);
    this.crtDisplay.update(dt, elapsed);
    this.calculator?.update(dt, elapsed);
    this.resumeFolder?.update(dt, elapsed);

    // 贴近屏幕时把泛光收掉：整屏白色窗口会被泛光糊成一片，文字看不清
    if (this.bloomPass) {
      const target = this.cameraRig.getMode() === 'monitor' ? 0 : BLOOM_STRENGTH;
      const next = THREE.MathUtils.lerp(this.bloomPass.strength, target, Math.min(1, dt * 6));
      this.bloomPass.strength = next;
      this.bloomPass.enabled = next > 0.004;
    }

    // 磁带机特写：这一组就在台灯正下方，按桌面全景的曝光会白成一片，收一点才看得清标签和按键
    const exposureTarget = this.deckFocused ? DECK_EXPOSURE : BASE_EXPOSURE;
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(
      this.renderer.toneMappingExposure,
      exposureTarget,
      Math.min(1, dt * 5)
    );

    // 阴影只在有东西动、或切换机位后的几帧里重算
    if (busy || this.shadowFramesLeft > 0) {
      this.renderer.shadowMap.needsUpdate = true;
      if (this.shadowFramesLeft > 0) this.shadowFramesLeft -= 1;
    }

    this.composer.render();
  };

  /**
   * 场景现在是否「有东西在动」：
   * 镜头过渡中、磁带在走、磁带机/计算器特写、或最近 0.9 秒内有输入，都算忙。
   */
  private isBusy(now: number): boolean {
    if (document.hidden) return false;
    if (this.cameraRig.getMode() !== 'desk') return true;
    if (!this.cameraRig.isSettled()) return true;
    if (this.tapeAudio.state.transport !== 'stop') return true;
    if (this.deckFocused || this.calcFocused || this.resumeFocused) return true;
    // 档案袋在飞 / 在开盖 / 纸在抽出来，也要按 60 帧走
    if (this.resumeFolder?.isBusy()) return true;
    if (this.isDraggingCrtScroll || this.knobDrag) return true;
    if (this.isDeskDragging()) return true;
    // 换带时仓门在翻、磁带在飞：这时候画面和阴影都得跟着动
    if (this.cassetteRack?.isBusy()) return true;
    return now - this.lastActiveAt < IDLE_AFTER_MS;
  }

  private isDeskDragging(): boolean {
    return this.cameraRig.isDeskDragging();
  }

  /** 任何真实输入都标记一下，让渲染循环知道「该回 60 帧了」 */
  private markActive = (): void => {
    this.lastActiveAt = performance.now();
  };

  /** 切到后台就停帧，回来再续上：后台页面不该继续烧 GPU */
  private handleVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.animId);
      this.animId = 0;
    } else if (!this.animId) {
      this.clock.getDelta(); // 丢掉暂停期间累积的时间，避免回来时动画瞬移
      this.lastFrameAt = 0;
      this.shadowFramesLeft = 2;
      this.animate();
    }
  };

  public dispose(): void {
    cancelAnimationFrame(this.animId);
    this.bloomPass?.dispose();
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointermove', this.markActive);
    window.removeEventListener('keydown', this.markActive);
    window.removeEventListener('wheel', this.markActive);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerleave', this.handlePointerLeave);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.calculator?.dispose();
    this.calculator = null;
    this.keycapRig?.dispose();
    this.retroMouse?.dispose();
    this.retroMouse = null;
    this.tapeAudio.dispose();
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
    this.macClassic?.dispose();
    this.macClassic = null;
    this.renderer.dispose();
  }
}
