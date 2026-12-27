// Prepara o anexo da página de entrada para o /api/anexo. Word, PowerPoint e Excel viram texto aqui
// mesmo, e a foto diminui: assim o tamanho do arquivo não esbarra no limite do servidor.
const MAX_PDF = 3 * 1024 * 1024, LADO = 1600;
const PARTES = {
  docx: /^word\/document\.xml$/,
  pptx: /^ppt\/slides\/slide\d+\.xml$/,
  xlsx: /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/,
};
export const ACEITOS = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'docx', 'pptx', 'xlsx', 'csv', 'txt'];
export const extensao = (nome) => (String(nome).split('.').pop() || '').toLowerCase();

const inflar = (dados) => new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();

async function partesDoZip(buffer, quais) {
  const v = new DataView(buffer), achadas = [];
  let fim = buffer.byteLength - 22;
  while (fim >= 0 && v.getUint32(fim, true) !== 0x06054b50) fim--;
  if (fim < 0) throw new Error('zip');
  let p = v.getUint32(fim + 16, true);
  for (let n = v.getUint16(fim + 10, true); n > 0; n--) {
    const tamNome = v.getUint16(p + 28, true), local = v.getUint32(p + 42, true);
    const nome = new TextDecoder().decode(new Uint8Array(buffer, p + 46, tamNome));
    if (quais.test(nome)) {
      const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      const dados = buffer.slice(inicio, inicio + v.getUint32(p + 20, true));
      achadas.push([nome, new TextDecoder().decode(v.getUint16(p + 10, true) ? await inflar(dados) : dados)]);
    }
    p += 46 + tamNome + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return achadas.sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).map((a) => a[1]);
}

export async function textoDoOffice(buffer, ext) {
  const xml = await partesDoZip(buffer, PARTES[ext]);
  return xml.join('\n').replace(/<\/(w:p|a:p|si|row)>/g, '\n').replace(/<\/(w:tc|c)>/g, ' ').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

const base64 = (blob) => new Promise((ok, falha) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, '')); r.onerror = falha;
  r.readAsDataURL(blob);
});

async function fotoMenor(arquivo) {
  const img = await createImageBitmap(arquivo), escala = Math.min(1, LADO / Math.max(img.width, img.height));
  const tela = document.createElement('canvas');
  tela.width = Math.round(img.width * escala); tela.height = Math.round(img.height * escala);
  const c = tela.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, tela.width, tela.height); c.drawImage(img, 0, 0, tela.width, tela.height);
  return new Promise((ok) => tela.toBlob(ok, 'image/jpeg', 0.85));
}

async function corpo(arquivo) {
  const ext = extensao(arquivo.name);
  if (PARTES[ext]) return { texto: await textoDoOffice(await arquivo.arrayBuffer(), ext) };
  if (ext === 'txt' || ext === 'csv') return { texto: await arquivo.text() };
  if (ext === 'pdf') return { tipo: 'application/pdf', base64: await base64(arquivo) };
  return { tipo: 'image/jpeg', base64: await base64(await fotoMenor(arquivo)) };
}

/** Por que este arquivo não entra, ou '' quando entra. */
export function recusa(arquivo) {
  const ext = extensao(arquivo.name);
  if (!ACEITOS.includes(ext)) return 'Não consigo ler “' + arquivo.name + '”. Mande em PDF, Word, PowerPoint, Excel, texto ou imagem.';
  if (ext === 'pdf' && arquivo.size > MAX_PDF) return '“' + arquivo.name + '” tem mais de 3 MB. Mande um PDF menor ou uma foto das páginas principais.';
  return arquivo.size > 20 * 1024 * 1024 ? '“' + arquivo.name + '” tem mais de 20 MB.' : '';
}

/** O que o arquivo conta do evento. Lança um erro com a frase para a pessoa quando não dá para ler. */
export async function lerAnexo(arquivo) {
  let j = {};
  try {
    const r = await fetch('/api/anexo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(await corpo(arquivo)) });
    j = await r.json();
  } catch { /* cai na frase geral */ }
  if (j.ok && j.texto) return j.texto;
  throw new Error(j.erro === 'sem-evento' ? 'Não achei um evento em “' + arquivo.name + '”. Tire o arquivo e me conte por texto ou áudio.'
    : 'Não consegui ler “' + arquivo.name + '”. Tente de novo, ou tire o arquivo e siga por texto ou áudio.');
}
