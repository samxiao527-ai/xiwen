import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Check, Crosshair, GitBranch } from 'lucide-react';

const scopeItems = ['Paper 1', 'Paper 2', 'SL', 'HL'];
const capabilities = [
  { title: '作文诊断', description: '按评分维度拆解表现，把总评、原文证据与修改动作对应起来。', meta: 'RUBRIC MAPPING' },
  { title: '证据化点评', description: '每个判断都能回到具体段落，便于核查、讨论与继续追问。', meta: 'SOURCE LINKED' },
  { title: '学习答疑', description: '围绕课程资料与当前稿件回答，保留出处和上下文边界。', meta: 'CONTEXT AWARE' },
  { title: '纵向学习分析', description: '对照多篇作文与历史版本，识别稳定问题和真实变化。', meta: 'PROGRESS TRACE' },
];
const criteria = [
  { name: '理解与诠释', score: '4 / 5', value: 80 },
  { name: '分析与评价', score: '3 / 5', value: 60 },
  { name: '重点与组织', score: '4 / 5', value: 80 },
  { name: '语言', score: '3 / 5', value: 60 },
];

export function MarketingHome() {
  return (
    <main className="marketing-home lex-home" id="content" tabIndex={-1}>
      <section className="marketing-hero lex-hero" id="top">
        <div className="marketing-container lex-hero-grid">
          <div className="lex-hero-copy">
            <p className="marketing-label marketing-brand-text">IB CHINESE A · WRITING INTELLIGENCE</p>
            <h1>让每一句反馈，<span>都有依据。</span></h1>
            <p className="marketing-hero-description">
              析文将 IB 评分标准、文本证据与修改动作连接起来。学生获得清晰的下一步，教师保留可核查的学习轨迹。
            </p>
            <div className="marketing-hero-actions">
              <Link className="marketing-button marketing-button-primary" href="/reports/new">
                进入工作区 <ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" />
              </Link>
              <Link className="marketing-text-link" href="#instant-report">
                查看反馈样例 <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </Link>
            </div>
            <div className="marketing-scope">
              <p>语言与文学 · 2021 版评分细则 · AI 非官方评估</p>
              <ul aria-label="支持的考试范围">{scopeItems.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          </div>

          <div className="lex-hero-visual" aria-label="作文诊断工作区演示">
            <div className="lex-signal-field" aria-hidden="true">
              {Array.from({ length: 18 }, (_, index) => <span key={index} />)}
            </div>
            <article className="lex-diagnostic">
              <header className="lex-diagnostic-header">
                <div>
                  <p className="lex-mono">LEARNING EVIDENCE / DEMO</p>
                  <h2>文本分析工作区</h2>
                </div>
                <span className="lex-system-status"><i aria-hidden="true" />标准已连接</span>
              </header>
              <div className="lex-diagnostic-meta">
                <span>PAPER 1</span><span>语言与文学 · SL</span><span>REV. 01</span>
              </div>
              <div className="lex-diagnostic-overview">
                <div className="lex-diagnostic-score">
                  <p className="lex-mono">CURRENT BAND</p>
                  <strong>14<span>/20</span></strong>
                  <p>演示数据 · 学习参考</p>
                </div>
                <dl className="lex-diagnostic-criteria">
                  {criteria.map((criterion) => (
                    <div key={criterion.name}>
                      <dt>{criterion.name}</dt>
                      <dd>{criterion.score}</dd>
                      <span aria-hidden="true"><i style={{ inlineSize: `${criterion.value}%` }} /></span>
                    </div>
                  ))}
                </dl>
              </div>
              <div className="lex-diagnostic-evidence">
                <div className="lex-evidence-heading">
                  <span><Crosshair size={14} strokeWidth={1.7} aria-hidden="true" />原文证据 · 第三段</span>
                  <span className="lex-mono">CRITERION B</span>
                </div>
                <blockquote>“作者用了大量水的意象，还有今昔对比。”</blockquote>
                <p>意象找到了，分析还要再进一步。选一个意象，结合原文细节，说明它怎样影响读者的理解。</p>
              </div>
              <footer className="lex-diagnostic-next">
                <span className="lex-mono">NEXT ACTION / 01</span>
                <p>先把这一段改具体，再回到引导题核验论点。</p>
                <GitBranch size={18} strokeWidth={1.6} aria-hidden="true" />
              </footer>
            </article>
            <p className="lex-evidence-pin lex-pin-a"><Check size={13} aria-hidden="true" />证据定位完成</p>
            <p className="lex-evidence-pin lex-pin-b lex-mono">SOURCE ¶ 03</p>
            <p className="marketing-demo-note">虚构样例 · 仅展示反馈结构</p>
          </div>
        </div>
        <div className="marketing-container lex-process-rail" aria-label="析文工作流程">
          <div><span>01</span><strong>提交文本</strong><p>保留稿件与任务上下文</p></div>
          <div><span>02</span><strong>对照标准</strong><p>按评分维度组织判断</p></div>
          <div><span>03</span><strong>定位证据</strong><p>从结论返回具体原文</p></div>
          <div><span>04</span><strong>修改追踪</strong><p>在版本之间看见变化</p></div>
        </div>
      </section>

      <section className="marketing-report lex-report-section" id="instant-report">
        <div className="marketing-container">
          <div className="marketing-section-intro lex-section-intro">
            <div>
              <p className="marketing-label marketing-brand-text">EVIDENCE IN CONTEXT</p>
              <h2>不止给出结论，<span>也保留结论的来路。</span></h2>
            </div>
            <p>把评分、原文与下一步放在同一视野里。无需翻找上下文，也不用把 AI 的回答当作不可核查的黑箱。</p>
          </div>
          <article className="lex-report-board" aria-label="虚构作文批改报告示例">
            <div className="lex-report-score">
              <p className="lex-mono">ASSESSMENT / PAPER 1</p>
              <div><strong>14</strong><span>/ 20</span></div>
              <p>当前样例总分</p>
              <dl>{criteria.map((criterion) => <div key={criterion.name}><dt>{criterion.name}</dt><dd>{criterion.score}</dd></div>)}</dl>
            </div>
            <div className="lex-report-context">
              <div className="lex-report-column-head"><span>原文与点评</span><span className="lex-mono">PARAGRAPH 03</span></div>
              <blockquote>作者用了大量水的意象<br />还有今昔对比</blockquote>
              <div className="lex-report-comment">
                <p className="lex-mono">FEEDBACK / CRITERION B</p>
                <h3>意象找到了，分析还没展开。</h3>
                <p>选择一个意象，结合原文细节解释它的作用，最后回应引导题。反馈始终落在文本上，而不是停在抽象评价。</p>
              </div>
            </div>
            <div className="lex-report-action">
              <div className="lex-report-column-head"><span>修改路径</span><span className="lex-mono">NEXT DRAFT</span></div>
              <ol>
                <li><span>01</span><p>先选一个具体意象，锁定需要分析的原文细节。</p></li>
                <li><span>02</span><p>解释作者选择怎样影响读者理解，而不是只命名修辞。</p></li>
                <li><span>03</span><p>回到引导题，检查这一段是否推进了中心论点。</p></li>
              </ol>
              <p className="lex-report-followup">可围绕同一篇作文继续追问，上下文与版本都会保留。</p>
            </div>
          </article>
          <div className="marketing-comparison lex-collaboration-note">
            <div><p className="marketing-label">FOR LEARNERS</p><h3>知道下一稿具体改什么</h3><p>用清晰反馈推进独立修改，而不是获得一篇代写答案。</p></div>
            <div><p className="marketing-label">FOR EDUCATORS</p><h3>看见判断依据与学习轨迹</h3><p>把 AI 作为反馈基础设施，教师始终保留最终评价权。</p></div>
          </div>
        </div>
      </section>

      <section className="marketing-capabilities lex-capabilities" id="capabilities">
        <div className="marketing-container">
          <div className="lex-capabilities-heading">
            <div><p className="marketing-label marketing-brand-text">SYSTEM CAPABILITIES</p><h2>围绕写作学习，建立完整反馈回路。</h2></div>
            <p>从单篇诊断到长期追踪，功能围绕同一个学习目标协同，而不是彼此割裂的工具集合。</p>
          </div>
          <div className="marketing-capability-list lex-capability-list">
            {capabilities.map((capability, index) => (
              <article key={capability.title}>
                <span className="lex-mono">0{index + 1}</span>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
                <span className="lex-capability-meta lex-mono">{capability.meta}</span>
              </article>
            ))}
          </div>
          <p className="marketing-memory-note">学习记忆与稿件版本均可查看、修改和删除 · 数据边界清晰可见</p>
        </div>
      </section>

      <section className="marketing-cta lex-cta">
        <div className="marketing-container">
          <div><p className="lex-mono">START WITH EVIDENCE</p><h2>让下一次修改，从可靠反馈开始。</h2><p>AI 反馈仅供学习参考，不替代教师评价。</p></div>
          <Link className="marketing-button marketing-button-light" href="/chat">进入析文 <ArrowUpRight size={17} aria-hidden="true" /></Link>
        </div>
      </section>
    </main>
  );
}
