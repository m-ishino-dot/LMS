// 忘却曲線にもとづく復習日の計算。履歴(イベント)だけから状態を組み立てる純粋関数。
export const INTERVALS = [1, 3, 7, 14, 30, 60]; // 日
export const CUM_DAYS = 3;                      // 「3日分まとめ」の周期

const pad = n => String(n).padStart(2, '0');
// 深夜の学習を前日分に数えるため、1日の区切りは午前4時
export function dayOf(t) {
  const d = new Date(t - 4 * 3600e3);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const dayNum = d => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
export const addDays = (d, n) => new Date((dayNum(d) + n) * 864e5).toISOString().slice(0, 10);

export const GOAL = 4;                          // 単語の「完成」に要る、期日の正解の回数

// 単語テストの選択式でない形式。チャレンジ(spell)とリスニング(listen)のどちらに数えるか
export const optOf = skill => ({ '単語：つづり': 'spell', '単語：聞き取り': 'listen', '単語：書き取り': 'listen' })[skill];
// 完成: 期日の正解が4回以上で、チャレンジにも1回正解している。リスニングにも正解していれば⭐︎が付く
export const isDone = c => !!c && c.stage >= GOAL && !!c.spell;

// 間違い→翌日。初回正解→3日後。以後は期日に正解するたび 7→14→30→60日。
// opt: チャレンジかリスニング。正解すると印が付く。間違えても回数は減らさず、翌日にもう一度出す(hold は元の期日)
export function step(prev, ok, day, opt) {
  if (opt && ok) return { ...step(prev, ok, day), [opt]: true };
  if (opt && prev?.stage) return { ...prev, due: addDays(day, INTERVALS[0]), hold: prev.hold ?? prev.due, last: day };
  if (ok && prev?.hold) { const { hold, ...c } = prev; return step({ ...c, due: hold }, ok, day); }
  if (!ok) return { stage: 0, due: addDays(day, INTERVALS[0]), first: prev?.first ?? day, last: day, lapses: (prev?.lapses ?? 0) + 1 };
  if (!prev) return { stage: 1, due: addDays(day, INTERVALS[1]), first: day, last: day, lapses: 0 };
  if (day < prev.due) return { ...prev, last: day }; // 期日前の正解では間隔を延ばさない
  const stage = Math.min(prev.stage + 1, INTERVALS.length - 1);
  return { ...prev, stage, due: addDays(day, INTERVALS[stage]), last: day };
}

// book: 手元の本文がないと解けない問題。成績には数えるが、復習には出さない
export function buildCards(events) {
  const cards = new Map();
  for (const e of events)
    if (e.k === 'answer' && e.mode !== 'retry' && e.mode !== 'book') cards.set(e.item, step(cards.get(e.item), e.ok, e.d, optOf(e.skill)));
  return cards;
}

export function dueItems(cards, day) {
  return [...cards].filter(([, c]) => c.due <= day)
    .sort((a, b) => a[1].due.localeCompare(b[1].due) || a[1].stage - b[1].stage).map(([id]) => id);
}

// 復習タイムの出題順と時間。前回できなかった項目(間違い・時間切れ)を先に最大50、続けて期日の来た項目、3日分のまとめを最大15。
// light: 応用問題を2問までに絞る関数。missOnly: できなかった項目だけにする
export function planReview(cards, day, { known, cum = [], light = x => x, missOnly = false }) {
  const due = dueItems(cards, day).filter(known), miss = light(due.filter(id => cards.get(id).stage === 0 || cards.get(id).hold)).slice(0, 50), seen = new Set(miss);
  const rest = missOnly ? [] : light(due.filter(id => !seen.has(id))).slice(0, Math.max(0, (cum.length ? 15 : 25) - miss.length));
  const ids = light([...new Set([...miss, ...rest, ...(missOnly ? [] : light(cum).slice(0, 15))])]);
  return { ids, miss: ids.filter(id => seen.has(id)).length };
}
export const reviewMinutes = (n, base) => n ? Math.max(base, Math.ceil(n * 12 / 60)) : 0; // 1問12秒

// 前回のまとめテスト(なければ学習初日)から3日たったら、その間に触れた項目を全部返す
export function cumulativeItems(events, day) {
  const answers = events.filter(e => e.k === 'answer' && e.mode === 'test');
  const lastCum = events.filter(e => e.k === 'review' && e.cum).map(e => e.d).sort().at(-1);
  const fresh = answers.filter(e => (!lastCum || e.d >= lastCum) && e.d < day);
  if (!fresh.length) return [];
  const from = lastCum ?? fresh.map(e => e.d).sort()[0];
  if (dayNum(day) - dayNum(from) < CUM_DAYS) return [];
  return [...new Set(fresh.map(e => e.item))];
}
