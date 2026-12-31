import * as St from './store.js'; import * as Q from './quiz.js'; import * as S from './session.js'; import * as Stat from './stats.js';
import { dayOf, buildCards, cumulativeItems, planReview, reviewMinutes } from './srs.js'; import { github, sync } from './sync.js'; import { KINDS, makeSet, gradeFree, makePhotoSet, makeUsage, makeDrill } from './ai.js'; import * as P from './practice.js'; import * as Dict from './dict.js'; import { PHOTO, plan as photoPlan, split, shrink, finalPlan } from './photo.js';
import { readSource } from './files.js'; import * as W from './words.js'; import { makeWords, findWords } from './ai.js';
import { pack, unpack, vault } from './settings.js'; import { GOAL } from './srs.js';

const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const { local, all, uid } = St;
const DEF = { min: { study: 20, test: 5, reflect: 3, rest: 2, review: 5 }, nq: 20, turns: [{ m: 'vocab:2' }, { m: 'grammar:auto' }, { m: 'vocab:2' }, { m: 'grammar:auto' }], schedule: [], who: '1', goal: '', repo: '', token: '', key: '', limit: 20, photo: {} };
const saved = local.get('settings', {}); const cfg = { ...DEF, ...saved, min: { ...DEF.min, ...saved.min } };
const save = async () => { cfg.at = Date.now(); const a = local.set('settings', cfg), b = await vault.put(cfg); if (!a && !b) toast('この画面では設定を保存できません。プライベートブラウズを使っていないか確かめてください'); };
let base = [], topics = [], videos = [], builtin = [], drills0 = [], vsub = '', sess = local.get('session'), view = 'home', viewer = cfg.who, count = null, busy = '', away = false, lastSync = '';
let hideJa = false, aiForm = { kind: 'reading', range: '' }, photoKind = 'vocab', shots = [];
let add = { src: '', name: '', text: '', url: '', from: '', file: '' }, prog = '', wf = { sort: 'date' }, wmax = 50, openW = '', editW = false, added = null;
// 下のメニュー。group の画面は「その他」の中に置く
const TABS = [['home', '今日'], ['sets', '問題'], ['words', 'ボクタン'], ['practice', '実戦'], ['record', '記録'], ['more', 'その他']];
const MORE = [['dict', '英英辞書', '知っている単語を、英語の定義と組み合わせで確かめる'], ['photo', '写真から暗記テスト', '教材のページを撮り、その範囲のテストを作る'], ['videos', '講義動画', 'YouTubeの講義で学び、そのままテストへ進む'], ['settings', '設定', '時間、自動開始、GitHubへの保存、APIキー']];

/* ---- 履歴から読み出すもの ---- */
const mine = (who = cfg.who) => all.filter(e => e.who === who);
const log = e => St.log({ who: cfg.who, ...e });
const nameOf = who => all.filter(e => e.k === 'name' && e.of === who).at(-1)?.name || `学習者${who}`;
const sets = () => { const gone = new Set(all.filter(e => e.k === 'setdel').map(e => e.ref)); return all.filter(e => e.k === 'set' && !gone.has(e.set.id)).map(e => ({ ...e.set, d: e.d })).reverse(); };
const setPool = s => [...(s.questions ? Q.setItems(s) : []), ...(s.words ?? []).map(w => ({ ...w, id: `w:${s.id}:${w.word}`, unit: s.from ? `src:${s.src}` : `set:${s.id}`, src: W.srcOf(s), d: s.d, subject: '英語' }))];
const sizeOf = s => (s.words?.length ?? 0) + (s.questions?.length ?? 0);
const inner = m => builtin.find(s => 'set:' + s.id === m);
const isPhoto = m => m.startsWith('photo:'); // 写真から作っている途中のターン。できあがると set: に替わる
const planFor = (kind, min) => photoPlan(kind, min, mine().filter(e => e.k === 'turn' && e.pk === kind && e.total).map(e => e.score / e.total));
// 総括テスト: 定着していない単語・熟語から無作為に出す。weak:7 と weak:10 は分
const isWeak = m => m.startsWith('weak:');
const unkept = () => { const by = new Set(items().map(x => x.id)); return Stat.unkept(mine(), dayOf(Date.now()), id => by.has(id)); };
const planOf = m => { const p = m.startsWith('set:') && !inner(m) && sets().find(s => 'set:' + s.id === m && s.photo); return p ? planFor(p.photo, p.min) : isWeak(m) ? finalPlan(+m.slice(5)) : inner(m)?.min; };
const isAi = m => m.startsWith('ai:'), kindOf = m => KINDS[m.slice(3)];
// 解いた内蔵の応用問題にある「先に確かめる語句」。学習した単語として一覧に入れる
const setWords = () => { const first = new Map(); for (const e of mine()) if (e.k === 'turn' && !first.has(e.mat)) first.set(e.mat, e.d); return builtin.filter(s => s.words && first.has('set:' + s.id)).flatMap(s => s.words.map(([word, ja]) => ({ id: `w:${s.id}:${word}`, type: 'vocab', unit: 'setwords', src: W.SETWORDS, d: first.get('set:' + s.id), subject: '英語', word, ja }))); };
const items = () => [...W.patched([...base, ...setWords(), ...sets().flatMap(setPool)], W.patches(all)), ...(sess?.turns ?? []).filter(t => isAi(t.m)).map(t => Q.recallItem(t, kindOf(t.m).subject)), ...(sess?.turns ?? []).filter(t => isPhoto(t.m)).map(recallPhoto)];
// 単語一覧「ボクタン」。形は js/words.js の catalog を参照
const bokutan = (who = cfg.who) => W.catalog(items(), mine(who), W.patches(all));
const sources = () => [...new Set([...W.SOURCES, ...all.filter(e => e.k === 'src').map(e => e.name), ...sets().filter(s => s.words).map(W.srcOf)])];
const recallPhoto = t => Q.recallItem(t, PHOTO[t.plan.kind].subject || '用語');
const spent = () => { const m = dayOf(Date.now()).slice(0, 7); return all.filter(e => e.k === 'cost' && e.d.startsWith(m)).reduce((a, e) => a + e.usd, 0); };
const pending = who => { const done = new Set(all.filter(e => e.k === 'grade').map(e => e.ref)); return mine(who).filter(e => e.k === 'free' && !done.has(e.id)); };

function materials() {
  return [['英単語', Object.entries(Q.LEVELS).map(([l, n]) => [`vocab:${l}`, `英単語 ${n}`])],
    ['英文法', [['grammar:auto', '英文法 おまかせ'], ...topics.map(t => [`grammar:${t.id}`, `英文法 ${t.title}`])]],
    ...[...new Set(builtin.map(s => s.group))].map(g => [g, builtin.filter(s => s.group === g).map(s => [`set:${s.id}`, `${s.subject} ${s.title}`])]),
    ['動画・範囲に合わせてAIが出題', Object.entries(KINDS).map(([k, v]) => [`ai:${k}`, `動画のあと ${v.label}`])],
    ['単語・熟語の総括', [7, 10].map(n => [`weak:${n}`, `総括テスト ${n}分`])],
    ['ボクタン(ソースごとの単語)', [...new Set(sets().filter(s => s.from).map(s => s.src))].map(n => [`src:${n}`, `単語 ${n}`])],
    ['作った問題', sets().filter(s => !s.from).map(s => [`set:${s.id}`, `${s.subject} ${s.title}`])]];
}
const titleOf = m => materials().flatMap(g => g[1]).find(x => x[0] === m)?.[1] ?? '(削除された教材)';
function resolve(m) {
  if (m !== 'grammar:auto') return m;
  const cards = buildCards(mine()), sk = new Map(Stat.skills(mine()).map(s => [s.skill, s.rate]));
  const last = mine().filter(e => e.k === 'turn').at(-1)?.mat;
  const rank = topics.map((t, i) => { const own = base.filter(x => x.unit === `grammar:${t.id}`); const seen = own.some(x => cards.has(x.id)); return { m: `grammar:${t.id}`, v: seen ? (sk.get(`文法：${t.title}`) ?? 1) : 0.7 + i / 1000 }; });
  return rank.filter(x => x.m !== last).sort((a, b) => a.v - b.v)[0].m;
}

/* ---- 音と画面 ---- */
let ac; const wake = () => { try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); } catch { /* 音なしで続ける */ } };
addEventListener('pointerdown', wake);
function chime(n = 2) { if (ac?.state !== 'running') return; for (let i = 0; i < n; i++) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * 0.35; o.frequency.value = i % 2 ? 660 : 880; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.32); } }
const canSpeak = 'speechSynthesis' in window;
function speak(text) { if (!canSpeak) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US'; u.rate = 0.9; const v = speechSynthesis.getVoices().find(v => v.lang === 'en-US'); if (v) u.voice = v; speechSynthesis.speak(u); }
let lock; async function keepAwake() { try { if (sess && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); else { await lock?.release(); lock = null; } } catch { /* 非対応 */ } }
let tt; function toast(m) { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 6000); }

