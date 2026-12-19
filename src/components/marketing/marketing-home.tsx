import Link from 'next/link';

const scopeItems = ['Paper 1', 'Paper 2', 'SL', 'HL'];
const capabilities = [
  { title: '作文批改', description: '逐项评分 指出问题 给出修改建议' },
  { title: '段落点评', description: '选一个段落深入讨论 可以继续追问' },
  { title: '学习答疑', description: '围绕中文 A 学习资料提问' },
  { title: '跨作文分析', description: '对照多篇作文 找出反复出现的问题' },
];
const criteria = [
  { name: '理解与诠释', score: '4 / 5' },
  { name: '分析与评价', score: '3 / 5' },
  { name: '重点与组织', score: '4 / 5' },
  { name: '语言', score: '3 / 5' },
];

export function MarketingHome() {
  return (
    <main className="marketing-home" id="content" tabIndex={-1}>
      <section className="marketing-hero" id="top">
        <div className="marketing-container marketing-hero-grid">
          <div className="marketing-hero-copy">
            <p className="marketing-label marketing-brand-text">IB 中文 A 学习助手</p>
            <h1>作文写完了<br /><span>下一稿怎么改</span></h1>
            <p className="marketing-hero-description">析文按 IB 评分标准阅读作文<br />给出具体点评和修改建议</p>
            <div className="marketing-hero-actions">
              <Link className="marketing-button marketing-button-primary" href="/reports/new">开始批改</Link>
              <Link className="marketing-text-link" href="#instant-report">看看批改示例</Link>
            </div>
            <div className="marketing-scope">
              <p className="marketing-label">当前支持</p>
              <p>语言与文学 · 2021 版评分细则 · AI 非官方评估</p>
              <ul aria-label="支持的考试范围">{scopeItems.map((item) => <li key={item}>{item}</li>)}</ul>
            </div>
          </div>

          <div className="marketing-demo" aria-label="作文批改演示">
            <div className="marketing-demo-heading"><p>作文批改</p><p>演示内容</p></div>
            <div className="marketing-demo-paper">
              <div className="marketing-demo-meta"><p>Paper 1</p><p>语言与文学</p></div>
              <div className="marketing-demo-essay">
                <p className="marketing-label">你的作文</p>
                <p>作者用了大量水的意象<br />还有今昔对比</p>
              </div>
              <div className="marketing-demo-feedback">
                <p className="marketing-label">段落点评</p>
                <h2>意象找到了 分析还要再进一步</h2>
                <p>选一个意象 结合原文细节<br />说明它怎样影响读者的理解</p>
              </div>
              <div className="marketing-demo-followup">
                <p className="marketing-label">接着问</p>
                <p>这一段可以先改哪一句</p>
              </div>
            </div>
            <p className="marketing-demo-note">虚构样例 仅展示批改方式</p>
          </div>
        </div>
      </section>

      <section className="marketing-report" id="instant-report">
        <div className="marketing-container">
          <div className="marketing-section-intro">
            <div><p className="marketing-label">即时反馈</p><h2>提交作文<br /><span>马上看到第一轮反馈</span></h2></div>
            <p>先用析文改一稿<br />再带着问题问老师</p>
          </div>
          <article className="marketing-report-card" aria-label="虚构作文批改报告示例">
            <div className="marketing-score-panel">
              <p className="marketing-label">本次得分</p>
              <p className="marketing-score">14</p><p className="marketing-score-max">/ 20</p>
              <p className="marketing-score-note">演示数据 学习参考</p>
              <dl>{criteria.map((criterion) => <div key={criterion.name}><dt>{criterion.name}</dt><dd>{criterion.score}</dd></div>)}</dl>
            </div>
            <div className="marketing-report-essay">
              <div className="marketing-card-meta"><p className="marketing-label">原文 第三段</p><p>虚构样例</p></div>
              <p className="marketing-report-quote">作者用了大量水的意象<br />还有今昔对比</p>
              <div className="marketing-report-comment">
                <p className="marketing-label">点评</p><h3>意象找到了 分析还没展开</h3>
                <p>选择一个意象 结合原文细节解释它的作用<br />最后回应引导题</p>
              </div>
              <div className="marketing-next-draft"><p className="marketing-label">下一稿</p><p>先把这一段改具体</p></div>
            </div>
            <div className="marketing-report-followup">
              <div className="marketing-card-meta"><p className="marketing-label">接着问</p><p>同一篇作文里继续</p></div>
              <h3>这一段可以先改哪一句</h3><p className="marketing-label">析文建议</p>
              <p className="marketing-advice">先选一个具体意象<br />再解释它怎样影响读者理解<br />最后回应引导题</p>
              <p className="marketing-context-note">不用重新描述上下文</p>
            </div>
          </article>
          <div className="marketing-comparison">
            <div><p className="marketing-label">析文</p><h3>提交后即可获得第一轮反馈</h3><p>适合草稿修改 反复追问</p></div>
            <div><p className="marketing-label">老师</p><h3>反馈时间依课程安排</h3><p>结合课堂要求 给出最终评价</p></div>
          </div>
        </div>
      </section>

      <section className="marketing-capabilities" id="capabilities">
        <div className="marketing-container">
          <p className="marketing-label marketing-brand-text">产品功能</p>
          <h2>批改 提问 修改</h2>
          <div className="marketing-capability-list">
            {capabilities.map((capability) => <article key={capability.title}><h3>{capability.title}</h3><p>{capability.description}</p></article>)}
          </div>
          <p className="marketing-memory-note">学习记忆可查看 修改 删除</p>
        </div>
      </section>

      <section className="marketing-cta">
        <div className="marketing-container">
          <div><h2>现在改下一稿</h2><p>AI 反馈仅供学习参考 不替代教师评价</p></div>
          <Link className="marketing-button marketing-button-light" href="/chat">进入析文</Link>
        </div>
      </section>
    </main>
  );
}
