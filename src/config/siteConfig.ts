export interface InteractiveTargetMeta {
  id: string;
  label: string;
  action:
    | 'lamp'
    | 'floor_lamp'
    | 'computer'
    | 'power'
    | 'tape'
    | 'floppy_box'
    | 'resume'
    | 'mail'
    | 'cassette'
    | 'cd'
    | 'tv'
    | 'calculator'
    | 'penholder'
    | 'photowall'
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
    label: '磁带音乐机 · 点击走近挑选磁带',
    action: 'deck',
  },
  decor_pen_holder: {
    id: 'decor_pen_holder',
    label: '碰一下笔筒',
    action: 'penholder',
  },
  photo_wall_board: {
    id: 'photo_wall_board',
    label: '查看照片墙',
    action: 'photowall',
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
    // 以麦金塔 CRT 显示器为镜头中心，默认机位正面对电脑（x 与 deskTarget 对齐）
    deskPosition: [-0.45, 1.24, 0.24] as [number, number, number],
    deskTarget: [-0.45, 1.13, -0.90] as [number, number, number],
    deskFov: 45,
    // 推近复古电脑大显示器正前方：显示器位于 (-0.45, 1.13, -0.90)
    monitorPosition: [-0.45, 1.13, -0.33] as [number, number, number],
    monitorTarget: [-0.45, 1.13, -0.90] as [number, number, number],
    monitorFov: 34,
  },
};
