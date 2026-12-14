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
import { redis, whatsDaDona, lerCorpo } from './_lib.js';
import { lerSessao, sessaoDoWhats } from './_auth.js';
import { criarPreviaCuradoria } from './_previa.js';
import chatHandler from './chat.js';
import curarHandler from './curar.js';
import { cfgWA, K_CFG_WA, assinaturaOk, saidaMeta, saidaSimulada, marcarLido, transcrever } from './_wa.js';
import { localizarPessoa, canonFone } from './_wa-pessoa.js';
import { processar, novaSessao, TTL_SESSAO_S } from './_wa-fluxo.js';

const NOMES_DONAS = { '80454582': 'Katyeli' };

// chama um handler da própria API sem passar pela rede
function chamar(handler, body) {
  return new Promise((ok, falha) => {
    const res = {
      statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; },
      json(j) { ok({ status: this.statusCode, j }); return this; }, end() { ok({ status: this.statusCode, j: null }); return this; },
    };
    Promise.resolve(handler({ method: 'POST', body, headers: {}, query: {} }, res)).catch(falha);
  });
}

function depsReais(saida, fone, simulado = false) {
  return {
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
    transcrever: (mediaId, pergunta) => transcrever(mediaId, pergunta),
    equipe: async () => { const d = await whatsDaDona(''); return { fone: d.fone, nome: NOMES_DONAS[d.dono] || 'equipe' }; },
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
          console.error('WA_FLUXO_FALHOU', fone.slice(-4), err.message);
          try { await saida.enviar({ tipo: 'texto', texto: 'Tive um probleminha aqui do meu lado. Pode repetir, por favor?' }); } catch (x) {}
        }
        await r.set(kS, JSON.stringify(s), 'EX', TTL_SESSAO_S);
      }
    } finally { await r.del(kL); }
    if (!(await r.llen(kF))) return;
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
  return { tipo: 'outro', original: m.type };
}

async function corpoCru(req) {
  const partes = [];
  try { for await (const c of req) partes.push(typeof c === 'string' ? Buffer.from(c) : c); } catch (e) {}
  if (partes.length) return Buffer.concat(partes).toString('utf8');
  const b = req.body;
  return typeof b === 'string' ? b : b ? JSON.stringify(b) : '';
}

async function superAdmin(sessao) {
  const s = await lerSessao(sessao).catch(() => null);
  return s && s.superAdmin ? s : null;
}

export default async function handler(req, res) {
  const cfg = await cfgWA();
  if (req.method === 'GET') {
    const q = req.query || {};
    if (q['hub.mode'] === 'subscribe' && cfg.verify && q['hub.verify_token'] === cfg.verify) return res.status(200).send(String(q['hub.challenge'] || ''));
    return res.status(403).send('não');
  }
  if (req.method !== 'POST') return res.status(405).json({ erro: 'use POST' });

  const cru = await corpoCru(req);
  let b = {};
  try { b = cru ? JSON.parse(cru) : (await lerCorpo(req)); } catch (e) { return res.status(400).json({ erro: 'json' }); }

  // ── painel: configurar e simular (super admin) ──
  if (b.acao === 'config' || b.acao === 'simular') {
    const sess = await superAdmin(b.sessao);
    if (!sess) return res.status(403).json({ erro: 'só super admin' });
    if (b.acao === 'config') {
      const campos = {};
      for (const k of ['token', 'phoneId', 'verify', 'appSecret', 'transcricao', 'ligado']) if (typeof b[k] === 'string') campos[k] = b[k].trim();
      if (Object.keys(campos).length) await redis().hset(K_CFG_WA, campos);
      const c = await cfgWA(true);
      return res.status(200).json({ ok: true, phoneId: c.phoneId, token: c.token ? '…' + c.token.slice(-4) : '', verify: !!c.verify, appSecret: !!c.appSecret, transcricao: c.transcricao || '(board)', ligado: c.ligado });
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
  if (!assinaturaOk(cru, req.headers['x-hub-signature-256'], cfg.appSecret)) return res.status(401).json({ erro: 'assinatura' });
  res.status(200).json({ ok: true });
  if (!cfg.ligado) return;
  const trabalhos = [];
  for (const ent of b.entry || []) {
    for (const ch of ent.changes || []) {
      const v = ch.value || {};
      for (const st of v.statuses || []) if (st.status === 'failed') console.error('WA_ENVIO_FALHOU', String(st.recipient_id || '').slice(-4), JSON.stringify(st.errors || []).slice(0, 300));
      for (const m of v.messages || []) {
        trabalhos.push((async () => {
          const r = redis();
          if (!(await r.set(`ac:wa:msg:${m.id}`, '1', 'EX', 86400, 'NX'))) return;   // a Meta reenvia: trata uma vez só
          const fone = canonFone(m.from).replace(/^\+/, '');
          // freio contra robô do outro lado (anti-loop): mais de 20 mensagens por minuto, ignora
          const n = await r.incr(`ac:wa:ritmo:${fone}`); if (n === 1) await r.expire(`ac:wa:ritmo:${fone}`, 60);
          if (n > 20) return;
          marcarLido(m.id);
          await tratar(fone, entradaDaMeta(m), saidaMeta(m.from));
        })().catch((e) => console.error('WA_MSG_FALHOU', e.message)));
      }
    }
  }
  if (trabalhos.length) waitUntil(Promise.all(trabalhos));
}
