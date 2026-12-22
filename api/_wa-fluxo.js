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
const BOAS_VINDAS = 'Oi! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Me conta o seu evento e eu te mostro 5 palestrantes com o porquê de cada um, aqui mesmo.\n\n🎙️ *Pode responder tudo por áudio*, do jeito que você falaria comigo numa ligação. Se preferir, escreva. Se já tiver o briefing num arquivo, pode mandar o PDF, Word ou foto.';
const PRODUTOS = 'Por onde você quer começar?\n\n*Curadoria Grátis*: busco no banco inteiro da PSA.\n*Essencial*: só palestrantes com cachê até R$ 10 mil.';
const LINK_FERRAMENTA = 'https://psa-auto-curadoria.vercel.app/ferramenta';
const TERMOS_URL = 'https://psa-auto-curadoria.vercel.app/termos-auto-curadoria';
const linkCuradoria = (id) => `${LINK_FERRAMENTA}?id=${id}`;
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
  const tema = [rotulo(sl.macroTema), sl.microTema].filter(Boolean).join(' · ');
  if (s.evento && s.evento.temas) l.push(`• Temas (uma curadoria por palestrante): ${s.evento.temas.map(rotulo).join(', ')}`);
  else if (tema) l.push('• Tema: ' + tema);
  if (sl.publicoAlvo) l.push('• Público: ' + sl.publicoAlvo);
  const pal = String(sl.palestranteDesejado || '').trim();
  l.push('• Palestrante: ' + (pal && !/^aceito sugest/i.test(pal) ? pal : 'sem nome definido, eu sugiro'));
  if (s.teto) l.push('• Cachê: ' + textoTeto(s));
  return l.join('\n');
}
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// (Renato, 16/12/2026) o WhatsApp corta o título da lista em 24 caracteres ("Queda de resultado ou m..."):
// opção longa ganha um título curto que cabe inteiro, e o texto completo vai na descrição, logo abaixo.
// A chave é o valor da LP (_enums.js); o valor enviado continua o da LP (s.opcoes).
const TITULO_CURTO = {
  'Queda de resultado ou meta não batida': 'Queda de resultado',
  'Baixo engajamento ou clima organizacional ruim': 'Engajamento baixo',
  'Mudança na empresa (fusão, reestruturação, nova liderança)': 'Mudança na empresa',
  'Lançamento de estratégia ou início de novo ciclo': 'Nova estratégia ou ciclo',
  'Data de calendário (SIPAT, Dia da Mulher, aniversário da empresa)': 'Data de calendário',
  'Capacitação e desenvolvimento do time': 'Capacitação do time',
  'Celebração de um resultado alcançado': 'Celebrar um resultado',
  'Convenção ou encontro anual já previsto': 'Convenção anual',
  'Ainda estamos definindo o motivo': 'Ainda definindo',
  'De R$5.001,00 até R$10.000,00': 'De R$ 5 a 10 mil',
  'De R$10.001,00 até R$20.000,00': 'De R$ 10 a 20 mil',
  'De R$20.001,00 até R$50.000,00': 'De R$ 20 a 50 mil',
  'De R$50.001,00 até R$100.000,00': 'De R$ 50 a 100 mil',
  'Alta liderança (C-level e diretoria)': 'Alta liderança',
  'Gestores e lideranças intermediárias': 'Gestores e líderes',
  'Time comercial e de vendas': 'Time comercial',
  'Time operacional e chão de fábrica': 'Operação e fábrica',
  'Colaboradores em geral (todas as áreas)': 'Todos os colaboradores',
  'Clientes ou público externo': 'Público externo',
  'Estudantes e jovens profissionais': 'Estudantes e jovens',
  'Motivados a agir imediatamente': 'Motivados a agir',
  'Instrumentalizados, com ferramentas práticas para aplicar': 'Com ferramentas práticas',
  'Provocados e incomodados, no bom sentido': 'Provocados e incomodados',
  'Confiantes e seguros sobre o caminho da empresa': 'Confiantes no caminho',
  'Conscientes de um risco (segurança, saúde, conformidade)': 'Conscientes de um risco',
  'Orgulhosos de onde trabalham': 'Orgulhosos da empresa',
  'Experiência e atendimento': 'Experiência/atendimento',
};
// fora do mapa: corta antes de "(", " ou " ou "," e, se ainda não couber, na última palavra inteira
export function tituloCurto(t, max = 24) {
  t = String(t || '').trim();
  const m = TITULO_CURTO[t];
  if (m && m.length <= max) return m;
  if (m) t = m;   // botão (20): o curto da lista ainda pode passar
  if (t.length <= max) return t;
  for (const sep of [' (', ' ou ', ', ']) {
    const i = t.indexOf(sep);
    if (i >= 6 && i <= max) return t.slice(0, i);
  }
  const corte = t.slice(0, max - 1);
  return corte.slice(0, corte.lastIndexOf(' ') > 8 ? corte.lastIndexOf(' ') : corte.length) + '…';
}

// ── tela -> WhatsApp ──
// Guarda em s.opcoes o valor exato de cada id, para a resposta voltar igual a um toque no chip da LP.
export function telaWhats(s, texto, w) {
  s.opcoes = {};
  const opc = (valores, rot = rotulo, max = 24) => valores.map((v, i) => {   // botão: 20; linha de lista: 24
    s.opcoes['op' + i] = v;
    const cheio = rot(v), curto = tituloCurto(cheio, max);
    return { id: 'op' + i, titulo: curto, desc: curto !== cheio ? cheio : '' };
  });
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
  if (valores.length <= 3) return [{ tipo: 'botoes', texto, botoes: opc(valores, rotulo, 20) }];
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
  if (e.tipo === 'documento') {
    // só enquanto o briefing está sendo montado; na Mesa e depois, documento não muda a curadoria
    if (!['conversa', 'montando', 'cadastro'].includes(s.fase) || !deps.lerDocumento) return { erroDoc: 'fase' };
    await deps.enviar({ tipo: 'texto', texto: 'Recebi! Estou lendo o documento, só um instante.' });
    const d = await deps.lerDocumento(e.mediaId, e.mime, e.nome).catch(() => ({ ok: false, erro: 'falhou' }));
    if (deps.registrar) deps.registrar('documento', { ok: !!d.ok, erro: d.erro || '', mime: String(e.mime || '').slice(0, 60) }).catch(() => {});
    if (!d.ok) return { erroDoc: d.erro || 'falhou' };
    const legenda = String(e.legenda || '').trim();
    return { valor: `(mandei um documento sobre o evento) ${d.texto}${legenda ? `\n${legenda}` : ''}`, documento: true };
  }
  if (e.tipo === 'texto') {
    const v = String(e.texto || '').trim();
    // escreveu exatamente uma das opções mostradas: vale o valor exato
    const hit = Object.entries(s.opcoes || {}).find(([, val]) => semAcento(rotulo(val)) === semAcento(v) || semAcento(val) === semAcento(v));
    return { valor: hit ? hit[1] : v };
  }
  return { outro: true };
}

// pedido de gente (mensagem curta): "quero falar com um humano", "me passa pra um atendente", "tem alguém aí?"
const QUER_EQUIPE = /^(?=.{0,80}$).*\b((falar|conversar) com|me (passa|transfere|coloca)\w* (pra|para|com)|chama(r)?)\s+(a |o |uma |um |alguma |algum )?(equipe|atendente|algu[eé]m|humano|pessoa( de verdade| real)?|consultor\w*|vendedor\w*|especialista|gente)\b|^\W*(atendente|humano|atendimento humano|pessoa real)\W*$/i;
// "recomeçar", "nova curadoria", "quero criar outra curadoria", "vamos fazer uma nova seleção" (achado no teste ao vivo 15/12)
const RECOMECAR = /^(?=.{0,80}$)\W*((eu\s+)?(quero|queria|gostaria de|vamos|bora|posso|pode|preciso)\s+)?((fazer|criar|montar|come[cç]ar|abrir|iniciar|pedir)\s+)?((uma|um)\s+)?(recome[cç]ar|come[cç]ar de novo|reiniciar|zerar|(nova|outra)\s+(curadoria|sele[cç][aã]o|busca|lista)|outro evento)\b/i;

// ── evento com vários palestrantes (Renato, 22/12/2026) ──
// Igual ao "Um evento > quero ajuda" da ferramenta: uma curadoria por tema, com o mesmo briefing.
// A pessoa pede (escrevendo, ou no botão "Vários palestrantes" do resumo da Grátis), a IA tira os
// temas do relato, ela confirma ou ajusta, e os nomes vêm tema por tema na Mesa.
const VARIOS = /\b(((v[aá]rios|alguns|diversos|[2-9]|dois|duas|tr[eê]s|quatro|cinco|seis)\s+(palestr\w*|temas))|mais de (um|1) palestr\w*|um palestrante (para|por) (cada|tema)|curadorias? (para|por) (cada )?tema|evento com (v[aá]rios|mais de um)|programa[cç][aã]o (com|de) palestr\w*)/i;
export const pediuEvento = (s) => (s.hist || []).some((m) => m.role === 'user' && VARIOS.test(String(m.content || '')));
const maxTemas = (s) => (s.modo === 'ferramenta' ? 5 : 4);   // a Grátis tem a trava de 4 prévias por dia por número
const listaTemas = (temas) => temas.map((t) => `• ${rotulo(t)}`).join('\n');
export const eventoAtivo = (s) => (s.evento && Array.isArray(s.evento.curadorias) && s.evento.curadorias.length > 1 ? s.evento : null);
const notaEvento = (b, temas, t) => `${b || ''}\n\nEVENTO COM ${temas.length} PALESTRANTES (temas: ${temas.map(rotulo).join(', ')}). Esta curadoria é a do tema ${rotulo(t)}.`.trim();

