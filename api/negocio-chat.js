// Negócio do chat grátis no Funil de Vendas B2B (Renato, 17/12/2026).
//   abrir     -> o formulário do chat (nome, e-mail, WhatsApp) foi enviado: abre o negócio na etapa
//                "Em qualificação", SEM proprietário, com Origem do Lead Inbound, Canal de entrada
//                "Autocuradoria - Chat" e as UTMs. Devolve um token; o navegador só conhece o token.
//   atualizar -> a conversa seguiu: grava no mesmo negócio o que o SAL usa (tema, motivação,
//                resultado esperado, briefing, budget, data, cidade...).
//   concluir  -> cenário 1, preencheu tudo (o Márcio vai montar os nomes): grava, move para
//                "Reunião agendada" e o SAL distribui para um closer (psa-ia-board /api/dist-recomenda).
// O negócio da curadoria (funil Auto Curadoria, o que gera os nomes) segue à parte, como antes.
import crypto from 'node:crypto';
import { reenviarAvisosAdiados } from './_aviso-indicacao.js';
import { hs, redis, chave, criarNegocio, distribuirPeloSAL, analisarPeloSAL, telefoneE164, PIPE_B2B, reservarNegocioB2B, gravarNegocioB2B, liberarNegocioB2B, upsertContatoB2B } from './_lib.js';

const STAGE_EM_QUALIFICACAO = process.env.STAGE_EM_QUALIFICACAO || '1517609126';
const STAGE_REUNIAO = process.env.STAGE_REUNIAO_AGENDADA || 'decisionmakerboughtin';
const UTMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
const K_TOKEN = (t) => `ac:b2bchat:t:${t}`;
const DIAS_30 = 60 * 60 * 24 * 30;
const K_PARADOS = 'ac:b2bchat:parados';   // sorted set: token -> última resposta (ms)
const PARADO_MIN = Math.max(5, Number(process.env.B2BCHAT_PARADO_MIN) || 10);
const txt = (v, n = 300) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const dataBR = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('/') : '');
const hojeISO = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);   // dia em Brasília
const meiaNoite = (iso) => Date.parse(`${iso}T00:00:00Z`);

// valor que a pessoa disse no chat -> opção do "Orçamento Disponível" (budget) do SAL.
// Os VALORES de algumas opções diferem do rótulo no HubSpot (ex.: rótulo "21k à 30k" = valor "21k à 40k").
function budgetSAL(teto, mais) {
  const n = Math.round(Number(teto) || 0);
  if (!(n > 0)) return '';
  if (mais) return n >= 80000 ? '+ de 80k' : n >= 50000 ? '51k à 60k' : '';   // "mais de 50 mil": piso da faixa
  if (n <= 1000) return 'Até 1k';
  if (n <= 2000) return 'Até 2k';
  if (n <= 3000) return 'Até 3k';
  if (n <= 5000) return 'Até 5k';
  if (n <= 10000) return '6k à 10k';
  if (n <= 20000) return '11k à 20k';
  if (n <= 30000) return '21k à 40k';
  if (n <= 40000) return '31k à 40k';
  if (n <= 50000) return '41k à 60k';
  if (n <= 60000) return '51k à 60k';
  if (n <= 70000) return '61k à 80k';
  if (n <= 80000) return '71k à 80k';
  return '+ de 80k';
}

// nome no padrão do SAL: origem, empresa, pessoa e data do evento
function nomeNegocio(s, email) {
  const dom = /@(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|icloud|me|uol|bol|terra|ig|globo|protonmail)\./i.test(String(email)) ? '' : (String(email || '').split('@')[1] || '');
  const empresa = txt(s.empresa, 80) || (dom ? dom.replace(/\.(com|org|net|gov|edu)?(\.br)?$/i, '') : '');
  return ['Inbound', empresa, txt(s.nome, 80), dataBR(String(s.data || ''))].filter(Boolean).join(' - ').slice(0, 240);
}

