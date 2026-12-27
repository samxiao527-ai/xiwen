import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MaterialRef } from '@/lib/grading/materials';

export const MATERIALS_BUCKET = 'essay-materials';

export class MaterialStorageError extends Error {
  constructor() {
    super('原件保存失败，请稍后重试');
    this.name = 'MaterialStorageError';
  }
}

interface MaterialRow {
  id: string;
  user_id: string;
  file_name: string;
  mime_type: string;
  byte_size: number;
  storage_path: string;
}

export interface StoredMaterial extends MaterialRef {
  bytes: Uint8Array;
}

/**
 * 保存上传原件：先写私有存储桶，再写归属记录；记录写入失败时回滚已上传对象。
 */
export async function saveMaterial(
  admin: SupabaseClient,
  userId: string,
  file: { bytes: Uint8Array; name: string; mimeType: string; size: number },
): Promise<MaterialRef> {
  const id = randomUUID();
  const storagePath = `${userId}/${id}`;
  const bucket = admin.storage.from(MATERIALS_BUCKET);
  const { error: uploadError } = await bucket.upload(storagePath, file.bytes, {
    contentType: file.mimeType,
    upsert: false,
  });
  if (uploadError) {
    console.warn('[materials] 原件上传失败:', uploadError.message);
    throw new MaterialStorageError();
  }
  const { error: insertError } = await admin.from('essay_materials').insert({
    id,
    user_id: userId,
    file_name: file.name,
    mime_type: file.mimeType,
    byte_size: file.size,
    storage_path: storagePath,
  });
  if (insertError) {
    console.warn('[materials] 原件记录写入失败:', insertError.message);
    const { error: cleanupError } = await bucket.remove([storagePath]);
    if (cleanupError) console.warn('[materials] 回滚原件失败:', cleanupError.message);
    throw new MaterialStorageError();
  }
  return { id, name: file.name, mimeType: file.mimeType, size: file.size };
}

/**
 * 按本人所有权读取原件；他人或不存在的 ID 一律返回 null，不泄露对象是否存在。
 */
export async function readMaterial(
  admin: SupabaseClient,
  userId: string,
  materialId: string,
): Promise<StoredMaterial | null> {
  const { data, error } = await admin.from('essay_materials')
    .select('id,user_id,file_name,mime_type,byte_size,storage_path')
    .eq('id', materialId).eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  const row = data as MaterialRow | null;
  if (!row || row.user_id !== userId) return null;
  const { data: blob, error: downloadError } = await admin.storage.from(MATERIALS_BUCKET).download(row.storage_path);
  if (downloadError || !blob) {
    console.warn('[materials] 原件读取失败:', downloadError?.message ?? 'empty blob');
    throw new Error('无法读取原件，请稍后重试');
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    id: row.id,
    name: row.file_name,
    mimeType: row.mime_type,
    size: row.byte_size,
    bytes,
  };
}

/**
 * 账号注销时清理该用户上传的原件对象。存储清理失败不阻断账号删除流程，
 * 仅记录告警；数据库元数据仍会随注销删除。
 */
export async function removeUserMaterials(admin: SupabaseClient, userId: string): Promise<void> {
  try {
    if (!admin.storage) return;
    const bucket = admin.storage.from(MATERIALS_BUCKET);
    const { data, error } = await bucket.list(userId, { limit: 1000 });
    if (error) {
      console.warn('[materials] 注销清理列出原件失败:', error.message);
      return;
    }
    const paths = (data ?? []).map((item) => `${userId}/${item.name}`);
    if (paths.length === 0) return;
    const { error: removeError } = await bucket.remove(paths);
    if (removeError) console.warn('[materials] 注销清理原件失败:', removeError.message);
  } catch (error) {
    console.warn('[materials] 注销清理原件异常:', error instanceof Error ? error.message : String(error));
  }
}
