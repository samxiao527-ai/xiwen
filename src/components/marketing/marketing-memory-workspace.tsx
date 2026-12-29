const scale = [5, 4, 3, 2, 1];

export function MarketingMemoryWorkspace() {
  return (
    <article className="lex-trace lex-reveal" aria-label="跨对话记忆示例：Criterion B 分析与评价从 2 分到 4 分">
      <header className="lex-trace-head">
        <h3>Criterion B <span aria-hidden="true">·</span> 分析与评价</h3>
        <p className="lex-trace-meta">Paper 1 · 满分 5 分 · 虚构示例</p>
      </header>

      <div
        className="lex-trace-plot"
        role="img"
        aria-label="Criterion B 分析与评价示例评分轨迹：10 月 8 日第一次对话 2 分，10 月 22 日新对话仍是 2 分，10 月 29 日学生修改后 4 分"
      >
        {scale.map((value) => (
          <div
            className="lex-trace-gridline"
            key={value}
            style={{ insetBlockStart: `${12.5 + (5 - value) * 18.75}%` }}
            aria-hidden="true"
          >
            <span>{value}</span>
          </div>
        ))}

        <span className="lex-trace-plateau" aria-hidden="true" />
        <svg className="lex-trace-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d="M50 68.75 L83.3333 31.25" />
        </svg>

        <div className="lex-trace-point is-low is-first" style={{ insetInlineStart: '16.6667%', insetBlockStart: '68.75%' }}>
          <span className="lex-trace-value">2<span>/5</span></span>
        </div>
        <div className="lex-trace-point is-low" style={{ insetInlineStart: '50%', insetBlockStart: '68.75%' }}>
          <span className="lex-trace-value">2<span>/5</span></span>
        </div>
        <div className="lex-trace-point is-high" style={{ insetInlineStart: '83.3333%', insetBlockStart: '31.25%' }}>
          <span className="lex-trace-value">4<span>/5</span></span>
        </div>

        <div className="lex-trace-memory">
          <i aria-hidden="true" />
          长期记忆 <span aria-hidden="true">·</span> 只命名手法
        </div>
      </div>

      <ol className="lex-trace-notes">
        <li>
          <div className="lex-trace-note-head">
            <span className="lex-trace-stage">第一次对话 · 析文指出</span>
            <time dateTime="2026-10-08">10 月 8 日</time>
          </div>
          <p>只点出了“口语化、情绪化、批判性”这些语言特点，没解释它们怎样影响读者；这一发现被写入长期记忆。</p>
        </li>
        <li>
          <div className="lex-trace-note-head">
            <span className="lex-trace-stage">新对话 · 析文对照</span>
            <time dateTime="2026-10-22">10 月 22 日</time>
          </div>
          <p>调出上次的记忆，对照新作文“用了很多比喻，语言更生动”：换了例子，还是只命名手法，没解释读者具体感受到什么。</p>
          <p className="lex-trace-action"><span>下一步</span>选一处比喻，写清它让读者具体看到什么，再扣回作者想表达的观点。</p>
        </li>
        <li className="is-result">
          <div className="lex-trace-note-head">
            <span className="lex-trace-stage">修改后 · 学生改写</span>
            <time dateTime="2026-10-29">10 月 29 日</time>
          </div>
          <p>改写为：“作者把记忆比作潮水，让读者感到它不受控制地涌来，更理解作者对故乡的复杂情绪。”</p>
        </li>
      </ol>
    </article>
  );
}
