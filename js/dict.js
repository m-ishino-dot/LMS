// 英英辞書: B1までの語について、英語の定義と、よく一緒に使う語(コロケーション)を見せる。
// 定義と組み合わせは自作(content/usage.tsv)かAIの作成で、Oxford の文章は写さない。原典へはリンクで案内する。
import { spot } from './quiz.js';

export const PARTNERS = { n: '＋名詞', v: '＋動詞', a: '＋形容詞', ad: '＋副詞', prep: '＋前置詞・文の形' };
export const POS = { v: '動詞', n: '名詞', a: '形容詞', ad: '副詞', other: '' };
export const BATCH = 20; // 1回にAIへ頼む語数
const LEVELS = ['A1', 'A2', 'B1'];
const same = s => String(s ?? '').trim().toLowerCase();
const keyOf = (word, pos) => `${same(word)}/${pos || 'other'}`;

// CEFR-J Wordlist のうちB1までの語。B2以上は載せていない
export const parseLevels = tsv => new Map(tsv.trim().split('\n').map(l => { const [w, p] = l.split('\t'); return [w, Object.fromEntries(p.split(',').map(x => x.split(':')))]; }));
export const parseUsage = tsv => tsv.trim().split('\n').map(l => {
  const [word, pos, def, g] = l.split('\t');
  return { word, pos, def, with: g.split('; ').map(x => { const i = x.indexOf(': '); return { p: x.slice(0, i), list: x.slice(i + 2).split(' / ') }; }) };
});
// 語彙表を優先し、表にない語だけ、取り込み時の推定(cefr)で判断する。B1を超える語と、わからない語は undefined
export function levelOf({ word, pos, cefr }, levels) {
  const at = levels.get(same(word));
  if (at) return pos && pos !== 'other' ? at[pos] : Object.values(at).sort()[0];
  return LEVELS.includes(cefr) ? cefr : undefined;
}
// 単語を、表示する語と、B1を超えるため出さない語数に分ける。scope: known 最後の解答が正解 / seen テスト済み / all 全部
export function pickWords(words, levels, scope) {
  const own = words.filter(w => scope === 'all' || (scope === 'seen' ? w.state !== 'new' : w.state === 'kept' || w.state === 'wait'));
  const rows = own.map(w => ({ ...w, cefr: levelOf(w, levels) })).filter(w => w.cefr).sort((a, b) => a.word.localeCompare(b.word, 'en'));
  return { rows, over: own.length - rows.length };
}
// 内蔵の項目と、AIで取得して記録に残した項目(k:'dict')をまとめる。品詞が違うときは同じ項目とみなさない
export function finder(builtin, events) {
  const list = [...events.filter(e => e.k === 'dict').map(e => ({ ...e, ai: true })), ...builtin], by = new Map(list.map(u => [keyOf(u.word, u.pos), u])), any = new Map(list.map(u => [same(u.word), u]));
  // 取り込んだ語などで品詞がわからないときは、つづりだけで探す
  return w => by.get(keyOf(w.word, w.pos)) ?? (!w.pos || w.pos === 'other' ? any.get(same(w.word)) : by.get(keyOf(w.word, 'other')));
}
// AIの回答から、頼んだ語で、その語を実際に含む組み合わせだけを残す
export function cleanUsage(raw, asked) {
  return asked.flatMap(w => {
    const u = raw.entries.find(x => same(x.word) === same(w.word)); if (!u?.def.trim()) return [];
    const groups = Object.keys(PARTNERS).map(p => ({ p, list: [...new Set(u.groups.filter(g => g.with === p).flatMap(g => g.phrases).map(s => s.trim()).filter(s => spot(w.word, s)))].slice(0, 5) })).filter(g => g.list.length);
    return groups.length ? [{ word: w.word, pos: w.pos || 'other', def: u.def.trim(), ex: u.ex.trim(), with: groups }] : [];
  });
}
export const oxford = word => 'https://www.oxfordlearnersdictionaries.com/search/english/?q=' + encodeURIComponent(word);

