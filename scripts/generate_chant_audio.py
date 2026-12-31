#!/usr/bin/env python3
"""生成喊麦页的「范读」音频与逐句时间轴。

用法（需要本机有 uv 与网络）：
  uv run --with edge-tts python scripts/generate_chant_audio.py            # 只生成背诵计划的 20 首
  uv run --with edge-tts python scripts/generate_chant_audio.py --all      # 诗库全部
  uv run --with edge-tts python scripts/generate_chant_audio.py --ids 48,89
  uv run --with edge-tts python scripts/generate_chant_audio.py --kanji    # 看图写话范文（读 src/kanji/kanji-data.json）

产物：
  public/chant/<诗id>.mp3
  public/chant/manifest.json   -> {"voice", "rate", "poems": {"48": {"audio", "lines": [{"start","end"}]}}}
lines 与 src/chant/text.ts 的 splitClauses 一一对应（按小句切分）。
"""
import argparse
import asyncio
import json
import os
import re
import sys
import urllib.request

import edge_tts

VOICE = "zh-CN-YunjianNeural"
RATE = "-10%"
API = "https://gushi-tutor-api.100170403natasha.workers.dev/api/poems"
MEMORY_API = "https://gushi-tutor-api.100170403natasha.workers.dev/api/memory-items"
KIND_LABEL = {"word": "生词", "idiom": "成语", "poem": "古诗", "prose": "小古文·课文"}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "public", "chant")
MANIFEST = os.path.join(OUT_DIR, "manifest.json")

# 与 src/chant/stars.ts 的 PLAN_WEEKS 保持一致
PLAN_IDS = [89, 90, 120, 92, 93, 126, 94, 95, 96, 97, 99, 100, 48, 130, 101, 102, 103, 105, 104, 109]

SEP = set("，。！？；：、,.!?;:")
CLOSERS = set("”’》）」』】]")
OPENERS = set("“‘《（(「『【[")


def is_word_char(ch: str) -> bool:
    return ("\u3400" <= ch <= "\u9fff") or ch.isalnum()


def split_clauses(raw: str) -> list[str]:
    """按标点拆小句，和前端 splitClauses 的切分一致。"""
    out: list[str] = []
    buf = ""
    for ch in raw.replace("\r", ""):
        if ch == "\n":
            if buf:
                out.append(buf)
                buf = ""
            continue
        if is_word_char(ch):
            buf += ch
            continue
        if ch in SEP or ch in CLOSERS:
            if buf:
                out.append(buf)
                buf = ""
            continue
        if ch in OPENERS:
            if buf:
                out.append(buf)
                buf = ""
    if buf:
        out.append(buf)
    return out


async def synth(text: str):
    """返回 (mp3字节, [ {offset秒, duration秒, text} ... ])"""
    com = edge_tts.Communicate(text, VOICE, rate=RATE, boundary="WordBoundary")
    audio = bytearray()
    words = []
    async for chunk in com.stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])
        elif chunk["type"] == "WordBoundary":
            words.append(
                {
                    "offset": chunk["offset"] / 1e7,
                    "duration": chunk["duration"] / 1e7,
                    "text": chunk.get("text", ""),
                }
            )
    return bytes(audio), words


