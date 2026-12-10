import { PROJECTS } from './projects';

/**
 * 屏内桌面（仿经典 Mac OS）上摆的东西。
 *
 * 现在只是壳子：内容都从 profile.ts / projects.ts 读，这里只管「桌面上有什么、点开是什么」。
 * 以后要加东西，往 DESKTOP_ITEMS 里加一条就行：
 *   - kind: 'about'   个人介绍（内容读 config/profile.ts）
 *   - kind: 'folder'  文件夹，items 里放它包含的条目
 *   - kind: 'page'    网页快捷方式，projectId 指向 config/projects.ts 里的项目
 *   - kind: 'trash'   废纸篓（固定在右下角，不在列表里）
 */
export type DesktopItemKind = 'about' | 'folder' | 'page' | 'trash';

export interface DesktopItem {
  id: string;
  label: string;
  kind: DesktopItemKind;
  /** kind = 'page'：对应 config/projects.ts 里的项目 id */
  projectId?: string;
  /** kind = 'folder'：打开后窗口里列出的条目 */
  items?: DesktopItem[];
}

/** 每个项目一个网页快捷方式：打开就是对应项目的网页 */
const projectPages: DesktopItem[] = PROJECTS.map((p) => ({
  id: `page-${p.id}`,
  label: p.shortTitle,
  kind: 'page' as const,
  projectId: p.id,
}));

export const DESKTOP_ITEMS: DesktopItem[] = [
  { id: 'about', label: '个人介绍', kind: 'about' },
  { id: 'projects', label: '项目', kind: 'folder', items: projectPages },
  ...projectPages,
];

export const TRASH_ITEM: DesktopItem = { id: 'trash', label: '废纸篓', kind: 'trash' };

/** 按 id 找桌面上的东西（含文件夹里的条目） */
export function findDesktopItem(id: string): DesktopItem | null {
  if (id === TRASH_ITEM.id) return TRASH_ITEM;
  const walk = (items: DesktopItem[]): DesktopItem | null => {
    for (const item of items) {
      if (item.id === id) return item;
      const hit = item.items ? walk(item.items) : null;
      if (hit) return hit;
    }
    return null;
  };
  return walk(DESKTOP_ITEMS);
}
