import { readFileSync } from 'node:fs';
import { getLockedRubric } from '../src/lib/knowledge/rubrics';
import { assertKnowledgeRights, findCommercialBlockers, type KnowledgeRightsManifest } from '../src/lib/knowledge/rights';
import type { AssessmentType, Level } from '../src/lib/domain';

const manifest = JSON.parse(readFileSync('knowledge/manifest.json', 'utf8')) as KnowledgeRightsManifest;
assertKnowledgeRights(manifest, { requireCommercial: process.env.KNOWLEDGE_REQUIRE_COMMERCIAL === '1' });
const blockers = findCommercialBlockers(manifest);
if (blockers.length > 0) {
  console.log(`版权提示：${blockers.join('、')} 仍为内部试点资料，公开收费上线前须取得授权或替换（KNOWLEDGE_REQUIRE_COMMERCIAL=1 可强制拦截）`);
}

for (const assessmentType of ['paper1', 'paper2'] as AssessmentType[]) {
  for (const level of ['SL', 'HL'] as Level[]) {
    const rubrics = getLockedRubric('language_literature', 'language-literature-2021', assessmentType, level);
    for (const rubric of rubrics) {
      for (let score = 0; score <= rubric.maxScore; score += 1) {
        const count = rubric.descriptors.filter((item) => score >= item.minScore && score <= item.maxScore).length;
        if (count !== 1) throw new Error(`${assessmentType}${rubric.criterion} 分数 ${score} 对应 ${count} 条细则`);
      }
    }
    console.log(`Verified ${assessmentType}/${level}: ${rubrics.length} criteria`);
  }
}
