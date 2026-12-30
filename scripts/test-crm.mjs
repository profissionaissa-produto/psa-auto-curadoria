// A chave AC_PELO_CRM: para onde vão as chamadas e o que muda quando o registro só existe no CRM.
// Sem rede e sem Redis: o fetch é um dublê. Roda no `npm test`.
import assert from 'node:assert/strict';

process.env.CRM_KEY = 'chave-do-crm';
process.env.HUBSPOT_TOKEN = 'token-do-hubspot';
process.env.N8N_WEBHOOK_CURADORIA = 'https://exemplo.com/curadoria';
const { default: Redis } = await import('ioredis');
let guardado = {}, idasAoRedis = 0;
Object.assign(Redis.prototype, {
  connect: async () => {},
  get: async (k) => { idasAoRedis++; return guardado[k] ?? null; },
  mget: async (...ks) => { idasAoRedis++; return ks.flat().map((k) => guardado[k] ?? null); },
  set: async () => 'OK',
});
const { hs, nota, notaQueInicia, criarItensDeLinha, linkDoNegocio, listarCuradorias, chave, chaveDeal } = await import('../api/_lib.js');

let pedidos = [], recusados = [], responder = () => ({});
globalThis.fetch = async (url, opcoes = {}) => {
  const p = { url: String(url), metodo: opcoes.method, chave: opcoes.headers?.Authorization, corpo: opcoes.body ? JSON.parse(opcoes.body) : undefined };
  pedidos.push(p);
  return new Response(JSON.stringify(responder(p)), { status: recusados.includes(p.chave) ? 401 : 200 });
};
let ok = 0;
const t = async (nome, ligado, fn) => {
  pedidos = []; recusados = []; responder = () => ({});
  if (ligado) process.env.AC_PELO_CRM = '1'; else delete process.env.AC_PELO_CRM;
  try { await fn(); ok++; } catch (e) { console.error('FALHOU:', nome, '\n ', e.message); process.exitCode = 1; }
};

await t('desligada, tudo segue no HubSpot com o token de quem chamou', false, async () => {
  await hs('/crm/v3/owners/', 'GET', undefined, 'token-extra');
  assert.equal(pedidos[0].url, 'https://api.hubapi.com/crm/v3/owners/');
  assert.equal(pedidos[0].chave, 'Bearer token-extra');
});

await t('o token guardado que foi recusado dá lugar ao da Vercel', false, async () => {
  recusados = ['Bearer token-velho'];
  await hs('/crm/v3/owners/', 'GET', undefined, 'token-velho');
  assert.deepEqual(pedidos.map((p) => p.chave), ['Bearer token-velho', 'Bearer token-do-hubspot']);
});

await t('se o da Vercel também é recusado, o erro aparece sem insistir', false, async () => {
  recusados = ['Bearer token-velho', 'Bearer token-do-hubspot'];
  await assert.rejects(hs('/crm/v3/owners/', 'GET', undefined, 'token-velho'), /401/);
  assert.equal(pedidos.length, 2);
});

await t('no CRM, uma recusa nunca leva o token do HubSpot', true, async () => {
  recusados = ['Bearer chave-do-crm'];
  await assert.rejects(hs('/crm/v3/owners/', 'GET'), /401/);
  assert.equal(pedidos.length, 1);
});

await t('ligada, vai para o CRM e nenhum token do HubSpot sai daqui', true, async () => {
  await hs('/crm/v3/owners/', 'GET', undefined, 'token-extra');
  assert.equal(pedidos[0].url, 'https://crm.profissionaissa.com.br/api/v1/ponte/crm/v3/owners/');
  assert.equal(pedidos[0].chave, 'Bearer chave-do-crm');
});

await t('ligada sem a chave do CRM, falha com o motivo e não chama ninguém', true, async () => {
  delete process.env.CRM_KEY;
  try { await assert.rejects(hs('/crm/v3/owners/', 'GET'), /401.*CRM_KEY/); }
  finally { process.env.CRM_KEY = 'chave-do-crm'; }
  assert.equal(pedidos.length, 0);
});

