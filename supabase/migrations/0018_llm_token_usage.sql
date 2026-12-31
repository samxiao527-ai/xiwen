-- DeepSeek Token 用量记账：每次真实的模型调用成功后记一行，按登录账号归属。
-- 只用于只读用量看板，不参与 free QA 预留、扣次、计费或拦截；随 auth 用户级联删除。
create table public.llm_token_usage_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_call_id uuid not null unique,
  provider text not null default 'deepseek' check (provider = 'deepseek'),
  model_id text not null check (length(model_id) between 1 and 200),
  feature text not null check (feature in (
    'grading',
    'essay_analysis',
    'qa',
    'report_followup',
    'report_reflection',
    'chat_intent',
    'quick_review',
    'ocr',
    'guiding_question'
  )),
  input_tokens integer not null check (input_tokens >= 0),
  cache_hit_tokens integer not null default 0 check (cache_hit_tokens >= 0),
  cache_miss_tokens integer not null default 0 check (cache_miss_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  reasoning_tokens integer not null default 0 check (reasoning_tokens >= 0),
  total_tokens integer not null check (total_tokens >= 0 and total_tokens = input_tokens + output_tokens),
  created_at timestamptz not null default now(),
  check (cache_hit_tokens + cache_miss_tokens = input_tokens)
);

create index llm_token_usage_events_user_created on public.llm_token_usage_events (user_id, created_at desc);
create index llm_token_usage_events_created on public.llm_token_usage_events (created_at desc);

-- 浏览器角色没有任何读写权限；仅服务端服务角色可写，DSH 只读看板使用单独的只读访问配置。
alter table public.llm_token_usage_events enable row level security;
revoke all on table public.llm_token_usage_events from public, anon, authenticated;
grant select, insert on table public.llm_token_usage_events to service_role;
