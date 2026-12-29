// 喊麦背诵的纯文本逻辑：把一首诗拆成可跟读的句子，再按关卡挖空。
// 不依赖浏览器 API，方便单独测试。

export type ChantLevel = 1 | 2 | 3 | 4 | 5;

export interface LevelInfo {
  level: ChantLevel;
  name: string;
  short: string;
  tip: string;
  /** 挖空比例，0 表示整句跟读，1 表示只留第一个字 */
  ratio: number;
}

export const LEVELS: LevelInfo[] = [
  { level: 1, name: "鼓点跟读", short: "热身", tip: "跟着鼓点一句一句大声读，把嘴读顺。", ratio: 0 },
  { level: 2, name: "挖空·初", short: "挖空·初", tip: "每句藏一两个字，跟着鼓点喊出来，喊完点一下空格。", ratio: 0.22 },
  { level: 3, name: "挖空·进", short: "挖空·进", tip: "藏得更多了，照样跟着鼓点喊出来。", ratio: 0.36 },
  { level: 4, name: "挖空·半", short: "挖空·半", tip: "半句留白，靠背，喊完点空格。", ratio: 0.6 },
  { level: 5, name: "极限背", short: "极限背", tip: "每句只留第一个字，剩下的全靠喊。", ratio: 1 },
];

export interface ChantToken {
  kind: "char" | "blank";
  /** char 为单个字；blank 为被挖掉的一整组字 */
  chars: string;
  /** 紧跟其后的标点 */
  post: string;
}

export interface ChantLine {
  /** 句首标点（如开引号） */
  pre: string;
  tokens: ChantToken[];
  /** 汉字个数 */
  chars: number;
  /** 朗读用的整句文本（不含多余标点） */
  speak: string;
}

export interface Clause {
  pre: string;
  text: string;
  post: string;
}

const SEPARATORS = new Set(Array.from("，。！？；：、,.!?;:"));
const OPENERS = new Set(Array.from("“‘《（(「『【["));
const CLOSERS = new Set(Array.from("”’》）」』】]"));

export function isHan(ch: string): boolean {
  return /[\u3400-\u9fff]/.test(ch);
}

/** 把 raw_text 按标点和换行切成一组一组的小句，标点跟随在句尾。 */
export function splitClauses(raw: string): Clause[] {
  const out: Clause[] = [];
  let pre = "";
  let buf = "";
  let lastPostTarget: Clause | null = null;

  const flush = (post: string) => {
    if (!buf) return false;
    const clause: Clause = { pre, text: buf, post };
    out.push(clause);
    lastPostTarget = clause;
    pre = "";
    buf = "";
    return true;
  };

  for (const ch of String(raw || "").replace(/\r/g, "")) {
    if (ch === "\n") {
      flush("");
      continue;
    }
    if (isHan(ch) || /[A-Za-z0-9]/.test(ch)) {
      buf += ch;
      continue;
    }
    if (SEPARATORS.has(ch) || CLOSERS.has(ch)) {
      if (flush(ch)) continue;
      // 前面没有新句，说明是连着两个标点（例如 “？！”）或孤立的闭引号
      if (lastPostTarget) lastPostTarget.post += ch;
      else if (out.length) out[out.length - 1].post += ch;
      else pre += ch;
      continue;
    }
    if (OPENERS.has(ch)) {
      // 开引号并到下一句的句首
      flush("");
      pre += ch;
      continue;
    }
    // 空格、破折号等夹在句中的符号：有句子就挂到句尾，否则丢弃
    if (!buf && out.length) out[out.length - 1].post += ch;
  }
  flush("");
  return out;
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 为一句话生成挖空标记。第一个字永远保留，作为回忆的锚点。
 * 同一个 seed 每次得到相同结果（换关卡或换诗才变）。
 */
export function pickMask(len: number, level: ChantLevel | number, seed: number): boolean[] {
  const flags = new Array<boolean>(Math.max(0, len)).fill(false);
  if (level <= 1 || len < 2) return flags;
  if (level >= 5) {
    for (let i = 1; i < len; i++) flags[i] = true;
    return flags;
  }
  const ratio = level === 2 ? 0.22 : level === 3 ? 0.36 : 0.6;
  let k = Math.max(1, Math.round(len * ratio));
  k = Math.min(k, len - 1);
  const pool: number[] = [];
  for (let i = 1; i < len; i++) pool.push(i);
  let s = (seed >>> 0) || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let t = 0; t < k && pool.length; t++) {
    const j = Math.floor(rnd() * pool.length);
    flags[pool.splice(j, 1)[0]] = true;
  }
  return flags;
}

/** 把诗句切成逐字的 token，被挖空的连续字合并成一个空格。 */
export function buildChantLines(raw: string, poemKey: string, level: ChantLevel | number): ChantLine[] {
  return splitClauses(raw).map((clause, li) => {
    const chars = Array.from(clause.text);
    const n = chars.length;
    const flags = pickMask(n, level, hashStr(`${poemKey}|${li}|${level}`));
    const tokens: ChantToken[] = [];
    let i = 0;
    while (i < n) {
      if (!flags[i]) {
        tokens.push({ kind: "char", chars: chars[i], post: i === n - 1 ? clause.post : "" });
        i++;
      } else {
        let g = "";
        while (i < n && flags[i]) {
          g += chars[i];
          i++;
        }
        tokens.push({ kind: "blank", chars: g, post: i === n ? clause.post : "" });
      }
    }
    return {
      pre: clause.pre,
      tokens,
      chars: n,
      speak: clause.text,
    };
  });
}

export function countBlanks(lines: ChantLine[]): number {
  let n = 0;
  for (const line of lines) {
    for (const t of line.tokens) if (t.kind === "blank") n++;
  }
  return n;
}

/** 统计一句话里还剩几个没喊出来的空。 */
export function pendingBlanks(line: ChantLine, status: number[]): number {
  let n = 0;
  line.tokens.forEach((t, i) => {
    if (t.kind === "blank" && (status[i] ?? 0) === 0) n++;
  });
  return n;
}

/** 默认进入哪一档：从热身开始，通关过的往后找第一档没拿到三星的。 */
export function suggestedLevel(record?: Partial<Record<ChantLevel, number>>): ChantLevel {
  if (!record) return 1;
  for (const lv of LEVELS) {
    const s = record[lv.level] ?? 0;
    if (s === 0) return lv.level;
  }
  return 5;
}

export function starsFor(level: ChantLevel, hits: number, total: number): number {
  if (level === 1) return 1;
  if (!total) return 1;
  const rate = hits / total;
  if (rate >= 0.85) return 3;
  if (rate >= 0.5) return 2;
  return 1;
}