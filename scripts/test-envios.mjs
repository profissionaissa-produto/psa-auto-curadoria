// Os envios com e sem AC_PELO_CRM: quem manda cada e-mail, e que nenhum sai duas vezes.
// Sem rede e sem Redis: os dois são dublês. Roda no `npm test`.
import assert from 'node:assert/strict';
import Redis from 'ioredis';

const banco = new Map(), hashes = new Map();
const h = (k) => hashes.get(k) || hashes.set(k, new Map()).get(k);
Object.assign(Redis.prototype, {
  connect: async () => {},
  get: async (k) => banco.get(k) ?? null,
  mget: async (ks) => ks.map((k) => banco.get(k) ?? null),
  set: async (k, v, ...o) => (o.includes('NX') && banco.has(k) ? null : (banco.set(k, String(v)), 'OK')),
  del: async (k) => Number(banco.delete(k)), sadd: async (k, v) => { const novo = !h(k).has(v); h(k).set(v, 1); return Number(novo); },
  incr: async (k) => { const n = Number(banco.get(k) || 0) + 1; banco.set(k, String(n)); return n; },
  expire: async () => 1, ttl: async () => 100,
  scan: async (c, m, padrao) => ['0', [...banco.keys()].filter((k) => k.startsWith(padrao.replace(/\*$/, '')))],
  hget: async (k, c) => h(k).get(c) ?? null,
  hgetall: async (k) => Object.fromEntries(h(k)),
  hset: async (k, c, v) => (h(k).set(c, String(v)), 1),
  hdel: async (k, c) => Number(h(k).delete(c)),
  lpush: async (k, v) => { banco.set(`lista:${k}`, (banco.get(`lista:${k}`) || '') + v); return 1; },
  ltrim: async () => 'OK', lrange: async () => [],
});
process.env.CRM_KEY = 'chave-do-crm';
process.env.HUBSPOT_TOKEN = 'token-do-hubspot';
process.env.DIST_SECRET = 'segredo';
process.env.DIST_URL = 'https://sal.exemplo.com/api/dist-recomenda';
process.env.CRON_SECRET = 'cron';
const { enviarLinkPorEmail, enviarCodigoWhats } = await import('../api/_auth.js');
const { avisarDonoDaEmpresa } = await import('../api/_eventos.js');
const { default: rota } = await import('../api/disponibilidade-aviso.js');
const { default: equipe } = await import('../api/whats.js');
const { avisarIndicados, avisosIndicacao, reenviarAvisosAdiados } = await import('../api/_aviso-indicacao.js');

let pedidos = [], responder = () => ({}), salNoAr = true;
globalThis.fetch = async (url, o = {}) => {
  const p = { url: String(url), metodo: o.method || 'GET', chave: o.headers?.Authorization, corpo: o.body ? JSON.parse(o.body) : undefined };
  pedidos.push(p);
  if (p.url.endsWith('/api/auto-curadoria/email')) return new Response('{}', { status: salNoAr ? 200 : 502 });
  return new Response(JSON.stringify(responder(p) || {}), { status: 200 });
};
const emails = () => pedidos.filter((p) => p.url === 'https://sal.exemplo.com/api/auto-curadoria/email').map((p) => p.corpo);
const gravou = (prop) => pedidos.some((p) => p.corpo?.properties && prop in p.corpo.properties);
const rodar = async (cabecalho = { authorization: 'Bearer cron' }) => {
  const r = { codigo: 0, corpo: null };
  const res = { setHeader() {}, status(c) { r.codigo = c; return this; }, json(j) { r.corpo = j; return this; }, end() { return this; } };
  await rota({ method: 'GET', query: { cron: 'respostas' }, headers: cabecalho }, res);
  return r;
};
let ok = 0;
const t = async (nome, ligado, fn) => {
  pedidos = []; responder = () => ({}); salNoAr = true; banco.clear(); hashes.clear();
  if (ligado) process.env.AC_PELO_CRM = '1'; else delete process.env.AC_PELO_CRM;
  try { await fn(); ok++; } catch (e) { console.error('FALHOU:', nome, '\n ', e.message); process.exitCode = 1; }
};
const convite = { email: 'ciclano@exemplo.com', nome: 'Ciclano Exemplo', url: 'https://lps.profissionaissa.com/x?acesso=1', tipo: 'convite', celular: '+5511900000000' };

await t('desligada, o convite segue pelo contato do HubSpot', false, async () => {
  responder = (p) => (p.url.endsWith('/search') ? { results: [{ id: '7' }] } : {});
  assert.deepEqual(await enviarLinkPorEmail(convite), { enviado: true, contatoId: '7' });
  assert.ok(gravou('auto_curadoria_link'));
  assert.equal(emails().length, 0);
});

