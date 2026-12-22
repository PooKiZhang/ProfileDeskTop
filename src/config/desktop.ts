import { getDesktopFiles, getProjects } from './catalog';
import type { DesktopNode } from '../types/catalog';

/**
 * 屏内桌面（仿经典 Mac OS）上摆的东西。
 *
 * 内容读取内置作品集 + 后台「桌面文件」配置的层级结构。
 */
export type DesktopItemKind = 'about' | 'folder' | 'page' | 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'trash';

export interface DesktopItem {
  id: string;
  label: string;
  kind: DesktopItemKind;
  /** kind = 'page'：对应 catalog 里的项目 id */
  projectId?: string;
  /** kind = 'folder'：打开后窗口里列出的条目 */
  items?: DesktopItem[];
  /** 媒体/文档文件地址（image/pdf/audio/video） */
  fileUrl?: string | null;
  /** PDF 预转好的 WebP 页图列表（优先直接加载，免下载原 PDF 与 pdf.js） */
  pages?: string[];
  /** 原始文件名 */
  fileName?: string | null;
  /** 文件大小（字节） */
  fileSize?: number;
  /** 文本文件正文（kind = 'text'） */
  textContent?: string;
  /** 是否来自后台配置 */
  fromAdmin?: boolean;
}

export const TRASH_ITEM: DesktopItem = { id: 'trash', label: '废纸篓', kind: 'trash' };

function buildRemoteDesktopTree(nodes: DesktopNode[]): DesktopItem[] {
  const byParent = new Map<string | null, DesktopNode[]>();
  for (const node of nodes) {
    const key = node.parentId || null;
    const list = byParent.get(key) ?? [];
    list.push(node);
    byParent.set(key, list);
  }

  const visited = new Set<string>();
  const toItem = (node: DesktopNode): DesktopItem => {
    if (visited.has(node.id)) {
      return { id: node.id, label: node.name, kind: node.kind, fromAdmin: true };
    }
    visited.add(node.id);
    if (node.kind === 'folder') {
      const children = (byParent.get(node.id) ?? []).map(toItem);
      return {
        id: node.id,
        label: node.name,
        kind: 'folder',
        items: children,
        fromAdmin: true,
      };
    }
    return {
      id: node.id,
      label: node.name,
      kind: node.kind,
      fileUrl: node.fileUrl,
      pages: node.pages,
      fileName: node.fileName,
      fileSize: node.fileSize,
      textContent: node.textContent,
      fromAdmin: true,
    };
  };

  return (byParent.get(null) ?? []).map(toItem);
}

/** 桌面条目：个人介绍 + 项目文件夹 + 项目网页 + 后台「桌面文件」配置的文件夹与媒体文件 */
export function getDesktopItems(): DesktopItem[] {
  const projects = getProjects();
  const folderProjectPages: DesktopItem[] = projects.map((p) => ({
    id: `projects-item-${p.id}`,
    label: p.shortTitle,
    kind: 'page' as const,
    projectId: p.id,
  }));
  const desktopProjectPages: DesktopItem[] = projects.map((p) => ({
    id: `page-${p.id}`,
    label: p.shortTitle,
    kind: 'page' as const,
    projectId: p.id,
  }));

  const remoteItems = buildRemoteDesktopTree(getDesktopFiles());

  return [
    { id: 'about', label: '个人介绍', kind: 'about' },
    { id: 'projects', label: '项目', kind: 'folder', items: folderProjectPages },
    ...desktopProjectPages,
    ...remoteItems,
  ];
}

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
  return walk(getDesktopItems());
}
