import { FileCheck2, Focus } from 'lucide-react';
import { MatrixMark } from '@/components/brand';
import { sampleReport } from '@/lib/sample-report';

export function HeroReportPreview() {
  const response = sampleReport.responses[0];
  return (
    <div className="hero-product" aria-label="样例报告预览">
      <div className="product-window-bar">
        <div className="product-signature"><MatrixMark /><span>析文</span></div>
        <span className="sample-status"><span aria-hidden="true" />样例报告</span>
      </div>
      <div className="product-content">
        <div className="product-report-head">
          <div>
            <p>本次得分</p>
            <p className="product-score">{sampleReport.totalScore}<span> / {sampleReport.maxScore}</span></p>
          </div>
          <span className="paper-tag">{sampleReport.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} · {sampleReport.level}</span>
        </div>
        <div className="mini-criteria" aria-label="评分标准预览">
          {response.criteria.slice(0, 3).map((criterion) => (
            <div className="mini-criterion" key={criterion.criterion}>
              <div><span>标准 {criterion.criterion}</span><strong>{criterion.score} / {criterion.maxScore}</strong></div>
              <div className="score-track" aria-hidden="true"><span style={{ width: `${(criterion.score / criterion.maxScore) * 100}%` }} /></div>
            </div>
          ))}
        </div>
        <div className="mini-coach">
          <Focus size={20} aria-hidden="true" />
          <div><strong>下一轮，先改这一点</strong><p>{sampleReport.suggestions[0]?.problem}</p></div>
        </div>
        <div className="product-footer">
          <span><FileCheck2 size={15} aria-hidden="true" />原文证据与官方出处</span>
          <span>评分依据可核查</span>
        </div>
      </div>
    </div>
  );
}
