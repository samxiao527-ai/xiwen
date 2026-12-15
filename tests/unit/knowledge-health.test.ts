import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { developmentKnowledgeNotice, summarizeKnowledgeHealth } from '@/lib/knowledge/health';
import { retrieveKnowledge } from '@/lib/knowledge/retrieval';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  embed: vi.fn(),
}));

vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc: mocks.rpc }) }));
vi.mock('ai', () => ({ embed: mocks.embed }));
vi.mock('@/lib/knowledge/embeddings', () => ({
  getEmbeddingModel: () => ({}),
  getEmbeddingDimensions: () => undefined,
}));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://localhost:54321');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'test-service-key');
  mocks.embed.mockResolvedValue({ embedding: [0.1, 0.2] });
  mocks.rpc.mockResolvedValue({ data: [], error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('知识库健康摘要', () => {
  it('空库明确标记 empty', () => {
    expect(summarizeKnowledgeHealth([])).toMatchObject({ status: 'empty', totalChunks: 0, embeddingCoverage: 0 });
  });

  it('半导入标记 degraded 并给出每个 source 的覆盖率', () => {
    const result = summarizeKnowledgeHealth([
      { sourceId: 'official', title: '官方指南', chunks: 10, withEmbeddings: 5, kinds: { official_guide: 8, official_rubric: 2 } },
      { sourceId: 'textbook', title: '教材', chunks: 4, withEmbeddings: 4, kinds: { textbook: 4 } },
    ]);
    expect(result).toMatchObject({ status: 'degraded', totalChunks: 14, totalEmbedded: 9, embeddingCoverage: 9 / 14 });
    expect(result.sources[0]).toMatchObject({ sourceId: 'official', chunks: 10, withEmbeddings: 5, embeddingCoverage: 0.5 });
  });

  it('全部 chunk 有 embedding 时标记 healthy', () => {
    const result = summarizeKnowledgeHealth([
      { sourceId: 'official', title: '官方指南', chunks: 12, withEmbeddings: 12, kinds: { official_guide: 8, official_rubric: 4 } },
    ]);
    expect(result).toMatchObject({ status: 'healthy', totalChunks: 12, totalEmbedded: 12, embeddingCoverage: 1 });
  });
});

describe('开发环境空库提示', () => {
  it('空库显示配置行动指引，非空库不显示', () => {
    expect(developmentKnowledgeNotice(0)).toContain('知识库为空');
    expect(developmentKnowledgeNotice(0)).toContain('knowledge:import');
    expect(developmentKnowledgeNotice(3)).toBeNull();
  });
});

describe('检索空结果告警', () => {
  it('记录阈值和安全标签，不泄露长评分查询中的学生原文', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const secretEssay = '学生原文敏感内容'.repeat(1_000);
    const result = await retrieveKnowledge({ query: secretEssay, limit: 6, sampleLimit: 0, threshold: 0.32 });

    expect(result).toEqual({ knowledge: [], samples: [] });
    expect(warning).toHaveBeenCalledOnce();
    const output = JSON.stringify(warning.mock.calls[0]);
    expect(output).toContain('0.32');
    expect(output).toContain('用户查询已省略');
    expect(output).not.toContain('学生原文敏感内容');
  });
});
