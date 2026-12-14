// ── Conversa da Auto Curadoria pelo WhatsApp (desenho de 14/12/2026) ──
// É a mesma conversa da LP grátis (gratis.html), só que do lado do servidor: o estado que lá fica
// no navegador aqui fica no Redis, por telefone (api/wa.js). O Márcio é o mesmo /api/chat, com as
// mesmas travas; o que muda é a tela: atalhos e chips viram botões (até 3) ou lista (até 10).
//
// Etapas prontas: 1 (chega e diz oi, localiza pelo número), 2 (conta o evento, texto ou áudio),
// 3 (confere o resumo) e o começo da 4 (monta a prévia e pede o e-mail de quem é novo).
// Próximas (ver o desenho): cadastro e Termos (4-5), Mesa (6), agenda (7-9), Completa.
//
// Tudo que fala com o mundo entra por `deps` (os testes trocam por dublês):
//   enviar(m)  chat(corpo)  previa(corpo)  localizar(fone)  transcrever(mediaId, pergunta)  equipe()

export const ORC = 'De R$5.001,00 até R$10.000,00';
export const PULAR = ['orcamento', 'empresaPalestra', 'documento', 'empresa', 'formato', 'data', 'localEvento', 'estado', 'cidade', 'horario', 'duracao', 'vendaIngresso'];
const ABERTURA = 'Como posso te chamar?';
const OK_RESUMO = 'Está certo, pode montar';
const TETO_MIN = 2000, TETO_ESS = 10000;
const ATALHOS_ORC = ['Até R$ 5 mil', 'Até R$ 10 mil', 'Até R$ 20 mil', 'Até R$ 50 mil', 'Mais de R$ 50 mil'];
const ATALHOS_ORC_ESS = ['Até R$ 3 mil', 'Até R$ 5 mil', 'Até R$ 8 mil', 'Até R$ 10 mil'];
const MSG_MONTANDO = 'Perfeito! Já tenho tudo o que preciso e estou montando os seus nomes.';
const BOAS_VINDAS = 'Oi! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Me conta o seu evento e eu te mostro 5 palestrantes com o porquê de cada um, aqui mesmo. Pode ser por texto ou por áudio.';
const PRODUTOS = 'Por onde você quer começar?\n\n*Curadoria Grátis*: busco no banco inteiro da PSA.\n*Essencial*: só palestrantes com cachê até R$ 10 mil.';
export const TTL_SESSAO_S = 14 * 24 * 3600;   // some no meio e volta: o Márcio retoma por 14 dias

export function novaSessao(fone) {
  return { fone, criado: Date.now(), em: Date.now(), fase: 'inicio', produto: '', hist: [], slots: {}, campo: '', widget: null, opcoes: {}, teto: 0, tetoMais: false, confirmou: false, previa: null, pessoa: null };
}

