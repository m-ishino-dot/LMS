import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { isDone, step, buildCards, dueItems, cumulativeItems, planReview, reviewMinutes, dayOf, addDays } from '../js/srs.js';
import { createSession, current, next, tick, remaining, totalMinutes, dueSchedule } from '../js/session.js';
import * as Q from '../js/quiz.js'; import { completion, wordStates, retention, unkept, wordOf, weak, advice, streak, summaryMarkdown } from '../js/stats.js';
import { sync, github, fromLines } from '../js/sync.js'; import { cleanSet, makeSet, gradeFree, makePhotoSet, makeUsage, KINDS } from '../js/ai.js'; import * as D from '../js/dict.js'; import { PHOTO, plan, split, finalPlan } from '../js/photo.js'; import { pack, unpack } from '../js/settings.js';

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
  await assert.rejects(gradeFree('k', { q: 'q', text: 't' }, f({}, 401)), /APIキー/);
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
  const it = sets.flatMap(Q.setItems); assert.equal(it.length, 185); assert.equal(new Set(it.map(x => x.id)).size, 185);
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
test('設定のひかえは元に戻り、壊れたものや不正な値は入れない', () => {
  const c = { at: 5, repo: 'o/r', token: 't', key: 'k', goal: '志望校😀', who: '2', limit: 20, nq: 20, min, turns: [{ m: 'vocab:2' }], schedule: [{ id: 'a', time: '19:00', days: [1] }] }, { at, ...want } = c;
  assert.deepEqual(unpack(' ' + pack(c).slice(0, 9) + '\n' + pack(c).slice(9)), want);
  for (const x of ['', 'abc', 'LMS1.', pack(c).slice(0, -9)]) assert.equal(unpack(x), null);
  const bad = unpack(pack({ limit: '"><b>', who: '9', schedule: [{ id: 'a', time: '"><b>', days: [] }], turns: [{}] })); assert.deepEqual(bad, { schedule: [], turns: [] });
});

test('写真の教材: 種類ごとの時間、憶える量、使い方の内訳', () => {
  const g = (k, m, r) => { const p = plan(k, m, r); return [p.study, p.test, p.words, p.questions]; };
  assert.deepEqual(g('vocab'), [20, 7, 50, 0]); assert.deepEqual(g('grammar'), [20, 7, 5, 8]); assert.deepEqual(g('reading'), [20, 10, 10, 5]); assert.deepEqual(g('terms'), [20, 5, 0, 15]);
  assert.equal(plan('vocab', { study: 10 }).words, 25); assert.equal(plan('vocab', { study: 40, test: 5 }).words, 37); // テストで答えきれる量まで
  assert.equal(plan('vocab', {}, [0.5, 0.5, 0.5]).words, 50); // 単語帳の目標は自動で変えない
  assert.equal(plan('reading', {}, [1, 1]).words, 10); assert.equal(plan('reading', {}, [0, 0.9, 0.9, 1]).words, 13); assert.equal(plan('reading', {}, [0.5, 0.5, 0.5]).words, 8);
  for (const v of vocab) assert.equal(Q.makeQuestion(v, vocab, { stage: 5, quick: true }).skill, '単語：意味');
  for (const k in PHOTO) for (const study of [3, 7, 20, 60]) for (const test of [2, 5, 40]) { const p = plan(k, { study, test }); assert.ok(p.goal >= 1 && p.floor <= p.goal, k); assert.equal(split(k, study).reduce((a, x) => a + x[1], 0), study); }
});
test('写真から作るテスト: 画像の送り方と、使えない項目の除外', async () => {
  const q = { type: 'choice', skill: '内容理解', q: 'q', choices: ['a', 'b', 'c', 'd'], answer: 'a', explain: 'e' }; let sent;
  const f = data => async (u, o) => { sent = JSON.parse(o.body); return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 5e3, output_tokens: 1e3 }, content: [{ type: 'text', text: JSON.stringify(data) }] })); };
  const run = (kind, data) => makePhotoSet('k', { shots: ['data:image/jpeg;base64,AAAA'], plan: plan(kind), kind: PHOTO[kind] }, f(data));
  const w = { word: 'adapt', pos: 'v', ja: '適応する' }, v = await run('vocab', { title: 't', subject: '英語', words: [w, { ...w, word: 'Adapt' }, { ...w, word: 'x', ja: ' ' }], questions: [q] });
  assert.deepEqual(sent.messages[0].content[0], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
  assert.equal(v.set.words.length, 1); assert.equal(v.set.questions, undefined); assert.ok(Math.abs(v.cost - 0.02) < 1e-9);
  const r = await run('reading', { title: 't', subject: '英語', words: [w], questions: [q, { ...q, answer: 'z' }] });
  assert.equal(r.set.questions.length, 1); assert.equal(Q.makeQuestion(Q.setItems({ ...r.set, id: '1' })[0], []).book, true);
  await assert.rejects(run('vocab', { title: '', subject: '英語', words: [], questions: [] }), e => /撮り直/.test(e.message) && e.cost > 0);
  assert.equal(buildCards([A('a', '2027-01-01', false, 'book')]).size, 0); // 本文が要る問題は復習に出さない
});

