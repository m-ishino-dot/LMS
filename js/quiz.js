// 教材(単語・文法・自作/AIの問題セット)を1つの「項目」にそろえ、問題を作って採点する。
export function shuffle(a, rnd = Math.random) {
  a = [...a];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const LEVELS = { 1: '基礎', 2: '標準', 3: '難関' };

export function parseVocab(tsv, prefix = 'v') {
  return tsv.trim().split('\n').map(l => {
    const [level, word, pos, ja, ex, exja] = l.split('\t');
    return { id: `${prefix}:${word}`, type: 'vocab', unit: `vocab:${level}`, subject: '英語', level: +level, word, pos, ja, ex, exja };
  });
}
export function parseGrammar(topics) {
  return topics.flatMap(t => t.q.map(([q, c, e], i) => ({ id: `g:${t.id}:${i}`, type: 'choice', unit: `grammar:${t.id}`, subject: '英語', skill: `文法：${t.title}`, q, choices: c, answer: c[0], explain: e })));
}
// 自分の単語帳: 1行に「英語<タブかカンマ>日本語」
export function parseWordList(text) {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(.+?)\s*(?:\t|,|，)\s*(.+)$/);
    return m && { type: 'vocab', word: m[1].trim(), ja: m[2].trim() };
  }).filter(Boolean);
}
export function setItems(set) {
  return set.questions.map((q, i) => ({ ...q, id: `s:${set.id}:${i}`, unit: `set:${set.id}`, subject: set.subject, passage: set.passage, passageMode: set.passageMode, skill: q.skill && `${set.subject}：${q.skill}`, ...(set.each && { each: set.each }), ...(set.photo === 'reading' && { book: true }) }));
}

// 講義動画の一覧。再生回数は確認できた値だけを持ち、多い順に並べる
export function parseVideos(tsv) {
  return tsv.trim().split('\n').map(l => { const [subject, theme, m, id, ch, views, date, title] = l.split('\t'); return { subject, theme, m, id, ch, views: +views || 0, date, title, url: `https://www.youtube.com/watch?v=${id}` }; })
    .sort((a, b) => b.views - a.views);
}
// AIの問題が用意できないときの、動画の要点を思い出して書く問題
export const recallItem = (t, subject) => ({ id: 'r:' + (t.vid || t.video || t.m), type: 'free', unit: 'recall', subject, skill: `${subject}：動画の要点`, q: `「${t.video || '学んだ範囲'}」の要点を3つ、何も見ずに自分の言葉で書く`, answer: '動画かノートを見返し、要点が3つとも合っているか、理由まで書けているかを確かめる。', explain: '思い出せなかった点を、ノートに1行で書き足す。' });

