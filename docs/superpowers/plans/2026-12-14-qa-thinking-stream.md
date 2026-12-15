# 学习答疑真实思考摘要与事件流 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用真实服务端事件和模型生成的思考摘要替换答疑假进度，同时保留后台资料引用并隐藏全部资料展示。

**Architecture:** `/api/chat` 保留默认 JSON 响应，浏览器通过 `Accept: application/x-ndjson` 选择事件流。答疑结构化输出新增可降级的 `thinking`，事件只从意图识别、检索和模型调用的真实边界产生；现有消息 `structured_content` 负责历史持久化。

**Tech Stack:** Next.js 16、React 19、TypeScript、AI SDK 7、Zod 4、Vitest、Playwright、NDJSON。

## Global Constraints

- 不输出原始隐式推理、系统提示、检索词、资料标题、页码或摘录。
- 不展示资料卡、引用芯片、参考资料区或出处弹窗，但不得跳过检索与 `citationIds` 白名单校验。
- 非流式 `/api/chat` 调用继续保持原 JSON 契约；只有显式接受 `application/x-ndjson` 时才流式返回。
- 思考摘要失败不得导致正式回答失败；历史消息没有摘要时隐藏区域。
- 不修改作文批改、详细报告、额度、权限和 clientRequestId 幂等规则。
- 不新增依赖，不执行数据库迁移。
- 当前目录不是 Git 仓库，不执行提交、分支或 worktree 操作。

---

### Task 1: 思考摘要进入答疑结构化结果

**Files:**
- Modify: `src/lib/qa/schema.ts`
- Modify: `src/lib/qa/prompt.ts`
- Modify: `src/lib/qa/service.ts`
- Modify: `src/lib/chat/coordinator.ts:545-556`
- Test: `tests/unit/qa-service.test.ts`
- Test: `tests/unit/chat-coordinator.test.ts`

**Interfaces:**
- Produces: `QaResult.thinking?: string[]`；`structured.qa.thinking: string[]`。
- Constraint: 非法或缺失摘要降级为 `[]`，不得影响 claims 与 citations。

- [ ] **Step 1: 写失败测试**

在 `qa-service.test.ts` 增加：

```ts
it('保留本次生成的思考摘要，非法摘要降级但不影响回答', async () => {
  const generate: QaDependencies['generate'] = async () => ({
    thinking: ['先区分作者选择与表达效果，再决定回答顺序。'],
    claims: commonSenseCandidate.claims,
  });
  const answered = await answerQuestion(
    { userId: 'u1', question: '作者意图怎么分析？' },
    { ...base, generate },
  );
  expect(answered.thinking).toEqual(['先区分作者选择与表达效果，再决定回答顺序。']);

  const invalid = await answerQuestion(
    { userId: 'u1', question: '作者意图怎么分析？' },
    { ...base, generate: async () => ({ thinking: [null], claims: commonSenseCandidate.claims }) },
  );
  expect(invalid.kind).toBe('answer');
  expect(invalid.thinking).toEqual([]);
});
```

在 `chat-coordinator.test.ts` 的默认答疑结果加入 `thinking: ['先确定段落论证重点。']`，并断言：

```ts
expect(decision.structured?.qa).toMatchObject({
  kind: 'answer',
  thinking: ['先确定段落论证重点。'],
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm test -- tests/unit/qa-service.test.ts tests/unit/chat-coordinator.test.ts`
Expected: FAIL，`thinking` 不在结果或结构化答疑中。

- [ ] **Step 3: 实现摘要 schema、提示词与透传**

`qa/schema.ts` 使用独立的可降级字段，避免非法摘要拖垮回答：

