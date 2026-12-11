import * as THREE from 'three';

/**
 * 温馨三楼书房夜晚真实物理灯光控制：
 * 1. 窗外静谧冷月光 + 室内克制漫反射底光
 * 2. 桌面黑色弹簧工业台灯：严格沿金属灯罩开口方向投射锥形暖光，配备近距高精度阴影（near=0.025m），绝不穿透金属灯罩向后墙漏光
 * 3. 右侧阅读角暖光布艺落地灯（可独立开关）
 */
/** 台灯聚光强度：再亮一档，桌面左前角那一片（档案袋、磁带机）就会白成一片，看不清细节 */
const LAMP_SPOT_INTENSITY = 5.6;

export class LightingController {
  private readonly lampSpot: THREE.SpotLight;
  private readonly lampDeskBounce: THREE.PointLight;
  private readonly floorLampLight: THREE.PointLight;

  private lampBulbMat: THREE.MeshStandardMaterial | null = null;
  private floorShadeMat: THREE.MeshStandardMaterial | null = null;
  private lampOn = true;
  private floorLampOn = true;

  constructor(scene: THREE.Scene) {
    // 1. 静谧夜色天光与温暖实木室内漫反射底光
    const hemi = new THREE.HemisphereLight(0x4b648a, 0x3b2414, 0.38);
    scene.add(hemi);

    // 2. 清冷月光：被实体外墙阻挡后，仅穿过三楼对开木窗洞口洒入窗台、书桌与地板
    const moon = new THREE.DirectionalLight(0x88aee0, 0.78);
    moon.position.set(1.5, 2.5, -3.6);
    moon.target.position.set(-0.1, 0.6, 0.2);
    moon.castShadow = true;
    moon.shadow.mapSize.set(1024, 1024);
    moon.shadow.camera.near = 0.5;
    moon.shadow.camera.far = 12.5;
    moon.shadow.camera.left = -4.2;
    moon.shadow.camera.right = 4.2;
    moon.shadow.camera.top = 3.5;
    moon.shadow.camera.bottom = -3.0;
    moon.shadow.bias = -0.0005;
    moon.shadow.normalBias = 0.018;
    scene.add(moon);
    scene.add(moon.target);

    // 书房内部微弱环境余光（保证关掉台灯时仍能看清台灯轮廓以便再次点击开灯）
    const roomBounce = new THREE.DirectionalLight(0xf3caa0, 0.24);
    roomBounce.position.set(-1.6, 1.6, 2.4);
    scene.add(roomBounce);

    // 3. 桌面工业台灯锥形聚光灯：严格受金属灯罩遮蔽（半张角 51°，不在灯罩后上方漏光）+ 近距高精度物理阴影
    this.lampSpot = new THREE.SpotLight(0xffac4e, LAMP_SPOT_INTENSITY, 3.4, Math.PI * 0.285, 0.52, 1.35);
    this.lampSpot.position.set(-0.98, 1.19, -0.92);
    this.lampSpot.target.position.set(-0.74, 0.76, -0.86);
    this.lampSpot.castShadow = true;
    this.lampSpot.shadow.mapSize.set(1024, 1024);
    this.lampSpot.shadow.camera.near = 0.025; // 关键：允许距离灯泡 2.5cm 起的金属灯罩边缘、笔记本、主机和键盘投射真实阴影！
    this.lampSpot.shadow.camera.far = 3.5;
    this.lampSpot.shadow.bias = -0.00025;
    this.lampSpot.shadow.normalBias = 0.008;
    scene.add(this.lampSpot);
    scene.add(this.lampSpot.target);

    // 桌面木纹与白纸被照亮后的微弱漫反射二次反弹光（贴近桌面光斑中心，绝不穿透灯罩照亮后上方墙壁）
    this.lampDeskBounce = new THREE.PointLight(0xffa443, 0.52, 1.35, 1.85);
    this.lampDeskBounce.position.set(-0.78, 0.83, -0.85);
    scene.add(this.lampDeskBounce);

    // 4. 右侧阅读角暖光落地灯
    this.floorLampLight = new THREE.PointLight(0xffa94c, 6.2, 5.2, 1.35);
    this.floorLampLight.position.set(1.80, 1.44, 0.94);
    this.floorLampLight.castShadow = true;
    this.floorLampLight.shadow.mapSize.set(512, 512);
    this.floorLampLight.shadow.camera.near = 0.08;
    this.floorLampLight.shadow.bias = -0.0006;
    scene.add(this.floorLampLight);
  }

