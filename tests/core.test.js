import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { step, buildCards, dueItems, cumulativeItems, dayOf, addDays } from '../js/srs.js';
import { createSession, current, next, tick, remaining, totalMinutes, dueSchedule } from '../js/session.js';
import * as Q from '../js/quiz.js'; import { weak, advice, streak, summaryMarkdown, scored } from '../js/stats.js';
import { sync, github, fromLines } from '../js/sync.js'; import { cleanSet, makeSet, KINDS } from '../js/ai.js'; import { gradeFree } from '../js/gemini.js';

const A = (item, d, ok, mode = 'test', skill = 'x') => ({ id: item + d + mode + Math.random(), t: Date.parse(d + 'T12:00:00Z'), k: 'answer', item, d, ok, mode, skill, subject: '英語' });
const min = { study: 20, test: 5, reflect: 3, rest: 2, review: 5 };

test('間違いは翌日、初回正解は3日後、その後は間隔が延びる', () => {
  assert.equal(step(undefined, false, '2027-01-01').due, '2027-01-02');
  let c = step(undefined, true, '2027-01-01'); assert.equal(c.due, '2027-01-04');
  assert.equal(step(c, true, '2027-01-02').due, '2027-01-04');
  c = step(c, true, '2027-01-04'); assert.equal(c.due, '2027-01-11');
  assert.equal(step(c, false, '2027-01-11').due, '2027-01-12');
});
test('振り返りでの解き直しは復習日に影響しない', () => {
  const c = buildCards([A('a', '2027-01-01', false), A('a', '2027-01-01', true, 'retry')]);
  assert.deepEqual(dueItems(c, '2027-01-02'), ['a']); assert.deepEqual(dueItems(c, '2027-01-01'), []);
});
test('3日分まとめテストは3日ごとに、その間の項目を出す', () => {
  const ev = [A('a', '2027-01-01', true), A('b', '2027-01-02', true), A('c', '2027-01-03', true)];
  assert.deepEqual(cumulativeItems(ev, '2027-01-03'), []);
  assert.deepEqual(cumulativeItems(ev, '2027-01-04'), ['a', 'b', 'c']);
  ev.push({ k: 'review', cum: true, d: '2027-01-04' }, A('d', '2027-01-04', true));
  assert.deepEqual(cumulativeItems(ev, '2027-01-05'), []);
  assert.deepEqual(cumulativeItems(ev, '2027-01-07'), ['d']);
});
test('午前4時までは前日扱い、月またぎ', () => {
  assert.equal(dayOf(new Date(2027, 0, 2, 3, 59).getTime()), '2027-01-01'); assert.equal(addDays('2027-01-31', 1), '2027-02-01');
});
test('2ターンで1時間弱、段階の順序', () => {
  assert.equal(totalMinutes(2, min), 58);
  const s = createSession({ id: 's', now: 0, turns: [1, 2], min, review: ['a'] });
  assert.deepEqual(s.steps.map(x => x.p), ['review', 'study', 'test', 'reflect', 'rest', 'study', 'test', 'reflect']);
});
test('学習は閉じていても進み、テストは止まる', () => {
  const s = createSession({ id: 's', now: 0, turns: [1], min });
  assert.equal(tick(s, 21 * 6e4), true); next(s, 21 * 6e4); assert.equal(current(s).p, 'test');
  assert.equal(tick(s, 60 * 6e4), false); assert.equal(remaining(s, 60 * 6e4), 5 * 6e4);
});
test('予定は曜日と10分の猶予で1日1回', () => {
  const now = new Date(2027, 0, 4, 19, 5).getTime(), l = [{ id: 'x', time: '19:00', days: [1] }];
  assert.equal(dueSchedule(l, {}, now).id, 'x'); assert.equal(dueSchedule(l, { x: new Date(now).toDateString() }, now), undefined);
  assert.equal(dueSchedule(l, {}, now + 6 * 6e4), undefined); assert.equal(dueSchedule([{ ...l[0], days: [2] }], {}, now), undefined);
});

