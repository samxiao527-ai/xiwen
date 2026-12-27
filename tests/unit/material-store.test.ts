import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  download: vi.fn(),
  list: vi.fn(),
  insert: vi.fn(),
  select: vi.fn(),
  firstEq: vi.fn(),
  secondEq: vi.fn(),
  maybeSingle: vi.fn(),
}));

import { MATERIALS_BUCKET, MaterialStorageError, readMaterial, removeUserMaterials, saveMaterial } from '@/lib/material-store';

function fakeAdmin(): SupabaseClient {
  return {
    storage: { from: vi.fn(() => ({ upload: mocks.upload, remove: mocks.remove, download: mocks.download, list: mocks.list })) },
    from: vi.fn(() => ({ insert: mocks.insert, select: mocks.select })),
  } as unknown as SupabaseClient;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.select.mockReturnValue({ eq: mocks.firstEq });
  mocks.firstEq.mockReturnValue({ eq: mocks.secondEq });
  mocks.secondEq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
});

describe('作文材料原件持久化', () => {
  it('把原件写入用户专属路径并记录归属元数据', async () => {
    mocks.upload.mockResolvedValue({ data: { path: 'ok' }, error: null });
    mocks.insert.mockResolvedValue({ error: null });
    const bytes = Uint8Array.from([1, 2, 3, 4]);
    const ref = await saveMaterial(fakeAdmin(), 'user-1', {
      bytes,
      name: '广告原文.png',
      mimeType: 'image/png',
      size: bytes.byteLength,
    });

    expect(ref.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(ref).toMatchObject({ name: '广告原文.png', mimeType: 'image/png', size: 4 });
    expect(mocks.upload).toHaveBeenCalledWith(
      `user-1/${ref.id}`,
      bytes,
      { contentType: 'image/png', upsert: false },
    );
    expect(mocks.insert).toHaveBeenCalledWith({
      id: ref.id,
      user_id: 'user-1',
      file_name: '广告原文.png',
      mime_type: 'image/png',
      byte_size: 4,
      storage_path: `user-1/${ref.id}`,
    });
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('存储失败时抛出明确错误且不写元数据', async () => {
    mocks.upload.mockResolvedValue({ data: null, error: { message: 'bucket missing' } });
    await expect(saveMaterial(fakeAdmin(), 'user-1', {
      bytes: Uint8Array.from([1]), name: 'a.pdf', mimeType: 'application/pdf', size: 1,
    })).rejects.toBeInstanceOf(MaterialStorageError);
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it('元数据写入失败时回滚已上传原件', async () => {
    mocks.upload.mockResolvedValue({ data: { path: 'ok' }, error: null });
    mocks.insert.mockResolvedValue({ error: { message: 'db down' } });
    mocks.remove.mockResolvedValue({ data: [], error: null });
    await expect(saveMaterial(fakeAdmin(), 'user-1', {
      bytes: Uint8Array.from([1]), name: 'a.pdf', mimeType: 'application/pdf', size: 1,
    })).rejects.toBeInstanceOf(MaterialStorageError);
    expect(mocks.remove).toHaveBeenCalledWith([expect.stringMatching(/^user-1\//)]);
  });

  it('读取原件时同时按 ID 与本人 user_id 过滤，并返回字节', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    mocks.maybeSingle.mockResolvedValue({
      data: {
        id,
        user_id: 'user-1',
        file_name: '广告原文.png',
        mime_type: 'image/png',
        byte_size: 3,
        storage_path: `user-1/${id}`,
      },
      error: null,
    });
    mocks.download.mockResolvedValue({ data: new Blob([Uint8Array.from([9, 8, 7])]), error: null });

    const stored = await readMaterial(fakeAdmin(), 'user-1', id);
    expect(mocks.firstEq).toHaveBeenCalledWith('id', id);
    expect(mocks.secondEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(mocks.download).toHaveBeenCalledWith(`user-1/${id}`);
    expect(stored).toMatchObject({ id, name: '广告原文.png', mimeType: 'image/png', size: 3 });
    expect(Array.from(stored!.bytes)).toEqual([9, 8, 7]);
  });

  it('他人或不存在的原件一律返回 null，不触发存储下载', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
    await expect(readMaterial(fakeAdmin(), 'user-1', '11111111-1111-4111-8111-111111111111')).resolves.toBeNull();
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('原件 blob 缺失时抛出可重试错误', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: { id: 'id', user_id: 'user-1', file_name: 'a.pdf', mime_type: 'application/pdf', byte_size: 1, storage_path: 'user-1/id' },
      error: null,
    });
    mocks.download.mockResolvedValue({ data: null, error: { message: 'not found' } });
    await expect(readMaterial(fakeAdmin(), 'user-1', 'id')).rejects.toThrow('无法读取原件');
  });

  it('注销清理按用户目录删除原件，存储异常不阻断账号注销', async () => {
    mocks.list.mockResolvedValue({ data: [{ name: 'a' }, { name: 'b' }], error: null });
    mocks.remove.mockResolvedValue({ data: [], error: null });
    const admin = fakeAdmin();
    await removeUserMaterials(admin, 'user-1');
    expect(admin.storage.from).toHaveBeenCalledWith(MATERIALS_BUCKET);
    expect(mocks.list).toHaveBeenCalledWith('user-1', { limit: 1000 });
    expect(mocks.remove).toHaveBeenCalledWith(['user-1/a', 'user-1/b']);

    mocks.list.mockRejectedValue(new Error('storage offline'));
    await expect(removeUserMaterials(admin, 'user-1')).resolves.toBeUndefined();
  });
});