// o que a conversa já tem -> propriedades do SAL no negócio
function propsDaConversa(s = {}, teto, mais, email) {
  const p = {};
  const motivacao = txt(s.motivacao, 2000), sentimento = txt(s.sentimento, 2000);
  if (s.macroTema) p.macro_tema = txt(s.macroTema, 80);
  if (s.microTema) p.micro_tema = txt(s.microTema, 120);
  if (motivacao) p.sal_motivacao = motivacao;
  if (sentimento) p.sal_resultado_esperado = sentimento;
  if (motivacao || sentimento) p.objetivos_do_evento = [motivacao, sentimento].filter(Boolean).join('\n').slice(0, 4000);
  const orc = budgetSAL(teto, mais);
  if (orc) p.budget = orc;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(s.data || ''))) p.data_prevista_do_evento = meiaNoite(s.data);
  const cidade = [txt(s.cidade, 100), txt(s.estado, 30)].filter((x) => x && !/^a definir$/i.test(x)).join(', ');
  if (cidade) p.cidade = cidade;
  const linhas = [
    txt(s.resumoEvento, 3000) ? `RESUMO DO EVENTO: ${txt(s.resumoEvento, 3000)}` : '',
    txt(s.contexto, 3000),
    s.publicoAlvo ? `Público: ${txt(s.publicoAlvo, 300)}` : '',
    s.macroTema ? `Tema: ${[txt(s.macroTema, 80), txt(s.microTema, 120)].filter(Boolean).join(' · ')}` : '',
    s.formato ? `Formato: ${txt(s.formato, 80)}` : '',
    teto ? `Investimento no cachê: ${mais ? 'mais de' : 'até'} R$ ${Number(teto).toLocaleString('pt-BR')}` : '',
    s.palestranteDesejado && !/sugest|sugira|n[aã]o tenho|sem nome/i.test(s.palestranteDesejado) ? `Palestrante desejado: ${txt(s.palestranteDesejado, 120)}` : '',
  ].filter(Boolean);
  if (linhas.length) p.briefing = linhas.join('\n').slice(0, 5000);
  if (s.nome || s.data || s.empresa) p.dealname = nomeNegocio(s, email);
  return p;
}

// PATCH tolerando propriedade recusada (opção que mudou no HubSpot não derruba o resto)
async function gravar(dealId, props) {
  const p = { ...props };
  for (let i = 0; i < 6 && Object.keys(p).length; i++) {
    try { return await hs(`/crm/v3/objects/deals/${dealId}`, 'PATCH', { properties: p }); }
    catch (e) {
      const recusadas = [...e.message.matchAll(/"name\\?":\\?"([a-z0-9_]+)\\?"/g)].map((m) => m[1]).filter((k) => k in p && k !== 'dealstage');
      if (!recusadas.length) throw e;
      for (const k of recusadas) delete p[k];
      console.error('B2BCHAT_PROP_RECUSADA', dealId, recusadas.join(','));
    }
  }
}

