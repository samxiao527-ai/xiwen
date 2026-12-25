import type { ParagraphFeedback as ParagraphFeedbackData } from '@/lib/qa/schema';

export function ParagraphFeedback({ feedback }: { feedback: ParagraphFeedbackData }) {
  return (
    <section className="paragraph-feedback" aria-label="段落点评">
      <p className="eyebrow">段落现场点评</p>
      <p>先改这里：{feedback.issues[0]}</p>
      <ul>{feedback.issues.slice(1).map((issue) => <li key={issue}>{issue}</li>)}</ul>
      <p className="form-success">亮点：{feedback.strength}</p>
      <p>下一步：{feedback.nextStep}</p>
    </section>
  );
}