def line_timeline(clauses: list[str], words: list[dict]):
    """把词级时间轴合并成小句的起止时间；对不上时按字数比例兜底。"""
    ends_cum = []
    total = 0
    for c in clauses:
        total += len(c)
        ends_cum.append(total)
    out = []
    idx = 0
    cum = 0
    clause_end: list[float] = []
    for w in words:
        n = sum(1 for ch in w["text"] if is_word_char(ch))
        cum += n
        t_end = w["offset"] + w["duration"]
        while idx < len(clauses) and ends_cum[idx] <= cum:
            clause_end.append(t_end)
            idx += 1
    speech_end = (words[-1]["offset"] + words[-1]["duration"]) if words else 0.0
    if len(clause_end) == len(clauses) and clause_end == sorted(clause_end):
        prev = words[0]["offset"] if words else 0.0
        for i, end in enumerate(clause_end):
            out.append({"start": round(prev, 3), "end": round(end, 3)})
            prev = end
        return out, True
    # 兜底：按字数比例铺满整段语音
    print("  ! 词边界与句子对不上，改用字数比例估算时间轴", file=sys.stderr)
    prev = (words[0]["offset"] if words else 0.0)
    acc = 0
    for c in clauses:
        acc += len(c)
        end = (words[0]["offset"] if words else 0.0) + (speech_end - (words[0]["offset"] if words else 0.0)) * acc / max(1, total)
        out.append({"start": round(prev, 3), "end": round(end, 3)})
        prev = end
    return out, False


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", help="逗号分隔的诗 id")
    ap.add_argument("--all", action="store_true", help="诗库全部")
    ap.add_argument("--force", action="store_true", help="已生成过的也重新生成")
    ap.add_argument("--items", action="store_true", help="背诵本里的条目（生词、成语、古诗、小古文/课文）")
    ap.add_argument("--kanji", action="store_true", help="看图写话范文（src/kanji/kanji-data.json）")
    ap.add_argument("--wenyan", action="store_true", help="小古文 / 文言文（src/wenyan/wenyan-data.json）")
    ap.add_argument("--wy-ids", help="逗号分隔的小古文 id（如 xgw-s-01,xhs-zi-01）")
    args = ap.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    manifest = {"voice": VOICE, "rate": RATE, "poems": {}}
    if os.path.exists(MANIFEST):
        try:
            old = json.load(open(MANIFEST, encoding="utf-8"))
            if old.get("voice") == VOICE and old.get("rate") == RATE:
                manifest["poems"] = old.get("poems", {})
        except Exception:
            pass

    req = urllib.request.Request(API, headers={"User-Agent": "gushi-tutor-chant/1.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        poems = json.load(r)
    by_id = {p["id"]: p for p in poems}

    if args.ids:
        ids = [int(x) for x in args.ids.split(",") if x.strip()]
    elif args.all:
        ids = [p["id"] for p in poems]
    else:
        ids = PLAN_IDS

    ok = fail = 0
    for pid in ids:
        p = by_id.get(pid)
        if not p:
            print(f"跳过 {pid}：诗库里没有")
            continue
        raw = re.sub(r"\s+", "", p.get("raw_text", ""))
        clauses = split_clauses(raw)
        if not clauses:
            print(f"跳过 {pid}：没有正文")
            continue
        old_entry = manifest["poems"].get(str(pid))
        if (
            not args.force
            and not args.ids
            and old_entry
            and old_entry.get("exact")
            and len(old_entry.get("lines", [])) == len(clauses)
            and os.path.exists(os.path.join(OUT_DIR, f"{pid}.mp3"))
        ):
            print(f"[{pid}] {p['title']} 已有精确时间轴，跳过")
            continue
        print(f"[{pid}] {p['title']} · {p['author']} · {len(clauses)} 句")
        try:
            audio, words = b"", []
            for attempt in range(4):
                try:
                    audio, words = await synth(raw)
                    break
                except Exception as e:  # noqa: BLE001
                    print(f"  第 {attempt + 1} 次失败：{e}", file=sys.stderr)
                    await asyncio.sleep(1.5 * (attempt + 1))
            if not audio:
                raise RuntimeError("多次重试仍失败")
            lines, exact = line_timeline(clauses, words)
            name = f"{pid}.mp3"
            with open(os.path.join(OUT_DIR, name), "wb") as f:
                f.write(audio)
            manifest["poems"][str(pid)] = {
                "title": p["title"],
                "author": p["author"],
                "audio": f"/chant/{name}",
                "lines": lines,
                "exact": exact,
            }
            ok += 1
            print(f"  -> {len(audio) // 1024} KB, {lines[-1]['end']:.1f}s, 时间轴{'精确' if exact else '估算'}")
        except Exception as e:  # noqa: BLE001
            fail += 1
            print(f"  ! 失败：{e}", file=sys.stderr)
        await asyncio.sleep(0.4)

    if args.items:
        req2 = urllib.request.Request(MEMORY_API, headers={"User-Agent": "gushi-tutor-chant/1.0", "Accept": "application/json"})
        with urllib.request.urlopen(req2, timeout=30) as r:
            mem_items = json.load(r)
        for it in mem_items:
            key = f"item-{it['id']}"
            raw_lines = [ln.strip() for ln in str(it.get("answer", "")).splitlines() if ln.strip()]
            if not raw_lines:
                continue
            spoken = "，".join(raw_lines)
            clauses = split_clauses(re.sub(r"\s+", "", spoken))
            if not clauses:
                continue
            old_entry = manifest["poems"].get(key)
            if (
                not args.force
                and not args.ids
                and old_entry
                and old_entry.get("exact")
                and len(old_entry.get("lines", [])) == len(clauses)
                and os.path.exists(os.path.join(OUT_DIR, f"{key}.mp3"))
            ):
                print(f"[{key}] {it.get('title')} 已有精确时间轴，跳过")
                continue
            print(f"[{key}] {it.get('title')} · {len(clauses)} 句")
            try:
                audio, words = b"", []
                for attempt in range(4):
                    try:
                        audio, words = await synth(spoken)
                        break
                    except Exception as e:  # noqa: BLE001
                        print(f"  第 {attempt + 1} 次失败：{e}", file=sys.stderr)
                        await asyncio.sleep(1.5 * (attempt + 1))
                if not audio:
                    raise RuntimeError("多次重试仍失败")
                lines, exact = line_timeline(clauses, words)
                with open(os.path.join(OUT_DIR, f"{key}.mp3"), "wb") as f:
                    f.write(audio)
                manifest["poems"][key] = {
                    "title": it.get("title", ""),
                    "author": KIND_LABEL.get(it.get("kind", ""), it.get("kind", "")),
                    "audio": f"/chant/{key}.mp3",
                    "lines": lines,
                    "exact": exact,
                }
                ok += 1
                print(f"  -> {len(audio) // 1024} KB, {lines[-1]['end']:.1f}s, 时间轴{'精确' if exact else '估算'}")
            except Exception as e:  # noqa: BLE001
                fail += 1
                print(f"  ! 失败：{e}", file=sys.stderr)
            await asyncio.sleep(0.4)

    if args.kanji:
        data_path = os.path.join(ROOT, "src", "kanji", "kanji-data.json")
        kdata = json.load(open(data_path, encoding="utf-8"))
        for vol in kdata.get("volumes", []):
            for unit in vol.get("units", []):
                for a in unit.get("articles", []):
                    key = f"kanji-{a['id']}"
                    sentences = [
                        "".join(r["t"] for r in s["runs"])
                        for p in a["paragraphs"]
                        for s in p["sentences"]
                    ]
                    if not sentences:
                        continue
                    old_entry = manifest["poems"].get(key)
                    if (
                        not args.force
                        and old_entry
                        and old_entry.get("exact")
                        and len(old_entry.get("lines", [])) == len(sentences)
                        and os.path.exists(os.path.join(OUT_DIR, f"{key}.mp3"))
                    ):
                        print(f"[{key}] {a['title']} 已有精确时间轴，跳过")
                        continue
                    print(f"[{key}] {a['title']} · {len(sentences)} 句")
                    # 合成用带标点的原句；对齐词边界时只数汉字和字母数字，和 line_timeline 的口径一致
                    spoken = "\n".join(sentences)
                    timed = ["".join(ch for ch in s if is_word_char(ch)) for s in sentences]
                    try:
                        audio, words = b"", []
                        for attempt in range(4):
                            try:
                                audio, words = await synth(spoken)
                                break
                            except Exception as e:  # noqa: BLE001
                                print(f"  第 {attempt + 1} 次失败：{e}", file=sys.stderr)
                                await asyncio.sleep(1.5 * (attempt + 1))
                        if not audio:
                            raise RuntimeError("多次重试仍失败")
                        lines, exact = line_timeline(timed, words)
                        with open(os.path.join(OUT_DIR, f"{key}.mp3"), "wb") as f:
                            f.write(audio)
                        manifest["poems"][key] = {
                            "title": a["title"],
                            "author": f"看图写话 · {vol['id']}",
                            "audio": f"/chant/{key}.mp3",
                            "lines": lines,
                            "exact": exact,
                        }
                        ok += 1
                        print(f"  -> {len(audio) // 1024} KB, {lines[-1]['end']:.1f}s, 时间轴{'精确' if exact else '估算'}")
                    except Exception as e:  # noqa: BLE001
                        fail += 1
                        print(f"  ! 失败：{e}", file=sys.stderr)
                    await asyncio.sleep(0.4)

    if args.wenyan:
        data_path = os.path.join(ROOT, "src", "wenyan", "wenyan-data.json")
        wdata = json.load(open(data_path, encoding="utf-8"))
        only = {x.strip() for x in (args.wy_ids or "").split(",") if x.strip()}
        MARKS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿"

        def plain(text: str) -> str:
            out, i, cs = "", 0, list(text)
            while i < len(cs):
                ch = cs[i]
                if ch == "{":
                    j = i + 1
                    while j < len(cs) and cs[j] != "}":
                        j += 1
                    i = j + 1
                    continue
                if ch == "/" or ch in MARKS:
                    i += 1
                    continue
                if ch == "〔":
                    j = i + 1
                    while j < len(cs) and cs[j] != "〕":
                        j += 1
                    i = j + 1
                    continue
                out += ch
                i += 1
            return out

        for book in wdata.get("books", []):
            for l in book.get("lessons", []):
                if only and l["id"] not in only:
                    continue
                key = f"wenyan-{l['id']}"
                spoken = "\n".join(plain(y["text"]) for y in l["yuan"])
                clauses = split_clauses(spoken)
                if not clauses:
                    continue
                old_entry = manifest["poems"].get(key)
                if (
                    not args.force
                    and old_entry
                    and old_entry.get("exact")
                    and len(old_entry.get("lines", [])) == len(clauses)
                    and os.path.exists(os.path.join(OUT_DIR, f"{key}.mp3"))
                ):
                    print(f"[{key}] {l['title']} 已有精确时间轴，跳过")
                    continue
                print(f"[{key}] {l['title']} · {len(clauses)} 小句")
                try:
                    audio, words = b"", []
                    for attempt in range(4):
                        try:
                            audio, words = await synth(spoken)
                            break
                        except Exception as e:  # noqa: BLE001
                            print(f"  第 {attempt + 1} 次失败：{e}", file=sys.stderr)
                            await asyncio.sleep(1.5 * (attempt + 1))
                    if not audio:
                        raise RuntimeError("多次重试仍失败")
                    lines, exact = line_timeline(clauses, words)
                    with open(os.path.join(OUT_DIR, f"{key}.mp3"), "wb") as f:
                        f.write(audio)
                    manifest["poems"][key] = {
                        "title": l["title"],
                        "author": f"文言文 · {book['badge']}",
                        "audio": f"/chant/{key}.mp3",
                        "lines": lines,
                        "exact": exact,
                    }
                    ok += 1
                    print(f"  -> {len(audio) // 1024} KB, {lines[-1]['end']:.1f}s, 时间轴{'精确' if exact else '估算'}")
                except Exception as e:  # noqa: BLE001
                    fail += 1
                    print(f"  ! 失败：{e}", file=sys.stderr)
                await asyncio.sleep(0.4)

    def sort_key(kv):
        k = kv[0]
        if k.startswith("item-"):
            return (1, 0, k)
        if k.startswith("kanji-"):
            return (1, 1, k)
        if k.startswith("wenyan-"):
            return (1, 2, k)
        return (0, int(k), "")

    manifest["poems"] = dict(sorted(manifest["poems"].items(), key=sort_key))
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(f"完成：{ok} 首成功，{fail} 首失败；清单 {MANIFEST}（共 {len(manifest['poems'])} 首）")


if __name__ == "__main__":
    asyncio.run(main())