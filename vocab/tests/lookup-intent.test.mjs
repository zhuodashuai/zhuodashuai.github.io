import assert from "node:assert/strict";
import test from "node:test";
import { lookupIntent } from "../js/lookup-intent.js";

const noIntent = { query: "", hints: [], question: "" };
const terms = input => lookupIntent(input).hints.map(card => card.term);

test("explicit lookup questions preserve the subject, negation, case and lexical punctuation", () => {
  for (const [input, query] of [
    ["serendipity是什么意思", "serendipity"],
    ["请解释一下 serendipity", "serendipity"],
    ["请解释一下 abacus 是什么意思？", "abacus"],
    ["帮我查一下 recieve 是什么意思", "recieve"],
    ["能解释一下 apple 吗？", "apple"],
    ["想问一下 by the way 是啥意思", "by the way"],
    ["这个 ghosting 啥意思", "ghosting"],
    ["这个词abacus什么意思", "abacus"],
    ["这个单词 refrigerator 是什么意思", "refrigerator"],
    ["“take it for granted”是什么意思？", "take it for granted"],
    ["请问，长途汽车用英文怎么说？", "长途汽车"],
    ["请假用英语怎么说", "请假"],
    ["怎么用英语表达不开心", "不开心"],
    ["中文里的“尴尬”怎么翻译？", "尴尬"],
    ["请问 bank 这个词在这里是什么意思？", "bank"],
    ["USB 的中文意思是什么", "USB"],
    ["what does serendipity mean?", "serendipity"],
    ["What does 'put up with' mean in Chinese?", "put up with"],
    ["What’s the meaning of “I’m down”?", "I'm down"],
    ["How do you say 「落井下石」 in English?", "落井下石"],
    ["Could you please explain rock and roll?", "rock and roll"],
    ["define U.S.", "U.S."],
    ["「résumé」", "résumé"],
    ["“Wi-Fi” 是啥意思啊？", "Wi-Fi"],
    ["“Ｃ＋＋”", "C++"]
  ]) assert.equal(lookupIntent(input).query, query, input);
});

test("plain lookups, comparisons, invalid input and vaguely similar substrings never invent a query or meaning", () => {
  for (const input of [
    "", "  ", null, 7, {}, [], "apple", "解释权", "definately", "a completely unknown sentence",
    "not ghosting", "ghosting on a monitor", "she put up with him reluctantly",
    "不要落井下石", "从不拖到最后一刻的人", "很愿意做一件事", "不尴尬", "不是长途汽车",
    "rizz 和 charisma 有什么区别？", "define me vs you", "apple or orange是什么意思",
    "javascript:alert(1)", "解释一下 <script>", "https://example.com/rizz", "rizz\u202e",
    "rizz\u0000", "请解释一下 \ud800", "请问" + "字".repeat(200) + "什么意思"
  ]) assert.deepEqual(lookupIntent(input), noIntent, String(input));
});

test("whole expressions and descriptions have original bilingual examples without changing the literal lookup", () => {
  for (const [input, term] of [
    ["RIZZ!", "rizz"], ["gaslighting", "gaslighting"], ["ghosting", "ghosting"],
    ["situationship", "situationship"], ["doomscrolling", "doomscrolling"],
    ["雨后的泥土味", "petrichor"], ["幸灾乐祸", "schadenfreude"], ["百年一遇", "once-in-a-century"],
    ["break a leg", "break a leg"], ["She put up with him.", "put up with"], ["落井下石", "kick someone when they're down"],
    ["做事情总是拖到最后一刻的人", "procrastinator"], ["把事情拖到最后一天才做的人", "procrastinator"],
    ["形容一个人总把事情拖到最后一刻", "procrastinator"],
    ["拖延症", "procrastination"], ["不是很愿意做一件事", "reluctant"], ["长途汽车", "coach"],
    ["I sat on the bank of a river.", "bank"], ["被放鸽子", "get stood up"], ["昨晚我睡不着", "can't fall asleep"]
  ]) {
    const { query, hints } = lookupIntent(input);
    assert.equal(query, "", input);
    assert.equal(hints.length, 1, input);
    assert.equal(hints[0].term, term, input);
    assert.match(hints[0].meaning, /\p{Script=Han}/u);
    assert.match(hints[0].exampleEn, /[a-z]/iu);
    assert.match(hints[0].exampleZh, /\p{Script=Han}/u);
  }
  assert.deepEqual(terms("请问“落井下石”用英文怎么说？"), ["kick someone when they're down"]);
  assert.deepEqual(terms("what does GHOSTING mean?"), ["ghosting"]);
  assert.deepEqual(terms("长途汽车的英文怎么说？"), ["coach"]);
});

test("ambiguity keeps both senses or asks for context, and caller mutations stay local", () => {
  assert.deepEqual(terms("尴尬用英文怎么说"), ["awkward", "embarrassed"]);
  assert.match(lookupIntent("I'm down").question, /邀请.*心情/u);
  assert.match(lookupIntent("bank 在这里是什么意思").question, /银行.*河岸/u);
  assert.deepEqual(terms("bank"), []);
  assert.deepEqual(terms("coach"), []);
  for (const input of ["这个词是什么意思？", "What does it mean?"]) {
    const result = lookupIntent(input);
    assert.equal(result.query, "");
    assert.match(result.question, /原词/u);
  }
  const first = lookupIntent("rizz");
  first.hints[0].meaning = "changed";
  first.hints.push({});
  const next = lookupIntent("rizz");
  assert.equal(next.hints.length, 1);
  assert.match(next.hints[0].meaning, /魅力/u);
});
