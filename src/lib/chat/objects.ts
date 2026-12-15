import type { SupabaseClient } from '@supabase/supabase-js';
import type { ObjectPointer } from './schema';

export interface ChatObject {
  type: 'essay' | 'report' | 'task';
  id: string;
  title: string;
  createdAt: string;
  level?: string | null;
  assessmentType?: string | null;
  status?: string | null;
}

// 数据来源抽象：生产实现走 admin 客户端并按用户隔离，测试注入内存数据。
export interface EssayRow { id: string; title: string; level: string; assessment_type: string; created_at: string }
export interface ReportRow { id: string; title: string; status: string; created_at: string }
export interface TaskRow { id: string; kind: string; status: string; created_at: string }

export interface ObjectListingSource {
  listEssays(): Promise<EssayRow[]>;
  listReports(): Promise<ReportRow[]>;
  listTasks(): Promise<TaskRow[]>;
}

export function dbObjectSource(admin: SupabaseClient, userId: string): ObjectListingSource {
  return {
    async listEssays() {
      const { data, error } = await admin.from('essays')
        .select('id,title,level,assessment_type,created_at').eq('user_id', userId);
      if (error) throw error;
      return (data ?? []) as EssayRow[];
    },
    async listReports() {
      const { data, error } = await admin.from('reports')
        .select('id,status,created_at,essay_revisions!inner(essays!inner(title))').eq('user_id', userId);
      if (error) throw error;
      return ((data ?? []) as unknown as Array<{
        id: string;
        status: string;
        created_at: string;
        essay_revisions: { essays: { title: string } | null } | null;
      }>).map((row) => ({
        id: row.id,
        title: row.essay_revisions?.essays?.title ?? '历史报告',
        status: row.status,
        created_at: row.created_at,
      }));
    },
    async listTasks() {
      const { data, error } = await admin.from('tasks')
        .select('id,kind,status,created_at').eq('user_id', userId);
      if (error) throw error;
      return (data ?? []) as TaskRow[];
    },
  };
}

export async function listChatObjectsFrom(source: ObjectListingSource): Promise<ChatObject[]> {
  const [essays, reports, tasks] = await Promise.all([source.listEssays(), source.listReports(), source.listTasks()]);
  const objects: ChatObject[] = [
    ...essays.map((essay) => ({
      type: 'essay' as const, id: essay.id, title: essay.title, createdAt: essay.created_at,
      level: essay.level, assessmentType: essay.assessment_type,
    })),
    ...reports.map((report) => ({
      type: 'report' as const, id: report.id, title: report.title, createdAt: report.created_at, status: report.status,
    })),
    ...tasks.map((task) => ({
      type: 'task' as const, id: task.id, title: taskTitle(task.kind), createdAt: task.created_at, status: task.status,
    })),
  ];
  objects.sort((left, right) => (left.createdAt < right.createdAt ? 1 : -1));
  return objects;
}

function taskTitle(kind: string): string {
  return kind === 'cross_essay_analysis' ? '跨作文分析' : '作文批改';
}

export async function listChatObjects(admin: SupabaseClient, userId: string): Promise<ChatObject[]> {
  return listChatObjectsFrom(dbObjectSource(admin, userId));
}

export type ObjectResolution =
  | { status: 'resolved'; object: ChatObject }
  | { status: 'ambiguous'; candidates: ChatObject[] }
  | { status: 'unresolved' };

// 纯函数：指代解析只看服务端列出的本账号对象，绝不猜测。
export function resolveObjectReference(
  objects: ChatObject[],
  reference: string | null | undefined,
  currentObject: ObjectPointer | null,
): ObjectResolution {
  const current = currentObject ? objects.find((object) => object.id === currentObject.id) ?? null : null;
  const text = (reference ?? '').trim();

  if (!text || /^(这篇|这个|当前|该|它)/.test(text)) {
    return current ? { status: 'resolved', object: current } : { status: 'unresolved' };
  }

  if (/上一|最近|上次|最新/.test(text)) {
    const pool = (/报告/.test(text)
      ? objects.filter((object) => object.type === 'report')
      : /分析|任务/.test(text)
        ? objects.filter((object) => object.type === 'task')
        : objects.filter((object) => object.type === 'essay')
    ).slice().sort((left, right) => (left.createdAt < right.createdAt ? 1 : -1));
    const newest = pool[0] ?? null;
    return newest ? { status: 'resolved', object: newest } : { status: 'unresolved' };
  }

  const stripped = text.replace(/[《》「」“”"'']/g, '');
  const matches = objects
    .filter((object) => object.title.includes(stripped) || stripped.includes(object.title))
    .slice()
    .sort((left, right) => (left.createdAt < right.createdAt ? 1 : -1));
  if (matches.length === 1) return { status: 'resolved', object: matches[0] };
  if (matches.length > 1) return { status: 'ambiguous', candidates: matches.slice(0, 5) };
  return { status: 'unresolved' };
}

export function objectLabel(object: ChatObject): string {
  const parts = [`《${object.title}》`];
  if (object.assessmentType) parts.push(object.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2');
  if (object.level) parts.push(object.level);
  parts.push(object.createdAt.slice(0, 10));
  return parts.join(' · ');
}