await t('ligada, o convite sai pelo SAL e o link não vai para o contato', true, async () => {
  responder = (p) => (p.url.endsWith('/search') ? { results: [{ id: '7' }] } : {});
  assert.deepEqual(await enviarLinkPorEmail(convite), { enviado: true, contatoId: '7' });
  assert.deepEqual(emails(), [{ tipo: 'convite', para: convite.email, nome: convite.nome, link: convite.url }]);
  assert.ok(gravou('mobilephone') && !gravou('auto_curadoria_link'));
});

await t('ligada, com o CRM fora o acesso ainda chega; com o SAL fora, quem chamou fica sabendo', true, async () => {
  responder = (p) => { if (p.url.includes('/crm/v3/')) throw new Error('CRM fora'); };
  assert.deepEqual(await enviarCodigoWhats(convite.email, '', '123456'), { enviado: true });
  assert.equal(emails()[0].codigo, '123456');
  salNoAr = false;
  assert.deepEqual(await enviarLinkPorEmail(convite), { enviado: false });
});

await t('ligada, o aviso ao proprietário é um e-mail e o negócio não é tocado', true, async () => {
  h('ac:painel:donos').set('123', 'fulano.exemplo@profissionaissa.com');
  assert.equal(await avisarDonoDaEmpresa({ dealId: '123', empresa: 'Empresa Exemplo', titulo: 'Voltou a acessar' }), true);
  assert.equal(emails()[0].para, 'fulano.exemplo@profissionaissa.com');
  assert.equal(emails()[0].tipo, 'aviso_proprietario');
  assert.ok(!gravou('ac_aviso_em'));
});

const comResposta = () => {
  banco.set('autocuradoria:deal:123', 'c1');
  banco.set('autocuradoria:c1', JSON.stringify({ usuario: { email: convite.email, nome: 'Ciclano' }, briefing: { empresa: 'Empresa Exemplo' }, hubspot: { negocioId: '123' },
    disponibilidade: { palestrantes: ['Fulano Exemplo'] }, resultado: { indicacoes: [{ nome: 'Fulano Exemplo', id_contato: '9', perfil: 'Vendas' }] } }));
  const props = { respostas_disponibilidade: JSON.stringify({ 9: { d: 'disponivel', o: 'Chego na véspera' } }), hubspot_owner_id: '' };
  responder = (p) => (p.url.endsWith('/deals/batch/read') ? { results: [{ id: '123', properties: props }] }
    : p.url.endsWith('/deals/search') ? { results: [] } : p.url.includes('/deals/123') ? { id: '123', properties: props } : {});
};
await t('a rotina avisa o cliente uma vez só por resposta', true, async () => {
  comResposta();
  assert.deepEqual((await rodar()).corpo, { ok: true, respostas: 1, boasVindas: 0 });
  assert.equal(emails().length, 1);
  assert.equal(emails()[0].palestrante, 'Fulano Exemplo');
  assert.equal(emails()[0].resposta, 'Disponível na data do seu evento');
  assert.equal((await rodar()).corpo.respostas, 0);
  assert.equal(emails().length, 1);
});

await t('se o e-mail ao cliente falha, a equipe fica sabendo e nada se repete', true, async () => {
  comResposta(); salNoAr = false;
  await rodar(); await rodar();
  assert.match(banco.get('lista:ac:painel:eventos'), /e-mail ao cliente NÃO saiu/);
  assert.equal(emails().filter((e) => e.tipo === 'disponibilidade').length, 1);
});

await t('a compra paga recebe a boas-vindas sem o HubSpot chamar, e uma vez só', true, async () => {
  const pago = { pipeline: '928503985', dealstage: '1423408703', dealname: 'Essencial' };
  responder = (p) => (p.url.endsWith('/deals/search') ? { results: [{ id: '55', properties: pago }] }
    : p.url.includes('/deals/55/associations/contacts') ? { results: [{ toObjectId: '7' }] }
      : p.url.includes('/deals/55/associations/companies') ? { results: [] }
        : p.url.includes('/deals/55') ? { id: '55', properties: pago }
          : p.url.includes('/contacts/7') ? { id: '7', properties: { email: convite.email, firstname: 'Ciclano', cpf: '529.982.247-25' } }
            : p.url.endsWith('/search') ? { results: [{ id: '7' }] } : {});
  await rodar(); await rodar();
  assert.deepEqual(emails().map((e) => [e.tipo, e.para]), [['boas_vindas_essencial', convite.email]]);
});

