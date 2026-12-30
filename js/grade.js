// 採点者(18歳以上)専用のページ。答案を lms-data から取り込み、Gemini で採点し、結果を書き戻す。
import * as St from './store.js'; import * as Stat from './stats.js'; import { setItems } from './quiz.js'; import { dayOf } from './srs.js';
import { github, sync } from './sync.js'; import { gradeFree } from './gemini.js';

const $ = s => document.querySelector(s), app = $('#app'), { local, all } = St;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const app0 = local.get('settings', {}); // 同じブラウザで学習アプリを設定済みなら、保存先を引き継ぐ
const cfg = { repo: app0.repo ?? '', token: app0.token ?? '', limit: app0.limit ?? 20, key: '', level: '', ...local.get('grader', {}) };
const save = () => local.set('grader', cfg);
const drafts = local.get('gdraft', {}); // 採点したがまだ記録していない結果
const keep = () => local.set('gdraft', drafts);
// 学習アプリと同じブラウザで開いても互いのファイルを上書きしないよう、別の端末として記録する
const device = 'g-' + St.device, store = { ...St, device };
const log = e => St.log({ ...e, dev: device });
let builtin = [], busy = '', syncing = false;

const spent = () => { const m = dayOf(Date.now()).slice(0, 7); return all.filter(e => e.k === 'cost' && e.d.startsWith(m)).reduce((a, e) => a + e.usd, 0); };
const passageOf = e => [...builtin, ...all.filter(x => x.k === 'set' && x.set.questions).map(x => x.set)].flatMap(setItems).find(x => x.id === e.item)?.passage;
let tt; function toast(m) { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 6000); }

async function doSync(loud) {
  if (!cfg.repo || !cfg.token) { if (loud) toast('リポジトリとトークンを入れてください'); return; }
  if (syncing) return; syncing = true; $('#status').textContent = '同期中…';
  try {
    const k = 'gseen:' + cfg.repo, seen = all.length ? local.get(k, {}) : {};
    const r = await sync(github(cfg), store, seen, () => Stat.summaries(all, Date.now()));
    local.set(k, seen); $('#status').textContent = '同期済み'; if (loud) toast('同期しました'); if (r.got) render();
  } catch (e) { $('#status').textContent = '未同期(端末内に保管)'; toast(e instanceof TypeError ? 'GitHubに接続できません。通信環境を確かめてください' : e.message); } finally { syncing = false; }
}
async function grade(id) {
  if (busy) return; if (!cfg.key) return toast('設定でGeminiのAPIキーを入れてください');
  if (spent() >= cfg.limit) return toast(`今月のAI利用が上限(${cfg.limit}ドル)に達しました`);
  const e = all.find(x => x.id === id); busy = id; render();
  try { const { cost, ...d } = await gradeFree(cfg.key, { ...e, passage: passageOf(e), level: cfg.level }); log({ k: 'cost', usd: cost, by: 'gemini' }); drafts[id] = { ...d, by: 'gemini' }; keep(); }
  catch (x) { if (x.cost) log({ k: 'cost', usd: x.cost, by: 'gemini' }); toast(x.message); } finally { busy = ''; render(); }
}
function record(id) {
  const e = all.find(x => x.id === id), d = drafts[id], v = $(`#pt-${id}`).value;
  if (v === '' || !(+v >= 0 && +v <= 100)) return toast('0から100までの点数を入れてください');
  log({ k: 'grade', ref: id, item: e.item, skill: e.skill, subject: e.subject, who: e.who, ...(d ?? { by: 'self' }), score: Math.round(+v) });
  delete drafts[id]; keep(); render(); toast('記録しました'); doSync();
}

