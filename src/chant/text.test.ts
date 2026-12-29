import test from "node:test";
import assert from "node:assert/strict";
import { buildChantLines, countBlanks, splitClauses, starsFor, suggestedLevel } from "./text.ts";

const JING_YE_SI = "床前明月光，疑是地上霜。\n举头望明月，低头思故乡。";
const CI = "郁孤台下清江水，中间多少行人泪。西北望长安，可怜无数山。";

test("splitClauses 按标点拆句，标点跟到句尾", () => {
  const clauses = splitClauses(JING_YE_SI);
  assert.deepEqual(
    clauses.map((c) => c.text + c.post),
    ["床前明月光，", "疑是地上霜。", "举头望明月，", "低头思故乡。"],
  );
});

test("splitClauses 处理没有换行的词和问号", () => {
  const clauses = splitClauses(CI);
  assert.equal(clauses.length, 4);
  assert.equal(clauses[3].text, "可怜无数山");
  assert.equal(clauses[3].post, "。");
  const wen = splitClauses("问渠那得清如许？为有源头活水来。");
  assert.equal(wen[0].post, "？");
});

test("热身关（1档）整句可读，不挖空", () => {
  const lines = buildChantLines(JING_YE_SI, "1", 1);
  assert.equal(lines.length, 4);
  assert.equal(countBlanks(lines), 0);
  assert.equal(
    lines.map((l) => l.tokens.map((t) => t.chars).join("")).join(""),
    "床前明月光疑是地上霜举头望明月低头思故乡",
  );
});

test("挖空关每句至少一个空，首字永远保留", () => {
  for (const level of [2, 3, 4, 5]) {
    const lines = buildChantLines(JING_YE_SI, "1", level);
    for (const line of lines) {
      assert.equal(line.tokens[0].kind, "char");
      assert.equal(line.tokens[0].chars, line.speak[0]);
      assert.ok(line.tokens.some((t) => t.kind === "blank"), `level ${level} 应有空`);
      // 所有字加起来仍然是原句
      assert.equal(
        line.tokens.map((t) => t.chars).join(""),
        line.speak,
      );
    }
  }
});

test("极限背（5档）只留第一个字", () => {
  const lines = buildChantLines(CI, "130", 5);
  for (const line of lines) {
    const visible = line.tokens.filter((t) => t.kind === "char").map((t) => t.chars);
    assert.equal(visible.length, 1);
    assert.equal(visible[0], line.speak[0]);
  }
});

test("同样的种子结果稳定，不同关卡不同", () => {
  const a = buildChantLines(JING_YE_SI, "1", 3).map((l) => l.tokens.map((t) => t.kind).join(""));
  const b = buildChantLines(JING_YE_SI, "1", 3).map((l) => l.tokens.map((t) => t.kind).join(""));
  const c = buildChantLines(JING_YE_SI, "1", 4).map((l) => l.tokens.map((t) => t.kind).join(""));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test("星级：热身 1 星，挖空按喊对比例 3/2/1 星", () => {
  assert.equal(starsFor(1, 0, 0), 1);
  assert.equal(starsFor(3, 9, 10), 3);
  assert.equal(starsFor(3, 5, 10), 2);
  assert.equal(starsFor(3, 2, 10), 1);
});

test("默认关卡从热身开始，通关后往后推", () => {
  assert.equal(suggestedLevel(undefined), 1);
  assert.equal(suggestedLevel({ 1: 1 }), 2);
  assert.equal(suggestedLevel({ 1: 1, 2: 3 }), 3);
  assert.equal(suggestedLevel({ 1: 1, 2: 3, 3: 3, 4: 3, 5: 1 }), 5);
});