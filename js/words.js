// 単語一覧「ボクタン」。取り込んだ単語・写真の単語・テストした内蔵の単語を、同じ語は1件にまとめて扱う。
import { GOAL, isDone } from './srs.js'; import { wordStates, wordCards, wordOf } from './stats.js'; import { shuffle } from './quiz.js';

export const SOURCES = ['DB Avail', 'UPGRADE', '鉄壁 英単語']; // 初めから選べるソース名。市販の本の収録語は入れない
export const LEVEL_NOTE = { 1: '基礎(英検準2級まで)', 2: '標準(英検2級・共通テスト)', 3: '難関(二次・英検準1級)' };
export const STATES = { new: '未テスト', miss: 'できなかった', wait: 'これから確認', kept: '定着' };
export const GOALS = { done: '完成(⭐︎を含む)', star: '完成⭐︎', spell: 'あとチャレンジだけ', listen: 'リスニングがまだ' };
export const BUILTIN = '内蔵の英単語', SETWORDS = '応用問題の語句';
export const srcOf = s => s.src || (s.photo ? '写真の教材' : s.title);
// 辞書のページへのリンク。Weblioは規約で内容の複製・転載を認めていないため、訳語は取り込まずページを開く
export const weblio = w => 'https://ejje.weblio.jp/content/' + encodeURIComponent(w).replace(/%20/g, '+');

const EN = "[A-Za-z][A-Za-z'’.\\-/~〜…()& ]*?", JA = '[\\u3040-\\u30ff\\u3400-\\u9fff]';
const LINE = new RegExp(`^[\\s\\d.()・□☐*-]*(${EN})[\\s,，:：=]*((?:[(（〜~…\\[【「『\\d①]|${JA})[^\\n]*)?$`);
const short = w => w.split(/\s+/).length <= 6;
// 1行に「英語」か「英語 意味」。単語の行でなければ undefined
export function parseLine(l) {
  l = l.replace(/"/g, '').trim(); const cut = l.match(/^(.+?)\s*[\t,，]\s*(.+)$/), head = cut && new RegExp(JA).test(cut[2]) && cut[1].match(LINE);
  if (head && !head[2] && short(head[1])) return { word: head[1].replace(/’/g, "'").trim(), ja: cut[2] };
  const m = l.match(LINE), word = m?.[1].replace(/’/g, "'").trim().replace(/[.,]$/, '');
  if (!word || !short(word) || (m[2] && !new RegExp(JA).test(m[2]))) return;
  return { word, ja: m[2]?.trim() ?? '' };
}
export function uniq(list) { const by = new Map(); for (const w of list) { const k = w.word.toLowerCase(), old = by.get(k); if (!old) by.set(k, w); else if (!old.ja && w.ja) by.set(k, w); } return [...by.values()]; }
export const parseLines = text => uniq(text.split(/\r?\n/).map(parseLine).filter(Boolean));
// 単語の一覧と見なせるテキストだけを自分で読む。文章なら null を返し、AIに語を選ばせる
export function asList(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim()), ok = lines.filter(parseLine);
  return ok.length && ok.length >= lines.length * 0.7 ? parseLines(text) : null;
}
// 表の各行から、英語の列と日本語の列を1つずつ取る
export function fromRows(rows) {
  return uniq(rows.map(r => {
    const cells = r.map(c => String(c).replace(/\s+/g, ' ').trim()).filter(Boolean), one = cells.map(parseLine), i = one.findIndex(Boolean);
    return i < 0 ? null : { word: one[i].word, ja: one[i].ja || cells.slice(i + 1).find(c => new RegExp(JA).test(c)) || '' };
  }).filter(Boolean));
}
export const toLines = list => list.map(w => w.ja ? `${w.word}, ${w.ja}` : w.word).join('\n');

// 語ごとの直し(意味・例文・難易度・削除)。後の記録が優先
export function patches(events) {
  const by = new Map();
  for (const e of events) if (e.k === 'word') { const { id, t, d, dev, who, k, w, ...x } = e; by.set(w, { ...by.get(w), ...x }); }
  return by;
}
export function patched(items, by) {
  if (!by.size) return items;
  return items.flatMap(x => { const p = x.type === 'vocab' && by.get(x.word.toLowerCase()); if (!p) return [x]; const { del, ...y } = p; return del && !x.id.startsWith('v:') ? [] : [{ ...x, ...y }]; });
}

