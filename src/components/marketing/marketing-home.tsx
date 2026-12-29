import { MarketingMemoryWorkspace } from './marketing-memory-workspace';

const scopeItems = ['Paper 1', 'Paper 2', 'SL', 'HL'];
const capabilities = [
  { title: '作文诊断', description: '按评分维度评分，指出每段具体该改什么。' },
  { title: '证据化点评', description: '每条点评都对应到具体段落和原文。' },
  { title: '学习答疑', description: '付费服务。登录后围绕课程资料和你的稿件提问，回答保留出处。' },
  { title: '纵向学习分析', description: '对照多篇作文和修改稿，看见进步与反复出现的问题。' },
];
const criteria = [
  { name: '理解与诠释', score: '4 / 5', value: 80 },
  { name: '分析与评价', score: '3 / 5', value: 60 },
  { name: '重点与组织', score: '4 / 5', value: 80 },
  { name: '语言', score: '3 / 5', value: 60 },
];
const workflowSteps = ['提交文本', '对照标准', '定位证据', '修改追踪'];

const PILOT_CONTACT = 'mailto:samxiaolexora@outlook.com';

export function MarketingHome() {
  return (
    <main className="marketing-home lex-home" id="content" tabIndex={-1}>
      {/* 语言与文学 · 2021 版评分细则 · AI 非官方评估 */}
      <section className="lex-hero" id="top">
        <div className="marketing-container lex-hero-inner">
          <h1>让每一句反馈<br /><span>都有依据</span></h1>
          <div className="marketing-hero-description">
            <p>IB 中文 A 语言与文学 Paper 1 / Paper 2。上传作文，通常 60 秒获得总评、原文证据与逐段建议；详细报告目前面向机构试点。</p>
          </div>
          <div className="marketing-hero-actions">
            <a className="marketing-button marketing-button-primary" href={PILOT_CONTACT}>机构试点</a>
          </div>
          <div className="marketing-scope lex-scope">
            <p className="lex-scope-meta">
              <span>语言与文学</span>{' '}
              <span>2021 版评分细则</span>{' '}
              <span>AI 非官方评估</span>
            </p>
            <ul aria-label="支持的考试范围">{scopeItems.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        </div>

        <div className="marketing-container lex-hero-visual" aria-label="作文诊断工作区演示">
          <article className="lex-diagnostic">
            <header className="lex-diagnostic-header">
              <h2>文本分析工作区</h2>
              <p className="lex-diagnostic-meta">
                <span>Paper 1</span><span>语言与文学 · SL</span><span>Rev 01</span>
              </p>
            </header>
            <div className="lex-diagnostic-body">
              <div className="lex-diagnostic-score">
                <p className="lex-mono">总分</p>
                <strong>14<span>/20</span></strong>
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
                  <span>原文证据 · 第三段</span>
                  <span className="lex-mono">Criterion B</span>
                </div>
                <blockquote>“不仅如此，作者还使用了情绪化、口语化和批判性的语言以便更好地达到其目的地。”</blockquote>
                <p className="lex-evidence-feedback">语言特点找到了，分析还要再进一步。选一处具体用词，结合原文细节，说明它怎样影响读者的理解。</p>
                <div className="lex-diagnostic-next">
                  <span className="lex-mono">下一步</span>
                  <p>先把这一段改具体，再回到引导题核验论点。</p>
                </div>
              </div>
            </div>
          </article>
          <p className="lex-demo-note">虚构样例 · 仅作演示</p>
        </div>
      </section>

      <ol className="lex-process-rail" aria-label="析文工作流程">
        {workflowSteps.map((step, index) => (
          <li key={step}>
            <span className="lex-mono">0{index + 1}</span>
            <strong>{step}</strong>
          </li>
        ))}
      </ol>

      <section className="lex-memory-section" id="learning-analysis">
        <div className="marketing-container">
          <p className="lex-kicker">跨对话记忆</p>
          <MarketingMemoryWorkspace />
        </div>
      </section>

      <section className="lex-capabilities" id="capabilities">
        <div className="marketing-container">
          <div className="lex-capabilities-heading lex-reveal">
            <div>
              <p className="lex-kicker">产品能力</p>
              <h2>从单篇批改，<span>到长期学习分析</span></h2>
            </div>
          </div>
          <div className="lex-capability-list">
            {capabilities.map((capability, index) => (
              <article className="lex-reveal" key={capability.title}>
                <span className="lex-mono lex-capability-index">0{index + 1}</span>
                <h3>{capability.title}</h3>
                <p>{capability.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}
