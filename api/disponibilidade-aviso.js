import { redis, chave, chaveDeal, hs, lerCorpo, cors, respostasDisponibilidade, idsDasRespostas, peloCrm, emailPeloSAL } from './_lib.js';
import { boasVindasPendentes } from './_auth.js';
import { registrarEvento } from './_eventos.js';
import { avisarRespostaNoWhats } from './_wa-avisos.js';

// Aviso por e-mail quando um palestrante responde a disponibilidade.
//
// Gatilho: workflow de NEGÓCIO no HubSpot ("respostas_disponibilidade" mudou) chama esta rota
// com o id do negócio. A rota não confia no corpo: só usa o id do negócio, relê tudo do
// HubSpot e do Redis e avisa apenas respostas que ainda não foram avisadas (idempotente).
// Assim, chamar de novo (ou alguém de fora chamar) nunca gera e-mail repetido nem falso.
//
// O e-mail sai do HubSpot, no mesmo padrão do convite: a rota grava no CONTATO de quem criou
// a curadoria o resumo + o link e carimba `auto_curadoria_disp_aviso`; um workflow de contato
// (gatilho: essa propriedade mudou, reinscrição ligada) manda o e-mail.
const APP_URL = process.env.APP_URL || 'https://lps.profissionaissa.com/auto-curadoria-briefing';
const TTL = 60 * 60 * 24 * 90;

// Com AC_PELO_CRM não há workflow chamando: a rotina da Vercel (?cron=respostas) procura as respostas novas
// e as compras pagas, e o e-mail sai pelo SAL.
const K_VISTAS = 'ac:disp:vistas';   // negócio -> a última resposta já tratada

// usa o cachê bruto: mudar a forma de mostrar o valor não pode reenviar e-mail antigo
const assinatura = (r) => `${r.disponivel}|${r.valorBruto ?? r.valor}|${r.obs}`;
const linha = (nome, r) => {
  const st = r.disponivel === true ? 'disponível' : r.disponivel === false ? 'indisponível' : 'respondeu';
  return `${nome}: ${st}${r.disponivel !== false && r.valor ? `, ${r.valor}` : ''}`;
};