const vocab = Q.parseVocab(fs.readFileSync('content/vocab.tsv', 'utf8')), topics = JSON.parse(fs.readFileSync('content/grammar.json')), gram = Q.parseGrammar(topics);
test('教材の形式', () => {
  assert.equal(new Set([...vocab, ...gram].map(x => x.id)).size, vocab.length + gram.length);
  for (const v of vocab) { assert.ok(v.word && v.ja && v.ex && v.exja && 'v n a ad'.split(' ').includes(v.pos) && [1, 2, 3].includes(v.level), v.id); }
  for (const g of gram) { assert.equal(new Set(g.choices).size, 4, g.id); assert.match(g.q, /\( \)/, g.id); assert.ok(g.explain); }
});
test('全単語の全形式で、選択肢が4つ重複なく正解を1つ含む', () => {
  for (const v of vocab) for (const r of [0.1, 0.6, 0.9]) {
    let first = true; const q = Q.makeQuestion(v, vocab, { rnd: () => first ? (first = false, r) : Math.random() });
    assert.equal(new Set(q.choices).size, 4, v.id); assert.ok(q.choices.includes(q.answer)); assert.equal(Q.grade(q, q.answer), true);
  }
});
test('入力式の採点は全角・大小・空白を許す。記述は保留', () => {
  assert.ok(Q.grade({ kind: 'input', answer: '3√2' }, ' ３√２ ')); assert.ok(Q.grade({ kind: 'input', answer: 'adapt' }, 'Adapt.')); assert.equal(Q.grade({ kind: 'input', answer: 'a' }, ''), false); assert.equal(Q.grade({ kind: 'free' }, 'x'), null);
});
test('自分の単語帳', () => assert.deepEqual(Q.parseWordList('take off\t離陸する、脱ぐ\nput on, 着る\n\nbad').map(x => x.word), ['take off', 'put on']));
test('弱点・助言・連続日数・まとめ', () => {
  const ev = [...Array(6)].flatMap(() => [A('a', '2027-01-01', false, 'test', '文法：時制'), A('b', '2027-01-01', true, 'test', '単語：意味')]);
  ev.push({ k: 'turn', d: '2027-01-01', min: 20, score: 6, total: 12, title: 'a|b' }, { k: 'turn', d: '2027-01-02', min: 20, score: 6, total: 12, title: 't' });
  assert.deepEqual(weak(ev).map(w => w.skill), ['文法：時制']); assert.equal(streak(ev, '2027-01-03'), 2);
  const now = Date.parse('2027-01-02T12:00:00Z'); assert.match(advice(ev, now)[0], /時制/); assert.match(summaryMarkdown('A', ev, now), /a b \| 6\/12/);
});

test('動画一覧: 重複なし、テストへつながる、再生回数には確認日がある', () => {
  const vs = Q.parseVideos(fs.readFileSync('content/videos.tsv', 'utf8')), units = new Set([...gram.map(g => g.unit), 'grammar:auto', ...Object.keys(KINDS).map(k => 'ai:' + k)]);
  assert.equal(new Set(vs.map(v => v.id)).size, vs.length);
  for (const v of vs) { assert.match(v.id, /^[\w-]{11}$/); assert.ok(v.title && v.theme && units.has(v.m), v.id); if (v.views) assert.ok(/^20\d\d-\d\d-\d\d$/.test(v.date) && v.ch, v.id); }
});

