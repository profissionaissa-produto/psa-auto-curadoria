import { hs, redis, peloCrm, avisarPeloCrm } from './_lib.js';

// (Márcio, 10/12/2026) Aviso ao palestrante indicado na LP grátis: assim que o nome dele aparece para o
// cliente (aceite da Contratação Protegida e troca de nome na Mesa), a PSA avisa por WhatsApp que
// apresentou o nome dele a essa empresa e que, se ela procurar direto, a contratação passa pela PSA.
// A consulta de disponibilidade continua igual, quando o cliente pede a agenda.
//
// Como sai: o mesmo caminho das consultas. Grava no contato do palestrante o tipo "Aviso de indicação",
// a empresa e o evento, e liga pesq_disparar. O fluxo 1838778628 do HubSpot tem um ramo para esse tipo
// que manda o modelo de WhatsApp `aviso_indicacao_palestrante` (conta Gabriela Miranda, categoria
// Utilidade: {{1}} firstname, {{2}} aviso_indicacao_empresa, {{3}} aviso_indicacao_evento), sem criar
// tíquete, e apaga o gatilho.
//
// Com AC_PELO_CRM quem manda é o CRM, que diz se saiu. Quando não sai, o aviso continua na lista, com o
// motivo e o texto pronto para a equipe mandar pelo WhatsApp dela e marcar como avisado.
//
// Desde 22/12/2026 o envio é manual: ver avisosIndicacao (aba Avisos do painel).
const TIPO = 'Aviso de indicação';
export const GRATIS_DOMINIOS = /^(gmail|hotmail|outlook|live|yahoo|icloud|uol|bol|terra|ig|msn|me)\./i;

// Teste de ponta a ponta (10/12/2026): conta da LP com e-mail da PSA não avisa palestrante nenhum.
// O primeiro aviso vai para o contato do Renato (com a empresa e o evento reais); os outros só vão ao log.
const EMAIL_TESTE = /@profissionaissa\.com(\.br)?$/i;
const CONTATO_TESTE = '213035585108';

const semNumero = (t) => String(t || '').replace(/^\s*\d+\s*[.)\-–—]\s*/, '').trim();

function telefoneE164(v) {
  let s = String(v || '').trim();
  if (s.startsWith('+')) return '+' + s.slice(1).replace(/\D/g, '');
  s = s.replace(/\D/g, '');
  if (!s) return '';
  if (s.startsWith('55') && (s.length === 12 || s.length === 13)) return `+${s}`;
  if (s.length === 10 || s.length === 11) return `+55${s}`;
  return `+${s}`;
}

// A LP grátis não pergunta a empresa: vem da empresa ligada ao contato do cliente no HubSpot
// (o HubSpot associa pelo domínio do e-mail), senão do domínio do e-mail, senão do nome da pessoa.
export async function empresaDoCliente(reg) {
  const b = reg.briefing || {};
  const direto = String(b.empresaPalestra || b.empresa || '').trim();
  if (direto) return direto;
  const contato = String(reg.contatoId || '').trim();
  if (/^\d+$/.test(contato)) {
    try {
      const a = await hs(`/crm/v4/objects/contacts/${contato}/associations/companies`, 'GET');
      const cid = a.results?.[0]?.toObjectId;
      if (cid) {
        const c = await hs(`/crm/v3/objects/companies/${cid}?properties=name`, 'GET');
        const nome = String(c.properties?.name || '').trim();
        if (nome) return nome;
      }
    } catch (e) { console.error('AVISO_IND_EMPRESA', contato, String(e.message || e).slice(0, 150)); }
  }
  const dominio = String(reg.usuario?.email || b.email || '').split('@')[1] || '';
  if (dominio && !GRATIS_DOMINIOS.test(dominio)) return dominio.toLowerCase();
  const pessoa = String(reg.usuario?.nome || b.nome || '').trim();
  return pessoa || 'um cliente da PSA';
}

// o modelo de WhatsApp diz "para o evento {{3}}": nome do evento, senão "sobre <tema>"
function eventoDoBriefing(b = {}) {
  const nome = String(b.nomeEvento || '').trim();
  if (nome) return nome;
  const tema = semNumero(b.macroTema);
  return tema ? `sobre ${tema.toLowerCase()}` : 'que ela está organizando';
}