await t('a nota já nasce ligada ao negócio', true, async () => {
  responder = () => ({ id: '55' });
  assert.equal(await nota('123', 'linha 1\nlinha 2'), '55');
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].corpo.properties.hs_note_body, 'linha 1<br>linha 2');
  assert.deepEqual(pedidos[0].corpo.associations, [{ to: { id: '123' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 214 }] }]);
});

await t('a nota do briefing só no CRM inicia a curadoria; a do HubSpot não, para não rodar duas vezes', true, async () => {
  const automacoes = () => pedidos.filter((p) => p.url === 'https://exemplo.com/curadoria');
  responder = () => ({ id: '55' });
  await notaQueInicia('123', 'briefing');
  assert.equal(automacoes().length, 0);
  responder = () => ({ id: 'nota.deals.1798000000000001.x' });
  await notaQueInicia('1798000000000001', 'briefing');
  assert.deepEqual(automacoes().map((p) => p.corpo), [{ hs_object_id: '1798000000000001' }]);
});

await t('o palestrante com produto entra uma vez só no negócio', true, async () => {
  responder = (p) => p.url.includes('/associations/line_items') ? { results: [] }
    : p.url.endsWith('/products/search') ? { total: 1, results: [{ id: 'p1' }] } : { id: 'i1' };
  const r = await criarItensDeLinha('123', ['Fulano Exemplo', 'Fulano Exemplo']);
  assert.deepEqual(r, { vinculados: ['Fulano Exemplo', 'Fulano Exemplo'], semProduto: [], ids: ['i1'] });
  const criados = pedidos.filter((p) => p.url.endsWith('/objects/line_items'));
  assert.deepEqual(criados.map((p) => p.corpo.properties), [{ hs_product_id: 'p1', quantity: '1' }]);
});

await t('o link do negócio segue o lugar onde ele mora', false, async () => {
  assert.match(linkDoNegocio('1798000000000001'), /^https:\/\/crm\.profissionaissa\.com\.br\/#negocio\/1798000000000001$/);
  assert.match(linkDoNegocio('90000000001'), /^https:\/\/crm\.profissionaissa\.com\.br\/#negocio\/90000000001$/);
  assert.match(linkDoNegocio('69018072690'), /^https:\/\/app\.hubspot\.com\//);
});

await t('com a chave ligada, o negócio importado também abre no CRM', true, async () => {
  assert.match(linkDoNegocio('69018072690'), /^https:\/\/crm\.profissionaissa\.com\.br\/#negocio\/69018072690$/);
});

await t('a lista de curadorias não vai ao Redis uma vez por curadoria', true, async () => {
  const negocios = Array.from({ length: 40 }, (_, i) => ({ id: String(100 + i), properties: {} }));
  guardado = { 'ac:owners': '{}' };
  negocios.forEach((d, i) => {
    guardado[chaveDeal(d.id)] = `uuid-${i}`;
    guardado[chave(`uuid-${i}`)] = JSON.stringify({ briefing: { empresa: `Empresa Exemplo ${i}` } });
  });
  delete guardado[chaveDeal('101')];            // sem vínculo
  delete guardado[chave('uuid-2')];             // venceu
  guardado[chave('uuid-3')] = '{quebrado';
  guardado[chaveDeal('104')] = 'uuid-0';        // repetida
  responder = (p) => {
    if (p.url.endsWith('/contacts/search')) return { results: [{ id: '1' }] };
    if (p.url.endsWith('/companies/search')) return { results: [] };
    if (p.url.includes('/pipelines/')) return { stages: [{ id: '9', label: 'Curadorias criadas' }] };
    if (p.url.endsWith('/deals/search')) return { results: negocios };
    return { results: [] };
  };
  idasAoRedis = 0;
  const lista = await listarCuradorias('11222333000181');
  assert.equal(lista.length, 36);
  assert.deepEqual(lista.slice(0, 2).map((c) => c.id), ['uuid-0', 'uuid-5']);
  assert.ok(idasAoRedis <= 6, `foram ${idasAoRedis} idas ao Redis`);
});

console.log(`CRM: ${ok} checagens passaram`);
process.exit();
