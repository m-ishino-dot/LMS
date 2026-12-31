// 「実戦」タブ: 120語ほどの段落で、空所補充と下線部和訳を解く。
// 問題は content/practice.json(内蔵)と、AIが作って履歴に残したもの(k: 'drill')。解答は k: 'battle' に1回分ずつ残す。
import { shuffle } from './quiz.js';

export const ENOUGH = 20; // 覚えた単語がこの数になったら、自分の単語で出題する
export const TOPICS = ['環境とくらし', '科学と技術', '教育と学び', '仕事と働き方', '健康と心理', '文化とことば', '経済と消費', '歴史の中の発明や出来事', '地域社会と助け合い', '動物と自然', '情報とメディア', '旅と交通'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const rx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LABEL = 'ABCDEF';

// 語が passage に1回だけ、独立した語として出る位置。0回か2回以上なら -1
export function place(passage, text) {
  const m = [...passage.matchAll(new RegExp(`(^|[^A-Za-z])${rx(text)}(?![A-Za-z])`, 'gi'))]; // 後読みは古いiOSで動かないため使わない
  return m.length === 1 ? m[0].index + m[0][1].length : -1;
}
// 使える問題だけを残し、出る順に並べる。誤答の1つでも理由がなければ、その問題は使わない(必ずフィードバックを返すため)
export function cleanDrill(raw) {
  const passage = raw.passage.trim(), n = passage.split(/\s+/).length, used = new Set();
  const blanks = raw.blanks.map(b => ({ ...b, answer: b.answer.trim(), at: place(passage, b.answer.trim() || '#') }))
    .filter(b => { const w = Object.keys(b.wrong), low = new Set([b.answer, ...w].map(x => x.toLowerCase())); return b.at >= 0 && b.explain && b.ja && w.length === 3 && low.size === 4 && Object.values(b.wrong).every(Boolean) && !used.has(b.at) && used.add(b.at); })
    .sort((a, b) => a.at - b.at);
  let end = -1;
  const lines = raw.lines.map(l => ({ ...l, text: l.text.trim(), at: l.text.trim() ? passage.indexOf(l.text.trim()) : -1 })).sort((a, b) => a.at - b.at)
    .filter(l => { const to = l.at + l.text.length, ok = l.at >= 0 && l.at >= end && l.answer && l.explain && !blanks.some(b => b.at < to && b.at + b.answer.length > l.at); if (ok) end = to; return ok; });
  if (n < 90 || n > 160 || blanks.length < 3 || !lines.length || !raw.ja) throw new Error('使える問題を作れませんでした。もう一度お試しください');
  const cut = ({ at, ...x }) => x;
  return { title: raw.title, theme: raw.theme, passage, ja: raw.ja, blanks: blanks.map(cut), lines: lines.map(cut) };
}
// 覚えた単語 = 最後の解答が正解の語。list は { word, ja, state } の配列
export const learned = list => list.filter(w => w.state === 'kept' || w.state === 'wait');
// AIに渡す候補10語。覚えた語を中心に、できなかった語も2つ混ぜる。覚えた語が ENOUGH に満たなければ、英検2級レベルの語で補う
export function candidates(list, base, recent = new Set(), rnd = Math.random) {
  const pick = (a, n) => shuffle(a, rnd).sort((x, y) => recent.has(x.word.toLowerCase()) - recent.has(y.word.toLowerCase())).slice(0, n);
  const ok = learned(list), miss = pick(list.filter(w => w.state === 'miss'), 2), own = [...pick(ok, 10 - miss.length), ...miss];
  if (ok.length >= ENOUGH) return own;
  const mix = [...pick(ok, 4), ...miss.slice(0, 1)], has = new Set(mix.map(w => w.word.toLowerCase()));
  return [...mix, ...pick(base.filter(w => !has.has(w.word.toLowerCase())), 10 - mix.length)];
}
// まだ解いていない問題を先に、なければ最後に解いたのがいちばん古いもの
export function nextDrill(drills, battles) {
  const last = new Map(battles.map(e => [e.pid, e.t]));
  return [...drills].sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0))[0];
}
export const begin = (d, now, rnd) => ({ pid: d.id, start: now, picks: d.blanks.map(() => null), texts: d.lines.map(() => ''), order: d.blanks.map(b => shuffle([b.answer, ...Object.keys(b.wrong)], rnd)) });
export const scoreOf = (d, picks) => d.blanks.filter((b, i) => picks[i] === b.answer).length;