await t('a rotina exige o segredo e, desligada, não faz nada', false, async () => {
  assert.equal((await rodar({})).codigo, 401);
  assert.deepEqual((await rodar()).corpo, { ok: true, desligada: true });
  assert.equal(pedidos.length, 0);
});

const { dispararDisponibilidade } = await import('../api/_lib.js');
const indicacoes = [{ nome: 'Fulano Exemplo', id_contato: '11' }, { nome: 'Beltrano Exemplo' }];
const briefing = { empresa: 'Empresa Exemplo', data: '2027-03-10', cidade: 'Curitiba', local: 'PR', produto: 'essencial' };

await t('a consulta de agenda vai ao CRM numa chamada, sem ligar o gatilho do HubSpot', true, async () => {
  responder = () => ({ ok: true, enviados: [], jaConsultados: [], naoEnviados: [{ nome: 'Fulano Exemplo', motivo: 'desligado' }], falhas: [{ nome: 'Beltrano Exemplo', motivo: 'sem cadastro' }] });
  const r = await dispararDisponibilidade('99', indicacoes, briefing, '');
  assert.equal(pedidos.length, 1);
  assert.match(pedidos[0].url, /\/api\/v1\/autocuradoria\/consultas$/);
  assert.equal(pedidos[0].chave, 'Bearer chave-do-crm');
  const { evento, palestrantes, negocioId } = pedidos[0].corpo;
  assert.deepEqual([negocioId, evento.pesq_cliente, evento.pesq_data, evento.pesq_local], ['99', 'Empresa Exemplo', '10/03/2027', 'Curitiba/PR']);
  assert.deepEqual(palestrantes, [{ contatoId: '11', nome: 'Fulano Exemplo' }, { contatoId: '', nome: 'Beltrano Exemplo' }]);
  assert.deepEqual([r.disparados, r.naoEnviados, r.falhas], [[], ['Fulano Exemplo (desligado)'], ['Beltrano Exemplo (sem cadastro)']]);
});

await t('sem resposta do CRM, todos os nomes viram falha na nota, sem derrubar o pedido', true, async () => {
  responder = () => ({ message: 'fora do ar' });
  const r = await dispararDisponibilidade('99', indicacoes, briefing, '');
  assert.deepEqual(r.falhas, ['Fulano Exemplo', 'Beltrano Exemplo']);
});

await t('desligada, a consulta segue pelo gatilho do HubSpot', false, async () => {
  responder = (p) => (p.url.includes('/contacts/11') ? { properties: { phone: '11900000000' } } : { properties: {} });
  const r = await dispararDisponibilidade('99', indicacoes, briefing, '');
  assert.deepEqual([r.disparados, r.semContato], [['Fulano Exemplo'], ['Beltrano Exemplo']]);
  assert.ok(gravou('pesq_disparar'));
});

const pedirEquipe = async (origem, corpo) => {
  const res = { setHeader() {}, status(s) { this.codigo = s; return this; }, json(j) { this.corpo = j; return this; }, end() { return this; } };
  await equipe({ method: 'POST', headers: { origin: origem, host: 'entrada.exemplo.com' }, body: corpo }, res);
  return res;
};
const pessoa = { firstname: 'Ciclano', lastname: 'Exemplo', phone: '+5511900000000', email: 'ciclano@exemplo.com', utm_source: 'anuncio' };

await t('o formulário da página de entrada abre o negócio e guarda a origem no contato', true, async () => {
  responder = (p) => (p.url.endsWith('/upsert') ? { results: [{ id: '7' }] } : p.url.endsWith('/deals') ? { id: '88' } : {});
  const r = await pedirEquipe('https://entrada.exemplo.com', pessoa);
  assert.deepEqual([r.codigo, r.corpo], [200, { ok: true, negocio: '88' }]);
  assert.equal(pedidos.find((p) => p.url.endsWith('/upsert')).corpo.inputs[0].properties.utm_source, 'anuncio');
  const { properties, associations } = pedidos.find((p) => p.url.endsWith('/deals')).corpo;
  assert.deepEqual([properties.utm_source, properties.telefone_contratante, associations[0].to.id], ['anuncio', '+5511900000000', '7']);
  assert.equal((await pedirEquipe('https://entrada.exemplo.com', pessoa)).corpo.repetido, true);
});

await t('de outro site o formulário é recusado, e o campo escondido barra o robô', true, async () => {
  assert.equal((await pedirEquipe('https://outro.exemplo.com', pessoa)).codigo, 403);
  assert.equal((await pedirEquipe('https://entrada.exemplo.com', { ...pessoa, site: 'http://x' })).codigo, 200);
  assert.equal(pedidos.length, 0);
});

