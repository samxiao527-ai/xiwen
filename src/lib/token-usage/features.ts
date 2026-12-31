export const TOKEN_USAGE_FEATURES = [
  'grading',
  'essay_analysis',
  'qa',
  'report_followup',
  'report_reflection',
  'chat_intent',
  'quick_review',
  'ocr',
  'guiding_question',
] as const;

export type TokenUsageFeature = (typeof TOKEN_USAGE_FEATURES)[number];
