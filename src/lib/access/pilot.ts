import 'server-only';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export class PilotReportAccessError extends Error {
  readonly status = 403;
  readonly code = 'PILOT_REPORT_ACCESS_REQUIRED';

  constructor() {
    super('需要有效的机构试点授权');
    this.name = 'PilotReportAccessError';
  }
}

export async function hasPilotReportAccess(userId: string): Promise<boolean> {
  const { data, error } = await createSupabaseAdminClient()
    .from('pilot_access_grants')
    .select('status')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data?.status === 'active';
}

export async function requirePilotReportAccess(userId: string): Promise<void> {
  if (!await hasPilotReportAccess(userId)) throw new PilotReportAccessError();
}
