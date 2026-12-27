-- 作文材料原件：保存用户上传的引导题 / 被分析原文 / 所答题目文档。
-- 报告与修改稿通过 GradingInput 中的 materialRef 引用原件，由服务端校验本人所有权后转发查看。
create table public.essay_materials (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  mime_type text not null,
  byte_size integer not null check (byte_size > 0),
  storage_path text not null unique,
  created_at timestamptz not null default now()
);

create index essay_materials_user on public.essay_materials (user_id, created_at desc);

-- 只允许服务角色在鉴权路由中读写；浏览器角色无直接权限。
alter table public.essay_materials enable row level security;
revoke all on table public.essay_materials from anon, authenticated;

-- 私有存储桶：原件不公开，防止仅凭 URL 或猜测 ID 读取他人材料。
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'essay-materials',
  'essay-materials',
  false,
  5242880,
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain',
    'text/markdown',
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp'
  ]
)
on conflict (id) do nothing;
