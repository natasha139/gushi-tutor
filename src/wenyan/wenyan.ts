// 小古文 / 文言文的数据读取与纯文本工具（网页与音频脚本共用 wenyan-data.json）。
import raw from "./wenyan-data.json";

export interface WenyanYuan {
  /** 原文（照原书保留断句 "/"、注释序号 ①…、行内拼音 {dí}） */
  text: string;
  /** 出处，如「选自《民国老课本》」 */
  from?: string;
}

export interface WenyanExt {
  /** 小标题（无标题时为空） */
  h?: string;
  /** text = 句子/诗句；words = 词语表 */
  kind?: "text" | "words";
  items: string[];
}

export interface WenyanLesson {
  id: string;
  no: number;
  title: string;
  yuan: WenyanYuan[];
  notes: string[];
  trans: string[];
  ext: WenyanExt[];
  /** 原书页图 */
  pages: string[];
}

export interface WenyanBook {
  id: string;
  name: string;
  vol: string;
  tag: string;
  badge: string;
  lessons: WenyanLesson[];
}

export interface WenyanFlat {
  book: WenyanBook;
  lesson: WenyanLesson;
}

export const WENYAN_BOOKS: WenyanBook[] = (raw as unknown as { books: WenyanBook[] }).books;

export const WENYAN_FLAT: WenyanFlat[] = WENYAN_BOOKS.flatMap((book) =>
  book.lessons.map((lesson) => ({ book, lesson })),
);

export const MARKS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿";
const CN_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/** 第几课（中文数字，1→一） */
export function lessonNoLabel(no: number): string {
  if (no <= 10) return CN_NUM[no - 1];
  if (no < 20) return "十" + CN_NUM[no - 11];
  if (no === 20) return "二十";
  if (no < 30) return "二十" + CN_NUM[no - 21];
  if (no === 30) return "三十";
  if (no < 40) return "三十" + CN_NUM[no - 31];
  if (no === 40) return "四十";
  if (no < 50) return "四十" + CN_NUM[no - 41];
  if (no === 50) return "五十";
  return String(no);
}

/** 去掉注释序号、拼音括号与断句斜线，得到用来朗读 / 挖空的干净原文 */
export function yuanPlain(text: string): string {
  let out = "";
  let i = 0;
  const cs = Array.from(text);
  while (i < cs.length) {
    const ch = cs[i];
    if (ch === "{") {
      let j = i + 1;
      while (j < cs.length && cs[j] !== "}") j++;
      i = j + 1;
      continue;
    }
    if (ch === "/") {
      i++;
      continue;
    }
    if (ch === "〔") {
      let j = i + 1;
      while (j < cs.length && cs[j] !== "〕") j++;
      i = j + 1;
      continue;
    }
    if (MARKS.includes(ch)) {
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/** 一整课的原文（按「章」分段，段落之间换行） */
export function lessonPlainText(lesson: WenyanLesson): string {
  return lesson.yuan.map((y) => yuanPlain(y.text)).join("\n");
}

/** 按句末标点把一段干净原文切成句子（保留句末标点，连同紧随的引号） */
export function splitSentences(text: string): string[] {
  const cs = Array.from(text);
  const out: string[] = [];
  let buf = "";
  for (let i = 0; i < cs.length; i++) {
    const ch = cs[i];
    buf += ch;
    if ("。！？".includes(ch)) {
      while (i + 1 < cs.length && "”’".includes(cs[i + 1])) {
        buf += cs[++i];
      }
      out.push(buf);
      buf = "";
    }
  }
  if (buf.trim()) out.push(buf);
  return out;
}

export interface WyChar {
  ch: string;
  /** 行内拼音（注在该字上方） */
  py?: string;
  /** 注释序号 ①…⑩ */
  mark?: boolean;
  /** 断句斜线 */
  slash?: boolean;
}

/** 把带标记的原文解析成逐字单元，供渲染 ruby 与序号 */
export function parseYuan(text: string): WyChar[] {
  const out: WyChar[] = [];
  const cs = Array.from(text);
  let i = 0;
  while (i < cs.length) {
    const ch = cs[i];
    if (ch === "{") {
      let j = i + 1;
      let py = "";
      while (j < cs.length && cs[j] !== "}") {
        py += cs[j];
        j++;
      }
      for (let k = out.length - 1; k >= 0; k--) {
        if (!out[k].mark && !out[k].slash) {
          out[k].py = py;
          break;
        }
      }
      i = j + 1;
      continue;
    }
    if (ch === "〔") {
      let j = i + 1;
      let tok = "〔";
      while (j < cs.length && cs[j] !== "〕") {
        tok += cs[j];
        j++;
      }
      if (j < cs.length) tok += "〕";
      out.push({ ch: tok, mark: true });
      i = j + 1;
      continue;
    }
    if (MARKS.includes(ch)) {
      out.push({ ch, mark: true });
      i++;
      continue;
    }
    if (ch === "/") {
      out.push({ ch: "/", slash: true });
      i++;
      continue;
    }
    out.push({ ch });
    i++;
  }
  return out;
}