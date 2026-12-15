import { createClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import { matchKnowledgeChunks } from '@/lib/knowledge/retrieval';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);
const vector = (position: number) => Array.from({ length: 1024 }, (_, index) => index === position ? 1 : 0);

describe.skipIf(!enabled)('pgvector 检索', () => {
  beforeAll(async () => {
    const admin = createClient(url!, serviceKey!);
    const { error } = await admin.from('sources').upsert({
      id: 'retrieval-source', title: '检索测试', kind: 'textbook', course: 'language_literature',
      status: 'active', rights_status: 'confirmed', checksum: 'test',
    });
    if (error) throw error;
    const { error: chunksError } = await admin.from('knowledge_chunks').upsert([
      { id: 'retrieval-textbook', source_id: 'retrieval-source', ordinal: 1, text: '作者选择如何建构意义', page_start: 1, page_end: 1, chapter: '分析', kind: 'textbook', embedding: vector(0), active: true },
      { id: 'retrieval-sample', source_id: 'retrieval-source', ordinal: 2, text: '授权范文片段', page_start: 88, page_end: 88, chapter: '范文', kind: 'sample', embedding: vector(1), active: true },
      { id: 'retrieval-disabled', source_id: 'retrieval-source', ordinal: 3, text: '停用资料', page_start: 1, page_end: 1, chapter: '旧资料', kind: 'textbook', embedding: vector(0), active: false },
    ]);
    if (chunksError) throw chunksError;
  });

  it('按类型和阈值返回激活资料并计算相似度', async () => {
    const admin = createClient(url!, serviceKey!);
    const result = await matchKnowledgeChunks({ embedding: vector(0), matchCount: 5, kind: 'textbook', threshold: 0.9 }, admin);
    expect(result.map((chunk) => chunk.id)).toEqual(['retrieval-textbook']);
    expect(result[0].similarity).toBeCloseTo(1);
  });

  it('匿名角色不能调用私有检索函数', async () => {
    const anon = createClient(url!, anonKey!);
    const { error } = await anon.rpc('match_knowledge_chunks', { query_embedding: vector(0), match_count: 1 });
    expect(error).not.toBeNull();
  });
});
