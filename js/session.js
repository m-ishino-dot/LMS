// 学習リズム(復習→学習→テスト→振り返り→休憩)の進行。時刻は引数で受け取り、時計や画面に依存しない。
export const LABEL = { review: '復習タイム', study: '学習', test: 'チェックテスト', reflect: '振り返り', rest: '休憩', done: '終了' };
const GAP = 20e3; // これ以上更新が途切れたら、画面が閉じていたとみなす

export function createSession({ id, now, turns, min, review }) {
  const steps = [];
  if (review?.length) steps.push({ p: 'review', turn: -1, ms: min.review * 6e4 });
  turns.forEach((t, i) => { // plan: 教材ごとに決めた時間(応用問題など)
    if (t.plan?.study !== 0) steps.push({ p: 'study', turn: i, ms: (t.plan?.study ?? min.study) * 6e4 }); // 0分: 学習なしのまとめテスト
    steps.push({ p: 'test', turn: i, ms: (t.plan?.test ?? min.test) * 6e4 }, { p: 'reflect', turn: i, ms: min.reflect * 6e4 });
    if (i < turns.length - 1) steps.push({ p: 'rest', turn: i, ms: min.rest * 6e4 });
  });
  return { id, turns, steps, i: 0, start: now, tick: now, review: review ?? [], quiz: null, misses: [] };
}
export const current = s => s.steps[s.i] ?? { p: 'done', turn: s.turns.length - 1, ms: 0 };
export const remaining = (s, now) => Math.max(0, s.start + current(s).ms - now);
export const isQuiz = s => ['review', 'test'].includes(current(s).p);

// 次の段階へ。開始時刻は「今」。長く閉じていても段階を飛ばさない。
export function next(s, now) { s.i++; s.start = s.tick = now; s.quiz = null; return s; }

// テスト中に画面が閉じていた時間は止める。学習・休憩は実時間で進める(動画アプリへ移っても計測が続く)。
export function tick(s, now) {
  const gap = now - s.tick;
  if (isQuiz(s) && gap > GAP) s.start += gap;
  s.tick = now;
  return current(s).p !== 'done' && remaining(s, now) === 0;
}
export const totalMinutes = (n, m, plans = []) => n * (m.study + m.test + m.reflect) + (n - 1) * m.rest + plans.reduce((a, p) => a + (p ? p.study + p.test - m.study - m.test : 0), 0);

// 予定時刻から10分以内なら起動対象。同じ予定は1日1回だけ。
export function dueSchedule(list, fired, now) {
  const d = new Date(now), key = d.toDateString();
  return list.find(x => {
    if (!x.days.includes(d.getDay()) || fired[x.id] === key) return false;
    const [h, m] = x.time.split(':').map(Number);
    const late = d.getHours() * 60 + d.getMinutes() - (h * 60 + m);
    return late >= 0 && late < 10;
  });
}
