// Gemini API による記述の採点。18歳以上の採点者が grade.html からだけ使う。学習アプリ(app.js)からは読み込まない。
// 送るのは設問・本文・模範解答・答案だけで、学習者の名前や成績は送らない。
import { TEACHER, obj, str } from './ai.js';
export const MODEL = 'gemini-3.8-flash';
const PRICE = [1.5, 7.5]; // ドル/100万トークン(2027年1月からの料金。それ以前はこの半額なので多めの見積もりになる)
const GRADE = obj({ score: { type: 'integer' }, good: str, fix: str, revised: str });

export async function gradeFree(key, { q, passage, answer, explain, text, level }, fetcher = (...a) => fetch(...a)) {
  let r;
  try {
    r = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ store: false,
        systemInstruction: { parts: [{ text: `あなたは大学入試の記述答案の採点者です。${TEACHER}
100点満点で採点します。英作文は言語(文法・語彙)、内容、構成の3点で、それ以外は設問の要求を満たしているかで見ます。甘くせず、根拠を答案の表現を引いて示します。
good は良い点、fix は直すべき点(重要な順に3つまで)、revised は答案をもとにした改善例です。` }] },
        contents: [{ role: 'user', parts: [{ text: `<student_data>
設問: ${q}
本文: ${passage || 'なし'}
模範解答: ${answer}
採点の要点: ${explain || 'なし'}
求める水準: ${level || '難関大学の二次試験'}
答案:
${text}
</student_data>` }] }],
        generationConfig: { maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'MEDIUM' }, responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: GRADE } } } }) });
  } catch { throw new Error('Geminiに接続できません。通信環境を確かめてください'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const bad = j.error?.details?.some(d => d.reason === 'API_KEY_INVALID') || r.status === 401;
    throw new Error(bad ? 'GeminiのAPIキーが正しくありません' : { 403: 'このAPIキーではGeminiを使えません。Google AI Studioでキーの設定を確かめてください', 429: '利用が集中しているか、上限に達しました。少し待ってください', 503: 'Geminiが混み合っています。少し待ってください' }[r.status] ?? `Geminiの応答エラー(${r.status}) ${j.error?.message ?? ''}`);
  }
  const u = j.usageMetadata ?? {}, c = j.candidates?.[0]; // 思考分も出力として課金される
  const cost = ((u.promptTokenCount ?? 0) * PRICE[0] + ((u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0)) * PRICE[1]) / 1e6;
  const fail = m => Object.assign(new Error(m), { cost });
  if (j.promptFeedback?.blockReason || ['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION', 'SPII'].includes(c?.finishReason)) throw fail('Geminiがこの答案の採点を控えました。手動で採点してください');
  if (c?.finishReason !== 'STOP') throw fail('Geminiの回答が途中で終わりました。もう一度お試しください');
  let d; try { d = JSON.parse(c.content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('')); } catch { /* 下で扱う */ }
  if (!Number.isFinite(d?.score)) throw fail('Geminiの回答を読み取れませんでした。もう一度お試しください');
  return { score: Math.max(0, Math.min(100, Math.round(d.score))), good: String(d.good ?? ''), fix: String(d.fix ?? ''), revised: String(d.revised ?? ''), cost };
}