function card(e, g) {
  const d = drafts[e.id], p = passageOf(e);
  return `<details ${g ? '' : 'open'}><summary>${esc(Stat.nameOf(all, e.who))}　${esc(e.skill)}　${e.d.slice(5).replace('-', '/')}${g ? `：${g.score}点${g.by === 'self' ? '(自己採点など)' : ''}` : ''}</summary>
  <p class="pre">${esc(e.q)}</p>${p ? `<details><summary>本文</summary><div class="passage">${esc(p)}</div></details>` : ''}<h3>答案</h3><p class="pre">${esc(e.text)}</p>
  <details><summary>模範解答</summary><p class="pre">${esc(e.answer)}</p><p class="pre sub">${esc(e.explain)}</p></details>
  ${d ? `<h3>良い点</h3><p class="pre">${esc(d.good)}</p><h3>直す点</h3><p class="pre">${esc(d.fix)}</p><h3>改善例</h3><p class="pre">${esc(d.revised)}</p><p class="sub">Geminiの採点には誤りがありえます。点数を確かめ、必要なら直してから記録してください。</p>` : ''}
  <p><button ${d ? '' : 'class="go"'} data-act="grade" data-v="${e.id}" ${busy ? 'disabled' : ''}>${busy === e.id ? '採点しています…' : d ? 'もう一度Geminiで採点する' : 'Geminiで採点する'}</button></p>
  <div class="row"><label>点数(0〜100)<input type="number" inputmode="numeric" min="0" max="100" id="pt-${e.id}" data-pt="${e.id}" value="${d?.score ?? ''}"></label><button class="${d ? 'go' : 'fix'}" data-act="record" data-v="${e.id}">この点数で記録</button></div></details>`;
}
function render() {
  const last = Stat.latestGrades(all), free = all.filter(e => e.k === 'free' && e.text?.trim()).reverse(), wait = free.filter(e => !last.has(e.id)), done = free.filter(e => last.has(e.id)).slice(0, 20), ready = cfg.repo && cfg.token && cfg.key;
  const y = scrollY;
  app.innerHTML = `<h1>${wait.length ? `採点待ちは${wait.length}件です` : '採点待ちはありません'}</h1><p>このページは、18歳以上の採点者が自分のGemini APIキーで使うものです。答案は、学習した端末が同期すると届きます。</p>
  <p><button data-act="sync">新しい答案を取り込む</button></p>${wait.map(e => card(e)).join('')}
  ${done.length ? `<h2>採点済み(最近20件)</h2><p class="sub">もう一度採点して記録すると、新しい結果に置きかわります。</p>${done.map(e => card(e, last.get(e.id))).join('')}` : ''}
  <h2>設定</h2><details ${ready ? '' : 'open'}><summary>保存先とGemini</summary>
  <label>リポジトリ(所有者/名前)<input data-set="repo" value="${esc(cfg.repo)}" placeholder="owner/lms-data" autocapitalize="off" autocorrect="off"></label>
  <label>アクセストークン<input type="password" data-set="token" value="${esc(cfg.token)}" autocomplete="off"></label>
  <label>GeminiのAPIキー<input type="password" data-set="key" value="${esc(cfg.key)}" autocomplete="off"></label>
  <p class="sub"><a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Google AI Studio</a>で作ります。無料枠で送った内容はGoogleの製品改善に使われるため、支払いを設定した有料のプロジェクトのキーを使ってください(<a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noopener noreferrer">規約</a>)。キーとトークンはこの端末の中だけに保存し、GitHubには送りません。</p>
  <label>求める水準(採点の厳しさ)<input data-set="level" value="${esc(cfg.level)}" placeholder="難関大学の二次試験"></label>
  <label>1か月の上限(ドル)<input type="number" inputmode="numeric" data-set="limit" min="1" max="200" value="${cfg.limit}"></label></details>
  <p class="sub">今月のAI利用 約${spent().toFixed(2)}ドル / 上限${cfg.limit}ドル(学習アプリの問題作成との合計の目安)</p>`;
  scrollTo(0, y);
}
const act = { grade, record, sync: () => doSync(true) };
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) act[el.dataset.act](el.dataset.v); });
document.addEventListener('input', e => { const id = e.target.dataset.pt; if (id && drafts[id]) { drafts[id].score = e.target.value; keep(); } });
document.addEventListener('change', e => {
  const k = e.target.dataset.set; if (!k) return;
  cfg[k] = k === 'limit' ? Math.max(1, Math.min(200, Math.round(+e.target.value) || 20)) : e.target.value.trim(); if (k === 'limit') e.target.value = cfg[k]; save();
});
try {
  [builtin] = await Promise.all([fetch('content/sets.json').then(r => r.json()), St.open()]);
  render(); doSync();
} catch { app.innerHTML = '<h1>読み込めませんでした</h1><p>通信環境を確かめて、ページを開き直してください。</p>'; }