async function abrir(b, ip) {
  const email = txt(b.email, 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [400, { ok: false, erro: 'email' }];
  const r = redis();
  const kIp = `ac:b2bchat:ip:${ip || 'sem-ip'}`;
  const porIp = await r.incr(kIp);
  if (porIp === 1) await r.expire(kIp, 3600);
  if (porIp > 10) return [429, { ok: false }];
  // (Renato, 17/12/2026) um negócio por pessoa a cada 3 dias, somando botão do WhatsApp e chat.
  // Já existe: o chat não abre outro, segue preenchendo o mesmo negócio. Se ele veio do botão,
  // já tem dono (Rafael/Vitor): o SAL não redistribui e o dono fica.
  const reserva = await reservarNegocioB2B(email, 'chat');
  if (!reserva.novo) {
    const atual = reserva.atual || {};
    if (atual.token && await r.exists(K_TOKEN(atual.token))) return [200, { ok: true, token: atual.token, repetido: true }];
    if (!atual.dealId) return [409, { ok: false, erro: 'criando' }];
    const token = crypto.randomUUID();
    const temDono = atual.canal === 'botao';
    await r.set(K_TOKEN(token), JSON.stringify({ dealId: String(atual.dealId), email, concluido: false, distribuido: temDono }), 'EX', DIAS_30);
    await gravarNegocioB2B(email, { token });
    if (!temDono) await r.zadd(K_PARADOS, Date.now(), token);
    console.log('B2BCHAT_REAPROVEITADO', atual.dealId, atual.canal);
    return [200, { ok: true, token, repetido: true }];
  }

  const nome = txt(b.firstname, 80), sobrenome = txt(b.lastname, 80), fone = telefoneE164(b.phone);
  const pc = {};
  if (nome) pc.firstname = nome;
  if (sobrenome) pc.lastname = sobrenome;
  if (fone) pc.phone = fone;
  let criado;
  try {
    const contatoId = await upsertContatoB2B(email, pc);
    const deal = {
      dealname: nomeNegocio({ nome: [nome, sobrenome].filter(Boolean).join(' ') }, email),
      pipeline: PIPE_B2B,
      dealstage: STAGE_EM_QUALIFICACAO,
      origem_do_lead: 'Inbound',
      canal_de_entrada: 'Autocuradoria - Chat',
      email_contratante: email,
    };
    if (fone) { deal.telefone_contratante = fone; deal.telefone_whatsapp = fone; }
    for (const k of UTMS) { const v = txt(b[k], 250); if (v) deal[k] = v; }
    criado = await criarNegocio(deal, contatoId);   // sem hubspot_owner_id: nasce sem proprietário
  } catch (e) { await liberarNegocioB2B(email); throw e; }

  const token = crypto.randomUUID();
  await r.set(K_TOKEN(token), JSON.stringify({ dealId: String(criado.id), email, concluido: false }), 'EX', DIAS_30);
  await gravarNegocioB2B(email, { canal: 'chat', dealId: String(criado.id), token });
  await r.zadd(K_PARADOS, Date.now(), token);
  console.log('B2BCHAT_ABERTO', criado.id);
  return [200, { ok: true, token }];
}

async function seguir(b, concluir) {
  const token = txt(b.token, 60);
  if (!/^[0-9a-f-]{36}$/i.test(token)) return [400, { ok: false }];
  const r = redis();
  const reg = JSON.parse((await r.get(K_TOKEN(token))) || 'null');
  if (!reg) return [404, { ok: false }];
  if (reg.concluido) return [200, { ok: true, concluido: true }];   // já foi para o closer: não mexe mais
  const s = (b.slots && typeof b.slots === 'object') ? b.slots : {};
  const props = propsDaConversa(s, b.teto, !!b.tetoMais, reg.email);
  if (!concluir) {
    if (Object.keys(props).length) await gravar(reg.dealId, props);
    if (!reg.distribuido) await r.zadd(K_PARADOS, Date.now(), token);   // conta o tempo parado a partir daqui
    return [200, { ok: true }];
  }
  await r.zrem(K_PARADOS, token);
  // cenário 1: preencheu tudo -> "Reunião agendada" e distribuição do SAL para um closer.
  // Marca antes (duas chamadas seguidas não distribuem duas vezes).
  const vez = await r.set(`ac:b2bchat:concluir:${token}`, '1', 'EX', DIAS_30, 'NX');
  if (!vez) return [200, { ok: true, concluido: true }];
  // (Renato, 18/12/2026) `auto_curadoria_chat`: foi até o fim / não completou (gatilho do WhatsApp do Léo)
  try { await gravar(reg.dealId, { ...props, dealstage: STAGE_REUNIAO, pipedrive___data_de_qualificacao: meiaNoite(hojeISO()), auto_curadoria_chat: 'concluiu' }); }
  catch (e) { await r.del(`ac:b2bchat:concluir:${token}`); throw e; }
  // análise do SAL antes da distribuição (refaz se já foi analisado como parado: agora tem a conversa toda)
  const analise = await analisarPeloSAL(reg.dealId);
  console.log('B2BCHAT_ANALISE', reg.dealId, JSON.stringify(analise || {}).slice(0, 200));
  // se já foi distribuído como parado (cenário 2) e a pessoa voltou e terminou, mantém o mesmo dono
  const dist = reg.distribuido ? { jaTinhaDono: true } : await distribuirPeloSAL(reg.dealId);
  if (!dist) console.error('B2BCHAT_DIST_FALHOU', reg.dealId);
  await r.set(K_TOKEN(token), JSON.stringify({ ...reg, concluido: true }), 'EX', DIAS_30);
  console.log('B2BCHAT_CONCLUIDO', reg.dealId, JSON.stringify(dist || {}).slice(0, 200));
  return [200, { ok: true, concluido: true, distribuido: !!dist }];
}

// (Renato, 18/12/2026) os palestrantes que o cliente viu no chat vão para o negócio do B2B, no campo
// `palestrantes_apresentados`: a proposta deste negócio sai com eles (a prévia automática da IA Curadoria
// é barrada no psa-ia-board /api/curadoria/trava-proposta). O chat manda o id da curadoria; a lista é
// lida da curadoria e regravada quando muda (o cliente pode trocar nomes na Mesa). Rotina a cada 5 min.
const K_NOMES = 'ac:b2bchat:nomes';   // sorted set: token -> quando a curadoria foi ligada (ms)
const NOMES_DIAS = 3;
// chaves próprias: o "concluir" leva ~40 s (análise do SAL) e regrava o registro do token no fim;
// guardado ali, o id da curadoria que chegou no meio se perdia (teste de 18/12/2026)
const K_PREV = (t) => `ac:b2bchat:prev:${t}`;
const K_HASH = (t) => `ac:b2bchat:nomeshash:${t}`;

const K_NOTA = (t) => `ac:b2bchat:nota:${t}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// (Renato, 18/12/2026) observação no negócio com o link da Auto Curadoria e os nomes que estão na mesa
// do cliente. Uma por negócio: criada na primeira vez e atualizada quando o cliente troca um nome.
async function observacaoDosNomes(token, dealId, previaId, inds, trocas, mantidos = []) {
  const ficou = new Set(mantidos);
  const link = `https://psa-auto-curadoria.vercel.app/ferramenta?id=${previaId}`;
  const corpo = [
    '<p><strong>🎯 Auto Curadoria: nomes que o cliente selecionou</strong></p>',
    `<p>Ver a curadoria: <a href="${esc(link)}" target="_blank">${esc(link)}</a></p>`,
    '<p><strong>Nomes na mesa do cliente</strong><br>',
    inds.map((i, n) => `${n + 1}. ${esc(txt(i.nome, 120))}${i.valorVenda ? ` (${esc(txt(i.valorVenda, 60))})` : ''}${ficou.has(i.nome) ? ' ✓ mantido pelo cliente' : ''}`).join('<br>'),
    mantidos.length ? `<br><em>${ficou.size} de ${inds.length} marcados como "manter" na mesa.</em>` : '',
    '</p>',
    trocas.length ? `<p><strong>Trocados pelo cliente</strong><br>${trocas.map((t) => `${esc(t.saiu)} → ${esc(t.entrou)}`).join('<br>')}</p>` : '',
    '<p>Negócio da Auto Curadoria: sem proposta; o atendimento segue com estes nomes.</p>',
  ].join('');
  const props = { hs_note_body: corpo, hs_timestamp: Date.now() };
  const notaId = await redis().get(K_NOTA(token));
  if (notaId) {
    const ok = await hs(`/crm/v3/objects/notes/${notaId}`, 'PATCH', { properties: { hs_note_body: corpo } }).then(() => true).catch(() => false);
    if (ok) return;
  }
  const n = await hs('/crm/v3/objects/notes', 'POST', {
    properties: props,
    associations: [{ to: { id: String(dealId) }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 214 }] }],
  });
  await redis().set(K_NOTA(token), String(n.id), 'EX', DIAS_30);
}