// 段落のHTML。空所には選んだ語(採点後は正解)を入れ、下線部に記号を付ける
export function passageHtml(d, picks, done) {
  const marks = [...d.blanks.map((b, i) => ({ at: place(d.passage, b.answer), len: b.answer.length, html: `<b class="gap ${done ? (picks[i] === b.answer ? 'ok' : 'ng') : ''}">(${i + 1})${done ? ` ${esc(b.answer)}` : picks[i] ? ` ${esc(picks[i])}` : '<span class="blank"></span>'}</b>` })),
    ...d.lines.map((l, i) => ({ at: d.passage.indexOf(l.text), len: l.text.length, html: `<b>(${LABEL[i]})</b><u>${esc(l.text)}</u>` }))].sort((a, b) => a.at - b.at);
  let at = 0, out = '';
  for (const m of marks) { out += esc(d.passage.slice(at, m.at)) + m.html; at = m.at + m.len; }
  return `<div class="passage en exam" tabindex="0" lang="en">${out}${esc(d.passage.slice(at))}</div>`;
}
const refs = w => { const p = w.trim().toLowerCase(); return `<a href="https://ejje.weblio.jp/content/${encodeURIComponent(p)}" target="_blank" rel="noopener noreferrer">Weblio</a>　<a href="https://www.oxfordlearnersdictionaries.com/definition/english/${encodeURIComponent(p.replace(/\s+/g, '-'))}" target="_blank" rel="noopener noreferrer">Oxford</a>`; };

