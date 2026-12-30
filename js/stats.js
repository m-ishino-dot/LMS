// 履歴から、成績・弱点・助言を導く。
import { dayOf, dayNum, addDays, buildCards, dueItems } from './srs.js';

export const PASS = 60; // 記述式はこの点以上を「できた」とする
// 1つの答案に採点が重なったら(自己採点のあとにAIの採点が届いたなど)、最後のものを使う
export const latestGrades = events => new Map(events.filter(e => e.k === 'grade').map(e => [e.ref, e]));
export function scored(events) {
  const last = latestGrades(events);
  return events.filter(e => e.k !== 'grade' || last.get(e.ref) === e).flatMap(e => e.k === 'answer' && e.mode !== 'retry' ? [{ skill: e.skill, subject: e.subject, ok: e.ok, t: e.t, d: e.d }]
    : e.k === 'grade' ? [{ skill: e.skill, subject: e.subject, ok: e.score >= PASS, t: e.t, d: e.d }] : []);
}
export function skills(events) {
  const by = new Map();
  for (const a of scored(events)) by.has(a.skill) ? by.get(a.skill).push(a) : by.set(a.skill, [a]);
  return [...by].map(([skill, all]) => {
    const recent = all.slice(-30); // 昔のつまずきを引きずらないよう直近30問で見る
    const ok = recent.filter(a => a.ok).length;
    return { skill, subject: all[0].subject, n: recent.length, ok, rate: ok / recent.length };
  }).sort((a, b) => (a.ok + 1) / (a.n + 2) - (b.ok + 1) / (b.n + 2));
}
export const weak = events => skills(events).filter(s => s.n >= 5 && s.rate < 0.75);

export function daily(events, today, n = 14) {
  const out = Array.from({ length: n }, (_, i) => ({ d: addDays(today, i - n + 1), min: 0, turns: 0, ok: 0, n: 0 }));
  const at = new Map(out.map(x => [x.d, x]));
  for (const e of events) if (e.k === 'turn' && at.has(e.d)) { at.get(e.d).min += e.min; at.get(e.d).turns++; }
  for (const a of scored(events)) if (at.has(a.d)) { at.get(a.d).n++; at.get(a.d).ok += a.ok; }
  return out;
}
export function streak(events, today) {
  const days = new Set(events.filter(e => e.k === 'turn').map(e => e.d));
  let d = days.has(today) ? today : addDays(today, -1), n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}
export function hardest(events, n = 10) {
  return [...buildCards(events)].filter(([, c]) => c.lapses > 1 && c.stage < 2).sort((a, b) => b[1].lapses - a[1].lapses).slice(0, n).map(([id, c]) => ({ id, lapses: c.lapses }));
}
export function advice(events, now) {
  const today = dayOf(now), out = [];
  if (!events.some(e => e.k === 'turn')) return ['まず1ターン学習すると、ここに弱点と助言が出ます。'];
  const w = weak(events)[0];
  if (w) out.push(`いちばんの弱点は「${w.skill}」です(直近${w.n}問の正答率${Math.round(w.rate * 100)}%)。次のターンで重点的に練習しましょう。`);
  const due = dueItems(buildCards(events), today).length;
  if (due > 40) out.push(`復習が${due}項目たまっています。新しい教材を減らし、復習を先に片づけましょう。`);
  const turns = events.filter(e => e.k === 'turn'), last = turns.at(-1);
  const gap = dayNum(today) - dayNum(last.d);
  if (gap >= 2) out.push(`${gap}日あいています。1ターンだけでも再開すると、忘れる量を抑えられます。`);
  const r = turns.filter(t => t.total).slice(-6);
  if (r.length === 6) {
    const avg = r.reduce((a, t) => a + t.score / t.total, 0) / 6;
    if (avg > 0.92) out.push('直近6ターンの平均が92%を超えました。単語のレベルを上げてみましょう。');
    if (avg < 0.5) out.push('直近6ターンの平均が50%未満です。1回の問題数を減らすか、レベルを1つ下げましょう。');
  }
  return out.length ? out : ['大きな弱点は見つかっていません。このリズムを続けましょう。'];
}
export const nameOf = (events, who) => events.filter(e => e.k === 'name' && e.of === who).at(-1)?.name || `学習者${who}`;
export const summaries = (events, now) => ['1', '2'].map(w => [w, events.filter(e => e.who === w)]).filter(x => x[1].length).map(([w, ev]) => [`summary-${w}.md`, summaryMarkdown(nameOf(events, w), ev, now)]);
export function summaryMarkdown(name, events, now) {
  const today = dayOf(now), t = events.filter(e => e.k === 'turn');
  const cell = s => String(s).replace(/[|\n]/g, ' ');
  return [`# ${cell(name)} の学習記録`, '', `更新日: ${today}　学習ターン: ${t.length}　連続: ${streak(events, today)}日　合計: ${Math.round(t.reduce((a, e) => a + e.min, 0) / 6) / 10}時間`, '',
    '## 助言', '', ...advice(events, now).map(a => `- ${a}`), '', '## 分野別の正答率(直近30問、低い順)', '', '| 分野 | 正答率 | 問題数 |', '|---|---|---|',
    ...skills(events).map(s => `| ${cell(s.skill)} | ${Math.round(s.rate * 100)}% | ${s.n} |`), '', '## 直近20ターン', '', '| 日付 | 内容 | 得点 | 学習(分) |', '|---|---|---|---|',
    ...t.slice(-20).reverse().map(e => `| ${e.d} | ${cell(e.title + (e.video ? ' / ' + e.video : ''))} | ${e.score}/${e.total} | ${e.min} |`), ''].join('\n');
}
