import * as THREE from 'three';
import { loadImage } from '../config/art';
import { getPhotoWall } from '../config/catalog';
import type { RemotePhotoItem } from '../types/catalog';

interface PolaroidRig {
  photo: RemotePhotoItem;
  visualGroup: THREE.Group;
  hitMesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  basePos: THREE.Vector3;
  baseTilt: number;
  hover: number;
}

export interface PhotoWallPick {
  kind: 'photo' | 'board';
  photo?: RemotePhotoItem;
}

export interface PhotoWallHandle {
  group: THREE.Group;
  boardHitMesh: THREE.Mesh;
  setHoveredPhoto: (photoId: string | null) => void;
  pickInStage2: (raycaster: THREE.Raycaster) => PhotoWallPick | null;
  getStage2CameraPose: (aspect: number) => { pos: THREE.Vector3; target: THREE.Vector3; fov: number };
  update: (dt: number) => void;
  isBusy: () => boolean;
  dispose: () => void;
}

const PIN_COLORS = [0xe86a2c, 0xcfa26c, 0x588157, 0xd84339, 0x3e6b99, 0xe0a82e];

/** 生成自然浅原木纹理（参考图浅原木色细边框） */
function createLightWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#d3ac80';
  ctx.fillRect(0, 0, 512, 128);

  for (let y = 0; y < 128; y += 2) {
    const wave = Math.sin(y * 0.22) * 0.5 + 0.5;
    ctx.fillStyle = wave > 0.5 ? 'rgba(154, 108, 62, 0.14)' : 'rgba(242, 218, 184, 0.11)';
    ctx.fillRect(0, y, 512, 1.5);
  }
  for (let i = 0; i < 42; i += 1) {
    const y = (i * 19 + 7) % 128;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(130, 86, 44, 0.16)' : 'rgba(255, 238, 212, 0.12)';
    ctx.lineWidth = 1 + (i % 2);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(170, y + ((i % 5) - 2) * 3, 340, y - ((i % 4) - 1.5) * 3, 512, y);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** 生成颗粒感暖棕软木纹理 */
function createCorkTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 768;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 温暖软木底色 + 四周轻微内暗角
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.12, w * 0.5, h * 0.5, w * 0.65);
  grad.addColorStop(0, '#c6935d');
  grad.addColorStop(0.75, '#b68049');
  grad.addColorStop(1, '#9d6a37');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 确定性伪随机生成数千片天然软木颗粒
  let seed = 13379;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const tones = ['#8f5c2e', '#a36e3b', '#c99762', '#d7aa76', '#7a4b22', '#e0ba8c'];

  for (let i = 0; i < 6200; i += 1) {
    const x = rand() * w;
    const y = rand() * h;
    const rw = 2 + rand() * 8;
    const rh = 1.5 + rand() * 6;
    const rot = rand() * Math.PI;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    ctx.globalAlpha = 0.22 + rand() * 0.34;
    ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
    ctx.restore();
  }
  ctx.globalAlpha = 1;

  // 细微暗色孔隙增加真实颗粒感
  for (let i = 0; i < 1600; i += 1) {
    ctx.fillStyle = 'rgba(66, 36, 12, 0.24)';
    ctx.fillRect(rand() * w, rand() * h, 1.5 + rand() * 2.2, 1.2 + rand() * 1.8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 生成拍立得卡片背面的柔和投影贴图 */
function createDropShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);
  ctx.shadowColor = 'rgba(22, 12, 4, 0.52)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = 'rgba(22, 12, 4, 0.38)';
  ctx.fillRect(18, 18, 92, 92);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** 绘制拍立得相纸正面：上左右窄白边 + 底部宽白边 + 3:4 照片 + 底部手写感配文 */
function paintPolaroidFace(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  img: CanvasImageSource | null,
  caption: string,
  placeholderTitle?: string
): void {
  // 温暖相纸白底
  ctx.fillStyle = '#faf8f2';
  ctx.fillRect(0, 0, w, h);

  // 细微相纸边缘描边
  ctx.strokeStyle = 'rgba(60, 52, 42, 0.14)';
  ctx.lineWidth = 3;
  ctx.strokeRect(1.5, 1.5, w - 3, h - 3);

  // 照片区：左右 6.5%，顶部 6.2%，底部留 21.5% 经典拍立得宽下巴
  const padX = Math.round(w * 0.066);
  const padTop = Math.round(h * 0.056);
  const imgW = w - padX * 2;
  const imgH = Math.round(imgW * (4 / 3));

  ctx.fillStyle = '#e7e2d8';
  ctx.fillRect(padX, padTop, imgW, imgH);

  if (img) {
    const iw = img instanceof HTMLImageElement ? img.naturalWidth : (img as HTMLCanvasElement).width;
    const ih = img instanceof HTMLImageElement ? img.naturalHeight : (img as HTMLCanvasElement).height;
    if (iw > 0 && ih > 0) {
      const targetAspect = imgW / imgH;
      const srcAspect = iw / ih;
      let sx = 0;
      let sy = 0;
      let sw = iw;
      let sh = ih;
      if (srcAspect > targetAspect) {
        sw = ih * targetAspect;
        sx = (iw - sw) / 2;
      } else {
        sh = iw / targetAspect;
        sy = (ih - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, padX, padTop, imgW, imgH);
    }
  } else {
    // 占位或加载中视觉
    const g = ctx.createLinearGradient(padX, padTop, padX + imgW, padTop + imgH);
    g.addColorStop(0, '#ebe5d8');
    g.addColorStop(1, '#dcd3c2');
    ctx.fillStyle = g;
    ctx.fillRect(padX, padTop, imgW, imgH);
    ctx.fillStyle = '#7b7163';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 32px -apple-system, "PingFang SC", sans-serif';
    ctx.fillText(placeholderTitle || '照片载入中…', w / 2, padTop + imgH * 0.46);
    if (placeholderTitle) {
      ctx.font = '500 20px -apple-system, "PingFang SC", sans-serif';
      ctx.fillStyle = '#928777';
      ctx.fillText('在后台「照片墙」上传 3:4 照片', w / 2, padTop + imgH * 0.56);
    }
  }

  // 相片内嵌微弱阴影边框
  ctx.strokeStyle = 'rgba(20, 16, 12, 0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(padX, padTop, imgW, imgH);

  // 经典拍立得底部宽白边配文
  const chinTop = padTop + imgH;
  const chinCenterY = chinTop + (h - chinTop) * 0.5;
  if (caption) {
    ctx.fillStyle = '#2d2a26';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 26px "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif';
    ctx.fillText(caption, w / 2, chinCenterY, imgW - 8);
  }
}

/**
 * 替换电脑上方墙面旧挂画为「浅原木细框软木板 + 拍立得图钉照片墙」
 */
export function buildPhotoWall(
  scene: THREE.Scene,
  root: THREE.Object3D,
  options: { shadows: boolean }
): PhotoWallHandle {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  root.updateMatrixWorld(true);
  const oldNames = [
    'corkboard_surface',
    'corkboard_blueprint_sheet',
    'cb_sticky_note',
    'cb_frame_t',
    'cb_frame_b',
    'cb_frame_l',
    'cb_frame_r',
  ];
  const oldBox = new THREE.Box3();
  for (const name of oldNames) {
    const node = root.getObjectByName(name);
    if (!node) continue;
    oldBox.union(new THREE.Box3().setFromObject(node));
    node.visible = false;
  }

  const center = oldBox.isEmpty()
    ? new THREE.Vector3(-0.78, 1.72, -1.256)
    : oldBox.getCenter(new THREE.Vector3());
  const boardW = oldBox.isEmpty() ? 0.88 : Math.max(0.76, oldBox.max.x - oldBox.min.x);
  const boardH = oldBox.isEmpty() ? 0.62 : Math.max(0.54, oldBox.max.y - oldBox.min.y);
  const backZ = oldBox.isEmpty() ? -1.265 : oldBox.min.z;

  const group = new THREE.Group();
  group.name = 'photo_wall_root';
  group.position.set(center.x, center.y, backZ);

  const frameThickness = 0.017;
  const frameDepth = 0.022;
  const innerW = boardW - frameThickness * 2;
  const innerH = boardH - frameThickness * 2;

  const woodTex = track(createLightWoodTexture());
  const woodMat = track(
    new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.56,
      metalness: 0.04,
    })
  );

  // 1. 浅原木色细边框（四边精确拼接，对齐参考图极简木框）
  const topBarGeo = track(new THREE.BoxGeometry(boardW, frameThickness, frameDepth));
  const sideBarGeo = track(new THREE.BoxGeometry(frameThickness, innerH, frameDepth));

  const topBar = new THREE.Mesh(topBarGeo, woodMat);
  topBar.position.set(0, boardH / 2 - frameThickness / 2, frameDepth / 2);
  topBar.castShadow = options.shadows;
  topBar.receiveShadow = options.shadows;

  const botBar = new THREE.Mesh(topBarGeo, woodMat);
  botBar.position.set(0, -boardH / 2 + frameThickness / 2, frameDepth / 2);
  botBar.castShadow = options.shadows;
  botBar.receiveShadow = options.shadows;

  const leftBar = new THREE.Mesh(sideBarGeo, woodMat);
  leftBar.position.set(-boardW / 2 + frameThickness / 2, 0, frameDepth / 2);
  leftBar.castShadow = options.shadows;
  leftBar.receiveShadow = options.shadows;

  const rightBar = new THREE.Mesh(sideBarGeo, woodMat);
  rightBar.position.set(boardW / 2 - frameThickness / 2, 0, frameDepth / 2);
  rightBar.castShadow = options.shadows;
  rightBar.receiveShadow = options.shadows;

  group.add(topBar, botBar, leftBar, rightBar);

  // 2. 暖棕颗粒感软木底板（略微内嵌于木框内，形成自然立体层次）
  const corkZ = frameDepth * 0.58;
  const corkTex = track(createCorkTexture());
  const corkMat = track(
    new THREE.MeshStandardMaterial({
      map: corkTex,
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const corkGeo = track(new THREE.BoxGeometry(innerW + 0.002, innerH + 0.002, 0.008));
  const corkMesh = new THREE.Mesh(corkGeo, corkMat);
  corkMesh.position.set(0, 0, corkZ - 0.004);
  corkMesh.receiveShadow = options.shadows;
  group.add(corkMesh);

  // 整块照片墙的碰撞体（供第一阶段桌面全景 hover「查看照片墙」与点击聚焦）
  const boardHitGeo = track(new THREE.PlaneGeometry(boardW + 0.01, boardH + 0.01));
  const invisibleMat = track(
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  const boardHitMesh = new THREE.Mesh(boardHitGeo, invisibleMat);
  boardHitMesh.name = 'photo_wall_board';
  boardHitMesh.position.set(0, 0, frameDepth + 0.002);
  group.add(boardHitMesh);

  // 3. 拍立得照片卡片布局（最多 10 张：1-5 张单排居中，6-10 张双排错落）
  const photos = getPhotoWall().slice(0, 10);
  const rigs: PolaroidRig[] = [];
  const shadowTex = track(createDropShadowTexture());
  const paperEdgeMat = track(new THREE.MeshStandardMaterial({ color: 0xf4f0e6, roughness: 0.78 }));
  const pinMetalMat = track(new THREE.MeshStandardMaterial({ color: 0xd0d4da, metalness: 0.85, roughness: 0.25 }));

  const addPolaroidCard = (
    photo: RemotePhotoItem | null,
    x: number,
    y: number,
    cardW: number,
    cardH: number,
    tilt: number,
    pinColor: number
  ) => {
    const basePos = new THREE.Vector3(x, y, corkZ + 0.003);

    // 背后软投影
    const shadowGeo = track(new THREE.PlaneGeometry(cardW * 1.14, cardH * 1.12));
    const shadowMat = track(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    );
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.position.set(x + 0.004, y - 0.005, corkZ + 0.0008);
    shadowMesh.rotation.z = tilt;
    group.add(shadowMesh);

    const visualGroup = new THREE.Group();
    visualGroup.position.copy(basePos);
    visualGroup.rotation.z = tilt;
    group.add(visualGroup);

    // 拍立得相纸贴图（512×768：上左右窄白边 + 底部宽白边 + 3:4 照片区）
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    const tex = track(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    const repaint = (img: CanvasImageSource | null) => {
      paintPolaroidFace(
        ctx,
        canvas.width,
        canvas.height,
        img,
        photo?.caption ?? '三楼窗前的照片墙',
        photo ? undefined : '照片墙'
      );
      tex.needsUpdate = true;
    };
    repaint(null);
    if (photo?.imageUrl) {
      void loadImage(photo.imageUrl).then((img) => {
        if (img) repaint(img);
      });
    }

    const frontMat = track(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.42,
        metalness: 0.02,
      })
    );
    const cardGeo = track(new THREE.BoxGeometry(cardW, cardH, 0.0022));
    const cardMesh = new THREE.Mesh(cardGeo, [
      paperEdgeMat,
      paperEdgeMat,
      paperEdgeMat,
      paperEdgeMat,
      frontMat,
      paperEdgeMat,
    ]);
    cardMesh.castShadow = options.shadows;
    cardMesh.receiveShadow = options.shadows;
    visualGroup.add(cardMesh);

    // 顶部彩色立体圆头图钉
    const pinY = cardH * 0.475;
    const pinMat = track(new THREE.MeshStandardMaterial({ color: pinColor, roughness: 0.28, metalness: 0.08 }));
    const pinHeadGeo = track(new THREE.SphereGeometry(0.0066, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.65));
    pinHeadGeo.rotateX(Math.PI / 2);
    const pinHead = new THREE.Mesh(pinHeadGeo, pinMat);
    pinHead.position.set(0, pinY, 0.0045);
    pinHead.castShadow = options.shadows;
    visualGroup.add(pinHead);

    const pinNeckGeo = track(new THREE.CylinderGeometry(0.0022, 0.0018, 0.005, 12));
    pinNeckGeo.rotateX(Math.PI / 2);
    const pinNeck = new THREE.Mesh(pinNeckGeo, pinMetalMat);
    pinNeck.position.set(0, pinY, 0.0025);
    visualGroup.add(pinNeck);

    if (photo) {
      // 静态碰撞面（避免 hover 浮起时发生抖动）
      const hitGeo = track(new THREE.PlaneGeometry(cardW * 1.02, cardH * 1.02));
      const hitMesh = new THREE.Mesh(hitGeo, invisibleMat);
      hitMesh.position.set(x, y, corkZ + 0.009);
      hitMesh.rotation.z = tilt;
      hitMesh.userData.photoId = photo.id;
      group.add(hitMesh);

      rigs.push({
        photo,
        visualGroup,
        hitMesh,
        shadowMesh,
        basePos,
        baseTilt: tilt,
        hover: 0,
      });
    }
  };

  if (photos.length === 0) {
    // 尚无照片时，在软木板正中钉一张温暖的拍立得引导卡
    addPolaroidCard(null, 0, 0.005, 0.165, 0.248, -0.04, PIN_COLORS[0]);
  } else {
    const twoRows = photos.length > 5;
    const topCount = twoRows ? Math.ceil(photos.length / 2) : photos.length;
    const botCount = twoRows ? photos.length - topCount : 0;

    const cardW = twoRows ? Math.min(0.132, (innerW - 0.08) / Math.max(topCount, 4) - 0.018) : 0.146;
    const cardH = cardW * 1.5;

    const tilts = [-0.065, 0.048, -0.035, 0.062, -0.052, 0.042, -0.058, 0.036, -0.045, 0.054];
    const yJitters = [0.008, -0.007, 0.01, -0.006, 0.007, -0.008, 0.006, -0.007, 0.008, -0.005];

    const placeRow = (items: RemotePhotoItem[], rowY: number, indexOffset: number) => {
      const count = items.length;
      const maxSpan = innerW - cardW - 0.065;
      const step = count > 1 ? Math.min(cardW + 0.026, maxSpan / (count - 1)) : 0;
      const startX = -((count - 1) * step) / 2;
      items.forEach((ph, i) => {
        const gIdx = indexOffset + i;
        const x = startX + i * step;
        const y = rowY + yJitters[gIdx % yJitters.length];
        addPolaroidCard(ph, x, y, cardW, cardH, tilts[gIdx % tilts.length], PIN_COLORS[gIdx % PIN_COLORS.length]);
      });
    };

    if (twoRows) {
      const rowOffset = Math.min(innerH * 0.245, cardH * 0.56);
      placeRow(photos.slice(0, topCount), rowOffset, 0);
      if (botCount > 0) placeRow(photos.slice(topCount), -rowOffset, topCount);
    } else {
      placeRow(photos, 0.005, 0);
    }
  }

  scene.add(group);
  group.updateMatrixWorld(true);

  let hoveredPhotoId: string | null = null;

  return {
    group,
    boardHitMesh,
    setHoveredPhoto(photoId: string | null) {
      hoveredPhotoId = photoId;
    },
    pickInStage2(raycaster: THREE.Raycaster): PhotoWallPick | null {
      const photoHits = raycaster.intersectObjects(
        rigs.map((r) => r.hitMesh),
        false
      );
      if (photoHits.length > 0) {
        const hitId = photoHits[0].object.userData.photoId as string | undefined;
        const found = rigs.find((r) => r.photo.id === hitId);
        if (found) return { kind: 'photo', photo: found.photo };
      }
      if (raycaster.intersectObject(boardHitMesh, false).length > 0) {
        return { kind: 'board' };
      }
      return null;
    },
    getStage2CameraPose(aspect: number) {
      const fov = 42;
      const vFovRad = THREE.MathUtils.degToRad(fov);
      const safeAspect = Math.max(0.55, aspect);
      const distV = (boardH * 0.64) / Math.tan(vFovRad / 2);
      const distH = (boardW * 0.60) / (Math.tan(vFovRad / 2) * safeAspect);
      const dist = Math.max(distV, distH, 0.78);
      const worldCenter = new THREE.Vector3(0, 0, frameDepth * 0.5).applyMatrix4(group.matrixWorld);
      const camPos = worldCenter.clone().add(new THREE.Vector3(0, -0.01, dist));
      return { pos: camPos, target: worldCenter, fov };
    },
    update(dt: number) {
      for (const rig of rigs) {
        const target = hoveredPhotoId === rig.photo.id ? 1 : 0;
        rig.hover = THREE.MathUtils.lerp(rig.hover, target, Math.min(1, dt * 13));
        if (Math.abs(rig.hover - target) < 0.002) rig.hover = target;

        rig.visualGroup.position.set(
          rig.basePos.x,
          rig.basePos.y + 0.004 * rig.hover,
          rig.basePos.z + 0.016 * rig.hover
        );
        rig.visualGroup.rotation.z = THREE.MathUtils.lerp(rig.baseTilt, 0, rig.hover * 0.85);
        const s = 1 + 0.075 * rig.hover;
        rig.visualGroup.scale.set(s, s, 1);

        const shadowMat = rig.shadowMesh.material as THREE.MeshBasicMaterial;
        shadowMat.opacity = 0.55 + 0.25 * rig.hover;
        rig.shadowMesh.scale.set(1 + 0.08 * rig.hover, 1 + 0.08 * rig.hover, 1);
      }
    },
    isBusy() {
      return rigs.some((rig) => {
        const target = hoveredPhotoId === rig.photo.id ? 1 : 0;
        return Math.abs(rig.hover - target) > 0.004;
      });
    },
    dispose() {
      group.removeFromParent();
      disposables.forEach((d) => d.dispose());
    },
  };
}
