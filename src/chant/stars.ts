// 喊麦的本地记录：只存在浏览器里，不上传、不写 D1，和背诵本的复习进度互不影响。
import type { ChantLevel } from "./text";

const STARS_KEY = "gushi-tutor.chant.stars.v1";
const SETTINGS_KEY = "gushi-tutor.chant.settings.v1";

export type StarMap = Record<string, Partial<Record<ChantLevel, number>>>;

export interface ChantSettings {
  bpm: number;
  sound: boolean;
  speak: boolean;
}

export const DEFAULT_SETTINGS: ChantSettings = { bpm: 96, sound: true, speak: true };

export function loadStars(): StarMap {
  try {
    const raw = localStorage.getItem(STARS_KEY);
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

export function saveStars(map: StarMap) {
  try {
    localStorage.setItem(STARS_KEY, JSON.stringify(map));
  } catch {
    /* 浏览器禁用存储时照常玩 */
  }
}

/** 记录成绩，只升不降。返回新的星表。 */
export function recordStars(poemId: number, level: ChantLevel, stars: number): StarMap {
  const map = loadStars();
  const key = String(poemId);
  const prev = map[key] ?? {};
  const old = prev[level] ?? 0;
  map[key] = { ...prev, [level]: Math.max(old, stars) };
  saveStars(map);
  return map;
}

export function totalStars(map: StarMap, poemId: number): number {
  const rec = map[String(poemId)] ?? {};
  return Object.values(rec).reduce((a, b) => a + (b ?? 0), 0);
}

export function loadSettings(): ChantSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (!data || typeof data !== "object") return { ...DEFAULT_SETTINGS };
    return {
      bpm: Number.isFinite(data.bpm) ? Math.min(130, Math.max(70, Math.round(data.bpm))) : DEFAULT_SETTINGS.bpm,
      sound: typeof data.sound === "boolean" ? data.sound : DEFAULT_SETTINGS.sound,
      speak: typeof data.speak === "boolean" ? data.speak : DEFAULT_SETTINGS.speak,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: ChantSettings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

/**
 * 第一版先收老师这段时间排进「每周背诗计划」的诗（按周分组，来自线上 weekly_plans）。
 * 诗库里找不到的 id 会被自动跳过；以后计划更新，这里跟着补就行。
 */
export const PLAN_WEEKS: { week: string; ids: number[] }[] = [
  { week: "2026-09-07", ids: [89, 90] },
  { week: "2026-09-28", ids: [120, 92, 93] },
  { week: "2026-10-05", ids: [126, 94] },
  { week: "2026-10-12", ids: [95, 96, 97] },
  { week: "2026-10-19", ids: [99, 100] },
  { week: "2026-10-26", ids: [48, 130] },
  { week: "2026-11-02", ids: [101, 102] },
  { week: "2026-11-09", ids: [103, 105] },
  { week: "2026-11-23", ids: [104, 109] },
];

export const PLAN_IDS: number[] = PLAN_WEEKS.flatMap((w) => w.ids);

/** 把 "2026-09-07" 写成 "9月7日" */
export function weekLabel(week: string): string {
  const d = new Date(`${week}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return week;
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}