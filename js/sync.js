// 非公開の GitHub リポジトリへの保存。各端末は自分のファイルだけを書くので、親子で同時に使っても衝突しない。
const API = 'https://api.github.com/repos/';
const b64 = s => { let o = ''; for (const b of new TextEncoder().encode(s)) o += String.fromCharCode(b); return btoa(o); };
const month = e => new Date(e.t).toISOString().slice(0, 7);
export const pathFor = e => `log/${month(e)}/${e.dev}.jsonl`;
export const toLines = ev => ev.map(e => JSON.stringify(e)).join('\n') + '\n';
export const fromLines = txt => txt.split('\n').flatMap(l => { try { return l ? [JSON.parse(l)] : []; } catch { return []; } });

export function github({ repo, token }, fetcher = (...a) => fetch(...a)) {
  const call = async (path, opt = {}, accept = 'application/vnd.github+json') => {
    const r = await fetcher(API + repo + path, { ...opt, cache: 'no-store', headers: { Accept: accept, Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' } });
    if (!r.ok) { const e = new Error({ 401: 'トークンが無効か期限切れです', 403: 'トークンに書き込み権限がありません', 404: 'リポジトリが見つからないか、トークンの対象外です' }[r.status] ?? `GitHubの応答エラー(${r.status})`); e.status = r.status; throw e; }
    return r;
  };
  return {
    // 成績が公開されないよう、公開リポジトリには接続しない
    async check() { const j = await (await call('')).json(); if (j.private !== true) throw new Error('このリポジトリは公開されています。非公開のリポジトリを指定してください'); return j.default_branch; },
    async list() {
      const branch = await this.check();
      try { const j = await (await call(`/git/trees/${encodeURIComponent(branch)}?recursive=1`)).json(); return new Map(j.tree.filter(f => f.type === 'blob').map(f => [f.path, f.sha])); }
      catch (e) { if (e.status === 409 || e.status === 404) return new Map(); throw e; } // まだ空のリポジトリ
    },
    read: async sha => (await call(`/git/blobs/${sha}`, {}, 'application/vnd.github.raw+json')).text(),
    write: async (path, text, sha, msg) => (await (await call(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: msg, content: b64(text), ...(sha && { sha }) }) })).json()).content.sha,
  };
}

// seen: 前回取り込んだファイルの版 {path: sha}。変わったファイルだけ読む。
export async function sync(remote, store, seen, summaries = () => []) {
  const files = await remote.list(); let got = 0;
  for (const [path, sha] of files) if (path.startsWith('log/') && seen[path] !== sha) { got += store.merge(fromLines(await remote.read(sha))); seen[path] = sha; }
  const mine = new Map();
  for (const e of store.all) if (e.dev === store.device) { const p = pathFor(e); mine.has(p) ? mine.get(p).push(e) : mine.set(p, [e]); }
  const sent = seen['#sent'] ??= {}; let put = 0;
  for (const [path, ev] of mine) if (sent[path] !== ev.length || !files.has(path)) {
    seen[path] = await remote.write(path, toLines(ev), files.get(path), `学習記録 ${ev.at(-1).d}`); sent[path] = ev.length; put += 1;
  }
  if (put) for (const [path, text] of summaries()) await remote.write(path, text, files.get(path), '成績のまとめを更新').catch(e => { if (e.status !== 409 && e.status !== 422) throw e; }); // 他端末が先に更新した場合は次回に任せる
  return { got, put };
}