async function gravarNomes(token, reg) {
  const previaId = await redis().get(K_PREV(token));
  if (!previaId || !reg?.dealId) return false;
  const cur = JSON.parse((await redis().get(chave(previaId))) || 'null');
  const inds = (cur?.resultado?.indicacoes || []).filter((i) => i && i.nome && !i._teste);
  if (!inds.length) return false;
  const linhas = inds.map((i, n) => `${n + 1}. ${txt(i.nome, 120)}${i.valorVenda ? ` (${txt(i.valorVenda, 60)})` : ''}`);
  const valor = [
    ...linhas,
    '',
    'Nomes que o cliente viu na Auto Curadoria (negócio sem proposta).',
    `Curadoria: https://psa-auto-curadoria.vercel.app/ferramenta?id=${previaId}`,
  ].join('\n');
  // o que o SAL lê para a IA Curadoria e a prévia saírem com estes nomes (psa-ia-board lib/auto-curadoria)
  const ref = JSON.stringify({
    negocio: String(cur?.hubspot?.negocioId || ''), previa: previaId,
    nomes: inds.map((i) => ({ nome: txt(i.nome, 120), id: String(i.id_contato || '') })),
  });
  const trocas = (cur?.trocasMesa || []).filter((t) => t && t.saiu && t.entrou);
  const mantidos = Array.isArray(cur?.mesaDecisao?.manter) ? cur.mesaDecisao.manter : [];
  const hash = crypto.createHash('sha1').update(valor + ref + JSON.stringify(trocas) + JSON.stringify(mantidos)).digest('hex');
  if (hash === (await redis().get(K_HASH(token)))) return false;
  await gravar(reg.dealId, { palestrantes_apresentados: valor, auto_curadoria_ref: ref });
  await observacaoDosNomes(token, reg.dealId, previaId, inds, trocas, mantidos)
    .catch((e) => console.error('B2BCHAT_NOTA_FALHOU', reg.dealId, e.message));
  await redis().set(K_HASH(token), hash, 'EX', DIAS_30);
  console.log('B2BCHAT_NOMES', reg.dealId, inds.length);
  return true;
}

