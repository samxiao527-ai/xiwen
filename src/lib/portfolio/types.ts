export type PortfolioSource = 'saved_draft' | 'report';

export interface PortfolioReflectionTurn {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  reportId: string;
  responseIndex: number;
  anchorId: string | null;
  question: string;
  answer: string;
  createdAt: string;
}

export interface PortfolioSearchField {
  id: string;
  label: string;
  text: string;
}

// 明确的服务端视图模型：只暴露检索和展示所需文本，不传原始 report JSON。
export interface PortfolioItem {
  title: string;
  essayId: string;
  revisionId: string;
  reportId: string | null;
  unlockedReportIds: string[];
  assessmentType: 'paper1' | 'paper2';
  level: 'SL' | 'HL';
  revisionNumber: number;
  updatedAt: string;
  displayDate: string;
  savedDraftAt: string | null;
  reportCreatedAt: string | null;
  sources: PortfolioSource[];
  inputText: string;
  feedbackText: string;
  reflectionTurns: PortfolioReflectionTurn[];
  searchFields: PortfolioSearchField[];
}

export interface PortfolioSearchExcerpt {
  fieldLabel: string;
  text: string;
}

export interface PortfolioSearchResult {
  item: PortfolioItem;
  matchedFields: string[];
  excerpts: PortfolioSearchExcerpt[];
}
