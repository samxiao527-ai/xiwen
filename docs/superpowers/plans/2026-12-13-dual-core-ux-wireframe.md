# 析文双核心 UX 线框 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 制作一个独立、可交互、可浏览器验证的桌面 UX 线框，展示对话、详细报告和右侧分类记录。

**Architecture:** 在 `prototypes/dual-core-ux/` 新建轻量 Vite 原型，不引用或修改现有产品代码。`state.js` 负责可测试的模式与上下文规则，`app.js` 负责渲染和事件，`styles.css` 负责响应式视觉。

**Tech Stack:** HTML、CSS、原生 JavaScript、Vite、Node.js 内置测试、Playwright 浏览器验证。

## Global Constraints

- 一级导航只有“对话”和“详细报告”。
- 默认进入对话，不出现学习首页或最近学习。
- 右侧记录随当前模式切换，对话与报告绝不混排。
- 报告页不内嵌聊天窗；追问进入带报告上下文的新对话。
- 完整批改需求只提供详细报告入口，不自动跳转或扣次。
- 原型为虚构演示数据，不连接真实账户、模型或支付。
- 当前工作区不是 Git 仓库，不执行提交步骤。

---

### Task 1: 可测试的双核心状态规则

**Files:**
- Create: `prototypes/dual-core-ux/package.json`
- Create: `prototypes/dual-core-ux/state.js`
- Create: `prototypes/dual-core-ux/state.test.js`

**Interfaces:**
- Produces: `historyForMode(mode, records)`、`createReportConversation(report)`、`needsDetailedReport(text)`。

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { historyForMode, createReportConversation, needsDetailedReport } from './state.js';

test('右侧记录按模式过滤并排序', () => {
  const records = [
    { id: 'c1', kind: 'conversation', updatedAt: '2026-12-13T09:00:00Z' },
    { id: 'r1', kind: 'report', updatedAt: '2026-12-13T10:00:00Z' },
  ];
  assert.deepEqual(historyForMode('chat', records).map((item) => item.id), ['c1']);
  assert.deepEqual(historyForMode('report', records).map((item) => item.id), ['r1']);
});

test('报告追问创建带上下文的新对话', () => {
  const result = createReportConversation({ id: 'r1', title: '都市中的孤独' });
  assert.equal(result.mode, 'chat');
  assert.equal(result.context.reportId, 'r1');
  assert.match(result.context.label, /都市中的孤独/);
});

test('完整评分诉求需要详细报告', () => {
  assert.equal(needsDetailedReport('请给整篇作文完整评分'), true);
  assert.equal(needsDetailedReport('作者意图怎么写'), false);
});
```

- [ ] **Step 2: 验证测试先失败**

Run: `npm test`  
Expected: FAIL，提示无法加载 `state.js`。

- [ ] **Step 3: 实现最小状态规则**

```js
export function historyForMode(mode, records) {
  const kind = mode === 'report' ? 'report' : 'conversation';
  return records.filter((item) => item.kind === kind)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function createReportConversation(report) {
  return {
    mode: 'chat',
    context: { reportId: report.id, label: `正在讨论：《${report.title}》详细报告` },
  };
}

export function needsDetailedReport(text) {
  return /整篇|完整评分|详细批改|Criterion\s*[A-D]/i.test(text);
}
```

- [ ] **Step 4: 验证规则通过**

Run: `npm test`  
Expected: 3 项测试全部 PASS。

### Task 2: 桌面线框与视觉系统

**Files:**
- Create: `prototypes/dual-core-ux/index.html`
- Create: `prototypes/dual-core-ux/styles.css`
- Create: `prototypes/dual-core-ux/app.js`
- Create: `prototypes/dual-core-ux/data.js`

**Interfaces:**
- Consumes: Task 1 的三个状态函数。
- Produces: `[data-mode]`、`[data-action]`、`[data-history]` 交互钩子。

- [ ] **Step 1: 建立页面骨架**

```html
<header class="topbar">
  <a class="brand" href="/" aria-label="析文首页">析文 <span>IB 中文 A</span></a>
  <nav aria-label="主导航">
    <button data-mode="chat" aria-pressed="true">对话</button>
    <button data-mode="report" aria-pressed="false">详细报告</button>
  </nav>
  <div class="topbar-actions">
    <button data-action="toggle-history" aria-expanded="true">记录</button>
    <button data-action="account" aria-label="账户">S</button>
  </div>
</header>
<div class="app-body">
  <main id="workspace"></main>
  <aside id="history" aria-label="历史记录"></aside>
</div>
```

- [ ] **Step 2: 实现两个主工作区**

对话包含简洁欢迎语、示例问题、消息流、上下文标签和固定底部输入区。详细报告包含示例报告标题、总分、总评／段落批注／修改建议三个标签、原文对照、版本和导出次操作，以及“按建议修改”主按钮。

- [ ] **Step 3: 实现右侧记录**

```js
const items = historyForMode(state.mode, records);
historyTitle.textContent = state.mode === 'report' ? '历史报告' : '历史对话';
newButton.textContent = state.mode === 'report' ? '新建详细报告' : '新建对话';
```

每条记录使用 `<button data-history="对应 ID">`，当前项设置 `aria-current="true"`；报告状态使用“已完成／生成中／失败”，失败项不输出分数。

- [ ] **Step 4: 完成响应式视觉**

沿用产品的靛蓝、暖白、深灰体系，桌面顶栏 64px、右侧记录 304px、主内容最大宽度 1120px。所有点击目标至少 44px；窄于 760px 时右侧记录改为全高抽屉，报告改为“原文／反馈”切换。

### Task 3: 跨功能交互与浏览器验收

**Files:**
- Modify: `prototypes/dual-core-ux/app.js`
- Create: `prototypes/dual-core-ux/verify.mjs`

**Interfaces:**
- Consumes: `[data-mode]`、`[data-action]`、`[data-history]`。
- Produces: 可重复的浏览器验收脚本。

- [ ] **Step 1: 接通交互**

“针对此报告提问”调用 `createReportConversation()` 并进入对话；移除上下文后标签消失。输入完整评分诉求时只显示“前往详细报告”确认卡。点击“记录”切换面板并同步 `aria-expanded`。

- [ ] **Step 2: 启动本地原型**

Run: `npm install && npm run dev -- --host 127.0.0.1 --port 4173`  
Expected: Vite 输出本地地址，页面可访问。

- [ ] **Step 3: 浏览器验证**

使用 Playwright 验证：

```js
await page.getByRole('button', { name: '详细报告', exact: true }).click();
await page.getByRole('complementary', { name: '历史记录' }).getByText('历史报告').waitFor();
await page.getByRole('button', { name: '针对此报告提问' }).click();
await page.getByText(/正在讨论：.*详细报告/).waitFor();
await page.getByRole('button', { name: '记录', exact: true }).click();
```

同时检查 1440×1000 和 390×844 两种视口的横向溢出、主按钮可见性、记录类型和上下文标签。

- [ ] **Step 4: 最终回归**

Run: `npm test && node verify.mjs`  
Expected: 状态测试与浏览器断言全部 PASS；临时开发服务器在交付前停止。
