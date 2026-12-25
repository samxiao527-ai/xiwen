# 析文 · IB 中文 A AI Tutor

基于 Next.js、Supabase/pgvector、DeepSeek（对话模型）和硅基流动 BAAI/bge-m3（embedding）的 Paper 1 / Paper 2 批改与带出处答疑。当前只激活“语言 A：语言与文学（2021 考纲）”。对话模型与 embedding 均可在 `.env.example` 所示的环境变量下切换 provider。

## 首发范围

首发仅覆盖 IB 中文 A「语言与文学」2021 考纲的 Paper 1 / Paper 2（SL / HL）。商品口径冻结为单篇 99 元、90 天 8 篇 699 元。支付、权益和配额功能的开发实现已完成（迁移 0009–0011：免费答疑额度、订单与退款、权益账本与扣次/失败返还/幂等，均有实现与测试），但真实商户 1 分测试单（C2.5）与生产支付配置（BILLING_PROVIDER）尚未完成，因此对外仍不得写成已可购买、已拥有权益或配额已生效。免费答疑、付费报告、扣次与失败返还规则，以及教师后台、原生 App、自动续费等非目标，统一见 [首发范围 v1](docs/product/launch-scope-v1.md)。新增需求须另立 P1，不插入本次上线。

## 本地运行

1. 安装 Node.js 24 LTS 和 Docker，执行 `npm install`、`npx supabase start`。
2. 从 `npx supabase status` 取得本地 URL/keys，通过环境变量设置 `NEXT_PUBLIC_SUPABASE_URL`、`NEXT_PUBLIC_SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 与 `NEXT_PUBLIC_SITE_URL`（可参考 `.env.example`）。不要把 service key 放入客户端或提交到仓库。未配置 Supabase 变量时首屏会显示落地页与配置提示，而不是报错。
3. 执行 `npx supabase db reset`。
4. 将两份来源 PDF 的 OCR JSON 放入 `knowledge/private/official-guide-ocr.json` 和 `knowledge/private/paper1-guide-ocr.json`，运行 `npm run knowledge:import -- --skip-embeddings` 做文本验证。真实检索需设置 `SILICONFLOW_API_KEY`（硅基流动，国内站实名后 `BAAI/bge-m3` 有免费额度）后运行 `npm run knowledge:import` 生成 embedding。
5. `npm run dev`，打开 `http://localhost:3000`。首次使用通过邮箱 magic link 登录。

本工作区若没有系统 Node，可使用 `.tools/node/bin` 中的独立工具链，并先执行 `export PATH="$PWD/.tools/node/bin:$PATH"`。

## 验证

- `npm run knowledge:verify`：逐分检查官方评分细则覆盖。
- `npm run verify:offline`：离线验收（lint + typecheck + unit），不访问网络、Supabase 或真实模型，可随时运行。
- `npm run verify:online`：在线验收（本地 Supabase integration + security、e2e、`acceptance:live`），需要本地 Supabase 与真实 `DEEPSEEK_API_KEY`。
- `npm run verify`：已停用——只提示“请分别运行 verify:offline / verify:online”并以非零退出，防止把离线与在线结果混成一条“全绿”。
- `npm test`：全量 vitest（unit + integration + security）；`npm run test:unit` / `test:integration` / `test:security` 按组运行。
- `npx playwright install chromium && npm run test:e2e`：登录、上传、报告、答疑和移动端流程；可用 `E2E_SUPABASE_*` / `TEST_GRADING_MODEL` 覆盖测试环境（见 `.env.example`）。
- `npm run build`：生产构建。
- `npm run acceptance:live`：真实模型 20 次评分、考纲问答、50 次诱导与跨作文分析；需要真实 API key 与已生成 embedding 的知识库。

### 离线/在线验收口径

- 离线与在线结果严格分离：`verify:offline` 只产出离线结果；`verify:online` 中 `acceptance:live` 的在线结果只写入 `docs/acceptance/sprint-0-live-<date>.json`，离线检查（lint/typecheck/unit）绝不进入该文件。
- `acceptance:live` 没有真实 `DEEPSEEK_API_KEY`（含空值或占位符）时输出 `BLOCKED` 并以 exit 1 结束；mocked 测试不能替代真实模型验收，任何情况下不得把 mock 或离线结果宣称为真实模型验收。
- e2e 与验收默认沿用 `.env.local`；如需与生产环境隔离，显式设置 `E2E_SUPABASE_URL` / `E2E_SUPABASE_ANON_KEY` / `E2E_SUPABASE_SERVICE_ROLE_KEY` / `TEST_GRADING_MODEL`（仅当变量存在时才覆盖，见 `.env.example`）。
- 真实验收仍需 10 篇中文 A 旧作文人工复核。没有真实 API key、真实作文或人工复核时，不应宣称七项上线验收全部通过。公开部署前还需复核目标届别考纲与资料版权，并单独确认 Vercel/Supabase 生产资源。