function fakeRemote() { const f = new Map(); let n = 0; return { f, list: async () => new Map([...f].map(([p, x]) => [p, x.sha])), read: async sha => [...f.values()].find(x => x.sha === sha).text, write: async (p, text, sha) => { assert.equal(f.get(p)?.sha, sha); const s = 's' + n++; f.set(p, { sha: s, text }); return s; } }; }
function fakeStore(device) { const all = [], ids = new Set(); return { device, all, merge: r => { const x = r.filter(e => !ids.has(e.id) && ids.add(e.id)); all.push(...x); return x.length; } }; }
test('2台の履歴が衝突せず同じになる。変化がなければ書かない', async () => {
  const r = fakeRemote(), a = fakeStore('A'), b = fakeStore('B'), sa = {}, sb = {}, t = Date.parse('2027-01-01');
  a.merge([{ id: '1', t, d: '2027-01-01', dev: 'A' }]); b.merge([{ id: '2', t, d: '2027-01-01', dev: 'B' }]);
  await sync(r, a, sa); await sync(r, b, sb); await sync(r, a, sa);
  assert.deepEqual(a.all.map(e => e.id).sort(), ['1', '2']); assert.equal(b.all.length, 2); assert.equal(r.f.size, 2);
  assert.deepEqual(await sync(r, a, sa), { got: 0, put: 0 }); assert.deepEqual(fromLines('{"id":1}\nbroken\n'), [{ id: 1 }]);
});
test('公開リポジトリには接続しない', async () => {
  await assert.rejects(github({ repo: 'o/r', token: 't' }, async () => new Response('{"private":false}')).list(), /公開/);
});
test('AIの不正な問題を除き、エラーと費用を扱う', async () => {
  const ok = { type: 'choice', q: 'q', choices: ['a', 'b', 'c', 'd'], answer: 'a', skill: 's', explain: 'e' };
  assert.equal(cleanSet({ questions: [ok, { ...ok, answer: 'z' }, { ...ok, choices: ['a', 'a', 'b', 'c'] }] }, KINDS.grammar).questions.length, 1);
  assert.throws(() => cleanSet({ questions: [ok], passage: '' }, KINDS.reading));
  let sent; const f = (body, status = 200) => async (u, o) => { sent = JSON.parse(o.body); return new Response(JSON.stringify(body), { status }); };
  const res = await makeSet('k', { kind: 'grammar', weak: [] }, f({ stop_reason: 'end_turn', usage: { input_tokens: 1e6, output_tokens: 1e6 }, content: [{ type: 'thinking' }, { type: 'text', text: JSON.stringify({ title: 't', passage: '', questions: [ok] }) }] }));
  assert.equal(res.cost, 0.6); assert.equal(sent.model, 'claude-haiku-5-5'); assert.ok(!('temperature' in sent));
  await assert.rejects(makeSet('k', { kind: 'math', weak: [] }, f({ stop_reason: 'refusal', content: [] })), /控え/);
  await assert.rejects(makeSet('k', { kind: 'math', weak: [] }, f({}, 401)), /APIキー/);
});
test('内蔵の応用問題は形式が正しく、正解がただ1つ', () => {
  const sets = JSON.parse(fs.readFileSync(new URL('../content/sets.json', import.meta.url))), seen = new Set();
  for (const s of sets) {
    assert.ok(!seen.has(s.id) && seen.add(s.id)); assert.ok(s.title && s.group && s.lesson && s.min.study && s.min.test, s.id);
    for (const q of s.questions) {
      assert.ok(q.q && q.answer && q.explain && q.skill, s.id);
      if (q.type === 'choice') { assert.equal(new Set(q.choices).size, 4); assert.ok(q.choices.includes(q.answer)); } else assert.ok(['input', 'free'].includes(q.type));
    }
  }
  const it = sets.flatMap(Q.setItems); assert.equal(it.length, 89); assert.equal(new Set(it.map(x => x.id)).size, 89);
});
test('負の数や分数は、入力の仕方が違っても正解になる', () => {
  const q = { kind: 'input', answer: '-3/8' };
  for (const s of ['-3/8', '−3/8', '－３／８', ' -3/8 ']) assert.ok(Q.grade(q, s), s);
  assert.equal(Q.grade(q, '3/8'), false);
});
test('時間のかかる問題は復習で2問までにし、時間を足す', () => {
  const by = new Map([['a', { each: 3 }], ['b', {}], ['c', { each: 4 }], ['d', { each: 3 }], ['e', { each: 1 }]]);
  assert.deepEqual(Q.pickReview(['a', 'b', 'c', 'd', 'e'], by), { ids: ['a', 'b', 'c', 'e'], extra: 7 });
});
test('教材ごとの時間が、進行と合計時間に反映される', () => {
  const s = createSession({ id: 'p', now: 0, turns: [{ m: 'x', plan: { study: 10, test: 20 } }, { m: 'y' }], min, review: [] });
  assert.deepEqual(s.steps.map(x => x.ms / 6e4), [10, 20, 3, 2, 20, 5, 3]);
  assert.equal(totalMinutes(2, min, [{ study: 10, test: 20 }, undefined]), 63);
});
test('Geminiの採点: 送る形、費用、失敗の扱い', async () => {
  let req; const f = (body, status = 200) => async (u, o) => { req = { u, h: o.headers, b: JSON.parse(o.body) }; return new Response(JSON.stringify(body), { status }); };
  const ok = (d, finishReason = 'STOP') => ({ candidates: [{ finishReason, content: { parts: [{ text: '考え中', thought: true }, { text: JSON.stringify(d) }] } }], usageMetadata: { promptTokenCount: 1e6, candidatesTokenCount: 5e5, thoughtsTokenCount: 5e5 } });
  const e = { q: 'q', text: '答案', answer: 'a', who: '1' }, d = { score: 120, good: 'g', fix: 'f', revised: 'r' };
  assert.deepEqual(await gradeFree('KEY', e, f(ok(d))), { ...d, score: 100, cost: 9 });
  assert.ok(!req.u.includes('KEY') && req.h['x-goog-api-key'] === 'KEY'); assert.equal(req.b.generationConfig.responseFormat.text.mimeType, 'APPLICATION_JSON'); assert.match(req.b.contents[0].parts[0].text, /答案/);
  await assert.rejects(gradeFree('k', e, f(ok(d, 'MAX_TOKENS'))), x => /途中/.test(x.message) && x.cost === 9);
  await assert.rejects(gradeFree('k', e, f({ promptFeedback: { blockReason: 'SAFETY' } })), /控え/);
  await assert.rejects(gradeFree('k', e, f(ok({ good: 'g' }))), /読み取れません/);
  await assert.rejects(gradeFree('k', e, f({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, 400)), /キーが正しくありません/);
});
test('学習アプリはGeminiを読み込まず、接続先にも含まない', () => {
  for (const p of ['index.html', 'js/ai.js']) assert.doesNotMatch(fs.readFileSync(p, 'utf8'), /generativelanguage|gemini-|x-goog/);
  assert.doesNotMatch(fs.readFileSync('js/app.js', 'utf8'), /gemini\.js|grade\.html/);
});
test('同じ答案に採点が重なったら、最後の採点だけを数える', () => {
  const g = (t, score, ref = 'a') => ({ k: 'grade', ref, t, score, skill: 's', d: '2027-01-01' });
  assert.deepEqual(scored([g(1, 100), g(2, 40), g(3, 80, 'b')]).map(x => x.ok), [false, true]);
});
