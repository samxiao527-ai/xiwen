# 析文收费上线 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有析文原型交付为可小范围真实收费的 IB 中文 A 写作提升产品：免费答疑、付费详细报告、报告内追问和改写记录。

**Architecture:** 保留 Next.js、Supabase 与现有批改/答疑链路，新增独立 billing、entitlement、usage 三个服务端边界。支付只通过服务端 Provider 适配器进入订单状态机；详细报告只通过权益账本解锁；所有权限同时落实到 Next.js API 与 Supabase RLS，前端只展示结果。

**Tech Stack:** Next.js 16、React 19、TypeScript、Supabase/Postgres/RLS、Vitest、Playwright、Vercel、现有 DeepSeek 与 pgvector 知识库。

## Global Constraints

- 首发仅支持 IB 中文 A「语言与文学」2021 考纲、Paper 1/Paper 2；不新增学科和教师后台。
- 商品仅为单篇 99 元、90 天 8 篇 699 元；不自动续费、不承诺提分、不代写。
- 免费答疑保留邮箱登录，初版每日 5 次、单问最多 1,000 字、最多 3 轮上下文，不支持整篇作文或附件。
- 免费答疑不得输出整篇 A–D 评分、全文逐段评语或完整修改计划。
- 成功生成一份新详细报告才核销一次；查看、导出和报告内追问不重复核销；失败报告自动返还。
- 支付回调、权益账本和任务执行全部幂等；任何跨用户访问、重复扣费、伪造原文/出处均阻断上线。
- 默认支付渠道为微信支付商户平台 API v3；商户未就绪时仅使用 FakePaymentProvider 测试，不得开放真实收费。
- 不默认把学生作文用于模型训练；公开案例必须单独匿名化授权。
- 保留用户未提交修改，不重置仓库，不主动 commit/push；每个任务以测试通过和检查点记录代替自动提交。
- 所有外部审核、支付商户、教师日程与备案等待不计入纯开发工期。

## 总体排期与依赖

| 迭代 | 子计划 | 预计有效工作日 | 前置条件 |
|---|---|---:|---|
| 1 | A. 范围冻结 | 1 天 | 无 |
| 1 | B. 免费答疑 | 3–4 天 | A |
| 2 | C. 支付、订单与退款 | 5–8 天 | A；生产前需商户资料 |
| 2 | D. 权益与付费报告 | 5–7 天 | C 的订单状态机 |
| 3 | E. 账号、隐私与条款 | 4–6 天 | D；法律文本可并行准备 |
| 3 | H. 上传、移动端与故障恢复 | 4–6 天 | D |
| 4 | I. 生产部署与运维 | 5–8 天 | B–E、H |
| 5 | F. 批改质量与真实用户验收 | 7–10 天及教师等待 | 候选版本冻结；20 名学生、30 篇作文、2 名教师 |
| 6 | G. 上线闸门与收费灰度 | 2–3 天 | 所有 P0 通过 |

---

## 子计划文档与当前状态

| 编号 | 独立文档 | 当前状态 |
|---|---|---|
| A | [范围冻结执行计划](prelaunch/a-scope.md) | 已完成 |
| B | [免费答疑执行计划](prelaunch/b-free-qa.md) | 代码审查通过，真实验收阻塞 |
| C | [支付、订单与退款执行计划](prelaunch/c-billing.md) | 代码完成，待商户真实测试单（C2.5） |
| D | [权益核销与付费报告执行计划](prelaunch/d-entitlements.md) | 已完成（审查通过，真实支付对接待 C） |
| E | [账号、隐私与条款执行计划](prelaunch/e-account-privacy.md) | 开发验证完成；知识版权依据待人工（转入 G） |
| F | [批改质量与真实用户验收执行计划](prelaunch/f-quality-acceptance.md) | 未开始 |
| G | [上线闸门与收费灰度执行计划](prelaunch/g-launch-gates.md) | 未开始 |
| H | [上传、移动端与故障恢复执行计划](prelaunch/h-upload-mobile-recovery.md) | 未开始 |
| I | [生产部署与运维执行计划](prelaunch/i-production-operations.md) | 未开始 |

## 执行顺序

A → B → C → D → E/H → I → F → G。

各子计划是唯一施工文档；本文件只维护全局约束、总体排期、导航和最终交付检查。

**并行冲刺安排：** [10 天剩余上线工作时间线](2026-12-07-parallel-development-timeline.md)。

---

## 最终交付检查

- [ ] A–I 九个子计划均有对应交付物和测试证据。
- [ ] 所有新增迁移在空库和现有试点库各验证一次，生产只执行增量迁移。
- [ ] `npm run lint`、`npm run typecheck`、`npm test`、`npm run build`、`npm run test:e2e` 全部通过。
- [ ] `npm run knowledge:verify`、`npm run knowledge:health`、`npm run acceptance:live` 全部通过，真实教师复核不再是 pending。
- [ ] 首批 10 笔单篇和 3 笔套餐订单可追溯、可对账、可退款，无错扣和重复权益。
- [ ] 未通过项只能限制对应能力灰度，不能用文案掩盖或降低一票否决标准。
