import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { RevisionMismatchError } from '@/lib/grading/persistence';
import type { GradingInput } from '@/lib/grading/schema';

export class EssayNotFoundError extends Error {
  constructor() {
    super('作文不存在或无权访问');
    this.name = 'EssayNotFoundError';
  }
}

export const PROFILE_CLEAR_CONFIRMATION = 'DELETE';

export class ProfileConfirmationError extends Error {
  constructor() {
    super(`清除学习档案是高风险操作，请提交 confirmation: "${PROFILE_CLEAR_CONFIRMATION}" 再次确认`);
    this.name = 'ProfileConfirmationError';
  }
}

type Admin = SupabaseClient;

const REVISION_NUMBER_CONFLICT = '23505';
const MAX_REVISION_ATTEMPTS = 4;

export interface PrivateDraftRevision {
  revisionId: string;
  revisionNumber: number;
  origin: string;
  createdAt: string;
}

export interface PrivateDraft {
  essayId: string;
  title: string;
  course: string;
  level: string;
  assessmentType: string;
  revisions: PrivateDraftRevision[];
}

export interface ClearedProfile {
  essays: number;
  revisions: number;
  reports: number;
  memories: number;
}

interface DraftRow {
  id: string;
  revision_number: number;
  origin: string;
  created_at: string;
  essays: {
    id: string;
    title: string;
    course: string;
    level: string;
    assessment_type: string;
  } | null;
}

function draftTitle(input: GradingInput): string {
  return input.assessmentType === 'paper1'
    ? input.responses[0].guidingQuestion
    : `${input.works.join(' × ')}：${input.question}`;
}

export async function savePrivateDraft(
  admin: Admin,
  input: GradingInput,
  userId: string,
): Promise<{ essayId: string; revisionId: string }> {
  let essayId = input.essayId;
  if (essayId) {
    const { data: essay, error } = await admin.from('essays')
      .select('id, assessment_type, level').eq('id', essayId).eq('user_id', userId).maybeSingle();
    if (error) throw error;
    if (!essay) throw new EssayNotFoundError();
    if (essay.assessment_type !== input.assessmentType || essay.level !== input.level) {
      throw new RevisionMismatchError();
    }
  } else {
    const { data: essay, error } = await admin.from('essays').insert({
      user_id: userId,
      course: input.course,
      level: input.level,
      assessment_type: input.assessmentType,
      title: draftTitle(input).slice(0, 160),
    }).select('id').single();
    if (error) throw error;
    essayId = essay.id;
  }

  if (!essayId) throw new Error('未能创建草稿档案');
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
      origin: 'saved_draft',
    }).select('id').single();
    if (!error) return { essayId, revisionId: revision.id };
    if (error.code !== REVISION_NUMBER_CONFLICT || attempt === MAX_REVISION_ATTEMPTS - 1) throw error;
  }
  throw new Error('未能保存草稿');
}

export async function listPrivateDrafts(admin: Admin, userId: string): Promise<PrivateDraft[]> {
  const { data, error } = await admin.from('essay_revisions')
    .select('id, revision_number, origin, created_at, essays!inner(id, title, course, level, assessment_type)')
    .eq('user_id', userId).eq('origin', 'saved_draft')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const byEssay = new Map<string, PrivateDraft>();
  for (const row of (data ?? []) as unknown as DraftRow[]) {
    const essay = row.essays;
    if (!essay) continue;
    const draft = byEssay.get(essay.id) ?? {
      essayId: essay.id,
      title: essay.title,
      course: essay.course,
      level: essay.level,
      assessmentType: essay.assessment_type,
      revisions: [],
    };
    draft.revisions.push({ revisionId: row.id, revisionNumber: row.revision_number, origin: row.origin, createdAt: row.created_at });
    byEssay.set(essay.id, draft);
  }
  return [...byEssay.values()];
}

export async function deleteOwnedEssay(admin: Admin, essayId: string, userId: string): Promise<void> {
  const { data: essay, error } = await admin.from('essays')
    .select('id').eq('id', essayId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (!essay) throw new EssayNotFoundError();
  const { error: deleteError } = await admin.from('essays').delete().eq('id', essayId).eq('user_id', userId);
  if (deleteError) throw deleteError;
}

export async function clearLearningProfile(
  admin: Admin,
  userId: string,
  confirmation: unknown,
): Promise<ClearedProfile> {
  if (confirmation !== PROFILE_CLEAR_CONFIRMATION) throw new ProfileConfirmationError();

  const essayRows = await admin.from('essays').select('id').eq('user_id', userId);
  if (essayRows.error) throw essayRows.error;
  const revisionRows = await admin.from('essay_revisions').select('id').eq('user_id', userId);
  if (revisionRows.error) throw revisionRows.error;
  const reportRows = await admin.from('reports').select('id').eq('user_id', userId);
  if (reportRows.error) throw reportRows.error;
  const memoryRows = await admin.from('learning_memories').select('id').eq('user_id', userId);
  if (memoryRows.error) throw memoryRows.error;

  const { error: essayError } = await admin.from('essays').delete().eq('user_id', userId);
  if (essayError) throw essayError;
  const { error: memoryError } = await admin.from('learning_memories').delete().eq('user_id', userId);
  if (memoryError) throw memoryError;

  return {
    essays: essayRows.data?.length ?? 0,
    revisions: revisionRows.data?.length ?? 0,
    reports: reportRows.data?.length ?? 0,
    memories: memoryRows.data?.length ?? 0,
  };
}