async function ligarCuradoria(b) {
  const token = txt(b.token, 60), previaId = txt(b.previaId, 60);
  if (!/^[0-9a-f-]{36}$/i.test(token) || !/^[0-9a-f-]{36}$/i.test(previaId)) return [400, { ok: false }];
  const r = redis();
  const reg = JSON.parse((await r.get(K_TOKEN(token))) || 'null');
  if (!reg) return [404, { ok: false }];
  if (!(await r.exists(chave(previaId)))) return [404, { ok: false }];
  if ((await r.get(K_PREV(token))) !== previaId) {
    await r.set(K_PREV(token), previaId, 'EX', DIAS_30);
    await r.del(K_HASH(token));
    await r.zadd(K_NOMES, Date.now(), token);
  }
  await gravarNomes(token, reg).catch((e) => console.error('B2BCHAT_NOMES_FALHOU', reg.dealId, e.message));
  return [200, { ok: true }];
}

async function atualizarNomes() {
  const r = redis();
  await r.zremrangebyscore(K_NOMES, '-inf', Date.now() - NOMES_DIAS * 86400000);
  const tokens = await r.zrange(K_NOMES, 0, 49);
  let gravados = 0;
  for (const token of tokens) {
    const reg = JSON.parse((await r.get(K_TOKEN(token))) || 'null');
    if (!reg) { await r.zrem(K_NOMES, token); continue; }
    try { if (await gravarNomes(token, reg)) gravados++; }
    catch (e) { console.error('B2BCHAT_NOMES_FALHOU', reg.dealId, e.message); }
  }
  return { vistos: tokens.length, gravados };
}