// ── Fila dos avisos adiados (Renato, 18/12/2026) ──
// Gatilho ocupado por uma consulta de disponibilidade: o aviso espera aqui e sai quando o gatilho libera.
// Hash campo `${curadoria}:${contatoId}` -> JSON. Sem prazo para desistir: tem que ir sempre (fica no log
// AVISO_IND_FILA se passar de 3 dias, para alguém olhar).
const FILA = 'ac:aviso-ind:fila';
async function adiarAviso(item) {
  const campo = `${item.curadoria}:${item.contatoId}`;
  const atual = await redis().hget(FILA, campo).catch(() => null);
  const desde = atual ? (JSON.parse(atual).desde || Date.now()) : Date.now();
  await redis().hset(FILA, campo, JSON.stringify({ ...item, desde }));
}
// conta de teste vai sem nome: se o contato não existir, o CRM não procura o palestrante de verdade
const pedirAviso = (it, jaAvisado = false) => avisarPeloCrm({
  contatoId: String(it.contatoId || ''), nome: it.teste ? '' : it.nome, empresa: it.empresa, evento: it.evento, jaAvisado,
});
function linkDoWhats(it, telefone) {
  const primeiro = it.teste ? '' : ` ${String(it.nome || '').trim().split(/\s+/)[0]}`;
  const texto = `Olá${primeiro}, tudo bem? Aqui é da PSA Palestras. Apresentamos o seu nome para ${it.empresa}, para o evento ${it.evento}. Se a empresa procurar você direto, avise a gente: a contratação dessa indicação passa pela PSA.`;
  return telefone ? `https://wa.me/${telefone.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}` : '';
}
async function dispararAviso(contatoId, { empresa, evento }, phone) {
  await hs(`/crm/v3/objects/contacts/${contatoId}`, 'PATCH', { properties: {
    aviso_indicacao_empresa: String(empresa).slice(0, 120),
    aviso_indicacao_evento: String(evento).slice(0, 160),
    pesq__tipo_de_solicitacao: TIPO,
    ...(phone ? { phone } : {}),
    pesq_disparar: 'true',
  } });
}
// chamado pelo cron de 5 min (/api/negocio-chat?cron=parados). Um aviso por contato a cada rodada: o
// disparo liga o gatilho, e o próximo aviso do mesmo palestrante espera ele desligar.
export async function reenviarAvisosAdiados() {
  const out = { enviados: [], esperando: 0, falhas: [] };
  let fila = {};
  try { fila = (await redis().hgetall(FILA)) || {}; } catch (e) { return { erro: true }; }
  const usados = new Set();
  for (const [campo, v] of Object.entries(fila)) {
    let it; try { it = JSON.parse(v); } catch (e) { await redis().hdel(FILA, campo); continue; }
    if (usados.has(it.contatoId)) { out.esperando++; continue; }
    try {
      if (peloCrm()) {
        // no CRM não há gatilho para esperar: o que ficou na fila volta para a lista, para alguém decidir
        await redis().hset(PEND, campo, JSON.stringify({ ...it, em: new Date(it.desde || Date.now()).toISOString() }));
        await redis().hdel(FILA, campo);
        out.esperando++;
        continue;
      }
      const c = await hs(`/crm/v3/objects/contacts/${it.contatoId}?properties=phone,hs_whatsapp_phone_number,pesq_disparar`, 'GET');
      const p = c.properties || {};
      usados.add(it.contatoId);
      if (String(p.pesq_disparar || '') === 'true') {
        out.esperando++;
        if (Date.now() - it.desde > 3 * 864e5) console.error('AVISO_IND_FILA parado há mais de 3 dias', campo, it.nome);
        continue;
      }
      await dispararAviso(it.contatoId, it, telefoneE164(p.phone));
      await redis().hdel(FILA, campo);
      out.enviados.push(it.nome);
    } catch (e) {
      console.error('AVISO_IND_FILA_FALHOU', campo, String(e.message || e).slice(0, 200));
      out.falhas.push(it.nome);
    }
  }
  if (out.enviados.length || out.falhas.length) {
    console.log('AVISO_IND_FILA', JSON.stringify(out));
    try { await redis().lpush('ac:aviso-ind:log', JSON.stringify({ em: new Date().toISOString(), fila: true, ...out })); await redis().ltrim('ac:aviso-ind:log', 0, 999); } catch (e) {}
  }
  return out;
}