export async function avisarRespostas(dealId) {
  const id = await redis().get(chaveDeal(dealId));
  if (!id) return { ok: true, ignorado: 'negócio sem curadoria' };
  const bruto = await redis().get(chave(id));
  if (!bruto) return { ok: true, ignorado: 'curadoria expirada' };
  const reg = JSON.parse(bruto);
  const pedidos = reg.disponibilidade?.palestrantes || [];
  if (!pedidos.length) return { ok: true, ignorado: 'sem pedido de disponibilidade' };

  const respostas = await respostasDisponibilidade(dealId);
  const idPorNome = await idsDasRespostas(respostas, (reg.resultado?.indicacoes || []).filter((i) => pedidos.includes(i.nome)));

  const avisados = reg.dispAvisados || {};
  const novas = [];
  for (const nome of pedidos) {
    const r = respostas[idPorNome[nome]];
    if (!r) continue;
    const a = assinatura(r);
    if (avisados[nome] === a) continue;
    novas.push({ nome, r, a });
  }
  if (!novas.length) return { ok: true, novas: 0 };
  const email = String(reg.usuario?.email || reg.briefing?.email || '').trim().toLowerCase();
  const dados = dadosDoEmail(reg, id, pedidos, respostas, idPorNome, novas);
  // sem o HubSpot o e-mail vai primeiro: se ele falhar, o aviso interno diz, e alguém fala com o cliente
  let falta = '';
  if (peloCrm()) {
    const { palestrante, perfil, porque, resposta, valor, obs, link, andamento } = dados;
    const foi = !!email && await emailPeloSAL({ tipo: 'disponibilidade', para: email, nome: String(reg.usuario?.nome || reg.briefing?.nome || '').trim().slice(0, 300),
      palestrante, perfil, porque, resposta, valor, obs: obs.slice(0, 2000), link, andamento: andamento.slice(0, 2000) });
    if (!foi) falta = 'O e-mail ao cliente NÃO saiu: avise por outro canal.\n';
  }
  // proprietário da empresa (painel + e-mail interno); antes do e-mail ao cliente, que pode faltar
  // curadoria montada pelo WhatsApp: a resposta chega lá também (nunca lança; o e-mail segue igual)
  await avisarRespostaNoWhats(id, novas);
  await registrarEvento('disp_retorno', { ...reg, id }, { palestrantes: novas.map((n) => n.nome), resumo: novas.map((n) => linha(n.nome, n.r)).join(' · '), detalhe: falta + novas.map((n) => linha(n.nome, n.r) + (n.r.valorBruto ? ` (cachê pedido ${n.r.valorBruto})` : '') + (n.r.obs ? `. Obs.: ${n.r.obs}` : '')).join('\n') });

  if (peloCrm()) {
    await marcarAvisadas(id, novas);
    return { ok: !falta, novas: novas.length };
  }
  if (!email) return { ok: false, erro: 'curadoria sem e-mail do autor' };

  const busca = await hs('/crm/v3/objects/contacts/search', 'POST', {
    filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }],
    properties: ['email'], limit: 1,
  });
  let contatoId = busca.results?.[0]?.id;
  if (!contatoId) {
    const [first, ...rest] = String(reg.usuario?.nome || reg.briefing?.nome || '').trim().split(/\s+/);
    const c = await hs('/crm/v3/objects/contacts', 'POST', {
      properties: { email, ...(first ? { firstname: first } : {}), ...(rest.length ? { lastname: rest.join(' ') } : {}) },
    });
    contatoId = c.id;
  }

  await hs(`/crm/v3/objects/contacts/${contatoId}`, 'PATCH', {
    properties: {
      auto_curadoria_disp_palestrante: dados.palestrante,
      auto_curadoria_disp_perfil: dados.perfil,
      auto_curadoria_disp_porque: dados.porque,
      auto_curadoria_disp_resposta: dados.resposta,
      auto_curadoria_disp_valor: dados.valor,
      auto_curadoria_disp_obs: dados.obs,
      auto_curadoria_disp_resumo: novas.map((n) => linha(n.nome, n.r)).join(' · '),
      auto_curadoria_disp_link: dados.link,
      auto_curadoria_disp_status: dados.andamento,
      auto_curadoria_disp_aviso: new Date().toISOString(),
    },
  });

  for (const n of novas) avisados[n.nome] = n.a;
  reg.dispAvisados = avisados;
  await redis().set(chave(id), JSON.stringify(reg), 'EX', TTL);
  return { ok: true, novas: novas.length, para: email };
}

// O e-mail apresenta UM palestrante (o primeiro novo); se vierem mais de uma vez, os outros entram no
// andamento ("também responderam ...") e todos ficam no resumo.
function dadosDoEmail(reg, id, pedidos, respostas, idPorNome, novas) {
  const total = pedidos.length;
  const respondidas = pedidos.filter((n) => respostas[idPorNome[n]]).length;
  const p = novas[0];
  const ind = (reg.resultado?.indicacoes || []).find((i) => i.nome === p.nome) || {};
  const outros = novas.slice(1).map((n) => linha(n.nome, n.r));
  const andamento = `${respondidas} de ${total} palestrante${total === 1 ? '' : 's'} solicitado${total === 1 ? '' : 's'} já ${respondidas === 1 ? 'respondeu' : 'responderam'}.`;
  return {
    palestrante: p.nome,
    perfil: String(ind.perfil || '').slice(0, 300),
    porque: String((ind.porque || [])[0] || '').slice(0, 600),
    resposta: p.r.disponivel === true ? 'Disponível na data do seu evento'
      : p.r.disponivel === false ? 'Indisponível na data do seu evento' : 'Respondeu sobre a data do seu evento',
    valor: p.r.disponivel === false ? 'Não se aplica' : (p.r.valor || 'A confirmar com a PSA'),
    obs: p.r.obs || 'Sem observações.',
    link: `${APP_URL}?id=${id}`,
    andamento: outros.length ? `Também responderam: ${outros.join(' · ')}. ${andamento}` : andamento,
  };
}

