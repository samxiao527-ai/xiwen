import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadProjectEnv } from '../../scripts/env';

loadProjectEnv('.env.test');
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const enabled = Boolean(url && serviceKey && anonKey);

describe.skipIf(!enabled)('学生数据 RLS', () => {
  let admin: SupabaseClient;
  const users: User[] = [];
  let first: SupabaseClient;
  let second: SupabaseClient;
  let essayId: string;

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!);
    for (const label of ['first', 'second']) {
      const email = `rls-${label}-${crypto.randomUUID()}@example.test`;
      const password = crypto.randomUUID();
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      users.push(data.user);
      const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
      const { error: signInError } = await client.auth.signInWithPassword({ email, password });
      if (signInError) throw signInError;
      if (label === 'first') first = client;
      else second = client;
    }
  });

  afterAll(async () => {
    for (const user of users) await admin.auth.admin.deleteUser(user.id);
  });

  it('学生能创建并读取自己的作文', async () => {
    const { data, error } = await first.from('essays').insert({
      user_id: users[0].id, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '我的作文',
    }).select().single();
    expect(error).toBeNull();
    essayId = data!.id;
    const own = await first.from('essays').select('*').eq('id', essayId);
    expect(own.data).toHaveLength(1);
  });

  it('另一学生和匿名用户不能读取、修改或删除该作文', async () => {
    const other = await second.from('essays').select('*').eq('id', essayId);
    expect(other.data).toEqual([]);
    const update = await second.from('essays').update({ title: '越权' }).eq('id', essayId).select();
    expect(update.data).toEqual([]);
    const deletion = await second.from('essays').delete().eq('id', essayId).select();
    expect(deletion.data).toEqual([]);
    const anon = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const anonymous = await anon.from('essays').select('*').eq('id', essayId);
    expect(anonymous.data).toEqual([]);
  });

  it('不能冒充另一用户插入修改稿或对话', async () => {
    const revision = await second.from('essay_revisions').insert({
      essay_id: essayId, user_id: users[0].id, revision_number: 1, input: { content: '越权' },
    });
    expect(revision.error).not.toBeNull();
    const conversation = await second.from('conversations').insert({ user_id: users[0].id, title: '越权' });
    expect(conversation.error).not.toBeNull();
  });

  it('报告本人只读安全列，完整 report_json 禁止直读，他人不可见', async () => {
    const { data: revision, error: revisionError } = await first.from('essay_revisions').insert({
      essay_id: essayId, user_id: users[0].id, revision_number: 1, input: { content: '正文' },
    }).select().single();
    expect(revisionError).toBeNull();
    const { data: report, error: reportError } = await admin.from('reports').insert({
      revision_id: revision!.id, user_id: users[0].id, status: 'complete', total_score: 15, max_score: 20,
      guide_version: 'language-literature-2021', report: { responses: [] },
    }).select().single();
    expect(reportError).toBeNull();
    const own = await first.from('reports').select('id,status,total_score,max_score').eq('id', report!.id);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);
    // 付费报告：完整 report_json 不再允许所有者经 PostgREST 直读，只能走服务端授权接口。
    const fullJson = await first.from('reports').select('report').eq('id', report!.id);
    expect(fullJson.error).not.toBeNull();
    const star = await first.from('reports').select('*').eq('id', report!.id);
    expect(star.error).not.toBeNull();
    const other = await second.from('reports').select('id,status').eq('id', report!.id);
    expect(other.data).toEqual([]);
    const forged = await first.from('reports').update({ total_score: 20 }).eq('id', report!.id).select('id');
    expect(forged.data).toEqual([]);
  });

  it('旧四种消息在新增列后仍可读写', async () => {
    const { data: conversation, error: conversationError } = await first.from('conversations')
      .insert({ user_id: users[0].id, title: '旧消息兼容' }).select().single();
    expect(conversationError).toBeNull();
    const { error: questionError } = await first.from('messages').insert({
      conversation_id: conversation!.id, user_id: users[0].id, role: 'user', content: '问题', kind: 'question',
    });
    expect(questionError).toBeNull();
    for (const kind of ['answer', 'refusal', 'paragraph_feedback']) {
      const { error } = await admin.from('messages').insert({
        conversation_id: conversation!.id, user_id: users[0].id, role: 'assistant', content: `旧${kind}`, kind,
      });
      expect(error).toBeNull();
    }
    const { data: messages, error: readError } = await first.from('messages')
      .select('kind, role, structured_content, client_request_id').eq('conversation_id', conversation!.id).order('created_at');
    expect(readError).toBeNull();
    expect(messages!.map((message) => message.kind)).toEqual(['question', 'answer', 'refusal', 'paragraph_feedback']);
    expect(messages!.every((message) => message.structured_content === null && message.client_request_id === null)).toBe(true);
  });

  it('新结构化消息与用户请求标识可写可读', async () => {
    const { data: conversation, error: conversationError } = await first.from('conversations')
      .insert({ user_id: users[0].id, title: '结构化消息' }).select().single();
    expect(conversationError).toBeNull();
    const { error } = await first.from('messages').insert({
      conversation_id: conversation!.id, user_id: users[0].id, role: 'user', content: '批改这篇',
      kind: 'question', structured_content: { type: 'essay_card', essay_id: essayId }, client_request_id: 'req-1',
    });
    expect(error).toBeNull();
    const { data, error: readError } = await first.from('messages')
      .select('structured_content, client_request_id').eq('conversation_id', conversation!.id).single();
    expect(readError).toBeNull();
    expect(data).toMatchObject({ structured_content: { type: 'essay_card', essay_id: essayId }, client_request_id: 'req-1' });
  });

  it('浏览器写入的 assistant 消息被拒绝，任务结果不能被浏览器写入', async () => {
    const { data: conversation } = await first.from('conversations')
      .insert({ user_id: users[0].id, title: '防伪造' }).select().single();
    const forgedMessage = await first.from('messages').insert({
      conversation_id: conversation!.id, user_id: users[0].id, role: 'assistant', content: '伪造回复', kind: 'answer',
    });
    expect(forgedMessage.error).not.toBeNull();
    const { data: task, error: taskError } = await admin.from('tasks').insert({
      user_id: users[0].id, kind: 'grading', status: 'pending', stage: 'queued',
      input: { essay_id: essayId }, idempotency_key: 'rls-task-1', total_units: 1,
    }).select().single();
    expect(taskError).toBeNull();
    const forgedTask = await first.from('tasks').insert({
      user_id: users[0].id, kind: 'grading', status: 'complete', stage: 'done',
      input: {}, idempotency_key: 'rls-forged', result: { total_score: 20 },
    });
    expect(forgedTask.error).not.toBeNull();
    const forgedResult = await first.from('tasks').update({ status: 'complete', result: { total_score: 20 } }).eq('id', task!.id).select();
    expect(forgedResult.data).toEqual([]);
    const otherView = await second.from('tasks').select('*').eq('id', task!.id);
    expect(otherView.data).toEqual([]);
    const duplicate = await admin.from('tasks').insert({
      user_id: users[0].id, kind: 'grading', status: 'pending', stage: 'queued',
      input: {}, idempotency_key: 'rls-task-1',
    });
    expect(duplicate.error).not.toBeNull();
    const own = await first.from('tasks').select('*').eq('user_id', users[0].id).eq('idempotency_key', 'rls-task-1');
    expect(own.data).toHaveLength(1);
  });

  it('保存稿与提交稿可区分', async () => {
    const { data: essay, error: essayError } = await first.from('essays').insert({
      user_id: users[0].id, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '稿件',
    }).select().single();
    expect(essayError).toBeNull();
    const { data: submitted, error: submittedError } = await first.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: users[0].id, revision_number: 1, input: { content: '提交正文' },
    }).select('origin').single();
    expect(submittedError).toBeNull();
    expect(submitted!.origin).toBe('submitted');
    const { data: draft, error: draftError } = await first.from('essay_revisions').insert({
      essay_id: essay!.id, user_id: users[0].id, revision_number: 2, input: { content: '私人草稿' }, origin: 'saved_draft',
    }).select('origin').single();
    expect(draftError).toBeNull();
    expect(draft!.origin).toBe('saved_draft');
    const { data: drafts } = await first.from('essay_revisions').select('id').eq('essay_id', essay!.id).eq('origin', 'saved_draft');
    expect(drafts).toHaveLength(1);
  });

  it('对话保存当前对象引用并维护更新时间', async () => {
    const { data: conversation, error } = await first.from('conversations')
      .insert({ user_id: users[0].id, title: '上下文', context: { essay_id: essayId } })
      .select('id, context, updated_at').single();
    expect(error).toBeNull();
    expect(conversation!.context).toMatchObject({ essay_id: essayId });
    expect(conversation!.updated_at).toBeTruthy();
    const { data: updated, error: updateError } = await first.from('conversations')
      .update({ context: { current_task_id: 'task-1' } }).eq('id', conversation!.id).select('context').single();
    expect(updateError).toBeNull();
    expect(updated!.context).toMatchObject({ current_task_id: 'task-1' });
  });

  it('新表对他人与匿名用户完全隔离', async () => {
    const { data: task, error: taskError } = await admin.from('tasks').insert({
      user_id: users[0].id, kind: 'cross_essay_analysis', status: 'pending', stage: 'queued',
      input: {}, idempotency_key: 'rls-iso', total_units: 2,
    }).select().single();
    expect(taskError).toBeNull();
    const { data: memory, error: memoryError } = await admin.from('learning_memories').insert({
      user_id: users[0].id, kind: 'explicit', category: 'preference', content: '默认级别 SL',
    }).select().single();
    expect(memoryError).toBeNull();
    const { error: sourceError } = await admin.from('memory_sources').insert({
      memory_id: memory!.id, user_id: users[0].id, essay_id: essayId,
    });
    expect(sourceError).toBeNull();
    const { error: snapshotError } = await admin.from('analysis_task_revisions').insert({
      task_id: task!.id, user_id: users[0].id, essay_id: essayId, snapshot: { title: '快照' },
    });
    expect(snapshotError).toBeNull();
    const { error: observationError } = await admin.from('essay_observations').insert({
      task_id: task!.id, user_id: users[0].id, essay_id: essayId, dimension: 'argumentation', observation: '论点分散',
    });
    expect(observationError).toBeNull();
    const { error: attachmentError } = await admin.from('attachments').insert({
      user_id: users[0].id, filename: '笔记.txt', mime_type: 'text/plain', size_bytes: 10,
    });
    expect(attachmentError).toBeNull();

    const fixtures: Record<string, Record<string, unknown>> = {
      learning_memories: { user_id: users[1].id, kind: 'explicit', category: 'preference', content: '越权' },
      memory_sources: { memory_id: memory!.id, user_id: users[1].id, essay_id: essayId },
      tasks: { user_id: users[1].id, kind: 'grading', status: 'pending', stage: 'queued', input: {}, idempotency_key: 'rls-iso-2' },
      analysis_task_revisions: { task_id: task!.id, user_id: users[1].id, essay_id: essayId, snapshot: {} },
      essay_observations: { task_id: task!.id, user_id: users[1].id, essay_id: essayId, dimension: 'analysis', observation: '越权' },
      attachments: { user_id: users[1].id, filename: '越权.txt', mime_type: 'text/plain', size_bytes: 1 },
    };
    const anon = createClient(url!, anonKey!, { auth: { persistSession: false } });
    for (const [table, payload] of Object.entries(fixtures)) {
      const otherRead = await second.from(table).select('*');
      expect(otherRead.data).toEqual([]);
      const otherWrite = await second.from(table).insert(payload);
      expect(otherWrite.error).not.toBeNull();
      const anonRead = await anon.from(table).select('*');
      expect(anonRead.data).toEqual([]);
      const anonWrite = await anon.from(table).insert(payload);
      expect(anonWrite.error).not.toBeNull();
    }
    const ownMemories = await first.from('learning_memories').select('*').eq('user_id', users[0].id);
    expect(ownMemories.data!.length).toBeGreaterThanOrEqual(1);
    const ownTasks = await first.from('tasks').select('*').eq('user_id', users[0].id);
    expect(ownTasks.data!.length).toBeGreaterThanOrEqual(1);
  });

  it('删除作文只使依赖它的分析记忆失效，明确记忆保留', async () => {
    const { data: essay, error: essayError } = await first.from('essays').insert({
      user_id: users[0].id, course: 'language_literature', level: 'SL', assessment_type: 'paper1', title: '待删作文',
    }).select().single();
    expect(essayError).toBeNull();
    const { data: analysisMemory, error: analysisError } = await admin.from('learning_memories').insert({
      user_id: users[0].id, kind: 'analytic', category: 'writing_trait', content: '论据薄弱', status: 'active',
    }).select().single();
    expect(analysisError).toBeNull();
    const { data: explicitMemory, error: explicitError } = await admin.from('learning_memories').insert({
      user_id: users[0].id, kind: 'explicit', category: 'preference', content: '老师要求议论文', status: 'active',
    }).select().single();
    expect(explicitError).toBeNull();
    const { error: sourceError } = await admin.from('memory_sources').insert([
      { memory_id: analysisMemory!.id, user_id: users[0].id, essay_id: essay!.id },
      { memory_id: explicitMemory!.id, user_id: users[0].id, essay_id: essay!.id },
    ]);
    expect(sourceError).toBeNull();
    const { error: deleteError } = await admin.from('essays').delete().eq('id', essay!.id);
    expect(deleteError).toBeNull();
    const { data: memories } = await admin.from('learning_memories').select('id, status').in('id', [analysisMemory!.id, explicitMemory!.id]);
    const statusById = new Map(memories!.map((row) => [row.id, row.status]));
    expect(statusById.get(analysisMemory!.id)).toBe('invalid');
    expect(statusById.get(explicitMemory!.id)).toBe('active');
    const { data: sources } = await admin.from('memory_sources').select('*').eq('memory_id', analysisMemory!.id);
    expect(sources).toEqual([]);
  });
});