// ── (Renato, 22/12/2026) Quem decide é a Gabriela Miranda ──
// O aviso não sai mais sozinho: cada indicação que aparece ao cliente entra na lista `ac:aviso-ind:pend`
// (campo `${curadoria}:${idPalestrante}`), e a aba Avisos do painel da equipe mostra a lista. A Gabriela
// escolhe "Enviar aviso" (sai pelo número dela, pelo mesmo ramo do fluxo 1838778628) ou "Não enviar".
// Decididos vão para `ac:aviso-ind:feitos` (últimos 500), para o histórico da aba.
const PEND = 'ac:aviso-ind:pend';
const FEITOS = 'ac:aviso-ind:feitos';

// `nomes`: indicações que acabaram de aparecer ao cliente ({ nome, id_contato }). Nunca lança.
export async function avisarIndicados(reg, nomes) {
  try {
    if (!reg || reg.origem !== 'lp-gratis' || !reg.id) return { pulado: 'origem' };
    const lista = (nomes || []).filter((n) => n && !n._teste && /^\d+$/.test(String(n.id_contato || '').trim()));
    if (!lista.length) return { pulado: 'sem-contato' };
    const empresa = await empresaDoCliente(reg);
    const evento = eventoDoBriefing(reg.briefing);
    const b = reg.briefing || {};
    const teste = EMAIL_TESTE.test(String(reg.usuario?.email || b.email || '').trim());
    const out = { naLista: [], jaListados: [], teste };
    for (const ind of lista) {
      const idPalestrante = String(ind.id_contato).trim();
      try {
        // uma vez por palestrante em cada curadoria (aceite repetido, reload, troca de volta)
        if (!(await redis().sadd(`ac:aviso-ind:${reg.id}`, idPalestrante))) { out.jaListados.push(ind.nome); continue; }
        await redis().expire(`ac:aviso-ind:${reg.id}`, 60 * 60 * 24 * 120);
        await redis().hset(PEND, `${reg.id}:${idPalestrante}`, JSON.stringify({
          curadoria: reg.id, nome: ind.nome, idPalestrante,
          // conta de teste (e-mail da PSA): o envio vai para o contato do Renato
          contatoId: teste ? CONTATO_TESTE : idPalestrante, teste,
          empresa, evento, tema: semNumero(b.macroTema),
          negocio: String(reg.hubspot?.negocioId || ''),   // (22/12/2026) a central B2B mostra o negócio
          cliente: String(reg.usuario?.nome || b.nome || '').trim(), em: new Date().toISOString(),
        }));
        out.naLista.push(ind.nome);
      } catch (e) {
        console.error('AVISO_IND_LISTA_FALHOU', ind.nome, String(e.message || e).slice(0, 200));
      }
    }
    const linha = { em: new Date().toISOString(), curadoria: reg.id, empresa, evento, ...out };
    console.log('AVISO_IND', JSON.stringify(linha));
    try { await redis().lpush('ac:aviso-ind:log', JSON.stringify(linha)); await redis().ltrim('ac:aviso-ind:log', 0, 999); } catch (e) {}
    return out;
  } catch (e) {
    console.error('AVISO_IND_ERRO', String(e.message || e).slice(0, 200));
    return { erro: true };
  }
}