// relê antes de gravar: o cliente pode ter mexido na curadoria enquanto os avisos saíam
async function marcarAvisadas(id, novas) {
  const atual = JSON.parse((await redis().get(chave(id))) || 'null');
  if (!atual) return;
  atual.dispAvisados = { ...(atual.dispAvisados || {}), ...Object.fromEntries(novas.map((n) => [n.nome, n.a])) };
  await redis().set(chave(id), JSON.stringify(atual), 'EX', TTL);
}

// Os negócios com pedido de disponibilidade cuja resposta mudou desde a última volta.
export async function respostasNovas() {
  const r = redis();
  const prefixo = chaveDeal('');
  const chaves = new Set(); let cursor = '0';
  do { const [c, ks] = await r.scan(cursor, 'MATCH', `${prefixo}*`, 'COUNT', 1000); cursor = c; for (const k of ks) chaves.add(k); } while (cursor !== '0');
  if (!chaves.size) return [];
  const deals = [...chaves].map((k) => k.slice(prefixo.length));
  const ids = await r.mget([...chaves]);
  const regs = await r.mget(ids.map((id) => chave(id || '-')));
  const comPedido = deals.filter((d, i) => { try { return /^\d+$/.test(d) && !!JSON.parse(regs[i] || '{}').disponibilidade?.palestrantes?.length; } catch (e) { return false; } });
  const vistas = (await r.hgetall(K_VISTAS)) || {};
  const novas = [];
  for (let i = 0; i < comPedido.length; i += 100) {
    const lote = await hs('/crm/v3/objects/deals/batch/read', 'POST', { inputs: comPedido.slice(i, i + 100).map((id) => ({ id })), properties: ['respostas_disponibilidade'] });
    for (const d of lote.results || []) {
      const resposta = String(d.properties?.respostas_disponibilidade || '').trim();
      if (resposta && vistas[d.id] !== resposta) novas.push({ dealId: String(d.id), resposta });
    }
  }
  return novas;
}

async function rotina() {
  if (!peloCrm()) return { ok: true, desligada: true };
  // uma volta por vez: a anterior pode ainda estar mandando
  if (!(await redis().set('ac:disp:rotina', '1', 'EX', 280, 'NX'))) return { ok: true, ocupada: true };
  const feito = { ok: true, respostas: 0, boasVindas: 0 };
  try {
    try {
      for (const { dealId, resposta } of await respostasNovas()) {
        try { await avisarRespostas(dealId); await redis().hset(K_VISTAS, dealId, resposta); feito.respostas++; }
        catch (e) { feito.ok = false; console.error('AVISO_DISP_FALHOU', dealId, e.message); }
      }
    } catch (e) { feito.ok = false; console.error('AVISO_DISP_ROTINA', e.message); }
    try { feito.boasVindas = (await boasVindasPendentes()).length; }
    catch (e) { feito.ok = false; console.error('BOAS_VINDAS_ROTINA', e.message); }
  } finally { await redis().del('ac:disp:rotina'); }
  return feito;
}

export default async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method === 'GET' && req.query?.cron === 'respostas') {
    const seg = process.env.CRON_SECRET;
    const ok = seg ? req.headers.authorization === `Bearer ${seg}` : /vercel-cron/i.test(req.headers['user-agent'] || '');
    if (!ok) return res.status(401).json({ ok: false });
    return res.status(200).json(await rotina());
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, erro: 'use POST' });
  const b = await lerCorpo(req);
  const dealId = String(b.objectId || b.dealId || b.hs_object_id || req.query.dealId || '').replace(/\D/g, '');
  if (!dealId) return res.status(400).json({ ok: false, erro: 'informe o id do negócio' });
  try {
    return res.status(200).json(await avisarRespostas(dealId));
  } catch (e) {
    console.error('AVISO_DISP_FALHOU', dealId, e.message);
    return res.status(500).json({ ok: false, erro: 'falhou' });
  }
}