test('復習タイム: できなかった項目を翌日の先頭に、まとめの枠は残す', () => {
  const D = '2027-01-01', N = '2027-01-02', ids = (p, n) => Array.from({ length: n }, (_, i) => p + i), known = () => true;
  const cards = buildCards([...ids('x', 30).map(i => A(i, D, false)), ...ids('o', 20).map(i => A(i, D, true))]);
  assert.equal(planReview(cards, D, { known }).ids.length, 0); // 当日は出ない
  const r = planReview(cards, N, { known, missOnly: true }); assert.equal(r.ids.length, 30); assert.equal(r.miss, 30); assert.equal(reviewMinutes(30, 5), 6); assert.equal(reviewMinutes(3, 5), 5); assert.equal(reviewMinutes(0, 5), 0);
  assert.equal(planReview(cards, '2027-01-04', { known, cum: ids('o', 20) }).ids.length, 45);
  assert.equal(planReview(buildCards(ids('x', 70).map(i => A(i, D, false))), N, { known }).ids.length, 50);
});
test('単語の定着: 文法などを除き、同じ語は1語と数え、まだの語を集める', () => {
  const D = '2027-01-01', N = '2027-01-02', ev = [A('v:a', D, false), A('v:b', D, true), A('w:s1:c', D, false), A('v:d', D, true), A('g:t:0', D, true), A('v:a', D, true, 'retry'), A('v:a', N, true, 'review'), A('w:s1:c', N, false, 'review'), A('v:d', '2027-01-04', true, 'review'), A('w:s1:D', '2027-01-04', true)];
  const [r] = retention(ev, () => 'u', wordOf); assert.deepEqual([r.n, r.kept, r.wait, r.miss], [4, 2, 1, 1]);
  assert.deepEqual(retention(ev, id => id.slice(0, 2)).map(x => [x.unit, x.n]).sort(), [['v:', 3], ['w:', 2]]);
  assert.deepEqual(retention(ev, (id, x) => x.first, wordOf).map(x => [x.unit, x.n]), [[D, 4]]);
  assert.deepEqual(unkept(ev, '2027-01-05', () => true).sort(), ['v:b', 'w:s1:c']); assert.deepEqual(unkept(ev, N, () => true), ['v:b', 'w:s1:c']); // 今日解いた語は後ろ
  assert.deepEqual(retention([A('g:t:0', D, true)], () => 'u'), []);
});
test('例文の問題: 単語の位置と、1回5問の上限', () => {
  assert.equal(Q.spot('achieve', 'She finally achieved it.').text, 'achieved'); assert.equal(Q.spot('activity', 'Club activities are fun.').text, 'activities'); assert.equal(Q.spot('undergo', 'He underwent surgery.'), null); assert.equal(Q.spot('take off', 'We take off soon.').same, true); assert.equal(Q.spot('〜(', 'x'), null);
  assert.equal(Q.exampleIds(vocab.slice(0, 50)).size, 5); assert.equal(Q.exampleIds(vocab.slice(0, 6)).size, 2); assert.equal(Q.exampleIds(gram).size, 0);
  for (const v of vocab) for (const r of [0.1, 0.9]) { let f = true; const q = Q.makeQuestion(v, vocab, { example: true, quick: true, rnd: () => f ? (f = false, r) : Math.random() }); assert.equal(new Set(q.choices).size, 4); assert.ok(q.choices.includes(q.answer)); if (q.skill.endsWith('空所')) assert.ok(!Q.spot(v.word, q.q.split('\n')[0]), v.word); }
});
test('学習0分のまとめテストは、テストから始まる', () => assert.deepEqual(createSession({ id: 'w', now: 0, turns: [{ m: 'weak', plan: finalPlan(7) }], min }).steps.map(x => x.p), ['test', 'reflect']));
test('総括テスト: 7分と10分の問題数', () => { assert.deepEqual([finalPlan(7).count, finalPlan(10).count], [46, 70]); assert.equal(Q.exampleIds(vocab.slice(0, 46), 10).size, 10); });