// Cenário 2 (Renato, 17/12/2026): parou no meio da conversa. Rotina da Vercel (vercel.json) a cada
// 5 min: quem está sem responder há PARADO_MIN minutos (10, pedido do Renato) e não terminou tem o negócio distribuído pelo
// SAL, SEM mudar a etapa (segue "Em qualificação"). Cada negócio é distribuído uma vez só.
async function distribuirParados() {
  const r = redis();
  const limite = Date.now() - PARADO_MIN * 60 * 1000;
  const tokens = await r.zrangebyscore(K_PARADOS, '-inf', limite, 'LIMIT', 0, 10);
  const feitos = [];
  // análise do SAL de todos ao mesmo tempo (uns 40s cada; em fila estouraria o tempo da rotina)
  const regs = {};
  for (const token of tokens) {
    await r.zrem(K_PARADOS, token);
    const reg = JSON.parse((await r.get(K_TOKEN(token))) || 'null');
    if (reg && !reg.concluido && !reg.distribuido) regs[token] = reg;
  }
  // parou no meio há 10 min: marca "não completou" (se voltar e terminar, o concluir troca para "concluiu")
  await Promise.all(Object.values(regs).filter((reg) => !reg.tentativas).map((reg) =>
    gravar(reg.dealId, { auto_curadoria_chat: 'nao_concluiu' }).catch((e) => console.error('B2BCHAT_STATUS_FALHOU', reg.dealId, e.message))));
  await Promise.all(Object.values(regs).filter((reg) => !reg.tentativas).map(async (reg) => {
    const a = await analisarPeloSAL(reg.dealId);
    console.log('B2BCHAT_PARADO_ANALISE', reg.dealId, JSON.stringify(a || {}).slice(0, 200));
  }));
  // a distribuição, uma de cada vez: ela conta a carga do dia de cada closer
  for (const [token, reg] of Object.entries(regs)) {
    const dist = await distribuirPeloSAL(reg.dealId);
    if (!dist) {
      // falhou: tenta de novo na próxima rodada depois de outro intervalo, até 3 vezes
      const tent = (reg.tentativas || 0) + 1;
      console.error('B2BCHAT_PARADO_DIST_FALHOU', reg.dealId, tent);
      if (tent < 3) {
        await r.set(K_TOKEN(token), JSON.stringify({ ...reg, tentativas: tent }), 'EX', DIAS_30);
        await r.zadd(K_PARADOS, Date.now(), token);
      }
      continue;
    }
    await r.set(K_TOKEN(token), JSON.stringify({ ...reg, distribuido: true }), 'EX', DIAS_30);
    console.log('B2BCHAT_PARADO_DISTRIBUIDO', reg.dealId, JSON.stringify(dist).slice(0, 200));
    feitos.push(reg.dealId);
  }
  return { ok: true, vistos: tokens.length, distribuidos: feitos };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'GET' && req.query?.cron === 'parados') {
    const seg = process.env.CRON_SECRET;
    const ok = seg ? req.headers.authorization === `Bearer ${seg}` : /vercel-cron/i.test(req.headers['user-agent'] || '');
    if (!ok) return res.status(401).json({ ok: false });
    try {
      const nomes = await atualizarNomes().catch((e) => { console.error('B2BCHAT_NOMES_ROTINA', e.message); return null; });
      // (18/12/2026) avisos aos palestrantes que esperavam uma consulta de disponibilidade terminar
      const avisos = await reenviarAvisosAdiados().catch((e) => { console.error('AVISO_IND_FILA_ROTINA', e.message); return null; });
      return res.status(200).json({ ...(await distribuirParados()), nomes, avisos });
    }
    catch (e) { console.error('B2BCHAT_PARADOS_FALHOU', e.message); return res.status(500).json({ ok: false }); }
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false });
  // só o próprio chat (mesmo domínio) chama esta rota
  const origem = String(req.headers.origin || '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  if (origem && origem !== `https://${host}` && origem !== `http://${host}`) return res.status(403).json({ ok: false });
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  b = b || {};
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  try {
    const [st, corpo] = b.acao === 'abrir' ? await abrir(b, ip)
      : b.acao === 'atualizar' ? await seguir(b, false)
        : b.acao === 'concluir' ? await seguir(b, true)
          : b.acao === 'curadoria' ? await ligarCuradoria(b)
            : [400, { ok: false }];
    return res.status(st).json(corpo);
  } catch (e) {
    console.error('B2BCHAT_FALHOU', b.acao, e.message);
    return res.status(500).json({ ok: false });
  }
}
