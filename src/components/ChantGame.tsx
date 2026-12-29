import React, { useEffect, useMemo, useRef, useState } from "react";
import { Poem } from "../types";
import {
  ChantLevel,
  ChantLine,
  LEVELS,
  buildChantLines,
  countBlanks,
  starsFor,
  suggestedLevel,
} from "../chant/text";
import { DrumBeat, ensureAudio, sfx } from "../chant/beat";
import {
  ChantSettings,
  PLAN_IDS,
  PLAN_WEEKS,
  StarMap,
  loadSettings,
  loadStars,
  recordStars,
  saveSettings,
  weekLabel,
} from "../chant/stars";

interface ChantGameProps {
  poems: Poem[];
  initialPoemId?: number | null;
  onExit: () => void;
}

type Phase = "idle" | "playing" | "done";

/** 0 = 还没喊，1 = 自己喊对，2 = 提示/超时揭晓 */
const UNSOLVED = 0;
const HIT = 1;
const MISSED = 2;

const CHANT_MANIFEST_URL = "/chant/manifest.json";

type ChantAudioLine = { start: number; end: number };
type ChantAudioPoem = { title: string; author: string; audio: string; lines: ChantAudioLine[]; exact: boolean };
type ChantManifest = { voice: string; rate: string; poems: Record<string, ChantAudioPoem> };

function resultText(level: ChantLevel, stars: number, hits: number, total: number): string {
  if (level === 1) return "热身完成！下一档把字挖掉，跟着鼓点喊出来。";
  if (stars === 3) return `喊对 ${hits} / ${total} 个空，背得漂亮！`;
  if (stars === 2) return `喊对 ${hits} / ${total} 个空，还差一点——再来一遍更稳。`;
  return `喊对 ${hits} / ${total} 个空，多喊两遍就熟了。`;
}

