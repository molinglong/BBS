'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type Ref,
} from 'react';
import type { AttachmentView } from '@/lib/attachmentTypes';
import { MAX_ATTACHMENTS, MAX_IMAGE_BYTES } from '@/lib/attachmentTypes';
import { IconImage, IconX } from '@/components/icons';

export type ImageUploaderHandle = {
  addFiles: (files: File[]) => void;
  clear: () => void;
};

type ItemStatus = 'compressing' | 'uploading' | 'done' | 'error';

type Item = {
  tmpId: string;
  previewUrl: string;
  status: ItemStatus;
  id?: number;
  url?: string;
  blob?: Blob;
  error?: string;
};

type Props = {
  initial?: AttachmentView[];
  max?: number;
  onChange?: (items: AttachmentView[]) => void;
  onBusyChange?: (busy: boolean) => void;
  ref?: Ref<ImageUploaderHandle>;
};

const ACCEPT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const ACCEPT_ATTR = 'image/jpeg,image/png,image/webp,image/gif';
const NAME_RE = /\.(jpe?g|png|gif|webp|heic|heif)$/i;
/** 普通档（学 QQ 普通发图）：长边 ≤1600，目标体积 ≤300KB，按目标体积倒推质量/分辨率 */
const MAX_EDGE = 1600;
const TARGET_BYTES = 300 * 1024;
const QUALITY_HI = 0.9;
const QUALITY_LO = 0.42;
const SCALE_STEPS = [1, 0.8, 0.64, 0.5];

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });
}

async function makeBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return await createImageBitmap(file);
  }
}

/** 优先 WebP，不支持的环境（老 Safari）回退 JPEG */
async function encodeCanvas(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  const webp = await canvasToBlob(canvas, 'image/webp', quality);
  if (webp && webp.type === 'image/webp') return webp;
  return canvasToBlob(canvas, 'image/jpeg', quality);
}

/**
 * 按目标体积倒推质量：在 [QUALITY_LO, QUALITY_HI] 二分找“压进 targetBytes 的最高质量”。
 * hit=null 表示最低质量仍超标，需要调用方降分辨率重试；smallest 为当前已试出的最小结果（兜底）。
 */
async function compressToTarget(
  canvas: HTMLCanvasElement,
  targetBytes: number
): Promise<{ hit: Blob | null; smallest: Blob | null }> {
  const hi = await encodeCanvas(canvas, QUALITY_HI);
  if (!hi) return { hit: null, smallest: null };
  if (hi.size <= targetBytes) return { hit: hi, smallest: hi };
  const lo = await encodeCanvas(canvas, QUALITY_LO);
  if (!lo) return { hit: null, smallest: hi };
  if (lo.size > targetBytes) return { hit: null, smallest: lo.size < hi.size ? lo : hi };

  let best = lo;
  let smallest = lo;
  let lq = QUALITY_LO;
  let hq = QUALITY_HI;
  for (let i = 0; i < 5; i++) {
    const mid = (lq + hq) / 2;
    const b = await encodeCanvas(canvas, mid);
    if (!b) break;
    if (b.size <= targetBytes) {
      best = b;
      lq = mid;
    } else {
      hq = mid;
      if (b.size < smallest.size) smallest = b;
    }
  }
  return { hit: best, smallest };
}

/**
 * 浏览器端预压缩（QQ 式按体积目标自适应）：
 * 长边 ≤1600 转 WebP（不支持时回退 JPEG），目标 ≤300KB——先二分质量，仍压不进再逐级降分辨率（1280/1024），
 * 顺带抹掉 EXIF（含定位）；GIF 保留原文件。
 */