await t('se o negócio não abre, a pessoa fica sabendo e pode tentar de novo', true, async () => {
  responder = (p) => { if (p.url.endsWith('/deals')) throw new Error('fora do ar'); return p.url.endsWith('/upsert') ? { results: [{ id: '7' }] } : {}; };
  assert.equal((await pedirEquipe('https://entrada.exemplo.com', pessoa)).codigo, 500);
  responder = (p) => (p.url.endsWith('/upsert') ? { results: [{ id: '7' }] } : p.url.endsWith('/deals') ? { id: '88' } : {});
  assert.equal((await pedirEquipe('https://entrada.exemplo.com', pessoa)).corpo.negocio, '88');
});

const curadoria = { id: 'cur-1', origem: 'lp-gratis', briefing: { empresa: 'Empresa Exemplo', macroTema: '16. Vendas' }, usuario: { nome: 'Ciclano Exemplo', email: 'ciclano@exemplo.com' } };
const decidir = (op) => avisosIndicacao({ nome: 'Equipe' }, { op, ids: ['cur-1:11'] }, true);
const indicado = [{ nome: 'Fulano Exemplo', id_contato: '11' }];

await t('ligada, o aviso de indicação sai pelo CRM e só então vai para os decididos', true, async () => {
  await avisarIndicados(curadoria, indicado);
  responder = () => ({ ok: true, enviado: true, motivo: null, telefone: '+5511900000000' });
  const r = await decidir('enviar');
  assert.match(pedidos[0].url, /\/api\/v1\/autocuradoria\/avisos$/);
  assert.deepEqual(pedidos[0].corpo, { contatoId: '11', nome: 'Fulano Exemplo', empresa: 'Empresa Exemplo', evento: 'sobre vendas', jaAvisado: false });
  assert.deepEqual([r.res[0].status, r.pendentes.length, pedidos.length], ['enviado', 0, 1]);
});

await t('o aviso que não saiu continua na lista, com o motivo e o texto para o WhatsApp da equipe', true, async () => {
  await avisarIndicados(curadoria, indicado);
  responder = () => ({ ok: true, enviado: false, motivo: 'Desligado.', telefone: '+5511900000000' });
  const r = await decidir('enviar');
  assert.equal(r.res[0].status, 'nao-enviado');
  assert.equal(r.pendentes[0].motivo, 'Desligado.');
  assert.ok(decodeURIComponent(r.pendentes[0].whats).startsWith('https://wa.me/5511900000000?text=Olá Fulano,'));
  responder = () => { throw new Error('fora do ar'); };
  const d = await decidir('avisado');
  assert.equal(pedidos.at(-1).corpo.jaAvisado, true);
  assert.deepEqual([d.res[0].status, d.pendentes.length], ['avisado', 0]);
});

await t('com o CRM fora, o aviso falha e fica na lista', true, async () => {
  await avisarIndicados(curadoria, indicado);
  responder = () => ({ message: 'fora do ar' });
  const r = await decidir('enviar');
  assert.deepEqual([r.res[0].status, r.pendentes.length], ['falhou', 1]);
});

await t('de conta de teste, o aviso vai sem o nome do palestrante', true, async () => {
  await avisarIndicados({ ...curadoria, usuario: { email: 'teste@profissionaissa.com' } }, indicado);
  responder = () => ({ ok: true, enviado: false, motivo: 'Sem telefone.', telefone: '' });
  await decidir('enviar');
  assert.equal(pedidos[0].corpo.nome, '');
  assert.notEqual(pedidos[0].corpo.contatoId, '11');
});

await t('o que esperava o gatilho do HubSpot volta para a lista quando a chave liga', false, async () => {
  await avisarIndicados(curadoria, indicado);
  responder = () => ({ properties: { phone: '11900000000', pesq_disparar: 'true' } });
  assert.equal((await decidir('enviar')).res[0].status, 'fila');
  process.env.AC_PELO_CRM = '1'; pedidos = [];
  await reenviarAvisosAdiados();
  assert.equal(pedidos.length, 0);
  assert.equal((await avisosIndicacao({}, {}, true)).pendentes[0].nome, 'Fulano Exemplo');
});

await t('desligada, o aviso segue pelo gatilho do HubSpot', false, async () => {
  await avisarIndicados(curadoria, indicado);
  responder = () => ({ properties: { phone: '11900000000' } });
  assert.equal((await decidir('enviar')).res[0].status, 'enviado');
  assert.ok(gravou('pesq_disparar'));
});

console.log(`Envios: ${ok} checagens passaram`);
process.exit();
