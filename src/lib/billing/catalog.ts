// 服务端商品目录：价格与权益规格的唯一权威来源，客户端金额一律忽略。
export type SkuId = 'single_report' | 'bundle_8_reports_90d';

export interface SkuDefinition {
  sku: SkuId;
  name: string;
  amountCents: number;
  currency: 'CNY';
  reportCredits: number;
  validDays: number | null;
}

export class UnknownSkuError extends Error {
  constructor(sku: string) {
    super(`未知商品：${sku}`);
    this.name = 'UnknownSkuError';
  }
}

const SKU_DEFINITIONS: readonly SkuDefinition[] = [
  {
    sku: 'single_report',
    name: '单篇详细报告',
    amountCents: 9900,
    currency: 'CNY',
    reportCredits: 1,
    validDays: null,
  },
  {
    sku: 'bundle_8_reports_90d',
    name: '8 篇详细报告（90 天）',
    amountCents: 69900,
    currency: 'CNY',
    reportCredits: 8,
    validDays: 90,
  },
];

const SKU_INDEX = new Map(SKU_DEFINITIONS.map((definition) => [definition.sku, definition]));

export function listSkuDefinitions(): SkuDefinition[] {
  return [...SKU_DEFINITIONS];
}

export function getSkuDefinition(sku: string): SkuDefinition {
  const definition = SKU_INDEX.get(sku as SkuId);
  if (!definition) throw new UnknownSkuError(sku);
  return definition;
}
