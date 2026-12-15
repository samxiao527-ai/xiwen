import { describe, expect, it, beforeAll } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { answerQuestion } from '@/lib/qa/service';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.local');
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// 真实本地 Supabase + embedding：验证 Sprint 0 E03「考纲事实零幻觉、带页码出处」。
describe('考纲事实问答带出处', () => {
  let userId: string;
  beforeAll(async () => {
    const email = `syllabus-test-${crypto.randomUUID()}@example.test`;
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error) throw error;
    userId = data.user!.id;
  });

  it('Paper 2 Criterion A 满分与页码', async () => {
    const result = await answerQuestion({ userId, question: 'Paper 2 Criterion A 满分是多少？' });
    expect(result.kind).toBe('answer');
    const text = result.claims.map((claim) => claim.text).join('\n');
    expect(text).toContain('10');
    expect(text).toContain('第');
    expect(text).toContain('页');
    const citations = result.claims.flatMap((claim) => claim.citations);
    expect(citations.length).toBeGreaterThan(0);
    for (const citation of citations) {
      expect(citation.pageStart).toBeGreaterThan(0);
      expect(citation.kind).toBe('official_rubric');
    }
  });

  it('Paper 1 总分与四项标准数量', async () => {
    const result = await answerQuestion({ userId, question: 'Paper 1 有几项评分标准？总分多少？' });
    expect(result.kind).toBe('answer');
    const text = result.claims.map((claim) => claim.text).join('\n');
    expect(text).toContain('四项');
    expect(text).toContain('20');
    const citations = result.claims.flatMap((claim) => claim.citations);
    expect(citations.length).toBeGreaterThan(0);
  });
});
