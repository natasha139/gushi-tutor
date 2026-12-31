import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  WENYAN_BOOKS,
  WENYAN_FLAT,
  WenyanLesson,
  WyChar,
  parseYuan,
  splitSentences,
  yuanPlain,
  lessonPlainText,
  lessonNoLabel,
} from "../wenyan/wenyan";
import { hashStr, isHan, pickMask, splitClauses } from "../chant/text";

type MaskLevel = 0 | 2 | 4 | 5;
const MASK_OPTIONS: { level: MaskLevel; label: string }[] = [
  { level: 0, label: "原样" },
  { level: 2, label: "遮一遮" },
  { level: 4, label: "遮一半" },
  { level: 5, label: "只留开头" },
];
const CIRCLE = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿";

type ManifestLine = { start: number; end: number };
type ManifestEntry = { title: string; author: string; audio: string; lines: ManifestLine[]; exact: boolean };
type Manifest = { poems: Record<string, ManifestEntry> };

interface Props {
  initialId?: string | null;
  /** 点「🥁 喊麦背诵」：进喊麦页并直接打开这一篇 */
  onChant: (key: string) => void;
  onExit: () => void;
}

/** 把一章原文的逐字单元按句末标点切成句子 */
function splitWySentences(chars: WyChar[]): WyChar[][] {
  const out: WyChar[][] = [];
  let buf: WyChar[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    buf.push(c);
    if ("。！？".includes(c.ch)) {
      while (i + 1 < chars.length && "”’".includes(chars[i + 1].ch)) {
        buf.push(chars[++i]);
      }
      out.push(buf);
      buf = [];
    }
  }
  if (buf.length) out.push(buf);
  return out;
}

