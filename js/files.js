// 端末内でファイルを読む。Excel(xlsx)・CSV・テキストはここで文字にし、PDFはAIに渡すため base64 にする。
const MAX = 10 * 1024 * 1024;
export async function readSource(file) {
  if (file.size > MAX) throw new Error('ファイルが大きすぎます(10MBまで)。必要なページだけに分けてください');
  const name = file.name.toLowerCase(), buf = new Uint8Array(await file.arrayBuffer());
  if (name.endsWith('.pdf') || file.type === 'application/pdf') return { pdf: base64(buf) };
  if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return { rows: await readXlsx(buf) };
  if (name.endsWith('.xls')) throw new Error('古い形式のExcel(.xls)は読めません。.xlsx か CSV で保存し直してください');
  const text = decode(buf);
  return name.endsWith('.csv') || name.endsWith('.tsv') ? { rows: parseCsv(text, name.endsWith('.tsv') ? '\t' : ',') } : { text };
}
export function base64(b) { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
// 日本語版Excelが書き出すCSVは Shift_JIS のことがある
export function decode(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('shift_jis').decode(b); }
}
export function parseCsv(text, sep = ',') {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else q = false; }
    else if (c === '"' && !cell) q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { rows.push([...row, cell.replace(/\r$/, '')]); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell.replace(/\r$/, '')]);
  return rows;
}

async function inflate(b) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()); }
async function unzip(b, want) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength); let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  const out = new Map(); let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const size = v.getUint32(p + 20, true), ln = v.getUint16(p + 28, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + ln)), at = v.getUint32(p + 42, true);
    if (want.test(name)) { const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), d = b.subarray(s, s + size); out.set(name, new TextDecoder().decode(v.getUint16(p + 10, true) ? await inflate(d) : d)); }
    p += 46 + ln + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}
const unxml = s => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(lt|gt|quot|apos|amp));/gi, (_, h, d, n) => h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }[n.toLowerCase()]);
// ふりがな(rPh)は本文ではないので除く
const texts = x => [...x.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => unxml(m[1])).join('');
export async function readXlsx(b) {
  let f; try { f = await unzip(b, /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/); } catch { throw new Error('Excelファイルを読めません。CSVかテキストで保存し直してください'); }
  const shared = [...(f.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => texts(m[1]));
  const sheets = [...f].filter(([n]) => n.includes('sheet') && n.includes('worksheets')).sort((a, c) => a[0].match(/\d+/)[0] - c[0].match(/\d+/)[0]);
  return sheets.flatMap(([, x]) => [...x.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(r => [...(r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attr, body = '']) => {
    const t = attr.match(/\bt="(\w+)"/)?.[1], val = unxml(body.match(/<v[^>]*>([\s\S]*?)<\/v>/)?.[1] ?? '');
    return t === 's' ? shared[+val] ?? '' : t === 'inlineStr' ? texts(body) : val;
  }))).filter(r => r.some(Boolean));
}