import * as P from '../js/practice.js'; import { makeDrill } from '../js/ai.js';
const drills = JSON.parse(fs.readFileSync(new URL('../content/practice.json', import.meta.url)));
test('実戦の内蔵問題: 長さ、空所と下線の位置、全誤答に理由がある', () => {
  assert.equal(new Set(drills.map(d => d.id)).size, drills.length);
  for (const d of drills) {
    const n = d.passage.split(/\s+/).length; assert.ok(n >= 110 && n <= 135, `${d.id} ${n}`);
    const c = P.cleanDrill(d); assert.deepEqual(c.blanks, d.blanks, d.id); assert.deepEqual(c.lines, d.lines, d.id); assert.equal(c.blanks.length, 4); assert.equal(c.lines.length, 2);
    for (const b of d.blanks) assert.ok(vocab.some(v => v.word === b.word && v.level <= 2), b.word);
    const h = P.passageHtml(d, [null, null, null, null]); for (const b of d.blanks) assert.equal(P.place(h.replace(/<[^>]+>/g, ' '), b.answer), -1, `${d.id} ${b.answer}`); // 答えが本文に残らない
  }
});
test('実戦: 使えない問題を除き、足りなければ作り直しを求める', () => {
  const d = structuredClone(drills[0]), [a, b, c, e] = d.blanks;
  assert.equal(P.cleanDrill({ ...d, blanks: [{ ...a, answer: 'the' }, e, b, c] }).blanks.map(x => x.word).join(), [b, c, e].map(x => x.word).join());
  assert.throws(() => P.cleanDrill({ ...d, blanks: [{ ...a, wrong: { x: '', y: 'y', z: 'z' } }, b] }), /もう一度/);
  assert.throws(() => P.cleanDrill({ ...d, lines: [{ ...d.lines[0], text: 'not in the passage' }] }), /もう一度/);
  assert.throws(() => P.cleanDrill({ ...d, lines: [{ ...d.lines[0], text: d.passage.split('. ')[3] }] }), /もう一度/); // 空所を含む下線
});
test('実戦: 覚えた単語が20語になるまでは英検2級レベルの語で補う', () => {
  const w = (n, state, p) => Array.from({ length: n }, (_, i) => ({ word: p + i, ja: 'x', state })), base = vocab.filter(v => v.level <= 2);
  const few = P.candidates([...w(3, 'kept', 'k'), ...w(5, 'new', 'n')], base); assert.equal(few.length, 10); assert.equal(few.filter(x => /^k\d/.test(x.word)).length, 3); assert.ok(!few.some(x => /^n\d/.test(x.word)));
  const many = P.candidates([...w(15, 'kept', 'k'), ...w(5, 'wait', 'w'), ...w(4, 'miss', 'm')], base, new Set(['k0'])); assert.equal(many.length, 10); assert.equal(many.filter(x => /^m\d/.test(x.word)).length, 2); assert.ok(many.every(x => /^[kwm]\d/.test(x.word) && x.word !== 'k0'));
  assert.equal(P.nextDrill(drills, [{ pid: drills[0].id, t: 5 }]).id, drills[1].id); assert.equal(P.nextDrill(drills.slice(0, 2), [{ pid: drills[0].id, t: 5 }, { pid: drills[1].id, t: 9 }]).id, drills[0].id);
});
test('実戦: AIの応答を問題に直し、費用を返す', async () => {
  const d = drills[0], raw = { ...d, blanks: d.blanks.map(b => ({ ...b, wrong: Object.entries(b.wrong).map(([choice, why]) => ({ choice, why })) })) }; let sent;
  const f = data => async (u, o) => { sent = JSON.parse(o.body); return new Response(JSON.stringify({ stop_reason: 'end_turn', usage: { input_tokens: 1e3, output_tokens: 1e3 }, content: [{ type: 'text', text: JSON.stringify(data) }] })); };
  const go = data => makeDrill('k', { words: [{ word: 'avoid', ja: '避ける' }], topic: '環境', recent: [], goal: '' }, P.cleanDrill, f(data));
  const r = await go(raw); assert.deepEqual(r.drill.blanks, d.blanks); assert.ok(Math.abs(r.cost - 0.012) < 1e-9); assert.match(sent.messages[0].content, /avoid\(避ける\)/);
  await assert.rejects(go({ ...raw, blanks: [] }), e => e.cost > 0);
});

