import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  KANJI_FLAT,
  KANJI_VOLUMES,
  KanjiArticle,
  KanjiRun,
  KanjiSentence,
  articleSentences,
  sentenceText,
} from "../kanji/kanji";
import { hashStr, isHan, pickMask } from "../chant/text";

type MaskLevel = 0 | 2 | 4 | 5;
const MASK_OPTIONS: { level: MaskLevel; label: string }[] = [
  { level: 0, label: "原样" },
  { level: 2, label: "遮一遮" },
  { level: 4, label: "遮一半" },
  { level: 5, label: "只留开头" },
];

type ManifestLine = { start: number; end: number };
type ManifestEntry = { title: string; author: string; audio: string; lines: ManifestLine[]; exact: boolean };
type Manifest = { poems: Record<string, ManifestEntry> };

interface Props {
  /** 直接打开某一篇：2a-u7-1 */
  initialId?: string | null;
  /** 点「🥁 喊麦背诵」：进喊麦页并直接打开这一篇 */
  onChant: (key: string) => void;
  onExit: () => void;
}

export default function KanjiWriting({ initialId, onChant, onExit }: Props) {
  const [selId, setSelId] = useState<string | null>(initialId ?? null);
  const [mask, setMask] = useState<MaskLevel>(0);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [zoom, setZoom] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [playing, setPlaying] = useState<number | null>(null); // 正在播的句子下标；-1 = 整篇
  const [cur, setCur] = useState<number | null>(null); // 音频走到的那一句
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
        /* 没有清单：只显示范文，不报错 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const info = selId ? KANJI_FLAT.find((x) => x.a.id === selId) ?? null : null;
  const article: KanjiArticle | null = info?.a ?? null;
  const sentences = useMemo(
    () => (article ? articleSentences(article) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [article?.id],
  );
  const entry = selId && manifest ? manifest.poems[`kanji-${selId}`] ?? null : null;
  const audioSrc = entry?.audio ?? null;

  // 换篇就停音频、清遮字答案
  useEffect(() => {
    stopAtRef.current = null;
    setPlaying(null);
    setCur(null);
    setRevealed([]);
    setZoom(false);
  }, [selId]);

  // 换音频；播放中按时间轴点亮当前句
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
      let idx: number | null = null;
      for (let i = 0; i < lines.length; i++) {
        if (a.currentTime >= lines[i].start - 0.03 && a.currentTime < lines[i].end + 0.04) {
          idx = i;
          break;
        }
      }
      setCur(idx);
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
      /* 元数据还没加载完也能直接播 */
    }
    setPlaying(-1);
    void a.play().catch(() => setPlaying(null));
  }

  function playSentence(i: number) {
    const a = audioRef.current;
    const spans = entry?.lines;
    if (!a || !spans || !spans[i]) return;
    if (playing === i) {
      pause();
      return;
    }
    try {
      a.currentTime = Math.max(0, spans[i].start - 0.02);
    } catch {
      return;
    }
    stopAtRef.current = spans[i].end + 0.05;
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

  function renderRun(run: KanjiRun, flags: boolean[], cursor: { n: number }) {
    const chars = Array.from(run.t);
    return (
      <span className={run.hl ? `kanji-run hl-${run.hl}` : "kanji-run"}>
        {chars.map((ch, ci) => {
          const py = run.py?.[ci] ?? "";
          let node: React.ReactNode;
          if (isHan(ch)) {
            const hide = flags[cursor.n];
            cursor.n += 1;
            if (hide) {
              node = (
                <button type="button" className="kanji-blank" aria-label="这里藏了一个字，点一下看答案">
                  {ch}
                </button>
              );
            } else if (py) {
              node = (
                <ruby>
                  {ch}
                  <rt>{py}</rt>
                </ruby>
              );
            } else {
              node = ch;
            }
          } else {
            node = ch;
          }
          return <React.Fragment key={ci}>{node}</React.Fragment>;
        })}
      </span>
    );
  }

  function renderSentence(s: KanjiSentence, idx: number, key: string, shown: boolean) {
    const text = sentenceText(s);
    const hanCount = Array.from(text).filter(isHan).length;
    const flags =
      mask === 0 || shown
        ? new Array<boolean>(hanCount).fill(false)
        : pickMask(hanCount, mask, hashStr(`kanji|${selId}|${key}|${mask}`));
    const cursor = { n: 0 };
    // 藏起来的句子：空白处整句显示，不放拼音（不然等于给了答案）
    const runs = flags.some(Boolean)
      ? s.runs.map((r) => (r.py || r.hl ? { ...r, py: undefined } : r))
      : s.runs;
    return (
      <span
        key={key}
        className={`kanji-sent${cur === idx ? " is-cur" : ""}${mask !== 0 && !shown ? " is-masked" : ""}`}
        onClick={() => (flags.some(Boolean) ? reveal(key) : playSentence(idx))}
        title={flags.some(Boolean) ? "点一下看这一句的答案" : "点一下听这一句"}
      >
        {runs.map((r, ri) => (
          <React.Fragment key={ri}>{renderRun(r, flags, cursor)}</React.Fragment>
        ))}
      </span>
    );
  }

  // ———————————————————— 列表页 ————————————————————
  if (!info || !article) {
    const total = KANJI_FLAT.length;
    return (
      <section className="kanji" aria-label="看图写话">
        <div className="kanji-top">
          <button type="button" className="chant-ghost" onClick={onExit}>
            ← 返回背诵本
          </button>
        </div>
        <div className="kanji-head">
          <span className="kanji-eyebrow">先看图，说一说，再读熟 · 遮字背 · 跟鼓点喊</span>
          <h2>📝 看图写话背诵</h2>
          <p>
            老师留的看图写话范文：先看原图想一想故事，再听云健范读，把范文读顺；然后遮字背、跟鼓点喊出来。现在收录 二上 第七单元的 {total} 篇，以后按册次、单元往里加。
          </p>
        </div>
        {KANJI_VOLUMES.map((vol) => (
          <div key={vol.id} className="kanji-vol">
            <h3 className="kanji-vol-title">
              <span className="kanji-vol-badge">{vol.id}</span>
              <small>{vol.label} · {vol.units.reduce((n, u) => n + u.articles.length, 0)} 篇</small>
            </h3>
            {vol.units.map((unit) => (
              <div key={unit.unit} className="kanji-unit">
                <h4 className="kanji-unit-title">
                  {`第${["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"][unit.unit - 1] ?? unit.unit}单元 · ${unit.name}`}
                  <small>{unit.articles.length} 篇</small>
                </h4>
                <div className="kanji-cards">
                  {unit.articles.map((a) => (
                    <button type="button" key={a.id} className="kanji-card" onClick={() => setSelId(a.id)}>
                      <img src={a.image} alt={`${a.title} 原图`} loading="lazy" />
                      <span className="kanji-card-body">
                        <span className="kanji-card-seq">第 {a.seq} 篇 · 参考 {a.refWords}</span>
                        <b>{a.title}</b>
                        <span className="kanji-card-go">看图读范文 →</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>
    );
  }

  // ———————————————————— 详情页 ————————————————————
  const shownAll = revealed.includes("*");
  return (
    <section className="kanji" aria-label="看图写话">
      <div className="kanji-top">
        <button type="button" className="chant-ghost" onClick={() => setSelId(null)}>
          ← 返回看图写话列表
        </button>
      </div>
      <div className="kanji-head kanji-detail-head">
        <span className="kanji-eyebrow">
          {info.fullLabel} · 第 {article.seq} 篇 · 参考字数 {article.refWords}
        </span>
        <h2>{article.title}</h2>
      </div>

      <div className="kanji-layout">
        <figure className="kanji-fig">
          <img src={article.image} alt={`《${article.title}》原图`} />
          <figcaption>
            <span>原书插图</span>
            <button type="button" onClick={() => setZoom(true)}>
              看整页原书扫描 ↗
            </button>
          </figcaption>
        </figure>

        <div className="kanji-side">
          <div className="kanji-prompt">
            <span className="kanji-label">写作要求</span>
            <ol>
              {article.prompt.map((line, li) => (
                <li key={li}>
                  {line.map((r, ri) => (
                    <span key={ri} className={r.em ? "is-em" : undefined}>
                      {r.t}
                    </span>
                  ))}
                </li>
              ))}
            </ol>
            <p className="kanji-ref">参考字数：{article.refWords}</p>
          </div>

          <div className="kanji-read">
            <div className="kanji-read-head">
              <div>
                <span className="kanji-label">范文</span>
                <small>云健范读 · 好词按书上颜色标出</small>
              </div>
              <div className="kanji-tools">
                <button
                  type="button"
                  className="kanji-btn"
                  disabled={!entry}
                  onClick={playAll}
                  title={entry ? "听整篇范读" : "这一篇的范读还没生成"}
                >
                  {playing === -1 ? "⏸ 停一下" : "▶ 听整篇"}
                </button>
                <button
                  type="button"
                  className="kanji-btn kanji-btn-chant"
                  onClick={() => onChant(`k-${article.id}`)}
                >
                  🥁 喊麦背诵
                </button>
              </div>
            </div>

            <div className="kanji-maskrow" role="group" aria-label="遮字程度">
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
                  className="kanji-reveal-all"
                  onClick={() => setRevealed((p) => (p.includes("*") ? p.filter((x) => x !== "*") : [...p, "*"]))}
                >
                  {shownAll ? "重新遮住" : "全部揭开"}
                </button>
              )}
            </div>

            <p className="kanji-hint">
              {entry
                ? mask === 0
                  ? "点任意一句可以单独听这一句；右上角「▶ 听整篇」从头听。"
                  : "读着读着卡住了？点一下虚线框看这一句的答案（遮字先不放拼音，免得偷看）。"
                : "这一篇的范读音频还没生成，可以先遮字背、点「🥁 喊麦背诵」跟鼓点读。"}
            </p>

            <div className="kanji-text">
              {article.paragraphs.map((p, pi) => (
                <p key={pi} className="kanji-p">
                  {p.sentences.map((s, si) => {
                    const key = `${pi}-${si}`;
                    return renderSentence(s, sentences.findIndex((x) => x.key === key), key, shownAll || revealed.includes(key));
                  })}
                </p>
              ))}
            </div>
          </div>
        </div>
      </div>

      {zoom && (
        <div className="kanji-zoom" role="dialog" aria-label="原书整页" onClick={() => setZoom(false)}>
          <div className="kanji-zoom-box" onClick={(e) => e.stopPropagation()}>
            <button type="button" className="kanji-zoom-close" onClick={() => setZoom(false)}>
              ✕ 关闭
            </button>
            <img src={article.page} alt={`《${article.title}》原书整页`} />
          </div>
        </div>
      )}
    </section>
  );
}