async function prepareImage(file: File): Promise<{ blob: Blob; previewUrl: string }> {
  if (!ACCEPT_TYPES.has(file.type)) {
    if (file.type === 'image/heic' || file.type === 'image/heif' || NAME_RE.test(file.name) && /\.(heic|heif)$/i.test(file.name)) {
      throw new Error('暂不支持 HEIC 照片，请先导出为 JPG 再上传');
    }
    throw new Error('仅支持 JPG / PNG / GIF / WebP 图片');
  }
  if (file.type === 'image/gif') {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('GIF 不能超过 10MB');
    return { blob: file, previewUrl: URL.createObjectURL(file) };
  }
  if (file.size > 40 * 1024 * 1024) throw new Error('图片太大');

  let bitmap: ImageBitmap;
  try {
    bitmap = await makeBitmap(file);
  } catch {
    throw new Error('图片无法读取，可能已损坏');
  }
  try {
    const sw = bitmap.width;
    const sh = bitmap.height;
    if (!sw || !sh) throw new Error('图片无法读取');
    const baseScale = Math.min(1, MAX_EDGE / Math.max(sw, sh));

    let fallback: Blob | null = null;
    for (const step of SCALE_STEPS) {
      if (step < 1 && Math.min(sw, sh) * baseScale * step < 16) break;
      const w = Math.max(1, Math.round(sw * baseScale * step));
      const h = Math.max(1, Math.round(sh * baseScale * step));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('图片处理失败');
      ctx.drawImage(bitmap, 0, 0, w, h);

      const { hit, smallest } = await compressToTarget(canvas, TARGET_BYTES);
      if (hit) return { blob: hit, previewUrl: URL.createObjectURL(hit) };
      if (smallest && (!fallback || smallest.size < fallback.size)) fallback = smallest;
    }
    if (fallback && fallback.size <= MAX_IMAGE_BYTES) {
      return { blob: fallback, previewUrl: URL.createObjectURL(fallback) };
    }
    throw new Error('图片压缩后仍超过 10MB，请换一张');
  } finally {
    try {
      bitmap.close();
    } catch {}
  }
}

async function uploadBlob(blob: Blob): Promise<AttachmentView> {
  const res = await fetch('/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': blob.type || 'application/octet-stream' },
    body: blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(typeof data.error === 'string' && data.error ? data.error : '上传失败，请稍后再试');
  }
  return { id: Number(data.id), url: String(data.url), mime: String(data.mime || blob.type), size: Number(data.size || blob.size) };
}

/** 从剪贴板事件里取图片文件；剪贴板里有纯文本时不拦截（正常粘贴文字） */
export function imageFilesFromClipboard(e: { clipboardData: DataTransfer | null }): File[] {
  const dt = e.clipboardData;
  if (!dt) return [];
  try {
    if (dt.getData('text/plain')) return [];
  } catch {}
  const files: File[] = [];
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) files.push(f);
    }
  }
  return files;
}

export function imageFilesFromDrop(e: { dataTransfer: DataTransfer | null }): File[] {
  const dt = e.dataTransfer;
  if (!dt) return [];
  const files: File[] = [];
  for (const f of Array.from(dt.files ?? [])) {
    if (f && (f.type.startsWith('image/') || NAME_RE.test(f.name))) files.push(f);
  }
  return files;
}