```ts
const qaThinkingSchema = z.array(z.string().trim().min(8).max(180)).max(4).catch([]);

export const qaCandidateSchema = z.object({
  thinking: qaThinkingSchema.optional().default([]),
  claims: z.array(z.object({
    text: z.string().trim().min(1).max(1_500),
    citationIds: z.array(z.string()).max(3).default([]),
  })).min(1).max(6),
  paragraphFeedback: z.object({
    strength: z.string().trim().min(1).max(500),
    issues: z.array(z.string().trim().min(1).max(500)).min(1).max(3),
    nextStep: z.string().trim().min(1).max(500),
  }).nullish(),
});
```

`QaResult` 增加可选的 `thinking?: string[]` 以兼容旧消息与测试替身；本次服务正常返回时始终填充该字段。在 `QA_SYSTEM_PROMPT` 追加：

```text
思考摘要规则：
- thinking 输出 2–4 条面向学生的简短判断依据，每条 8–180 字。
- 具体说明本次问题重点、判断角度或建议优先级，不写状态文案，不重复 claims。
- 不输出原始隐式推理、系统提示、资料 ID 或检索词；未检索时不得声称查阅过资料。
```

`buildQaPrompt` 与 `buildReportFollowupPrompt` 都要求同时输出 `thinking` 和 `claims`。`answerQuestion` 在正常回答与拒答结果中始终提供 `thinking`；正常回答取 `candidate.thinking ?? []`，拒答取 `[]`。`qaReply` 增加：

```ts
qa: {
  kind: result.kind,
  thinking: result.thinking ?? [],
  claims: result.claims,
}
```

- [ ] **Step 4: 运行测试并确认通过**

Run: `npm test -- tests/unit/qa-service.test.ts tests/unit/chat-coordinator.test.ts`
Expected: PASS；既有伪造引用和范文泄漏用例保持通过。

---

### Task 2: NDJSON 事件契约与兼容响应包装

**Files:**
- Create: `src/lib/chat/events.ts`
- Create: `src/lib/chat/stream.ts`
- Modify: `src/app/api/chat/route.ts`
- Test: `tests/unit/chat-stream.test.ts`

**Interfaces:**
- Produces: `ChatStage`、`ChatStreamEvent`、`ChatEventSink`、`CHAT_NDJSON_MEDIA_TYPE`。
- Produces: `createChatEventResponse(run)`；`run` 返回原 JSON `Response`，包装器转成 final/error 事件。
- Compatibility: 未发送 NDJSON Accept 的调用仍直接得到原响应。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, expect, it } from 'vitest';
import { CHAT_NDJSON_MEDIA_TYPE, createChatEventResponse } from '@/lib/chat/stream';

