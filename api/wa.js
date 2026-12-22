// ── Webhook do WhatsApp da Auto Curadoria (número novo, API oficial da Meta; desenho de 14/12/2026) ──
//  GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…   verificação da Meta
//  POST (Meta)                                                     mensagens e status
//  POST {acao:'config', sessao, …}     super admin grava ac:wa:cfg (token, phoneId, verify, appSecret, transcricao, ligado)
//  POST {acao:'simular', sessao, de, texto|botao|titulo}   super admin conversa sem a Meta (nada sai;
//        prévia e curadoria são de mentira, a não ser com real:true). Devolve as mensagens.
//
// A resposta para a Meta sai na hora (200); o trabalho roda depois (waitUntil). Cada telefone tem
// fila e trava no Redis: duas mensagens seguidas são tratadas em ordem, sem atropelar a conversa.
import { waitUntil } from '@vercel/functions';
import { redis, whatsDaDona, lerCorpo, decidirAcesso, dadosContato, hs, chave, nomeDaBase } from './_lib.js';
import { lerSessao, sessaoDoWhats, usuarioPorEmail, enviarCodigoWhats, testeDaEmpresa, MSG_TESTE_FIM } from './_auth.js';
import crypto from 'node:crypto';
import { criarPreviaCuradoria } from './_previa.js';
import { temasDoEvento } from './_wa-temas.js';
import chatHandler from './chat.js';
import curarHandler from './curar.js';
import contaHandler from './conta.js';
import resultadoHandler from './resultado.js';
import { cfgWA, K_CFG_WA, assinaturaOk, saidaMeta, saidaSimulada, marcarLido, transcrever, portaDeEntrada, baixarMidia } from './_wa.js';
import { lerDocumento } from './_wa-documento.js';
import { localizarPessoa, canonFone, vincularFone, desvincularFone } from './_wa-pessoa.js';
import { processar, novaSessao, TTL_SESSAO_S } from './_wa-fluxo.js';
import { perguntarCuradoria } from './_wa-pergunta.js';
import { FORMATOS, DURACOES, ESTADOS, CIDADES } from './_enums.js';

const NOMES_DONAS = { '80454582': 'Katyeli' };

// chama um handler da própria API sem passar pela rede
function chamar(handler, body, { method = 'POST', headers = {}, query = {} } = {}) {
  return new Promise((ok, falha) => {
    const res = {
      statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; },
      json(j) { ok({ status: this.statusCode, j }); return this; }, end() { ok({ status: this.statusCode, j: null }); return this; },
    };
    Promise.resolve(handler({ method, body, headers, query }, res)).catch(falha);
  });
}
// o registro do aceite guarda "IP" e "navegador": no WhatsApp, o número e o canal
const doWhats = (fone) => ({ 'x-forwarded-for': `whatsapp +${fone}`, 'user-agent': 'WhatsApp (Auto Curadoria)' });

// dublês do simulador: nada é criado nem avisado
const SIM_NOMES = [
  { nome: 'Palestrante Teste 1', perfil: 'Especialista em vendas', porque: ['Fala com equipes comerciais', 'Bem avaliado pelos clientes', 'Cabe no orçamento'] },
  { nome: 'Palestrante Teste 2', perfil: 'Liderança', porque: ['Conteúdo prático', 'Experiência em convenções'] },
  { nome: 'Palestrante Teste 3', perfil: 'Motivação', porque: ['Público grande', 'Boa nota de NPS'] },
];
function depsSimuladas() {
  let trocas = 0;
  return {
    cadastro: async (d) => ({ ok: true, sessao: 'sim', previaId: d.previaId || 'simulada' }),
    aceite: async () => ({ ok: true, em: new Date().toISOString() }),
    resultado: async () => ({ pronto: true, resultado: { indicacoes: SIM_NOMES } }),
    refazer: async () => ({ ok: true }),
    trocar: async () => (++trocas > 2 ? { ok: false, semReserva: true } : { ok: true, indicacao: { nome: `Reserva Teste ${trocas}`, perfil: 'Reserva', porque: ['Entrou na troca'] } }),
    briefing: async () => ({ ok: true }),
    disponibilidade: async () => ({ status: 200, j: { ok: true } }),
    escolher: async () => ({ ok: true }),
    curador: async () => ({ ok: true }),
    vincular: async () => {},
    pedirCodigo: async () => ({ ok: true }),
    conferirCodigo: async (cod) => (cod === '123456' ? { ok: true, pessoa: { fonte: 'ferramenta', nome: 'Assinante Teste', email: 'teste@psa', doc: 'sim', produto: 'completa' } } : { ok: false, restam: 2 }),
  };
}