export default function ImageUploader({
  initial = [],
  max = MAX_ATTACHMENTS,
  onChange,
  onBusyChange,
  ref,
}: Props) {
  const seqRef = useRef(0);
  const [items, setItems] = useState<Item[]>(() =>
    initial.map((a) => ({
      tmpId: `a-${a.id}`,
      previewUrl: a.url,
      status: 'done' as const,
      id: a.id,
      url: a.url,
    }))
  );
  const [error, setError] = useState('');
  const itemsRef = useRef<Item[]>(items);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onChangeRef = useRef(onChange);
  const onBusyRef = useRef(onBusyChange);
  onChangeRef.current = onChange;
  onBusyRef.current = onBusyChange;

  const apply = useCallback((next: Item[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  const patchItem = useCallback(
    (tmpId: string, patch: Partial<Item>) => {
      const cur = itemsRef.current;
      if (!cur.some((it) => it.tmpId === tmpId)) return;
      apply(cur.map((it) => (it.tmpId === tmpId ? { ...it, ...patch } : it)));
    },
    [apply]
  );

  const uploadItem = useCallback(
    async (tmpId: string, blob: Blob) => {
      try {
        const data = await uploadBlob(blob);
        const cur = itemsRef.current;
        const it = cur.find((x) => x.tmpId === tmpId);
        if (!it) return;
        if (it.previewUrl.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
        patchItem(tmpId, {
          status: 'done',
          id: data.id,
          url: data.url,
          previewUrl: data.url,
          blob: undefined,
          error: undefined,
        });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '上传失败，请稍后再试';
        setError(msg);
        patchItem(tmpId, { status: 'error', error: msg });
      }
    },
    [patchItem]
  );

  const processFile = useCallback(
    async (tmpId: string, file: File) => {
      try {
        const prepared = await prepareImage(file);
        patchItem(tmpId, {
          blob: prepared.blob,
          previewUrl: prepared.previewUrl,
          status: 'uploading',
          error: undefined,
        });
        await uploadItem(tmpId, prepared.blob);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '图片处理失败';
        setError(msg);
        patchItem(tmpId, { status: 'error', error: msg });
      }
    },
    [patchItem, uploadItem]
  );

  const addFiles = useCallback(
    (incoming: File[]) => {
      const imageFiles = incoming.filter((f) => f && (f.type.startsWith('image/') || NAME_RE.test(f.name)));
      if (imageFiles.length === 0) return;
      const cur = itemsRef.current;
      const room = max - cur.length;
      if (room <= 0) {
        setError(`最多上传 ${max} 张图片`);
        return;
      }
      if (imageFiles.length > room) setError(`最多上传 ${max} 张图片，多余的已忽略`);
      else setError('');
      const accepted = imageFiles.slice(0, room);
      const newItems: Item[] = accepted.map((_, i) => ({
        tmpId: `t-${Date.now()}-${++seqRef.current}-${i}`,
        previewUrl: '',
        status: 'compressing',
      }));
      apply([...cur, ...newItems]);
      newItems.forEach((it, idx) => {
        void processFile(it.tmpId, accepted[idx]);
      });
    },
    [apply, max, processFile]
  );

  const removeItem = useCallback(
    (tmpId: string) => {
      const cur = itemsRef.current;
      const it = cur.find((x) => x.tmpId === tmpId);
      if (it && it.previewUrl.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
      apply(cur.filter((x) => x.tmpId !== tmpId));
      setError('');
    },
    [apply]
  );

  const retryItem = useCallback(
    (tmpId: string) => {
      const it = itemsRef.current.find((x) => x.tmpId === tmpId);
      if (!it) return;
      if (!it.blob) {
        removeItem(tmpId);
        return;
      }
      setError('');
      patchItem(tmpId, { status: 'uploading', error: undefined });
      void uploadItem(tmpId, it.blob);
    },
    [patchItem, removeItem, uploadItem]
  );

  const clear = useCallback(() => {
    for (const it of itemsRef.current) {
      if (it.previewUrl.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
    }
    apply([]);
    setError('');
  }, [apply]);

  useImperativeHandle(ref, () => ({ addFiles, clear }), [addFiles, clear]);

  useEffect(() => {
    const done: AttachmentView[] = [];
    for (const it of items) {
      if (it.status === 'done' && it.id !== undefined && it.url) {
        done.push({ id: it.id, url: it.url, mime: '', size: 0 });
      }
    }
    onChangeRef.current?.(done);
    onBusyRef.current?.(items.some((it) => it.status === 'compressing' || it.status === 'uploading'));
  }, [items]);

  useEffect(() => {
    return () => {
      for (const it of itemsRef.current) {
        if (it.previewUrl.startsWith('blob:')) URL.revokeObjectURL(it.previewUrl);
      }
    };
  }, []);

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    addFiles(files);
  }

  return (
    <div className="att-uploader">
      {items.length > 0 && (
        <div className="att-previews">
          {items.map((it, idx) => (
            <div
              key={it.tmpId}
              className={`att-preview${it.status === 'error' ? ' is-error' : ''}`}
              title={it.error || undefined}
            >
              {it.previewUrl ? (
                <img src={it.previewUrl} alt={`待上传图片 ${idx + 1}`} />
              ) : (
                <span className="att-preview-blank" aria-hidden="true" />
              )}
              {(it.status === 'compressing' || it.status === 'uploading') && (
                <span className="att-preview-status">
                  {it.status === 'compressing' ? '处理中' : '上传中'}
                </span>
              )}
              {it.status === 'error' && (
                <button
                  type="button"
                  className="att-preview-status"
                  title={it.error || '上传失败'}
                  onClick={() => retryItem(it.tmpId)}
                >
                  {it.blob ? '重试' : '失败'}
                </button>
              )}
              <button
                type="button"
                className="att-preview-remove"
                aria-label="移除图片"
                title="移除"
                onClick={() => removeItem(it.tmpId)}
              >
                <IconX />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="att-uploader-bar">
        <button
          type="button"
          className="btn btn-small btn-ghost att-upload-btn"
          disabled={items.length >= max}
          onClick={() => inputRef.current?.click()}
        >
          <IconImage /> 添加图片
        </button>
        <span className="att-uploader-hint">
          支持 JPG / PNG / GIF / WebP，最多 {max} 张；自动压缩到 ≤300KB；可粘贴截图或拖进来
        </span>
      </div>
      {error && (
        <p className="att-uploader-error" role="alert">
          {error}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        multiple
        hidden
        onChange={onPick}
        aria-label="选择图片"
      />
    </div>
  );
}
