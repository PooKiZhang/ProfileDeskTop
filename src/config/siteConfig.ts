export interface InteractiveTargetMeta {
  id: string;
  label: string;
  action:
    | 'window'
    | 'lamp'
    | 'floor_lamp'
    | 'computer'
    | 'power'
    | 'tape'
    | 'resume'
    | 'mail'
    | 'cassette'
    | 'cd'
    | 'tv'
    | 'calculator'
    | 'penholder'
    | 'deck'
    | 'deck_button'
    | 'deck_knob';
  projectId?: string;
}

export const INTERACTIVE_META: Record<string, InteractiveTargetMeta> = {
  mac_body: {
    id: 'mac_body',
    label: '靠近看看这台老 Mac',
    action: 'computer',
  },
  calculator_body: {
    id: 'calculator_body',
    label: '拿起来算点东西',
    action: 'calculator',
  },
  cassette_player: {
    id: 'cassette_player',
    label: '靠近看看这台磁带机',
    action: 'deck',
  },
  decor_pen_holder: {
    id: 'decor_pen_holder',
    label: '碰一下笔筒',
    action: 'penholder',
  },
  window_interactive: {
    id: 'window_interactive',
    label: '到窗前看看',
    action: 'window',
  },
  lamp_switch: {
    id: 'lamp_switch',
    label: '台灯开关',
    action: 'lamp',
  },
  lamp_base: {
    id: 'lamp_base',
    label: '台灯开关',
    action: 'lamp',
  },
  lamp_head: {
    id: 'lamp_head',
    label: '台灯开关',
    action: 'lamp',
  },
  floor_lamp_shade: {
    id: 'floor_lamp_shade',
    label: '落地灯开关',
    action: 'floor_lamp',
  },
  crt_monitor: {
    id: 'crt_monitor',
    label: '靠近查看电脑屏幕',
    action: 'computer',
  },
  crt_screen: {
    id: 'crt_screen',
    label: '靠近查看电脑屏幕',
    action: 'computer',
  },
  crt_power_btn: {
    id: 'crt_power_btn',
    label: '电脑电源开关 (Power)',
    action: 'power',
  },
  project_tape_1: {
    id: 'project_tape_1',
    label: '查看项目｜南北天地：外贸云平台 APP 端',
    action: 'tape',
    projectId: 'nanbei-app',
  },
  project_tape_label_1: {
    id: 'project_tape_label_1',
    label: '查看项目｜南北天地：外贸云平台 APP 端',
    action: 'tape',
    projectId: 'nanbei-app',
  },
  project_tape_2: {
    id: 'project_tape_2',
    label: '查看项目｜软盘 02（示例）',
    action: 'tape',
    projectId: 'project-slot-2',
  },
  project_tape_label_2: {
    id: 'project_tape_label_2',
    label: '查看项目｜软盘 02（示例）',
    action: 'tape',
    projectId: 'project-slot-2',
  },
  project_tape_3: {
    id: 'project_tape_3',
    label: '查看项目｜软盘 03（示例）',
    action: 'tape',
    projectId: 'project-slot-3',
  },
  project_tape_label_3: {
    id: 'project_tape_label_3',
    label: '查看项目｜软盘 03（示例）',
    action: 'tape',
    projectId: 'project-slot-3',
  },
  resume_folder: {
    id: 'resume_folder',
    label: '简历｜点一下抽出 A4 简历',
    action: 'resume',
  },
  shelf_cd_body: {
    id: 'shelf_cd_body',
    label: 'CD 音响（阶段三）',
    action: 'cd',
  },
  cd_player_body: {
    id: 'cd_player_body',
    label: 'CD 唱片机（阶段三）',
    action: 'cd',
  },
  cd_player_deck: {
    id: 'cd_player_deck',
    label: 'CD 唱片机（阶段三）',
    action: 'cd',
  },
  cd_disc: {
    id: 'cd_disc',
    label: 'CD 唱片机（阶段三）',
    action: 'cd',
  },
  cd_dust_cover: {
    id: 'cd_dust_cover',
    label: 'CD 唱片机（阶段三）',
    action: 'cd',
  },
};

/** 磁带机特写里 4 颗按键的悬停提示 */
export const DECK_BUTTON_META: Record<'rew' | 'stop' | 'play' | 'ff', InteractiveTargetMeta> = {
  rew: { id: 'deck_rew', label: '倒带 ◀◀', action: 'deck_button' },
  stop: { id: 'deck_stop', label: '停止 ■', action: 'deck_button' },
  play: { id: 'deck_play', label: '播放 ▶', action: 'deck_button' },
  ff: { id: 'deck_ff', label: '快进 ▶▶', action: 'deck_button' },
};

export const SITE_CONFIG = {
  title: '三楼窗前的书桌',
  defaultLampOn: true,
  camera: {
    // 以垫高在卧式主机上方的复古 CRT 显示器为镜头运动中心（高度 y ≈ 1.13m），拉近至舒适桌前主视角
    deskPosition: [-0.787, 1.240, 0.188] as [number, number, number],
    deskTarget: [-0.45, 1.13, -0.90] as [number, number, number],
    deskFov: 45,
    // 默认机位相对显示器中心的整体平移：往左下挪一点，把桌面左前角的磁带机一组留在画面里
    deskFramingOffset: [-0.17, -0.05, 0] as [number, number, number],
    // 推近复古电脑大显示器正前方：显示器位于 (-0.45, 1.13, -0.90)
    monitorPosition: [-0.45, 1.13, -0.33] as [number, number, number],
    monitorTarget: [-0.45, 1.13, -0.90] as [number, number, number],
    monitorFov: 38,
    // 走到三楼对开大窗前（停在玻璃内侧 z = -0.98）
    windowPosition: [0.54, 1.44, -0.98] as [number, number, number],
    windowTarget: [0.54, 1.34, -3.5] as [number, number, number],
    windowFov: 45,
  },
};
