import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { runManagePilotAccessCli } from '../../scripts/manage-pilot-access';

const execFileAsync = promisify(execFile);
const projectRoot = fileURLToPath(new URL('../..', import.meta.url));
const userId = '11111111-1111-4111-8111-111111111111';
const email = 'student@example.test';

function fakeAdmin(users: Array<{ id: string; email?: string }> = [{ id: userId, email }]) {
  const listUsers = vi.fn().mockResolvedValue({ data: { users }, error: null });
  const from = vi.fn();
  const client = { auth: { admin: { listUsers } }, from };
  return { client, listUsers, from };
}

function dependencies(client: unknown, log = vi.fn(), now = () => new Date('2026-12-22T01:02:03.000Z')) {
  return { createClient: () => client as never, log, now };
}

describe('管理脚本参数校验', () => {
  it.each([
    ['未知操作', ['delete', '--email', email]],
    ['缺少邮箱', ['status']],
    ['非法邮箱', ['status', '--email', 'not-an-email']],
    ['空白邮箱', ['status', '--email', '   ']],
    ['缺少机构', ['grant', '--email', email, '--granted-by', 'operator']],
    ['空白机构', ['grant', '--email', email, '--institution', ' ', '--granted-by', 'operator']],
    ['缺少操作人', ['grant', '--email', email, '--institution', '试点学校']],
    ['空白操作人', ['revoke', '--email', email, '--granted-by', ' ']],
  ])('%s 时失败且不连接数据库', async (_label, args) => {
    const createClient = vi.fn();
    await expect(runManagePilotAccessCli(args, { createClient, log: vi.fn() })).rejects.toThrow();
    expect(createClient).not.toHaveBeenCalled();
  });

  it('直接执行非法操作时进程非零退出', async () => {
    const result = await execFileAsync(process.execPath, [
      'node_modules/tsx/dist/cli.mjs', '--conditions=react-server', 'scripts/manage-pilot-access.ts', 'unknown',
    ], { cwd: projectRoot }).then(() => null).catch((error: unknown) => error);
    expect(result).toMatchObject({ code: 1 });
    expect((result as { stderr: string }).stderr).toContain('未知操作');
  });
});

describe('管理脚本状态查询', () => {
  it('有效授权显示机构和 active 状态', async () => {
    const admin = fakeAdmin();
    const maybeSingle = vi.fn().mockResolvedValue({
      data: { status: 'active', institution_name: '试点学校', revoked_at: null }, error: null,
    });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    const select = vi.fn().mockReturnValue({ eq });
    admin.from.mockReturnValue({ select });
    const log = vi.fn();

    await expect(runManagePilotAccessCli(['status', '--email', email], dependencies(admin.client, log)))
      .resolves.toBe(0);
    expect(select).toHaveBeenCalledWith('status,institution_name,revoked_at');
    expect(eq).toHaveBeenCalledWith('user_id', userId);
    expect(log.mock.calls.flat().join('\n')).toContain('active');
    expect(log.mock.calls.flat().join('\n')).toContain('试点学校');
  });

  it('无记录和已撤销都明确显示未授权', async () => {
    for (const data of [null, { status: 'revoked', institution_name: '试点学校', revoked_at: '2026-12-22T00:00:00Z' }]) {
      const admin = fakeAdmin();
      const maybeSingle = vi.fn().mockResolvedValue({ data, error: null });
      admin.from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
      const log = vi.fn();
      await expect(runManagePilotAccessCli(['status', '--email', email], dependencies(admin.client, log)))
        .resolves.toBe(0);
      expect(log.mock.calls.flat().join('\n')).toContain('未授权');
    }
  });
});

describe('管理脚本授予与撤销', () => {
  it('grant 按大小写不敏感邮箱定位用户并唯一 upsert，重授清空撤销时间', async () => {
    const admin = fakeAdmin([{ id: 'other', email: 'other@example.test' }, { id: userId, email }]);
    const upsert = vi.fn().mockResolvedValue({ error: null });
    admin.from.mockReturnValue({ upsert });
    const log = vi.fn();

    await expect(runManagePilotAccessCli([
      'grant', '--email', '  STUDENT@example.test  ', '--institution', '  试点学校  ', '--granted-by', '  operator  ',
    ], dependencies(admin.client, log))).resolves.toBe(0);

    expect(admin.from).toHaveBeenCalledWith('pilot_access_grants');
    expect(upsert).toHaveBeenCalledWith({
      user_id: userId,
      institution_name: '试点学校',
      status: 'active',
      granted_by: 'operator',
      revoked_at: null,
    }, { onConflict: 'user_id' });
    expect(log.mock.calls.flat().join('\n')).toContain('已授予');
  });

  it('revoke 写入操作人和撤销时间', async () => {
    const admin = fakeAdmin();
    const maybeSingle = vi.fn().mockResolvedValue({ data: { user_id: userId }, error: null });
    const select = vi.fn().mockReturnValue({ maybeSingle });
    const eq = vi.fn().mockReturnValue({ select });
    const update = vi.fn().mockReturnValue({ eq });
    admin.from.mockReturnValue({ update });

    await expect(runManagePilotAccessCli([
      'revoke', '--email', email, '--granted-by', 'operator',
    ], dependencies(admin.client))).resolves.toBe(0);

    expect(update).toHaveBeenCalledWith({
      status: 'revoked', granted_by: 'operator', revoked_at: '2026-12-22T01:02:03.000Z',
    });
    expect(eq).toHaveBeenCalledWith('user_id', userId);
  });

  it('撤销不存在的白名单记录时失败，不伪造成功', async () => {
    const admin = fakeAdmin();
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    admin.from.mockReturnValue({ update: () => ({ eq: () => ({ select: () => ({ maybeSingle }) }) }) });
    await expect(runManagePilotAccessCli([
      'revoke', '--email', email, '--granted-by', 'operator',
    ], dependencies(admin.client))).rejects.toThrow('没有白名单记录');
  });

  it('邮箱未注册时失败且不写表', async () => {
    const admin = fakeAdmin([]);
    await expect(runManagePilotAccessCli([
      'grant', '--email', email, '--institution', '试点学校', '--granted-by', 'operator',
    ], dependencies(admin.client))).rejects.toThrow('未找到用户');
    expect(admin.from).not.toHaveBeenCalled();
  });

  it('数据库写入失败时向上抛出且不输出成功', async () => {
    const admin = fakeAdmin();
    const failure = new Error('write failed');
    admin.from.mockReturnValue({ upsert: vi.fn().mockResolvedValue({ error: failure }) });
    const log = vi.fn();
    await expect(runManagePilotAccessCli([
      'grant', '--email', email, '--institution', '试点学校', '--granted-by', 'operator',
    ], dependencies(admin.client, log))).rejects.toBe(failure);
    expect(log).not.toHaveBeenCalled();
  });
});
