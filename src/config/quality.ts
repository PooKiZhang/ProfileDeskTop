/**
 * 设备画质分级。
 * 目标：同一套场景，按设备能力给出三档渲染预算，避免手机端又烫又卡。
 * 可用 URL 参数强制指定，方便调试：?quality=low / medium / high
 */

export type QualityTier = 'high' | 'medium' | 'low';

export interface QualitySettings {
  tier: QualityTier;
  /** 设备像素比上限，手机端直接压到 1~1.5，省一半以上像素填充 */
  pixelRatioCap: number;
  antialias: boolean;
  shadows: boolean;
  bloom: boolean;
  /** 模型地址：lite 版是 512 贴图 + Meshopt 的 4MB 版本 */
  modelUrl: string;
  /** 给用户看的档位说明，用于「简版」提示 */
  label: string;
}

const HIGH: QualitySettings = {
  tier: 'high',
  // 已改按需渲染（静止 0 FPS），恢复 2× Retina 清晰度让麦金塔屏内文字锐利清晰
  pixelRatioCap: 2,
  antialias: true,
  shadows: true,
  bloom: true,
  modelUrl: '/models/desk_scene.glb',
  label: '完整画质',
};

const MEDIUM: QualitySettings = {
  tier: 'medium',
  pixelRatioCap: 1.25,
  antialias: true,
  shadows: true,
  bloom: false,
  modelUrl: '/models/desk_scene.lite.glb',
  label: '均衡画质',
};

const LOW: QualitySettings = {
  tier: 'low',
  pixelRatioCap: 1,
  antialias: false,
  shadows: false,
  bloom: false,
  modelUrl: '/models/desk_scene.lite.glb',
  label: '省电画质',
};

function isHandheld(): boolean {
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth < 900;
  const ua = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent);
  return coarse || narrow || ua;
}

export function detectQuality(): QualitySettings {
  const forced = new URLSearchParams(window.location.search).get('quality');
  if (forced === 'high') return HIGH;
  if (forced === 'medium') return MEDIUM;
  if (forced === 'low') return LOW;

  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

  if (saveData) return LOW;

  if (isHandheld()) {
    // 手机/平板：小屏 + 少核 + 小内存，直接进省电档
    if (window.innerWidth < 480 || cores <= 4 || memory <= 3) return LOW;
    return MEDIUM;
  }

  // 桌面端：核数很少的老机器降一档，其余给完整画质
  if (cores <= 4) return MEDIUM;
  return HIGH;
}

/** 检测 WebGL 是否可用，不可用时应引导到纯 HTML 简版页面 */
export function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

export const LITE_PAGE_URL = '/lite.html';