function depsReais(saida, fone, simulado = false) {
  const prefixo = simulado ? 'ac:wa:sim:' : 'ac:wa:';
  return {
    pendente: async (on) => { const r = redis(); if (on) await r.zadd(`${prefixo}pendentes`, Date.now(), fone); else await r.zrem(`${prefixo}pendentes`, fone); },
    ...(simulado ? depsSimuladas() : {
      cadastro: async (dados) => { const r = await chamar(contaHandler, { acao: 'cadastro-lp', ...dados }, { headers: { 'x-forwarded-for': `wa:${fone}` } }); return r.j; },
      aceite: async (sessao, curadoria, extras = []) => { const r = await chamar(contaHandler, { acao: 'aceite-protegida', sessao, origem: 'whatsapp', curadoria: curadoria || '', extras }, { headers: doWhats(fone) }); return r.j; },
      resultado: async (id, sessao) => { const r = await chamar(resultadoHandler, null, { method: 'GET', query: { id }, headers: sessao ? { 'x-sessao': sessao } : {} }); return r.j; },
      trocar: async (id, sessao, palestrante) => { const r = await chamar(resultadoHandler, { acao: 'trocar-um', sessao, palestrante }, { query: { id } }); return { ...(r.j || {}), ...(r.status !== 200 && r.j ? { ok: false } : {}) }; },
      // (Márcio, 22/12/2026) o motivo dos que não ficaram vai para a refação: novos nomes com o ajuste
      refazer: async (id, sessao, manter, ajuste) => { const r = await chamar(resultadoHandler, { acao: 'refazer', sessao, manter, ajuste, canal: 'whatsapp' }, { query: { id } }); return { ...(r.j || {}), ok: r.status === 200 && !!(r.j && r.j.ok), limite: r.status === 429 }; },
      // etapa 7: os mesmos POSTs da página (dados do evento, pedido de agenda; CNPJ volta como 428 precisaCnpj)
      briefing: async (id, sessao, campos) => { const r = await chamar(resultadoHandler, { acao: 'briefing', sessao, ...campos }, { query: { id } }); return { ...(r.j || {}), ok: r.status === 200 && !!(r.j && r.j.ok) }; },
      disponibilidade: (id, sessao, nome, datas, extra) => chamar(resultadoHandler, { acao: 'disponibilidade', sessao, palestrantes: [nome], datas, ...extra }, { query: { id } }),
      // etapa 9: "quero contratar" é o mesmo escolher da página (tarefa para o closer)
      escolher: async (id, sessao, nome) => { const r = await chamar(resultadoHandler, { acao: 'escolher', sessao, palestrantes: [nome] }, { query: { id } }); return { ...(r.j || {}), ok: r.status === 200 && !!(r.j && r.j.ok) }; },
      curador: async (id, sessao) => chamar(resultadoHandler, { acao: 'curador', sessao, mensagem: 'Pediu para falar com a equipe pelo WhatsApp.' }, { query: { id } }),
      // a resposta do palestrante (etapa 8) volta para este WhatsApp
      vincular: async (id) => { await redis().set(`ac:wa:cur:${id}`, fone, 'EX', 90 * 86400); },
    }),
    enums: { FORMATOS, DURACOES, ESTADOS, CIDADES },
    ...(simulado ? {} : codigoPorEmail(fone)),
    enviar: (m) => saida.enviar(m),
    chat: async (corpo) => { const r = await chamar(chatHandler, corpo); if (r.status !== 200 || !r.j) throw new Error('chat ' + r.status); return r.j; },
    previa: simulado ? async () => ({ ok: true, id: 'simulada-' + Date.now() }) : (corpo) => criarPreviaCuradoria(corpo, 'wa:' + fone),
    curar: simulado ? async () => ({ ok: true, id: 'simulada-' + Date.now() }) : async (corpo, pessoa) => {
      if (!pessoa || !pessoa.doc || !pessoa.email) return { ok: false, erro: 'conta não encontrada' };
      const sessao = await sessaoDoWhats(pessoa.doc, pessoa.email);
      const r = await chamar(curarHandler, { ...corpo, sessao });
      return r.status === 200 && r.j && r.j.id ? { ok: true, id: r.j.id, sessao } : { ok: false, erro: (r.j && r.j.erro) || 'falhou' };
    },
    localizar: (f) => localizarPessoa(f),
    // evento com vários palestrantes: os temas de cada um, tirados do relato pela IA
    temas: simulado ? async ({ max = 5 }) => ({ ok: true, temas: ['19. LIDERANÇA', '16. VENDAS'].slice(0, max) }) : (d) => temasDoEvento(d),
    // a mesma decisão do /api/acesso: pode montar curadoria nova? e a empresa do comprador
    acessoAssinante: simulado ? async () => ({ podeNova: true, empresa: 'Empresa Teste' }) : async (p) => {
      const dec = await decidirAcesso(p.doc);
      const podeNova = dec.modo === 'novo' || !!dec.podeNova;
      if (!podeNova) {
        const fimTeste = await testeDaEmpresa(p.doc).catch(() => false);
        return { podeNova, erro: fimTeste ? MSG_TESTE_FIM : dec.modo === 'esgotado' ? 'A assinatura da sua empresa expirou. Fale com a PSA para renovar.' : 'Não encontrei uma assinatura ativa para a sua empresa.', assinar: '' };
      }
      const c = await dadosContato(dec.contatoId).catch(() => ({}));
      return { podeNova, empresa: (c && c.empresa) || '' };
    },
    transcrever: (mediaId, pergunta) => transcrever(mediaId, pergunta),
    lerDocumento: (mediaId, mime, nome) => lerDocumento(baixarMidia, mediaId, mime, nome),
    // pergunta livre sobre a curadoria (fim da Mesa e cartões): IA só com os dados da curadoria
    pergunta: simulado ? async () => ({ tipo: 'curadoria', resposta: 'Resposta simulada sobre a curadoria.' }) : (d) => perguntarCuradoria(d),
    registrar: (motivo, extra) => diario(motivo, { f: fone.slice(-4), ...extra }),
    // "me fale mais sobre ele": a minibio curta (a mesma da proposta) e a wiki de APRESENTAÇÃO do
    // contato do palestrante; a wiki interna nunca vai para o cliente
    // o nome pedido está na base? (mesma lista do autocomplete, cache de /api/palestrantes); null = não sei
    naBase: async (nome) => (await nomeDaBase(nome)).naBase,
    // nome pedido escrito errado / só sobrenome / homônimos: opções da base para escolher
    conferirNome: simulado ? undefined : (nome) => nomeDaBase(nome),
    sobre: simulado ? async () => ({ minibio: 'Mini bio simulada.', wiki: '' }) : async (idContato, nome = '', curadoriaId = '') => {
      // Mesa aberta antes de 16/12 não guardou o id: busca na curadoria pelo nome
      if (!/^\d+$/.test(String(idContato || '')) && curadoriaId) {
        const reg = JSON.parse((await redis().get(chave(curadoriaId))) || 'null');
        const ind = ((reg && reg.resultado && reg.resultado.indicacoes) || []).find((i) => i.nome === nome);
        idContato = ind ? String(ind.id_contato || '') : '';
      }
      if (!/^\d+$/.test(String(idContato || ''))) return { minibio: '', wiki: '', id: '' };
      const c = await hs(`/crm/v3/objects/contacts/${idContato}?properties=minibio_curta,palestrante_wiki_apresentacao_url`, 'GET');
      const p = (c && c.properties) || {};
      const wiki = String(p.palestrante_wiki_apresentacao_url || '').trim();
      return { minibio: String(p.minibio_curta || '').trim(), wiki: /^https:\/\//.test(wiki) ? wiki : '', id: String(idContato) };
    },
    equipe: async (curadoriaId = '') => { const d = await whatsDaDona(simulado ? '' : curadoriaId); return { fone: d.fone, nome: NOMES_DONAS[d.dono] || 'equipe' }; },
  };
}

// "Sou assinante" por e-mail: código de 6 números, 15 min, 5 tentativas; até 3 envios por hora por
// número e por e-mail. Só o hash do código fica no Redis.
const hashCod = (c) => crypto.createHash('sha256').update(String(c)).digest('hex');
function codigoPorEmail(fone) {
  const k = `ac:wa:cod:${fone}`;
  const conta = async (chave) => { const r = redis(); const n = await r.incr(chave); if (n === 1) await r.expire(chave, 3600); return n; };
  return {
    pedirCodigo: async (email) => {
      if ((await conta(`ac:wa:codn:${fone}`)) > 3 || (await conta(`ac:wa:codn:${email}`)) > 3) return { limite: true };
      const u = await usuarioPorEmail(email);
      if (!u) { await redis().del(k); return { ok: true }; }   // mesma resposta: não revela quem é assinante
      const cod = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
      await redis().set(k, JSON.stringify({ email: u.email, doc: u.doc, nome: u.nome, lp: u.lp, produtoLP: u.produtoLP, h: hashCod(cod), tent: 0 }), 'EX', 900);
      await enviarCodigoWhats(u.email, u.nome, cod);
      return { ok: true };
    },
    conferirCodigo: async (cod) => {
      const v = JSON.parse((await redis().get(k)) || 'null');
      if (!v) return { ok: false, restam: 0 };
      if (v.h !== hashCod(cod)) {
        v.tent++;
        if (v.tent >= 5) { await redis().del(k); return { ok: false, restam: 0 }; }
        await redis().set(k, JSON.stringify(v), 'KEEPTTL');
        return { ok: false, restam: 5 - v.tent };
      }
      await redis().del(k);
      const item = { doc: v.doc, email: v.email, nome: v.nome, lp: v.lp, produtoLP: v.produtoLP };
      await vincularFone(fone, item);
      return { ok: true, pessoa: await localizarPessoa(fone) };
    },
  };
}

// fila + trava por telefone; quem pega a trava esvazia a fila
async function tratar(fone, entrada, saida, prefixo = 'ac:wa:', simulado = false) {
  const r = redis();
  const kS = `${prefixo}s:${fone}`, kL = `${prefixo}lock:${fone}`, kF = `${prefixo}fila:${fone}`;
  await r.rpush(kF, JSON.stringify(entrada)); await r.expire(kF, 600);
  for (let volta = 0; volta < 3; volta++) {
    if (!(await r.set(kL, '1', 'PX', 120000, 'NX'))) return;
    try {
      let item;
      while ((item = await r.lpop(kF))) {
        const e = JSON.parse(item);
        let s = null;
        try { s = JSON.parse((await r.get(kS)) || 'null'); } catch (x) {}
        if (!s) s = novaSessao(fone);
        if (simulado) s.teste = true;
        try { await processar(s, e, depsReais(saida, fone, simulado)); }
        catch (err) {
          console.error('WA_FLUXO_FALHOU', fone.slice(-4), err.message); await diario('fluxo-falhou', { f: fone.slice(-4), msg: String(err.message).slice(0, 300) });
          try { await saida.enviar({ tipo: 'texto', texto: 'Tive um probleminha aqui do meu lado. Pode repetir, por favor?' }); } catch (x) {}
        }
        await r.set(kS, JSON.stringify(s), 'EX', TTL_SESSAO_S);
      }
    } finally { await r.del(kL); }
    if (!(await r.llen(kF))) return;
  }
}

// Aceitou os Termos e os nomes ainda não saíram: olha a cada 15 s, por até 4 min e meio (a função
// vive 5 min). Sem cron por minuto (a conta da Vercel pode não ter). Se passar disso, qualquer
// mensagem da pessoa olha de novo e, depois de 20 min, o Márcio chama a equipe.
async function esperarNomes(fone, waId) {
  const ini = Date.now();
  while (Date.now() - ini < 270000) {
    if (!(await redis().zscore('ac:wa:pendentes', fone))) return;
    await new Promise((ok) => setTimeout(ok, 15000));
    await tratar(fone, { tipo: 'interno', acao: 'pendente' }, saidaMeta(waId));
  }
}

// mensagem da Meta -> entrada do fluxo
export function entradaDaMeta(m) {
  if (m.type === 'text') return { tipo: 'texto', texto: m.text?.body || '' };
  if (m.type === 'interactive') {
    const b = m.interactive?.button_reply || m.interactive?.list_reply || {};
    return { tipo: 'botao', id: b.id || '', titulo: b.title || '' };
  }
  if (m.type === 'button') return { tipo: 'botao', id: m.button?.payload || '', titulo: m.button?.text || '' };
  if (m.type === 'audio') return { tipo: 'audio', mediaId: m.audio?.id || '' };
  // briefing em PDF, Word, texto ou foto (16/12/2026)
  if (m.type === 'document') return { tipo: 'documento', mediaId: m.document?.id || '', mime: m.document?.mime_type || '', nome: m.document?.filename || '', legenda: m.document?.caption || '' };
  if (m.type === 'image') return { tipo: 'documento', mediaId: m.image?.id || '', mime: m.image?.mime_type || '', nome: '', legenda: m.image?.caption || '' };
  return { tipo: 'outro', original: m.type };
}

async function corpoCru(req) {
  const partes = [];
  try { for await (const c of req) partes.push(typeof c === 'string' ? Buffer.from(c) : c); } catch (e) {}
  if (partes.length) return Buffer.concat(partes).toString('utf8');
  const b = req.body;
  return typeof b === 'string' ? b : b ? JSON.stringify(b) : '';
}

// diário curto do webhook (sem log da Vercel à mão): motivo de cada decisão, telefone só com 4 dígitos
async function diario(motivo, extra = {}) {
  try {
    const r = redis();
    await r.lpush('ac:wa:diario', JSON.stringify({ em: new Date().toISOString(), motivo, ...extra }));
    await r.ltrim('ac:wa:diario', 0, 79);
  } catch (e) {}
}

async function superAdmin(sessao) {
  const s = await lerSessao(sessao).catch(() => null);
  return s && s.superAdmin ? s : null;
}

export default async function handler(req, res) {
  const cfg = await cfgWA();
  if (req.method === 'GET') {
    const q = req.query || {};
    // agendador (n8n "Auto Curadoria WhatsApp | Pendentes", a cada 5 min): quem espera os nomes recebe a
    // Mesa assim que ficam prontos. Cada chamada responde na hora e fica olhando a fila por até 4min30
    // (a cada 20 s, enquanto houver alguém); a trava impede duas rodadas ao mesmo tempo. Só confere a
    // fila, então o "user-agent" basta como porta.
    if (q.cron === 'pendentes') {
      const seg = process.env.CRON_SECRET;
      const ok = seg ? req.headers.authorization === `Bearer ${seg}` : /vercel-cron/i.test(req.headers['user-agent'] || '');
      if (!ok) return res.status(401).json({ ok: false });
      const r = redis();
      if (!(await r.set('ac:wa:cron:trava', '1', 'EX', 285, 'NX'))) return res.status(200).json({ ok: true, rodando: true });
      const rodada = async () => {
        const ini = Date.now();
        try {
          while (Date.now() - ini < 270000) {
            const fones = await r.zrange('ac:wa:pendentes', 0, 30);
            if (!fones.length) return;
            for (const f of fones) {
              try { await tratar(f, { tipo: 'interno', acao: 'pendente' }, saidaMeta((await r.get(`ac:wa:waid:${f}`)) || f)); } catch (e) { console.error('WA_PENDENTE', f.slice(-4), e.message); }
            }
            await new Promise((ok2) => setTimeout(ok2, 20000));
          }
        } finally { await r.del('ac:wa:cron:trava').catch(() => {}); }
      };
      waitUntil(rodada());
      return res.status(200).json({ ok: true, fila: await r.zcard('ac:wa:pendentes') });
    }
    if (q['hub.mode'] === 'subscribe' && cfg.verify && q['hub.verify_token'] === cfg.verify) return res.status(200).send(String(q['hub.challenge'] || ''));
    return res.status(403).send('não');
  }
  if (req.method !== 'POST') return res.status(405).json({ erro: 'use POST' });

  const cru = await corpoCru(req);
  let b = {};
  try { b = cru ? JSON.parse(cru) : (await lerCorpo(req)); } catch (e) { return res.status(400).json({ erro: 'json' }); }

  // ── painel: configurar e simular (super admin) ──
  if (b.acao === 'config' || b.acao === 'simular' || b.acao === 'desvincular' || b.acao === 'diario') {
    const sess = await superAdmin(b.sessao);
    if (!sess) return res.status(403).json({ erro: 'só super admin' });
    if (b.acao === 'diario') return res.status(200).json({ ok: true, itens: (await redis().lrange('ac:wa:diario', 0, 39)).map((x) => JSON.parse(x)) });
    if (b.acao === 'desvincular') {
      const f = canonFone(b.fone || '').replace(/^\+/, '');
      if (!f) return res.status(400).json({ erro: 'fone: telefone' });
      const havia = await desvincularFone(f);
      await redis().del(`ac:wa:sim:s:${f}`, `ac:wa:s:${f}`);
      return res.status(200).json({ ok: true, havia });
    }
    if (b.acao === 'config') {
      const campos = {};
      for (const k of ['token', 'phoneId', 'verify', 'appSecret', 'transcricao', 'ligado', 'gatilho', 'tplResposta', 'tplIdioma']) if (typeof b[k] === 'string') campos[k] = b[k].trim();
      if (Object.keys(campos).length) await redis().hset(K_CFG_WA, campos);
      const c = await cfgWA(true);
      return res.status(200).json({ ok: true, phoneId: c.phoneId, token: c.token ? '…' + c.token.slice(-4) : '', verify: !!c.verify, appSecret: !!c.appSecret, transcricao: c.transcricao || '(board)', ligado: c.ligado, gatilho: c.gatilho, tplResposta: c.tplResposta, tplIdioma: c.tplIdioma });
    }
    const fone = canonFone(b.de || '').replace(/^\+/, '');
    if (!fone) return res.status(400).json({ erro: 'de: telefone' });
    if (b.zerar) await redis().del(`ac:wa:sim:s:${fone}`);
    const entrada = b.botao ? { tipo: 'botao', id: String(b.botao), titulo: String(b.titulo || '') } : { tipo: 'texto', texto: String(b.texto || 'oi') };
    const saida = saidaSimulada();
    await tratar(fone, entrada, saida, 'ac:wa:sim:', !b.real);
    const s = JSON.parse((await redis().get(`ac:wa:sim:s:${fone}`)) || 'null');
    return res.status(200).json({ ok: true, enviadas: saida.enviadas, estado: s && { fase: s.fase, modo: s.modo, produto: s.produto, campo: s.campo, pessoa: s.pessoa && s.pessoa.fonte, slots: s.slots, previa: s.previa, curadoria: s.curadoria } });
  }

  // ── Meta ──
  if (!assinaturaOk(cru, req.headers['x-hub-signature-256'], cfg.appSecret)) {
    await diario('assinatura', { tam: cru.length, temCab: !!req.headers['x-hub-signature-256'] });
    return res.status(401).json({ erro: 'assinatura' });
  }
  res.status(200).json({ ok: true });
  const resumo = (b.entry || []).flatMap((e) => (e.changes || []).map((c) => ({ campo: c.field, num: String(c.value?.metadata?.phone_number_id || ''), msgs: (c.value?.messages || []).length, st: (c.value?.statuses || []).length })));
  if (resumo.some((x) => x.msgs)) waitUntil(diario('recebido', { ligado: cfg.ligado, nosso: cfg.phoneId, resumo }));
  if (!cfg.ligado) return;
  const trabalhos = [];
  for (const ent of b.entry || []) {
    for (const ch of ent.changes || []) {
      const v = ch.value || {};
      // a WABA pode ter outros números (ex.: os dos Farmers no HubSpot): o webhook recebe todos,
      // mas o Márcio só responde ao número da Auto Curadoria. Sem phoneId configurado, não responde nada.
      if (String(v.metadata?.phone_number_id || '') !== String(cfg.phoneId || '')) continue;
      for (const st of v.statuses || []) if (st.status === 'failed') { console.error('WA_ENVIO_FALHOU', String(st.recipient_id || '').slice(-4), JSON.stringify(st.errors || []).slice(0, 300)); trabalhos.push(diario('envio-falhou', { f: String(st.recipient_id || '').slice(-4), msg: JSON.stringify(st.errors || []).slice(0, 300) })); }
      for (const m of v.messages || []) {
        trabalhos.push((async () => {
          const r = redis();
          if (!(await r.set(`ac:wa:msg:${m.id}`, '1', 'EX', 86400, 'NX'))) return;   // a Meta reenvia: trata uma vez só
          const fone = canonFone(m.from).replace(/^\+/, '');
          const entrada = entradaDaMeta(m);
          if (!(await r.exists(`ac:wa:s:${fone}`)) && !portaDeEntrada(entrada, cfg.gatilho)) { await diario('porta', { f: fone.slice(-4), tipo: entrada.tipo }); return; }   // não é da Auto Curadoria: fica com o HubSpot
          await diario('entrou', { f: fone.slice(-4), tipo: entrada.tipo });
          // freio contra robô do outro lado (anti-loop): mais de 20 mensagens por minuto, ignora
          const n = await r.incr(`ac:wa:ritmo:${fone}`); if (n === 1) await r.expire(`ac:wa:ritmo:${fone}`, 60);
          if (n > 20) return;
          marcarLido(m.id);
          await r.set(`ac:wa:waid:${fone}`, m.from, 'EX', 30 * 86400);
          await r.set(`ac:wa:ultima:${fone}`, String(Date.now()), 'EX', 23 * 3600);   // janela da Meta (24 h) para mensagem livre   // o cron responde para o mesmo número da Meta
          await tratar(fone, entrada, saidaMeta(m.from));
          await esperarNomes(fone, m.from);
        })().catch((e) => { console.error('WA_MSG_FALHOU', e.message); return diario('erro', { msg: String(e.message).slice(0, 200) }); }));
      }
    }
  }
  if (trabalhos.length) waitUntil(Promise.all(trabalhos));
}
