import * as THREE from 'three';

/**
 * 构建照片级三楼室外窗景：
 * 使用生成的实拍级午后油菜花田与三楼树冠贴图，配合微曲广角幕布实现真实纵深与窗前环顾
 */
export class WindowView {
  public readonly group = new THREE.Group();
  private readonly backdropMesh: THREE.Mesh;
  private readonly reducedMotion: boolean;

  constructor() {
    this.group.name = 'window_exterior_view';
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const loader = new THREE.TextureLoader();
    const tex = loader.load('/textures/window_landscape_night.jpg?v=night1');
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;

    // 超宽幅微曲圆柱夜空弧幕（覆盖 216° 广角）：即使大幅度左右环绕显示器也绝不露边
    const geo = new THREE.CylinderGeometry(9.2, 9.2, 10.2, 72, 1, true, Math.PI * 0.40, Math.PI * 1.20);
    // 翻转 UV.x 防止 BackSide 镜像
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, 1 - uv.getX(i));
    }
    uv.needsUpdate = true;

    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.BackSide,
      fog: false,
    });

    this.backdropMesh = new THREE.Mesh(geo, mat);
    this.backdropMesh.position.set(0.49, 1.15, 1.35);
    this.group.add(this.backdropMesh);
  }

  public update(elapsedTime: number): void {
    if (this.reducedMotion) return;
    // 极轻微的微风呼吸感，避免死板静态贴片感
    this.backdropMesh.rotation.y = Math.sin(elapsedTime * 0.35) * 0.004;
  }
}