// items: 出題項目(src と d はセットのもの)。events: その学習者の記録
export function catalog(items, events, gone = new Map()) {
  const states = wordStates(events, wordOf), cards = wordCards(events), by = new Map(), done = new Set(events.filter(e => e.k === 'answer').map(e => e.item));
  const seen = new Map(); for (const e of events) if (e.k === 'seen') for (const id of e.ids) if (!seen.has(id)) seen.set(id, e.d);
  const mine = x => !x.id.startsWith('v:');
  for (const x of [...items].sort((a, b) => mine(b) - mine(a))) { // 自分で取り込んだ内容を、内蔵の内容より優先する
    if (x.type !== 'vocab') continue;
    const key = x.word.toLowerCase(), st = states.get(key), own = !mine(x);
    if (own && (!(done.has(x.id) || seen.has(x.id)) || gone.get(key)?.del)) continue; // 内蔵の語は、学習するかテストしてから一覧に入る
    const src = own ? BUILTIN : x.src, d = own ? [seen.get(x.id), done.has(x.id) ? st?.first : null].filter(Boolean).sort()[0] : x.d, old = by.get(key);
    if (!old) by.set(key, { key, word: x.word, pos: x.pos, ja: x.ja, ex: x.ex, exja: x.exja, exby: x.exby, level: x.level, cefr: x.cefr, srcs: [src], d, ids: [x.id], state: st?.state ?? 'new', stage: cards.get(key)?.stage ?? 0, spell: !!cards.get(key)?.spell, listen: !!cards.get(key)?.listen, done: isDone(cards.get(key)) });
    else {
      if (!old.srcs.includes(src)) old.srcs.push(src);
      old.ids.push(x.id); if (d < old.d) old.d = d;
      if (x.exby === 'book' && old.exby !== 'book' || !old.ex) Object.assign(old, { ex: x.ex, exja: x.exja, exby: x.exby }); // 教材の例文を優先する
      for (const k of ['pos', 'level', 'cefr']) old[k] ??= x[k];
    }
  }
  for (const w of by.values()) { const last = states.get(w.key)?.id; w.ids.sort((a, b) => (b === last) - (a === last)); } // 最後に解いた番号を先頭に
  return [...by.values()];
}

export const AZ = ['A-E', 'F-J', 'K-O', 'P-T', 'U-Z'];
export function narrow(list, { src, level, state, goal, from, to, az } = {}) {
  return list.filter(w => (!src || w.srcs.includes(src)) && (!level || (level === 'none' ? !w.level : w.level === +level)) && (!state || w.state === state)
    && (!goal || (goal === 'done' ? w.done : goal === 'star' ? w.done && w.listen : goal === 'spell' ? w.stage >= GOAL && !w.spell : w.state !== 'new' && !w.listen))
    && (!from || w.d >= from) && (!to || w.d <= to) && (!az || (w.key[0].toUpperCase() >= az[0] && w.key[0].toUpperCase() <= az[2])));
}
const abc = (a, b) => a.key.localeCompare(b.key, 'en');
const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const rank = w => (w.level ?? 9) * 10 + (w.cefr ? CEFR.indexOf(w.cefr) : 6);
export const SORTS = { date: '取得日が新しい順', old: '取得日が古い順', src: 'ソース順', level: 'やさしい順', hard: 'むずかしい順', abc: 'アルファベット順' };
export function sorted(list, by) {
  const f = { date: (a, b) => b.d.localeCompare(a.d), old: (a, b) => a.d.localeCompare(b.d), src: (a, b) => a.srcs[0].localeCompare(b.srcs[0], 'ja'), level: (a, b) => rank(a) - rank(b), hard: (a, b) => !a.level - !b.level || rank(b) - rank(a) }[by];
  return [...list].sort((a, b) => f?.(a, b) || abc(a, b));
}

// レベルチェック: 難易度ごとに順番に取り、どの難易度もなるべく同じ数にする
export function pickCheck(list, n, rnd = Math.random) {
  const g = new Map(); for (const w of shuffle(list, rnd)) g.has(w.level) ? g.get(w.level).push(w) : g.set(w.level, [w]);
  const out = [], q = [...g.values()];
  while (out.length < Math.min(n, list.length)) for (const x of q) if (x.length && out.length < n) out.push(x.pop());
  return out;
}
// チャレンジ・リスニングだけのテストに出す語。テスト済みの語から、まだ正解していない語、完成に近い語の順に選ぶ
export const pickOption = (list, k, n = 20, rnd = Math.random) => shuffle(list.filter(w => w.state !== 'new'), rnd).sort((a, b) => a[k] - b[k] || b.stage - a.stage).slice(0, n);
export const optionMinutes = n => Math.max(1, Math.ceil(n * 20 / 60)); // 1問20秒
export const checkMinutes = n => Math.max(1, Math.ceil(n * 8 / 60)); // 1問8秒
// lv: { 難易度: [正解, 出題] }
export function verdict(lv) {
  const r = [1, 2, 3].filter(l => lv[l]?.[1] >= 3).map(l => [l, lv[l][0] / lv[l][1]]); if (!r.length) return '難易度ごとの問題が3問未満のため、レベルは判定していません。';
  const weak = r.find(x => x[1] < 0.8), name = l => LEVEL_NOTE[l];
  return !weak ? `この範囲では「${name(r.at(-1)[0])}」まで8割を超えました。` : `「${name(weak[0])}」が8割に届いていません。ここから固めましょう。`;
}