  public bindSceneObjects(root: THREE.Object3D): void {
    root.updateMatrixWorld(true);
    const bulb = root.getObjectByName('lamp_bulb') as THREE.Mesh | undefined;
    if (bulb) {
      if (bulb.material instanceof THREE.MeshStandardMaterial) {
        this.lampBulbMat = bulb.material;
      }

      // 1. 读取灯泡真实世界中心
      const bulbCenter = new THREE.Box3().setFromObject(bulb).getCenter(new THREE.Vector3());

      // 2. 从灯泡网格法线自动解算金属灯罩真实的 3D 开口朝向（即使在 Blender 中旋转台灯也会精准对齐！）
      const aimDir = this.computeMeshAverageNormal(bulb);
      if (aimDir.y > -0.15) {
        // 兜底保证朝向斜下方桌面
        aimDir.set(0.47, -0.87, 0.09).normalize();
      }

      // 将聚光灯源置于灯泡顺着灯罩开口前移 1.8cm 处，既完全藏在灯罩内，又避免灯泡自身挡光，同时让金属灯罩边缘与桌面物件投出真实阴影
      this.lampSpot.position.copy(bulbCenter).addScaledVector(aimDir, 0.018);
      this.lampSpot.target.position.copy(bulbCenter).addScaledVector(aimDir, 0.65);
      this.lampSpot.target.updateMatrixWorld();

      // 计算光束落到桌面高度（y ≈ 0.76m）的光斑中心，放置微弱桌面漫反射反弹光
      const tDesk = aimDir.y < -0.1 ? Math.max(0.18, Math.min(0.75, (0.76 - bulbCenter.y) / aimDir.y)) : 0.45;
      this.lampDeskBounce.position
        .copy(bulbCenter)
        .addScaledVector(aimDir, tDesk)
        .add(new THREE.Vector3(0, 0.065, 0));
    }

    const fshade = root.getObjectByName('floor_lamp_shade') as THREE.Mesh | undefined;
    if (fshade) {
      if (fshade.material instanceof THREE.MeshStandardMaterial) {
        this.floorShadeMat = fshade.material;
      }
      const shadeCenter = new THREE.Box3().setFromObject(fshade).getCenter(new THREE.Vector3());
      this.floorLampLight.position.copy(shadeCenter).add(new THREE.Vector3(-0.02, -0.02, 0));
    }

    this.applyLampState();
    this.applyFloorLampState();
  }

  private computeMeshAverageNormal(mesh: THREE.Mesh): THREE.Vector3 {
    const geom = mesh.geometry;
    const normAttr = geom.getAttribute('normal');
    if (!normAttr) {
      return new THREE.Vector3(0.47, -0.87, 0.09).normalize();
    }
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
    const sum = new THREE.Vector3();
    const tmp = new THREE.Vector3();
    for (let i = 0; i < normAttr.count; i++) {
      tmp.fromBufferAttribute(normAttr, i).applyMatrix3(normalMatrix);
      sum.add(tmp);
    }
    if (sum.lengthSq() < 1e-6) {
      return new THREE.Vector3(0.47, -0.87, 0.09).normalize();
    }
    return sum.normalize();
  }

  public toggleLamp(): boolean {
    this.lampOn = !this.lampOn;
    this.applyLampState();
    return this.lampOn;
  }

  public toggleFloorLamp(): boolean {
    this.floorLampOn = !this.floorLampOn;
    this.applyFloorLampState();
    return this.floorLampOn;
  }

  private applyLampState(): void {
    this.lampSpot.intensity = this.lampOn ? LAMP_SPOT_INTENSITY : 0;
    this.lampDeskBounce.intensity = this.lampOn ? 0.52 : 0;
    if (this.lampBulbMat) {
      this.lampBulbMat.emissiveIntensity = this.lampOn ? 10.0 : 0.02;
      this.lampBulbMat.color.setHex(this.lampOn ? 0xfff0d0 : 0x55504a);
    }
  }

  private applyFloorLampState(): void {
    this.floorLampLight.intensity = this.floorLampOn ? 6.2 : 0;
    if (this.floorShadeMat) {
      this.floorShadeMat.emissiveIntensity = this.floorLampOn ? 2.4 : 0.02;
    }
  }

  public update(_elapsedTime: number): void {
    // 稳态物理暖光
  }
}
