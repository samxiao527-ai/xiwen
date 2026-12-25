import Link from 'next/link';
import { ArrowRight, ArrowUpRight, Check, Crosshair, GitBranch } from 'lucide-react';

const scopeItems = ['Paper 1', 'Paper 2', 'SL', 'HL'];
const capabilities = [
  { title: '作文诊断', description: '按评分维度拆解表现，把总评、原文证据与修改动作对应起来。', meta: '评分细则对应' },
  { title: '证据化点评', description: '每个判断都能回到具体段落，便于核查、讨论与继续追问。', meta: '原文可回溯' },
  { title: '学习答疑', description: '围绕课程资料与当前稿件回答，保留出处和上下文边界。', meta: '上下文边界' },
  { title: '纵向学习分析', description: '对照多篇作文与历史版本，识别稳定问题和真实变化。', meta: '版本间对照' },
];
const criteria = [
  { name: '理解与诠释', score: '4 / 5', value: 80 },
  { name: '分析与评价', score: '3 / 5', value: 60 },
  { name: '重点与组织', score: '4 / 5', value: 80 },
  { name: '语言', score: '3 / 5', value: 60 },
];
const workflowSteps = [
  { title: '提交文本', description: '保留稿件与上下文' },
  { title: '对照标准', description: '按评分维度判断' },
  { title: '定位证据', description: '回到具体原文' },
  { title: '修改追踪', description: '看见版本变化' },
];

const PILOT_CONTACT = 'mailto:samxiaolexora@outlook.com';

