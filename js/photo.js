// 手持ちの教材の写真から暗記テストを作るときの、時間配分と憶える量の計算。
// 単語帳は20分で50語(利用者が決めた目標。1分に2.5語)。全部を7分で確かめられるよう、1語8秒の意味の4択だけで出す。
// ほかの教材の語句の目安は「憶えるのに使う1分につき1語」。単語対の意図的学習の実験で報告された1時間33〜166語
// (Thorndike 1908、Webb 1962。https://files.eric.ed.gov/fulltext/ED412758.pdf の引用による)の範囲に収まる(50語は1時間150語にあたり、範囲の上限に近い)。最低ラインは1時間35語で計算する。
const WORD_SEC = 12; // テストで1語にかける秒数
// share: 学習時間のうち語句を憶える割合。sec: 問題1問にかける秒数。steps: 学習時間の使い方(割合)
export const PHOTO = {
  vocab: { label: '単語帳', subject: '英語', study: 20, test: 7, share: 1, rate: 2.5, wordSec: 8, fixed: true, unit: '語', steps: [['意味を見ながら憶える', 0.6], ['意味を隠して言う', 0.25], ['言えなかった語だけくり返す', 0.15]] },
  grammar: { label: '英文問題集(文法・語法)', subject: '英語', study: 20, test: 7, share: 0.25, sec: 45, unit: '語句', steps: [['自分で解く', 0.5], ['答え合わせをして解説を読む', 0.25], ['重要な語句を憶える', 0.25]] },
  reading: { label: '長文読解', subject: '英語', study: 20, test: 10, share: 0.5, sec: 90, unit: '語句', steps: [['通して読む', 0.35], ['知らない語句を憶える', 0.5], ['もう一度読む', 0.15]] },
  terms: { label: '他教科の問題集・用語集', subject: '', study: 20, test: 5, share: 0, sec: 20, unit: '項目', steps: [['読んで憶える', 0.6], ['隠して言う', 0.25], ['言えなかった項目だけくり返す', 0.15]] },
};
// 直近3回の正答率に合わせて量を増減する
export const pace = rates => { const r = rates.slice(-3); if (r.length < 3) return 1; const a = r.reduce((x, y) => x + y, 0) / 3; return a >= 0.9 ? 1.25 : a < 0.6 ? 0.75 : 1; };
export function plan(kind, { study, test } = {}, rates = []) {
  const k = PHOTO[kind], p = { kind, study: study ?? k.study, test: test ?? k.test }, sec = p.test * 60, x = k.fixed ? 1 : pace(rates), ws = k.wordSec ?? WORD_SEC;
  p.words = k.share ? Math.max(3, Math.min(Math.round(p.study * k.share * (k.rate ?? 1) * x), Math.floor(sec / ws * (k.sec ? 0.5 : 1)))) : 0;
  p.questions = k.sec ? Math.max(1, Math.min(20, Math.floor((sec - p.words * ws) / k.sec * (p.words ? 1 : x)))) : 0;
  p.goal = p.words || p.questions;
  p.floor = Math.min(p.goal, Math.max(1, Math.round(p.study * (k.share || 1) * 35 / 60)));
  if (k.wordSec) p.quick = true;
  return p;
}
// 総括テスト(定着していない単語・熟語)。例文を10問入れ、1問15秒をあてる。残りの時間に、1問7.5秒の単語問題を入れる
export const finalPlan = test => ({ study: 0, test, ex: 10, count: 10 + Math.floor((test * 60 - 150) / 7.5) });
export function split(kind, study) {
  let left = study; const s = PHOTO[kind].steps;
  return s.map(([t, r], i) => { const m = i === s.length - 1 ? left : Math.min(left, Math.round(study * r)); left -= m; return [t, m]; }).filter(x => x[1] > 0);
}
// 文字が読める大きさを保って縮め、JPEGにする。位置情報などの付帯情報もここで消える
export async function shrink(file, edge = 2000) {
  const b = await createImageBitmap(file), k = Math.min(1, edge / Math.max(b.width, b.height)), c = document.createElement('canvas');
  c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close?.();
  const url = c.toDataURL('image/jpeg', 0.85); c.width = c.height = 0;
  if (!url.startsWith('data:image/jpeg')) throw new Error('画像を変換できません'); return url;
}
