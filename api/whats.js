// Botão de WhatsApp dinâmico (Renato, 04/12/2026): /api/whats?id=<curadoria> redireciona para o
// WhatsApp da dona do negócio; sem id, reveza entre Katyeli e Maria Eduarda. Ver whatsDaDona.
//
// POST (Renato, 17/12/2026): o formulário "Prefiro falar com a equipe" foi enviado, na LP do HubSpot
// (lps.profissionaissa.com/auto-curadoria) ou na nossa página de entrada (entrada.html). Abre o negócio no Funil de Vendas B2B,
// etapa "Em qualificação", com dono sorteado entre Rafael Teixeira e Vitor Martini, Origem do Lead
// Inbound, Canal de entrada "Autocuradoria - Botão whats" e as UTMs. O resto do SAL (empresa,
// budget, data...) o dono completa na qualificação.
import crypto from 'node:crypto';
import { whatsDaDona, linkWhats, WHATS_PSA_FIXO, hs, redis, analisarPeloSAL,reservarNegocioB2B, gravarNegocioB2B, liberarNegocioB2B, upsertContatoB2B } from './_lib.js';

const ORIGENS_OK = ['https://lps.profissionaissa.com'];
const PIPE_B2B = process.env.PIPE_B2B || 'default';
const STAGE_EM_QUALIFICACAO = process.env.STAGE_EM_QUALIFICACAO || '1517609126';
const DONOS_BOTAO = (process.env.DONOS_BOTAO_WHATS || '80454586,98715090').split(',').map((s) => s.trim()).filter(Boolean); // Rafael Teixeira, Vitor Martini
const WEBMAIL = /@(gmail|hotmail|outlook|live|yahoo|icloud|uol|bol|terra|ig)\./i;
const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const limpa = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

async function negocioDoBotao(req, res) {
  const origem = String(req.headers.origin || '');
  if (ORIGENS_OK.includes(origem)) { res.setHeader('Access-Control-Allow-Origin', origem); res.setHeader('Vary', 'Origin'); }
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'POST'); res.setHeader('Access-Control-Allow-Headers', 'content-type'); return res.status(204).end(); }
  // a página de entrada mora aqui mesmo: vale a origem igual ao endereço da própria chamada
  const daCasa = !!req.headers.host && origem === `https://${req.headers.host}`;
  if (!daCasa && !ORIGENS_OK.includes(origem)) return res.status(403).json({ ok: false });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  if (limpa(b.site)) return res.status(200).json({ ok: true });   // campo escondido: só robô preenche
  const email = limpa(b.email, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, erro: 'email' });
  const nome = limpa(b.firstname, 80), sobrenome = limpa(b.lastname, 80), fone = limpa(b.phone, 30);

  // um negócio por pessoa a cada 3 dias, somando botão e chat (reservarNegocioB2B),
  // e no máximo 10 por IP por hora (o formulário é público)
  const r = redis();
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'sem-ip';
  try {
    const porIp = await r.incr(`ac:botao-whats:ip:${ip}`);
    if (porIp === 1) await r.expire(`ac:botao-whats:ip:${ip}`, 3600);
    if (porIp > 10) return res.status(429).json({ ok: false });
    const reserva = await reservarNegocioB2B(email, 'botao');
    if (!reserva.novo) return res.status(200).json({ ok: true, repetido: true, negocio: reserva.atual?.dealId || null });
  } catch (e) { console.error('BOTAO_WHATS_REDIS', e.message); }

  try {
    // contato: cria ou atualiza pelo e-mail
    const props = {};
    if (nome) props.firstname = nome;
    if (sobrenome) props.lastname = sobrenome;
    if (fone) props.phone = fone;
    // na nossa página não há formulário do HubSpot gravando a origem no contato
    if (daCasa) for (const k of UTMS) { const v = limpa(b[k], 250); if (v) props[k] = v; }
    const contatoId = await upsertContatoB2B(email, props);

    const dono = DONOS_BOTAO[Math.floor(Math.random() * DONOS_BOTAO.length)];
    const pessoa = [nome, sobrenome].filter(Boolean).join(' ') || email;
    const dominio = WEBMAIL.test(email) ? '' : email.split('@')[1];
    const deal = {
      dealname: ['Inbound', dominio, pessoa].filter(Boolean).join(' | '),
      pipeline: PIPE_B2B,
      dealstage: STAGE_EM_QUALIFICACAO,
      hubspot_owner_id: dono,
      origem_do_lead: 'Inbound',
      canal_de_entrada: 'Autocuradoria - Botão whats',
      email_contratante: email,
    };
    if (fone) deal.telefone_contratante = fone;
    for (const k of UTMS) { const v = limpa(b[k], 250); if (v) deal[k] = v; }

    const associations = contatoId ? [{ to: { id: contatoId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 3 }] }] : undefined;
    let criado = null;
    for (let tentativa = 0; tentativa < 4 && !criado; tentativa++) {
      try { criado = await hs('/crm/v3/objects/deals', 'POST', { properties: deal, associations }); }
      catch (e) {
        // propriedade recusada (opção que mudou no HubSpot): cria sem ela, nunca perde o lead
        const recusadas = [...e.message.matchAll(/"name\\?":\\?"([a-z0-9_]+)\\?"/g)].map((m) => m[1])
          .filter((p) => p in deal && !['dealname', 'pipeline', 'dealstage'].includes(p));
        if (!recusadas.length) throw e;
        for (const p of recusadas) delete deal[p];
        console.error('BOTAO_WHATS_PROP_RECUSADA', recusadas.join(','));
      }
    }
    if (criado?.id) await gravarNegocioB2B(email, { canal: 'botao', dealId: String(criado.id) }).catch((e) => console.error('BOTAO_WHATS_TRAVA', e.message));
    return res.status(200).json({ ok: true, negocio: criado?.id || null });
  } catch (e) {
    console.error('BOTAO_WHATS_FALHOU', e.message);
    await liberarNegocioB2B(email);
    return res.status(500).json({ ok: false });
  }
}

