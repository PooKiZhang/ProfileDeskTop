import type {
  CatalogResponse,
  DesktopNode,
  RemoteAmbientTrack,
  RemoteFloppy,
  RemotePhotoItem,
  RemoteResume,
  RemoteTape,
  SiteProfile,
  UploadKind,
} from '../types/catalog';

/** 后台页面的接口客户端：所有写操作都带 X-Desk-Admin 头，服务端据此挡住跨站请求 */

const HEADERS = { 'X-Desk-Admin': '1' };

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(HEADERS)) headers.set(k, v);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError(0, '连不上后台服务（确认 npm run server 正在运行）');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? `请求失败（${res.status}）`));
  return data as T;
}

const item = <T>(path: string, method: string, body?: unknown) =>
  request<{ item: T }>(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

export const api = {
  session: () => request<{ authed: boolean }>('/api/admin/session'),
  login: (password: string) =>
    request<{ authed: boolean }>('/api/admin/login', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => request<{ authed: boolean }>('/api/admin/logout', { method: 'POST' }),
  changePassword: (current: string, next: string) =>
    request<{ ok: boolean }>('/api/admin/password', {
      method: 'PUT',
      body: JSON.stringify({ current, next }),
    }),
  catalog: () => request<CatalogResponse>('/api/admin/catalog'),

  /** 读后台存过的简历 PDF；没存过是 null */
  resume: () => request<{ resume: RemoteResume | null }>('/api/admin/resume'),
  /** 设成刚上传的那份 PDF */
  saveResume: (input: RemoteResume) =>
    request<{ resume: RemoteResume }>('/api/admin/resume', { method: 'PUT', body: JSON.stringify(input) }),
  resetResume: () => request<{ resume: null }>('/api/admin/resume/reset', { method: 'POST' }),

  saveProfile: (input: SiteProfile) =>
    request<{ profile: SiteProfile }>('/api/admin/profile', { method: 'PUT', body: JSON.stringify(input) }),

  createTape: (input: Partial<RemoteTape>) => item<RemoteTape>('/api/admin/tapes', 'POST', input),
  updateTape: (id: string, input: Partial<RemoteTape>) =>
    item<RemoteTape>(`/api/admin/tapes/${id}`, 'PUT', input),
  deleteTape: (id: string) => request<{ ok: boolean }>(`/api/admin/tapes/${id}`, { method: 'DELETE' }),

  createFloppy: (input: Partial<RemoteFloppy>) =>
    item<RemoteFloppy>('/api/admin/floppies', 'POST', input),
  updateFloppy: (id: string, input: Partial<RemoteFloppy>) =>
    item<RemoteFloppy>(`/api/admin/floppies/${id}`, 'PUT', input),
  deleteFloppy: (id: string) => request<{ ok: boolean }>(`/api/admin/floppies/${id}`, { method: 'DELETE' }),

  createDesktopFile: (input: Partial<DesktopNode>) =>
    item<DesktopNode>('/api/admin/desktop-files', 'POST', input),
  updateDesktopFile: (id: string, input: Partial<DesktopNode>) =>
    item<DesktopNode>(`/api/admin/desktop-files/${id}`, 'PUT', input),
  deleteDesktopFile: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/desktop-files/${id}`, { method: 'DELETE' }),

  createAmbientTrack: (input: Partial<RemoteAmbientTrack>) =>
    item<RemoteAmbientTrack>('/api/admin/ambient-tracks', 'POST', input),
  updateAmbientTrack: (id: string, input: Partial<RemoteAmbientTrack>) =>
    item<RemoteAmbientTrack>(`/api/admin/ambient-tracks/${id}`, 'PUT', input),
  deleteAmbientTrack: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/ambient-tracks/${id}`, { method: 'DELETE' }),

  createPhotoItem: (input: Partial<RemotePhotoItem>) =>
    item<RemotePhotoItem>('/api/admin/photo-wall', 'POST', input),
  updatePhotoItem: (id: string, input: Partial<RemotePhotoItem>) =>
    item<RemotePhotoItem>(`/api/admin/photo-wall/${id}`, 'PUT', input),
  deletePhotoItem: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/photo-wall/${id}`, { method: 'DELETE' }),

  reorder: (kind: 'tapes' | 'floppies' | 'photoWall' | 'desktopFiles', ids: string[]) =>
    request<{ items: unknown[] }>('/api/admin/reorder', {
      method: 'POST',
      body: JSON.stringify({ kind, ids }),
    }),

  /** 上传一个文件并拿到完整元信息（地址 + 嗅探到的真实类型） */
  uploadFile(
    kind: UploadKind,
    blob: Blob,
    filename: string,
    onProgress?: (ratio: number) => void
  ): Promise<{ url: string; group?: string; ext?: string; bytes?: number }> {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `/api/admin/upload?kind=${kind}&filename=${encodeURIComponent(filename)}`);
      for (const [k, v] of Object.entries(HEADERS)) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress?.(e.loaded / e.total);
      };
      xhr.onload = () => {
        let data: Record<string, unknown> = {};
        try {
          data = JSON.parse(xhr.responseText) as Record<string, unknown>;
        } catch {
          // 不是 JSON：按状态码报错
        }
        if (xhr.status >= 200 && xhr.status < 300 && typeof data.url === 'string') {
          resolve({
            url: data.url,
            group: typeof data.group === 'string' ? data.group : undefined,
            ext: typeof data.ext === 'string' ? data.ext : undefined,
            bytes: typeof data.bytes === 'number' ? data.bytes : undefined,
          });
        } else {
          reject(new ApiError(xhr.status, String(data.error ?? `上传失败（${xhr.status}）`)));
        }
      };
      xhr.onerror = () => reject(new ApiError(0, '网络错误，上传失败'));
      xhr.send(blob);
    });
  },

  /** 上传一个文件（请求体就是文件本身）；返回它的站内地址 */
  async upload(kind: UploadKind, blob: Blob, filename: string, onProgress?: (ratio: number) => void): Promise<string> {
    const res = await api.uploadFile(kind, blob, filename, onProgress);
    return res.url;
  },
};