async function proporTemas(s, deps) {
  s.eventoVisto = true;
  const texto = [briefingTexto(s.slots || {}), ...s.hist.filter((m) => m.role === 'user').map((m) => m.content)].filter(Boolean).join('\n');
  const r = deps.temas ? await deps.temas({ texto, max: maxTemas(s) }).catch(() => null) : null;
  let temas = (r && r.temas) || [];
  if (s.slots && s.slots.macroTema && !temas.includes(s.slots.macroTema)) temas = [s.slots.macroTema, ...temas].slice(0, maxTemas(s));
  if (temas.length < 2) return pedirTemas(s, deps);
  return mostrarTemas(s, deps, temas);
}
async function mostrarTemas(s, deps, temas) {
  s.temasPropostos = temas; s.campo = 'temas';
  return deps.enviar({ tipo: 'botoes', texto: `Entendi que o seu evento vai ter mais de um palestrante. Monto uma curadoria para cada tema, com 5 nomes em cada:\n\n${listaTemas(temas)}\n\nEstá certo? Se quiser outros temas, é só me escrever.`,
    botoes: [{ id: 'temas-ok', titulo: 'Sim, um por tema' }, { id: 'temas-ajustar', titulo: 'Ajustar os temas' }, { id: 'temas-um', titulo: 'Só um palestrante' }] });
}
async function pedirTemas(s, deps, msg) {
  s.eventoVisto = true; s.campo = 'temas-escrever';
  return deps.enviar({ tipo: 'botoes', texto: msg || `Quais os temas dos palestrantes? Me escreve um tema para cada um, separados por vírgula (ex.: liderança, vendas, saúde mental). Até ${maxTemas(s)} temas.`,
    botoes: [{ id: 'temas-um', titulo: 'Só um palestrante' }] });
}
async function responderTemas(s, valor, id, deps) {
  const v = String(valor || '').trim();
  if (id === 'temas-um' || (!id && /\b(s[oó]|apenas) (um|1)\b|\bum palestrante s[oó]\b/i.test(v))) {
    s.evento = null; s.campo = '';
    return depoisDosTemas(s, deps);
  }
  if (s.campo === 'temas' && (id === 'temas-ok' || (!id && ehConfirmacao(v)))) {
    s.evento = { temas: s.temasPropostos, curadorias: [], atual: 0, sel: {} }; s.campo = '';
    return depoisDosTemas(s, deps);
  }
  if (id === 'temas-ajustar' || !v) return pedirTemas(s, deps);
  // escreveu os temas (ou o que mudar na proposta): a IA liga à lista de temas
  const texto = s.campo === 'temas' ? `Temas propostos: ${(s.temasPropostos || []).map(rotulo).join(', ')}.\nO cliente pediu para mudar: ${v}\nDevolva a lista final de temas.` : v;
  const r = deps.temas ? await deps.temas({ texto, max: maxTemas(s) }).catch(() => null) : null;
  const temas = (r && r.temas) || [];
  if (temas.length < 2) {
    return pedirTemas(s, deps, temas.length === 1
      ? `Entendi só um tema (${rotulo(temas[0])}). Para o evento, me escreve pelo menos dois, um para cada palestrante. Se for um palestrante só, toque no botão.`
      : 'Não consegui ligar isso aos nossos temas. Me escreve um tema para cada palestrante, separados por vírgula (ex.: liderança, vendas).');
  }
  return mostrarTemas(s, deps, temas);
}
// temas decididos: a Grátis volta ao resumo (agora com os temas); o assinante segue para montar
function depoisDosTemas(s, deps) {
  return s.modo === 'ferramenta' ? finalizarAssinante(s, deps) : pedirConfirmacao(s, deps);
}

async function falar(s, deps, texto, w = null) {
  s.hist.push({ role: 'santiago', content: texto });
  for (const m of telaWhats(s, texto, w)) await deps.enviar(m);
}

async function equipe(s, deps) {
  const cur = s.mesa && s.mesa.id;
  if (cur && s.conta && deps.curador) await deps.curador(cur, s.conta.sessao).catch(() => null);
  const q = await deps.equipe(cur || '').catch(() => null);
  await deps.enviar({ tipo: 'texto', texto: `Claro! ${q?.nome && q.nome !== 'equipe' ? `A ${q.nome}, da PSA,` : 'A nossa equipe'} te atende${q?.fone ? ': o WhatsApp vai logo abaixo' : ' por aqui'}. Se quiser, eu sigo com a sua curadoria também, é só me responder.` });
  if (q?.fone) await deps.enviar({ tipo: 'contato', nome: `${q.nome || 'Equipe'} · PSA`, fone: q.fone });
  s.pediuEquipe = Date.now();
}