// Análise do SAL nos negócios do botão (Renato, 17/12/2026). O formulário só tem nome, e-mail e
// WhatsApp: não há o que analisar na criação. Quem analisa é esta rotina (vercel.json, a cada 15
// min): pega os negócios do botão dos últimos 30 dias que já têm o briefing ou a motivação
// preenchidos pelo dono, e roda a análise quando esses campos mudaram e o negócio está há 20 min
// sem edição (o dono terminou de preencher). Cada versão do briefing é analisada uma vez só.
const CAMPOS_ANALISE = ['briefing', 'sal_motivacao', 'sal_resultado_esperado', 'macro_tema', 'budget', 'data_prevista_do_evento', 'cidade'];
async function analisarBotao() {
  const agora = Date.now();
  const j = await hs('/crm/v3/objects/deals/search', 'POST', {
    filterGroups: ['briefing', 'sal_motivacao'].map((campo) => ({ filters: [
      { propertyName: 'canal_de_entrada', operator: 'EQ', value: 'Autocuradoria - Botão whats' },
      { propertyName: 'createdate', operator: 'GTE', value: String(agora - 30 * 86400000) },
      { propertyName: campo, operator: 'HAS_PROPERTY' },
    ] })),
    properties: [...CAMPOS_ANALISE, 'hs_lastmodifieddate'],
    sorts: [{ propertyName: 'hs_lastmodifieddate', direction: 'DESCENDING' }],
    limit: 100,
  });
  const r = redis();
  const fila = [];
  for (const d of j.results || []) {
    const p = d.properties || {};
    if (agora - Date.parse(p.hs_lastmodifieddate || 0) < 20 * 60000) continue;   // ainda editando
    const marca = crypto.createHash('sha1').update(CAMPOS_ANALISE.map((k) => p[k] || '').join('|')).digest('hex');
    if ((await r.get(`ac:botao-analise:${d.id}`)) === marca) continue;   // essa versão já foi analisada
    fila.push({ id: d.id, marca });
    if (fila.length >= 5) break;
  }
  const feitos = await Promise.all(fila.map(async ({ id, marca }) => {
    const a = await analisarPeloSAL(id);
    console.log('BOTAO_WHATS_ANALISE', id, JSON.stringify(a || {}).slice(0, 200));
    // a análise grava no negócio e muda o hs_lastmodifieddate, mas não os campos da marca
    if (a) await r.set(`ac:botao-analise:${id}`, marca, 'EX', 40 * 86400);
    return { id, ok: !!a?.ok, nota: a?.nota ?? null, notaBriefing: a?.notaBriefing ?? null };
  }));
  return { ok: true, candidatos: (j.results || []).length, analisados: feitos };
}

export default async function handler(req, res) {
  if (req.method === 'POST' || req.method === 'OPTIONS') return negocioDoBotao(req, res);
  if (req.query?.cron === 'analise') {
    res.setHeader('Cache-Control', 'no-store');
    const seg = process.env.CRON_SECRET;
    const ok = seg ? req.headers.authorization === `Bearer ${seg}` : /vercel-cron/i.test(req.headers['user-agent'] || '');
    if (!ok) return res.status(401).json({ ok: false });
    try { return res.status(200).json(await analisarBotao()); }
    catch (e) { console.error('BOTAO_WHATS_ANALISE_FALHOU', e.message); return res.status(500).json({ ok: false }); }
  }
  const id = String(req.query?.id || '').trim();
  let fone = WHATS_PSA_FIXO;
  try { fone = (await whatsDaDona(/^[0-9a-f-]{36}$/i.test(id) ? id : '')).fone; }
  catch (e) { console.error('whats falhou:', e.message); }
  res.setHeader('Cache-Control', 'no-store');
  res.writeHead(302, { Location: linkWhats(fone) });
  res.end();
}
