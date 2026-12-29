import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getGradingModelId } from '@/lib/ai';
import { GUIDE_VERSION } from '@/lib/domain';
import type { GradingInput, GradingReport } from './schema';

export class RevisionMismatchError extends Error {
  constructor() {
    super('修改稿不能改变原作文的卷别或级别');
    this.name = 'RevisionMismatchError';
  }
}

type Admin = SupabaseClient;

const REVISION_NUMBER_CONFLICT = '23505';
const MAX_REVISION_ATTEMPTS = 4;

async function findRevisionBySourceTask(
  admin: Admin,
  userId: string,
  sourceTaskId: string,
): Promise<{ essayId: string; revisionId: string } | null> {
  const { data, error } = await admin.from('essay_revisions')
    .select('id,essay_id').eq('user_id', userId).eq('source_task_id', sourceTaskId)
    .limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { essayId: (data as { essay_id: string }).essay_id, revisionId: (data as { id: string }).id };
}

async function findPendingReportBySourceTask(
  admin: Admin,
  userId: string,
  sourceTaskId: string,
): Promise<{ reportId: string } | null> {
  const { data, error } = await admin.from('reports')
    .select('id').eq('user_id', userId).eq('source_task_id', sourceTaskId)
    .limit(1).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return { reportId: (data as { id: string }).id };
}

export async function createRevisionForGrading(
  admin: Admin,
  input: GradingInput,
  userId: string,
  options: { sourceTaskId?: string } = {},
): Promise<{ essayId: string; revisionId: string }> {
  // 崩溃读回：稿件行已提交但任务 saveProgress 失败时，重跑必须先复用已存稿件，
  // 且在确认无已存稿件之前不得新建 essay（避免孤儿作文）。
  if (options.sourceTaskId) {
    const existing = await findRevisionBySourceTask(admin, userId, options.sourceTaskId);
    if (existing) return existing;
  }

  let essayId = input.essayId;
  if (essayId) {
    const { data: essay, error } = await admin.from('essays')
      .select('id,assessment_type,level').eq('id', essayId).eq('user_id', userId).single();
    if (error || !essay) throw new Error('作文不存在或无权访问');
    if (essay.assessment_type !== input.assessmentType || essay.level !== input.level) {
      throw new RevisionMismatchError();
    }
  } else {
    const title = input.assessmentType === 'paper1'
      ? input.responses[0].guidingQuestion || '图片作文'
      : `${input.works.join(' × ')}：${input.question || '图片题目'}`;
    const { data: essay, error } = await admin.from('essays').insert({
      user_id: userId,
      course: input.course,
      level: input.level,
      assessment_type: input.assessmentType,
      title: title.slice(0, 160),
    }).select('id').single();
    if (error) throw error;
    essayId = essay.id;
  }

  if (!essayId) throw new Error('未能创建作文档案');
  for (let attempt = 0; attempt < MAX_REVISION_ATTEMPTS; attempt += 1) {
    const { data: previous, error: previousError } = await admin.from('essay_revisions')
      .select('revision_number').eq('essay_id', essayId)
      .order('revision_number', { ascending: false }).limit(1).maybeSingle();
    if (previousError) throw previousError;
    const { data: revision, error } = await admin.from('essay_revisions').insert({
      essay_id: essayId,
      user_id: userId,
      revision_number: (previous?.revision_number ?? 0) + 1,
      input,
      source_task_id: options.sourceTaskId ?? null,
    }).select('id').single();
    if (!error) return { essayId, revisionId: revision.id };
    // 冲突读回：并发重跑撞上 source_task_id 唯一兜底时返回胜者行。
    if (options.sourceTaskId) {
      const existing = await findRevisionBySourceTask(admin, userId, options.sourceTaskId);
      if (existing) return existing;
    }
    if (error.code !== REVISION_NUMBER_CONFLICT || attempt === MAX_REVISION_ATTEMPTS - 1) throw error;
  }
  throw new Error('未能创建稿件');
}

export async function createPendingReport(
  admin: Admin,
  args: { revisionId: string; userId: string; sourceTaskId?: string },
): Promise<{ reportId: string }> {
  if (args.sourceTaskId) {
    const existing = await findPendingReportBySourceTask(admin, args.userId, args.sourceTaskId);
    if (existing) return existing;
  }
  const { data: pending, error } = await admin.from('reports').insert({
    revision_id: args.revisionId,
    user_id: args.userId,
    status: 'pending',
    guide_version: GUIDE_VERSION,
    model: getGradingModelId(),
    source_task_id: args.sourceTaskId ?? null,
  }).select('id').single();
  if (error) {
    if (args.sourceTaskId && error.code === REVISION_NUMBER_CONFLICT) {
      const existing = await findPendingReportBySourceTask(admin, args.userId, args.sourceTaskId);
      if (existing) return existing;
    }
    throw error;
  }
  return { reportId: pending.id };
}

export async function completeReport(admin: Admin, reportId: string, report: GradingReport): Promise<void> {
  const { error } = await admin.from('reports').update({
    status: 'complete',
    total_score: report.totalScore,
    max_score: report.maxScore,
    report,
    completed_at: new Date().toISOString(),
    error: null,
  }).eq('id', reportId);
  if (error) throw error;
}

export async function failReport(admin: Admin, reportId: string, message: string): Promise<void> {
  // 失败报告不得保留完整内容：commit 失败等崩溃窗口后，report 列必须随状态一起清空。
  const { error } = await admin.from('reports').update({
    status: 'failed',
    report: null,
    error: message,
  }).eq('id', reportId);
  if (error) throw error;
}