const levels = D.parseLevels(fs.readFileSync('content/cefr.tsv', 'utf8')), usage = D.parseUsage(fs.readFileSync('content/usage.tsv', 'utf8'));
test('英英辞書: 内蔵の単語のうちB1までの全部に、定義と、その語を含む組み合わせがある', () => {
  const find = D.finder(usage, []), { rows, over } = D.pickWords(vocab.map(v => ({ ...v, state: 'new' })), levels, 'all');
  assert.equal(rows.length, usage.length); assert.equal(over, vocab.length - rows.length);
  for (const w of rows) {
    const u = find(w); assert.ok(u, w.word); assert.ok(!new RegExp(`\\b${w.word}\\b`, 'i').test(u.def), w.word);
    for (const g of u.with) { assert.ok(D.PARTNERS[g.p], w.word); for (const s of g.list) assert.ok(Q.spot(w.word, s), `${w.word}: ${s}`); }
  }
});
test('英英辞書: B1を超える語と、間違えた語を出さない。表にない語は推定のレベルで決める', () => {
  const W = (word, state, x) => ({ key: word, word, state, ...x }), pick = s => D.pickWords([W('achieve', 'kept', { pos: 'v' }), W('avoid', 'miss', { pos: 'v' }), W('mitigate', 'kept', { pos: 'v' }), W('blah', 'wait', { cefr: 'B1' }), W('blur', 'new', { cefr: 'B2' })], levels, s);
  assert.deepEqual(pick('known').rows.map(w => w.word), ['achieve', 'blah']); assert.equal(pick('known').over, 1);
  assert.deepEqual(pick('seen').rows.map(w => w.word), ['achieve', 'avoid', 'blah']);
});
test('英英辞書: AIの回答は、頼んだ語と、その語を含む組み合わせだけを残す', async () => {
  const e = (word, phrases) => ({ word, def: 'd', ex: 'x', groups: [{ with: 'n', phrases }] });
  const f = async () => ({ ok: true, json: async () => ({ stop_reason: 'end_turn', usage: {}, content: [{ type: 'text', text: JSON.stringify({ entries: [e('Share', ['share a room', 'a big room']), e('other', ['other people'])] }) }] }) });
  const r = await makeUsage('k', [{ word: 'share', pos: 'v', ja: '〜を共有する' }], f);
  assert.deepEqual(r.entries, [{ word: 'share', pos: 'v', def: 'd', ex: 'x', with: [{ p: 'n', list: ['share a room'] }] }]);
  assert.ok(D.finder([], [{ k: 'dict', ...r.entries[0] }])({ word: 'share', pos: 'v' }).ai);
  const find = D.finder(usage, []); assert.equal(find({ word: 'Achieve' }).pos, 'v'); assert.equal(find({ word: 'cause', pos: 'n' }), undefined);
  await assert.rejects(makeUsage('k', [{ word: 'zzz' }], f));
});
const W = await import('../js/words.js'), F = await import('../js/files.js'), AI = await import('../js/ai.js');
test('単語の取り込み: 行の形を読み分け、文章はAIに回す', () => {
  assert.deepEqual(W.parseLine('12. take off, 離陸する、脱ぐ'), { word: 'take off', ja: '離陸する、脱ぐ' });
  assert.deepEqual(W.parseLine('abandon 〜を捨てる'), { word: 'abandon', ja: '〜を捨てる' }); assert.deepEqual(W.parseLine('well-being'), { word: 'well-being', ja: '' });
  assert.deepEqual(W.parseLine('allow O to do\tOが〜するのを許す'), { word: 'allow O to do', ja: 'Oが〜するのを許す' }); assert.equal(W.parseLine('第1章'), undefined);
  assert.equal(W.asList('The committee decided to abandon the plan because of the cost.\nIt was a hard decision for all of the members.'), null);
  assert.equal(W.asList('abandon\nadopt 採用する\nAbandon, 捨てる').length, 2);
  assert.deepEqual(W.fromRows([['番号', '単語', '意味'], ['1', 'abandon', '捨てる', 'He abandoned the old car there yesterday.'], ['2', 'adopt', '採用する']]), [{ word: 'abandon', ja: '捨てる' }, { word: 'adopt', ja: '採用する' }]);
  assert.deepEqual(F.parseCsv('a,"b, ""c"""\r\nd,e'), [['a', 'b, "c"'], ['d', 'e']]);
  assert.equal(F.decode(new Uint8Array([0x8e, 0xcc, 0x82, 0xc4, 0x82, 0xe9])), '捨てる');
});
test('ボクタン: 同じ語をまとめ、並べ替え・範囲・直し・削除が効く', () => {
  const w = (src, d, word, level) => ({ id: `w:${src}:${word}`, type: 'vocab', src, d, word, ja: 'x', level }), own = [{ id: 'v:adapt', type: 'vocab', word: 'adapt', ja: '適応する', level: 1 }, { id: 'v:zero', type: 'vocab', word: 'zero', ja: '零', level: 1 }];
  const items = [...own, w('A', '2027-01-02', 'Adapt'), w('A', '2027-01-02', 'bank', 3), w('B', '2027-01-03', 'cat', 2)], ev = [A('v:adapt', '2027-01-01', true), A('w:A:Adapt', '2027-01-05', true)];
  const c = W.catalog(items, ev); assert.equal(c.length, 3);
  const a = c.find(x => x.key === 'adapt'); assert.deepEqual([a.srcs, a.d, a.state, a.ids[0], a.stage], [['A', W.BUILTIN], '2027-01-01', 'kept', 'w:A:Adapt', 2]);
  assert.deepEqual(W.sorted(c, 'level').map(x => x.key), ['adapt', 'cat', 'bank']); assert.deepEqual(W.sorted(c, 'date').map(x => x.key), ['cat', 'bank', 'adapt']);
  assert.deepEqual(W.narrow(c, { src: 'A', az: 'A-E', level: '3' }).map(x => x.key), ['bank']);
  const p = W.patches([{ k: 'word', w: 'bank', ja: '銀行' }, { k: 'word', w: 'cat', del: true }]); assert.deepEqual(W.patched(items, p).filter(x => x.id.startsWith('w:')).map(x => x.ja), ['x', '銀行']);
  const k = W.pickCheck(Array.from({ length: 30 }, (_, i) => ({ level: i < 24 ? 1 : 3, i })), 10); assert.equal(k.filter(x => x.level === 3).length, 5);
  assert.match(W.verdict({ 1: [9, 10], 2: [4, 10] }), /標準/); assert.match(W.verdict({ 1: [1, 2] }), /判定していません/);
});
test('AI: 語の対応づけ、URLの読み取りの続き、費用の合算', async () => {
  const reply = (data, stop_reason = 'end_turn') => ({ ok: true, json: async () => ({ stop_reason, content: [{ type: 'text', text: '読みます' }, { type: 'text', text: JSON.stringify(data) }], usage: { input_tokens: 1000, output_tokens: 100 } }) });
  const x = { word: 'abandon', pos: 'v', ja: '捨てる、断念する', ex: 'He abandoned it.', exja: '彼はそれを捨てた。', level: 2, cefr: 'B2' };
  const r = await AI.makeWords('k', { list: [{ word: 'Abandons', ja: '' }, { word: 'qq', ja: '' }] }, async () => reply({ words: [{ given: 'Abandons', ...x }, { given: 'other', ...x, word: 'other' }] }));
  assert.deepEqual(r.words.map(w => [w.given, w.word]), [['abandons', 'abandon']]);
  let n = 0; const u = await AI.findWords('k', { url: 'https://example.com/a' }, async (_, o) => { const b = JSON.parse(o.body); if (n++) { assert.equal(b.messages.length, 2); return reply({ words: [{ word: 'cat', ja: '' }] }); } assert.equal(b.tools[0].name, 'web_fetch'); return reply({}, 'pause_turn'); });
  assert.equal(n, 2); assert.equal(u.words.length, 1); assert.ok(Math.abs(u.cost - 0.006) < 1e-9);
  await assert.rejects(AI.findWords('k', { text: 'a'.repeat(60001) }), /長すぎます/);
});
test('ボクタン: 完成でしぼり、チャレンジの済んでいない語から選ぶ', () => {
  const l = [{ key: 'a', state: 'kept', stage: 4, spell: true, listen: true, done: true }, { key: 'b', state: 'kept', stage: 4 }, { key: 'c', state: 'wait', stage: 1, spell: true }, { key: 'd', state: 'new', stage: 0 }].map(w => ({ spell: false, listen: false, done: false, ...w })), k = goal => W.narrow(l, { goal }).map(w => w.key).join('');
  assert.deepEqual([k('done'), k('star'), k('spell'), k('listen')], ['a', 'a', 'b', 'bc']); assert.equal(W.pickOption(l, 'spell')[0].key, 'b'); assert.equal(W.pickOption(l, 'spell').length, 3);
});
test('ボクタン: 学習しただけの内蔵の語も、学習した日に入る', () => {
  const own = ['adapt', 'zero'].map(word => ({ id: 'v:' + word, type: 'vocab', word, ja: 'x', level: 1 })), c = W.catalog(own, [{ k: 'seen', ids: ['v:adapt'], d: '2027-01-01' }, A('v:adapt', '2027-01-03', false)]);
  assert.deepEqual(c.map(x => [x.key, x.d, x.state]), [['adapt', '2027-01-01', 'miss']]);
});