// 画面。h: { words, events, esc, say, busy, hasKey }
export const state = { scope: 'known', open: new Set(), data: null, failed: false };
export async function load(text) {
  if (state.data) return;
  try { const [l, u] = await Promise.all([text('content/cefr.tsv'), text('content/usage.tsv')]); state.data = { levels: parseLevels(l), usage: parseUsage(u) }; state.failed = false; } catch { state.failed = true; }
}
export function missing(words, events) { const find = finder(state.data.usage, events); return pickWords(words, state.data.levels, state.scope).rows.filter(w => !find(w)); }
const SCOPES = { known: '覚えた単語(最後の解答が正解)', seen: '学習した単語(テスト済み)', all: 'すべての単語' };
export function view({ words, events, esc, say, busy, hasKey }) {
  if (!state.data) return `<h1>英英辞書</h1><p>${state.failed ? '読み込めませんでした。通信環境を確かめて、もう一度開いてください。' : '読み込んでいます…'}</p>`;
  const { rows, over } = pickWords(words, state.data.levels, state.scope), find = finder(state.data.usage, events), none = rows.filter(w => !find(w));
  const entry = (w, u) => `<p class="en">${esc(u.def)}</p><dl class="with">${u.with.map(g => `<dt>${PARTNERS[g.p]}</dt><dd class="en">${g.list.map(s => `<span>${esc(s)}</span>`).join('')}</dd>`).join('')}</dl>${u.ex || w.ex ? `<p class="en sub">${esc(u.ex || w.ex)}</p>` : ''}${u.ai ? '<p class="sub">AI(Claude)が作った説明です。Oxfordのページで確かめてください。</p>' : ''}`;
  const row = w => { const u = find(w), on = state.open.has(w.key); return `<div class="turn"><div class="row"><div><b class="en">${esc(w.word)}</b> <span class="sub">${POS[w.pos] ?? ''} ${w.cefr}</span></div>${say(w.word)}<button class="fix" data-act="dopen" data-v="${esc(w.key)}" aria-expanded="${on}" ${busy && !u ? 'disabled' : ''}>${on && u ? '閉じる' : u ? '見る' : '取得'}</button></div>${on && u ? entry(w, u) : ''}${on ? `<p><a href="${oxford(w.word)}" target="_blank" rel="noopener noreferrer">Oxford Learner's Dictionaries で ${esc(w.word)} を見る</a></p>` : ''}</div>`; };
  return `<h1>英英辞書</h1><p>知っている単語を、英語の定義と、よく一緒に使う語で確かめます。出すのはB1までの単語です。</p>
  <label>表示する単語<select id="dscope">${Object.entries(SCOPES).map(([v, t]) => `<option value="${v}" ${v === state.scope ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
  ${none.length ? `<p><button class="go" data-act="dfetch" ${busy ? 'disabled' : ''}>${busy === 'dict' ? '取得しています…' : `まだない${none.length}語${none.length > BATCH ? `のうち${BATCH}語` : ''}をAIで取得`}</button></p>${hasKey ? '' : '<p class="sub">取得には、「設定」でClaudeのAPIキーを登録してください。</p>'}` : ''}
  <h2>${rows.length}語</h2>${rows.length ? rows.map(row).join('') : `<p>${state.scope === 'known' ? 'テストで正解した単語が、ここに並びます。先に見たいときは「すべての単語」を選んでください。' : 'あてはまる単語がありません。'}</p>`}
  ${over ? `<p class="sub">ほかの${over}語は、B1を超えるか、語彙表にないため出していません。</p>` : ''}
  <p class="sub">定義と組み合わせは、このアプリのために作ったもので、Oxfordの文章ではありません。レベルは「CEFR-J Wordlist Version 1.5」(東京外国語大学 投野由紀夫研究室)によります。表にない語だけ、AIの推定を使います。</p>`;
}