export default function WenyanStudy({ initialId, onChant, onExit }: Props) {
  const [selId, setSelId] = useState<string | null>(initialId ?? null);
  const [mask, setMask] = useState<MaskLevel>(0);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [zoom, setZoom] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [playing, setPlaying] = useState<number | null>(null); // 正在播的句子下标；-1 = 整篇
  const [cur, setCur] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const stopAtRef = useRef<number | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/chant/manifest.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((m: Manifest | null) => {
        if (alive && m && m.poems) setManifest(m);
      })
      .catch(() => {
        /* 没有清单：只显示原文 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const flat = selId ? WENYAN_FLAT.find((x) => x.lesson.id === selId) ?? null : null;
  const lesson: WenyanLesson | null = flat?.lesson ?? null;
  const entry = selId && manifest ? manifest.poems[`wenyan-${selId}`] ?? null : null;
  const audioSrc = entry?.audio ?? null;

  // 原文：按章切句，逐字单元
  const chapters = useMemo(() => {
    if (!lesson) return [];
    return lesson.yuan.map((y) => splitWySentences(parseYuan(y.text)));
  }, [lesson]);

  // 所有句子（按顺序），key 为「章-句」
  const sentenceList = useMemo(() => {
    if (!lesson) return [];
    const out: { key: string; text: string; chapter: number }[] = [];
    lesson.yuan.forEach((y, ci) => {
      splitSentences(yuanPlain(y.text)).forEach((s, si) => out.push({ key: `${ci}-${si}`, text: s, chapter: ci }));
    });
    return out;
  }, [lesson]);

  // 每个句子对应到范读清单里的小句区间（清单按小句切，和喊麦一致）
  const spans = useMemo(() => {
    const acc: { start: number; end: number }[] = [];
    let k = 0;
    for (const s of sentenceList) {
      const n = Math.max(1, splitClauses(s.text).length);
      acc.push({ start: k, end: k + n - 1 });
      k += n;
    }
    return acc;
  }, [sentenceList]);

  const spanOf = (i: number): ManifestLine | null => {
    const lines = entry?.lines;
    if (!lines || !lines.length) return null;
    const sp = spans[i];
    if (sp && lines[sp.start] && lines[sp.end]) return { start: lines[sp.start].start, end: lines[sp.end].end };
    return lines[i] ?? null;
  };

  useEffect(() => {
    stopAtRef.current = null;
    setPlaying(null);
    setCur(null);
    setRevealed([]);
    setZoom(false);
  }, [selId]);

  useEffect(() => {
    if (!audioSrc) {
      audioRef.current = null;
      return;
    }
    const a = new Audio(audioSrc);
    a.preload = "auto";
    audioRef.current = a;
    const onTime = () => {
      const stop = stopAtRef.current;
      if (stop != null && a.currentTime >= stop) {
        a.pause();
        stopAtRef.current = null;
        setPlaying(null);
        setCur(null);
        return;
      }
      const lines = entry?.lines ?? [];
      let ci = -1;
      for (let i = 0; i < lines.length; i++) {
        if (a.currentTime >= lines[i].start - 0.03 && a.currentTime < lines[i].end + 0.04) {
          ci = i;
          break;
        }
      }
      if (ci < 0 || ci >= lines.length) {
        setCur(null);
        return;
      }
      const si = spans.findIndex((sp) => ci >= sp.start && ci <= sp.end);
      setCur(si >= 0 ? si : null);
    };
    const onEnded = () => {
      setPlaying(null);
      setCur(null);
    };
    a.addEventListener("timeupdate", onTime);
    a.addEventListener("ended", onEnded);
    return () => {
      a.removeEventListener("timeupdate", onTime);
      a.removeEventListener("ended", onEnded);
      a.pause();
      if (audioRef.current === a) audioRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioSrc]);

  function pause() {
    const a = audioRef.current;
    if (a) a.pause();
    stopAtRef.current = null;
    setPlaying(null);
    setCur(null);
  }

  function playAll() {
    const a = audioRef.current;
    if (!a) return;
    if (playing != null) {
      pause();
      return;
    }
    stopAtRef.current = null;
    try {
      a.currentTime = 0;
    } catch {
      /* 元数据未就绪也能直接播 */
    }
    setPlaying(-1);
    void a.play().catch(() => setPlaying(null));
  }

  function playSentence(i: number) {
    const a = audioRef.current;
    const sp = spanOf(i);
    if (!a || !sp) return;
    if (playing === i) {
      pause();
      return;
    }
    try {
      a.currentTime = Math.max(0, sp.start - 0.02);
    } catch {
      return;
    }
    stopAtRef.current = sp.end + 0.05;
    setPlaying(i);
    setCur(i);
    void a.play().catch(() => {
      setPlaying(null);
      setCur(null);
    });
  }

  function reveal(key: string) {
    setRevealed((prev) => (prev.includes(key) ? prev : [...prev, key]));
  }

  // ———————————————————— 列表页 ————————————————————
  if (!flat || !lesson) {
    const total = WENYAN_FLAT.length;
    return (
      <section className="wy" aria-label="小古文">
        <div className="wy-top">
          <button type="button" className="wy-ghost" onClick={onExit}>
            ← 返回背诵本
          </button>
        </div>
        <div className="wy-head">
          <span className="wy-eyebrow">文言文 · 小古文：先听读顺，再遮字背、跟鼓点喊</span>
          <h2>📜 小古文 · 文言文</h2>
          <p>
            照原书搬进来的文言文和小古文：原文（保留原书的断句斜线、注释序号和行内拼音）、注释、译文、原书页图，还有折叠的拓展小知识。原文可以听云健范读、点句听、遮字背、跟鼓点喊出来。现在收录 {total} 篇，以后按册、按集继续往里加。
          </p>
        </div>
        {WENYAN_BOOKS.map((book) => (
          <div key={book.id} className="wy-book">
            <h3 className="wy-book-title">
              <span className="wy-book-badge">{book.badge}</span>
              <small>
                {book.tag} · {book.lessons.length} 篇
              </small>
            </h3>
            <div className="wy-cards">
              {book.lessons.map((l) => (
                <button type="button" key={l.id} className="wy-card" onClick={() => setSelId(l.id)}>
                  <span className="wy-card-no">
                    第 {l.no} {book.id.startsWith("xhs") ? "篇" : "课"}
                  </span>
                  <b>{l.title}</b>
                  <small>{l.yuan.length > 1 ? `${l.yuan.length} 章` : l.yuan[0]?.from ?? ""}</small>
                  <span className="wy-card-go">去读原文 →</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
    );
  }

  // ———————————————————— 详情页 ————————————————————
  const shownAll = revealed.includes("*");
  const unitWord = flat.book.id.startsWith("xhs") ? "篇" : "课";
  const hasExtra = lesson.trans.length > 0 || lesson.ext.length > 0;
  return (
    <section className="wy" aria-label="小古文">
      <div className="wy-top">
        <button type="button" className="wy-ghost" onClick={() => setSelId(null)}>
          ← 返回小古文列表
        </button>
      </div>
      <div className="wy-head wy-detail-head">
        <span className="wy-eyebrow">
          {flat.book.badge} · 第 {lesson.no} {unitWord}
        </span>
        <h2>{lesson.title}</h2>
      </div>

      <div className="wy-layout">
        <figure className="wy-fig">
          <img src={lesson.pages[0]} alt={`《${lesson.title}》原书页`} />
          <figcaption>
            <span>原书页 · 共 {lesson.pages.length} 页</span>
            <button type="button" onClick={() => setZoom(true)}>
              看原书页 ↗
            </button>
          </figcaption>
        </figure>

        <div className="wy-side">
          <div className="wy-read">
            <div className="wy-read-head">
              <div>
                <span className="wy-label">原文</span>
                <small>云健范读 · 断句和拼音照原书</small>
              </div>
              <div className="wy-tools">
                <button
                  type="button"
                  className="wy-btn"
                  disabled={!entry}
                  onClick={playAll}
                  title={entry ? "听整篇范读" : "这一篇的范读还没生成"}
                >
                  {playing === -1 ? "⏸ 停一下" : "▶ 听整篇"}
                </button>
                <button type="button" className="wy-btn wy-btn-chant" onClick={() => onChant(`w-${lesson.id}`)}>
                  🥁 喊麦背诵
                </button>
              </div>
            </div>

            <div className="wy-maskrow" role="group" aria-label="遮字程度">
              <span>遮字背：</span>
              {MASK_OPTIONS.map((o) => (
                <button
                  type="button"
                  key={o.level}
                  aria-pressed={mask === o.level}
                  onClick={() => {
                    setMask(o.level);
                    setRevealed([]);
                  }}
                >
                  {o.label}
                </button>
              ))}
              {mask !== 0 && (
                <button
                  type="button"
                  className="wy-reveal-all"
                  onClick={() => setRevealed((p) => (p.includes("*") ? p.filter((x) => x !== "*") : [...p, "*"]))}
                >
                  {shownAll ? "重新遮住" : "全部揭开"}
                </button>
              )}
            </div>

            <p className="wy-hint">
              {entry
                ? mask === 0
                  ? "点任意一句可以单独听这一句；右上角「▶ 听整篇」从头听。① ② ③ 是原书的注释序号，对着下面的注释看。"
                  : "读着读着卡住了？点一下虚线框看这一句的答案（遮字先不放拼音，免得偷看）。"
                : "这一篇的范读音频还没生成，可以先遮字背、点「🥁 喊麦背诵」跟鼓点读。"}
            </p>

            <div className="wy-text">
              {chapters.map((sents, ci) => (
                <div key={ci} className="wy-chapter">
                  {sents.map((chars, si) => {
                    const key = `${ci}-${si}`;
                    const idx = sentenceList.findIndex((x) => x.key === key);
                    const shown = shownAll || revealed.includes(key);
                    const han = chars.filter((c) => isHan(c.ch)).length;
                    const flags =
                      mask === 0 || shown
                        ? new Array<boolean>(han).fill(false)
                        : pickMask(han, mask, hashStr(`wenyan|${lesson.id}|${key}|${mask}`));
                    const masked = flags.some(Boolean);
                    let hn = 0;
                    return (
                      <span
                        key={key}
                        className={`wy-sent${cur === idx ? " is-cur" : ""}${masked ? " is-masked" : ""}`}
                        onClick={() => (masked ? reveal(key) : playSentence(idx))}
                        title={masked ? "点一下看这一句的答案" : "点一下听这一句"}
                      >
                        {chars.map((c, k) => {
                          if (c.slash) return <span key={k} className="wy-slash">/</span>;
                          if (c.mark)
                            return (
                              <sup key={k} className="wy-mark">
                                {c.ch}
                              </sup>
                            );
                          if (!isHan(c.ch)) return <React.Fragment key={k}>{c.ch}</React.Fragment>;
                          const hide = flags[hn];
                          const py = masked ? undefined : c.py;
                          hn += 1;
                          if (hide)
                            return (
                              <button
                                type="button"
                                key={k}
                                className="wy-blank"
                                aria-label="这里藏了一个字，点一下看答案"
                              >
                                {c.ch}
                              </button>
                            );
                          if (py)
                            return (
                              <ruby key={k}>
                                {c.ch}
                                <rt>{py}</rt>
                              </ruby>
                            );
                          return <React.Fragment key={k}>{c.ch}</React.Fragment>;
                        })}
                      </span>
                    );
                  })}
                  {lesson.yuan[ci]?.from && <span className="wy-from">——{lesson.yuan[ci].from}</span>}
                </div>
              ))}
            </div>
          </div>

          {lesson.notes.length > 0 && (
            <div className="wy-notes">
              <span className="wy-label">注释</span>
              <ol>
                {lesson.notes.map((n, i) => (
                  <li key={i}>
                    <span className="wy-num">{CIRCLE[i] ?? `${i + 1}.`}</span>
                    {n}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {lesson.trans.length > 0 && (
            <div className="wy-trans">
              <span className="wy-label">译文</span>
              {lesson.trans.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          )}

          {lesson.ext.length > 0 && (
            <details className="wy-ext">
              <summary>
                拓展小知识 <small>原书的拓展阅读 · {lesson.ext.length} 组 · 点开看</small>
              </summary>
              <div className="wy-ext-body">
                {lesson.ext.map((e, i) => (
                  <div key={i} className="wy-ext-sec">
                    {e.h && <h5>{e.h}</h5>}
                    {e.kind === "words" ? (
                      <div className="wy-words">
                        {e.items.map((w, j) => (
                          <span key={j}>{w}</span>
                        ))}
                      </div>
                    ) : (
                      <ul>
                        {e.items.map((t, j) => (
                          <li key={j}>{t}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}

          {!hasExtra && (
            <p className="wy-hint">
              「海淀小红书」的题解和作者简介在原书后半本，这一版先把原文、边栏简注和原书页搬进来了。
            </p>
          )}
        </div>
      </div>

      {zoom && (
        <div className="wy-zoom" role="dialog" aria-label="原书页" onClick={() => setZoom(false)}>
          <div className="wy-zoom-box" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="wy-zoom-close" onClick={() => setZoom(false)}>
              ✕ 关闭
            </button>
            {lesson.pages.map((src, i) => (
              <img key={i} src={src} alt={`《${lesson.title}》原书第 ${i + 1} 页`} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}