test('完成: 期日の正解4回とチャレンジ1回。リスニングで⭐︎。つづりの間違いでは回数を減らさない', () => {
  const S = '単語：つづり', L = '単語：書き取り', days = ['2027-01-01', '2027-01-04', '2027-01-11', '2027-01-25'], four = days.map(d => A('v:a', d, true)), at = ev => buildCards(ev).get('v:a');
  assert.equal(at(four).stage, 4); assert.equal(isDone(at(four)), false); assert.equal(isDone(at(four.slice(0, 3))), false);
  assert.equal(isDone(at([...four.slice(0, 3), A('v:a', days[3], true, 'test', S)])), true); // 4回のうち1回がチャレンジ
  const extra = [...four, A('v:a', '2027-01-26', true, 'review', S)]; assert.equal(isDone(at(extra)), true); assert.equal(at(extra).stage, 4); // 期日前のチャレンジも認める
  assert.deepEqual(completion(extra), { n: 1, done: 1, star: 0 }); assert.deepEqual(completion([...extra, A('v:a', '2027-01-26', true, 'review', L)]), { n: 1, done: 1, star: 1 });
  assert.deepEqual(completion([...extra, A('v:a', '2027-02-24', false)]), { n: 1, done: 0, star: 0 }); // 意味を間違えると初めから
  const soft = [...four.slice(0, 2), A('v:a', '2027-01-05', false, 'review', S)]; assert.deepEqual([at(soft).stage, at(soft).due], [2, '2027-01-06']); assert.equal(wordStates(soft).get('v:a').state, 'kept');
  assert.equal(planReview(buildCards(soft), '2027-01-06', { known: () => true, missOnly: true }).ids.length, 1);
  const back = at([...soft, A('v:a', '2027-01-06', true, 'review', S)]); assert.deepEqual([back.stage, back.due, back.spell, back.hold], [2, '2027-01-11', true, undefined]); // 間違えて早めに解いても、回数は稼げない
  assert.equal(at([A('v:a', days[0], false, 'test', S)]).stage, 0);
});
test('単語テストのオプション: 割合、優先順、形式、採点', () => {
  const l = vocab.slice(0, 20), n = (m, ...f) => [...m.values()].filter(x => f.includes(x)).length, none = new Map();
  assert.equal(Q.optionForms(l, none, {}).size, 0); assert.equal(n(Q.optionForms(l, none, { spell: true }), 'spell'), 10);
  const both = Q.optionForms(l, none, { spell: true, listen: true }); assert.deepEqual([n(both, 'spell'), n(both, 'listen'), n(both, 'dict')], [7, 4, 3]); assert.equal(Q.optionForms(gram, none, { spell: true }).size, 0);
  const cards = new Map([[l[0].id, { stage: 3 }], [l[1].id, { stage: 4, spell: true }]]), m = Q.optionForms(l, cards, { spell: true }); assert.ok(m.has(l[0].id)); assert.ok(!m.has(l[1].id));
  for (const v of vocab) {
    const s = Q.makeQuestion(v, vocab, { form: 'spell' }), t = Q.makeQuestion(v, vocab, { form: 'dict' }), h = Q.makeQuestion(v, vocab, { form: 'listen' }), j = Q.makeQuestion(v, vocab, { example: 'sj', quick: true });
    assert.ok(s.kind === 'input' && !s.audio && Q.grade(s, v.word) && !Q.grade(s, v.word + 'x')); assert.ok(t.kind === 'input' && t.audio.startsWith(v.word) && !t.q.includes(v.word)); assert.ok(h.audio === v.word && h.choices.includes(v.ja));
    assert.ok(j.q.endsWith(v.exja) && j.choices.includes(v.word) && new Set(j.choices).size === 4 && j.answer === v.word);
  }
  const p = Q.makeQuestion({ id: 'w:1:x', type: 'vocab', word: 'apply for 〜', ja: '〜に申し込む' }, vocab, { form: 'spell' }); assert.ok(Q.grade(p, 'apply for')); assert.match(p.q, /2語/);
});
test('2枚1組の写真: 教材の例文を使い、ない語だけAIの例文にする', async () => {
  const reply = data => ({ ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(data) }], usage: {} }) }), base = { pos: 'v', ja: '捨てる', level: 2, cefr: 'B2' };
  const f = await AI.findWords('k', { shots: ['data:,a', 'data:,b'], pair: true }, async (_, o) => { assert.match(JSON.parse(o.body).system, /2枚で1組/); return reply({ words: [{ word: 'abandon', ja: '捨てる', ex: 'Book one.', exja: '' }, { word: 'adopt', ja: '採用する', ex: '', exja: '' }] }); });
  assert.deepEqual(f.words[1], { word: 'adopt', ja: '採用する' });
  const r = await AI.makeWords('k', { list: f.words }, async (_, o) => { assert.match(o.body, /例文: Book one/); return reply({ words: [{ given: 'abandon', word: 'abandon', ...base, ex: 'AI one.', exja: '訳' }, { given: 'adopt', word: 'adopt', ...base, ex: 'AI two.', exja: '訳2' }] }); });
  assert.deepEqual(r.words.map(w => [w.ex, w.exja, w.exby]), [['Book one.', '訳', 'book'], ['AI two.', '訳2', undefined]]);
  const c = AI.cleanPhoto({ title: 't', questions: [], words: [{ word: 'a', ...base, ex: 'B.', exja: '訳', book: true }] }, { kind: 'vocab', study: 20, test: 7 }, PHOTO.vocab); assert.equal(c.words[0].exby, 'book');
});