/** Processa uma mensagem do cliente. Muda `s` (o chamador salva). */
export async function processar(s, e, deps) {
  if (e.tipo === 'interno') return e.acao === 'pendente' ? checarPendente(s, deps) : undefined;   // cron: os nomes ficaram prontos?
  s.em = Date.now();
  if (e.tipo === 'botao' && e.id === 'equipe') return equipe(s, deps);
  if (e.tipo === 'botao' && /^qc\|/.test(e.id || '')) return queroContratar(s, e.id.slice(3), deps);   // veio com a resposta do palestrante
  if (e.tipo === 'texto' && QUER_EQUIPE.test(String(e.texto || '').trim())) return equipe(s, deps);
  if ((e.tipo === 'texto' && RECOMECAR.test(String(e.texto || '').trim())) || (e.tipo === 'botao' && e.id === 'nova')) {
    let pessoa = s.pessoa;
    // (15/12/2026) criou a conta nesta conversa: a pessoa de antes ('nenhuma', 'hubspot') ficou velha.
    // Sem isso a nova curadoria voltava para a Grátis e só no e-mail ouvia "já usou a curadoria gratuita".
    if (s.conta && s.conta.email && !(pessoa && pessoa.fonte === 'ferramenta')) {
      const achada = await deps.localizar(s.fone).catch(() => null);
      pessoa = achada && (achada.fonte === 'lp' || achada.fonte === 'ferramenta') ? achada
        : { fonte: 'lp', nome: (s.slots && s.slots.nome) || (pessoa && pessoa.nome) || '', email: s.conta.email, produto: s.produto === 'essencial' ? 'essencial' : 'gratis' };
    }
    const nova = novaSessao(s.fone);
    for (const k of Object.keys(s)) if (!(k in nova)) delete s[k];   // nada da curadoria anterior (mesa, agenda) vaza para a nova
    Object.assign(s, nova, { pessoa });
    return inicio(s, { tipo: 'outro' }, deps, true);
  }
  if (s.fase === 'inicio') return inicio(s, e, deps);

  const r = await lerEntrada(s, e, deps);
  if (r.erroAudio) return deps.enviar({ tipo: 'texto', texto: r.erroAudio === 'longo' ? 'Esse áudio ficou longo demais para mim (até uns 4 minutos). Pode mandar em partes ou escrever?' : 'Não consegui ouvir esse áudio. Pode mandar de novo ou escrever?' });
  if (r.erroDoc) return deps.enviar({ tipo: 'texto', texto: ({
    fase: 'Documento eu leio enquanto monto o briefing do evento. Agora, pode me escrever ou mandar um áudio?',
    formato: 'Esse formato eu ainda não consigo ler. Manda em PDF, Word ou foto, ou me conta por texto ou áudio?',
    grande: 'Esse arquivo ficou grande demais para mim. Manda só as páginas do evento, ou me conta por texto ou áudio?',
    vazio: 'Li o documento, mas não achei nada sobre o evento nele. Me conta por texto ou áudio como vai ser?',
  })[r.erroDoc] || 'Não consegui ler esse documento. Pode me contar o evento por texto ou áudio?' });
  if (r.outro) return deps.enviar({ tipo: 'texto', texto: 'Por aqui eu entendo texto, áudio e documento (PDF, Word ou foto). Pode me escrever ou mandar um áudio?' });
  if (r.id === 'outro') return deps.enviar({ tipo: 'texto', texto: 'Pode escrever com as suas palavras.' });

  if (s.fase === 'produto') return escolherProduto(s, r.valor, r.id, deps);
  if (s.fase === 'assinante') return pedirCodigo(s, r.valor, deps);
  if (s.fase === 'assinante-codigo') return conferirCodigo(s, r.valor, r.id, deps);
  if (s.fase === 'conversa') return responder(s, r.valor, r.id, deps);
  if (s.fase === 'cadastro' && r.id === 'cadastro') return cadastrar(s, deps);
  if (s.fase === 'montando' || s.fase === 'cadastro') return responder(s, r.valor, r.id, deps);
  if (s.fase === 'termos') return responderTermos(s, r.valor, r.id, deps);
  if (s.fase === 'aguardando') return checarPendente(s, deps, true);
  if (s.fase === 'mesa') return responderMesa(s, r.valor, r.id, deps);
  if (s.fase === 'mesa-fim') return responderFim(s, r.valor, r.id, deps);
  if (s.fase === 'agenda') return responderAgenda(s, r.valor, deps, r.id);
  if (s.fase === 'lp-conta') return equipe(s, deps);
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
  if (e.tipo === 'documento' && e.mediaId) s.docInicial = { mediaId: e.mediaId, mime: e.mime || '', nome: e.nome || '', legenda: e.legenda || '' };
  // (Renato, 14/12/2026) o WhatsApp identifica o produto da pessoa e faz IGUAL ao produto:
  //  - assinante (usuário da ferramenta, Completa ou Essencial paga): a conversa da ferramenta
  //    (Santiago, briefing completo, /api/curar com a sessão dele: assinatura e limites do produto);
  //  - conta da LP: o produto da conta (Grátis ou Essencial), sem perguntar de novo;
  //  - ninguém: escolhe Grátis ou Essencial, como na LP.
  if (p.fonte === 'ferramenta') {
    // igual ao /api/acesso da ferramenta: assinatura sem curadoria disponível não abre conversa nova,
    // e a empresa vem do comprador (o Márcio não pergunta de novo)
    const ac = deps.acessoAssinante ? await deps.acessoAssinante(p).catch(() => null) : null;
    if (ac && !ac.podeNova) {
      s.fase = 'lp-conta';
      return deps.enviar({ tipo: 'botoes', texto: `Oi, ${nome || 'tudo bem'}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. ${ac.erro || 'Não encontrei uma assinatura ativa para a sua empresa.'}${ac.assinar ? `\n\nPara assinar: ${ac.assinar}` : ''}`,
        botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
    }
    if (ac && ac.empresa && !p.empresa) p.empresa = ac.empresa;
    s.modo = 'ferramenta';
    s.produto = p.produto === 'essencial' ? 'essencial' : 'completa';
    const nomeProd = s.produto === 'essencial' ? 'Auto Curadoria Essencial' : 'Auto Curadoria';
    await deps.enviar({ tipo: 'texto', texto: `${recomeco ? 'Vamos lá' : 'Oi'}, ${nome || 'tudo bem'}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Vi que você é assinante da ${nomeProd}: vamos montar uma curadoria nova? Se o seu evento tiver vários palestrantes, me conta: eu monto uma curadoria para cada tema.\n\n🎙️ *Pode responder tudo por áudio*, do jeito que você falaria comigo numa ligação. Se preferir, escreva. Se já tiver o briefing num arquivo, pode mandar o PDF, Word ou foto.` });
    return comecarConversa(s, deps);
  }
  if (p.fonte === 'lp') {
    // conta da LP: a mesma regra da LP (uma curadoria grátis por e-mail; quem volta recebe o convite
    // da Essencial, gratuita, cadastrando a empresa na ferramenta: Renato 15/12/2026). A curadoria que ela já tem continua na conta.
    s.modo = 'lp'; s.fase = 'lp-conta';
    return deps.enviar({ tipo: 'botoes', texto: `Oi, ${nome || 'tudo bem'}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Vi que você já fez a sua curadoria com a gente: ela continua na sua conta, em ${LINK_FERRAMENTA}\n\nA curadoria grátis é uma por e-mail. Para montar outras, entre em ${LINK_FERRAMENTA} e cadastre a sua empresa (CNPJ) na Auto Curadoria Essencial, que é gratuita.`,
      botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  s.modo = 'lp';
  const ola = nome ? `Oi, ${nome}! Eu sou o Márcio, a SuperInteligência de curadoria da PSA. Me conta o seu evento e eu te mostro 5 palestrantes com o porquê de cada um, aqui mesmo.\n\n🎙️ *Pode responder tudo por áudio*, do jeito que você falaria comigo numa ligação. Se preferir, escreva. Se já tiver o briefing num arquivo, pode mandar o PDF, Word ou foto.` : BOAS_VINDAS;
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
  // já contou o evento na primeira mensagem (texto, áudio ou documento): não pergunta como prefere responder
  if (s.relatoInicial || s.audioInicial || s.docInicial) s.slots._modo = 'contou';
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
// ── nome pedido: confere na base antes de seguir (Renato, 16/12/2026) ──
// Escrito errado ("Renato Denk"), só o sobrenome ("Denck") ou dois com o mesmo nome: mostra os nomes
// completos da base para a pessoa escolher. Casou com um só: troca pela grafia da base, sem perguntar.
async function conferirNome(s, j, deps) {
  const sl = s.slots || {};
  const texto = String(sl.palestranteDesejado || '').trim();
  if (!texto || !deps.conferirNome || s.nomeConferido === texto) return false;
  const partes = nomesPedidos(sl);
  if (!partes.length) { s.nomeConferido = texto; return false; }
  const ignorar = s.nomesIgnorados || [];
  const finais = [];
  for (let i = 0; i < partes.length; i++) {
    const p = partes[i];
    if (ignorar.includes(p)) { finais.push(p); continue; }
    const r = await deps.conferirNome(p).catch(() => null);
    if (!r) { finais.push(p); continue; }
    if (r.nome) { finais.push(r.nome); continue; }
    if (r.opcoes && r.opcoes.length) {
      s.escolhaNome = { parte: p, opcoes: r.opcoes.slice(0, 9), j, partes: [...finais, ...partes.slice(i)] };
      const varios = r.naBase === true;
      const msg = varios
        ? `Tenho mais de um palestrante com *${p}* na base. Qual deles você quer?`
        : `Não achei *${p}* do jeito que está escrito. Você quis dizer:`;
      const linhas = s.escolhaNome.opcoes.map((n, k) => ({ id: 'nm' + k, titulo: tituloCurto(n), desc: tituloCurto(n) !== n ? n : '' }));
      linhas.push({ id: 'nm-nenhum', titulo: 'Nenhum desses', desc: 'Sigo com o nome como você escreveu' });
      await deps.enviar({ tipo: 'lista', texto: msg, botao: 'Ver nomes', linhas });
      return true;
    }
    if (r.muitos) {
      s.escolhaNome = { parte: p, opcoes: [], j, partes: [...finais, ...partes.slice(i)], muitos: true };
      await deps.enviar({ tipo: 'texto', texto: `Tenho muitos palestrantes com *${p}* na base. Me passa o nome e o sobrenome para eu achar o certo?` });
      return true;
    }
    finais.push(p);
  }
  const novo = finais.join(', ');
  if (novo !== texto && finais.some((f, i) => f !== partes[i])) { sl.palestranteDesejado = novo; if (j && j.slots) j.slots.palestranteDesejado = novo; }
  s.nomeConferido = sl.palestranteDesejado;
  return false;
}
async function responderEscolhaNome(s, valor, id, deps) {
  const e = s.escolhaNome;
  let escolhido = '';
  if (/^nm\d+$/.test(id || '')) escolhido = e.opcoes[Number(id.slice(2))] || '';
  else if (!id && e.opcoes.length) { const c = nomeCitado(e.opcoes.map((nome) => ({ nome })), valor); if (c) escolhido = c.nome; }
  const partes = e.partes.slice();
  const i = partes.indexOf(e.parte);
  if (id === 'nm-nenhum' || /^nenhum/i.test(String(valor || '').trim())) {
    s.nomesIgnorados = [...(s.nomesIgnorados || []), e.parte];
  } else if (escolhido) {
    partes[i] = escolhido;
  } else {
    // escreveu outro nome: confere de novo
    partes[i] = String(valor || '').trim() || e.parte;
  }
  s.escolhaNome = null;
  s.slots.palestranteDesejado = partes.join(', ');
  const j = { ...e.j, slots: { ...(e.j.slots || s.slots), palestranteDesejado: s.slots.palestranteDesejado } };
  return s.modo === 'ferramenta' ? seguirAssinante(s, j, deps) : seguirTurno(s, j, deps);
}

async function responder(s, valor, id, deps) {
  if (s.campo === 'temas' || s.campo === 'temas-escrever') return responderTemas(s, valor, id, deps);
  if (s.escolhaNome) return responderEscolhaNome(s, valor, id, deps);
  if (s.modo === 'ferramenta') return responderAssinante(s, valor, deps);
  if (s.campo === 'orcamentoLP') return respOrcamento(s, valor, deps);
  if (s.campo === 'confirmar' && /(or[cç]amento|cach[eê]|invest|verba|valor|\bmil\b|r\$)/i.test(String(valor || '')) && lerValor(valor)) return respOrcamento(s, valor, deps);
  if (s.campo === 'confirmar' && id === 'evento') return proporTemas(s, deps);
  if (s.campo === 'confirmar' && id === 'temas-um') { s.evento = null; return pedirConfirmacao(s, deps); }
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
  const j = await deps.chat({ historico: s.hist, slots: s.slots, campoRespondido: s.campo, pular: PULAR, persona: 'marcio', canal: 'whatsapp', continuacao: false, evento: false })
    .catch(() => ({ erro: true, mensagem: 'Tive um probleminha aqui do meu lado. Pode repetir, por favor?', slots: s.slots, widget: s.widget }));
  return seguirTurno(s, j, deps);
}
async function seguirTurno(s, j, deps) {
  s.slots = j.slots || s.slots;
  if (!s.slots.orcamento) s.slots.orcamento = ORC;
  if (!s.slots.telefone) s.slots.telefone = s.fone;
  if (await conferirNome(s, j, deps)) return;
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
  if (s.campo === 'relato' && (s.relatoInicial || s.audioInicial || s.docInicial)) {
    s.hist.push({ role: 'santiago', content: j.mensagem || '' });
    let relato = s.relatoInicial;
    if (!relato && s.audioInicial) { const t = await deps.transcrever(s.audioInicial, j.mensagem || '').catch(() => ({})); relato = t.texto || ''; }
    if (!relato && s.docInicial && deps.lerDocumento) { const di = s.docInicial; const d = await deps.lerDocumento(di.mediaId, di.mime, di.nome).catch(() => ({})); if (d.ok) relato = `(mandei um documento sobre o evento) ${d.texto}${di.legenda ? `\n${di.legenda}` : ''}`; }
    delete s.relatoInicial; delete s.audioInicial; delete s.docInicial;
    if (relato) { s.hist.push({ role: 'user', content: relato }); return turno(s, deps); }
    s.hist.pop();
  }
  if (j.completo) {
    if (j.mensagem) s.hist.push({ role: 'santiago', content: j.mensagem });
    return conversaCompleta(s, deps);
  }
  if (j.mensagem) {
    s.hist.push({ role: 'santiago', content: j.mensagem });
    for (const m of telaWhats(s, cabecalhoEtapa(j.erro ? null : j.etapa) + j.mensagem, j.erro ? null : s.widget)) await deps.enviar(m);
  }
  if (j.equipe) await deps.enviar({ tipo: 'botoes', texto: 'Se preferir, uma pessoa da nossa equipe te atende.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
}

// (CEO, 16/12/2026) a pessoa sabe onde está: "*2 de 5 · Por que agora*" em cima da pergunta (o histórico fica sem)
export function cabecalhoEtapa(e) {
  if (!e || !e.titulo) return '';
  return e.n ? `*${e.n} de ${e.total} · ${e.titulo}*\n` : `*${e.titulo}*\n`;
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
  // contou que são vários palestrantes: antes do resumo, os temas de cada um
  if (!s.eventoVisto && pediuEvento(s)) return proporTemas(s, deps);
  s.campo = 'confirmar';
  const texto = 'Antes de eu montar, confere se entendi direito:\n' + linhasResumo(s) + '\n\nEstá certo? Se algo estiver errado, me escreve o que mudar.';
  s.hist.push({ role: 'santiago', content: texto });
  s.opcoes = { ok: OK_RESUMO };
  return deps.enviar({ tipo: 'botoes', texto, botoes: [{ id: 'ok', titulo: 'Está certo, pode montar' }, { id: 'ajustar', titulo: 'Quero ajustar' },
    s.evento ? { id: 'temas-um', titulo: 'Só um palestrante' } : { id: 'evento', titulo: 'Vários palestrantes' }] });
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
  // evento: uma prévia por tema (mesmo briefing, só o tema muda); a 1ª é a que a conta assume primeiro
  const temas = s.evento && s.evento.temas && s.evento.temas.length > 1 ? s.evento.temas : [null];
  const criadas = [];
  for (const t of temas) {
    const c = t ? { ...corpo, macroTema: t, macroTemaSecundario: '', microTema: t === sl.macroTema ? corpo.microTema : '', briefing: notaEvento(corpo.briefing, temas, t) } : corpo;
    const r = await deps.previa(c).catch((e) => ({ ok: false, erro: e.message }));
    if (r && r.ok && r.id) criadas.push({ tema: t, id: r.id });
    else if (t && deps.registrar) deps.registrar('evento-tema-falhou', { tema: t, erro: String((r && r.erro) || '').slice(0, 120) }).catch(() => {});
  }
  if (s.evento) s.evento.curadorias = criadas;
  s.previa = criadas.length ? { estado: 'gerando', id: criadas[0].id, em: Date.now() } : { estado: 'falhou', em: Date.now() };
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

// conversa terminada (e-mail em mãos): cadastro, igual ao mostrarCadastro da LP
async function conversaCompleta(s, deps) {
  s.fase = 'cadastro'; s.campo = ''; s.completo = true;
  if (!s.previa) return comecarPrevia(s, deps);
  return cadastrar(s, deps);
}

// ── etapa 4: cadastro (o mesmo cadastro-lp da LP; o telefone é o do WhatsApp) ──
async function cadastrar(s, deps) {
  if (s.conta && s.conta.sessao) return pedirTermos(s, deps);
  const sl = s.slots || {};
  const dados = { nome: sl.nome || '', empresa: sl.empresa || '', email: String(sl.email || '').toLowerCase(), celular: s.fone,
    documento: '', produto: s.produto === 'essencial' ? 'essencial' : 'gratis', origem: 'whatsapp',
    ...(s.previa && s.previa.id ? { previaId: s.previa.id } : {}),
    ...(eventoAtivo(s) ? { previasExtras: s.evento.curadorias.slice(1).map((c) => c.id) } : {}) };
  const j = await deps.cadastro(dados).catch(() => null);
  if (j && j.ok) {
    s.conta = { sessao: j.sessao, email: dados.email };
    if (j.previaId) s.previa = { ...(s.previa || {}), id: j.previaId, estado: s.previa?.estado === 'pronta' ? 'pronta' : 'gerando' };
    if (j.previaId && s.evento && s.evento.curadorias && s.evento.curadorias[0]) s.evento.curadorias[0].id = j.previaId;
    await falar(s, deps, `Prontinho, seu acesso está criado! Mandei para o seu e-mail (${dados.email}) o link para você criar a sua senha e ver tudo também pelo computador. Agora só um combinado rápido antes dos nomes.`);
    return pedirTermos(s, deps);
  }
  if (!j) return deps.enviar({ tipo: 'botoes', texto: 'Não consegui criar seu acesso agora, foi coisa do meu lado. Tenta de novo?', botoes: [{ id: 'cadastro', titulo: 'Tentar de novo' }] });
  return problemaNoCadastro(s, j, dados, deps);
}
// mesmo texto e mesmos caminhos do problemaNoCadastro da LP
async function problemaNoCadastro(s, j, dados, deps) {
  let msg = j.erro || 'Não consegui criar seu acesso com esses dados.';
  if (j.motivo === 'ja_tem') msg = `Esse e-mail já tem acesso à Auto Curadoria. Você pode entrar com ele em ${LINK_FERRAMENTA} ou me passar outro e-mail da empresa.`;
  else if (j.motivo === 'ja_testou') msg = `Esse e-mail já fez a curadoria gratuita. Para seguir com ele, entre em ${LINK_FERRAMENTA} e cadastre a sua empresa na Essencial, que é gratuita.\n\nOu me passa outro e-mail da empresa.`;
  else if (j.motivo === 'empresa_tem') msg = 'A sua empresa já tem acesso à Auto Curadoria. Peça para quem administra te convidar, ou fale com a nossa equipe.';
  else if (j.motivo === 'empresa_testou') msg = 'A sua empresa já usou a curadoria gratuita. Fala com a nossa equipe que a gente te ajuda.';
  const campo = /^empresa_/.test(j.motivo || '') ? '' : j.campo;
  if (!campo) {
    return deps.enviar({ tipo: 'botoes', texto: msg, botoes: /^empresa_/.test(j.motivo || '') ? [{ id: 'equipe', titulo: 'Falar com a equipe' }] : [{ id: 'cadastro', titulo: 'Tentar de novo' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  // volta a conversa para aquele dado: a próxima resposta passa de novo pelo Márcio
  delete s.slots[campo];
  s.completo = false; s.campo = campo; s.widget = { campo, tipo: 'texto' };
  return falar(s, deps, msg);
}

// ── etapa 5: Termos (o mesmo combinado do pop-up da LP, com o botão de aceite) ──
async function pedirTermos(s, deps) {
  s.fase = 'termos';
  const texto = '*Contratação Protegida PSA*\nEsta curadoria é um serviço da PSA: 15 anos de experiência e o olhar do Márcio Spagnolo para conectar a sua empresa aos palestrantes certos.\n\n' +
    'Por isso, qualquer palestrante desta curadoria que venha a ser contratado por você ou por sua empresa deve seguir o rito de contratação por intermédio da PSA. Para a sua segurança, cuidamos do contrato, da agenda e da logística, com um investimento total claro para o palestrante escolhido.\n\n' +
    'Ao confirmar, a PSA pode avisar os palestrantes desta curadoria de que o nome deles foi apresentado à sua empresa.\n\n' +
    `Termos de Uso e Aceite: ${TERMOS_URL}`;
  s.hist.push({ role: 'santiago', content: texto });
  return deps.enviar({ tipo: 'botoes', texto, botoes: [{ id: 'aceite', titulo: 'Li e concordo' }] });
}
async function responderTermos(s, valor, id, deps) {
  const aceitou = id === 'aceite' || /\b(li e )?concordo\b|\baceito\b/i.test(String(valor || '')) || ehConfirmacao(valor);
  if (!aceitou) {
    return deps.enviar({ tipo: 'botoes', texto: 'Os nomes liberam assim que você confirmar o combinado acima. Se tiver alguma dúvida, a nossa equipe te ajuda.', botoes: [{ id: 'aceite', titulo: 'Li e concordo' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  // evento: o mesmo aceite vale para as curadorias de todos os temas (cada uma avisa os seus palestrantes)
  const extras = eventoAtivo(s) ? s.evento.curadorias.map((c) => c.id).filter((x) => x !== (s.previa && s.previa.id)) : [];
  const r = await deps.aceite(s.conta && s.conta.sessao, s.previa && s.previa.id, extras).catch(() => null);
  if (!r || !r.ok) return deps.enviar({ tipo: 'botoes', texto: (r && r.erro) || 'Não consegui registrar agora. Tenta de novo?', botoes: [{ id: 'aceite', titulo: 'Li e concordo' }] });
  s.aceite = { em: r.em || new Date().toISOString() };
  s.fase = 'aguardando';
  return verNomes(s, deps, false);
}

// ── nomes prontos? (na hora do aceite, e depois pelo cron a cada minuto) ──
async function verNomes(s, deps, perguntou) {
  const id = s.previa && s.previa.id;
  if (!id) {
    await deps.pendente(false);
    return deps.enviar({ tipo: 'botoes', texto: 'Não consegui montar a sua lista agora. A nossa equipe termina com você.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  const j = await deps.resultado(id, s.conta && s.conta.sessao).catch(() => null);
  const inds = (j && j.pronto && !j.bloqueada && j.resultado && j.resultado.indicacoes) || [];
  if (inds.length) { await deps.pendente(false); return iniciarMesa(s, j, deps); }
  // (18/12/2026) a IA terminou sem nenhum nome (tema + orçamento sem ninguém na base): avisa já, sem esperar 20 min
  if (j && j.semNomes) {
    await deps.pendente(false);
    const orc = String(j.orcamento || '').trim();
    const texto = j.semAderencia
      ? `Cruzei o seu evento com a nossa base, mas nenhum palestrante combinou com o tema dentro do orçamento informado${orc ? ` (${orc})` : ''}. A nossa equipe pode buscar opções com você.`
      : 'Os nomes que você pediu não estão na nossa base, então não consegui montar a lista com eles. A nossa equipe pode buscar opções com você.';
    return deps.enviar({ tipo: 'botoes', texto, botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  if (!s.avisouEspera || perguntou) {
    s.avisouEspera = true;
    await deps.pendente(true);
    return deps.enviar({ tipo: 'texto', texto: 'Combinado! Estou terminando os seus nomes, leva uns minutinhos. Assim que ficarem prontos, eu te mando aqui, um por vez.' });
  }
}
export async function checarPendente(s, deps, perguntou = false) {
  if (s.fase !== 'aguardando') return deps.pendente(false);
  // evento: a espera do próximo tema conta de quando a pessoa pediu ele, não do aceite
  const velho = Date.now() - (Math.max((s.aceite && Date.parse(s.aceite.em)) || 0, s.esperaDesde || 0) || s.em) > 20 * 60 * 1000;
  await verNomes(s, deps, perguntou && !velho);
  // passou de 20 min sem nomes: chama a equipe uma vez e para de olhar
  if (s.fase === 'aguardando' && velho && (!s.demorouAvisado || perguntou)) {
    s.demorouAvisado = true;
    await deps.pendente(false);
    return deps.enviar({ tipo: 'botoes', texto: 'Os seus nomes estão demorando mais que o normal. Já avisei a nossa equipe; se preferir, fale direto com ela.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
}

// ── etapa 6: Mesa, um nome por vez (Fica / Trocar), igual à Mesa da LP ──
const pequeno = (i) => ({ id: String(i.id_contato || ''), nome: i.nome, foto: i.foto || '', perfil: i.perfil || '', porque: (i.porque || []).slice(0, 3), faixa: i.faixa || '', valorVenda: i.valorVenda || '' });
// (Renato, 16/12/2026) o cliente pediu um nome e ele não veio: avisa antes dos cartões, dizendo o
// motivo quando dá para saber (fora da base, acima do teto de cachê)
const chaveNome = (n) => semAcento(n).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// por palavras, como casaNome de _lib.js: "Renato Denck" casa com "Renato Claser Denck"
const palavrasNome = (n) => chaveNome(n).split(' ').filter((t) => t && !['de', 'da', 'do', 'das', 'dos', 'e', 'dr', 'dra'].includes(t));
const contido = (p, b) => p.length && b.length && p[0] === b[0] && p.every((t) => b.includes(t));
const mesmoNome = (a, b) => { const x = palavrasNome(a), y = palavrasNome(b); return !!(contido(x, y) || contido(y, x)); };
export function nomesPedidos(sl) {
  const p = String((sl && sl.palestranteDesejado) || '').trim();
  if (!p || /^aceito sugest|^sem nome|^n[aã]o|^qualquer|^tanto faz/i.test(p)) return [];
  return p.split(/\s*(?:,|;|\/|\be\b|\bou\b)\s*/i).map((x) => x.trim()).filter((x) => x.length >= 4);
}
async function avisoDoPedido(s, j, inds, deps) {
  const faltam = nomesPedidos(s.slots).filter((n) => !inds.some((i) => mesmoNome(i.nome, n)));
  if (!faltam.length) return '';
  const acima = j.acimaDoTeto || [], fora = j.naoEncontrados || [];
  const linhas = [];
  for (const n of faltam) {
    const nome = `*${nomeBonito(n)}*`;
    if (acima.some((a) => mesmoNome(a, n))) { linhas.push(`${nome} está na nossa base, mas passa do teto de cachê que você definiu, por isso não entrou.`); continue; }
    const naBase = fora.some((a) => mesmoNome(a, n)) ? false : deps.naBase ? await deps.naBase(n).catch(() => null) : null;
    if (naBase === false) linhas.push(`${nome} não faz parte da nossa base de palestrantes, por isso não entrou.`);
    else if (naBase === true) linhas.push(`${nome} está na nossa base, mas não entrou nesta curadoria.`);
    else linhas.push(`${nome} não entrou nesta curadoria.`);
  }
  if (deps.registrar) deps.registrar('pedido-fora', { n: faltam.length }).catch(() => {});
  return `Sobre o nome que você pediu: ${linhas.join(' ')} Montei com nomes que combinam com o seu evento. Se quiser seguir com ${faltam.length > 1 ? 'eles' : 'esse nome'} mesmo, a nossa equipe te ajuda no fim.\n\n`;
}
async function iniciarMesa(s, j, deps) {
  const inds = j.resultado.indicacoes;
  const ev = eventoAtivo(s), k = ev ? ev.atual : 0;
  // voltou da refação: os que a pessoa manteve continuam na seleção e a Mesa mostra só os nomes novos
  const ref = s.refacao && s.refacao.id === s.previa.id ? s.refacao : null;
  if (ref) {
    s.refacao = null;
    const novos = inds.filter((i) => !ref.manter.includes(i.nome)).map(pequeno);
    s.fase = 'mesa';
    s.mesa = { id: s.previa.id, idx: 0, manter: ref.manter.slice(), nao: [], refeita: true, lista: novos };
    if (!novos.length) {
      await deps.enviar({ tipo: 'texto', texto: 'Não encontrei nomes novos que combinassem com esse ajuste. Os que você manteve continuam na sua seleção, e a nossa equipe pode buscar outras opções com você.' });
      return fimMesa(s, deps, true);
    }
    await falar(s, deps, `Seus novos nomes chegaram! 🎯 São ${novos.length}, já com o ajuste que você pediu.${ref.manter.length ? ' Os que você manteve continuam na seleção.' : ''}\n\nTodos juntos: ${linkCuradoria(s.previa.id)}`);
    return mostrarCartao(s, deps);
  }
  // evento: o aviso do nome pedido sai só no 1º tema (o pedido é o mesmo em todos)
  const aviso = k === 0 ? await avisoDoPedido(s, j, inds, deps).catch(() => '') : '';
  s.fase = 'mesa';
  s.mesa = { id: s.previa.id, idx: 0, manter: [], nao: [], lista: inds.map(pequeno) };
  if (deps.vincular) await deps.vincular(s.previa.id).catch(() => {});   // a resposta do palestrante volta para este WhatsApp
  // (Renato, 16/12/2026) antes do 1º nome, explica a dinâmica: escolher é opcional e não compromete
  const pular = '*✕ Não é esse*. Escolha quantos quiser, ou nenhum.\n3️⃣ No fim, se algum não combinou, você me conta o motivo e eu trago novos nomes no lugar';
  const cab = ev ? `*Tema ${k + 1} de ${ev.curadorias.length} · ${rotulo(ev.curadorias[k].tema)}*\n` : '';
  if (ev && ev.introFeita) {
    await falar(s, deps, `${cab}${aviso}São ${inds.length} nomes para este tema. Mesma dinâmica: *✓ Fica na curadoria* nos que te interessam.\n\nTodos juntos: ${linkCuradoria(s.previa.id)}`);
    return mostrarCartao(s, deps);
  }
  if (ev) ev.introFeita = true;
  const abre = ev
    ? `Sua curadoria do evento está pronta! 🎯 Vou te mostrar tema por tema: ${ev.curadorias.map((c) => rotulo(c.tema)).join(', ')}.\n\n${cab}São ${inds.length} nomes.`
    : `Sua curadoria está pronta! 🎯 São ${inds.length} nomes.`;
  await falar(s, deps, `${abre}\n\n${aviso}Funciona assim:\n\n`
    + `1️⃣ Mostro um nome por vez, com o porquê da indicação.\n`
    + `2️⃣ Toque em *✓ Fica na curadoria* nos que te interessam, ou em ${pular}.\n`
    + `4️⃣ Depois, peço agenda e valor dos que ficaram, sem compromisso. Você só fecha se quiser.`
    + `\n\nSe preferir ver todos juntos: ${linkCuradoria(s.previa.id)}`);
  return mostrarCartao(s, deps);
}
// nome que vem todo em minúsculas do cadastro ("carlos bertoldi") só na exibição; o nome original
// continua sendo a chave (payload qc| e o casamento com a resposta de disponibilidade)
export function nomeBonito(n) {
  const t = String(n || '').trim();
  if (t !== t.toLowerCase()) return t;
  return t.split(/\s+/).map((p, i) => (i && /^(d[aeo]s?|e)$/.test(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
}
// (Renato, 16/12/2026) o valor no cartão segue a regra do cartão da ferramenta (ferramenta.html):
// Essencial mostra só a faixa; os outros mostram o valor da curadoria e, sem ele, a faixa de investimento.
// valorEmReais/faixaDeValor são cópias das de _lib.js (este módulo não importa nada, para os testes)
function valorEmReais(texto) {
  const m = String(texto || '').match(/R\$\s?(\d[\d.]*(?:,\d+)?)\s*(milh(?:ão|ões)|mil|k)?/i);
  if (!m) return null;
  const n = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * (/^(mil|k)$/i.test(m[2] || '') ? 1000 : /milh/i.test(m[2] || '') ? 1e6 : 1));
}
function faixaDeValor(r) {
  if (!r || r <= 0) return null;
  if (r <= 5000) return 'até R$ 5 mil';
  if (r <= 10000) return 'entre R$ 5 e 10 mil';
  if (r <= 20000) return 'entre R$ 10 e 20 mil';
  if (r <= 50000) return 'entre R$ 20 e 50 mil';
  if (r <= 100000) return 'entre R$ 50 e 100 mil';
  return 'acima de R$ 100 mil';
}
export function valorDoCartao(s, ind) {
  if (s.produto === 'essencial') return `Faixa de valor: ${faixaDeValor(valorEmReais(ind.valorVenda)) || ind.faixa || 'sob consulta'}`;
  // (Renato, 21/12/2026) "Valor da curadoria" -> "Faixa de investimento"
  if (ind.valorVenda) return `Faixa de investimento: ${ind.valorVenda}`;
  return ind.faixa ? `Faixa de investimento: ${ind.faixa}` : '';
}
// (Renato, 16/12/2026) cartão: nome, os 3 porquês e o valor; a trajetória (wiki) vai num botão, sem mini bio
function textoCartao(s, ind, i, tot) {
  const l = [`*${i + 1} de ${tot} · ${nomeBonito(ind.nome)}*`];
  if (ind.porque.length) l.push('', '*Por que esse nome*', ...ind.porque.map((p) => `• ${p}`));
  if (valorDoCartao(s, ind)) l.push('', `💰 ${valorDoCartao(s, ind)}`);
  let t = l.join('\n');
  if (t.length > 1000) t = t.slice(0, 999) + '…';
  return t;
}
// "me fala mais do cafu?", "e o Thiago?": acha o nome da curadoria citado na frase (nome inteiro ou
// um pedaço com 4+ letras que só um nome da lista tem). Só usa o que já veio na curadoria (perfil e porquês).
const PALAVRAS_COMUNS = new Set(['sobre', 'mais', 'pouco', 'falar', 'fala', 'quem', 'esse', 'essa', 'pode', 'como', 'qual', 'quero', 'para', 'saber']);
export function nomeCitado(lista, texto) {
  const t = ` ${semAcento(texto).replace(/[^a-z0-9 ]+/g, ' ')} `;
  const norm = (n) => semAcento(n).replace(/[^a-z0-9 ]+/g, ' ').trim();
  const inteiro = (lista || []).filter((i) => norm(i.nome) && t.includes(` ${norm(i.nome)} `));
  if (inteiro.length === 1) return inteiro[0];
  const achados = (lista || []).filter((i) => norm(i.nome).split(/\s+/).some((p) => p.length >= 4 && !PALAVRAS_COMUNS.has(p) && t.includes(` ${p} `)));
  return achados.length === 1 ? achados[0] : null;
}
function textoFicha(s, ind) {
  const l = [`*${nomeBonito(ind.nome)}*`];
  if (ind.perfil) l.push(ind.perfil);
  if (valorDoCartao(s, ind)) l.push(valorDoCartao(s, ind));
  if (ind.porque.length) l.push('', '*Por que esse nome*', ...ind.porque.map((p) => `• ${p}`));
  let t = l.join('\n');
  if (t.length > 1000) t = t.slice(0, 999) + '…';
  return t;
}
// mini bio (minibio_curta) e wiki de APRESENTAÇÃO do palestrante, buscadas uma vez e guardadas no item
async function buscarSobre(s, alvo, deps) {
  if (alvo.sobreOk || !deps.sobre) return;
  let falha = '';
  const info = await deps.sobre(alvo.id, alvo.nome, s.mesa.id).catch((e) => { falha = String(e.message || e).slice(0, 150); return null; });
  if (info) { alvo.bio = info.minibio || ''; alvo.wiki = info.wiki || ''; if (info.id && !alvo.id) alvo.id = info.id; alvo.sobreOk = true; }
  if (falha && deps.registrar) deps.registrar('sobre', { msg: falha }).catch(() => {});
}
// (Renato, 16/12/2026) com mini bio, o cartão mostra a bio e o link da wiki; os porquês vão para o
// botão "Por que contratar". Sem mini bio, continua o cartão com os porquês e o "Saber mais".
async function mostrarCartao(s, deps) {
  const m = s.mesa, ind = m.lista[m.idx];
  await buscarSobre(s, ind, deps);
  const imagem = /^https:\/\//.test(ind.foto) ? ind.foto : '';
  return deps.enviar({ tipo: 'botoes', imagem, texto: textoCartao(s, ind, m.idx, m.lista.length),
    botoes: [...botoesDoCartao(s), ...(ind.wiki ? [{ id: 'trajetoria', titulo: 'Trajetória completa' }] : ind.bio ? [{ id: 'trajetoria', titulo: 'Saber mais' }] : [])] });
}
// botão "Trajetória completa": a wiki de apresentação num botão de link e, logo abaixo, a escolha do cartão
async function trajetoriaDoCartao(s, deps) {
  const ind = s.mesa.lista[s.mesa.idx];
  await buscarSobre(s, ind, deps);
  // (Renato, 16/12/2026) sem wiki de apresentação: mostra a mini bio
  if (!ind.wiki && ind.bio) return deps.enviar({ tipo: 'botoes', texto: `*${nomeBonito(ind.nome)}*\n${ind.bio}\n\nQuer manter na seleção?`.slice(0, 1020), botoes: botoesDoCartao(s) });
  if (!ind.wiki) return deps.enviar({ tipo: 'botoes', texto: `A trajetória completa de ${nomeBonito(ind.nome)} está na curadoria: ${linkCuradoria(s.mesa.id)}\n\nQuer manter na seleção?`, botoes: botoesDoCartao(s) });
  await deps.enviar({ tipo: 'link', texto: `A trajetória completa de *${nomeBonito(ind.nome)}*: carreira, temas e vídeos.`, botao: 'Ver trajetória', url: ind.wiki });
  return deps.enviar({ tipo: 'botoes', texto: `Quer manter ${nomeBonito(ind.nome)} na seleção?`, botoes: botoesDoCartao(s) });
}
// ── pergunta livre sobre a curadoria (IA em _wa-pergunta.js, só com os dados da curadoria) ──
const SAUDACAO = /^\W*(oi+|ol[aá]|opa|bom dia|boa tarde|boa noite|e a[ií]|tudo (bem|bom)|ok|okay|blz|beleza|obrigad[oa]|valeu|show|legal|top)\W*$/i;
export const LIMITE_PERGUNTAS = 15;   // por conversa por dia; passou disso, a equipe assume
// (Márcio, 22/12/2026) sem troca na hora pelo nome reserva: o cliente vê os 5, diz quais não são e, no fim,
// conta o motivo, como faria com o curador. O motivo vai para a refação (novos nomes já com o ajuste).
const botoesDoCartao = () => [{ id: 'fica', titulo: '✓ Fica na curadoria' }, { id: 'nao', titulo: '✕ Não é esse' }];
const BOTOES_FIM = [{ id: 'agenda', titulo: 'Pedir agenda e valor' }, { id: 'rever', titulo: 'Rever a seleção' }, { id: 'equipe', titulo: 'Falar com a equipe' }];
async function perguntaLivre(s, valor, deps, naMesa) {
  const p = String(valor || '').trim();
  if (!deps.pergunta || p.length < 4 || SAUDACAO.test(p)) return false;
  const reg = (motivo, extra) => (deps.registrar ? deps.registrar(motivo, extra).catch(() => {}) : null);
  const botoes = naMesa ? botoesDoCartao(s) : BOTOES_FIM;
  const hoje = new Date().toISOString().slice(0, 10);
  if (!s.qa || s.qa.dia !== hoje) s.qa = { dia: hoje, n: 0, h: [] };
  if (s.qa.n >= LIMITE_PERGUNTAS) {
    await reg('pergunta-limite', { p: p.slice(0, 200) });
    await deps.enviar({ tipo: 'botoes', texto: 'Para irmos mais a fundo, o melhor é conversar com a nossa equipe. Ela te atende por aqui mesmo.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
    return true;
  }
  s.qa.n++;
  const atual = naMesa && s.mesa.lista[s.mesa.idx] ? s.mesa.lista[s.mesa.idx].nome : '';
  const r = await deps.pergunta({ pergunta: p, briefing: s.slots || {}, lista: s.mesa.lista, manter: s.mesa.manter, anteriores: s.qa.h, atual }).catch((e) => ({ tipo: 'erro', resposta: '', motivo: String(e.message || e).slice(0, 150) })) || { tipo: 'erro', resposta: '' };
  await reg('pergunta', { tipo: r.tipo, p: p.slice(0, 200), ...(r.motivo ? { msg: r.motivo } : {}) });
  if (!r || r.tipo === 'erro') return false;   // IA fora do ar: segue o caminho antigo (ficha ou menu)
  s.qa.h = [...s.qa.h, { p: p.slice(0, 300), t: r.tipo, r: String(r.resposta || '').slice(0, 500) }].slice(-3);
  if (r.tipo === 'equipe') { await equipe(s, deps); return true; }
  const texto = r.tipo === 'curadoria' ? r.resposta
    : r.tipo === 'preco' ? (naMesa ? 'Valor e agenda quem confirma é cada palestrante, por isso não passo de cabeça. Quando você terminar de ver os nomes, eu peço agenda e valor dos que ficarem.' : 'Valor e agenda quem confirma é cada palestrante, por isso não passo de cabeça. Toque em *Pedir agenda e valor* que a nossa equipe consulta para você.')
    : 'Por aqui eu te ajudo com a sua curadoria de palestrantes. Vamos seguir com ela?';
  const citado = r.tipo === 'curadoria' && !naMesa ? nomeCitado(s.mesa.lista, p) : null;
  await deps.enviar({ tipo: 'botoes', imagem: citado && /^https:\/\//.test(citado.foto) ? citado.foto : '', texto, botoes });
  return true;
}

// "me fale mais sobre ele / quem é o Cafu": mini bio + wiki de apresentação, sem passar pela IA
const PEDE_SOBRE = /\b(mais sobre|fal[ae]\w* (mais )?(sobre|d[oae])|me conta|conte\w* (mais|sobre)|quem e|bio|curriculo|perfil|wiki|trajetoria|historia)\b/;
const PEDE_PRECO = /\b(valor|preco|cache|custa|cobra|agenda|data|disponib\w*)\b/;
async function sobrePalestrante(s, alvo, deps, naMesa) {
  await buscarSobre(s, alvo, deps);
  const info = { minibio: alvo.bio || '', wiki: alvo.wiki || '' };
  const bio = info.minibio || alvo.perfil || '';
  const l = [`*${nomeBonito(alvo.nome)}*`];
  if (bio) l.push(bio);
  l.push('', info && info.wiki ? `Conheça a trajetória completa: ${info.wiki}` : `O perfil completo está na curadoria: ${linkCuradoria(s.mesa.id)}`);
  const atual = naMesa && alvo === s.mesa.lista[s.mesa.idx];
  if (atual) l.push('', 'Quer manter na seleção?');
  if (deps.registrar) deps.registrar('sobre', { bio: !!bio, wiki: !!info.wiki, id: !!(alvo.id) }).catch(() => {});
  return deps.enviar({ tipo: 'botoes', imagem: !naMesa && /^https:\/\//.test(alvo.foto) ? alvo.foto : '', texto: l.join('\n').slice(0, 1020), botoes: naMesa ? botoesDoCartao(s) : BOTOES_FIM });
}

async function responderMesa(s, valor, id, deps) {
  const t = semAcento(valor);
  if (id === 'sobre') return sobrePalestrante(s, s.mesa.lista[s.mesa.idx], deps, true);
  if (id === 'trajetoria') return trajetoriaDoCartao(s, deps);
  if (id === 'porque') return trajetoriaDoCartao(s, deps);   // cartão antigo (16/12) com "Por que contratar"
  if (!id && PEDE_SOBRE.test(t) && !PEDE_PRECO.test(t)) return sobrePalestrante(s, nomeCitado(s.mesa.lista, valor) || s.mesa.lista[s.mesa.idx], deps, true);
  // pergunta ("não entendi por que o Cafu?") não pode virar Trocar só por ter um "não" no meio
  if (!id && (/\?\s*$/.test(String(valor || '')) || String(valor || '').length > 60) && (await perguntaLivre(s, valor, deps, true))) return;
  // 'trocar' e 'pular' são os botões de cartões antigos (antes de 22/12/2026): valem como "Não é esse"
  const acao = id === 'fica' ? 'fica' : ['nao', 'trocar', 'pular'].includes(id) ? 'nao' : /\b(nao|troc\w*|outro|tira\w*|pula\w*|proximo)\b/.test(t) ? 'nao' : (/\b(fica|mant\w*|gostei|quero)\b/.test(t) || ehConfirmacao(valor)) ? 'fica' : '';
  if (!acao) {
    if (!id && (await perguntaLivre(s, valor, deps, true))) return;
    const outro = nomeCitado(s.mesa.lista, valor);
    if (outro && outro !== s.mesa.lista[s.mesa.idx]) { await deps.enviar({ tipo: 'texto', texto: textoFicha(s, outro) }); return mostrarCartao(s, deps); }
    // (16/12/2026) "me fale mais sobre ele" com a IA fora: responde em vez de repetir o cartão calado
    if (!id && String(valor || '').trim().length >= 4 && !SAUDACAO.test(String(valor || '').trim())) {
      return deps.enviar({ tipo: 'botoes', texto: `O que eu tenho de ${nomeBonito(s.mesa.lista[s.mesa.idx].nome)} está no cartão acima. O perfil completo de cada nome está na curadoria: ${linkCuradoria(s.mesa.id)}\n\nQuer manter na seleção?`, botoes: botoesDoCartao(s) });
    }
    return mostrarCartao(s, deps);
  }
  const m = s.mesa, ind = m.lista[m.idx];
  m.nao = (m.nao || []).filter((n) => n !== ind.nome);
  if (acao === 'nao') { m.manter = m.manter.filter((n) => n !== ind.nome); m.nao.push(ind.nome); }
  else if (acao === 'fica' && !m.manter.includes(ind.nome)) m.manter.push(ind.nome);
  m.idx++;
  if (m.idx < m.lista.length) return mostrarCartao(s, deps);
  return fimMesa(s, deps);
}
// seleção que vai para a agenda: no evento, os nomes de todos os temas, cada um com a sua curadoria
export function selecao(s) {
  const ev = eventoAtivo(s);
  if (!ev) return ((s.mesa && s.mesa.manter) || []).map((nome) => ({ nome, id: s.mesa.id }));
  return ev.curadorias.flatMap((c) => (ev.sel[c.id] || []).map((nome) => ({ nome, id: c.id })));
}
// evento: passa para o tema seguinte (os nomes dele podem ainda estar saindo: a mesma espera do cron)
async function proximoTema(s, deps) {
  const ev = eventoAtivo(s);
  ev.atual++; ev.esperandoProx = false;
  s.previa = { id: ev.curadorias[ev.atual].id, estado: 'gerando', em: Date.now() };
  s.fase = 'aguardando'; s.avisouEspera = false; s.esperaDesde = Date.now(); s.demorouAvisado = false;
  return verNomes(s, deps, false);
}
// "Rever a seleção": no evento, volta ao 1º tema e zera todos
async function reverSelecao(s, deps) {
  const ev = eventoAtivo(s);
  if (!ev) { s.mesa.idx = 0; s.mesa.manter = []; s.mesa.nao = []; s.mesa.pedeMotivo = false; s.fase = 'mesa'; return mostrarCartao(s, deps); }
  ev.atual = -1; ev.sel = {};
  return proximoTema(s, deps);
}
// (Márcio, 22/12/2026) "algum motivo para não gostar desse nome? aí eu já ajusto os próximos": depois dos 5,
// pergunta o motivo dos que não ficaram. A resposta (texto ou áudio) vai para a refação e fica guardada.
async function pedirMotivo(s, deps) {
  const m = s.mesa;
  m.pedeMotivo = true;
  const nomes = m.nao.map((n) => `*${nomeBonito(n)}*`);
  const lista = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}` : nomes[0];
  return deps.enviar({ tipo: 'botoes', texto: `Antes de seguir: algum motivo para ${nomes.length > 1 ? 'esses nomes não terem combinado' : 'esse nome não ter combinado'} (${lista})? Me conta por texto ou áudio que eu ajusto a busca e trago novos nomes no lugar.${m.manter.length ? ' Os que ficaram continuam na sua seleção.' : ''}`,
    botoes: [{ id: 'sem-motivo', titulo: 'Não, pode seguir' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
}
async function refazerComMotivo(s, motivo, deps) {
  const m = s.mesa;
  m.pedeMotivo = false;
  const r = deps.refazer ? await deps.refazer(m.id, s.conta && s.conta.sessao, m.manter, motivo).catch(() => null) : null;
  if (deps.registrar) deps.registrar('feedback', { ok: !!(r && r.ok), n: m.nao.length }).catch(() => {});
  if (!r || !r.ok) {
    m.refeita = true;   // não pergunta de novo nesta curadoria
    await deps.enviar({ tipo: 'texto', texto: r && r.limite
      ? 'Anotei o seu retorno. Esta curadoria já teve a sua nova rodada de nomes; para outras opções, a nossa equipe segue com você.'
      : 'Anotei o seu retorno, mas não consegui buscar novos nomes agora. A nossa equipe pode seguir com você.' });
    return fimMesa(s, deps, true);
  }
  s.refacao = { id: m.id, manter: m.manter.slice() };
  s.previa = { id: m.id, estado: 'gerando', em: Date.now() };
  s.fase = 'aguardando'; s.avisouEspera = true; s.esperaDesde = Date.now(); s.demorouAvisado = false;
  await deps.pendente(true);
  return deps.enviar({ tipo: 'texto', texto: 'Obrigado, isso me ajuda muito! Vou buscar novos nomes com esse ajuste. Leva uns minutos; assim que ficarem prontos, eu te mando aqui, um por vez.' });
}
async function fimMesa(s, deps, semMotivo = false) {
  s.fase = 'mesa-fim';
  const m = s.mesa;
  if (!semMotivo && (m.nao || []).length && !m.refeita) return pedirMotivo(s, deps);
  m.pedeMotivo = false;
  const n = m.manter.length;
  const ev = eventoAtivo(s);
  if (ev) {
    ev.sel[m.id] = m.manter.slice();
    const tema = rotulo(ev.curadorias[ev.atual].tema);
    if (ev.atual < ev.curadorias.length - 1) {
      ev.esperandoProx = true;
      return deps.enviar({ tipo: 'botoes', texto: `Fechamos o tema *${tema}*: ${n ? `${n} ${n === 1 ? 'nome ficou' : 'nomes ficaram'}` : 'nenhum nome ficou'}.\n\nPróximo tema: *${rotulo(ev.curadorias[ev.atual + 1].tema)}*.`,
        botoes: [{ id: 'prox-tema', titulo: 'Ver o próximo tema' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
    }
    const tot = selecao(s).length;
    const blocos = ev.curadorias.map((c) => {
      const nomes = ev.sel[c.id] || [];
      return `*${rotulo(c.tema)}*\n${nomes.length ? nomes.map((x) => `✅ ${nomeBonito(x)}`).join('\n') : 'Nenhum nome ficou.'}\n${linkCuradoria(c.id)}`;
    });
    await deps.enviar({ tipo: 'texto', texto: `🎯 *Sua seleção do evento* · ${tot} ${tot === 1 ? 'nome' : 'nomes'}\n\n${blocos.join('\n\n')}`.slice(0, 4000) });
    return deps.enviar({ tipo: 'botoes', texto: tot ? 'E agora? Eu peço agenda e valor para cada um, sem compromisso.' : 'Quer rever os nomes ou falar com a nossa equipe?', botoes: BOTOES_FIM });
  }
  // 1ª mensagem: a seleção com o botão que abre a curadoria (sem URL crua); 2ª: o que fazer agora
  await deps.enviar({ tipo: 'link', cabecalho: n ? `🎯 Sua seleção · ${n} ${n === 1 ? 'nome' : 'nomes'}` : '🎯 Sua seleção',
    texto: n ? m.manter.map((x) => `✅ *${nomeBonito(x)}*`).join('\n') : 'Nenhum nome ficou na seleção.',
    rodape: 'Com o porquê de cada nome', botao: 'Ver curadoria', url: linkCuradoria(m.id) });
  return deps.enviar({ tipo: 'botoes', texto: n ? 'E agora? Eu peço agenda e valor para cada um, sem compromisso.' : 'Quer rever os nomes ou falar com a nossa equipe?', botoes: BOTOES_FIM });
}
// a curadoria anterior com o botão de abrir, e as opções de seguir
async function lembrarCuradoria(s, deps) {
  const ev = eventoAtivo(s);
  if (ev && ev.esperandoProx) {
    return deps.enviar({ tipo: 'botoes', texto: `Ainda falta o tema *${rotulo(ev.curadorias[ev.atual + 1].tema)}* do seu evento. Vamos ver?`,
      botoes: [{ id: 'prox-tema', titulo: 'Ver o próximo tema' }, { id: 'nova', titulo: 'Nova curadoria' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  const sel = selecao(s);
  await deps.enviar({ tipo: 'link', cabecalho: '📋 Sua última curadoria', texto: sel.length ? sel.map((x) => `✅ *${nomeBonito(x.nome)}*`).join('\n') : 'Os nomes e o porquê de cada um estão na curadoria.',
    botao: 'Ver curadoria', url: linkCuradoria(s.mesa.id) });
  return deps.enviar({ tipo: 'botoes', texto: 'Quer seguir com ela ou começar uma nova?',
    botoes: [{ id: 'agenda', titulo: 'Pedir agenda e valor' }, { id: 'nova', titulo: 'Nova curadoria' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
}
async function responderFim(s, valor, id, deps) {
  // pediu o motivo dos que não ficaram: a resposta é o retorno para a refação
  if (s.mesa && s.mesa.pedeMotivo) {
    const v = String(valor || '').trim();
    if (id === 'sem-motivo' || (!id && /^\W*(n[aã]o|nada|nenhum|tanto faz|pode seguir|segue|seguir|ok|tudo bem)\W*$/i.test(v))) return fimMesa(s, deps, true);
    if (id || v.length < 4 || SAUDACAO.test(v)) return pedirMotivo(s, deps);
    return refazerComMotivo(s, v, deps);
  }
  const ev = eventoAtivo(s);
  if (ev && ev.esperandoProx && (id === 'prox-tema' || (!id && /\b(pr[oó]xim\w*|sim|bora|vamos|pode|seguir|segue)\b/i.test(String(valor || ''))))) return proximoTema(s, deps);
  if (id === 'rever') return reverSelecao(s, deps);
  if (id === 'agenda' || /agenda|valor|dispon/i.test(String(valor || ''))) return pedirAgenda(s, deps);
  if (!id && PEDE_SOBRE.test(semAcento(valor)) && nomeCitado(s.mesa.lista, valor)) return sobrePalestrante(s, nomeCitado(s.mesa.lista, valor), deps, false);
  if (!id && (await perguntaLivre(s, valor, deps, false))) return;
  const citado = nomeCitado(s.mesa.lista, valor);
  if (citado) return deps.enviar({ tipo: 'botoes', imagem: /^https:\/\//.test(citado.foto) ? citado.foto : '', texto: textoFicha(s, citado), botoes: BOTOES_FIM });
  // texto solto ("oi", uma pergunta): não repete a seleção inteira, oferece seguir ou começar outra
  return lembrarCuradoria(s, deps);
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
    evento: false, continuacao: true, canal: 'whatsapp' })
    .catch(() => ({ erro: true, mensagem: 'Tive um probleminha aqui. Pode repetir, por favor?', slots: s.slots, widget: s.widget }));
  return seguirAssinante(s, j, deps);
}
async function seguirAssinante(s, j, deps) {
  s.slots = j.slots || s.slots;
  if (!s.slots.telefone) s.slots.telefone = s.fone;
  if (await conferirNome(s, j, deps)) return;
  if (j.completo) {
    // a despedida do chat ("é só isso que eu precisava") não vai: o finalizarAssinante já avisa, e na
    // Essencial ainda falta o teto. Mandar as duas saía duplicado no WhatsApp (teste de 14/12).
    if (j.mensagem) s.hist.push({ role: 'santiago', content: j.mensagem });
    if (s.produto === 'essencial' && !s.teto) return perguntarTeto(s, deps);
    return finalizarAssinante(s, deps);
  }
  s.widget = j.widget || null; s.campo = (j.widget && j.widget.campo) || '';
  if (j.mensagem) {
    s.hist.push({ role: 'santiago', content: j.mensagem });
    for (const m of telaWhats(s, cabecalhoEtapa(j.erro ? null : j.etapa) + j.mensagem, j.erro ? null : s.widget)) await deps.enviar(m);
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
  // contou que são vários palestrantes: antes de montar, os temas de cada um
  if (!s.eventoVisto && pediuEvento(s)) return proporTemas(s, deps);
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
  const temas = s.evento && s.evento.temas && s.evento.temas.length > 1 ? s.evento.temas : [null];
  await deps.enviar({ tipo: 'texto', texto: temas.length > 1
    ? `Perfeito, é tudo o que eu precisava. Estou montando as ${temas.length} curadorias do seu evento, uma por tema; leva uns minutos e eu te aviso aqui.`
    : 'Perfeito, é tudo o que eu precisava. Estou montando a sua curadoria agora; leva uns minutos e eu te aviso aqui.' });
  // evento: uma curadoria por tema (mesmo briefing, só o tema muda), como o projeto da ferramenta
  const criadas = [];
  let r = null;
  for (const t of temas) {
    const c = t ? { ...corpo, macroTema: t, macroTemaSecundario: '', microTema: t === sl.macroTema ? corpo.microTema : '', briefing: notaEvento(corpo.briefing, temas, t) } : corpo;
    const x = await deps.curar(c, s.pessoa).catch((e) => ({ ok: false, erro: e.message }));
    if (x && x.ok && x.id) { criadas.push({ tema: t, id: x.id }); if (!r) r = x; }
    else { if (!r || !r.ok) r = x; if (t && deps.registrar) deps.registrar('evento-tema-falhou', { tema: t, erro: String((x && x.erro) || '').slice(0, 120) }).catch(() => {}); }
  }
  if (s.evento) s.evento.curadorias = criadas;
  if (r && r.ok && r.id) {
    // daqui em diante é a mesma espera e a mesma Mesa da LP. (Renato, 21/12/2026) o combinado da Contratação
    // Protegida aparece também para o assinante, antes dos nomes: os nomes só saem depois do "Li e concordo"
    s.curadoria = { id: r.id, em: Date.now() };
    s.previa = { id: r.id, estado: 'gerando' }; s.conta = { sessao: r.sessao };
    s.avisouEspera = true;
    return pedirTermos(s, deps);
  }
  s.fase = 'conversa';
  return deps.enviar({ tipo: 'botoes', texto: `Não consegui registrar a curadoria agora${r && r.erro ? ': ' + r.erro : ''}. Se continuar, a nossa equipe te ajuda.`, botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
}

// ── etapa 7: pedir agenda e valor dos que ficaram (o mesmo pedido da página da curadoria) ──
// A LP grátis pula formato, horário, duração e local; o palestrante precisa deles para responder.
// Pergunta só o que falta (igual ao pedirEventoDisponibilidade da ferramenta), salva no briefing e
// pede um nome por vez. Conta da LP sem CNPJ: pede o CNPJ na primeira vez (precisaCnpj).
const UF_NOME = { acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF', brasilia: 'DF', 'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso do sul': 'MS', 'mato grosso': 'MT', 'minas gerais': 'MG', minas: 'MG', para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO' };
const vazioEv = (v) => !String(v || '').trim() || /a definir|n[aã]o sei/i.test(String(v));
const ehOnlineEv = (c) => /online/i.test(c.formato || '');
const hoje = () => new Date().toISOString().slice(0, 10);
export function lerData(t) {
  const m = String(t || '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?/);
  if (!m) return '';
  const d = +m[1], mes = +m[2];
  if (d < 1 || d > 31 || mes < 1 || mes > 12) return '';
  let a = m[3] ? +m[3] : new Date().getFullYear();
  if (a < 100) a += 2000;
  if (new Date(Date.UTC(a, mes - 1, d)).getUTCDate() !== d) return '';   // 31/02 não existe
  let iso = `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  if (!m[3] && iso < hoje()) iso = `${a + 1}${iso.slice(4)}`;   // "15/03" sem ano = a próxima
  return iso >= hoje() ? iso : '';
}
export function lerHora(t) {
  const x = semAcento(t);
  const m = x.match(/(\d{1,2})\s*(?:h|:|hs|horas?)\s*(\d{2})?/) || x.match(/(\d{1,2})\s*(?:da|de)\s*(?:manha|tarde|noite)/) || x.match(/^\s*(\d{1,2})\s*$/);
  if (!m) return '';
  let h = +m[1]; const mi = m[2] ? +m[2] : 0;
  if (/\b(tarde|noite)\b/.test(x) && h < 12) h += 12;
  if (h > 23 || mi > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(Math.round(mi / 15) * 15 % 60).padStart(2, '0')}`;
}
function lerUF(t, ESTADOS) {
  const x = semAcento(t).replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const sig = x.toUpperCase();
  if (sig.length === 2 && ESTADOS.includes(sig)) return sig;
  const nomes = Object.keys(UF_NOME).sort((a, b) => b.length - a.length);
  const n = nomes.find((k) => x === k || x.includes(k));
  return n ? UF_NOME[n] : '';
}
function lerCidade(t, lista) {
  const x = semAcento(t).trim();
  return lista.find((c) => semAcento(c) === x) || lista.find((c) => semAcento(c).startsWith(x) && x.length >= 4) || '';
}
function faltaAgenda(s) {
  const c = { ...(s.slots || {}), ...(s.agenda.campos || {}) };
  const f = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(c.data || '')) || c.data < hoje()) f.push('data');
  if (vazioEv(c.formato)) f.push('formato');
  if (vazioEv(c.horario)) f.push('horario');
  if (vazioEv(c.duracao)) f.push('duracao');
  if (!ehOnlineEv(c)) { if (vazioEv(c.estado)) f.push('estado'); if (vazioEv(c.cidade)) f.push('cidade'); }
  return f;
}
async function pedirAgenda(s, deps) {
  const sel = selecao(s);
  const jaPedidos = new Set((s.agenda && s.agenda.pedidos) || []);
  const nomes = [...new Set(sel.map((x) => x.nome))].filter((n) => !jaPedidos.has(n));
  if (!nomes.length) {
    return deps.enviar({ tipo: 'botoes', texto: sel.length ? 'Já pedi a agenda e o valor de todos que ficaram. Te aviso aqui assim que cada um responder.' : 'Nenhum nome ficou na sua seleção ainda.', botoes: [{ id: 'rever', titulo: 'Rever a seleção' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  s.agenda = { ...(s.agenda || {}), nomes, campos: (s.agenda && s.agenda.campos) || {}, pedidos: [...jaPedidos],
    ids: { ...((s.agenda && s.agenda.ids) || {}), ...Object.fromEntries(sel.map((x) => [x.nome, x.id])) } };
  s.fase = 'agenda';
  s.agenda.confirmar = false;
  if (faltaAgenda(s).length) await deps.enviar({ tipo: 'texto', texto: `Vou pedir a agenda e o valor de ${nomes.map(nomeBonito).join(', ')}. Para o palestrante responder, ele precisa saber quando, onde e como é o evento.` });
  return proximaPergunta(s, deps);
}
async function proximaPergunta(s, deps) {
  if (s.agenda.cnpj) return deps.enviar({ tipo: 'texto', texto: s.agenda.cnpj === 'empresa' ? 'E qual o nome da empresa?' : 'Para pedir a agenda, preciso do CNPJ da empresa: a proposta e o contrato saem no nome dela. Qual é?' });
  const falta = faltaAgenda(s);
  s.agenda.perg = falta[0] || '';
  if (!s.agenda.perg) return confirmarAgenda(s, deps);
  const E = deps.enums;
  if (s.agenda.perg === 'data') return falar(s, deps, 'Qual a data do evento? (ex.: 15/03)');
  if (s.agenda.perg === 'formato') return falar(s, deps, 'É palestra, treinamento ou mentoria? Presencial ou online?', { campo: 'formato', tipo: 'chips', opcoes: E.FORMATOS });
  if (s.agenda.perg === 'horario') return falar(s, deps, 'Que horas começa? (ex.: 9h ou 14:30)');
  if (s.agenda.perg === 'duracao') return falar(s, deps, 'Quanto tempo de palestra?', { campo: 'duracao', tipo: 'chips', opcoes: E.DURACOES });
  if (s.agenda.perg === 'estado') return falar(s, deps, 'Em que estado vai ser? (ex.: PR ou Paraná)');
  return falar(s, deps, 'E em qual cidade?');
}
// Antes de pedir: o pedido vai de verdade para a equipe e para o palestrante (fluxo de
// disponibilidade do HubSpot), então o cliente confere nomes e evento e confirma (14/12).
async function confirmarAgenda(s, deps) {
  const a = s.agenda, c = { ...(s.slots || {}), ...(a.campos || {}) };
  a.confirmar = true;
  const data = String(c.data || '').split('-').reverse().join('/');
  const onde = ehOnlineEv(c) ? 'online' : `em ${[c.cidade, c.estado].filter(Boolean).join('/')}`;
  const evento = [data, c.horario, onde, c.formato, c.duracao].filter(Boolean).join(' · ');
  const lista = a.nomes.map((n) => `• ${nomeBonito(n)}`).join('\n');
  return deps.enviar({ tipo: 'botoes', texto: `Vou pedir a agenda e o valor de:\n${lista}\n\nEvento: ${evento}\n\nO pedido vai para a nossa equipe e para cada palestrante. Confirma?`,
    botoes: [{ id: 'agenda-ok', titulo: 'Confirmar pedido' }, { id: 'rever', titulo: 'Rever a seleção' }] });
}
async function responderAgenda(s, valor, deps, id = '') {
  const a = s.agenda, E = deps.enums;
  if (a.confirmar) {
    if (id === 'agenda-ok' || (!id && ehConfirmacao(valor))) { a.confirmar = false; return enviarPedidos(s, deps); }
    if (id === 'rever') { a.confirmar = false; return reverSelecao(s, deps); }
    return confirmarAgenda(s, deps);
  }
  if (a.cnpj === 'cnpj') { const d = String(valor || '').replace(/\D/g, ''); if (d.length !== 14) return deps.enviar({ tipo: 'texto', texto: 'Esse CNPJ não fechou: são 14 números. Pode mandar de novo?' }); a.documento = d; a.cnpj = ''; return enviarPedidos(s, deps); }
  if (a.cnpj === 'empresa') { if (String(valor || '').trim().length < 2) return proximaPergunta(s, deps); a.empresa = String(valor).trim(); a.cnpj = ''; return enviarPedidos(s, deps); }
  let v = '', erro = '';
  if (a.perg === 'data') { v = lerData(valor); erro = 'Não entendi a data (ou ela já passou). Me manda no formato dia/mês, ex.: 15/03.'; }
  else if (a.perg === 'formato') { v = E.FORMATOS.find((f) => f === valor) || E.FORMATOS.find((f) => semAcento(f) === semAcento(valor)) || ''; erro = 'Escolhe uma das opções, por favor.'; }
  else if (a.perg === 'horario') { v = lerHora(valor); erro = 'Não entendi o horário. Ex.: 9h, 14:30.'; }
  else if (a.perg === 'duracao') { v = E.DURACOES.find((f) => f === valor) || E.DURACOES.find((f) => semAcento(f) === semAcento(valor)) || ''; erro = 'Escolhe uma das opções, por favor.'; }
  else if (a.perg === 'estado') { v = lerUF(valor, E.ESTADOS); erro = 'Não achei esse estado. Pode mandar a sigla, tipo SP?'; }
  else if (a.perg === 'cidade') { v = lerCidade(valor, E.CIDADES[a.campos.estado || s.slots.estado] || []); erro = 'Não achei essa cidade nesse estado. Confere o nome?'; }
  if (!v) { await deps.enviar({ tipo: 'texto', texto: erro }); return proximaPergunta(s, deps); }
  a.campos[a.perg] = v;
  if (a.perg === 'formato' && /online/i.test(v)) { a.campos.estado = 'Online'; a.campos.cidade = ''; }
  return proximaPergunta(s, deps);
}
async function enviarPedidos(s, deps) {
  const a = s.agenda, sessao = s.conta && s.conta.sessao;
  const idDe = (nome) => (a.ids && a.ids[nome]) || s.mesa.id;
  if (Object.keys(a.campos).length && !a.briefingSalvo) {
    const c = { ...a.campos };
    if (c.estado) c.local = c.estado;
    // evento: os dados do evento vão para a curadoria de cada tema que tem nome pedido
    a.salvos = a.salvos || [];
    for (const cid of [...new Set(a.nomes.map(idDe))].filter((x) => !a.salvos.includes(x))) {
      const r = await deps.briefing(cid, sessao, c).catch(() => null);
      if (!r || !r.ok) return deps.enviar({ tipo: 'botoes', texto: (r && r.erro) || 'Não consegui salvar os dados do evento agora. Tenta de novo?', botoes: [{ id: 'agenda', titulo: 'Pedir agenda e valor' }] });
      a.salvos.push(cid);
    }
    a.briefingSalvo = true;
    Object.assign(s.slots, a.campos);
  }
  const dataIso = a.campos.data || s.slots.data;
  const datas = dataIso.split('-').reverse().join('/');
  const ok = [];
  for (const nome of [...a.nomes]) {
    const extra = { ...(a.documento ? { documento: a.documento } : {}), ...(a.empresa ? { empresa: a.empresa } : {}) };
    const r = await deps.disponibilidade(idDe(nome), sessao, nome, datas, extra).catch(() => ({ status: 500, j: {} }));
    if (r.status === 428 && r.j && r.j.precisaCnpj) {
      a.cnpj = r.j.campo === 'empresa' ? 'empresa' : 'cnpj';
      if (a.cnpj === 'cnpj') delete a.documento;
      if (ok.length) await deps.enviar({ tipo: 'texto', texto: `Pedi a agenda de ${ok.join(', ')}.` });
      return deps.enviar({ tipo: 'texto', texto: r.j.campo === 'empresa' ? 'E qual o nome da empresa?' : (r.j.erro || 'Para pedir a agenda, preciso do CNPJ da empresa. Qual é?') });
    }
    if (r.status === 200 && r.j && r.j.ok) { ok.push(nome); a.pedidos.push(nome); a.nomes = a.nomes.filter((n) => n !== nome); continue; }
    s.fase = 'mesa-fim';
    if (ok.length) await deps.enviar({ tipo: 'texto', texto: `Pedi a agenda e o valor de ${ok.join(', ')}.` });
    return deps.enviar({ tipo: 'botoes', texto: (r.j && r.j.erro) || `Não consegui pedir a agenda de ${nome} agora.`, botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  }
  s.fase = 'mesa-fim';
  return deps.enviar({ tipo: 'texto', texto: `Pronto! Pedi a agenda e o valor de ${ok.join(', ')} para ${datas}. A PSA consulta cada palestrante e te avisa aqui assim que ele responder, em até 1 dia útil.` });
}

// ── etapa 9: quero contratar (botão que vem com a resposta do palestrante) ──
async function queroContratar(s, nome, deps) {
  // evento: o nome pode ser de outro tema que não o da última Mesa
  const id = (s.agenda && s.agenda.ids && s.agenda.ids[nome]) || (selecao(s).find((x) => x.nome === nome) || {}).id || (s.mesa && s.mesa.id);
  if (!id || !s.conta) return equipe(s, deps);
  const r = await deps.escolher(id, s.conta.sessao, nome).catch(() => null);
  if (!r || !r.ok) return deps.enviar({ tipo: 'botoes', texto: (r && r.erro) || 'Não consegui registrar agora.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  const q = await deps.equipe(id).catch(() => null);
  await deps.enviar({ tipo: 'texto', texto: `Anotado! ${q && q.nome && q.nome !== 'equipe' ? `A ${q.nome}, da PSA,` : 'A nossa equipe'} vai seguir com a proposta de ${nomeBonito(nome)}. Se preferir adiantar, o WhatsApp é este:` });
  if (q && q.fone) await deps.enviar({ tipo: 'contato', nome: `${q.nome || 'Equipe'} · PSA`, fone: q.fone });
}

// ── "Sou assinante" de um número que não está na conta: código de 6 números no e-mail da conta ──
// A resposta é a mesma exista ou não o e-mail (não revela quem é assinante). Confirmado, o número
// fica ligado à conta (ac:wa:vinculos) e a conversa segue igual à de quem foi achado pelo celular.
const EMAIL_RX = /[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/i;
async function pedirCodigo(s, valor, deps) {
  const email = (String(valor || '').match(EMAIL_RX) || [''])[0].toLowerCase();
  if (!email) return deps.enviar({ tipo: 'texto', texto: 'Não achei um e-mail nessa mensagem. Qual o e-mail que você usa para entrar na Auto Curadoria?' });
  const r = await deps.pedirCodigo(email).catch(() => null);
  if (r && r.limite) return deps.enviar({ tipo: 'botoes', texto: 'Já mandei códigos demais por agora. Tenta de novo daqui a pouco, ou fale com a nossa equipe.', botoes: [{ id: 'equipe', titulo: 'Falar com a equipe' }] });
  s.fase = 'assinante-codigo'; s.emailCodigo = email;
  return deps.enviar({ tipo: 'botoes', texto: `Se ${email} for o e-mail de um assinante, acabei de mandar para ele um código de 6 números (confira também o spam). Me manda o código aqui.`,
    botoes: [{ id: 'outro-email', titulo: 'Usar outro e-mail' }, { id: 'p:gratis', titulo: 'Fazer a grátis' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
}
async function conferirCodigo(s, valor, id, deps) {
  if (id === 'outro-email') { s.fase = 'assinante'; return deps.enviar({ tipo: 'texto', texto: 'Qual o e-mail?' }); }
  if (id === 'p:gratis' || id === 'p:essencial') { s.fase = 'produto'; return escolherProduto(s, valor, id, deps); }
  const cod = String(valor || '').replace(/\D/g, '');
  if (EMAIL_RX.test(String(valor || ''))) return pedirCodigo(s, valor, deps);   // mandou outro e-mail direto
  if (cod.length !== 6) return deps.enviar({ tipo: 'texto', texto: 'O código tem 6 números. Pode mandar só ele?' });
  const r = await deps.conferirCodigo(cod).catch(() => null);
  if (r && r.ok && r.pessoa) {
    delete s.emailCodigo;
    s.pessoa = r.pessoa; s.fase = 'inicio';
    await deps.enviar({ tipo: 'texto', texto: 'Pronto, número confirmado! Da próxima vez eu já te reconheço por aqui.' });
    return inicio(s, { tipo: 'outro' }, deps);
  }
  if (r && r.restam > 0) return deps.enviar({ tipo: 'texto', texto: `Esse código não confere. Confere no e-mail e manda de novo (mais ${r.restam} ${r.restam === 1 ? 'tentativa' : 'tentativas'}).` });
  s.fase = 'assinante';
  return deps.enviar({ tipo: 'texto', texto: 'Esse código não vale mais. Me manda o e-mail de novo que eu gero outro.' });
}