export default function ChantGame({ poems, initialPoemId, onExit }: ChantGameProps) {
  const [stars, setStars] = useState<StarMap>(() => loadStars());
  const [poemId, setPoemId] = useState<number | null>(initialPoemId ?? null);
  const [level, setLevel] = useState<ChantLevel>(() => suggestedLevel(loadStars()[String(initialPoemId)]));
  const [settings, setSettings] = useState<ChantSettings>(() => loadSettings());
  const [manifest, setManifest] = useState<ChantManifest | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [line, setLine] = useState(0);
  const [hot, setHot] = useState<{ line: number; token: number } | null>(null);
  const [status, setStatus] = useState<number[][]>([]);
  const [beat, setBeat] = useState(0);
  const [stats, setStats] = useState({ score: 0, combo: 0, maxCombo: 0, hits: 0 });
  const [result, setResult] = useState<{ stars: number; hits: number; total: number } | null>(null);

  const poem = useMemo(() => poems.find((p) => p.id === poemId), [poems, poemId]);
  const audioPoem: ChantAudioPoem | null = poem && manifest ? manifest.poems[String(poem.id)] ?? null : null;
  const lines: ChantLine[] = useMemo(
    () => (poem ? buildChantLines(poem.raw_text, String(poem.id ?? poem.title), level) : []),
    [poem, level],
  );
  const totalBlanks = useMemo(() => countBlanks(lines), [lines]);

  // 定时器与循环里读的是 ref，避免闭包拿到旧值
  const beatRef = useRef<DrumBeat | null>(null);
  const timersRef = useRef<number[]>([]);
  const playTokenRef = useRef(0);
  const phaseRef = useRef<Phase>("idle");
  const lineRef = useRef(0);
  const statusRef = useRef<number[][]>([]);
  const statsRef = useRef({ score: 0, combo: 0, maxCombo: 0, hits: 0 });
  const linesRef = useRef<ChantLine[]>(lines);
  const totalBlanksRef = useRef(totalBlanks);
  const levelRef = useRef<ChantLevel>(level);
  const poemIdRef = useRef<number | null>(poemId);
  const settingsRef = useRef(settings);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioPoemRef = useRef<ChantAudioPoem | null>(audioPoem);
  audioPoemRef.current = audioPoem;
  linesRef.current = lines;
  totalBlanksRef.current = totalBlanks;
  levelRef.current = level;
  poemIdRef.current = poemId;
  settingsRef.current = settings;

  function clearTimers() {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }

  function after(ms: number, fn: () => void) {
    timersRef.current.push(window.setTimeout(fn, Math.max(0, ms)));
  }

  function stopAll() {
    playTokenRef.current++;
    clearTimers();
    beatRef.current?.stop();
    pauseVoice();
  }

  function pauseVoice() {
    const a = audioRef.current;
    if (a && !a.paused) a.pause();
  }

  /** 播放 manifests 里某一句的录音片段；token 变了就不再自动停 */
  function playSlice(start: number, end: number, token: number) {
    const a = audioRef.current;
    if (!a) return;
    try {
      a.currentTime = start;
      void a.play().catch(() => {});
    } catch {
      return;
    }
    after((end - start) * 1000 + 80, () => {
      if (token === playTokenRef.current) a.pause();
    });
  }

  function pushStatus() {
    setStatus(statusRef.current.map((row) => [...row]));
  }

  function resetBoard() {
    stopAll();
    phaseRef.current = "idle";
    setPhase("idle");
    lineRef.current = 0;
    setLine(0);
    setHot(null);
    setBeat(0);
    statsRef.current = { score: 0, combo: 0, maxCombo: 0, hits: 0 };
    setStats({ ...statsRef.current });
    statusRef.current = linesRef.current.map((ln) => ln.tokens.map(() => UNSOLVED));
    pushStatus();
    setResult(null);
  }

  // 换诗、换关卡（lines 变了）时，把板子清干净
  useEffect(() => {
    resetBoard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  // 离开页面时收尾
  useEffect(() => {
    return () => {
      stopAll();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 拉取范读清单（云健朗读的 20 首计划诗，含每句起止时间）
  useEffect(() => {
    let alive = true;
    fetch(CHANT_MANIFEST_URL)
      .then((r) => (r.ok ? r.json() : null))
      .then((m: ChantManifest | null) => {
        if (alive && m && m.poems) setManifest(m);
      })
      .catch(() => {
        /* 没网或没清单：退化为纯鼓点，不用浏览器电音 TTS */
      });
    return () => {
      alive = false;
    };
  }, []);

  // 换诗时换一条音频；离开时停掉
  const audioSrc = audioPoem?.audio ?? null;
  useEffect(() => {
    pauseVoice();
    if (!audioSrc) {
      audioRef.current = null;
      return;
    }
    const a = new Audio(audioSrc);
    a.preload = "auto";
    audioRef.current = a;
    return () => {
      a.pause();
      if (audioRef.current === a) audioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSrc]);

  function scheduleLine(li: number, token: number) {
    if (token !== playTokenRef.current) return;
    const ls = linesRef.current;
    if (li >= ls.length) {
      finishGame();
      return;
    }
    lineRef.current = li;
    setLine(li);
    const ln = ls[li];
    pauseVoice();
    const ms = 60000 / settingsRef.current.bpm;
    const beats = Math.max(2, Math.ceil(ln.chars / 2));
    const beatDur = beats * ms * 0.92;
    const voice = settingsRef.current.speak ? audioPoemRef.current : null;
    const span = voice?.lines[li];
    const isWarmup = levelRef.current === 1;
    // 热身关跟着录音读：这一句的时长直接采用录音里那句的真实时长；其他情况用鼓点拍数
    const dur = span && isWarmup ? Math.max(300, (span.end - span.start) * 1000) : beatDur;
    const perChar = dur / Math.max(1, ln.chars);

    // 热身关：范读开 → 这句录音跟着鼓点一起响
    if (span && isWarmup) playSlice(span.start, span.end, token);

    // 逐字点亮，像跟着拍子读；挖空处整块亮起来，提醒“该喊了”
    let acc = 0;
    ln.tokens.forEach((tk, ti) => {
      const at = acc * perChar;
      acc += tk.kind === "char" ? 1 : tk.chars.length;
      after(at, () => {
        if (token === playTokenRef.current) setHot({ line: li, token: ti });
      });
    });

    // 这一句的时间走完：没点掉的空格自动揭晓，算没喊出来
    after(dur, () => {
      if (token !== playTokenRef.current) return;
      setHot(null);
      let revealed = false;
      if (levelRef.current > 1) {
        ln.tokens.forEach((tk, ti) => {
          if (tk.kind === "blank" && statusRef.current[li][ti] === UNSOLVED) {
            statusRef.current[li][ti] = MISSED;
            revealed = true;
          }
        });
        if (revealed) {
          statsRef.current.combo = 0;
          pushStatus();
          setStats({ ...statsRef.current });
          sfx("miss");
        }
      }
      let extraHold = 0;
      if (span && !isWarmup) {
        // 挖空关：先让孩子自己喊，句末揭晓后用真声把这一句读一遍做确认
        pauseVoice();
        after(160, () => {
          if (token === playTokenRef.current) playSlice(span.start, span.end, token);
        });
        extraHold = (span.end - span.start) * 1000 + 220;
      }
      const hold = (revealed ? Math.max(900, ms * 1.8) : ms * 1.1) + extraHold;
      after(hold, () => scheduleLine(li + 1, token));
    });
  }

  function startGame() {
    const ls = linesRef.current;
    if (!ls.length) return;
    ensureAudio();
    stopAll();
    const token = playTokenRef.current;
    statusRef.current = ls.map((ln) => ln.tokens.map(() => UNSOLVED));
    pushStatus();
    statsRef.current = { score: 0, combo: 0, maxCombo: 0, hits: 0 };
    setStats({ ...statsRef.current });
    setResult(null);
    setBeat(0);
    phaseRef.current = "playing";
    setPhase("playing");
    const beat = beatRef.current ?? (beatRef.current = new DrumBeat());
    beat.setBpm(settingsRef.current.bpm);
    beat.onBeat = (b) => setBeat(b % 4);
    if (settingsRef.current.sound) beat.start();
    scheduleLine(0, token);
  }

  function finishGame() {
    stopAll();
    phaseRef.current = "done";
    setPhase("done");
    setHot(null);
    const s = statsRef.current;
    const total = totalBlanksRef.current;
    const lv = levelRef.current;
    const earned = starsFor(lv, s.hits, total);
    const pid = poemIdRef.current;
    if (pid != null) setStars(recordStars(pid, lv, earned));
    setResult({ stars: earned, hits: s.hits, total });
    sfx("win");
  }

  function tapBlank(li: number, ti: number) {
    if (phaseRef.current !== "playing" || li !== lineRef.current) return;
    if (statusRef.current[li]?.[ti] !== UNSOLVED) return;
    statusRef.current[li][ti] = HIT;
    const s = statsRef.current;
    s.combo += 1;
    s.maxCombo = Math.max(s.maxCombo, s.combo);
    s.hits += 1;
    s.score += 10 + Math.min((s.combo - 1) * 2, 10);
    pushStatus();
    setStats({ ...s });
    sfx(s.combo >= 3 ? "combo" : "hit");
  }

  function revealCurrentLine() {
    if (phaseRef.current !== "playing") return;
    const li = lineRef.current;
    const ln = linesRef.current[li];
    if (!ln) return;
    let any = false;
    ln.tokens.forEach((tk, ti) => {
      if (tk.kind === "blank" && statusRef.current[li][ti] === UNSOLVED) {
        statusRef.current[li][ti] = MISSED;
        any = true;
      }
    });
    if (!any) return;
    statsRef.current.combo = 0;
    pushStatus();
    setStats({ ...statsRef.current });
    sfx("miss");
  }

  function skipLine() {
    if (phaseRef.current !== "playing") return;
    const li = lineRef.current;
    const ln = linesRef.current[li];
    if (ln) {
      let any = false;
      ln.tokens.forEach((tk, ti) => {
        if (tk.kind === "blank" && statusRef.current[li][ti] === UNSOLVED) {
          statusRef.current[li][ti] = MISSED;
          any = true;
        }
      });
      if (any) {
        statsRef.current.combo = 0;
        pushStatus();
        setStats({ ...statsRef.current });
      }
    }
    clearTimers();
    pauseVoice();
    const token = ++playTokenRef.current;
    setHot(null);
    scheduleLine(li + 1, token);
  }

  function openPoem(p: Poem) {
    if (p.id == null) return;
    stopAll();
    setPoemId(p.id);
    setLevel(suggestedLevel(stars[String(p.id)]));
  }

  function chooseLevel(l: ChantLevel) {
    if (l === level) return;
    stopAll();
    setLevel(l);
  }

  function backToPick() {
    stopAll();
    setPoemId(null);
  }

  function updateSettings(patch: Partial<ChantSettings>) {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
    saveSettings(next);
    if (patch.bpm != null) beatRef.current?.setBpm(next.bpm);
    if (patch.sound != null && beatRef.current && phaseRef.current === "playing") {
      if (next.sound) beatRef.current.start();
      else beatRef.current.stop();
    }
  }

  // 键盘：空格 开始/停下，H 提示本句，N 或 → 下一句
  const keyRef = useRef({ startGame, resetBoard, revealCurrentLine, skipLine });
  keyRef.current = { startGame, resetBoard, revealCurrentLine, skipLine };
  useEffect(() => {
    if (poemId == null) return;
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const h = keyRef.current;
      if (e.key === "h" || e.key === "H") {
        e.preventDefault();
        h.revealCurrentLine();
      } else if (e.key === "n" || e.key === "N" || e.key === "ArrowRight") {
        e.preventDefault();
        h.skipLine();
      } else if (e.key === " ") {
        e.preventDefault();
        if (phaseRef.current === "playing") h.resetBoard();
        else h.startGame();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [poemId]);

  const byId = new Map<number, Poem>();
  poems.forEach((p) => {
    if (p.id != null) byId.set(p.id, p);
  });

  // ———————————————————— 选诗页 ————————————————————
  function renderRow(p: Poem) {
    const rec = stars[String(p.id)] ?? {};
    const count = LEVELS.reduce((n, l) => n + (rec[l.level] ?? 0), 0);
    return (
      <button type="button" key={p.id} className="chant-row" onClick={() => openPoem(p)}>
        <span className="chant-row-name">
          <b>{p.title}</b>
          <small>
            {p.author}
            {manifest?.poems[String(p.id)] ? " · 🔉 有范读" : ""}
          </small>
        </span>
        <span className="chant-dots" aria-label={`已得 ${count} 颗星`}>
          {LEVELS.map((l) => {
            const s = rec[l.level] ?? 0;
            return <i key={l.level} className={s ? `s${s}` : ""} />;
          })}
        </span>
      </button>
    );
  }

  if (poemId == null || !poem) {
    const planIdSet = new Set(PLAN_IDS);
    const planCount = PLAN_IDS.filter((id) => byId.has(id)).length;
    const others = poems.filter((p) => p.id != null && !planIdSet.has(p.id));
    return (
      <section className="chant" aria-label="喊麦背诵">
        <div className="chant-top">
          <button type="button" className="chant-ghost" onClick={onExit}>
            ← 返回背诵本
          </button>
        </div>
        <div className="chant-head">
          <span className="chant-eyebrow">跟着鼓点大声读 · 把字挖掉喊出来</span>
          <h2>🥁 喊麦背诵</h2>
          <p>
            先跟着鼓点把诗读顺，再一档一档把字挖掉，跟着拍子喊出来。星星只记在这台设备上，不改变背诵本的复习安排。
          </p>
        </div>
        <h3 className="chant-h3">
          背诵计划里的诗 <small>{planCount} 首</small>
        </h3>
        {PLAN_WEEKS.map(({ week, ids }) => {
          const items = ids.map((id) => byId.get(id)).filter((p): p is Poem => !!p);
          if (!items.length) return null;
          return (
            <div className="chant-week" key={week}>
              <span className="chant-week-label">{weekLabel(week)} 那周</span>
              <div className="chant-rows">{items.map(renderRow)}</div>
            </div>
          );
        })}
        {others.length > 0 && (
          <details className="chant-more">
            <summary>其他古诗（{others.length} 首）</summary>
            <div className="chant-rows">{others.map(renderRow)}</div>
          </details>
        )}
      </section>
    );
  }

  // ———————————————————— 喊麦页 ————————————————————
  const record = stars[String(poem.id)] ?? {};
  const levelInfo = LEVELS.find((l) => l.level === level) ?? LEVELS[0];
  const nextLevel = LEVELS.find((l) => l.level === level + 1);
  const shownLine = Math.min(line + 1, lines.length);

  return (
    <section className="chant" aria-label="喊麦背诵">
      <div className="chant-top">
        <button type="button" className="chant-ghost" onClick={backToPick}>
          ← 换一首
        </button>
        <div className="chant-top-title">
          <h2>《{poem.title}》</h2>
          <span>{poem.author}</span>
        </div>
        <div className="chant-beats" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={phase === "playing" && beat === i ? "on" : ""} />
          ))}
        </div>
      </div>

      <div className="chant-levels" role="tablist" aria-label="关卡">
        {LEVELS.map((L) => {
          const s = record[L.level] ?? 0;
          return (
            <button
              key={L.level}
              type="button"
              role="tab"
              aria-selected={level === L.level}
              onClick={() => chooseLevel(L.level)}
            >
              <b>{L.name}</b>
              <span className="chant-tabstars" aria-label={`${s} 颗星`}>
                {"★".repeat(s)}
                {"☆".repeat(3 - s)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="chant-tip">{levelInfo.tip}</p>

      <div className="chant-stage" aria-live="off">
        {lines.map((ln, li) => {
          const isCur = li === line && phase !== "done";
          return (
            <div
              key={li}
              className={`chant-line${isCur ? " is-current" : ""}${li < line ? " is-past" : ""}${
                isCur && phase === "playing" ? " is-playing" : ""
              }`}
            >
              {ln.pre && <span className="chant-punc">{ln.pre}</span>}
              {ln.tokens.map((tk, ti) => {
                const isHot = hot?.line === li && hot?.token === ti;
                if (tk.kind === "char") {
                  return (
                    <span key={ti} className={`chant-ch${isHot ? " is-hot" : ""}`}>
                      {tk.chars}
                      {tk.post && <span className="chant-punc">{tk.post}</span>}
                    </span>
                  );
                }
                const st = status[li]?.[ti] ?? UNSOLVED;
                return (
                  <button
                    key={ti}
                    type="button"
                    className={`chant-blank${st === HIT ? " is-hit" : st === MISSED ? " is-miss" : ""}${
                      isHot ? " is-hot" : ""
                    }`}
                    disabled={phase !== "playing" || li !== line || st !== UNSOLVED}
                    onClick={() => tapBlank(li, ti)}
                    aria-label={st ? `已揭晓：${tk.chars}` : `空格，${tk.chars.length} 个字，喊出来后点一下`}
                  >
                    <span className={`chant-fill${st ? " is-on" : ""}`}>{tk.chars}</span>
                    {tk.post && <span className="chant-punc">{tk.post}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {phase === "done" && result && (
        <div className="chant-result" role="status">
          <p className="chant-result-stars" aria-label={`获得 ${result.stars} 颗星`}>
            {"★".repeat(result.stars)}
            <span>{"☆".repeat(3 - result.stars)}</span>
          </p>
          <p>{resultText(level, result.stars, result.hits, result.total)}</p>
          <div className="chant-controls">
            <button type="button" onClick={startGame}>
              ↻ 再来一遍
            </button>
            {nextLevel && (
              <button type="button" className="chant-primary" onClick={() => chooseLevel(nextLevel.level)}>
                下一档：{nextLevel.name} →
              </button>
            )}
            <button type="button" onClick={backToPick}>
              换一首
            </button>
          </div>
        </div>
      )}

      <div className="chant-hud">
        <span>
          第 <b>{shownLine}</b> / {lines.length} 句
        </span>
        {level > 1 && (
          <span>
            已喊对 <b>{stats.hits}</b> / {totalBlanks} 个空
          </span>
        )}
        <span>
          得分 <b>{stats.score}</b>
        </span>
        {stats.combo >= 2 && (
          <span className="chant-combo" key={stats.combo}>
            连喊 ×{stats.combo}
          </span>
        )}
      </div>

      <div className="chant-controls">
        <button type="button" className="chant-primary" onClick={phase === "playing" ? resetBoard : startGame}>
          {phase === "playing" ? "⏹ 停下来" : phase === "done" ? "↻ 再来一遍" : "▶ 开始喊麦"}
        </button>
        {level > 1 && (
          <button type="button" onClick={revealCurrentLine} disabled={phase !== "playing"}>
            💡 提示本句
          </button>
        )}
        <button type="button" onClick={skipLine} disabled={phase !== "playing"}>
          下一句 ⏭
        </button>
      </div>

      <div className="chant-settings">
        <button
          type="button"
          aria-pressed={settings.sound}
          onClick={() => updateSettings({ sound: !settings.sound })}
        >
          🥁 鼓点：{settings.sound ? "开" : "关"}
        </button>
        <button
          type="button"
          aria-pressed={settings.speak}
          disabled={!audioPoem}
          title={audioPoem ? "云健朗读：热身关跟着录音读，挖空关句末揭晓后读一遍" : "这首还没有范读录音"}
          onClick={() => updateSettings({ speak: !settings.speak })}
        >
          🗣 范读：{!audioPoem ? "暂无录音" : settings.speak ? "开" : "关"}
        </button>
        <label className="chant-bpm">
          鼓点速度
          <input
            type="range"
            min={70}
            max={130}
            step={2}
            value={settings.bpm}
            onChange={(e) => updateSettings({ bpm: Number(e.target.value) })}
          />
          <b>{settings.bpm}</b>
        </label>
        <span className="chant-note">鼓点响起后：喊出空格里的字，马上点一下它 · 空格键 开始/停 · H 提示 · N 下一句</span>
      </div>
    </section>
  );
}