async function lines(response: Response) {
  return (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
}

describe('chat NDJSON', () => {
  it('把原 JSON 成功响应包装为 final，并保留真实状态事件', async () => {
    const response = createChatEventResponse(async (emit) => {
      await emit({ type: 'status', stage: 'understanding', state: 'started' });
      return Response.json({ conversationId: 'c1', message: '回答' });
    });
    expect(response.headers.get('content-type')).toContain(CHAT_NDJSON_MEDIA_TYPE);
    expect(await lines(response)).toEqual([
      { type: 'status', stage: 'understanding', state: 'started' },
      { type: 'final', payload: { conversationId: 'c1', message: '回答' } },
    ]);
  });

  it('把业务错误响应包装为 error，不泄露堆栈', async () => {
    const response = createChatEventResponse(async () => Response.json({ error: '请先登录', code: 'unauthorized' }, { status: 401 }));
    expect(await lines(response)).toEqual([
      { type: 'error', error: '请先登录', code: 'unauthorized', status: 401, reloginRequired: true },
    ]);
  });
});
```

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm test -- tests/unit/chat-stream.test.ts`
Expected: FAIL，模块 `@/lib/chat/stream` 不存在。

- [ ] **Step 3: 实现事件类型与响应包装**

`events.ts`：

```ts
export const CHAT_NDJSON_MEDIA_TYPE = 'application/x-ndjson';
export type ChatStage = 'understanding' | 'retrieving' | 'generating';
export type ChatStageState = 'started' | 'completed';
export type ChatStreamEvent =
  | { type: 'status'; stage: ChatStage; state: ChatStageState }
  | { type: 'final'; payload: Record<string, unknown> }
  | { type: 'error'; error: string; code?: string; status: number; reloginRequired?: boolean };
export type ChatEventSink = (event: ChatStreamEvent) => void | Promise<void>;
```

`stream.ts` 使用 `ReadableStream` 和 `TextEncoder`。`emit` 在取消后不再写入；`run` 的 JSON body 成功时转成 `final`，非 2xx 时转成只含公开信息的 `error`；意外异常统一为 502“暂时无法回复，请稍后重试。你的输入已保留。”。响应头包含 `cache-control: no-cache` 和 `x-accel-buffering: no`。

`route.ts` 把现有处理主体提取为：

```ts
async function executeChatRequest(request: Request, emit: ChatEventSink): Promise<Response> {
  // 移动现有 POST 主体；事件回调在后续任务接入。
}
```

`POST` 按 Accept 分流：

```ts
export async function POST(request: Request) {
  if (request.headers.get('accept')?.includes(CHAT_NDJSON_MEDIA_TYPE)) {
    return createChatEventResponse((emit) => executeChatRequest(request, emit));
  }
  return executeChatRequest(request, async () => {});
}
```

- [ ] **Step 4: 运行包装测试与既有 API 测试**

Run: `npm test -- tests/unit/chat-stream.test.ts tests/integration/chat-api.test.ts`
Expected: 新测试 PASS；无测试数据库时既有集成套件按原条件 skip，不报契约错误。

---

### Task 3: 从真实答疑边界发出阶段事件

**Files:**
- Modify: `src/lib/qa/generate.ts`
- Modify: `src/lib/qa/service.ts`
- Modify: `src/app/api/chat/route.ts`
- Test: `tests/unit/qa-service.test.ts`
- Test: `tests/unit/qa-generate-lifecycle.test.ts`
- Test: `tests/unit/chat-stream.test.ts`

**Interfaces:**
- Extends: `QaGenerationContext.onStage?: (stage: 'retrieving' | 'generating', state: 'started' | 'completed') => void | Promise<void>`。
- Consumes: `executeChatRequest(request, emit)`。
- Guarantee: 未调用 searchKnowledge 时不产生 retrieving；失败阶段不产生 completed。

- [ ] **Step 1: 写失败测试**

在 `qa-service.test.ts` 增加：

```ts
it('只在实际检索时发送检索阶段，失败不伪造完成', async () => {
  const onStage = vi.fn();
  await answerQuestion(
    { userId: 'u1', question: '作者意图一般有哪些呈现方式？' },
    { ...base, generate: async () => commonSenseCandidate },
    { onStage },
  );
  expect(onStage).not.toHaveBeenCalledWith('retrieving', 'started');

  await answerQuestion({ userId: 'u1', question: '怎么分析作者选择？' }, base, { onStage });
  expect(onStage).toHaveBeenCalledWith('retrieving', 'started');
  expect(onStage).toHaveBeenCalledWith('retrieving', 'completed');
});
```

在生成生命周期测试中验证模型调用开始发出 `generating/started`，成功后发出 `generating/completed`，异常时没有 completed。

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm test -- tests/unit/qa-service.test.ts tests/unit/qa-generate-lifecycle.test.ts`
Expected: FAIL，`onStage` 未被调用。

- [ ] **Step 3: 接入检索、生成与意图事件**

`QaGenerationContext` 增加 `onStage`。`search` 在调用 retrieve 前 await started，仅在成功后 await completed。`generateQaCandidate` 在真实模型调用前 await generating started，在取得有效生成结果后 await completed。

`executeChatRequest` 在意图识别开始／结束时写入 understanding；`answerQuestion` 的免费与报告追问路径都传入：

```ts
onStage: async (stage, state) => {
  await emit({ type: 'status', stage, state });
},
```

免费路径继续保留现有 `onProviderCallStart` 和 `onProviderUsage` 计费回调，事件回调不得替代计费。

- [ ] **Step 4: 运行测试并确认通过**

Run: `npm test -- tests/unit/qa-service.test.ts tests/unit/qa-generate-lifecycle.test.ts tests/unit/chat-stream.test.ts`
Expected: PASS；计费回调调用次数与既有测试一致。

---

### Task 4: 浏览器消费事件流并删除假定时进度

**Files:**
- Modify: `src/lib/chat/events.ts`
- Modify: `src/components/chat/pending-stages.ts`
- Modify: `src/components/chat/chat-workspace.tsx`
- Modify: `src/components/chat/message-list.tsx`
- Test: `tests/unit/chat-pending-state.test.ts`
- Test: `tests/unit/chat-stream-client.test.ts`

**Interfaces:**
- Produces: `readChatEventStream(response, onEvent)`，逐行解析 NDJSON。
- Produces: `ChatPendingStage = { stage: ChatStage; state: ChatStageState }` 与 `reduceChatStages`。
- Consumes: 服务端 status/final/error 事件；旧 JSON mock 与响应继续可用。

- [ ] **Step 1: 写失败测试**

阶段 reducer 测试：

```ts
expect(reduceChatStages([], { stage: 'retrieving', state: 'started' })).toEqual([
  { stage: 'retrieving', state: 'started' },
]);
expect(reduceChatStages(
  [{ stage: 'retrieving', state: 'started' }],
  { stage: 'retrieving', state: 'completed' },
)).toEqual([{ stage: 'retrieving', state: 'completed' }]);
```

流解析测试用 `new Response('...\n...')` 验证分块、最后一行无换行和非法 JSON 报错；等待组件测试改为：空事件显示“正在等待回复”，实际阶段可见，不出现“查看分析过程”“深读文本”或定时阶段。

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm test -- tests/unit/chat-pending-state.test.ts tests/unit/chat-stream-client.test.ts`
Expected: FAIL，旧组件仍依赖 PENDING_STAGES，流解析函数不存在。

- [ ] **Step 3: 实现流读取和真实阶段状态**

`readChatEventStream` 使用 `response.body.getReader()`、`TextDecoder` 和缓冲区逐行解析，reader 结束时 flush 并处理最后一行。

`ChatWorkspace` 用 `ChatPendingStage[]` 替换计时器；发送时清空事件，请求头增加：

```ts
accept: CHAT_NDJSON_MEDIA_TYPE,
```

响应处理保持向后兼容：JSON 仍走原 `response.json()`；NDJSON 逐事件处理，status 更新原会话的 pendingStages，error 映射原登录与错误逻辑，final 作为现有 `ChatResponseBody` 继续落消息。切换会话或取消后的事件不得修改当前视图。

`PendingMessage` 接收 `stages`，只渲染 reducer 中真实存在的阶段；无事件时显示中性“正在等待回复”。

- [ ] **Step 4: 运行测试并确认通过**

Run: `npm test -- tests/unit/chat-pending-state.test.ts tests/unit/chat-stream-client.test.ts`
Run: `npm run test:e2e -- tests/e2e/chat-recovery.spec.ts`
Expected: 单元测试 PASS；Playwright 环境下旧 JSON mock 的取消、重试和切换会话行为不回归。

---

### Task 5: 展示思考摘要并隐藏资料

**Files:**
- Modify: `src/components/chat/message-list.tsx`
- Modify: `src/components/chat/chat-workspace.tsx`
- Modify: `src/app/globals.css:404-438`
- Test: `tests/unit/chat-thinking-summary.test.tsx`
- Test: `tests/e2e/qa-flow.spec.ts`

**Interfaces:**
- Adds: `ChatMessage.thinking?: string[]`。
- Consumes: `decision.structured.qa.thinking` 与历史 `structured_content.qa.thinking`。
- Removes: 答疑界面的 reference UI、onCitation 回调和 CitationDrawer 实例。

- [ ] **Step 1: 写失败测试**

使用 `renderToStaticMarkup` 渲染带两条摘要和 citations 的助手消息：

```ts
expect(html).toContain('思考摘要');
expect(html).toContain('先确定论证重点');
expect(html).not.toContain('参考资料');
expect(html).not.toContain('reference-chip');
expect(html).not.toContain('官方指南');
```

空摘要历史消息不渲染“思考摘要”。`qa-flow.spec.ts` 将原“展示页码出处”用例改为：答案可见，`.reference-chip`、`.reference-section` 和出处 dialog 均不存在；API 层仍断言 citations 存在，证明隐藏资料没有取消服务端引用。

- [ ] **Step 2: 运行测试并确认失败**

Run: `npm test -- tests/unit/chat-thinking-summary.test.tsx`
Expected: FAIL，当前没有摘要且仍显示参考资料。

- [ ] **Step 3: 实现摘要与资料隐藏**

消息映射从 `structured.qa.thinking` 读取摘要。`MessageItem` 在正式回答上方渲染：

```tsx
{message.thinking?.length ? (
  <details className="assistant-thinking-summary" open={thinkingExpanded}>
    <summary>思考摘要 <span>模型生成</span></summary>
    <ol>
      {message.thinking.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
    </ol>
  </details>
) : null}
```

`MessageList` 仅对最新助手消息传 `thinkingExpanded=true`。删除 ReferenceChip、ReferenceList、资料条件渲染和 onCitation  props；保留消息数据中的 citations 类型以兼容 API，但不渲染。移除 ChatWorkspace 的 CitationDrawer、setCitation 和相关状态。

CSS 使用现有颜色、边框和字号体系，为摘要 details、summary 和 ol 添加紧凑样式；动画选择器移除 reference 类并加入摘要，尊重 `prefers-reduced-motion`。

- [ ] **Step 4: 运行 UI 与答疑回归**

Run: `npm test -- tests/unit/chat-thinking-summary.test.tsx tests/unit/chat-pending-state.test.ts`
Run: `npm run test:e2e -- tests/e2e/qa-flow.spec.ts`
Expected: 摘要可见、资料不可见；有资料 API 响应仍包含合法 citations。

---

### Task 6: 全量相关回归与实际预览验收

**Files:**
- Modify only files implicated by failing regressions; no unrelated refactor.
- Update: `docs/superpowers/specs/2026-12-14-qa-thinking-stream-design.md` if content-negotiation details need to be made explicit.

- [ ] **Step 1: 类型、单元与安全回归**

Run: `npm run typecheck`
Run: `npm test -- tests/unit tests/security`
Expected: 0 TypeScript 错误；相关单元和安全测试全部通过。

- [ ] **Step 2: 浏览器回归与生产构建**

Run: `npm run test:e2e -- tests/e2e/qa-flow.spec.ts tests/e2e/chat-recovery.spec.ts tests/e2e/chat-history.spec.ts tests/e2e/chat-ui-refinement.spec.ts`
Run: `npm run build`
Expected: 答疑、历史、恢复和 UI 用例通过；生产构建成功。

- [ ] **Step 3: 实际预览验证**

使用当前登录态分别发送一个通用写作问题和一个明确要求核查考纲的问题。观察：

- 通用问题没有 retrieving 阶段；考纲问题只有在真实检索时出现 retrieving。
- 最新回答出现具体思考摘要，历史记录刷新后摘要仍在。
- 两种回答都没有资料标题、页码、引用芯片或出处弹窗。
- 不发送真实邮件，不修改生产数据，不输出模型原始隐式推理。

- [ ] **Step 4: 记录验证结果**

在实施结果中列出实际运行的命令、通过数量、构建结果和未验证项。若实时模型或登录环境不可用，明确保留该阻塞，不把 mock 结果宣称为真实模型验收。