const glosses = ja => ja.replace(/[〜()（）]/g, '').split('、').map(s => s.trim());
function distractors(item, pool, rnd) {
  const mine = glosses(item.ja);
  const ok = pool.filter(x => x.type === 'vocab' && x.id !== item.id && x.word !== item.word && !glosses(x.ja).some(g => mine.includes(g)));
  const near = ok.filter(x => x.pos === item.pos && x.level === item.level);
  const seen = new Set();
  return shuffle(near.length >= 3 ? near : ok, rnd).filter(x => !seen.has(x.ja) && seen.add(x.ja)).slice(0, 3);
}
const FORMS = { ej: '単語：意味', je: '単語：英語で思い出す', listen: '単語：聞き取り', spell: '単語：つづり', ctx: '単語：例文の中の意味', cloze: '単語：例文の空所' };
// 例文の中の単語の位置。activities のような語尾の変化も見つける。不規則変化などで見つからなければ null
export function spot(word, ex = '') {
  const w = word.toLowerCase().replace(/[^a-z' -]/g, '').trim(); if (!w) return null;
  const m = ex.match(new RegExp(`\\b${w}\\b`, 'i')) ?? ex.match(new RegExp(`\\b${w.replace(/[ey]$/, '')}\\w*`, 'i'));
  return m && { at: m.index, text: m[0], same: m[0].toLowerCase() === w };
}

// 1回の単語テストに5問ほど(語が少ないときは3分の1まで)、例文・構文の中で問う
export const exampleIds = (list, max = Math.min(5, Math.ceil(list.filter(x => x.type === 'vocab').length / 3)), rnd) => { const own = list.filter(x => x.type === 'vocab' && spot(x.word, x.ex)); return new Set(shuffle(own, rnd).slice(0, max).map(x => x.id)); };

export function makeQuestion(item, pool, { rnd = Math.random, stage = 0, audio = true, quick = false, example = false } = {}) {
  if (item.type !== 'vocab') {
    const q = { item: item.id, kind: item.type, subject: item.subject, skill: item.skill || item.subject, q: item.q, passage: item.passage, passageMode: item.passageMode, answer: item.answer, explain: item.explain || '', ...(item.book && { book: true }) };
    if (item.type === 'choice') q.choices = shuffle(item.choices, rnd);
    return q;
  }
  const r = rnd();
  const d = distractors(item, pool, rnd);
  let form = quick ? 'ej' : stage >= 2 && r < 0.4 ? 'spell' : r < 0.55 || !audio ? 'ej' : r < 0.8 ? 'je' : 'listen';
  const hit = example && item.ex && spot(item.word, item.ex);
  if (hit) form = hit.same && item.exja && r < 0.5 ? 'cloze' : 'ctx';
  if (d.length < 3) form = 'spell';
  const base = { item: item.id, kind: 'choice', subject: '英語', skill: FORMS[form], explain: item.ex ? `${item.ex}\n${item.exja}` : '', speak: item.word, show: `${item.word}　${item.ja}` };
  if (form === 'spell') return { ...base, kind: 'input', q: `「${item.ja}」を英語で書く(${item.word[0]} で始まる)`, answer: item.word };
  if (form === 'cloze') return { ...base, q: `${item.ex.slice(0, hit.at)}(　　)${item.ex.slice(hit.at + hit.text.length)}\n${item.exja}`, choices: shuffle([item, ...d].map(x => x.word), rnd), answer: item.word };
  if (form === 'ctx') return { ...base, q: `【 】の意味を選ぶ\n${item.ex.slice(0, hit.at)}【${hit.text}】${item.ex.slice(hit.at + hit.text.length)}`, choices: shuffle([item, ...d].map(x => x.ja), rnd), answer: item.ja };
  if (form === 'je') return { ...base, q: item.ja, choices: shuffle([item, ...d].map(x => x.word), rnd), answer: item.word };
  return { ...base, q: form === 'listen' ? '音声を聞いて意味を選ぶ' : item.word, audio: form === 'listen' ? item.word : undefined, choices: shuffle([item, ...d].map(x => x.ja), rnd), answer: item.ja };
}

const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/[’‘]/g, "'").replace(/[−‐–]/g, '-').replace(/\s+/g, ' ').trim().replace(/[.。]$/, '');
// 記述式(free)は null を返し、AIまたは自己採点にまわす
export function grade(q, given) {
  if (q.kind === 'free') return null;
  if (given == null || given === '') return false;
  if (q.kind === 'choice') return given === q.answer;
  return [q.answer].flat().some(a => norm(a) === norm(given));
}

// 復習テストに出す項目を選ぶ。1問に数分かかる応用問題(each: 目安の分)は heavy 問までにし、その分だけ時間を足す
export function pickReview(ids, byId, heavy = 2) {
  let n = 0;
  const out = ids.filter(id => !(byId.get(id)?.each > 1) || ++n <= heavy);
  return { ids: out, extra: out.reduce((a, id) => a + (byId.get(id)?.each > 1 ? byId.get(id).each : 0), 0) };
}

// 学ぶ項目を選ぶ: 未習 → 定着の浅いもの の順
export function pickItems(items, cards, n) {
  return items.map((x, i) => [x, cards.get(x.id)?.stage ?? -1, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).slice(0, n).map(a => a[0]);
}