/* ---- 学習の進行 ---- */
const keep = () => local.set('session', sess);
// missOnly: 「写真」などから1ターンだけ始めるときは、できなかった項目だけにする
function reviewPlan(missOnly = false) {
  const today = dayOf(Date.now()), by = new Map(items().map(x => [x.id, x])), known = id => by.has(id);
  const cum = missOnly ? [] : Q.shuffle(cumulativeItems(mine(), today).filter(known));
  const r = planReview(buildCards(mine()), today, { known, cum, missOnly, light: ids => Q.pickReview(ids, by).ids }), { extra } = Q.pickReview(r.ids, by);
  const o = r.ids.length ? Q.optionForms(r.ids.map(id => by.get(id)), new Map(), wordOpts()).size : 0; // つづりと聞き取りは、1問につき8秒足す
  return { ...r, cum, min: reviewMinutes(r.ids.length, cfg.min.review) + extra + Math.ceil(o * 8 / 60) };
}
// その日の最初のターンなら、前回できなかった項目の復習タイムを付ける
const firstReview = () => { const d = dayOf(Date.now()); return mine().some(e => e.d === d && (e.k === 'turn' || e.k === 'review')) ? null : reviewPlan(true); };
function start(turns, full = true) {
  const r = (full === null ? null : full ? reviewPlan() : firstReview()) ?? { ids: [], cum: [], min: 0 };
  sess = S.createSession({ id: uid(), now: Date.now(), turns: structuredClone(turns).map(t => ({ ...t, plan: t.plan ?? planOf(t.m) })), min: { ...cfg.min, review: r.min }, review: r.ids });
  sess.cum = r.cum.length > 0; count = null; enter(); keepAwake();
}
// 単語テストのオプション。チャレンジ(つづり)とリスニング
const wordOpts = () => ({ spell: !!cfg.spell, listen: !!cfg.listen && canSpeak });
function questions(ids, quick, ex10, opt = {}, forms) { const pool = items(), by = new Map(pool.map(x => [x.id, x])), cards = buildCards(mine()); const own = ids.map(id => by.get(id)).filter(Boolean), of = forms ?? Q.optionForms(own, cards, opt), ex = [...Q.exampleIds(own.filter(x => !of.has(x.id)), ex10)]; return own.map(x => Q.makeQuestion(x, pool, { example: ex.includes(x.id) && Q.EXAMPLES[ex.indexOf(x.id) % 3], form: of.get(x.id), quick })); }
// このターンで学ぶ項目を決める
function fill(turn) {
  turn.r = resolve(turn.m); const cards = buildCards(mine()); let own = isWeak(turn.m) ? unkept().slice(0, turn.plan.count).map(id => ({ id })) : isPhoto(turn.m) ? [recallPhoto(turn)] : isAi(turn.m) ? [Q.recallItem(turn, kindOf(turn.m).subject)] : items().filter(x => x.unit === turn.r || (turn.r.startsWith('src:') && x.src === turn.r.slice(4)));
  if (turn.r.startsWith('src:')) { const seen = new Set(); own = own.filter(x => !seen.has(x.word.toLowerCase()) && seen.add(x.word.toLowerCase())); }
  if (turn.r.startsWith('grammar:')) { const other = base.filter(x => x.unit.startsWith('grammar:') && x.unit !== turn.r && cards.has(x.id)); own = [...own, ...Q.pickItems(other, cards, Math.max(0, Math.min(10, cfg.nq) - own.length))]; }
  else own = [...own.filter(x => x.type !== 'vocab'), ...Q.pickItems(own.filter(x => x.type === 'vocab'), cards, turn.plan?.words ?? cfg.nq)];
  const met = new Set(mine().flatMap(e => e.k === 'seen' ? e.ids : e.k === 'answer' ? [e.item] : [])), first = own.filter(x => x.type === 'vocab' && !met.has(x.id)).map(x => x.id); if (first.length) log({ k: 'seen', ids: first }); // テストの前に学んだ語も一覧に入れる
  turn.ids = own.map(x => x.id); turn.title = isPhoto(turn.m) ? `写真 ${PHOTO[turn.plan.kind].label}` : isAi(turn.m) ? turn.video || titleOf(turn.m) : titleOf(turn.r);
}
function enter() {
  const c = S.current(sess), turn = sess.turns[c.turn];
  if (c.p === 'study') fill(turn);
  if (S.isQuiz(sess)) {
    if (c.p === 'test' && !turn.ids) fill(turn); // 学習の段階がないまとめテスト
    const ids = c.p === 'review' ? sess.review : turn.ids, isSet = c.p === 'test' && (inner(turn.m) || (turn.plan?.kind && turn.plan.kind !== 'vocab') || items().find(x => x.id === ids[0])?.passage); // 長文と内蔵の応用問題は並び順のまま出す
    sess.quiz = { qs: questions(isSet ? ids : Q.shuffle(ids), c.p === 'test' && turn.plan?.quick, c.p === 'test' ? turn.plan?.ex : undefined, c.p === 'test' && turn.plan?.opt ? { [turn.plan.opt]: true, all: true } : c.p === 'review' || !turn.plan ? wordOpts() : {}), i: 0, ok: 0, n: 0 };
    if (!sess.quiz.qs.length) return finishQuiz();
  }
  if (c.p === 'reflect') sess.retry = null;
  if (c.p === 'done') { keepAwake(); doSync(); }
  keep(); render(); scrollTo(0, 0);
  if (c.p === 'study' && isAi(turn.m)) prepare(turn);
  if (c.p === 'study' && isPhoto(turn.m)) preparePhoto();
}
function advance() {
  const c = S.current(sess), w = sess.turns[c.turn];
  // 写真のテストがまだ作成中なら、最長3分まで待つ。それでもできなければ書き出すテストにする
  if (c.p === 'study' && isPhoto(w.m) && busy === 'prep' && (w.wait ?? 0) < 6) {
    if (S.remaining(sess, Date.now()) === 0) { w.wait = (w.wait ?? 0) + 1; c.ms = Date.now() - sess.start + 3e4; keep(); }
    return toast('テストを作っています。できるまで、もう一度見直していてください');
  }
  if (c.p === 'study') sess.turns[c.turn].min = Math.max(1, Math.round(Math.min(Date.now() - sess.start, c.ms) / 6e4));
  if (S.isQuiz(sess)) return finishQuiz();
  if (c.p === 'reflect') sess.misses = [];
  S.next(sess, Date.now()); chime(S.current(sess).p === 'rest' ? 3 : 2); enter();
}
function answer(given) {
  const z = sess.quiz, q = z.qs[z.i]; if (!q) return;
  if (canSpeak) speechSynthesis.cancel(); record(q, given); z.i++; keep();
  if (z.i >= z.qs.length) finishQuiz(); else { render(); hear(z.qs[z.i]); }
}
// 聞き取りの問題は、出たときに一度読む。つづりを続けて書くときは、キーボードを出したままにする
function hear(q) { if (q.form && q.audio) speak(q.audio); if (q.form && q.kind === 'input') $('#ans')?.focus({ preventScroll: true }); }
function record(q, given, timeout) {
  const c = S.current(sess), mode = c.p === 'review' || isWeak(sess.turns[c.turn]?.m ?? '') || ['check', 'opt'].includes(sess.turns[c.turn]?.m) ? 'review' : q.book ? 'book' : 'test', ok = Q.grade(q, given), z = sess.quiz;
  if (ok === null) { if (given?.trim()) sess.misses.push({ q, free: log({ k: 'free', item: q.item, skill: q.skill, subject: q.subject, q: q.q, answer: q.answer, explain: q.explain, text: given.trim() }).id }); return; }
  const lv = c.p === 'test' && sess.turns[c.turn].lvs?.[q.item]; if (lv) { const x = (sess.turns[c.turn].lv ??= {})[lv] ??= [0, 0]; x[1]++; if (ok) x[0]++; }
  z.n++; if (ok) z.ok++; else sess.misses.push({ q, given });
  log({ k: 'answer', item: q.item, skill: q.skill, subject: q.subject, ok, mode, sid: sess.id, ...(!ok && given && { given }), ...(timeout && { timeout }) });
}
function finishQuiz() {
  const z = sess.quiz, c = S.current(sess), draft = $('#ans')?.value;
  if (z.i < z.qs.length && draft) record(z.qs[z.i++], draft);
  if (c.p === 'test') { // 時間切れの問題は「まだできない」として翌日の復習にまわす
    for (; z.i < z.qs.length; z.i++) record(z.qs[z.i], '', true);
    const t = sess.turns[c.turn]; Object.assign(t, { score: z.ok, total: z.n });
    if (z.qs.length) log({ k: 'turn', sid: sess.id, mat: t.r, title: t.title, video: isAi(t.m) || isPhoto(t.m) ? '' : t.video || '', vid: t.vid || '', min: t.plan?.study === 0 ? 0 : t.min ?? t.plan?.study ?? cfg.min.study, score: z.ok, total: z.n, ...(t.plan?.kind && { pk: t.plan.kind }), ...(t.lv && { lv: t.lv }) }); doSync();
  } else { log({ k: 'review', cum: sess.cum, score: z.ok, total: z.n }); sess.reviewed = { score: z.ok, total: z.n }; }
  S.next(sess, Date.now()); chime(); enter();
}
function stop() { sess = null; keep(); local.set('session', null); keepAwake(); go('home'); doSync(); }

/* ---- 同期とAI ---- */
let syncing = false;
async function doSync(loud) {
  if (!cfg.repo || !cfg.token || syncing) return; syncing = true; $('#status').textContent = '保存中…';
  try {
    const seen = all.length ? local.get('seen:' + cfg.repo, {}) : {};
    const r = await sync(github(cfg), { ...St, merge: St.merge }, seen, () => ['1', '2'].filter(w => mine(w).length).map(w => [`summary-${w}.md`, Stat.summaryMarkdown(nameOf(w), mine(w), Date.now())]));
    local.set('seen:' + cfg.repo, seen); lastSync = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }); $('#status').textContent = `GitHubに保存済み ${lastSync}`;
    if (r.got && !sess && !['settings', 'sets', 'photo', 'practice', 'add', 'words'].includes(view)) render(); if (loud) toast('GitHubと同期しました');
  } catch (e) { $('#status').textContent = '未保存(端末内に保管)'; if (loud) toast(e instanceof TypeError ? 'GitHubに接続できません。通信環境を確かめてください' : e.message); } finally { syncing = false; }
}
async function ai(label, job) {
  if (busy) return; if (!cfg.key) return toast('設定で Claude のAPIキーを登録すると使えます');
  if (spent() >= cfg.limit) return toast(`今月のAI利用が上限(${cfg.limit}ドル)に達しました`);
  busy = label; render();
  try { const r = await job(); log({ k: 'cost', usd: r.cost }); return r; } catch (e) { if (e.cost) log({ k: 'cost', usd: e.cost }); toast(e.message); } finally { busy = ''; render(); }
}
async function createSet() {
  const f = { ...aiForm }; const r = await ai('make', () => makeSet(cfg.key, { ...f, goal: cfg.goal, weak: Stat.weak(mine()).slice(0, 5).map(w => w.skill) })); if (!r) return;
  log({ k: 'set', set: { id: uid(), ai: true, ...r.set } }); toast(`「${r.set.title}」を作りました`); render(); doSync();
}
// 動画を見ている間に問題を作る。間に合わない・キーがない場合は、要点を書き出すテストになる
async function prepare(turn) {
  if (!cfg.key || !turn.video || spent() >= cfg.limit) return;
  const sid = sess.id, i = sess.i, r = await ai('prep', () => makeSet(cfg.key, { kind: turn.m.slice(3), range: turn.video, goal: cfg.goal, weak: Stat.weak(mine()).slice(0, 5).map(w => w.skill) }));
  if (!r) return;
  const set = { id: uid(), ai: true, ...r.set }; log({ k: 'set', set });
  if (sess?.id === sid && sess.i === i) { sess.turns[S.current(sess).turn].ids = Q.setItems(set).map(x => x.id); keep(); render(); }
}
// 暗記の時間中に、写真からテストを作る。通信が切れたときは1回だけ自動でやり直す
async function preparePhoto() {
  if (!shots.length || !sess || busy) return;
  const sid = sess.id, i = sess.i, t = sess.turns[S.current(sess).turn], here = () => sess?.id === sid && sess.i === i, kind = PHOTO[t.plan.kind];
  const r = await ai('prep', () => makePhotoSet(cfg.key, { shots, plan: t.plan, kind, goal: cfg.goal, pair: t.pair }));
  if (!r) { if (here() && !t.again) { t.again = true; setTimeout(() => here() && isPhoto(t.m) && preparePhoto(), 3000); } return; }
  const set = { id: uid(), ai: true, ...r.set, ...(t.src && { src: t.src }) }; log({ k: 'set', set }); shots = [];
  if (here()) { t.m = 'set:' + set.id; delete t.video; fill(t); keep(); render(); }
  doSync();
}
async function addShots(files) {
  for (const f of [...files]) {
    if (shots.length >= 6) { toast('写真は6枚までです'); break; }
    try { shots.push(await shrink(f)); } catch { toast('読み込めない写真がありました。カメラで撮り直すか、別の写真を選んでください'); }
  }
  render();
}
async function gradeOne(id) {
  const e = all.find(x => x.id === id), it = items().find(x => x.id === e.item);
  const r = await ai(id, () => gradeFree(cfg.key, { ...e, passage: it?.passage ?? drills().find(d => e.item.startsWith(`p:${d.id}:`))?.passage, goal: cfg.goal })); if (!r) return;
  log({ k: 'grade', ref: id, item: e.item, skill: e.skill, subject: e.subject, who: e.who, score: r.score, good: r.good, fix: r.fix, revised: r.revised, by: 'ai' }); render(); doSync();
}

/* ---- 実戦(本体は practice.js) ---- */
let drill = local.get('drill'), opened = null;
const keepDrill = () => local.set('drill', drill);
const drills = () => [...drills0, ...all.filter(e => e.k === 'drill').map(e => e.drill)];
const battles = (who = cfg.who) => mine(who).filter(e => e.k === 'battle');
function myWords() { // 同じ語は1つにまとめ、定着の状態を付ける
  const by = new Map(), st = Stat.wordStates(knownOnly(mine()), Stat.wordOf);
  for (const x of items()) if (x.type === 'vocab') { const k = x.word.toLowerCase(); if (!by.has(k)) by.set(k, { ...x, state: st.get(k)?.state ?? 'new', id: st.get(k)?.id ?? x.id }); }
  return by;
}
function practiceView() {
  const e = opened && all.find(x => x.id === opened), d = drills().find(x => x.id === (e?.pid ?? drill?.pid));
  if (e && d) { const w = myWords(); return P.resultView(d, e, { freeCard, wordOf: x => w.get(x.toLowerCase()) }); }
  if (drill && d) return P.examView(d, drill);
  return P.homeView({ drills: drills(), battles: battles(), count: P.learned([...myWords().values()]).length, hasKey: !!cfg.key, busy, spent: spent(), limit: cfg.limit });
}
function beginDrill(d) { drill = P.begin(d, Date.now()); opened = null; keepDrill(); render(); scrollTo(0, 0); }
async function createDrill() {
  const past = battles().slice(-5), by = new Map(drills().map(d => [d.id, d])), used = new Set(past.flatMap(e => by.get(e.pid)?.blanks.map(b => b.word.toLowerCase()) ?? []));
  const words = P.candidates([...myWords().values()], base.filter(x => x.unit === 'vocab:1' || x.unit === 'vocab:2'), used), topic = Q.shuffle(P.TOPICS)[0];
  const r = await ai('drill', () => makeDrill(cfg.key, { words, topic, recent: past.map(e => e.title), goal: cfg.goal }, P.cleanDrill)); if (!r) return;
  const d = { id: uid(), ...r.drill }; log({ k: 'drill', drill: d }); doSync();
  if (view === 'practice' && !drill && !opened && !sess) beginDrill(d); else toast('実戦の新しい問題ができました');
}
async function markDrill() {
  const d = drills().find(x => x.id === drill.pid), empty = drill.picks.filter(x => !x).length + drill.texts.filter(x => !x.trim()).length;
  if (empty && !twice('bmark', `まだ答えていない問題が${empty}問あります。このまま採点するなら、もう一度押してください`)) return;
  const w = myWords(), s = drill; drill = null; keepDrill();
  d.blanks.forEach((b, i) => { const ok = s.picks[i] === b.answer; log({ k: 'answer', item: w.get(b.word.toLowerCase())?.id ?? `p:${d.id}:${i}`, skill: '実戦：空所補充', subject: '英語', ok, mode: 'battle', ...(!ok && s.picks[i] && { given: s.picks[i] }) }); });
  const frees = d.lines.map((l, i) => s.texts[i].trim() ? log({ k: 'free', item: `p:${d.id}:${i}`, skill: '実戦：下線部和訳', subject: '英語', q: `次の英文を、本文の流れに合うように和訳する。\n${l.text}`, answer: l.answer, explain: l.explain, text: s.texts[i].trim() }).id : null);
  opened = log({ k: 'battle', pid: d.id, title: d.theme, picks: s.picks, frees, score: P.scoreOf(d, s.picks), total: d.blanks.length, min: Math.max(1, Math.min(30, Math.round((Date.now() - s.start) / 6e4))) }).id;
  render(); scrollTo(0, 0); doSync();
  if (cfg.key && !busy && spent() < cfg.limit) for (const id of frees) if (id && !sess) await gradeOne(id); // 和訳は続けてAIが採点する
}