export function MarketingHome() {
  return (
    <main className="marketing-home lex-home" id="content" tabIndex={-1}>
      <section className="marketing-hero lex-hero" id="top">
        <div className="marketing-container lex-hero-grid">
          <div className="lex-hero-copy">
            <p className="marketing-label lex-hero-kicker">IB 中文 A · 写作反馈与学习分析</p>
            <h1>让每一句反馈 <span>都有依据</span></h1>
            <div className="marketing-hero-description">
              <p>支持 IB 中文 A Paper 1 与 Paper 2，通常 60 秒生成总评、原文证据与逐段建议，让下一稿知道具体怎么改。</p>
              <p>详细报告面向机构试点，免费答疑与完整样例仍可体验。</p>
            </div>
            <div className="marketing-hero-actions">
              <a className="marketing-button marketing-button-primary" href={PILOT_CONTACT}>
                申请机构试点 <ArrowUpRight size={17} strokeWidth={1.8} aria-hidden="true" />
              </a>
              <Link className="marketing-button marketing-button-secondary" href="/sample-report">
                打开完整样例 <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </Link>
              <Link className="marketing-text-link" href="/chat">
                先试试免费答疑 <ArrowRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </Link>
            </div>
            <div className="marketing-scope">
              {/* 课程范围：语言与文学 · 2021 版评分细则 · AI 非官方评估 */}
              <p className="lex-scope-label">
                <span>语言与文学</span>{' '}
                <span>2021 版评分细则</span>{' '}
                <span>AI 非官方评估</span>
              </p>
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
                  <p className="lex-mono">反馈样例 · 演示</p>
                  <h2>文本分析工作区</h2>
                </div>
                <span className="lex-system-status"><i aria-hidden="true" />标准已连接</span>
              </header>
              <div className="lex-diagnostic-meta">
                <span>PAPER 1</span><span>语言与文学 · SL</span><span>REV 01</span>
              </div>
              <div className="lex-diagnostic-overview">
                <div className="lex-diagnostic-score">
                  <p className="lex-mono">当前档位</p>
                  <strong>14<span>/20</span></strong>
                  <p>演示数据</p>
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
                <span className="lex-mono">下一步 · 01</span>
                <p>先把这一段改具体，再回到引导题核验论点。</p>
                <GitBranch size={18} strokeWidth={1.6} aria-hidden="true" />
              </footer>
            </article>
            <p className="lex-evidence-pin lex-pin-a"><Check size={13} aria-hidden="true" />证据定位完成</p>
            <p className="lex-evidence-pin lex-pin-b lex-mono">来源 · 03</p>
            <p className="marketing-demo-note">虚构样例 · 仅展示反馈结构</p>
          </div>
        </div>

        <ol className="marketing-container lex-process-rail" aria-label="析文工作流程">
          {workflowSteps.map((step, index) => (
            <li key={step.title}>
              <span>0{index + 1}</span>
              <strong>{step.title}</strong>
              <p>{step.description}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="marketing-report lex-report-section" id="instant-report">
        <div className="marketing-container">
          <div className="marketing-section-intro lex-section-intro lex-reveal">
            <div>
              <p className="marketing-label lex-kicker">反馈样例</p>
              <h2>不止给出结论，<span>也保留结论的来路</span></h2>
            </div>
            <p>把评分、原文与下一步放在同一视野里。无需翻找上下文，也不用把 AI 的回答当作不可核查的黑箱。</p>
          </div>

          <article className="lex-report-board lex-reveal" aria-label="虚构作文批改报告示例">
            <div className="lex-report-score">
              <p className="lex-mono">PAPER 1 · 评估样例</p>
              <div><strong>14</strong><span>/ 20</span></div>
              <p className="lex-report-score-label">当前样例总分</p>
              <dl>{criteria.map((criterion) => <div key={criterion.name}><dt>{criterion.name}</dt><dd>{criterion.score}</dd></div>)}</dl>
            </div>
            <div className="lex-report-context">
              <div className="lex-report-column-head"><span>原文与点评</span><span className="lex-mono">第 3 段</span></div>
              <blockquote>“作者用了大量水的意象，<br />还有今昔对比。”</blockquote>
              <div className="lex-report-comment">
                <p className="lex-mono">CRITERION B · 反馈</p>
                <h3>意象找到了，分析还没展开</h3>
                <p>选择一个意象，结合原文细节解释它的作用，最后回应引导题。反馈始终落在文本上，而不是停在抽象评价。</p>
              </div>
            </div>
            <div className="lex-report-action">
              <div className="lex-report-column-head"><span>修改路径</span><span className="lex-mono">下一稿</span></div>
              <ol>
                <li><span>01</span><p>先选一个具体意象，锁定需要分析的原文细节。</p></li>
                <li><span>02</span><p>解释作者选择怎样影响读者理解，而不是只命名修辞。</p></li>
                <li><span>03</span><p>回到引导题，检查这一段是否推进了中心论点。</p></li>
              </ol>
              <p className="lex-report-followup">可围绕同一篇作文继续追问，上下文与版本都会保留。</p>
            </div>
          </article>

          <div className="marketing-comparison lex-collaboration-note lex-reveal">
            <div>
              <p className="marketing-label">面向学习者</p>
              <h3>知道下一稿具体改什么</h3>
              <p className="lex-collaboration-copy">用清晰反馈推进独立修改，而不是获得一篇代写答案。</p>
            </div>
            <div>
              <p className="marketing-label">面向教师与机构</p>
              <h3>看见判断依据与学习轨迹</h3>
              <p className="lex-collaboration-copy">把 AI 作为反馈基础设施，教师始终保留最终评价权。</p>
            </div>
          </div>
        </div>
      </section>

      <section className="marketing-capabilities lex-capabilities" id="capabilities">
        <div className="marketing-container">
          <div className="lex-capabilities-heading lex-reveal">
            <div>
              <p className="marketing-label lex-kicker">产品能力</p>
              <h2>围绕写作学习，<span>建立完整反馈回路</span></h2>
            </div>
            <p>从单篇诊断到长期追踪，功能围绕同一个学习目标协同，而不是彼此割裂的工具集合。</p>
          </div>
          <div className="marketing-capability-list lex-capability-list">
            {capabilities.map((capability, index) => (
              <article className="lex-reveal" key={capability.title}>
                <span className="lex-mono lex-capability-index">0{index + 1}</span>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
                <span className="lex-capability-meta">{capability.meta}</span>
              </article>
            ))}
          </div>
          <p className="marketing-memory-note lex-reveal">学习记忆与稿件版本均可查看、修改和删除，数据边界清晰可见。</p>
        </div>
      </section>
    </main>
  );
}