// ── utilidades (mesmas regras da LP) ──
const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
export function ehConfirmacao(v) {
  const t = semAcento(v).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 80) return false;
  if (/\b(nao|errad\w*|mud\w*|troc\w*|corrig\w*|ajust\w*|verdade|mas|porem|so que|falt\w*|alter\w*|tira\w*|coloc\w*|inclu\w*|acrescent\w*)\b/.test(t)) return false;
  return /\b(sim|s|ok|okay|certo|certinho|isso|exato|exatamente|correto|perfeito|confirmo|confirmado|otimo|beleza|blz|show|top|massa|legal|bom|fechado|bora|vamos|pode|manda|segue|seguir|monta|montar|gera|gerar|tudo certo|ta bom|esta bom)\b/.test(t);
}
export function lerValor(t) {
  const x = String(t || '').toLowerCase().replace(/r\$/g, ' ');
  const m = x.match(/(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(mil\b|k\b)?/);
  if (!m) return 0;
  let n = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
  if (!(n > 0)) return 0;
  if (m[2] || n < 100) n *= 1000;
  return Math.round(n);
}
const fmtTeto = (v) => (v % 1000 === 0 ? `R$ ${v / 1000} mil` : `R$ ${Number(v).toLocaleString('pt-BR')}`);
const textoTeto = (s) => `${s.tetoMais ? 'mais de ' : 'até '}${fmtTeto(s.teto)}`;
const tetoEnvio = (s) => (s.teto ? s.teto + (s.tetoMais ? 1 : 0) : 0);
// "1. LIDERANÇA E GESTÃO" -> "Liderança e gestão" (sigla curta fica: SIPAT)
export function rotulo(v) {
  const t = String(v || '').replace(/^\d+\.\s*/, '').trim();
  if (t !== t.toUpperCase() || /^(SIPAT|SIPATMA|CIPA|ESG|DEI|LGPD|TI|RH|IA|ODS|ONU|NR|SST|PcD|LGBTQIA\+?)$/.test(t)) return t;   // mesmas SIGLAS da LP
  return t.charAt(0) + t.slice(1).toLowerCase();
}
const briefingTexto = (s) => [s.resumoEvento ? 'RESUMO DO EVENTO (já com as correções do cliente): ' + s.resumoEvento : '', s.contexto || ''].filter(Boolean).join('\n\n');
function linhasResumo(s) {
  const sl = s.slots || {}, l = [];
  const ev = String(sl.resumoEvento || sl.contexto || '').replace(/\s+/g, ' ').trim();
  if (ev) l.push('• Evento: ' + ev);
  if (sl.data) l.push('• Data: ' + sl.data.split('-').reverse().join('/'));
  if (sl.formato) l.push('• Formato: ' + sl.formato);
  const obj = [sl.motivacao, sl.sentimento].filter(Boolean).join(' · '); if (obj) l.push('• Objetivo: ' + obj);
  const tema = [rotulo(sl.macroTema), sl.microTema].filter(Boolean).join(' · '); if (tema) l.push('• Tema: ' + tema);
  if (sl.publicoAlvo) l.push('• Público: ' + sl.publicoAlvo);
  const pal = String(sl.palestranteDesejado || '').trim();
  l.push('• Palestrante: ' + (pal && !/^aceito sugest/i.test(pal) ? pal : 'sem nome definido, eu sugiro'));
  if (s.teto) l.push('• Cachê: ' + textoTeto(s));
  return l.join('\n');
}
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// ── tela -> WhatsApp ──
// Guarda em s.opcoes o valor exato de cada id, para a resposta voltar igual a um toque no chip da LP.
export function telaWhats(s, texto, w) {
  s.opcoes = {};
  const opc = (valores, rot = rotulo) => valores.map((v, i) => { s.opcoes['op' + i] = v; return { id: 'op' + i, titulo: rot(v), desc: rot(v).length > 24 ? rot(v) : '' }; });
  if (!w) return [{ tipo: 'texto', texto }];
  let valores = [];
  if (Array.isArray(w.opcoes) && w.opcoes.length && /^chips/.test(w.tipo || '')) {
    // os sugeridos pela IA (destaque) primeiro
    const d = (w.destaque || []).filter((x) => w.opcoes.includes(x));
    valores = [...d, ...w.opcoes.filter((x) => !d.includes(x))];
  } else if (Array.isArray(w.atalhos) && w.atalhos.length) valores = w.atalhos;
  const livre = w.tipo !== 'chips';   // chips fechados: só a lista; o resto aceita texto também
  if (w.tipo === 'data') texto += '\n\n_Pode escrever a data, ex.: 15/03._';
  if (!valores.length) return [{ tipo: 'texto', texto }];
  if (valores.length <= 3) return [{ tipo: 'botoes', texto, botoes: opc(valores) }];
  let linhas = opc(valores.slice(0, 10));
  if (valores.length > 10) { linhas = linhas.slice(0, 9); linhas.push({ id: 'outro', titulo: 'Outra opção', desc: 'Escreva com as suas palavras' }); }
  if (livre && valores.length <= 10) texto += '\n\n_Se preferir, escreva com as suas palavras._';
  return [{ tipo: 'lista', texto, botao: 'Ver opções', linhas }];
}

// ── entrada do cliente -> texto ──
// entrada: {tipo:'texto'|'botao'|'audio'|'outro', texto?, id?, titulo?, mediaId?}
async function lerEntrada(s, e, deps) {
  if (e.tipo === 'botao') {
    if (s.opcoes && s.opcoes[e.id] != null) return { valor: s.opcoes[e.id], id: e.id };
    return { valor: e.titulo || '', id: e.id };
  }
  if (e.tipo === 'audio') {
    const pergunta = ([...s.hist].reverse().find((m) => m.role === 'santiago') || {}).content || '';
    const t = await deps.transcrever(e.mediaId, pergunta).catch(() => ({ ok: false }));
    if (!t.ok || !t.texto) return { erroAudio: t.erro || 'falhou' };
    return { valor: t.texto, audio: true };
  }
  if (e.tipo === 'texto') {
    const v = String(e.texto || '').trim();
    // escreveu exatamente uma das opções mostradas: vale o valor exato
    const hit = Object.entries(s.opcoes || {}).find(([, val]) => semAcento(rotulo(val)) === semAcento(v) || semAcento(val) === semAcento(v));
    return { valor: hit ? hit[1] : v };
  }
  return { outro: true };
}

const QUER_EQUIPE = /^(falar com (a |uma |um )?(equipe|atendente|algu[eé]m|humano|pessoa|consultor\w*)|atendente|humano|quero falar com (uma pessoa|algu[eé]m|a equipe))\W*$/i;
const RECOMECAR = /^(recome[cç]ar|come[cç]ar de novo|reiniciar|nova curadoria|zerar)\W*$/i;

async function falar(s, deps, texto, w = null) {
  s.hist.push({ role: 'santiago', content: texto });
  for (const m of telaWhats(s, texto, w)) await deps.enviar(m);
}

async function equipe(s, deps) {
  const q = await deps.equipe().catch(() => null);
  await deps.enviar({ tipo: 'texto', texto: `Claro! A ${q?.nome || 'nossa equipe'} da PSA te atende por aqui${q?.fone ? ' neste WhatsApp:' : '.'} Se quiser, eu sigo com a sua curadoria também, é só me responder.` });
  if (q?.fone) await deps.enviar({ tipo: 'contato', nome: `${q.nome || 'Equipe'} · PSA`, fone: q.fone });
  s.pediuEquipe = Date.now();
}

/** Processa uma mensagem do cliente. Muda `s` (o chamador salva). */
export async function processar(s, e, deps) {
  s.em = Date.now();
  if (e.tipo === 'botao' && e.id === 'equipe') return equipe(s, deps);
  if (e.tipo === 'texto' && QUER_EQUIPE.test(String(e.texto || '').trim())) return equipe(s, deps);
  if (e.tipo === 'texto' && RECOMECAR.test(String(e.texto || '').trim())) {
    const pessoa = s.pessoa; Object.assign(s, novaSessao(s.fone), { pessoa });
    return inicio(s, { tipo: 'outro' }, deps, true);
  }
  if (s.fase === 'inicio') return inicio(s, e, deps);

  const r = await lerEntrada(s, e, deps);
  if (r.erroAudio) return deps.enviar({ tipo: 'texto', texto: r.erroAudio === 'longo' ? 'Esse áudio ficou longo demais para mim (até uns 4 minutos). Pode mandar em partes ou escrever?' : 'Não consegui ouvir esse áudio. Pode mandar de novo ou escrever?' });
  if (r.outro) return deps.enviar({ tipo: 'texto', texto: 'Por aqui eu entendo texto e áudio. Pode me escrever ou mandar um áudio?' });
  if (r.id === 'outro') return deps.enviar({ tipo: 'texto', texto: 'Pode escrever com as suas palavras.' });

  if (s.fase === 'produto') return escolherProduto(s, r.valor, r.id, deps);
  if (s.fase === 'assinante') return deps.enviar({ tipo: 'botoes', texto: 'Ainda estou terminando a ligação dos assinantes por aqui. Enquanto isso, entre pela ferramenta: https://lps.profissionaissa.com/auto-curadoria-briefing\n\nSe quiser, monte uma curadoria comigo agora:', botoes: [{ id: 'p:gratis', titulo: 'Curadoria Grátis' }, { id: 'p:essencial', titulo: 'Essencial até 10 mil' }] }).then(() => { s.fase = 'produto'; });
  if (s.fase === 'conversa') return responder(s, r.valor, r.id, deps);
  if (s.fase === 'montando' || s.fase === 'cadastro') return responder(s, r.valor, r.id, deps);
  return deps.enviar({ tipo: 'texto', texto: 'Estou com a sua curadoria aqui. Se quiser começar outra, escreva "recomeçar".' });
}

// ── etapa 1: chega e diz oi ──
async function inicio(s, e, deps, recomeco = false) {
  if (!s.pessoa) s.pessoa = await deps.localizar(s.fone).catch(() => ({ fonte: 'nenhuma' }));
  const p = s.pessoa || {}, nome = primeiroNome(p.nome);
  // mandou o evento já na primeira mensagem: guarda e usa quando o Márcio pedir o relato
  const t = e.tipo === 'texto' ? String(e.texto || '').trim() : '';
  if (t.length >= 60 && !s.relatoInicial) s.relatoInicial = t;
  if (e.tipo === 'audio' && e.mediaId) s.audioInicial = e.mediaId;
  // (Renato, 14/12/2026) o WhatsApp identifica o produto da pessoa e faz IGUAL ao produto:
  //  - assinante (usuário da ferramenta, Completa ou Essencial paga): a conversa da ferramenta
  //    (Santiago, briefing completo, /api/curar com a sessão dele: assinatura e limites do produto);
  //  - conta da LP: o produto da conta (Grátis ou Essencial), sem perguntar de novo;
  //  - ninguém: escolhe Grátis ou Essencial, como na LP.
  if (p.fonte === 'ferramenta') {
    s.modo = 'ferramenta';
    s.produto = p.produto === 'essencial' ? 'essencial' : 'completa';
    const nomeProd = s.produto === 'essencial' ? 'Auto Curadoria Essencial' : 'Auto Curadoria';
    await deps.enviar({ tipo: 'texto', texto: `${recomeco ? 'Vamos lá' : 'Oi'}, ${nome || 'tudo bem'}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Vi que você é assinante da ${nomeProd}: vamos montar uma curadoria nova? Pode me contar por texto ou por áudio.` });
    return comecarConversa(s, deps);
  }
  if (p.fonte === 'lp' && !recomeco) {
    s.modo = 'lp';
    s.produto = p.produto === 'essencial' ? 'essencial' : 'gratis';
    await deps.enviar({ tipo: 'texto', texto: `Oi, ${nome || 'tudo bem'}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Vi que você já tem acesso à Curadoria ${s.produto === 'essencial' ? 'Essencial' : 'Grátis'}: vamos montar uma curadoria? Pode me contar por texto ou por áudio.` });
    return comecarConversa(s, deps);
  }
  s.modo = 'lp';
  const ola = nome ? `Oi, ${nome}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Me conta o seu evento e eu te mostro 5 palestrantes com o porquê de cada um, aqui mesmo. Pode ser por texto ou por áudio.` : BOAS_VINDAS;
  s.fase = 'produto';
  // escreveu o produto na primeira mensagem ("quero a essencial"): já segue
  const doTexto = /essencial/i.test(t) ? 'essencial' : /gr[aá]tis|gratuit/i.test(t) ? 'gratis' : '';
  if (doTexto && !recomeco) { await deps.enviar({ tipo: 'texto', texto: ola }); return escolherProduto(s, doTexto, 'p:' + doTexto, deps); }
  return deps.enviar({ tipo: 'botoes', texto: `${recomeco ? 'Combinado, começamos de novo.\n\n' : ola + '\n\n'}${PRODUTOS}`,
    botoes: [{ id: 'p:gratis', titulo: 'Curadoria Grátis' }, { id: 'p:essencial', titulo: 'Essencial até 10 mil' }, { id: 'p:assinante', titulo: 'Sou assinante' }] });
}

async function escolherProduto(s, valor, id, deps) {
  const v = semAcento(`${id || ''} ${valor || ''}`);
  let prod = /assinante/.test(v) ? 'assinante' : /essencial/.test(v) ? 'essencial' : /gratis|gratuit/.test(v) ? 'gratis' : '';
  if (!prod) {
    // contou o evento em vez de escolher: segue na Grátis (base inteira) e guarda o relato
    if (String(valor || '').length >= 60) { s.relatoInicial = s.relatoInicial || valor; prod = 'gratis'; }
    else return deps.enviar({ tipo: 'botoes', texto: 'Só para eu saber onde buscar: Grátis (banco inteiro) ou Essencial (cachê até R$ 10 mil)?', botoes: [{ id: 'p:gratis', titulo: 'Curadoria Grátis' }, { id: 'p:essencial', titulo: 'Essencial até 10 mil' }, { id: 'p:assinante', titulo: 'Sou assinante' }] });
  }
  if (prod === 'assinante') {
    s.fase = 'assinante';
    return deps.enviar({ tipo: 'texto', texto: 'Não achei este WhatsApp na conta de nenhum assinante. Qual o e-mail que você usa na Auto Curadoria?' });
  }
  s.produto = prod;
  return comecarConversa(s, deps);
}

async function comecarConversa(s, deps) {
  s.fase = 'conversa';
  const p = s.pessoa || {};
  if (s.modo === 'ferramenta') {
    // igual ao iniciarChat da ferramenta: nome, empresa, e-mail e telefone já vêm da conta
    s.slots = { nome: p.nome || '', email: p.email || '', telefone: s.fone, ...(p.empresa ? { empresa: p.empresa } : {}) };
    if (s.produto === 'essencial') s.slots.orcamento = ORC;   // Essencial: nunca pergunta orçamento (vale o teto)
    s.campo = '';
    if (s.relatoInicial) { s.hist.push({ role: 'user', content: s.relatoInicial }); delete s.relatoInicial; }
    return turno(s, deps);
  }
  s.slots = { orcamento: ORC, telefone: s.fone };   // o WhatsApp já é o contato
  if (p.email && /@/.test(p.email)) s.slots.email = p.email;
  if (p.nome) {
    // já sabemos o nome: é como se a pessoa tivesse respondido "como posso te chamar?"
    s.hist.push({ role: 'santiago', content: ABERTURA }, { role: 'user', content: p.nome });
    s.campo = 'nome';
    return turno(s, deps);
  }
  s.campo = 'nome';
  return falar(s, deps, ABERTURA);
}

// ── etapa 2: conversa com o Márcio (igual ao responder() da LP) ──
async function responder(s, valor, id, deps) {
  if (s.modo === 'ferramenta') return responderAssinante(s, valor, deps);
  if (s.campo === 'orcamentoLP') return respOrcamento(s, valor, deps);
  if (s.campo === 'confirmar' && /(or[cç]amento|cach[eê]|invest|verba|valor|\bmil\b|r\$)/i.test(String(valor || '')) && lerValor(valor)) return respOrcamento(s, valor, deps);
  if (s.campo === 'confirmar') {
    if (valor === OK_RESUMO || id === 'ok' || ehConfirmacao(valor)) {
      s.hist.push({ role: 'user', content: valor });
      s.confirmou = true; s.campo = '';
      return comecarPrevia(s, deps);
    }
    s.campo = 'correcao';
  }
  s.hist.push({ role: 'user', content: valor || '(prefiro pular esta pergunta)' });
  return turno(s, deps);
}

async function turno(s, deps) {
  if (s.modo === 'ferramenta') return turnoAssinante(s, deps);
  const j = await deps.chat({ historico: s.hist, slots: s.slots, campoRespondido: s.campo, pular: PULAR, persona: 'marcio', continuacao: false, evento: false })
    .catch(() => ({ erro: true, mensagem: 'Tive um probleminha aqui do meu lado. Pode repetir, por favor?', slots: s.slots, widget: s.widget }));
  s.slots = j.slots || s.slots;
  if (!s.slots.orcamento) s.slots.orcamento = ORC;
  if (!s.slots.telefone) s.slots.telefone = s.fone;
  // acabou a conversa do evento: orçamento, resumo e prévia ANTES de pedir o e-mail (igual à LP)
  const fimEvento = !j.erro && (j.completo || (j.widget && j.widget.campo === 'email'));
  if (!s.previa && fimEvento) {
    s.previaPendente = { mensagem: j.mensagem || '', widget: j.widget || null };
    if (!s.teto) return pedirOrcamento(s, deps);
    if (!s.confirmou) return pedirConfirmacao(s, deps);
    return comecarPrevia(s, deps);
  }
  s.widget = j.widget || null; s.campo = (j.widget && j.widget.campo) || '';
  // o Márcio pede o relato e a pessoa já tinha contado o evento: responde por ela
  if (s.campo === 'relato' && (s.relatoInicial || s.audioInicial)) {
    s.hist.push({ role: 'santiago', content: j.mensagem || '' });
    let relato = s.relatoInicial;
    if (!relato && s.audioInicial) { const t = await deps.transcrever(s.audioInicial, j.mensagem || '').catch(() => ({})); relato = t.texto || ''; }
    delete s.relatoInicial; delete s.audioInicial;
    if (relato) { s.hist.push({ role: 'user', content: relato }); return turno(s, deps); }
    s.hist.pop();
  }
  if (j.completo) {
    if (j.mensagem) s.hist.push({ role: 'santiago', content: j.mensagem });
    return conversaCompleta(s, deps);
  }
  if (j.mensagem) {
    s.hist.push({ role: 'santiago', content: j.mensagem });
    for (const m of telaWhats(s, j.mensagem, j.erro ? null : s.widget)) await deps.enviar(m);
  }
  if (j.equipe) await deps.enviar({ tipo: 'botoes', texto: 'Se preferir, uma pessoa da nossa equipe te atende.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
}

// ── orçamento (Márcio, 10/12) ──
async function pedirOrcamento(s, deps) {
  const ess = s.produto === 'essencial';
  s.campo = 'orcamentoLP';
  return falar(s, deps, ess ? 'Última pergunta sobre o evento: quanto você pode investir no cachê? Na Essencial eu busco palestrantes até R$ 10 mil.' : 'Última pergunta sobre o evento: quanto você pode investir no cachê do palestrante?',
    { campo: 'orcamentoLP', tipo: 'texto', atalhos: ess ? ATALHOS_ORC_ESS : ATALHOS_ORC });
}
async function respOrcamento(s, valor, deps) {
  s.hist.push({ role: 'user', content: valor });
  const v = lerValor(valor);
  let m = '';
  if (!v) m = 'Me diz um valor aproximado, tipo 15 mil.';
  else if (v < TETO_MIN) m = 'Com menos de R$ 2 mil fica difícil trazer um palestrante com cachê. Se der para chegar a uns R$ 3 mil, eu busco nomes até esse valor.';
  if (m) return falar(s, deps, m, { campo: 'orcamentoLP', tipo: 'texto', atalhos: s.produto === 'essencial' ? ATALHOS_ORC_ESS : ATALHOS_ORC });
  s.teto = v;
  s.tetoMais = /\b(mais de|acima de|a partir de|sem limite)\b/i.test(String(valor || ''));
  if (s.produto === 'essencial' && (v > TETO_ESS || s.tetoMais)) {
    s.teto = TETO_ESS; s.tetoMais = false;
    await falar(s, deps, 'Na Essencial eu trago palestrantes com cachê até R$ 10 mil, então vou buscar até esse valor. Se quiser nomes acima disso, a Curadoria Grátis busca no banco inteiro.');
  }
  s.campo = '';
  if (s.confirmou) return comecarPrevia(s, deps);
  return pedirConfirmacao(s, deps);
}

// ── etapa 3: confere o resumo ──
async function pedirConfirmacao(s, deps) {
  s.campo = 'confirmar';
  const texto = 'Antes de eu montar, confere se entendi direito:\n' + linhasResumo(s) + '\n\nEstá certo? Se algo estiver errado, me escreve o que mudar.';
  s.hist.push({ role: 'santiago', content: texto });
  s.opcoes = { ok: OK_RESUMO };
  return deps.enviar({ tipo: 'botoes', texto, botoes: [{ id: 'ok', titulo: 'Está certo, pode montar' }, { id: 'ajustar', titulo: 'Quero ajustar' }] });
}

// ── etapa 4 (começo): monta a prévia e, enquanto isso, pede o e-mail de quem é novo ──
async function comecarPrevia(s, deps) {
  if (s.previa) return;
  s.fase = 'montando';
  await falar(s, deps, MSG_MONTANDO);
  const sl = s.slots || {};
  const corpo = {
    nome: sl.nome, macroTema: sl.macroTema, macroTemaSecundario: sl.macroTemaSecundario || '', microTema: sl.microTema || '',
    publicoAlvo: sl.publicoAlvo, motivacao: sl.motivacao, sentimento: sl.sentimento, palestranteDesejado: sl.palestranteDesejado || '',
    formato: sl.formato || '', data: sl.data || '', horario: sl.horario || '', duracao: sl.duracao || '',
    localEvento: sl.localEvento || '', cidade: sl.cidade || '', local: sl.estado || '', vendaIngresso: sl.vendaIngresso || '',
    briefing: briefingTexto(sl), tetoCache: tetoEnvio(s), produto: s.produto === 'essencial' ? 'essencial' : '', origem: 'whatsapp',
  };
  const r = await deps.previa(corpo).catch((e) => ({ ok: false, erro: e.message }));
  s.previa = r && r.ok && r.id ? { estado: 'gerando', id: r.id, em: Date.now() } : { estado: 'falhou', em: Date.now() };
  // quem já foi localizado com e-mail pula o cadastro (etapa 4 do desenho)
  const p = s.previaPendente || {};
  s.previaPendente = null;
  if (s.slots.email) return conversaCompleta(s, deps);
  s.fase = 'cadastro';
  s.widget = p.widget || { campo: 'email', tipo: 'texto' }; s.campo = 'email';
  const msg = 'Enquanto eu cruzo o seu evento com a nossa base (leva uns 3 minutos), já vamos adiantando o seu acesso. ' +
    (p.mensagem || 'Qual o seu e-mail da empresa? É por ele que você acessa a sua curadoria também pelo computador.');
  return falar(s, deps, msg);
}

// conversa terminada (e-mail em mãos). Cadastro, Termos e os nomes: próxima etapa do desenho.
async function conversaCompleta(s, deps) {
  s.fase = 'cadastro'; s.campo = ''; s.completo = true;
  if (!s.previa) return comecarPrevia(s, deps);
  if (deps.cadastro) return deps.cadastro(s);
  return deps.enviar({ tipo: 'texto', texto: 'Anotado! Estou terminando de montar os seus nomes e já te mando tudo por aqui.' });
}

// ── Assinante (Completa ou Essencial paga): a conversa da ferramenta (chatTurno/chatFinaliza) ──
const ATALHOS_TETO = ['Até R$ 3 mil', 'Até R$ 5 mil', 'Até R$ 8 mil', 'Até R$ 10 mil'];
async function responderAssinante(s, valor, deps) {
  if (s.fase === 'curando') return deps.enviar({ tipo: 'texto', texto: 'Estou montando a sua curadoria. Assim que ficar pronta, te mando aqui.' });
  if (s.campo === 'tetoEssencial') return responderTeto(s, valor, deps);
  s.hist.push({ role: 'user', content: valor || '(prefiro pular esta pergunta)' });
  return turnoAssinante(s, deps);
}
async function turnoAssinante(s, deps) {
  if (s.produto === 'essencial') s.slots.orcamento = ORC;
  const j = await deps.chat({ historico: s.hist, slots: s.slots, campoRespondido: s.campo,
    pular: [...(s.slots.macroTema ? ['macroTema', 'microTema'] : []), ...(s.produto === 'essencial' ? ['orcamento'] : [])],
    evento: false, continuacao: true })
    .catch(() => ({ erro: true, mensagem: 'Tive um probleminha aqui. Pode repetir, por favor?', slots: s.slots, widget: s.widget }));
  s.slots = j.slots || s.slots;
  if (!s.slots.telefone) s.slots.telefone = s.fone;
  if (j.completo) {
    if (j.mensagem) { s.hist.push({ role: 'santiago', content: j.mensagem }); await deps.enviar({ tipo: 'texto', texto: j.mensagem }); }
    if (s.produto === 'essencial' && !s.teto) return perguntarTeto(s, deps);
    return finalizarAssinante(s, deps);
  }
  s.widget = j.widget || null; s.campo = (j.widget && j.widget.campo) || '';
  if (j.mensagem) {
    s.hist.push({ role: 'santiago', content: j.mensagem });
    for (const m of telaWhats(s, j.mensagem, j.erro ? null : s.widget)) await deps.enviar(m);
  }
  if (j.equipe) await deps.enviar({ tipo: 'botoes', texto: 'Se preferir, uma pessoa da nossa equipe te atende.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
}
async function perguntarTeto(s, deps, msg) {
  s.campo = 'tetoEssencial';
  return falar(s, deps, msg || 'Última pergunta: quanto você pode investir no cachê do palestrante? Na Essencial a curadoria vai até R$ 10 mil.', { campo: 'tetoEssencial', tipo: 'chips-livre', opcoes: ATALHOS_TETO });
}
async function responderTeto(s, valor, deps) {
  s.hist.push({ role: 'user', content: valor });
  const v = lerValor(valor);
  if (!v) return perguntarTeto(s, deps, 'Me diz um valor aproximado, tipo 5 mil. Na Essencial a curadoria vai até R$ 10 mil.');
  if (v < TETO_MIN) return perguntarTeto(s, deps, 'Com menos de R$ 2 mil fica difícil trazer um palestrante com cachê. Se der para chegar a uns R$ 3 mil, eu busco nomes até esse valor.');
  s.teto = Math.min(v, TETO_ESS); s.campo = '';
  if (v > TETO_ESS) await falar(s, deps, 'Na Essencial a curadoria vai até R$ 10 mil, então vou buscar nomes até esse valor.');
  return finalizarAssinante(s, deps);
}
// mesmo corpo do chatFinaliza da ferramenta; o /api/curar confere assinatura e produto
async function finalizarAssinante(s, deps) {
  const sl = s.slots;
  const corpo = {
    nome: sl.nome, empresa: sl.empresa, email: sl.email, telefone: sl.telefone,
    macroTema: sl.macroTema, macroTemaSecundario: sl.macroTemaSecundario || '', microTema: sl.microTema || '',
    publicoAlvo: sl.publicoAlvo, formato: sl.formato,
    data: sl.data, periodo: sl.data ? '' : (sl.periodo || ''), horario: sl.horario, duracao: sl.duracao,
    localEvento: sl.localEvento, cidade: sl.cidade, local: sl.estado,
    orcamento: sl.orcamento, vendaIngresso: sl.vendaIngresso,
    motivacao: sl.motivacao, sentimento: sl.sentimento,
    palestranteDesejado: sl.palestranteDesejado || '', empresaPalestra: sl.empresaPalestra || '',
    briefing: sl.contexto || '',
    ...(s.produto === 'essencial' && s.teto ? { tetoCache: s.teto } : {}),
    utm: { utm_source: 'whatsapp' },
  };
  s.fase = 'curando';
  await deps.enviar({ tipo: 'texto', texto: 'Perfeito, é tudo o que eu precisava. Estou montando a sua curadoria agora; leva uns minutos e eu te aviso aqui.' });
  const r = await deps.curar(corpo, s.pessoa).catch((e) => ({ ok: false, erro: e.message }));
  if (r && r.ok && r.id) { s.curadoria = { id: r.id, em: Date.now() }; return; }
  s.fase = 'conversa';
  return deps.enviar({ tipo: 'botoes', texto: `Não consegui registrar a curadoria agora${r && r.erro ? ': ' + r.erro : ''}. Se continuar, a nossa equipe te ajuda.`, botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
}
