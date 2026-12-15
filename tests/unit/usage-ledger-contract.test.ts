import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(new URL('../../supabase/migrations/0009_usage_limits.sql', import.meta.url), 'utf8');

function body(name: string, next: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  const end = sql.indexOf(`create or replace function public.${next}(`, start);
  return sql.slice(start, end);
}

describe('免费答疑账务 SQL 不变量', () => {
  it('reservation 持久化原始预留及预算日期，结算不接收现时配置', () => {
    expect(sql).toMatch(/reserved_cost_cny numeric\(12, 6\) not null/);
    expect(sql).toMatch(/reserved_calls integer not null/);
    expect(sql).toMatch(/budget_date date not null/);
    const commit = body('commit_free_qa_usage', 'release_free_qa_reservation');
    const release = body('release_free_qa_reservation', 'begin_usage_call');
    expect(commit).not.toContain('p_max_cost_cny');
    expect(commit).not.toContain('p_input_tokens');
    expect(commit).not.toContain('p_cost_cny');
    expect(release).not.toContain('p_max_cost_cny');
    expect(release).not.toContain('p_reserved_calls');
  });

  it.each([
    ['commit_free_qa_usage', 'release_free_qa_reservation'],
    ['release_free_qa_reservation', 'begin_usage_call'],
    ['begin_usage_call', 'record_usage_cost'],
    ['record_usage_cost', 'recover_expired_usage'],
    ['recover_expired_usage', 'check_api_rate_limit'],
  ])('%s 按预算、用户计数器、reservation 加锁', (name, next) => {
    const fn = body(name, next);
    const budget = fn.indexOf('for update', fn.indexOf('global_daily_budget'));
    const counter = fn.indexOf('for update', fn.indexOf('usage_counters'));
    const reservation = fn.indexOf('select * into v from public.usage_reservations');
    expect(budget).toBeGreaterThanOrEqual(0);
    expect(counter).toBeGreaterThan(budget);
    expect(reservation).toBeGreaterThan(counter);
  });

  it('reserve 回收该用户所有到期 attempt，而非只回收当前 requestId', () => {
    const reserve = body('reserve_free_qa', 'commit_free_qa_usage');
    expect(reserve).toContain('r.expires_at <= now()');
    expect(reserve).not.toContain('if found and v_existing.status = \'reserved\' and v_existing.expires_at <= now()');
    expect(reserve).toContain('lease_expired');
  });

  it('独立全局恢复有界扫描非活跃用户的过期预留', () => {
    const recover = body('recover_expired_usage', 'check_api_rate_limit');
    expect(recover).toContain('p_batch_size integer');
    expect(recover).toMatch(/limit\s+p_batch_size/i);
    expect(recover).not.toContain('r.user_id = p_user_id');
    expect(recover).toContain('lease_expired');
  });

  it('begin 在执行前消费一个 slot，settle 不再重复消费', () => {
    const begin = body('begin_usage_call', 'record_usage_cost');
    const record = body('record_usage_cost', 'recover_expired_usage');
    expect(begin).toContain('reserved_calls = reserved_calls - 1');
    expect(begin).toContain('settled_calls = settled_calls + 1');
    expect(begin).toContain('v_provider_calls >= v.reserved_calls');
    expect(begin).toContain("'pending'");
    expect(record).not.toContain('reserved_calls = reserved_calls - 1');
    expect(record).toContain("call_status = 'settled'");
  });

  it('完全重复事件在 active 校验前安全幂等，新事件仍校验 attempt', () => {
    const record = body('record_usage_cost', 'recover_expired_usage');
    const duplicate = record.indexOf('v_duplicate.id is not null');
    const active = record.indexOf("v.status <> 'reserved'");
    expect(duplicate).toBeGreaterThanOrEqual(0);
    expect(active).toBeGreaterThan(duplicate);
    expect(record).toContain('v_duplicate.user_id <> p_user_id');
    expect(record).toContain('v_duplicate.attempt_token is distinct from p_attempt_token');
  });

  it('commit 只保存状态和快照，不重复入账最后一次模型费用', () => {
    const commit = body('commit_free_qa_usage', 'release_free_qa_reservation');
    expect(commit).not.toContain('settled_cost_cny = settled_cost_cny +');
    expect(commit).not.toContain('unknown_calls = unknown_calls +');
    expect(commit).toContain('result = p_result');
  });
});
