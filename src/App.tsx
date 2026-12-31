import React, { useState, useEffect, lazy, Suspense } from "react";
import { Poem } from "./types";
import PoemList from "./components/PoemList";
import MemoryBook from "./components/MemoryBook";
import WeeklyPlan from "./components/WeeklyPlan";
import ChantGame from "./components/ChantGame";
import KanjiWriting from "./components/KanjiWriting";
import WenyanStudy from "./components/WenyanStudy";
import { BookOpen, Award, Search, HelpCircle, FileText, Sparkles } from "lucide-react";
import { API_BASE } from "./apiConfig";

// 懒加载大组件
const PoemForm = lazy(() => import("./components/PoemForm"));
const PoemDetail = lazy(() => import("./components/PoemDetail"));

export default function App() {
  const [poems, setPoems] = useState<Poem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Router view state: "list" | "add" | { name: "edit", id } | { name: "learn", id } | { name: "chant", id? }
  const [view, setView] = useState<{ name: "list" | "add" | "edit" | "learn" | "chant" | "kanji" | "wenyan"; id?: number | string }>({ name: "list" });
  
  // Search query filter
  const [searchQuery, setSearchQuery] = useState("");

  // Font size state
  const [fontSize, setFontSize] = useState<"normal" | "large" | "huge">(() => {
    try {
      const saved = localStorage.getItem("gushi-reading-size");
      if (saved === "normal" || saved === "large" || saved === "huge") return saved;
    } catch { /* Reading remains available when storage is disabled. */ }
    return "huge";
  });

  useEffect(() => {
    try { localStorage.setItem("gushi-reading-size", fontSize); } catch { /* Optional persistence. */ }
  }, [fontSize]);;

  // Fetch all poems from Express API
  const fetchPoems = async (showLoading = true) => {
    if (showLoading) setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/api/poems`);
      if (!response.ok) {
        throw new Error("获取古诗列表失败");
      }
      const data = await response.json();
      // Parse JSON string fields from worker that come as strings
      const parsedPoems = data.map((poem: any) => ({
        ...poem,
        sentences_json: typeof poem.sentences_json === 'string'
          ? JSON.parse(poem.sentences_json || '[]')
          : poem.sentences_json || [],
        words_json: typeof poem.words_json === 'string'
          ? JSON.parse(poem.words_json || '[]')
          : poem.words_json || []
      }));
      setPoems(parsedPoems);
      setError(null);
    } catch (err: any) {
      setError(err.message || "无法连接到服务器，请检查网络连接。");
    } finally {
      if (showLoading) setLoading(false);
    }
  };

  useEffect(() => {
    fetchPoems();
  }, []);

  // Handle addition or modification submission
  const handleSavePoem = async (poemData: any) => {
    try {
      let response;
      if (view.name === "edit" && view.id) {
        response = await fetch(`${API_BASE}/api/poems/${view.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(poemData)
        });
      } else {
        response = await fetch(`${API_BASE}/api/poems`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(poemData)
        });
      }

      if (!response.ok) {
        const errJson = await response.json();
        throw new Error(errJson.error || "保存古诗失败");
      }

      // Success, go back to list and fetch
      setView({ name: "list" });
      fetchPoems();
    } catch (err: any) {
      alert(err.message || "保存古诗出错，请重试");
    }
  };

  // Handle marking mastered / reviewing completion
  const handleMarkMastered = async (id: number) => {
    try {
      const response = await fetch(`${API_BASE}/api/poems/${id}/review`, {
        method: "POST"
      });

      if (!response.ok) {
        throw new Error("更新复习状态失败");
      }

      // Success
      alert("🎉 恭喜你，小书童！你已经背会了这首诗！系统已自动制定艾宾浩斯复习曲线，记得在提示时间回来打卡哦！");
      setView({ name: "list" });
      fetchPoems();
    } catch (err: any) {
      alert(err.message || "标记失败，请重试");
    }
  };

  // Handle deletions
  const handleDeletePoem = async (id: number) => {
    const p = poems.find((poem) => poem.id === id);
    if (!p) return;

    const confirmDel = confirm(`确定要从诗歌库中永久删除《${p.title}》吗？此操作无法恢复。`);
    if (!confirmDel) return;

    try {
      const response = await fetch(`${API_BASE}/api/poems/${id}`, {
        method: "DELETE"
      });

      if (!response.ok) {
        throw new Error("删除失败");
      }

      fetchPoems();
    } catch (err: any) {
      alert(err.message || "删除古诗出错，请重试");
    }
  };

  // Get active editing poem
  const getEditingPoem = () => {
    if (view.name === "edit" && view.id) {
      return poems.find((p) => p.id === view.id);
    }
    return undefined;
  };

  // Get active studying poem
  const getStudyingPoem = () => {
    if (view.name === "learn" && view.id) {
      return poems.find((p) => p.id === view.id);
    }
    return undefined;
  };

  // Filtered poems based on search bar query
  const filteredPoems = poems.filter(
    (p) =>
      p.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.author.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.raw_text.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div data-reading-size={fontSize} className="min-h-screen bg-[#F5F5F0] text-[#2C2C2C] pb-12 flex flex-col font-sans">
      {/* Dynamic Header */}
      <header className="app-header sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b-4 border-[#E5E5DF] py-5 px-4 md:px-8 shadow-sm">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          {/* Logo & Slogan */}
          <div
            onClick={() => setView({ name: "list" })}
            className="app-brand flex items-center gap-3 cursor-pointer group"
          >
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#5A5A40] to-[#3E3E2D] flex items-center justify-center text-white font-display text-3xl shadow-md group-hover:scale-105 transition-transform">
              记
            </div>
            <div>
              <h1 className="text-2xl md:text-3xl font-black font-serif text-[#5A5A40] tracking-wide">
                小书童 · 背诵本
              </h1>
              <p className="text-xs md:text-sm text-[#5A5A40]/85 font-bold font-serif">
                生词 · 成语 · 古诗 · 小古文
              </p>
            </div>
          </div>

          <fieldset className="reading-size-control">
            <legend className="sr-only">正文字号</legend>
            <span aria-hidden="true">正文字号</span>
            {([ ["normal", "标准"], ["large", "大字"], ["huge", "电视"] ] as const).map(([size, label]) => (
              <button key={size} type="button" aria-pressed={fontSize === size} onClick={() => setFontSize(size)}>{label}</button>
            ))}
          </fieldset>
        </div>
      </header>

      {/* Main body content wrapper */}
      <main className="flex-grow max-w-7xl w-full mx-auto px-4 md:px-8 mt-6">
        {error && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-4 text-center text-xs font-medium max-w-md mx-auto my-6">
            {error}
          </div>
        )}

        {view.name === "chant" && (
          <ChantGame
            poems={poems}
            initialKey={typeof view.id === "string" ? view.id : null}
            onExit={() => setView({ name: "list" })}
          />
        )}
        {view.name === "kanji" && (
          <KanjiWriting
            initialId={typeof view.id === "string" ? view.id : null}
            onChant={(key) => setView({ name: "chant", id: key })}
            onExit={() => setView({ name: "list" })}
          />
        )}
        {view.name === "wenyan" && (
          <WenyanStudy
            initialId={typeof view.id === "string" ? view.id : null}
            onChant={(key) => setView({ name: "chant", id: key })}
            onExit={() => setView({ name: "list" })}
          />
        )}
        {view.name === "list" && (
          <MemoryBook
            poems={poems}
            onChant={(key) => setView({ name: "chant", id: key })}
            onKanji={(id) => setView({ name: "kanji", id })}
            onWenyan={(id) => setView({ name: "wenyan", id })}
          />
        )}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 space-y-3">
            <div className="text-5xl animate-bounce">📖</div>
            <p className="text-stone-500 text-sm font-bold">正在为小书童准备诗集，请稍等...</p>
          </div>
        ) : (
          <div>
            {view.name === "list" && (
              <>
              <details className="legacy-poems"><summary>古诗学习与每周计划</summary>
<div className="legacy-tools">          {/* Quick Search & Actions only on list view */}
          {view.name === "list" && (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
              {/* Search input */}
              <div className="relative w-full sm:w-64">
                <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-stone-400" />
                <input
                  type="text"
                  placeholder="搜索题目、作者、诗歌原文..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 bg-stone-50 border-2 border-[#E5E5DF] rounded-full text-sm focus:bg-white focus:border-[#5A5A40] outline-none transition-all"
                />
              </div>

              {/* Add button */}
              <button
                onClick={() => setView({ name: "add" })}
                id="btn-nav-add-poem"
                className="flex items-center justify-center gap-1.5 px-5 py-3 bg-[#5A5A40] hover:bg-[#484833] active:bg-[#3a3a2a] text-white text-sm font-black rounded-full shadow-md transition-all active:scale-95"
              >
                ✏️ 添加古诗
              </button>
            </div>
          )}</div>
              <WeeklyPlan poems={poems} onLearn={(id) => setView({ name: "learn", id })} onChant={(id) => setView({ name: "chant", id: `p${id}` })} onAdd={() => setView({ name: "add" })} />
              <PoemList
                poems={filteredPoems}
                onSelectPoem={(id) => setView({ name: "learn", id })}
                onAddPoem={() => setView({ name: "add" })}
                onEditPoem={(id) => setView({ name: "edit", id })}
                onDeletePoem={handleDeletePoem}
                fontSizeClass={fontSize === "normal" ? "text-base" : fontSize === "large" ? "text-lg" : "text-xl"}
              />
              </details>
              </>
            )}

            {view.name === "add" && (
              <Suspense fallback={<div className="text-center py-12 text-stone-500">加载中...</div>}>
                <PoemForm
                  onSave={handleSavePoem}
                  onCancel={() => setView({ name: "list" })}
                />
              </Suspense>
            )}

            {view.name === "edit" && (
              <Suspense fallback={<div className="text-center py-12 text-stone-500">加载中...</div>}>
                <PoemForm
                  poemId={view.id}
                  existingPoem={getEditingPoem()}
                  onSave={handleSavePoem}
                  onCancel={() => setView({ name: "list" })}
                />
              </Suspense>
            )}

            {view.name === "learn" && getStudyingPoem() && (
              <Suspense fallback={<div className="text-center py-12 text-stone-500">加载中...</div>}>
                <PoemDetail
                  poem={getStudyingPoem()!}
                  onBack={() => setView({ name: "list" })}
                  onMarkMastered={handleMarkMastered}
                  onPoemUpdated={() => fetchPoems(false)}
                  onChant={(id) => setView({ name: "chant", id: `p${id}` })}
                />
              </Suspense>
            )}
          </div>
        )}
      </main>

      {/* Aesthetic Footer */}
      <footer className="border-t-4 border-[#E5E5DF] mt-12 py-6 text-center text-xs text-stone-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col md:flex-row justify-between items-center gap-3">
          <div className="font-bold">
            © 2026 小书童背诵本 · 把每天学过的，慢慢记牢。
          </div>
          <div className="flex gap-4">
            <span className="text-[#5A5A40] font-bold">间隔复习 · 主动回忆</span>
            <span className="text-stone-400">|</span>
            <span className="text-[#5A5A40] font-bold">📖 无广告 · 纯净阅读</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