// envia o aviso de um item da lista (botão da Gabriela). Gatilho ocupado por uma consulta: vai para a fila
// do cron de 5 min, como antes.
async function enviarUm(it) {
  if (peloCrm()) {
    const r = await pedirAviso(it);
    return r.enviado ? { status: 'enviado' } : { status: 'nao-enviado', motivo: r.motivo || '', whats: linkDoWhats(it, r.telefone) };
  }
  const c = await hs(`/crm/v3/objects/contacts/${it.contatoId}?properties=phone,hs_whatsapp_phone_number,pesq_disparar`, 'GET');
  const p = c.properties || {};
  if (String(p.pesq_disparar || '') === 'true') {
    await adiarAviso({ curadoria: it.curadoria, nome: it.nome, contatoId: it.contatoId, empresa: it.empresa, evento: it.evento, teste: it.teste });
    return { status: 'fila' };
  }
  const phone = telefoneE164(p.phone);
  if (!phone && !String(p.hs_whatsapp_phone_number || '').trim()) return { status: 'sem-telefone' };
  await dispararAviso(it.contatoId, it, phone);
  return { status: 'enviado' };
}

// aba Avisos do painel (só equipe PSA). op: listar | enviar | avisado (mandou pelo WhatsApp dela) | descartar (campos: `ids`)
export async function avisosIndicacao(sess, b = {}, equipe) {
  if (!equipe) return { ok: false, erro: 'Acesso restrito.' };
  const quem = String(sess?.realNome || sess?.nome || sess?.realEmail || sess?.email || '').trim();
  const op = b.op || 'listar';
  // (Renato, 22/12/2026) aviso de demonstração: um item na lista que, se enviado, vai para o contato do Renato
  if (op === 'teste') {
    const id = `teste-${Date.now().toString(36)}:${CONTATO_TESTE}`;
    await redis().hset(PEND, id, JSON.stringify({
      curadoria: id.split(':')[0], nome: 'Renato Denck (teste)', idPalestrante: CONTATO_TESTE, contatoId: CONTATO_TESTE, teste: true,
      empresa: 'Empresa Teste', evento: 'sobre vendas', tema: 'Vendas', cliente: 'Cliente de teste', em: new Date().toISOString(),
    }));
    return avisosIndicacao(sess, { op: 'listar' }, equipe);
  }
  const pend = (await redis().hgetall(PEND).catch(() => null)) || {};
  if (op === 'enviar' || op === 'avisado' || op === 'descartar') {
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).slice(0, 50);
    const res = [];
    for (const id of ids) {
      const v = pend[id];
      if (!v) { res.push({ id, status: 'nao-achado' }); continue; }
      let it; try { it = JSON.parse(v); } catch (e) { await redis().hdel(PEND, id); continue; }
      let status = op === 'avisado' ? 'avisado' : 'descartado';
      if (op === 'avisado' && peloCrm()) {
        // o registro no contato não pode segurar a lista: a pessoa já avisou
        await pedirAviso(it, true).catch((e) => console.error('AVISO_IND_REGISTRO_FALHOU', id, String(e.message || e).slice(0, 200)));
      }
      if (op === 'enviar') {
        let r;
        try { r = await enviarUm(it); } catch (e) {
          console.error('AVISO_IND_ENVIO_FALHOU', id, String(e.message || e).slice(0, 200));
          res.push({ id, status: 'falhou' }); continue;
        }
        status = r.status;
        if (status === 'nao-enviado') await redis().hset(PEND, id, JSON.stringify({ ...it, motivo: r.motivo, whats: r.whats }));
        if (status === 'sem-telefone' || status === 'nao-enviado') { res.push({ id, ...r }); continue; }
      }
      await redis().hdel(PEND, id);
      await redis().lpush(FEITOS, JSON.stringify({ ...it, id, status, por: quem, decididoEm: new Date().toISOString() }));
      await redis().ltrim(FEITOS, 0, 499);
      res.push({ id, status });
    }
    console.log('AVISO_IND_DECISAO', op, quem, JSON.stringify(res.map((r) => ({ id: r.id, status: r.status }))));
    return { ok: true, res, ...(await avisosIndicacao(sess, { op: 'listar' }, equipe)) };
  }
  const pendentes = Object.entries(pend).map(([id, v]) => { try { return { id, ...JSON.parse(v) }; } catch (e) { return null; } })
    .filter(Boolean).sort((a, c) => String(c.em).localeCompare(String(a.em)));
  const feitos = ((await redis().lrange(FEITOS, 0, 99).catch(() => [])) || [])
    .map((v) => { try { return JSON.parse(v); } catch (e) { return null; } }).filter(Boolean);
  return { ok: true, pendentes, feitos };
}
