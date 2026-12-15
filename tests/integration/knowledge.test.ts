import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);

describe.skipIf(!enabled)('本地知识库数据库', () => {
  beforeAll(async () => {
    const admin = createClient(url!, serviceKey!);
    const { error } = await admin.from('sources').upsert({
      id: 'integration-source', title: '集成测试资料', kind: 'textbook', course: 'language_literature',
      status: 'active', rights_status: 'confirmed', checksum: 'test',
    });
    if (error) throw error;
    const { error: chunkError } = await admin.from('knowledge_chunks').upsert({
      id: 'integration-chunk', source_id: 'integration-source', ordinal: 1, text: '文本分析需要联系作者选择与意义。',
      page_start: 1, page_end: 1, chapter: '测试', kind: 'textbook', active: true,
    });
    if (chunkError) throw chunkError;
  });

  it('匿名客户端不能读取知识块', async () => {
    const anon = createClient(url!, anonKey!);
    const { data, error } = await anon.from('knowledge_chunks').select('*');
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('服务端能读取带页码的激活知识块', async () => {
    const admin = createClient(url!, serviceKey!);
    const { data, error } = await admin.from('knowledge_chunks').select('*').eq('id', 'integration-chunk').single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ page_start: 1, kind: 'textbook', active: true });
  });
});
