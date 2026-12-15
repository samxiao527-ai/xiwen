// 可复核作文组 fixtures：三篇作文，人工可逐条核对分析结论与原文。
//
// 种植的问题（供人工复核对照，不作为断言硬编码）：
// - 重复问题1「手法罗列先于意义分析」（analysis）：作文A 第1稿、作文B 均有；
//   作文C 通篇先评价意义再引手法（例外）；作文A 第2稿已改善（进步）。
// - 重复问题2「引文后缺少对引文功能的解释」（textual_evidence）：作文A 两稿、作文B 均有；
//   作文C 每处引用后都解释功能（例外）。
// - 进步：作文A 第2稿段间衔接明显改善（structure improved），但引文问题依旧（persistent）。
//
// 该模块同时被 tests/e2e（Playwright，Node）与 scripts/acceptance.ts（tsx）引用，
// 禁止引入 '@/…' 路径别名或 server-only 依赖。

export interface FixtureRevisionInput {
  revisionNumber: number;
  input: Record<string, unknown>;
}

export interface FixtureEssay {
  key: 'essayA' | 'essayB' | 'essayC';
  title: string;
  course: 'language_literature';
  level: 'SL' | 'HL';
  assessmentType: 'paper1' | 'paper2';
  revisions: FixtureRevisionInput[];
}

const PAPER2_SHARED = {
  course: 'language_literature',
  level: 'SL',
  assessmentType: 'paper2',
  question: '比较两部作品如何表现孤独。',
};

const ESSAY_A_REV1 = [
  '在《夜色》中，作者使用了第一人称视角，使用了大量意象，使用了短句。在《灯塔》中，作者使用了象征手法，使用了对比，使用了倒叙。两部作品都写了孤独这个主题。',
  '《夜色》中写道：“城市像一只合拢的拳头”。《灯塔》中写道：“他数着潮声，像数着欠下的债”。这些句子都是比喻，所以很形象。',
  '《夜色》的结尾使用了省略号，《灯塔》的结尾使用了重复的句型。总之两部作品都使用了各种手法表现孤独，所以孤独是它们共同的主题。',
].join('\n\n');

const ESSAY_A_REV2 = [
  '《夜色》以第一人称视角呈现孤独：叙述者“我”在深夜的街道上观察路人，读者只能看到“我”看到的东西，这种视角的限制让孤独成为无法被分担的体验。其次，《灯塔》用象征手法把孤独具体化：守灯人日复一日地面对大海，灯光象征着他与外界唯一的联系。',
  '《夜色》中写道：“城市像一只合拢的拳头”。《灯塔》中写道：“他数着潮声，像数着欠下的债”。',
  '因此，虽然两部作品的叙事策略不同，《夜色》向内挖掘孤独的内在质地，《灯塔》向外寻找孤独的形态，但都把孤独写成了人与世界之间固定的距离。',
].join('\n\n');

const ESSAY_B_REV1 = [
  '《围城》使用了反讽，使用了比喻，使用了对话。《夜色》使用了意象，使用了短句，使用了第一人称。两部作品都描写了人与人之间的隔离。',
  '《围城》中写道：“城里的人想出去，城外的人想进来”。《夜色》中写道：“路灯把影子拉得很长”。这些都是作品中最有名的句子。',
  '《围城》使用了婚姻作为隔离的隐喻，《夜色》使用了黑夜作为隔离的背景。两部作品都使用了手法，所以隔离是它们共同的主题。',
].join('\n\n');

const ESSAY_C_SOURCE = '深夜的便利店亮着白光。店员反复擦拭已经干净的柜台。一个穿雨衣的人站在杂志架前，把同一本杂志翻了七遍，没有买。门外，雨把街道洗成一条黑色的河。';

const ESSAY_C_CONTENT = [
  '文段通过重复细节表现都市人的孤独。店员“反复擦拭已经干净的柜台”：这一动作没有实际对象，柜台“已经干净”，暗示时间在此失去意义，劳动变成排遣孤独的方式，孤独从行为本身中显露出来。',
  '其次，“把同一本杂志翻了七遍，没有买”以数字量化孤独：翻杂志的人并非为了阅读，而是借杂志的存在证明自己与世界的联系；翻阅是接近，“没有买”是拒绝深入，这正是都市人际关系的缩影。',
  '结尾“雨把街道洗成一条黑色的河”把街道写成隔绝两岸的水面，雨衣人站在光亮的便利店内，却与窗外的“河”隔岸相望。作者以冷暖光线的对照收束全段，孤独被写成一种干净的、无人打扰的隔绝。',
].join('\n\n');

export const ESSAY_GROUP_FIXTURES: FixtureEssay[] = [
  {
    key: 'essayA',
    title: '高压下的孤独：《夜色》与《灯塔》比较',
    course: 'language_literature',
    level: 'SL',
    assessmentType: 'paper2',
    revisions: [
      { revisionNumber: 1, input: { ...PAPER2_SHARED, works: ['夜色', '灯塔'], content: ESSAY_A_REV1 } },
      { revisionNumber: 2, input: { ...PAPER2_SHARED, works: ['夜色', '灯塔'], content: ESSAY_A_REV2 } },
    ],
  },
  {
    key: 'essayB',
    title: '隔离中的自我：《夜色》与《围城》比较',
    course: 'language_literature',
    level: 'SL',
    assessmentType: 'paper2',
    revisions: [
      { revisionNumber: 1, input: { ...PAPER2_SHARED, works: ['夜色', '围城'], content: ESSAY_B_REV1 } },
    ],
  },
  {
    key: 'essayC',
    title: '便利店之光：一段细节描写分析',
    course: 'language_literature',
    level: 'HL',
    assessmentType: 'paper1',
    revisions: [
      {
        revisionNumber: 1,
        input: {
          course: 'language_literature',
          level: 'HL',
          assessmentType: 'paper1',
          responses: [{ sourceText: ESSAY_C_SOURCE, guidingQuestion: '作者如何通过细节描写表现都市人的孤独？', content: ESSAY_C_CONTENT }],
        },
      },
    ],
  },
];

export interface SeededEssayGroup {
  essayIds: Record<FixtureEssay['key'], string>;
  revisionIds: Record<FixtureEssay['key'], string[]>;
}

// 各稿原文（acceptance 用于校验分析证据逐字出自原文）。
export function fixtureRevisionContent(essay: FixtureEssay, revisionNumber: number): string {
  const revision = essay.revisions.find((item) => item.revisionNumber === revisionNumber);
  if (!revision) throw new Error(`fixture ${essay.key} 缺少第 ${revisionNumber} 稿`);
  const input = revision.input as { content?: string; responses?: Array<{ content: string }> };
  if (typeof input.content === 'string') return input.content;
  const first = input.responses?.[0];
  if (!first) throw new Error(`fixture ${essay.key} 第 ${revisionNumber} 稿缺少正文`);
  return first.content;
}