/* ---- 画面 ---- */
const say = t => canSpeak ? `<button class="fix" data-act="say" data-v="${esc(t)}" aria-label="発音を聞く">音声</button>` : '';
const sheet = (ms, el) => { const u = ms <= 36e4 ? 3e4 : 6e4; return Array.from({ length: Math.ceil(ms / u) }, (_, i) => `<i style="--f:${Math.max(0, Math.min(1, el / u - i)) * 100}%"></i>`).join(''); };
const mmss = ms => { const s = Math.ceil(ms / 1e3); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const opts = sel => materials().filter(g => g[1].length).map(([g, o]) => `<optgroup label="${g}">${o.map(([v, t]) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(t)}</option>`).join('')}</optgroup>`).join('');
const DAYS = '日月火水木金土';

function home() {
  const r = reviewPlan(), n = cfg.turns.length, m = S.totalMinutes(n, cfg.min, cfg.turns.map(t => planOf(t.m))) + r.min;
  const nx = cfg.schedule.map(x => `${x.days.map(d => DAYS[d]).join('')} ${x.time}`).join('、');
  return `<h1>今日は${n}ターン、${Math.floor(m / 60) ? Math.floor(m / 60) + '時間' : ''}${m % 60 ? m % 60 + '分' : ''}</h1>
  <p>${r.ids.length ? `最初に復習タイムが${r.ids.length}問(${r.min}分)あります。${r.miss ? `前回できなかった${r.miss}問を含みます。` : ''}${r.cum.length ? '3日分のまとめを含みます。' : ''}` : '今日の復習はありません。'}</p>
  <button class="go" data-act="start">はじめる</button>
  <p><button data-act="go" data-v="sets" style="width:100%">写真を撮って単語を追加する</button></p>
  <p><button data-act="go" data-v="photo" style="width:100%">教材の写真から暗記テストを作る</button></p>
  <p class="sub">${nx ? `自動開始: ${esc(nx)}` : '開始時刻は「設定」で決められます。'}</p>
  ${cfg.repo && cfg.token ? '' : '<p class="sub">この画面には、記録の保存先がまだ設定されていません。設定したことがあるなら、「設定」の「設定のひかえ」で戻せます。</p>'}
  <section class="hero"><h2>単語テストのオプション</h2>
  <label><input type="checkbox" data-opt="spell" ${cfg.spell ? 'checked' : ''}> チャレンジ(つづりを書く)</label>
  <label><input type="checkbox" data-opt="listen" ${cfg.listen ? 'checked' : ''} ${canSpeak ? '' : 'disabled'}> リスニング(聴いて選ぶ・書き取る)</label>
  <p class="sub">入れると、毎日の単語ターンと復習タイムの一部がこの形式になります。単語は${GOAL}回の正解で完成です。うち1回はチャレンジが要り、リスニングにも正解すると⭐︎が付きます。</p></section>
  ${wordHero(mine())}
  <h2>ターンの中身</h2>${cfg.turns.map((t, i) => `<section class="turn"><div class="row"><b class="fix">${i + 1}</b><select data-turn="${i}" data-f="m" aria-label="ターン${i + 1}の教材">${opts(t.m)}</select>${n > 1 ? `<button class="fix" data-act="delturn" data-v="${i}" aria-label="ターン${i + 1}を外す">外す</button>` : ''}</div>
  <details ${t.video || t.url ? 'open' : ''}><summary>先に動画で学ぶ${t.video ? `：${esc(t.video)}` : ''}</summary><label>講座名(スタディサプリ、YouTubeなど)<input data-turn="${i}" data-f="video" value="${esc(t.video)}" placeholder="例: 高3 スタンダード英文法 第5講"></label><label>動画のURL<input type="url" data-turn="${i}" data-f="url" value="${esc(t.url)}" placeholder="https://"></label></details></section>`).join('')}
  ${n < 6 ? '<p><button data-act="addturn">ターンを追加</button></p>' : ''}
  <p class="sub">1ターン: 学習${cfg.min.study}分、テスト${cfg.min.test}分、振り返り${cfg.min.reflect}分、休憩${cfg.min.rest}分${cfg.turns.some(t => planOf(t.m)) ? '。応用問題や写真の教材は、教材ごとに決めた時間になります' : ''}</p>`;
}
function question(q) {
  const p = q.passage && q.passageMode !== 'listen' ? `<div class="passage ${q.subject === '英語' ? 'en' : ''}" tabindex="0">${esc(q.passage)}</div>` : '';
  const a = q.audio || (q.passageMode === 'listen' && q.passage);
  const body = q.kind === 'choice' ? q.choices.map((c, i) => `<button class="opt" data-act="choose" data-v="${i}"><i>${i + 1}</i><span>${esc(c)}</span></button>`).join('')
    : q.kind === 'input' ? `<label>答え<input id="ans" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"></label><button class="go" data-act="submit">決定</button>`
      : `<label>答案<textarea id="ans" spellcheck="false"></textarea></label><button class="go" data-act="submit">提出する</button>`;
  return `${p}${q.book ? '<p class="sub">本文は、手元の本を見て答えます。</p>' : ''}<p class="q ${q.q.length > 40 ? 'long' : ''}">${esc(q.q)}</p>${a ? `<p><button data-act="say" data-v="${esc(a)}">音声を再生</button></p>` : ''}${body}`;
}
function freeCard(id) {
  const e = all.find(x => x.id === id), g = all.find(x => x.k === 'grade' && x.ref === id); if (!e) return '';
  return `<details ${g ? '' : 'open'}><summary>${esc(e.skill)}${g ? `：${g.score}点` : '：採点待ち'}</summary><p class="pre">${esc(e.q)}</p><h3>答案</h3><p class="pre">${esc(e.text)}</p>${g ? `${g.by === 'ai' ? `<p class="sub">AI(Claude)による採点です。誤りがありうるため、模範解答と見比べてください。</p><h3>良い点</h3><p class="pre">${esc(g.good)}</p><h3>直す点</h3><p class="pre">${esc(g.fix)}</p><h3>改善例</h3><p class="pre">${esc(g.revised)}</p>` : '<p class="sub">自分か保護者による採点</p>'}<h3>模範解答</h3><p class="pre">${esc(e.answer)}</p>`
    : `<p><button class="go" data-act="grade" data-v="${id}" ${busy ? 'disabled' : ''}>${busy === id ? '採点しています…' : 'AIで採点する'}</button></p><details><summary>模範解答を見て自分で採点</summary><p class="pre">${esc(e.answer)}</p><p class="pre sub">${esc(e.explain)}</p><div class="row"><label>点数(0〜100)<input type="number" inputmode="numeric" min="0" max="100" id="pt-${id}"></label><button class="fix" data-act="point" data-v="${id}">この点数で記録</button></div><div class="row"><button data-act="self" data-v="${id}" data-s="100">できた</button><button data-act="self" data-v="${id}" data-s="50">半分</button><button data-act="self" data-v="${id}" data-s="0">できなかった</button></div></details>`}</details>`;
}
const wordList = own => `<button data-act="hide">${hideJa ? '意味を全部見せる' : '意味を隠す'}</button><div class="${hideJa ? 'hide' : ''}">${own.map(w => `<div class="word"><div><b class="en">${esc(w.word)}</b><br><span class="ja" data-act="peek">${esc(w.ja)}</span>${w.ex ? `<br><span class="en">${esc(w.ex)}</span><br><span class="ja sub" data-act="peek">${esc(w.exja)}</span>` : ''}</div>${say(w.word)}</div>`).join('')}</div>`;
// 1ページを2枚で撮る教材か(1枚目が単語、2枚目が例文)。DB Avail は初めから2枚1組にする
const pairOn = src => cfg.pairs?.[src] ?? src === 'DB Avail';
const pairBox = src => `<label><input type="checkbox" data-pair="${esc(src)}" ${pairOn(src) ? 'checked' : ''}> 1ページを2枚で撮る(1枚目が単語、2枚目が例文)</label>${pairOn(src) ? '<p class="sub">単語、例文の順に選んでください。例文は本のものを優先して使い、本にない語だけAIが作ります。</p>' : ''}`;
const oddShots = pair => pair && shots.length % 2 && (toast('単語と例文の2枚で1組です。例文の写真をもう1枚足してください'), true);
const shotPicker = pair => `<label class="pick">写真を撮る・選ぶ(${shots.length}/6枚)<input type="file" id="shots" accept="image/*" multiple></label>${shots.length ? `<div class="shots">${shots.map((s, i) => `<div><img src="${s}" alt="${i + 1}枚目の写真">${pair ? `<span class="sub">${Math.floor(i / 2) + 1}ページ目 ${i % 2 ? '例文' : '単語'}</span>` : ''}<button data-act="delshot" data-v="${i}" aria-label="${i + 1}枚目を外す">外す</button></div>`).join('')}</div>` : ''}`;
const goalBox = p => `<div class="figs"><div><b>${p.goal}<small>${PHOTO[p.kind].unit}</small></b>${PHOTO[p.kind].fixed ? '憶える目標' : `憶える目安</div><div><b>${p.floor}<small>${PHOTO[p.kind].unit}</small></b>最低ライン`}</div></div>`;
const splitList = p => `<div>${split(p.kind, p.study).map(([t, m]) => `<div class="turn row"><span>${t}</span><b class="fix">${m}分</b></div>`).join('')}</div>`;
function photoStudy(t, own) {
  const k = PHOTO[t.plan.kind], words = own.filter(x => x.type === 'vocab'), n = own.length - words.length, wait = isPhoto(t.m);
  const state = !wait ? `<p><b class="maru">テストの準備ができました。</b>${[n && `確認問題${n}問`, words.length && `${words.length}${k.unit}`].filter(Boolean).join('と')}を、${t.plan.test}分で解きます。</p>`
    : busy === 'prep' ? '<p>写真からテストを作っています。このまま本で憶えていてください。</p>'
      : `<p><b class="maru">テストをまだ作れていません。</b>このまま時間が来ると、憶えたことを書き出すテストになります。</p>${shotPicker(t.pair)}<button class="go" data-act="reprep" ${shots.length ? '' : 'disabled'}>もう一度作る</button>`;
  return `${state}${goalBox(t.plan)}${wait && t.plan.kind === 'vocab' ? `<p>写真の上から順に、${t.plan.goal}語を憶えましょう。</p>` : ''}<h2>${t.plan.study}分の使い方</h2>${splitList(t.plan)}${words.length ? `<h2>憶える${k.unit}</h2>${wordList(words)}` : ''}`;
}
function photoView() {
  const k = PHOTO[photoKind], p = planFor(photoKind, cfg.photo[photoKind]), cards = buildCards(mine()), old = sets().filter(s => s.photo).slice(0, 10), rv = firstReview();
  return `<h1>写真から暗記テスト</h1><p>教材のページを撮ると、本で憶えている間に、AIがその範囲のテストを作ります。時間が来ると、そのままテストが始まります。</p>
  <label>教材の種類<select id="pkind">${Object.entries(PHOTO).map(([v, x]) => `<option value="${v}" ${v === photoKind ? 'selected' : ''}>${x.label}</option>`).join('')}</select></label>
  <label>ソース(ボクタンに記録する名前)<select data-set="photoSrc"><option value="">写真の教材</option>${sources().filter(n => n !== '写真の教材' && n !== cfg.photoSrc).concat(cfg.photoSrc || []).map(n => `<option ${n === cfg.photoSrc ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
  ${photoKind === 'vocab' ? pairBox(cfg.photoSrc || '') : ''}${shotPicker(photoKind === 'vocab' && pairOn(cfg.photoSrc || ''))}
  <div class="row"><label>暗記(分)<input type="number" inputmode="numeric" data-ptime="study" min="3" max="60" value="${p.study}"></label><label>テスト(分)<input type="number" inputmode="numeric" data-ptime="test" min="2" max="40" value="${p.test}"></label></div>
  ${goalBox(p)}<p class="sub">${k.fixed ? `20分で50語の割合です。テストは4択で全部出し、そのうち5問ほどは例文や構文の中で問います。時間内に答えられなかった語は翌日の復習に回ります。1枚で${p.goal}語に足りないときは、続きのページも撮ってください。` : `${p.words ? `語句を憶える時間1分につき1${k.unit}で計算し、テスト時間に収まる量にしています。` : 'テスト時間に収まる量にしています。'}同じ種類を3回終えると、正答率に合わせて増減します。`}</p>
  <button class="go" data-act="pstart" ${shots.length ? '' : 'disabled'}>${p.study}分の暗記を始める</button>
  ${rv?.ids.length ? `<p>今日の最初のターンなので、暗記の前に復習タイムが入ります。前回できなかった${rv.ids.length}問、${rv.min}分です。</p>` : ''}
  ${cfg.key ? '' : '<p>使うには「設定」でClaudeのAPIキーを登録してください。</p>'}
  <h2>${p.study}分の使い方</h2>${splitList(p)}
  <details><summary>目安の根拠</summary><p>単語を意識して憶える実験では、1時間に平均34組、別の実験では33〜166組と報告されています(<a href="https://files.eric.ed.gov/fulltext/ED412758.pdf" target="_blank" rel="noopener noreferrer">Ito・Bauman の引用</a>)。約35語という<a href="https://www.wgtn.ac.nz/lals/resources/paul-nations-resources/paul-nations-publications/publications/documents/2007-four-strands.pdf" target="_blank" rel="noopener noreferrer">Nationのまとめ</a>から最低ラインを計算しています。単語帳の「20分で50語」は1時間150語にあたり、この幅の上限に近い高めの目標です。ほかの教材の語句は「1分に1語」で計算します。</p></details>
  ${old.length ? `<h2>前に撮った教材</h2>${old.map(s => { const w = s.photo === 'vocab' ? s.words : null, d = w?.filter(x => cards.has(`w:${s.id}:${x.word}`)).length; return `<div class="turn"><b>${esc(s.title)}</b><br><span class="sub">${PHOTO[s.photo].label}　${w ? `${w.length}語のうち${d}語をテスト済み` : `${sizeOf(s)}問`}</span><p class="row"><button data-act="solve" data-v="${esc(s.id)}">${w && d < w.length ? '続きを憶える' : 'もう一度憶える'}</button><button data-act="plan" data-v="${esc(s.id)}">今日のターンに足す</button></p></div>`; }).join('')}` : ''}
  <p class="sub">写真はテストを作るためにClaudeへ送り、アプリにもGitHubにも残しません。読み取った語句と問題だけを、自分の学習記録に保存します。教材だけが写るように撮ってください。AIの読み取りや問題には誤りがありうるため、おかしいと思ったら教材で確かめてください。</p>`;
}
function studyBody(t) {
  const by = new Map(items().map(x => [x.id, x])), own = t.ids.map(i => by.get(i)).filter(Boolean);
  const url = /^https:\/\//.test(t.url ?? '') ? t.url : '';
  const vid = t.video || url ? `<p><b>${esc(t.video || '動画')}</b>を見て学びます。別の画面に移っても、時間は進み続けます。</p>${url ? `<p><a class="open" href="${esc(url)}" target="_blank" rel="noopener noreferrer">動画を開く</a></p>` : ''}` : '';
  if (t.plan?.kind) return photoStudy(t, own);
  if (own[0]?.type === 'vocab') return `${vid}<p>この${own.length}語をテストします。例文の問題も混ざります。${wordOpts().spell || wordOpts().listen ? `${[wordOpts().spell && 'つづりを書く問題', wordOpts().listen && '聞き取りの問題'].filter(Boolean).join('と')}も出ます。` : ''}意味を隠して、言えるか確かめましょう。</p><button data-act="hide">${hideJa ? '意味を全部見せる' : '意味を隠す'}</button><div class="${hideJa ? 'hide' : ''}">${own.map(w => `<div class="word"><div><b class="en">${esc(w.word)}</b><br><span class="ja" data-act="peek">${esc(w.ja)}</span>${w.ex ? `<br><span class="en">${esc(w.ex)}</span><br><span class="ja sub" data-act="peek">${esc(w.exja)}</span>` : ''}</div>${say(w.word)}</div>`).join('')}</div>`;
  const tp = topics.find(x => 'grammar:' + x.id === t.r);
  if (tp) return `${vid}<h2>${esc(tp.title)}の要点</h2><p>${esc(tp.lesson)}</p><p class="sub">要点を読んだら、手持ちの参考書や動画で同じ単元を進めてください。テストでは、以前に解いた他の単元も混ざります。</p>`;
  if (isAi(t.m)) return `${vid || '<p>手持ちの教材で学びます。</p>'}<h2>このあとのテスト</h2><p>${busy === 'prep' ? '動画のテーマに合わせて、AIが問題を作っています。そのまま見ていてください。' : own[0].unit !== 'recall' ? `AIが作った${own.length}問を用意しました。` : '学んだ要点を3つ、何も見ずに書き出すテストをします。'}</p><p class="sub">見ながら、大事だと思ったことをノートに3つ書きましょう。</p>`;
  const st = inner(t.r);
  if (st) return `${vid}<h2>「${esc(st.title)}」のポイント</h2><p>${esc(st.lesson)}</p>${st.words ? `<h2>先に確かめる語句</h2>${st.words.map(([w, ja]) => `<div class="word"><div><b class="en">${esc(w)}</b><br><span>${esc(ja)}</span></div>${say(w)}</div>`).join('')}` : ''}<p class="sub">このあと${own.length}問を${st.min.test}分で解きます。ノートと筆記用具を用意してください。</p>`;
  return `${vid}<h2>${esc(t.title)}</h2><p>この範囲を教材やノートで復習してください。時間になると、${own.length}問のテストが始まります。</p>`;
}
function missList() {
  const m = sess.misses.filter(x => !x.free);
  return `${sess.misses.filter(x => x.free).map(x => freeCard(x.free)).join('')}${m.length ? `<h2>間違えた${m.length}問</h2><p><button class="go" data-act="retry">もう一度解く</button></p>${m.map(({ q, given }) => `<div class="word"><div><b>${esc(q.show || q.q)}</b><br>${q.show ? '' : `<span class="maru">正解 ${esc([q.answer].flat()[0])}</span><br>`}${given ? `<span class="sub">あなたの答え ${esc(given)}</span><br>` : '<span class="sub">時間内に答えていません</span><br>'}<span class="pre">${esc(q.explain)}</span></div>${q.speak ? say(q.speak) : ''}</div>`).join('')}` : sess.misses.length ? '' : '<p>間違いはありません。覚え方をノートに1行残しましょう。</p>'}`;
}
function session() {
  const c = S.current(sess), t = sess.turns[c.turn], now = Date.now(), z = sess.quiz;
  if (c.p === 'done') return `<h1>おつかれさまでした</h1>${sess.reviewed ? `<p>復習タイム ${sess.reviewed.score}/${sess.reviewed.total}</p>` : ''}${sess.turns.map((x, i) => `<div class="turn row"><span>${i + 1}. ${esc(x.title)}</span><b class="fix">${x.total ? `${x.score}/${x.total}` : '記述'}</b></div>`).join('')}<h2>次の一手</h2>${Stat.advice(mine(), now).map(a => `<p>${esc(a)}</p>`).join('')}<button class="go" data-act="stop">ホームに戻る</button>`;
  let body = '';
  if (c.p === 'study') body = studyBody(t);
  else if (S.isQuiz(sess)) body = `<p class="sub">${z.i + 1} / ${z.qs.length}問</p>${question(z.qs[z.i])}`;
  else if (c.p === 'rest') body = `<h2>席を立って、目を休めましょう</h2><p>次は「${esc(titleOf(sess.turns[c.turn + 1].m))}」です。</p>`;
  else if (sess.retry) { const y = sess.retry; body = y.fb ? `<p class="score">${y.fb.ok ? '○' : '×'}</p><p><b>${esc(y.fb.q.show || [y.fb.q.answer].flat()[0])}</b></p><p class="pre">${esc(y.fb.q.explain)}</p><button class="go" data-act="retrynext">次へ</button>` : `<p class="sub">残り${y.qs.length}問</p>${question(y.qs[0])}`; }
  else body = `${t.total ? `<p class="score">${t.score}<small> / ${t.total}問</small></p>` : ''}${t.lv ? levelResult(t.lv) : ''}${missList()}`;
  const w = sess.steps.map((x, i) => `<i style="--w:${x.ms / 6e4}" class="${i <= sess.i ? 'on' : ''}"></i>`).join('');
  return `<div class="band"><div class="row"><div><b>${S.LABEL[c.p]}</b>${c.turn >= 0 ? `　<span style="white-space:nowrap">ターン${c.turn + 1}/${sess.turns.length}</span>` : ''}<br>${c.p === 'study' ? esc(t.title) : ''}</div><div class="clock fix" id="clock" role="timer">${mmss(S.remaining(sess, now))}</div></div><div class="sheet ${c.p === 'study' ? 'big' : ''}" id="sheet" aria-hidden="true">${sheet(c.ms, now - sess.start)}</div><div class="steps" aria-hidden="true">${w}</div></div>${body}
  <p class="row"><button class="link" data-act="skip">${S.isQuiz(sess) ? 'ここで終えて採点する' : '次へ進む'}</button><button class="link" data-act="quit">中断して終える</button></p>`;
}
const KEPT = [['kept', '定着', 'var(--kept)'], ['wait', 'これから確認', 'var(--line)'], ['miss', 'できなかった', 'var(--miss)']];
const keptBar = r => `<div class="kept" role="img" aria-label="${KEPT.map(([k, t]) => `${t}${r[k]}`).join('、')}">${KEPT.filter(([k]) => r[k]).map(([k, t, c]) => `<i style="flex:${r[k]};background:${c}" title="${t} ${r[k]}"></i>`).join('')}</div>`;
const knownOnly = ev => { const by = new Set(items().map(x => x.id)); return ev.filter(e => e.k === 'answer' && by.has(e.item)); };
// 取り組んだ単語・熟語の全体。同じ語が複数の教材にあれば1語と数える
function wordHero(ev, own = true) {
  const [r] = Stat.retention(knownOnly(ev), () => 'all', Stat.wordOf); if (!r) return '';
  const left = r.n - r.kept, fin = Stat.completion(knownOnly(ev));
  return `<section class="hero"><h2>単語・熟語の定着</h2><div class="row"><span><b class="big">${r.kept}</b> / ${r.n}語</span><b class="big fix">${Math.round(r.rate * 100)}<small>%</small></b></div>${keptBar(r)}<p class="sub">${legend(r)}</p><p>完成 <b>${fin.done}</b>語、うち⭐︎ <b>${fin.star}</b>語</p>${own && left ? `<h2>総括テスト</h2><p class="sub">定着していない${left}語から、無作為に出題します。例文の問題を10問まで含みます。</p><div class="row">${[7, 10].map(n => `<button data-act="weak" data-v="${n}">${n}分・${Math.min(left, finalPlan(n).count)}問</button>`).join('')}</div>` : ''}</section>`;
}
const legend = r => `<span class="legend">${KEPT.map(([k, t, c]) => `<span><i style="background:${c}"></i>${t} ${r[k]}</span>`).join('')}</span>`;
function retentionView(ev) {
  const by = new Map(items().map(x => [x.id, x])), names = new Map(materials().flatMap(g => g[1])), own = knownOnly(ev), md = d => d.slice(5).replace('-', '/');
  const row = (name, r) => `<div class="keptrow"><div class="row"><span>${esc(name)}</span><b class="fix">${r.kept}/${r.n}語　${Math.round(r.rate * 100)}%</b></div>${keptBar(r)}<p class="sub">${KEPT.map(([k, t]) => `${t} ${r[k]}`).join('　')}</p></div>`;
  const list = (rows, name) => `${rows.slice(0, 7).map(r => row(name(r), r)).join('')}${rows.length > 7 ? `<details><summary>ほかの${rows.length - 7}件</summary>${rows.slice(7).map(r => row(name(r), r)).join('')}</details>` : ''}`;
  if (!own.some(e => Stat.wordOf(e.item))) return '<h2>単語・熟語の定着</h2><p>単語のテストを受けると、定着率が出ます。</p>';
  return `${wordHero(ev, viewer === cfg.who)}<p class="sub">「定着」は、初めてテストした日の翌日以降に、いちばん新しい解答が正解だった語です。</p>
  <h2>日ごとの定着率</h2><p class="sub">その日に初めてテストした語が、いまどれだけ定着しているかです。</p>${list(Stat.retention(own, (id, x) => x.first, Stat.wordOf), r => md(r.unit))}
  <h2>教材ごとの定着率</h2>${list(Stat.retention(own, id => by.get(id)?.unit), r => names.get(r.unit) ?? 'その他')}`;
}
function record_() {
  const ev = mine(viewer), today = dayOf(Date.now()), d = Stat.daily(ev, today), max = Math.max(60, ...d.map(x => x.min)), by = new Map(items().map(x => [x.id, x]));
  const turns = ev.filter(e => e.k === 'turn'), wk = d.slice(-7).reduce((a, x) => a + x.min, 0), sk = Stat.skills(ev), hard = Stat.hardest(ev).map(h => [by.get(h.id), h]).filter(x => x[0]);
  const frees = ev.filter(e => e.k === 'free').slice(-10).reverse();
  return `<div class="row">${['1', '2'].map(w => `<button data-act="viewer" data-v="${w}" ${w === viewer ? 'class="go"' : ''} aria-pressed="${w === viewer}">${esc(nameOf(w))}</button>`).join('')}</div>
  ${retentionView(ev)}
  <h2>助言</h2>${Stat.advice(ev, Date.now()).map(a => `<p>${esc(a)}</p>`).join('')}
  <div class="figs"><div><b>${Stat.streak(ev, today)}<small>日</small></b>連続</div><div><b>${wk}<small>分</small></b>この7日の学習</div><div><b>${turns.length}</b>通算ターン</div></div>
  <h2>この14日の学習時間(分)</h2><div class="days">${d.map(x => `<div>${x.min || ''}<i style="height:${x.min / max * 70}px"></i>${+x.d.slice(8)}</div>`).join('')}</div>
  <h2>分野別の正答率</h2><p class="sub">直近30問で計算し、弱い順に並べています。</p>${sk.length ? sk.map(s => `<div class="bar">${esc(s.skill)}<span>${Math.round(s.rate * 100)}%(${s.ok}/${s.n})</span><i style="--f:${s.rate * 100}%;${s.n >= 5 && s.rate < 0.75 ? '--c:var(--miss)' : ''}"></i></div>`).join('') : '<p>まだ記録がありません。</p>'}
  ${hard.length ? `<h2>くり返し間違えている項目</h2>${hard.map(([x, h]) => `<div class="word"><div><b>${esc(x.word ?? x.q)}</b>　${esc(x.ja ?? x.answer)}</div><span class="fix">${h.lapses}回</span></div>`).join('')}` : ''}
  ${frees.length ? `<h2>記述の答案</h2>${frees.map(e => freeCard(e.id)).join('')}` : ''}
  ${battles(viewer).length ? `<h2>実戦</h2>${battles(viewer).slice(-5).reverse().map(P.historyRow).join('')}` : ''}
  <h2>最近のターン</h2>${turns.slice(-12).reverse().map(e => `<div class="turn row"><span>${e.d.slice(5).replace('-', '/')}　${esc(e.title)}${e.video ? `<br><span class="sub">${esc(e.video)}</span>` : ''}</span><b class="fix">${e.total ? `${e.score}/${e.total}` : '記述'}</b></div>`).join('') || '<p>まだ記録がありません。</p>'}`;
}
function builtinView() {
  const last = new Map(mine().filter(e => e.k === 'turn').map(e => [e.mat, e]));
  return `<h1>応用問題</h1><p>一橋大(経済学部)の二次試験を目標にした内蔵の問題です。英語の「文法・語法・会話」は、共通テストから二次の手前の水準です。標準から始め、7割を超えたら一橋レベルへ進みましょう。APIキーは要りません。記述は、模範解答と採点の目安を見て、自分か保護者が採点します。</p>
  ${[...new Set(builtin.map(s => s.group))].map(g => `<h2>${esc(g)}</h2>${builtin.filter(s => s.group === g).map(s => { const e = last.get('set:' + s.id); return `<details><summary>${esc(s.title)}(${esc(s.level)}・${s.questions.length}問)${e ? `　<span class="maru">${e.total ? `${e.score}/${e.total}` : '学習済み'}</span>` : ''}</summary><p class="sub">予習${s.min.study}分、テスト${s.min.test}分</p><p class="row"><button class="go" data-act="solve" data-v="${esc(s.id)}">1ターン解く</button><button data-act="plan" data-v="${esc(s.id)}">今日のターンに足す</button></p></details>`; }).join('')}`).join('')}
  <p class="sub">AI(Claude)が作った自作問題です。数学の答えは計算で検算済みですが、おかしいと思ったら教材や先生に確かめてください。</p>`;
}
function setsView() {
  const w = Stat.weak(mine()).slice(0, 3).map(x => x.skill), p = pending();
  return `${photoAdd()}${builtinView().replace('<h1>', '<h1 class="next">')}<h1 class="next">AIで問題を作る</h1><p>動画や授業で学んだ範囲を書くと、レベルと弱点に合わせた問題をClaudeが作ります。${w.length ? `いまの弱点「${esc(w.join('、'))}」も反映します。` : ''}</p>
  <label>種類<select id="kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === aiForm.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
  <label>範囲・学んだ動画<input id="range" value="${esc(aiForm.range)}" placeholder="例: 二次関数の最大・最小 / 鎌倉幕府の成立"></label>
  <button class="go" data-act="make" ${busy ? 'disabled' : ''}>${busy === 'make' ? '作っています…(1分ほどかかります)' : '問題を作る'}</button>
  <p class="sub">今月のAI利用 約${spent().toFixed(2)}ドル / 上限${cfg.limit}ドル${cfg.key ? '' : '。使うには「設定」でAPIキーを登録してください。'}</p>
  ${p.length ? `<h2>採点待ちの答案</h2>${p.map(e => freeCard(e.id)).join('')}` : ''}
  <h2>作った問題</h2>${sets().filter(s => !s.from).map(s => `<details><summary>${esc(s.subject)}　${esc(s.title)}(${sizeOf(s)}問)</summary><p class="row"><button class="go" data-act="solve" data-v="${esc(s.id)}">1ターン解く</button><button data-act="plan" data-v="${esc(s.id)}">今日のターンに足す</button><button data-act="delset" data-v="${esc(s.id)}">削除</button></p><details><summary>内容と正解を確認する</summary>${s.ai ? '<p class="sub">AI(Claude)が作った問題です。誤りがありうるため、おかしいと思ったら教材で確かめてください。</p>' : ''}${s.passage ? `<div class="passage">${esc(s.passage)}</div>` : ''}${(s.words ?? []).map(x => `<p>${esc(x.word)}　${esc(x.ja)}</p>`).join('')}${(s.questions ?? []).map((q, i) => `<h3 class="pre">${i + 1}. ${esc(q.q)}</h3>${q.choices ? `<p>${q.choices.map(esc).join(' / ')}</p>` : ''}<p class="maru pre">${esc(q.answer)}</p><p class="pre sub">${esc(q.explain)}</p>`).join('')}</details></details>`).join('') || '<p>まだありません。</p>'}
  `;
}
const man = n => n >= 1e4 ? `約${(n / 1e4).toFixed(n < 1e5 ? 1 : 0)}万回` : `${n}回`;
function videoView() {
  const subs = ['英語', '数学', '国語', '日本史', '世界史', '地理', '政治・経済', '物理', '化学', '生物'].filter(s => videos.some(v => v.subject === s)); vsub = subs.includes(vsub) ? vsub : subs[0];
  const list = videos.filter(v => v.subject === vsub), seen = new Set(mine().filter(e => e.k === 'turn').map(e => e.vid).filter(Boolean));
  return `<h1>講義動画で学ぶ</h1><p>YouTubeの講義を、テーマごとに再生回数の多い順で並べています(回数を確認できていないものは後ろ)。見終わると、そのままテストに進みます。</p>
  <label>教科<select id="vsub">${subs.map(s => `<option ${s === vsub ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
  ${[...new Set(list.map(v => v.theme))].map(th => `<h2>${esc(th)}</h2>${list.filter(v => v.theme === th).map(v => `<div class="turn"><a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer"><b>${esc(v.title)}</b></a><br><span class="sub">${v.ch ? esc(v.ch) + '　' : ''}${v.views ? `${man(v.views)}(${v.date.replaceAll('-', '/')}時点)` : '再生回数は未確認'}${seen.has(v.id) ? '　<b class="maru">学習済み</b>' : ''}</span><p class="row"><button data-act="vstart" data-v="${v.id}">1ターン学ぶ</button><button data-act="vplan" data-v="${v.id}">今日のターンに足す</button></p></div>`).join('')}`).join('')}
  <p class="sub">${cfg.key ? '英文法の一部は内蔵の問題、ほかは動画のテーマに合わせてAIが作る問題でテストします。' : 'APIキーがない間は、英文法の一部は内蔵の問題、ほかは学んだ要点を書き出すテストになります。'}</p>`;
}
// 英英辞書に渡す単語。一覧にまだない内蔵の語も、「すべての単語」で見られるように足す
function dictWords() { const own = bokutan(), have = new Set(own.map(w => w.key)); return [...own, ...base.filter(x => x.type === 'vocab' && !have.has(x.word.toLowerCase())).map(x => ({ ...x, key: x.word.toLowerCase(), state: 'new' }))]; }
const dictView = () => Dict.view({ words: dictWords(), events: all, esc, say, busy, hasKey: !!cfg.key });
async function dictFetch(list) {
  const r = await ai('dict', () => makeUsage(cfg.key, list)); if (!r) return;
  r.entries.forEach(u => log({ k: 'dict', ...u })); if (r.entries.length < list.length) toast(`${list.length}語のうち${r.entries.length}語を取得しました`); render(); doSync();
}
const vturn = id => { const v = videos.find(x => x.id === id); return { m: v.m, video: v.title, url: v.url, vid: v.id }; };
const autoUrl = () => location.origin + location.pathname + '#auto';
function settings() {
  const num = (k, t, v, a, b) => `<label>${t}<input type="number" inputmode="numeric" data-num="${k}" min="${a}" max="${b}" value="${v}"></label>`;
  return `<h1>設定</h1><h2>この端末で学ぶ人</h2><div class="row"><label>学習者<select data-set="who">${['1', '2'].map(w => `<option value="${w}" ${w === cfg.who ? 'selected' : ''}>${esc(nameOf(w))}</option>`).join('')}</select></label><label>表示名<input id="name" value="${esc(nameOf(cfg.who))}"></label></div>
  <label>志望校・現在のレベル(AIの出題と採点に使います)<input data-set="goal" value="${esc(cfg.goal)}" placeholder="例: ○○大学△△学部、英検2級"></label>
  <h2>時間(分)</h2><div class="row">${num('study', '学習', cfg.min.study, 1, 60)}${num('test', 'テスト', cfg.min.test, 1, 40)}${num('reflect', '振り返り', cfg.min.reflect, 1, 30)}${num('rest', '休憩', cfg.min.rest, 1, 30)}${num('review', '復習タイム(最短)', cfg.min.review, 1, 30)}${num('nq', '単語の問題数', cfg.nq, 5, 50)}</div>
  <h2>自動開始</h2>${cfg.schedule.map((x, i) => `<div class="turn"><div class="row"><input type="time" data-time="${i}" value="${x.time}" aria-label="開始時刻"><button class="fix" data-act="deltime" data-v="${i}">削除</button></div><div class="row wk">${[...DAYS].map((d, j) => `<label class="fix"><input type="checkbox" data-day="${i}" value="${j}" ${x.days.includes(j) ? 'checked' : ''}> ${d}</label>`).join('')}</div></div>`).join('')}<p><button data-act="addtime">時刻を追加</button></p>
  <p>このページを開いている間は、時刻になると自動で始まります。閉じていても始めるには、iPhoneの「ショートカット」に次の設定をします。</p>
  <ol><li>「ショートカット」アプリの「オートメーション」で「＋」を押し、「時刻」を選ぶ</li><li>時刻と曜日を決め、「すぐに実行」を選ぶ(「実行の前に尋ねる」がある機種ではオフにする)</li><li>アクションに「URLを開く」を選び、下のURLを入れる</li></ol>
  <p class="row"><input readonly value="${esc(autoUrl())}" aria-label="自動開始のURL"><button class="fix" data-act="copy" data-v="${esc(autoUrl())}">コピー</button></p>
  <h2>設定のひかえ</h2><p>設定はこの画面の中だけに残ります。Safari、Chrome、ホーム画面のアイコンは保存場所が別々で、アイコンを作り直したときも空から始まります。ひかえを取っておくと、1回貼り付けるだけで全部戻せます。</p>
  <button data-act="backup">ひかえをコピー</button><p class="sub">ひかえにはトークンとAPIキーが入っています。「パスワード」アプリのメモなど、自分だけが見られる場所に保管し、人に送らないでください。</p>
  <label>ひかえを貼り付ける<input type="password" id="restore" autocomplete="off"></label><button data-act="restore">設定を戻す</button>
  <h2>GitHubへの保存と共有</h2><p>非公開のリポジトリに保存します。二人の端末に同じリポジトリを設定すると、記録を互いに見られます。</p>
  <label>リポジトリ(所有者/名前)<input data-set="repo" value="${esc(cfg.repo)}" placeholder="owner/lms-data" autocapitalize="off" autocorrect="off"></label>
  <label>アクセストークン<input type="password" data-set="token" value="${esc(cfg.token)}" autocomplete="off"></label>
  <p class="sub"><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">トークンを作る</a>: 「Only select repositories」で記録用のリポジトリだけを選び、「Contents」を「Read and write」にします。</p><button data-act="sync">保存して同期</button>
  <h2>AI(Claude API)</h2><label>APIキー<input type="password" data-set="key" value="${esc(cfg.key)}" autocomplete="off"></label><label>1か月の上限(ドル)<input type="number" data-num="limit" min="1" max="200" value="${cfg.limit}"></label>
  <p class="sub">この上限は、同期した端末の合計から計算する目安です。<a href="https://platform.claude.com/" target="_blank" rel="noopener noreferrer">Claude Console</a>でも利用上限を設定してください。キーとトークンはこの端末の中だけに保存し、GitHubには送りません。</p>`;
}
/* ---- ボクタン: 単語の取り込みと一覧 ---- */
const srcName = () => (add.src === '+' ? add.name.trim() : add.src) || W.SOURCES[0];
async function addFile(f) {
  if (!f || busy) return; let r;
  try { r = await readSource(f); } catch (e) { return toast(e.message); }
  add.from = f.name.split('.').pop().toLowerCase(); add.file = f.name;
  const own = r.rows ? W.fromRows(r.rows) : r.text ? W.asList(r.text) : null;
  if (r.rows && !own.length) return toast('英単語の列が見つかりません');
  if (r.text !== undefined && !r.text.trim()) return toast('ファイルが空です');
  own ? taken(own) : find(r);
}
function addUrl() {
  const u = add.url.trim(); if (!/^https?:\/\/\S+$/.test(u)) return toast('https:// で始まるURLを入れてください');
  if (u.length > 250) return toast('URLが長すぎます(250字まで)。文章をコピーして貼り付けてください');
  add.from = 'url'; add.file = u; find({ url: u });
}
// 写真を撮って単語を追加する。問題タブの一番上に置く
const photoAdd = () => `<h1>写真を撮って単語を追加</h1><p>単語帳やプリントを撮ると、英単語を読み取り、意味・例文・難易度を付けて「ボクタン」に加えます。</p>
  ${srcPicker()}${pairBox(srcName())}${shotPicker(pairOn(srcName()))}<button class="go" data-act="addshots" ${shots.length && !busy ? '' : 'disabled'}>${addState() ?? '写真から単語を追加する'}</button>
  ${cfg.key ? '' : '<p>使うには「設定」でClaudeのAPIキーを登録してください。</p>'}<p><button data-act="go" data-v="add">ファイル・URL・手入力で追加する</button></p>
  <p class="sub">写真は単語を読み取るためにClaudeへ送り、アプリにもGitHubにも残しません。</p>`;
const addState = () => busy === 'find' ? '単語を読み取っています…' : busy === 'words' ? `意味と例文を作っています… ${prog}` : null;
const srcPicker = () => `<label>ソース<select data-add="src">${sources().map(s => `<option ${s === (add.src || W.SOURCES[0]) ? 'selected' : ''}>${esc(s)}</option>`).join('')}<option value="+" ${add.src === '+' ? 'selected' : ''}>新しいソースを作る</option></select></label>${add.src === '+' ? `<label>新しいソースの名前<input data-add="name" value="${esc(add.name)}" placeholder="例: 学校の小テスト"></label>` : ''}`;
async function addShots_() {
  if (!shots.length || busy) return; if (add.src === '+' && !add.name.trim()) return toast('ソースの名前を入れてください');
  const pair = pairOn(srcName()); if (oddShots(pair)) return;
  add.from = 'photo'; add.file = ''; const r = await ai('find', () => findWords(cfg.key, { shots, pair, goal: cfg.goal })); if (!r) return;
  shots = []; if (cfg.manualAdd) go('add'); taken(r.words);
}
async function find(x) { const r = await ai('find', () => findWords(cfg.key, { ...x, goal: cfg.goal })); if (r) taken(r.words); }
// 読み取った語を欄に入れる。自動なら、そのまま意味と例文を作って保存する
function taken(list) { add.ex = new Map(list.filter(w => w.ex).map(w => [w.word.toLowerCase(), { ex: w.ex, exja: w.exja }])); add.text = W.toLines(W.uniq(list)); render(); if (cfg.manualAdd || !cfg.key) toast(`${list.length}語を読み取りました。確かめて保存してください`); else addWords(); }
async function addWords() {
  if (busy) return; const lines = add.text.split(/\r?\n/).filter(l => l.trim()), read = W.parseLines(add.text).map(w => ({ ...w, ...add.ex?.get(w.word.toLowerCase()) })); if (!read.length) return toast(lines.length ? '単語を読み取れません。1行に1語、「英語, 意味」の形で入れてください' : '単語を入れてください');
  if (add.src === '+' && !add.name.trim()) return toast('ソースの名前を入れてください');
  const src = srcName(), from = add.from || 'manual', file = add.file, gone = W.patches(all), have = new Map(bokutan().map(w => [w.key, w]));
  const inSrc = new Set(sets().filter(s => s.words && W.srcOf(s) === src).flatMap(s => s.words.map(w => w.word.toLowerCase())).filter(k => !gone.get(k)?.del));
  const fresh = read.filter(w => !inSrc.has(w.word.toLowerCase())), skip = read.length - fresh.length; let n = 0; const lost = [], unread = lines.filter(l => !W.parseLine(l));
  const put = words => { if (!words.length) return; for (const w of words) if (gone.get(w.word.toLowerCase())?.del) log({ k: 'word', w: w.word.toLowerCase(), del: false }); log({ k: 'set', set: { id: uid(), title: `${src} ${words[0].word}〜`, subject: '英語', src, from, ...(file && { file }), words } }); n += words.length; };
  // 登録済みの語や、前に例文を直した語も、本の例文があればそちらに替える
  let swapped = 0; for (const w of read) { const k = w.word.toLowerCase(), old = have.get(k); if (w.ex && (inSrc.has(k) || gone.get(k)?.ex) && old?.ex !== w.ex) { log({ k: 'word', w: k, ex: w.ex, exja: w.exja || '', exby: 'book' }); swapped++; } }
  if (add.src === '+') { log({ k: 'src', name: src }); add.src = src; add.name = ''; }
  const known = fresh.filter(w => { const h = have.get(w.word.toLowerCase()); return h?.level && h.ex && !w.ja && !w.ex; }), rest = fresh.filter(w => !known.includes(w)), now = rest.slice(0, 200);
  put(known.map(w => { const { word, pos, ja, ex, exja, exby, level, cefr } = have.get(w.word.toLowerCase()); return { type: 'vocab', word, pos, ja, ex, exja, level, ...(cefr && { cefr }), ...(exby && { exby }) }; })); // 前に作った内容を使い回す
  let left = rest;
  if (!cfg.key) { const own = rest.filter(w => w.ja); put(own.map(w => ({ type: 'vocab', word: w.word, ja: w.ja, ...(w.ex && w.exja && { ex: w.ex, exja: w.exja, exby: 'book' }) }))); left = rest.filter(w => !w.ja); }
  else for (let i = 0; i < now.length; i += 40) { // 40語ごとに保存し、途中で切れても残す
    const part = now.slice(i, i + 40); prog = `${i}/${now.length}語`;
    const r = await ai('words', () => makeWords(cfg.key, { list: part, goal: cfg.goal })); if (!r) break;
    const got = new Set(r.words.map(w => w.given)); lost.push(...part.filter(w => !got.has(w.word.toLowerCase())));
    put(r.words.filter(w => !inSrc.has(w.word.toLowerCase()) && inSrc.add(w.word.toLowerCase())).map(({ given, ...w }) => w)); left = rest.slice(i + part.length);
  }
  prog = ''; add.text = [W.toLines([...lost, ...left]), ...unread].filter(Boolean).join('\n'); if (!left.length) { add.from = add.file = add.url = ''; if (!lost.length) add.ex = null; }
  if (n) toast(`${n}語を「${src}」に保存しました${skip ? `(${skip}語は登録済み)` : ''}${left.length ? `。残り${left.length}語は続けて保存できます` : lost.length ? `。${lost.length}語は意味を決められず、欄に残しました` : ''}${unread.length ? `。読み取れない${unread.length}行も欄に残しました` : ''}`);
  else if (swapped) toast(`登録済みの${swapped}語の例文を、本の例文に替えました`); else if (!left.length && skip) toast('すべて登録済みの単語です'); else if (left.length && !cfg.key) toast('意味のない単語は、設定でAPIキーを登録すると作れます');
  if (n) added = { src, n };
  if (n && !add.text && ['add', 'sets'].includes(view)) { wf = { sort: 'date' }; go('words'); } else { if (add.text && view === 'sets') view = 'add'; render(); } // 残った語があれば、欄のある画面で見せる
  if (n || swapped) doSync();
}
const lacking = list => list.filter(w => !w.level || !w.ex);
async function fillWords() {
  const list = lacking(bokutan()).slice(0, 40), r = await ai('fill', () => makeWords(cfg.key, { list, goal: cfg.goal })); if (!r) return;
  const by = new Map(list.map(w => [w.key, w])); for (const w of r.words) { const o = by.get(w.given); if (o) log({ k: 'word', w: o.key, level: w.level, cefr: w.cefr, ...(!o.pos && { pos: w.pos }), ...(!o.ex && w.ex && { ex: w.ex, exja: w.exja }) }); }
  toast(`${r.words.length}語の情報を補いました`); render(); doSync();
}
const md = d => d.slice(2).replaceAll('-', '/');
const pick = (k, label, opt) => `<label>${label}<select data-wf="${k}">${opt.map(([v, t]) => `<option value="${esc(v)}" ${(wf[k] ?? '') === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const rangeName = () => [wf.src, wf.level && (Q.LEVELS[wf.level] ?? '難易度なし'), (wf.from || wf.to) && `${wf.from ? md(wf.from) : ''}〜${wf.to ? md(wf.to) : ''}`, wf.az, wf.state && W.STATES[wf.state], wf.goal && W.GOALS[wf.goal]].filter(Boolean).join('・') || 'すべて';
// 完成までの4回: 4つの楕円。色だけに頼らず、言葉も添える
const goalText = w => w.done ? `<b class="maru">完成${w.listen ? '⭐︎' : ''}</b>` : w.state === 'new' ? '' : [w.stage >= GOAL && !w.spell && '<b>あとチャレンジで完成</b>', w.spell && 'チャレンジ済み', w.listen && '⭐︎リスニング済み'].filter(Boolean).join('　');
const meter = w => `<span class="meter m-${w.state}"><span aria-hidden="true">${[1, 2, 3, 4].map(i => `<i class="${i <= w.stage ? 'on' : ''}"></i>`).join('')}</span> ${W.STATES[w.state]}</span> <span class="sub">${goalText(w)}</span>`;
function wordCard(w) {
  const on = openW === w.key, ja = (w.ja || '').split('、');
  return `<div class="word wcard"><div><button class="wname" data-act="wopen" data-v="${esc(w.key)}" aria-expanded="${on}"><b class="en">${esc(w.word)}</b> <span class="lv lv${w.level ?? 0}">${w.level ? Q.LEVELS[w.level] : '難易度なし'}</span></button>
  <span class="ja" data-act="peek">${ja.length > 1 ? ja.map((x, i) => `${i + 1}. ${esc(x)}`).join('　') : esc(w.ja)}</span><br>${meter(w)}<br><span class="sub">${md(w.d)}　${w.srcs.map(esc).join('、')}</span>
  ${on ? `${w.ex ? `<p><span class="en">${esc(w.ex)}</span><br><span class="sub">${esc(w.exja)}${w.exby === 'book' ? '(教材の例文)' : ''}</span></p>` : '<p class="sub">例文はまだありません。</p>'}${w.level ? `<p class="sub">難易度の目安: ${W.LEVEL_NOTE[w.level]}${w.cefr ? `、CEFR ${w.cefr}` : ''}</p>` : ''}
  <p><a href="${esc(W.weblio(w.word))}" target="_blank" rel="noopener noreferrer">Weblioで辞書の訳語・用例・学習レベルを見る</a></p>
  ${editW ? `<label>意味(「、」で区切る)<input id="eja" value="${esc(w.ja)}"></label><label>例文<input id="eex" value="${esc(w.ex)}"></label><label>例文の訳<input id="eexja" value="${esc(w.exja)}"></label><label>難易度<select id="elv">${w.level ? '' : '<option value="">なし</option>'}${Object.entries(W.LEVEL_NOTE).map(([v, t]) => `<option value="${v}" ${+v === w.level ? 'selected' : ''}>${t}</option>`).join('')}</select></label><p class="row"><button data-act="wsave" data-v="${esc(w.key)}">保存</button><button data-act="wedit">やめる</button></p>` : `<p class="row"><button data-act="wedit">内容を直す</button><button data-act="wdel" data-v="${esc(w.key)}">一覧から外す</button></p>`}` : ''}</div>${say(w.word)}</div>`;
}
function levelResult(lv) { return `<section class="hero"><h2>難易度ごとの正解</h2>${[1, 2, 3].filter(l => lv[l]).map(l => `<div class="bar">${W.LEVEL_NOTE[l]}<span>${lv[l][0]}/${lv[l][1]}</span><i style="--f:${lv[l][0] / lv[l][1] * 100}%"></i></div>`).join('')}<p>${esc(W.verdict(lv))}</p></section>`; }
function wordsView() {
  const every = bokutan(), list = W.sorted(W.narrow(every, wf), wf.sort), n = list.length, c = Object.fromEntries(Object.keys(W.STATES).map(k => [k, list.filter(w => w.state === k).length]));
  const rec = sets().filter(s => s.words), lack = lacking(every).length, checks = mine().filter(e => e.k === 'turn' && e.mat === 'check').slice(-5).reverse(), sizes = [...new Set([20, 50].map(x => Math.min(x, n)))], tried = Math.min(20, n - c.new), fin = list.filter(w => w.done), near = W.narrow(list, { goal: 'spell' }).length;
  if (!every.length) return `<h1>ボクタン</h1><p>学習した単語が、ここに全部並びます。初めから入っている英単語も、1回学習すると自動で入ります。</p><button class="go" data-act="go" data-v="home">「今日」で学習を始める</button><p><button data-act="go" data-v="sets" style="width:100%">写真を撮って単語を追加する</button></p>`;
  const bar = [['kept', 'var(--kept)'], ['wait', 'var(--wait)'], ['miss', 'var(--miss)'], ['new', 'var(--line)']];
  return `<h1>ボクタン</h1><p>学習した単語 ${every.length}語。初めから入っている英単語と、自分で追加した単語の両方です。</p>
  ${added ? `<section class="hero"><h2>${esc(added.src)}に${added.n}語を追加しました</h2><button class="go" data-act="addedturn" data-v="${esc(added.src)}">毎日のトレーニングに1ターン足す</button><p class="row" style="margin-bottom:0"><button data-act="addednow" data-v="${esc(added.src)}">いま1ターン学ぶ</button><button data-act="addedok">閉じる</button></p></section>` : ''}
  <div class="row"><label>ソース<select data-wf="src"><option value="">すべて</option>${[...new Set([...every.flatMap(w => w.srcs), ...sources()])].map(s => `<option ${s === wf.src ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>${pick('sort', '並べ替え', Object.entries(W.SORTS))}</div>
  <details ${wf.level || wf.state || wf.goal || wf.az || wf.from || wf.to ? 'open' : ''}><summary>範囲をしぼる</summary><div class="row">${pick('level', '難易度', [['', 'すべて'], ...Object.entries(W.LEVEL_NOTE), ['none', '難易度なし']])}${pick('state', '定着', [['', 'すべて'], ...Object.entries(W.STATES)])}${pick('goal', '完成', [['', 'すべて'], ...Object.entries(W.GOALS)])}</div>
  <div class="row"><label>取得日(から)<input type="date" data-wf="from" value="${esc(wf.from)}"></label><label>取得日(まで)<input type="date" data-wf="to" value="${esc(wf.to)}"></label></div>${pick('az', '頭文字', [['', 'すべて'], ...W.AZ.map(x => [x, x.replace('-', '〜')])])}<button data-act="wclear">しぼり込みを解く</button></details>
  <section class="hero"><h2>${esc(rangeName())}</h2><div class="row"><span><b class="big">${c.kept}</b> / ${n}語が定着</span><b class="big fix">${n ? Math.round(c.kept / n * 100) : 0}<small>%</small></b></div>
  ${n ? `<div class="kept" aria-hidden="true">${bar.filter(([k]) => c[k]).map(([k, v]) => `<i style="flex:${c[k]};background:${v}"></i>`).join('')}</div><p class="legend">${bar.map(([k, v]) => `<span><i style="background:${v}"></i>${W.STATES[k]} ${c[k]}</span>`).join('')}</p>
  <h2>この範囲でレベルチェックテスト</h2><div class="row">${sizes.map(x => `<button data-act="check" data-v="${x}">${x}問・${W.checkMinutes(x)}分</button>`).join('')}</div>${tried ? `<h2>この範囲でチャレンジ・リスニング</h2><p class="sub">完成 ${fin.length}語、うち⭐︎ ${fin.filter(w => w.listen).length}語${near ? `。あとチャレンジだけで完成する語が${near}語あります` : ''}</p><div class="row"><button data-act="option" data-v="spell">チャレンジ<br>${tried}問・${W.optionMinutes(tried)}分</button><button data-act="option" data-v="listen" ${canSpeak ? '' : 'disabled'}>リスニング<br>${tried}問・${W.optionMinutes(tried)}分</button></div>` : ''}` : '<p>この範囲の単語はありません。</p>'}</section>
  ${lack && cfg.key ? `<p>難易度か例文のない単語が${lack}語あります。<button data-act="fillwords" ${busy ? 'disabled' : ''}>${busy === 'fill' ? '作っています…' : `AIで補う(${Math.min(40, lack)}語)`}</button></p>` : ''}
  ${n ? `<p><button data-act="hide">${hideJa ? '意味を全部見せる' : '意味を隠す'}</button></p>` : ''}<div class="${hideJa ? 'hide' : ''}">${list.slice(0, wmax).map(wordCard).join('')}</div>${n > wmax ? `<p><button data-act="wmore">続きを見る(残り${n - wmax}語)</button></p>` : ''}
  <p><button data-act="go" data-v="sets" style="width:100%">写真を撮って単語を追加する</button></p>
  <p class="sub">4つの楕円は、復習の期日に正解した回数です。4回たまり、そのうち1回以上チャレンジ(つづり)に正解すると「完成」、リスニングにも正解すると「完成⭐︎」になります。意味を間違えると空に戻ります。チャレンジとリスニングの間違いでは減らず、翌日にもう一度出ます。「定着」は、初めてテストした日の翌日以降に、いちばん新しい解答が正解だった語です。訳・例文・難易度はAIが付けた目安なので、Weblioのリンクで確かめてください。</p>
  ${checks.length ? `<h2>レベルチェックの記録</h2>${checks.map(e => `<div class="turn row"><span>${md(e.d)}　${esc(e.title.replace('レベルチェック ', ''))}${e.lv ? `<br><span class="sub">${[1, 2, 3].filter(l => e.lv[l]).map(l => `${Q.LEVELS[l]} ${e.lv[l].join('/')}`).join('　')}</span>` : ''}</span><b class="fix">${e.score}/${e.total}</b></div>`).join('')}` : ''}
  ${rec.length ? `<h2>取り込みの記録</h2><p class="sub">取り込むたびに自動で残り${cfg.repo && cfg.token ? '、GitHubにも保存されます' : 'ます。いまはこの端末の中だけです。「設定」で保存先を決めると、GitHubにも残ります'}。</p>${cfg.repo && cfg.token ? '<p><button data-act="sync">いますぐGitHubに保存</button></p>' : ''}${rec.slice(0, 30).map(s => `<details><summary>${md(s.d)}　${esc(W.srcOf(s))}(${s.words.length}語)</summary><p class="sub">${s.photo ? '写真' : { url: 'URL', manual: '手入力' }[s.from] ?? esc((s.from ?? '手入力').toUpperCase())}${s.file ? `　${esc(s.file)}` : ''}<br>${s.words.slice(0, 12).map(w => esc(w.word)).join('、')}${s.words.length > 12 ? ' ほか' : ''}</p><button data-act="delset" data-v="${esc(s.id)}">この取り込みを削除</button></details>`).join('')}` : ''}`;
}
function addView() {
  const w = ['find', 'words'].includes(busy);
  return `<h1>単語を取り込む</h1><p>ファイル・URL・手入力から単語を集め、基本の訳を2つまで、例文、受験での難易度を付けて「ボクタン」に保存します。</p>
  ${srcPicker()}
  <label><input type="checkbox" id="wauto" ${cfg.manualAdd ? '' : 'checked'}> ファイルやURLを読んだら、確認せずに自動で保存する</label>
  <label class="pick">ファイルを選ぶ(PDF・Excel・CSV・txt)<input type="file" id="wfile" accept=".pdf,.xlsx,.xlsm,.csv,.tsv,.txt,.md,application/pdf,text/plain" ${busy ? 'disabled' : ''}></label>
  <div class="row" style="align-items:end"><label>URL<input type="url" data-add="url" value="${esc(add.url)}" placeholder="https://" autocapitalize="off"></label><button class="fix" style="margin-bottom:12px" data-act="addurl" ${busy ? 'disabled' : ''}>読み取る</button></div>
  <label>単語(1行に1語。意味は省けます)<textarea data-add="text" spellcheck="false" autocapitalize="off" placeholder="abandon&#10;take off, 離陸する">${esc(add.text)}</textarea></label>
  <button class="go" data-act="addgo" ${busy ? 'disabled' : ''}>${addState() ?? (cfg.key ? '意味と例文を作って保存' : '保存')}</button>
  <p class="sub"><span id="wn">${W.parseLines(add.text).length}</span>語。${cfg.key ? '1回に200語まで作り、残りは欄に残します。' : 'APIキーがないため、意味も書いた行だけを保存します。PDF・文章・URLの読み取りには、「設定」でAPIキーの登録が要ります。'}${w ? 'このまま画面を開いておいてください。' : ''}</p>
  <p><button data-act="go" data-v="sets">写真を撮って追加する</button></p>
  <p class="sub">PDF・文章・URLの内容はClaudeへ送り、選んだ単語だけを自分の記録に残します。元のファイルや本文は残しません。今月のAI利用 約${spent().toFixed(2)}ドル / 上限${cfg.limit}ドル</p>`;
}
const moreView = () => `<h1>その他</h1>${MORE.map(([v, t, s]) => `<button class="opt" data-act="go" data-v="${v}"><span><b>${t}</b><br><span class="sub">${s}</span></span></button>`).join('')}`;
function countdown() { return `<div class="count"><h1>まもなく始まります</h1><div class="clock" id="cd">${count}</div><p>画面に一度触れると、切り替わりの音が鳴ります。</p><button class="go" data-act="start">すぐ始める</button><p><button class="link" data-act="cancel">今日はやめる</button></p></div>`; }
function render() {
  if (away) { app.innerHTML = '<h1>別のタブで開いています</h1><p>記録が重ならないよう、このタブは止めました。</p><button class="go" data-act="reload">このタブで続ける</button>'; $('#nav').innerHTML = ''; return; }
  const full = sess || count != null; document.body.classList.toggle('busy', !!full);
  const y = scrollY; app.innerHTML = count != null ? countdown() : sess ? session() : { home, record: record_, photo: photoView, sets: setsView, videos: videoView, practice: practiceView, dict: dictView, settings, words: wordsView, add: addView, more: moreView }[view](); scrollTo(0, y);
  $('#nav').innerHTML = full ? '' : TABS.map(([v, t]) => `<button data-act="go" data-v="${v}" ${v === (view === 'add' ? 'sets' : MORE.some(x => x[0] === view) ? 'more' : view) ? 'aria-current="page"' : ''}>${t}</button>`).join('');
}
function go(v) { view = v; if (v === 'dict') Dict.load(text).then(() => view === 'dict' && !sess && render()); if (v === 'record') viewer = cfg.who; render(); scrollTo(0, 0); }

/* ---- 操作 ---- */
let sure = '';
const twice = (key, msg) => { if (sure === key) { sure = ''; return true; } sure = key; toast(msg); setTimeout(() => sure = '', 5000); return false; };
const act = {
  go, start: () => start(cfg.turns), cancel: () => { count = null; render(); }, reload: () => location.reload(), say: v => speak(v), viewer: v => { viewer = v; render(); },
  vstart: v => start([vturn(v)], false), vplan: v => { if (cfg.turns.length >= 6) return toast('ターンは6つまでです。先に「今日」で1つ外してください'); cfg.turns.push(vturn(v)); save(); toast('今日のターンに足しました'); },
  delshot: v => { shots.splice(v, 1); render(); }, reprep: () => oddShots(sess.turns[S.current(sess).turn].pair) || preparePhoto(),
  pstart() {
    if (!cfg.key) return toast('設定で Claude のAPIキーを登録すると使えます'); if (busy) return toast('別のAIの作業が終わるまでお待ちください');
    if (spent() >= cfg.limit) return toast(`今月のAI利用が上限(${cfg.limit}ドル)に達しました`);
    const pair = photoKind === 'vocab' && pairOn(cfg.photoSrc || ''); if (oddShots(pair)) return;
    start([{ m: 'photo:' + photoKind, video: '写真の範囲', ...(pair && { pair }), src: cfg.photoSrc, plan: planFor(photoKind, cfg.photo[photoKind]) }], false);
  },
  addturn: () => { cfg.turns.push({ m: cfg.turns.at(-2)?.m ?? 'vocab:2' }); save(); render(); }, delturn: v => { cfg.turns.splice(v, 1); save(); render(); },
  choose(v, el) { const pick = () => sess.retry ? retried(sess.retry.qs[0].choices[v]) : answer(sess.quiz.qs[sess.quiz.i].choices[v]); if (el.parentNode.querySelector('.opt.on')) return; el.classList.add('on'); const q = sess.quiz, i = q?.i; setTimeout(() => { if (sess && sess.quiz === q && q?.i === i) pick(); }, 180); },
  submit() { const v = $('#ans').value; if (!v.trim() && !twice('blank', '空欄です。このまま進むなら、もう一度押してください')) return; sess.retry ? retried(v) : answer(v); },
  skip() { if (S.current(sess).p === 'study' && !twice('skip', `まだ${mmss(S.remaining(sess, Date.now()))}残っています。進むなら、もう一度押してください`)) return; advance(); },
  quit() { if (twice('quit', '中断すると、このターンの残りは記録されません。終えるなら、もう一度押してください')) stop(); }, stop,
  hide: () => { hideJa = !hideJa; render(); }, peek: (v, el) => el.classList.toggle('show'),
  retry: () => { sess.retry = { qs: questions(Q.shuffle([...new Set(sess.misses.filter(m => !m.free).map(m => m.q.item))]), false, undefined, {}, new Map(sess.misses.filter(m => m.q.form).map(m => [m.q.item, m.q.form]))) }; if (!sess.retry.qs.length) sess.retry = null; keep(); render(); if (sess.retry) hear(sess.retry.qs[0]); },
  retrynext: () => { sess.retry.fb = null; if (!sess.retry.qs.length) { sess.retry = null; toast('全部できました'); } keep(); render(); if (sess.retry) hear(sess.retry.qs[0]); },
  grade: gradeOne, self: (v, el) => { const e = all.find(x => x.id === v); log({ k: 'grade', ref: v, item: e.item, skill: e.skill, subject: e.subject, who: e.who, score: +el.dataset.s, by: 'self' }); render(); },
  point: (v, el) => { const n = $(`#pt-${v}`).value; if (n === '' || !(+n >= 0 && +n <= 100)) return toast('0から100までの点数を入れてください'); act.self(v, { dataset: { s: Math.round(+n) } }); },
  bstart: () => beginDrill(P.nextDrill(drills(), battles())), bmake: createDrill, bmark: markDrill, bopen: v => { opened = v; view = 'practice'; render(); scrollTo(0, 0); },
  bpick(v, el) { const s = drill, c = s.order[v][el.dataset.c]; s.picks[v] = s.picks[v] === c ? null : c; keepDrill(); render(); },
  bquit() { if (drill && (drill.picks.some(Boolean) || drill.texts.some(t => t.trim())) && !twice('bquit', 'ここまでの答えは消えます。やめるなら、もう一度押してください')) return; drill = opened = null; keepDrill(); render(); scrollTo(0, 0); },
  make: createSet, weak: v => start([{ m: 'weak:' + v }], null), solve: v => start([{ m: 'set:' + v }], false), plan: v => { if (cfg.turns.length >= 6) return toast('ターンは6つまでです。先に1つ外してください'); cfg.turns.push({ m: 'set:' + v }); save(); toast('今日のターンに足しました'); },
  delset: v => { if (!twice('del' + v, '削除するなら、もう一度押してください')) return; log({ k: 'setdel', ref: v }); cfg.turns = cfg.turns.filter(t => t.m !== 'set:' + v && !(t.m.startsWith('src:') && !sets().some(s => s.from && 'src:' + s.src === t.m))); if (!cfg.turns.length) cfg.turns = [{ m: 'vocab:2' }]; save(); render(); doSync(); },
  addshots: () => addShots_(), addedok: () => { added = null; render(); },
  addedturn(v) { const m = 'src:' + v; if (cfg.turns.some(t => t.m === m)) toast('毎日のトレーニングに、もう入っています'); else { if (cfg.turns.length >= 6) return toast('ターンは6つまでです。「今日」で1つ外してください'); cfg.turns.push({ m }); save(); toast('毎日のトレーニングに1ターン足しました'); } added = null; render(); },
  addednow: v => { added = null; start([{ m: 'src:' + v }], false); },
  addgo: () => addWords(), addurl: () => addUrl(), fillwords: () => fillWords(),
  wopen: v => { openW = openW === v ? '' : v; editW = false; render(); }, wedit: () => { editW = !editW; render(); }, wmore: () => { wmax += 100; render(); }, wclear: () => { wf = { sort: wf.sort }; render(); },
  wsave(v) { const g = id => $('#' + id).value.trim(); if (!g('eja')) return toast('意味を入れてください'); log({ k: 'word', w: v, ja: g('eja'), ex: g('eex'), exja: g('eexja'), ...(g('eex') !== bokutan().find(w => w.key === v)?.ex && { exby: '' }), ...(g('elv') && { level: +g('elv') }) }); editW = false; render(); toast('直しました'); doSync(); },
  wdel: v => { if (!twice('w' + v, 'ボクタンから外すなら、もう一度押してください')) return; log({ k: 'word', w: v, del: true }); openW = ''; render(); doSync(); },
  check(v) { const own = W.pickCheck(W.narrow(bokutan(), wf), +v); if (!own.length) return; const lvs = Object.fromEntries(own.map(w => [w.ids[0], w.level]).filter(x => x[1])); start([{ m: 'check', r: 'check', title: `レベルチェック ${rangeName()}`, ids: own.map(w => w.ids[0]), lvs, plan: { study: 0, test: W.checkMinutes(own.length), quick: true } }], null); },
  option(k) { const own = W.pickOption(W.narrow(bokutan(), wf), k), name = k === 'spell' ? 'チャレンジ' : 'リスニング'; if (!own.length) return; start([{ m: 'opt', r: 'opt:' + k, title: `${name} ${rangeName()}`, ids: own.map(w => w.ids[0]), plan: { study: 0, test: W.optionMinutes(own.length), opt: k } }], null); if (sess.quiz) hear(sess.quiz.qs[0]); },
  addtime: () => { cfg.schedule.push({ id: uid(), time: '19:00', days: [0, 1, 2, 3, 4, 5, 6] }); save(); render(); }, deltime: v => { cfg.schedule.splice(v, 1); save(); render(); },
  backup: () => navigator.clipboard.writeText(pack(cfg)).then(() => toast('ひかえをコピーしました。自分だけが見られる場所に保管してください'), () => toast('コピーできませんでした。もう一度押してください')),
  restore() { const c = unpack($('#restore').value); if (!c) return toast('ひかえを読み取れません。全体をコピーしたか確かめてください'); Object.assign(cfg, c, { min: { ...cfg.min, ...c.min } }); if (!cfg.turns.length) cfg.turns = DEF.turns; viewer = cfg.who; save(); render(); toast('設定を戻しました'); doSync(); },
  dopen(v) { const o = Dict.state.open, w = Dict.missing(dictWords(), all).find(x => x.key === v); if (o.has(v) && !w) o.delete(v); else o.add(v); render(); if (w) dictFetch([w]); },
  dfetch() { const l = Dict.missing(dictWords(), all).slice(0, Dict.BATCH); l.forEach(w => Dict.state.open.add(w.key)); dictFetch(l); },
  copy: v => navigator.clipboard.writeText(v).then(() => toast('コピーしました'), () => toast('コピーできません。URLを長押しして選んでください')), sync: () => cfg.repo && cfg.token ? doSync(true) : toast('リポジトリとトークンを入れてください'),
};
function retried(given) { const y = sess.retry, q = y.qs.shift(), ok = Q.grade(q, given); log({ k: 'answer', item: q.item, skill: q.skill, subject: q.subject, ok, mode: 'retry', sid: sess.id }); if (!ok) y.qs.push(q); y.fb = { ok, q }; keep(); render(); }
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) act[el.dataset.act](el.dataset.v, el); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'ans' && e.target.tagName === 'INPUT' && !e.isComposing) act.submit(); });
document.addEventListener('input', e => { if (e.target.id === 'range') aiForm.range = e.target.value; if (e.target.dataset.add) { add[e.target.dataset.add] = e.target.value; if (e.target.dataset.add === 'text') $('#wn').textContent = W.parseLines(add.text).length; } if (e.target.dataset.btext) { drill.texts[e.target.dataset.btext] = e.target.value; keepDrill(); } const k = e.target.dataset.set; if (k && k !== 'who') { cfg[k] = e.target.value.trim(); save(); } }); // 入力欄を離れる前に画面が閉じても残す
document.addEventListener('change', e => {
  const el = e.target, d = el.dataset;
  if (d.turn) { const t = cfg.turns[d.turn]; t[d.f] = el.value.trim(); if (d.f !== 'm') delete t.vid; save(); }
  else if (el.id === 'wfile') addFile(el.files[0]);
  else if (d.opt) { cfg[d.opt] = el.checked; save(); render(); }
  else if (d.wf) { wf[d.wf] = el.value; wmax = 50; render(); }
  else if ('pair' in d) { cfg.pairs = { ...cfg.pairs, [d.pair]: el.checked }; save(); render(); }
  else if (el.id === 'wauto') { cfg.manualAdd = !el.checked; save(); }
  else if (d.add === 'src') { add.src = el.value; render(); }
  else if (el.id === 'shots') addShots(el.files);
  else if (el.id === 'pkind') { photoKind = el.value; render(); }
  else if (d.ptime) { const p = planFor(photoKind, cfg.photo[photoKind]); cfg.photo[photoKind] = { study: p.study, test: p.test, [d.ptime]: Math.max(+el.min, Math.min(+el.max, Math.round(+el.value) || +el.min)) }; save(); render(); }
  else if (el.id === 'dscope') { Dict.state.scope = el.value; render(); }
  else if (el.id === 'vsub') { vsub = el.value; render(); }
  else if (d.set) { cfg[d.set] = el.value.trim(); save(); if (['who', 'photoSrc'].includes(d.set)) render(); }
  else if (d.num) { const v = Math.max(+el.min, Math.min(+el.max, Math.round(+el.value) || +el.min)); el.value = v; if (d.num in cfg.min) cfg.min[d.num] = v; else cfg[d.num] = v; save(); }
  else if (d.time) { if (el.value) cfg.schedule[d.time].time = el.value; save(); }
  else if (d.day) { const s = cfg.schedule[d.day]; s.days = el.checked ? [...s.days, +el.value].sort() : s.days.filter(x => x !== +el.value); save(); }
  else if (el.id === 'kind') aiForm.kind = el.value;
  else if (el.id === 'name' && el.value.trim()) { log({ k: 'name', of: cfg.who, name: el.value.trim() }); } // ここで描き直すと、続けて押したボタンが効かなくなる
});

/* ---- 時計 ---- */
function beat() {
  if (away) return; const now = Date.now();
  if (count != null) { if (--count <= 0) start(cfg.turns); else $('#cd').textContent = count; return; }
  if (sess) {
    const c = S.current(sess); if (c.p === 'done') return;
    if (S.tick(sess, now)) return advance();
    if (Math.floor(now / 1e3) % 5 === 0) keep();
    $('#clock').textContent = mmss(S.remaining(sess, now)); $('#sheet').innerHTML = sheet(c.ms, now - sess.start); return;
  }
  const fired = local.get('fired', {}), s = S.dueSchedule(cfg.schedule, fired, now);
  if (s) { fired[s.id] = new Date(now).toDateString(); local.set('fired', fired); auto(); }
}
function auto() {
  if (sess && S.current(sess).p !== 'done') return; // 進行中なら、そのまま再開
  const now = Date.now(), fired = local.get('fired', {}); // ショートカットと時刻の両方で二重に始めない
  for (let s; (s = S.dueSchedule(cfg.schedule, fired, now));) fired[s.id] = new Date(now).toDateString(); local.set('fired', fired);
  sess = null; count = 10; render(); chime(3);
}
const fromHash = () => { if (location.hash === '#auto') { history.replaceState(null, '', location.pathname); auto(); } };

try { const ch = new BroadcastChannel('lms'); ch.onmessage = () => { away = true; render(); }; ch.postMessage('open'); } catch { /* 非対応 */ }
const text = u => fetch(u).then(r => { if (!r.ok) throw new Error(u); return r.text(); });
try {
  const [v, g, vd, bs, pr, kept] = await Promise.all([text('content/vocab.tsv'), text('content/grammar.json'), text('content/videos.tsv'), text('content/sets.json'), text('content/practice.json'), vault.get(), St.open()]);
  if (kept && (kept.at ?? 0) > (cfg.at ?? 0)) { Object.assign(cfg, kept, { min: { ...DEF.min, ...kept.min } }); viewer = cfg.who; local.set('settings', cfg); } else if (saved.token || saved.key) vault.put(cfg);
  topics = JSON.parse(g); videos = Q.parseVideos(vd); builtin = JSON.parse(bs); drills0 = JSON.parse(pr); base = [...Q.parseVocab(v), ...Q.parseGrammar(topics), ...builtin.flatMap(Q.setItems)];
  cfg.turns = cfg.turns.filter(t => t?.m); if (!cfg.turns.length) cfg.turns = DEF.turns;
  render(); fromHash(); setInterval(beat, 1000); keepAwake(); doSync();
  addEventListener('hashchange', fromHash); document.addEventListener('visibilitychange', () => { keepAwake(); if (document.visibilityState === 'visible' && !sess) doSync(); });
  navigator.storage?.persist?.(); if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
} catch (e) { console.error(e); app.innerHTML = '<h1>読み込めませんでした</h1><p>通信環境を確かめて、ページを開き直してください。</p>'; }