export function examView(d, s) {
  return `<h1>${esc(d.theme)}</h1><p class="sub">${esc(d.title)}　目安は10分です。</p>${passageHtml(d, s.picks)}
  <h2>問1　空所に入る語を選ぶ</h2>${d.blanks.map((b, i) => `<fieldset class="pick4"><legend>(${i + 1})</legend>${s.order[i].map((c, j) => `<button data-act="bpick" data-v="${i}" data-c="${j}" aria-pressed="${s.picks[i] === c}">${esc(c)}</button>`).join('')}</fieldset>`).join('')}
  <h2>問2　下線部を和訳する</h2>${d.lines.map((l, i) => `<label>(${LABEL[i]})<textarea class="short" data-btext="${i}" lang="ja" placeholder="日本語に訳す">${esc(s.texts[i])}</textarea></label>`).join('')}
  <button class="go" data-act="bmark">採点する</button><p><button class="link" data-act="bquit">やめて戻る</button></p>`;
}
export function resultView(d, e, { freeCard, wordOf, back = true }) {
  const wrong = d.blanks.filter((b, i) => e.picks[i] !== b.answer).length;
  return `<h1>${esc(d.theme)}</h1><p class="score">${e.score}<small> / ${e.total}問(空所補充)</small></p>
  ${wrong ? `<p>間違えた${wrong}語は、明日の復習タイムにも出します。</p>` : '<p>空所補充は全問正解です。</p>'}
  ${passageHtml(d, e.picks, true)}
  <h2>問1　空所補充</h2>${d.blanks.map((b, i) => { const g = e.picks[i], ok = g === b.answer, w = wordOf(b.word);
    const more = `<details><summary>ほかの選択肢</summary>${Object.entries(b.wrong).filter(([c]) => c !== g).map(([c, y]) => `<p><b class="en">${esc(c)}</b>　${esc(y)}</p>`).join('')}</details>`;
    return `<section class="turn"><p><b class="${ok ? 'maru' : 'batsu'}">(${i + 1}) ${ok ? '正解' : '不正解'}</b>　<b class="en">${esc(b.answer)}</b>　${esc(b.ja)}</p>
    ${ok ? '' : `<p>${g ? `あなたの答え <b class="en">${esc(g)}</b>：${esc(b.wrong[g])}` : '答えを選んでいません。'}</p>`}<p>${ok ? '' : '<b>正解の根拠</b>　'}${esc(b.explain)}</p>${!ok && w?.ex ? `<p class="sub"><span class="en">${esc(w.ex)}</span><br>${esc(w.exja)}</p>` : ''}<p class="sub">辞書で確かめる　${refs(b.word)}</p>${more}</section>`; }).join('')}
  <h2>問2　下線部和訳</h2>${d.lines.map((l, i) => `<h3>(${LABEL[i]}) <span class="en">${esc(l.text)}</span></h3>${e.frees[i] ? freeCard(e.frees[i]).replace(/^<details (open)?>/, '<details open>') : `<p>答えを書いていません。</p><p><b>訳例</b>　${esc(l.answer)}</p>`}<p class="sub"><b>訳の要点</b>　${esc(l.explain)}</p>`).join('')}
  <details><summary>全訳</summary><p>${esc(d.ja)}</p></details>
  <p class="sub">英文と解説はAI(Claude)の自作です。おかしいと思ったら、辞書や教材で確かめてください。</p>
  ${back ? '<button class="go" data-act="bquit">実戦の最初に戻る</button>' : ''}`;
}
export function homeView({ drills, battles, count, hasKey, busy, spent, limit }) {
  const done = new Set(battles.map(e => e.pid)), left = drills.filter(d => !done.has(d.id)).length, own = count >= ENOUGH, names = new Map(drills.map(d => [d.id, d]));
  const make = `<button ${own && hasKey ? 'class="go"' : 'style="width:100%"'} data-act="bmake" ${busy || !hasKey ? 'disabled' : ''}>${busy === 'drill' ? '英文を作っています…(1分ほどかかります)' : own ? '覚えた単語で新しい問題を作る' : 'AIで新しい問題を作る'}</button>`;
  const solve = `<button ${own && hasKey ? 'style="width:100%"' : 'class="go"'} data-act="bstart" ${busy === 'drill' ? 'disabled' : ''}>${left ? `用意された問題を解く(残り${left}題)` : '前に解いた問題をもう一度解く'}</button>`;
  return `<h1>実戦</h1><p>120語ほどの英文を読み、空所に入る語を選び、下線部を和訳します。間違えた問題には、なぜ違うのかを必ず返します。</p>
  <section class="hero"><h2>覚えた単語</h2><p><b class="big">${count}</b>語</p><p class="sub">${own ? '最後のテストで正解した単語を使って、AIが新しい英文を作ります。' : `あと${ENOUGH - count}語で、自分の単語を中心にした出題に切り替わります。それまでは、英検2級レベルの語で出題します。`}</p></section>
  ${own && hasKey ? `<p>${make}</p><p>${solve}</p>` : `<p>${solve}</p><p>${make}</p>`}
  <p class="sub">${hasKey ? `今月のAI利用 約${spent.toFixed(2)}ドル / 上限${limit}ドル` : 'APIキーを「設定」で登録すると、AIが新しい問題を作り、和訳も採点します。用意された問題は、キーがなくても解けます。'}</p>
  ${battles.length ? `<h2>解いた問題</h2>${battles.slice(-20).reverse().filter(e => names.has(e.pid)).map(e => historyRow(e)).join('')}` : ''}`;
}
export const historyRow = e => `<button class="turn row hist" data-act="bopen" data-v="${esc(e.id)}"><span>${esc(e.d.slice(5).replace('-', '/'))}　${esc(e.title)}</span><b class="fix">${e.score}/${e.total}</b></button>`;
