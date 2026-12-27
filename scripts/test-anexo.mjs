// O anexo da página de entrada: o que é aceito, o texto do Word/PowerPoint/Excel e a leitura no /api/anexo.
// Sem rede e sem Redis. Roda no `npm test`.
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import Redis from 'ioredis';

const contas = new Map();
Object.assign(Redis.prototype, {
  connect: async () => {}, expire: async () => 1,
  incr: async (k) => { contas.set(k, (contas.get(k) || 0) + 1); return contas.get(k); },
});
process.env.ANTHROPIC_API_KEY = 'chave-inventada';
const { default: rota, blocoDoAnexo } = await import('../api/anexo.js');
const { textoDoOffice, recusa } = await import('../leitor-anexo.js');
let n = 0;
const teste = async (nome, f) => { await f(); n++; console.log('ok', nome); };

/** Um zip de verdade, com as entradas comprimidas ou não. */
function zip(entradas, comprimir = true) {
  const corpo = [], indice = []; let pos = 0;
  for (const [nome, texto] of entradas) {
    const nm = Buffer.from(nome), cru = Buffer.from(texto), d = comprimir ? deflateRawSync(cru) : cru, metodo = comprimir ? 8 : 0;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(metodo, 8); l.writeUInt32LE(d.length, 18); l.writeUInt32LE(cru.length, 22); l.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(metodo, 10); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(cru.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(pos, 42);
    corpo.push(l, nm, d); indice.push(c, nm); pos += 30 + nm.length + d.length;
  }
  const dir = Buffer.concat(indice), fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(entradas.length, 8); fim.writeUInt16LE(entradas.length, 10); fim.writeUInt32LE(dir.length, 12); fim.writeUInt32LE(pos, 16);
  return new Uint8Array(Buffer.concat([...corpo, dir, fim])).buffer;
}

await teste('Word: parágrafos em linhas, sem marcação', async () => {
  for (const comprimir of [true, false]) {
    const t = await textoDoOffice(zip([['word/styles.xml', 'estilo'], ['word/document.xml', '<w:p><w:t>Convenção</w:t><w:t> P&amp;D</w:t></w:p><w:p><w:t>300 pessoas</w:t></w:p>']], comprimir), 'docx');
    assert.equal(t, 'Convenção P&D\n300 pessoas');
  }
});
await teste('PowerPoint: slides na ordem', async () => {
  const s = (i) => [`ppt/slides/slide${i}.xml`, `<a:p><a:t>Slide ${i}</a:t></a:p>`];
  assert.equal(await textoDoOffice(zip([s(10), s(2), s(1), ['ppt/slides/_rels/slide1.xml.rels', 'x']]), 'pptx'), 'Slide 1\nSlide 2\nSlide 10');
});
await teste('Excel: textos e números', async () => {
  const t = await textoDoOffice(zip([['xl/sharedStrings.xml', '<si><t>Público</t></si>'], ['xl/worksheets/sheet1.xml', '<row><c><v>300</v></c><c><v>2</v></c></row>']]), 'xlsx');
  assert.equal(t, 'Público\n300 2');
});
await teste('arquivo que não é zip dá erro', () => assert.rejects(textoDoOffice(new ArrayBuffer(100), 'docx')));
await teste('o que a página recusa antes de enviar', () => {
  assert.equal(recusa({ name: 'Briefing.PDF', size: 1000 }), '');
  assert.match(recusa({ name: 'briefing.doc', size: 1000 }), /Não consigo ler/);
  assert.match(recusa({ name: 'a.pdf', size: 4 * 1024 * 1024 }), /3 MB/);
  assert.match(recusa({ name: 'a.pptx', size: 21 * 1024 * 1024 }), /20 MB/);
});
await teste('o que o servidor aceita', () => {
  assert.equal(blocoDoAnexo({ tipo: 'application/pdf', base64: 'QUJD' }).type, 'document');
  assert.equal(blocoDoAnexo({ tipo: 'image/jpeg', base64: 'QUJD' }).type, 'image');
  assert.equal(blocoDoAnexo({ tipo: 'text/html', base64: 'QUJD' }), null);
  assert.equal(blocoDoAnexo({ tipo: 'application/pdf', base64: 'A'.repeat(4_200_001) }), null);
  assert.equal(blocoDoAnexo({ texto: '  ' }), null);
  assert.equal(blocoDoAnexo(undefined), null);
});

let resposta = 'Convenção de vendas para 300 pessoas.', pedidos = [];
globalThis.fetch = async (url, o) => {
  pedidos.push([String(url), JSON.parse(o.body)]);
  if (resposta === null) return new Response('{"type":"error","error":{"type":"api_error","message":"fora"}}', { status: 500, headers: { 'content-type': 'application/json' } });
  return new Response(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', content: [{ type: 'text', text: resposta }], usage: {} }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const chamar = async (body, method = 'POST') => {
  const r = { setHeader() {}, status(c) { this.codigo = c; return this; }, json(j) { this.corpo = j; return this; }, end() {} };
  await rota({ method, body, headers: { 'x-forwarded-for': '10.0.0.1' } }, r);
  return [r.codigo, r.corpo];
};
await teste('lê, e diz quando não há evento no arquivo', async () => {
  assert.deepEqual(await chamar({ texto: 'briefing' }), [200, { ok: true, texto: 'Convenção de vendas para 300 pessoas.' }]);
  assert.match(pedidos[0][0], /^https:\/\/api\.anthropic\.com\/v1\/messages/);
  resposta = 'VAZIO';
  assert.deepEqual(await chamar({ texto: 'nota fiscal' }), [200, { ok: false, erro: 'sem-evento' }]);
});
await teste('IA fora do ar, arquivo inválido e método errado', async () => {
  resposta = null;
  assert.deepEqual(await chamar({ texto: 'x' }), [502, { ok: false, erro: 'leitura' }]);
  assert.equal((await chamar({ tipo: 'text/html', base64: 'QUJD' }))[0], 400);
  assert.equal((await chamar({}, 'GET'))[0], 405);
});
await teste('para no limite por hora sem chamar a IA', async () => {
  resposta = 'Evento.';
  while ((await chamar({ texto: 'x' }))[0] !== 429) assert.ok(pedidos.length < 40);
  assert.equal(pedidos.length, 20);
});
console.log(`${n} testes do anexo passaram`);
process.exit(0);
