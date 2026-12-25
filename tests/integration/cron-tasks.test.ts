import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';
import type { GradingReport } from '@/lib/grading/schema';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const enabled = Boolean(url && serviceKey);
const CRON_SECRET = 'cron-integration-test-secret';

const { grade } = vi.hoisted(() => ({ grade: vi.fn() }));
vi.mock('@/lib/grading/service', () => ({ gradeEssay: grade }));

import { GET as cronRoute } from '@/app/api/cron/tasks/route';
import { createTask } from '@/lib/tasks/runner';

const report: GradingReport = {
  userId: 'pending', assessmentType: 'paper2', level: 'SL', totalScore: 15, maxScore: 30,
  responses: [{ responseIndex: 0, score: 15, maxScore: 30, criteria: [] }],
  suggestions: [], nextTime: '继续加强比较。',
};
const gradingInput = {
  course: 'language_literature', level: 'SL', assessmentType: 'paper2',
  question: '比较两位作者如何表现孤独。', works: ['作品甲', '作品乙'], content: '比较分析正文'.repeat(20),
};
const authorized = () => new Request('http://localhost/api/cron/tasks', {
  headers: { authorization: `Bearer ${CRON_SECRET}` },
});

describe.skipIf(!enabled)('Cron 无客户端真实任务推进', () => {
  let admin: SupabaseClient;
  let savedSecret: string | undefined;
  const userIds: string[] = [];

  beforeAll(() => {
    savedSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = CRON_SECRET;
    admin = createClient(url!, serviceKey!);
  });

  beforeEach(() => {
    grade.mockReset();
    grade.mockResolvedValue(report);
  });

  afterAll(async () => {
    if (savedSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = savedSecret;
    await Promise.all(userIds.map((id) => admin.auth.admin.deleteUser(id)));
  });

  async function createUser(label: string, access: 'active' | 'revoked' | null) {
    const { data, error } = await admin.auth.admin.createUser({
      email: `${label}-${crypto.randomUUID()}@example.test`, email_confirm: true,
    });
    if (error) throw error;
    const userId = data.user.id;
    userIds.push(userId);
    if (access) {
      const { error: grantError } = await admin.from('pilot_access_grants').insert({
        user_id: userId,
        institution_name: 'Cron 集成测试机构',
        status: access,
        granted_by: 'cron-integration-test',
        revoked_at: access === 'revoked' ? new Date().toISOString() : null,
      });
      expect(grantError).toBeNull();
    }
    return userId;
  }

  async function createGradingTask(userId: string, label: string) {
    const created = await createTask({
      userId, kind: 'grading', idempotencyKey: `${label}-${crypto.randomUUID()}`, input: gradingInput,
    });
    const { error } = await admin.from('tasks')
      .update({ updated_at: '2000-01-01T00:00:00.000Z' }).eq('id', created.id);
    expect(error).toBeNull();
    return created;
  }

  it('有效试点授权可由 cron 完成 grading，重放与未到期 retryAt 不重复执行', async () => {
    const userId = await createUser('cron-active', 'active');
    const created = await createGradingTask(userId, 'cron-grading');

    // 不调用任何客户端 run 路由，唯一推进者是受保护的 cron GET。
    const response = await cronRoute(authorized());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tasks: 1, units: 3 });
    const { data: finished, error: taskError } = await admin.from('tasks')
      .select('status,completed_units,result').eq('id', created.id).single();
    expect(taskError).toBeNull();
    expect(finished).toMatchObject({ status: 'complete', completed_units: 3 });
    expect(grade).toHaveBeenCalledOnce();

    const reportId = finished!.result.reportId as string;
    const { data: completedReport } = await admin.from('reports')
      .select('status,total_score').eq('id', reportId).single();
    expect(completedReport).toMatchObject({ status: 'complete', total_score: 15 });

    expect((await cronRoute(authorized())).status).toBe(200);
    expect(grade).toHaveBeenCalledOnce();

    const deferred = await createGradingTask(userId, 'cron-deferred');
    const retryAt = new Date(Date.now() + 60_000).toISOString();
    await admin.from('tasks').update({ lease_expires_at: retryAt }).eq('id', deferred.id);
    expect((await cronRoute(authorized())).status).toBe(200);
    const { data: waiting } = await admin.from('tasks')
      .select('status,completed_units,lease_expires_at').eq('id', deferred.id).single();
    expect(waiting).toMatchObject({ status: 'pending', completed_units: 0 });
    expect(Date.parse(waiting!.lease_expires_at)).toBe(Date.parse(retryAt));
    expect(grade).toHaveBeenCalledOnce();
  });

  it('撤销授权的旧任务不推进也不阻塞其他机构，恢复授权后可续跑', async () => {
    const revokedUserId = await createUser('cron-revoked', 'revoked');
    const activeUserId = await createUser('cron-active-other', 'active');
    const revokedTask = await createGradingTask(revokedUserId, 'cron-revoked-task');
    const activeTask = await createGradingTask(activeUserId, 'cron-active-task');
    await admin.from('tasks').update({ updated_at: '2000-01-01T00:00:10.000Z' }).eq('id', activeTask.id);

    const firstResponse = await cronRoute(authorized());
    expect(firstResponse.status).toBe(200);
    expect(await firstResponse.json()).toEqual({ tasks: 1, units: 3 });
    const { data: activeRow } = await admin.from('tasks')
      .select('status,completed_units').eq('id', activeTask.id).single();
    expect(activeRow).toMatchObject({ status: 'complete', completed_units: 3 });
    const { data: revokedRow } = await admin.from('tasks')
      .select('status,stage,completed_units').eq('id', revokedTask.id).single();
    expect(revokedRow).toMatchObject({ status: 'pending', stage: 'queued', completed_units: 0 });
    expect(grade).toHaveBeenCalledOnce();

    const { error: restoreError } = await admin.from('pilot_access_grants')
      .update({ status: 'active', revoked_at: null }).eq('user_id', revokedUserId);
    expect(restoreError).toBeNull();
    expect((await cronRoute(authorized())).status).toBe(200);
    const { data: resumed } = await admin.from('tasks')
      .select('status,completed_units').eq('id', revokedTask.id).single();
    expect(resumed).toMatchObject({ status: 'complete', completed_units: 3 });
    expect(grade).toHaveBeenCalledTimes(2);
  });
});
