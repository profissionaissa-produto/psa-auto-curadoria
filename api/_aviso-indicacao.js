import { hs, redis } from './_lib.js';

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
// Ligado desde 10/12/2026 (Renato, após teste no contato dele). Chave no Redis `ac:aviso-ind:ligado` = '0'
// desliga sem deploy: aí só registra no log (simulado).
const LIGADO = 'ac:aviso-ind:ligado';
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

// `nomes`: indicações que acabaram de aparecer ao cliente ({ nome, id_contato }). Nunca lança.
export async function avisarIndicados(reg, nomes) {
  try {
    if (!reg || reg.origem !== 'lp-gratis' || !reg.id) return { pulado: 'origem' };
    const lista = (nomes || []).filter((n) => n && !n._teste && /^\d+$/.test(String(n.id_contato || '').trim()));
    if (!lista.length) return { pulado: 'sem-contato' };
    const ligado = (await redis().get(LIGADO).catch(() => null)) !== '0';
    const empresa = await empresaDoCliente(reg);
    const evento = eventoDoBriefing(reg.briefing);
    const teste = EMAIL_TESTE.test(String(reg.usuario?.email || reg.briefing?.email || '').trim());
    const out = { enviados: [], jaAvisados: [], ocupados: [], semTelefone: [], falhas: [], ligado, teste };
    let testeFeito = false;
    for (const ind of lista) {
      const idPalestrante = String(ind.id_contato).trim();
      const contatoId = teste ? CONTATO_TESTE : idPalestrante;
      try {
        if (!ligado || (teste && testeFeito)) { out.enviados.push(`${ind.nome} (simulado)`); continue; }
        if (teste) testeFeito = true;
        // uma vez por palestrante em cada curadoria (aceite repetido, reload, troca de volta)
        if (!(await redis().sadd(`ac:aviso-ind:${reg.id}`, idPalestrante))) { out.jaAvisados.push(ind.nome); continue; }
        await redis().expire(`ac:aviso-ind:${reg.id}`, 60 * 60 * 24 * 120);
        const c = await hs(`/crm/v3/objects/contacts/${contatoId}?properties=phone,hs_whatsapp_phone_number,pesq_disparar`, 'GET');
        const p = c.properties || {};
        // uma consulta de disponibilidade em andamento usa o mesmo gatilho: não atropela. (Renato, 18/12/2026:
        // o aviso tem que ir sempre) vai para a fila e o cron de 5 min manda assim que o gatilho fica livre
        if (String(p.pesq_disparar || '') === 'true') {
          await adiarAviso({ curadoria: reg.id, nome: ind.nome, contatoId, empresa, evento, teste });
          out.ocupados.push(`${ind.nome} (na fila)`); continue;
        }
        const phone = telefoneE164(p.phone);
        if (!phone && !String(p.hs_whatsapp_phone_number || '').trim()) { out.semTelefone.push(ind.nome); continue; }
        await dispararAviso(contatoId, { empresa, evento }, phone);
        out.enviados.push(teste ? `${ind.nome} (teste: foi para o contato do Renato)` : ind.nome);
      } catch (e) {
        console.error('AVISO_IND_FALHOU', ind.nome, contatoId, String(e.message || e).slice(0, 200));
        out.falhas.push(ind.nome);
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
