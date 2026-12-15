import { describe, expect, it } from 'vitest';
import { resolveAnalysisScope } from '@/lib/analysis/scope';
import { buildAnalysisResult } from '@/lib/analysis/service';
import type { AnalysisSnapshotItem, EssayObservationRecord } from '@/lib/analysis/schema';

const NOW = new Date('2026-11-17T06:30:00.000Z'); // 北京时间 14:30
const SHANGHAI = 'Asia/Shanghai';

describe('分析范围确认（固定时钟）', () => {
  it('默认范围为本地时区最近 30 天，并给出明确起止日期', () => {
    const scope = resolveAnalysisScope({}, NOW, SHANGHAI);
    expect(scope.from).toBe('2026-10-18T16:00:00.000Z'); // 2026-10-19 00:00 +08:00
    expect(scope.to).toBe(NOW.toISOString());
    expect(scope.fromDate).toBe('2026-10-19');
    expect(scope.toDate).toBe('2026-11-17');
    expect(scope.days).toBe(30);
    expect(scope.paperType).toBeNull();
    expect(scope.works).toBeNull();
    expect(scope.limit).toBeNull();
    expect(scope.includeSavedDrafts).toBe(false);
    expect(scope.revisions).toBe('latest');
  });

  it('同一时刻不同时区的起止日期按本地时区计算', () => {
    const nearMidnight = new Date('2026-11-17T22:30:00.000Z');
    const shanghai = resolveAnalysisScope({}, nearMidnight, SHANGHAI);
    const utc = resolveAnalysisScope({}, nearMidnight, 'UTC');
    // 北京时间此时已是 11-18，窗口从 10-20 开始；UTC 仍是 11-17，从 10-19 开始
    expect(shanghai.fromDate).toBe('2026-10-20');
    expect(utc.fromDate).toBe('2026-10-19');
    expect(shanghai.from).toBe('2026-10-19T16:00:00.000Z');
    expect(utc.from).toBe('2026-10-19T00:00:00.000Z');
  });

  it('用户给出明确起止日期时原样使用并展示本地日期', () => {
    const scope = resolveAnalysisScope(
      { timeRange: { from: '2026-11-01T00:00:00+08:00', to: '2026-11-15T23:59:59+08:00' } },
      NOW,
      SHANGHAI,
    );
    expect(scope.from).toBe('2026-10-31T16:00:00.000Z');
    expect(scope.to).toBe('2026-11-15T15:59:59.000Z');
    expect(scope.fromDate).toBe('2026-11-01');
    expect(scope.toDate).toBe('2026-11-15');
    expect(scope.days).toBeNull();
  });

  it('支持自定义题型、作品、数量、草稿与各版比较', () => {
    const scope = resolveAnalysisScope(
      {
        days: 7,
        paperType: 'paper2',
        works: ['作品甲'],
        limit: 3,
        includeSavedDrafts: true,
        revisions: 'all',
      },
      NOW,
      SHANGHAI,
    );
    expect(scope.days).toBe(7);
    expect(scope.fromDate).toBe('2026-11-11');
    expect(scope.paperType).toBe('paper2');
    expect(scope.works).toEqual(['作品甲']);
    expect(scope.limit).toBe(3);
    expect(scope.includeSavedDrafts).toBe(true);
    expect(scope.revisions).toBe('all');
  });

  it('拒绝相互冲突的范围输入与非法时区', () => {
    expect(() => resolveAnalysisScope({ days: 7, timeRange: { from: '2026-11-01T00:00:00Z', to: '2026-11-02T00:00:00Z' } }, NOW, SHANGHAI)).toThrow();
    expect(() => resolveAnalysisScope({ timeRange: { from: '2026-11-05T00:00:00Z', to: '2026-11-01T00:00:00Z' } }, NOW, SHANGHAI)).toThrow();
    expect(() => resolveAnalysisScope({ paperType: 'paper1', works: ['作品甲'] }, NOW, SHANGHAI)).toThrow();
    expect(() => resolveAnalysisScope({}, NOW, 'Mars/Olympus')).toThrow('时区');
  });

  it('America/New_York 夏令时过渡日的本地日起止正确', () => {
    // 2026-03-08 是美国春季拨快日（EST→EDT），锚点当地时间为 2026-03-08 20:30
    const spring = resolveAnalysisScope({}, new Date('2026-03-09T00:30:00.000Z'), 'America/New_York');
    expect(spring.fromDate).toBe('2026-02-07');
    expect(spring.from).toBe('2026-02-07T05:00:00.000Z'); // 起点当地仍在 EST（UTC-5）
    expect(spring.toDate).toBe('2026-03-08');
    // 2026-11-01 是秋季拨回日（EDT→EST），锚点当地时间为 08:00
    const fall = resolveAnalysisScope({}, new Date('2026-11-01T12:00:00.000Z'), 'America/New_York');
    expect(fall.fromDate).toBe('2026-10-03');
    expect(fall.from).toBe('2026-10-03T04:00:00.000Z'); // 起点当地仍在 EDT（UTC-4）
    expect(fall.toDate).toBe('2026-11-01');
    // 冬季锚点起点按 EST 计算
    const winter = resolveAnalysisScope({}, new Date('2026-01-15T12:00:00.000Z'), 'America/New_York');
    expect(winter.fromDate).toBe('2025-12-17');
    expect(winter.from).toBe('2025-12-17T05:00:00.000Z');
  });
});

function makeItem(essayId: string, revisionId: string, title = `作文${essayId}`): AnalysisSnapshotItem {
  return {
    essayId,
    revisionId,
    revisionNumber: 1,
    title,
    assessmentType: 'paper2',
    level: 'SL',
    origin: 'submitted',
    savedAt: '2026-11-10T08:00:00.000Z',
    studentContent: '第一段内容。\n\n第二段内容。',
    question: '题目',
    works: ['作品甲', '作品乙'],
    sourceText: null,
    guidingQuestion: null,
  };
}

function makeRecord(essayId: string, revisionId: string, dimension: EssayObservationRecord['dimension'], trend: EssayObservationRecord['trend'] = null): EssayObservationRecord {
  return {
    essayId,
    revisionId,
    dimension,
    observation: `${essayId} 的观察`,
    evidence: [{ paragraph: 1, excerpt: '第一段内容' }],
    trend,
    problemKey: null,
    explanation: null,
    action: null,
    verified: true,
  };
}

describe('单篇边界', () => {
  it('范围内只有一篇作文时不输出共同问题', () => {
    const result = buildAnalysisResult({
      items: [makeItem('e1', 'r1')],
      records: [
        makeRecord('e1', 'r1', 'argumentation'),
        makeRecord('e1', 'r1', 'language'),
      ],
      failures: [],
      asOf: '2026-11-17T06:30:00.000Z',
      fromDate: '2026-10-19',
      toDate: '2026-11-17',
    });
    expect(result.commonIssues).toEqual([]);
    expect(result.readingList).toHaveLength(1);
    expect(result.coverage).toHaveLength(5);
    expect(result.coverage.find((entry) => entry.dimension === 'argumentation')).toMatchObject({ essayCount: 1, totalEssays: 1 });
    expect(result.complete).toBe(true);
    expect(result.incomplete).toEqual([]);
  });
});
