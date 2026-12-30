// 看图写话范文的数据读取与纯文本工具（网页和音频脚本共用同一份 kanji-data.json）。
import raw from "./kanji-data.json";

export type HlColor = "y" | "g" | "b" | "p" | "v";

export interface KanjiRun {
  /** 文本片段 */
  t: string;
  /** 好词高亮：y 黄 / g 绿 / b 蓝 / p 粉 / v 紫 */
  hl?: HlColor;
  /** 逐字拼音，与 Array.from(t) 一一对齐，空串表示这个字不注音 */
  py?: string[];
  /** 写作要求里标红的重点词 */
  em?: boolean;
}

export interface KanjiSentence {
  runs: KanjiRun[];
}

export interface KanjiParagraph {
  sentences: KanjiSentence[];
}

export interface KanjiArticle {
  id: string;
  seq: number;
  title: string;
  /** 插图（裁好的原书插图） */
  image: string;
  /** 整页原书扫描 */
  page: string;
  refWords: string;
  /** 写作要求：每条一行，行内是若干片段 */
  prompt: KanjiRun[][];
  paragraphs: KanjiParagraph[];
}

export interface KanjiUnit {
  unit: number;
  name: string;
  articles: KanjiArticle[];
}

export interface KanjiVolume {
  /** 册次简称：二上 / 二下 */
  id: string;
  label: string;
  units: KanjiUnit[];
}

export interface KanjiInfo {
  a: KanjiArticle;
  vol: KanjiVolume;
  unit: KanjiUnit;
  /** 例：第七单元 */
  unitLabel: string;
  /** 例：二上 · 第七单元 看图写故事 */
  fullLabel: string;
}

const CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export const KANJI_VOLUMES: KanjiVolume[] = (raw as unknown as { volumes: KanjiVolume[] }).volumes;

export const KANJI_FLAT: KanjiInfo[] = KANJI_VOLUMES.flatMap((vol) =>
  vol.units.flatMap((unit) => {
    const unitLabel = `第${CN_NUM[unit.unit - 1] ?? unit.unit}单元`;
    return unit.articles.map((a) => ({
      a,
      vol,
      unit,
      unitLabel,
      fullLabel: `${vol.id} · ${unitLabel} ${unit.name}`,
    }));
  }),
);

export function sentenceText(s: KanjiSentence): string {
  return s.runs.map((r) => r.t).join("");
}

/** 范文全文：段内句子连写，段与段之间换行（供喊麦挖空用） */
export function kanjiChantText(a: KanjiArticle): string {
  return a.paragraphs.map((p) => p.sentences.map(sentenceText).join("")).join("\n");
}

export function articleText(a: KanjiArticle): string {
  return a.paragraphs.map((p) => p.sentences.map(sentenceText).join("")).join("\n");
}

export function promptLines(a: KanjiArticle): string[][] {
  return a.prompt.map((line) => line.map((r) => r.t));
}

/** 该篇所有句子（按阅读顺序），key 为「段-句」 */
export function articleSentences(a: KanjiArticle): { key: string; text: string; s: KanjiSentence }[] {
  const out: { key: string; text: string; s: KanjiSentence }[] = [];
  a.paragraphs.forEach((p, pi) =>
    p.sentences.forEach((s, si) => out.push({ key: `${pi}-${si}`, text: sentenceText(s), s })),
  );
  return out;
}