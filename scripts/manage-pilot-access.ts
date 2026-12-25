import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { loadProjectEnv } from './env';

type AdminClient = ReturnType<typeof createSupabaseAdminClient>;

export interface ManagePilotAccessCliDependencies {
  createClient?: () => AdminClient;
  log?: (message: string) => void;
  now?: () => Date;
}

type OptionName = '--email' | '--institution' | '--granted-by';

function parseOptions(args: string[], allowed: readonly OptionName[]): Record<OptionName, string | undefined> {
  const values: Record<OptionName, string | undefined> = {
    '--email': undefined,
    '--institution': undefined,
    '--granted-by': undefined,
  };
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index] as OptionName;
    const raw = args[index + 1];
    if (!allowed.includes(name)) throw new Error(`未知参数：${name}`);
    if (values[name] !== undefined) throw new Error(`重复参数：${name}`);
    if (!raw || raw.startsWith('--') || !raw.trim()) throw new Error(`缺少参数 ${name} 或参数不能为空`);
    values[name] = raw.trim();
  }
  return values;
}

function required(values: Record<OptionName, string | undefined>, name: OptionName): string {
  const value = values[name];
  if (!value) throw new Error(`缺少参数 ${name} 或参数不能为空`);
  return value;
}

function normalizeEmail(raw: string): string {
  const email = raw.trim().toLowerCase();
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('邮箱格式无效');
  }
  return email;
}

async function findUserByEmail(client: AdminClient, email: string) {
  for (let page = 1; ; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const matches = data.users.filter((user) => user.email?.trim().toLowerCase() === email);
    if (matches.length > 1) throw new Error('邮箱对应多个用户，无法安全操作');
    if (matches.length === 1) return matches[0];
    if (data.users.length < 1000) throw new Error(`未找到用户：${email}`);
  }
}

export async function runManagePilotAccessCli(
  args: string[],
  dependencies: ManagePilotAccessCliDependencies = {},
): Promise<number> {
  const [command, ...rest] = args;
  if (!['status', 'grant', 'revoke'].includes(command)) throw new Error(`未知操作：${command ?? '(空)'}`);

  const allowed: readonly OptionName[] = command === 'status'
    ? ['--email']
    : command === 'grant'
      ? ['--email', '--institution', '--granted-by']
      : ['--email', '--granted-by'];
  const options = parseOptions(rest, allowed);
  const email = normalizeEmail(required(options, '--email'));
  const institution = command === 'grant' ? required(options, '--institution') : undefined;
  const operator = command === 'status' ? undefined : required(options, '--granted-by');

  const log = dependencies.log ?? console.log;
  const createClient = dependencies.createClient ?? (() => {
    loadProjectEnv();
    return createSupabaseAdminClient();
  });
  const client = createClient();
  const user = await findUserByEmail(client, email);

  if (command === 'status') {
    const { data, error } = await client.from('pilot_access_grants')
      .select('status,institution_name,revoked_at')
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (data?.status === 'active') {
      log(`已授权：${email}；状态：active；机构：${data.institution_name}`);
    } else if (data) {
      log(`未授权：${email}；状态：${data.status}；撤销时间：${data.revoked_at}`);
    } else {
      log(`未授权：${email}；无白名单记录`);
    }
    return 0;
  }

  if (command === 'grant') {
    const { error } = await client.from('pilot_access_grants').upsert({
      user_id: user.id,
      institution_name: institution!,
      status: 'active',
      granted_by: operator!,
      revoked_at: null,
    }, { onConflict: 'user_id' });
    if (error) throw error;
    log(`已授予：${email}；机构：${institution}`);
    return 0;
  }

  const now = dependencies.now ?? (() => new Date());
  const { data, error } = await client.from('pilot_access_grants')
    .update({ status: 'revoked', granted_by: operator!, revoked_at: now().toISOString() })
    .eq('user_id', user.id)
    .select('user_id')
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`用户没有白名单记录，无法撤销：${email}`);
  log(`已撤销：${email}`);
  return 0;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  runManagePilotAccessCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`白名单管理失败：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
