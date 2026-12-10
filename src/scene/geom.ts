import * as THREE from 'three';

/**
 * 程序化小物件共用的几何工具：圆角矩形薄板、细环。
 *
 * 薄板贴在大面上（挤出方向翻成 +y），细环用来画缝线、描边。
 * 形状的 +y 一律对应 -z，也就是"远离人"的方向。
 */

/** 圆角矩形（中心在原点，画在形状的 xy 平面里） */
export function roundedRectShape(w: number, d: number, r: number): THREE.Shape {
  const hw = w / 2;
  const hd = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hd - r);
  shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hd);
  shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hd + r);
  shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** 一块薄板：宽 w（沿 x）、深 d（沿 z）、圆角 r、厚 h，底面在 y = 0 */
export function plateGeometry(w: number, d: number, r: number, h: number): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(roundedRectShape(w, d, r), {
    depth: h,
    bevelEnabled: false,
    curveSegments: 6,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** 一圈细环：外框 w×d、线宽 line、厚 h，贴在面上当缝线或描边 */
export function ringGeometry(
  w: number,
  d: number,
  r: number,
  line: number,
  h: number
): THREE.BufferGeometry {
  const outer = roundedRectShape(w, d, r);
  const inner = roundedRectShape(w - line * 2, d - line * 2, Math.max(0.0002, r - line));
  outer.holes.push(new THREE.Path(inner.getPoints(6)));
  const geo = new THREE.ExtrudeGeometry(outer, { depth: h, bevelEnabled: false, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}
