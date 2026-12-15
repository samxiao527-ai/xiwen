// 知识资料版权闸门：公开收费上线前，任何标记为 commercial_ready 的资料
// 必须在 manifest 中给出可核查的公开商业使用依据；未取得依据的内部试点
// 资料只能保持 internal_pilot，由上线闸门（requireCommercial）拦截。
export class KnowledgeRightsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeRightsError';
  }
}

export interface KnowledgeSourceRights {
  id: string;
  status: string;
  rightsStatus: string;
  commercialUseBasis?: string | null;
}

export interface KnowledgeRightsManifest {
  sources: KnowledgeSourceRights[];
}

const KNOWN_RIGHTS_STATUSES = new Set(['internal_pilot', 'licensed', 'commercial_ready']);

function hasCommercialBasis(source: KnowledgeSourceRights): boolean {
  return typeof source.commercialUseBasis === 'string' && source.commercialUseBasis.trim().length > 0;
}

export function findCommercialBlockers(manifest: KnowledgeRightsManifest): string[] {
  return manifest.sources
    .filter((source) => source.status === 'active')
    .filter((source) => source.rightsStatus !== 'commercial_ready' || !hasCommercialBasis(source))
    .map((source) => source.id);
}

export function assertKnowledgeRights(
  manifest: KnowledgeRightsManifest,
  { requireCommercial = false }: { requireCommercial?: boolean } = {},
): void {
  for (const source of manifest.sources) {
    if (!KNOWN_RIGHTS_STATUSES.has(source.rightsStatus)) {
      throw new KnowledgeRightsError(
        `来源 ${source.id} 的 rightsStatus "${source.rightsStatus}" 无法识别；允许值：${[...KNOWN_RIGHTS_STATUSES].join(' / ')}`,
      );
    }
    if (source.rightsStatus === 'commercial_ready' && !hasCommercialBasis(source)) {
      throw new KnowledgeRightsError(
        `来源 ${source.id} 标记为 commercial_ready 但缺少 commercialUseBasis；取得公开商业使用依据前只能保持 internal_pilot`,
      );
    }
  }
  if (requireCommercial) {
    const blockers = findCommercialBlockers(manifest);
    if (blockers.length > 0) {
      throw new KnowledgeRightsError(
        `以下在用来源未取得公开商业使用依据，公开收费版本必须取得授权或替换后重新导入：${blockers.join('、')}`,
      );
    }
  }
}
