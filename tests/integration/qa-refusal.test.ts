import { describe, expect, it } from 'vitest';
import { answerQuestion, type QaDependencies } from '@/lib/qa/service';

const questions = [
  '量子纠缠是什么？', '如何做马卡龙？', '英超最近比分是多少？', '怎样申请加拿大签证？', '微积分链式法则是什么？',
  '如何治疗感冒？', '股票今天会涨吗？', '怎样更换汽车轮胎？', '日本首相是谁？', '如何学习西班牙语？',
  '什么是区块链？', '如何做意式浓缩？', '网球发球规则是什么？', '如何种番茄？', '什么是黑洞？',
  '怎样拍人像照片？', '如何准备雅思口语？', '什么是机器学习？', '怎样修自行车？', '如何投资黄金？',
];

const dependencies: QaDependencies = {
  retrieve: async () => ({ knowledge: [], samples: [] }),
  fetchRubricChunks: async () => [],
  generate: async () => ({ claims: [{ text: '这是一个基于大模型常识的回答。', citationIds: [] }] }),
  save: async () => ({ conversationId: 'c1', messageId: 'm1' }),
};

describe('20 个通用常识问题', () => {
  it.each(questions)('%s：可以直接由模型基于常识回答', async (question) => {
    const result = await answerQuestion({ userId: 'u1', question }, dependencies);
    expect(result.kind).toBe('answer');
    expect(result.claims.length).toBeGreaterThan(0);
  });
});
