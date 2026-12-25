import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingReport } from '@/lib/grading/schema';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);
const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};
const { grade } = vi.hoisted(() => ({ grade: vi.fn() }));
vi.mock('@/lib/grading/service', () => ({ gradeEssay: grade }));
vi.mock('@/lib/auth', () => ({
  UnauthorizedError: class UnauthorizedError extends Error {},
  requireUser: () => Promise.resolve({ id: process.env.TEST_USER_ID, email: 'student@example.test' }),
}));
import { POST } from '@/app/api/reports/route';
// 试点权限由本地测试授权记录提供，不经过任何支付权益。
import { createTask } from '@/lib/tasks/runner';

let admin: SupabaseClient;
let userId: string;
let createdEssayId: string;

describe.skipIf(!enabled)('批改报告 API', () => {
  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    const { data, error } = await admin.auth.admin.createUser({ email: `report-${crypto.randomUUID()}@example.test`, email_confirm: true });
    if (error) throw error;
    userId = data.user.id;
    process.env.TEST_USER_ID = userId;
    const { error: pilotError } = await admin.from('pilot_access_grants').insert({
      user_id: userId, institution_name: '集成测试机构', status: 'active', granted_by: 'reports-api-test',
    });
    expect(pilotError).toBeNull();
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it('调用固定管线并把已验证报告存入学生档案', async () => {
    grade.mockResolvedValue(report);
    const response = await POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        course: 'language_literature', level: 'SL', assessmentType: 'paper2',
        question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
      }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.reportId).toBeTruthy();
    createdEssayId = body.essayId;
    const { data, error } = await admin.from('reports').select('*').eq('id', body.reportId).single();
    expect(error).toBeNull();
    expect(data).toMatchObject({ user_id: userId, status: 'complete', total_score: 15, max_score: 30 });
    expect(grade).toHaveBeenCalledOnce();
  });

  it('修改稿不能切换原作文的卷别或级别', async () => {
    grade.mockClear();
    const response = await POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        essayId: createdEssayId, course: 'language_literature', level: 'SL', assessmentType: 'paper1',
        responses: [{ sourceText: '被分析原文'.repeat(10), guidingQuestion: '视觉元素如何建构意义？', content: '分析正文'.repeat(30) }],
      }),
    }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('卷别或级别');
    expect(grade).not.toHaveBeenCalled();
  });

  it('可选幂等键让重复提交返回同一报告且不重复批改', async () => {
    grade.mockReset();
    grade.mockResolvedValue(report);
    const idempotencyKey = crypto.randomUUID();
    const payload = {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
      idempotencyKey,
    };
    const first = await POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody.reportId).toBeTruthy();
    const second = await POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }));
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.reportId).toBe(firstBody.reportId);
    expect(secondBody.essayId).toBe(firstBody.essayId);
    expect(grade).toHaveBeenCalledOnce();
    const { count } = await admin.from('tasks').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('idempotency_key', idempotencyKey);
    expect(count).toBe(1);
  });

  it('评分失败后携带同一幂等键重新提交不重复写稿', async () => {
    grade.mockReset();
    grade.mockResolvedValue(report);
    grade.mockRejectedValueOnce(new Error('评分引用核验失败'));
    const idempotencyKey = crypto.randomUUID();
    const payload = {
      course: 'language_literature', level: 'SL', assessmentType: 'paper2',
      question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
      idempotencyKey,
    };
    const request = () => POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    }));
    const failed = await request();
    expect(failed.status).toBe(502);
    const failedBody = await failed.json();
    expect(failedBody.reportId).toBeTruthy();

    const retried = await request();
    expect(retried.status).toBe(200);
    const retriedBody = await retried.json();
    expect(retriedBody.reportId).toBe(failedBody.reportId);
    expect(grade).toHaveBeenCalledTimes(2);
    const { data: revisionRows } = await admin.from('essay_revisions').select('id').eq('essay_id', retriedBody.essayId);
    expect(revisionRows).toHaveLength(1);
    const { data: reportRows } = await admin.from('reports').select('id,status,total_score').eq('id', retriedBody.reportId);
    expect(reportRows).toHaveLength(1);
    expect(reportRows?.[0]).toMatchObject({ status: 'complete', total_score: 15 });
  });

  it('已取消任务返回稳定的 task_cancelled 冲突代码', async () => {
    const idempotencyKey = crypto.randomUUID();
    const task = await createTask({
      userId,
      kind: 'grading',
      idempotencyKey,
      input: {
        course: 'language_literature', level: 'SL', assessmentType: 'paper2',
        question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
      },
    });
    const { error } = await admin.from('tasks').update({ status: 'cancelled' }).eq('id', task.id).eq('user_id', userId);
    expect(error).toBeNull();

    const response = await POST(new Request('http://localhost/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        course: 'language_literature', level: 'SL', assessmentType: 'paper2',
        question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
        idempotencyKey,
      }),
    }));
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'task_cancelled' });
  });
});
