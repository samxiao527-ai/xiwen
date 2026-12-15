import { describe, expect, it } from 'vitest';
import { assertKnowledgeRights, findCommercialBlockers, KnowledgeRightsError } from '@/lib/knowledge/rights';

const pilotSource = {
  id: 'official-langlit-2021',
  status: 'active',
  rightsStatus: 'internal_pilot',
  commercialUseBasis: null,
};

const clearedSource = {
  id: 'licensed-anthology',
  status: 'active',
  rightsStatus: 'commercial_ready',
  commercialUseBasis: '2026-11 与出版方签订公开商业使用授权（合同编号 LX-2026-011）',
};

describe('知识资料版权闸门', () => {
  it('内部试点资料可继续试点，但列入公开商业使用阻塞清单', () => {
    const manifest = { sources: [pilotSource] };
    expect(() => assertKnowledgeRights(manifest)).not.toThrow();
    expect(findCommercialBlockers(manifest)).toEqual(['official-langlit-2021']);
  });

  it('未取得公开商业使用依据时不得标记 commercial_ready', () => {
    const manifest = { sources: [{ ...clearedSource, commercialUseBasis: null }] };
    expect(() => assertKnowledgeRights(manifest)).toThrow(KnowledgeRightsError);
    expect(() => assertKnowledgeRights(manifest)).toThrow(/commercialUseBasis/);
    const blank = { sources: [{ ...clearedSource, commercialUseBasis: '   ' }] };
    expect(() => assertKnowledgeRights(blank)).toThrow(KnowledgeRightsError);
  });

  it('取得依据后可标记 commercial_ready 且不再阻塞', () => {
    const manifest = { sources: [clearedSource] };
    expect(() => assertKnowledgeRights(manifest)).not.toThrow();
    expect(findCommercialBlockers(manifest)).toEqual([]);
  });

  it('未知权利状态一律拒绝，防止拼写绕过闸门', () => {
    const manifest = { sources: [{ ...pilotSource, rightsStatus: 'public_domain' }] };
    expect(() => assertKnowledgeRights(manifest)).toThrow(KnowledgeRightsError);
  });

  it('强制商业上线检查在仍有试点资料时失败并点名来源', () => {
    const manifest = { sources: [pilotSource, clearedSource] };
    expect(() => assertKnowledgeRights(manifest, { requireCommercial: true })).toThrow(/official-langlit-2021/);
    expect(() => assertKnowledgeRights({ sources: [clearedSource] }, { requireCommercial: true })).not.toThrow();
  });

  it('已停用来源不参与商业阻塞判定', () => {
    const manifest = { sources: [{ ...pilotSource, status: 'retired' }, clearedSource] };
    expect(findCommercialBlockers(manifest)).toEqual([]);
    expect(() => assertKnowledgeRights(manifest, { requireCommercial: true })).not.toThrow();
  });
});
