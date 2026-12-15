// ── Auto Curadoria pelo WhatsApp (14/12/2026): cliente da WhatsApp Cloud API ──
// Número novo, só da Auto Curadoria, direto na API oficial da Meta (sem tchat). As mensagens
// chegam em api/wa.js; a conversa é a mesma da LP grátis (api/_wa-fluxo.js chama o /api/chat).
//
// Configuração no Redis (a Vercel de produção não é nossa; mesmo padrão do token reserva do
// HubSpot), com a env como alternativa:
//   ac:wa:cfg  hash  token | phoneId | verify | appSecret | transcricao | ligado ('0' desliga)
// Grava pelo POST /api/wa {acao:'config', sessao} com sessão de super admin.
import crypto from 'node:crypto';
import { redis } from './_lib.js';

export const K_CFG_WA = 'ac:wa:cfg';
const GRAPH = 'https://graph.facebook.com/v23.0';
let _cfg = null, _cfgEm = 0;

export async function cfgWA(forcar = false) {
  if (!forcar && _cfg && Date.now() - _cfgEm < 60000) return _cfg;
  let h = {};
  try { h = (await redis().hgetall(K_CFG_WA)) || {}; } catch (e) {}
  _cfg = {
    token: h.token || process.env.WA_TOKEN || '',
    phoneId: h.phoneId || process.env.WA_PHONE_ID || '',
    verify: h.verify || process.env.WA_VERIFY_TOKEN || '',
    appSecret: h.appSecret || process.env.WA_APP_SECRET || '',
    // fluxo de transcrição do n8n (decisão do Renato, 14/12). Sem ele, usa o do board (o mesmo da LP).
    transcricao: h.transcricao || process.env.WA_TRANSCRICAO_URL || '',
    ligado: String(h.ligado ?? process.env.WA_LIGADO ?? '1') !== '0',
    // porta de entrada (14/12): o número é compartilhado com o marketing e a caixa do HubSpot, então
    // conversa NOVA só abre se a mensagem tiver uma destas frases (vírgula separa). O link wa.me da
    // Auto Curadoria já vem com "Quero fazer minha Auto Curadoria".
    gatilho: h.gatilho || 'auto curadoria',
    // modelo aprovado da resposta do palestrante (fora da janela de 24 h), ver _wa-avisos.js
    tplResposta: h.tplResposta || '',
    tplIdioma: h.tplIdioma || 'pt_BR',
  };
  _cfgEm = Date.now();
  return _cfg;
}

// Número compartilhado (marketing + caixa do HubSpot): quem NÃO está numa conversa com o Márcio só
// entra se a mensagem trouxer a frase do link da Auto Curadoria, ou se for o botão "Quero contratar"
// do aviso de resposta do palestrante (payload qc|). O resto fica só na caixa do HubSpot, sem resposta.
const normPorta = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
// gatilho '*' = número só da Auto Curadoria: qualquer mensagem abre a conversa (número da Maria, 15/12)
export function portaDeEntrada(entrada, gatilho = 'auto curadoria') {
  if (String(gatilho).trim() === '*') return true;
  if (entrada.tipo === 'botao' && /^qc\|/.test(entrada.id || '')) return true;
  const texto = normPorta(entrada.tipo === 'texto' ? entrada.texto : entrada.titulo);
  if (!texto) return false;
  return String(gatilho).split(',').map(normPorta).filter(Boolean).some((g) => texto.includes(g));
}

// assinatura da Meta (X-Hub-Signature-256 = sha256=HMAC(appSecret, corpo cru))
export function assinaturaOk(cru, cabecalho, appSecret) {
  if (!appSecret) return true;   // sem segredo configurado não dá para conferir (só no começo dos testes)
  if (!cru || !cabecalho) return false;
  const esperado = 'sha256=' + crypto.createHmac('sha256', appSecret).update(cru).digest('hex');
  const a = Buffer.from(esperado), b = Buffer.from(String(cabecalho));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ── formato neutro das mensagens (o fluxo fala nele; aqui vira o JSON da Meta) ──
//   {tipo:'texto', texto}
//   {tipo:'botoes', texto, botoes:[{id, titulo}]}        até 3, título até 20 caracteres
//   {tipo:'lista', texto, botao, linhas:[{id, titulo, desc}]}  até 10, título 24, descrição 72
//   {tipo:'imagem', url, legenda}   {tipo:'audio', url}   {tipo:'contato', nome, fone}
export const corta = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length <= n ? t : t.slice(0, n - 1).trimEnd() + '…'; };

export function paraMeta(para, m) {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: para };
  const corpo = (t) => ({ text: String(t || '').slice(0, 1024) || '…' });
  // título (cabecalho, até 60) e rodapé cinza (rodape, até 60) das mensagens interativas
  const cab = (m) => (m.imagem ? { header: { type: 'image', image: m.imagemId ? { id: m.imagemId } : { link: m.imagem } } } : m.cabecalho ? { header: { type: 'text', text: corta(m.cabecalho, 60) } } : {});
  const rod = (m) => (m.rodape ? { footer: { text: corta(m.rodape, 60) } } : {});
  if (m.tipo === 'botoes') {
    // cartão da Mesa: foto do palestrante no topo da mensagem com os botões
    return { ...base, type: 'interactive', interactive: { type: 'button', ...cab(m), body: corpo(m.texto), ...rod(m),
      action: { buttons: m.botoes.slice(0, 3).map(b => ({ type: 'reply', reply: { id: String(b.id).slice(0, 256), title: corta(b.titulo, 20) } })) } } };
  }
  // {tipo:'link', texto, botao, url, cabecalho?, rodape?}: botão que abre o link, no lugar da URL crua
  if (m.tipo === 'link') {
    return { ...base, type: 'interactive', interactive: { type: 'cta_url', ...cab(m), body: corpo(m.texto), ...rod(m),
      action: { name: 'cta_url', parameters: { display_text: corta(m.botao || 'Abrir', 20), url: String(m.url) } } } };
  }
  if (m.tipo === 'lista') {
    return { ...base, type: 'interactive', interactive: { type: 'list', body: corpo(m.texto),
      action: { button: corta(m.botao || 'Ver opções', 20), sections: [{ title: corta(m.secao || 'Opções', 24),
        rows: m.linhas.slice(0, 10).map(l => ({ id: String(l.id).slice(0, 200), title: corta(l.titulo, 24), ...(l.desc ? { description: corta(l.desc, 72) } : {}) })) }] } } };
  }
  if (m.tipo === 'imagem') return { ...base, type: 'image', image: { link: m.url, ...(m.legenda ? { caption: String(m.legenda).slice(0, 1024) } : {}) } };
  if (m.tipo === 'audio') return { ...base, type: 'audio', audio: { link: m.url } };
  if (m.tipo === 'contato') {
    const d = String(m.fone || '').replace(/\D/g, '');
    return { ...base, type: 'contacts', contacts: [{ name: { formatted_name: m.nome, first_name: m.nome }, phones: [{ phone: '+' + d, wa_id: d, type: 'CELL' }] }] };
  }
  return { ...base, type: 'text', text: { body: String(m.texto || '').slice(0, 4096), preview_url: true } };
}

// texto interativo passa de 1024 caracteres: manda o texto antes e os botões com uma linha curta
export function caber(m) {
  if ((m.tipo === 'botoes' || m.tipo === 'lista' || m.tipo === 'link') && String(m.texto || '').length > 1024) {
    return [{ tipo: 'texto', texto: m.texto }, { ...m, texto: m.tipo === 'lista' ? 'Escolha uma opção:' : 'Toque numa opção:' }];
  }
  return [m];
}

async function graph(caminho, metodo, corpo) {
  const c = await cfgWA();
  if (!c.token || !c.phoneId) throw new Error('WhatsApp não configurado (ac:wa:cfg)');
  const r = await fetch(`${GRAPH}${caminho}`, {
    method: metodo, headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`Meta ${r.status} ${caminho}: ${t.slice(0, 400)}`);
  return t ? JSON.parse(t) : {};
}

// Foto por link falha DEPOIS do envio quando o servidor da foto responde com tipo genérico
// (application/octet-stream: erro 131053 no status, teste de 14/12) e aí o cartão some. Então a
// gente baixa, descobre o tipo pelos primeiros bytes e sobe na Meta; o id vale 30 dias (cache 25).
export function tipoDaImagem(buf) {
  const b = buf.subarray(0, 12);
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}
// O WhatsApp dá ao cartão a largura da foto do topo: foto vertical ou quadrada vira um balão
// estreito (teste de 14/12). Encaixa a foto inteira numa moldura 1200x628 com o fundo dela mesma
// desfocado. Sem o sharp (ou com erro), segue com a foto original.
export async function emMolduraLarga(buf) {
  try {
    const sharp = (await import('sharp')).default;
    const W = 1200, H = 628;
    const meta = await sharp(buf).rotate().metadata();
    if (meta.width && meta.height && meta.width / meta.height >= 1.6) return null;   // já é larga
    const fundo = await sharp(buf).rotate().resize(W, H, { fit: 'cover' }).blur(40).modulate({ brightness: 0.55 }).toBuffer();
    const frente = await sharp(buf).rotate().resize(W, H, { fit: 'inside' }).toBuffer();
    return await sharp(fundo).composite([{ input: frente, gravity: 'center' }]).jpeg({ quality: 85 }).toBuffer();
  } catch (e) { return null; }
}
async function idDaFoto(url) {
  const chave = `ac:wa:midia2:${crypto.createHash('sha1').update(url).digest('hex')}`;
  const r = redis();
  const salvo = await r.get(chave).catch(() => null);
  if (salvo) return salvo;
  const f = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!f.ok) throw new Error(`foto ${f.status}`);
  let buf = Buffer.from(await f.arrayBuffer());
  if (buf.length > 5 * 1024 * 1024) throw new Error('foto maior que 5 MB');
  let tipo = tipoDaImagem(buf);
  if (!tipo) throw new Error('foto em formato que o WhatsApp não aceita');
  const larga = await emMolduraLarga(buf);
  if (larga) { buf = larga; tipo = 'image/jpeg'; }
  const c = await cfgWA();
  const fd = new FormData();
  fd.append('messaging_product', 'whatsapp');
  fd.append('type', tipo);
  fd.append('file', new Blob([buf], { type: tipo }), `foto.${tipo.split('/')[1]}`);
  const up = await fetch(`${GRAPH}/${c.phoneId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}` }, body: fd });
  const j = await up.json().catch(() => ({}));
  if (!up.ok || !j.id) throw new Error(`upload ${up.status} ${JSON.stringify(j).slice(0, 200)}`);
  await r.set(chave, j.id, 'EX', 25 * 86400).catch(() => {});
  return j.id;
}

// Saída real (Meta) ou simulada (testes e simulador: guarda e não envia nada).
export function saidaMeta(para) {
  return {
    simulada: false,
    async enviar(m) {
      const c = await cfgWA();
      for (let p of caber(m)) {
        if (p.imagem) {
          try { p = { ...p, imagemId: await idDaFoto(p.imagem) }; }
          catch (e) { console.error('WA_FOTO_FALHOU', e.message.slice(0, 200)); p = { ...p, imagem: '' }; }   // sem foto, mas o cartão vai
        }
        try { await graph(`/${c.phoneId}/messages`, 'POST', paraMeta(para, p)); }
        catch (e) {
          // botão de link recusado: manda o texto com a URL, que sempre funciona
          if (p.tipo === 'link') { await graph(`/${c.phoneId}/messages`, 'POST', paraMeta(para, { tipo: 'texto', texto: `${p.cabecalho ? `*${p.cabecalho}*\n` : ''}${p.texto}\n\n${p.botao}: ${p.url}` })); continue; }
          if (!p.imagem) throw e;
          // foto que a Meta não conseguiu baixar: manda o cartão sem a foto
          console.error('WA_FOTO_FALHOU', e.message.slice(0, 200));
          await graph(`/${c.phoneId}/messages`, 'POST', paraMeta(para, { ...p, imagem: '' }));
        }
      }
    },
  };
}
export function saidaSimulada() {
  const enviadas = [];
  return { simulada: true, enviadas, async enviar(m) { enviadas.push(...caber(m)); } };
}

// Modelo aprovado (fora da janela de 24 h): variáveis do corpo e, se houver, o payload do 1º botão de resposta rápida
export async function graphEnviarModelo(para, nome, idioma, variaveis = [], payloadBotao = '') {
  const c = await cfgWA();
  const components = [{ type: 'body', parameters: variaveis.map((v) => ({ type: 'text', text: corta(v, 900) })) }];
  if (payloadBotao) components.push({ type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: payloadBotao.slice(0, 256) }] });
  return graph(`/${c.phoneId}/messages`, 'POST', { messaging_product: 'whatsapp', to: String(para).replace(/\D/g, ''), type: 'template', template: { name: nome, language: { code: idioma }, components } });
}

// "visto" + digitando... (enquanto o Márcio pensa). Nunca lança.
export async function marcarLido(msgId) {
  try { const c = await cfgWA(); await graph(`/${c.phoneId}/messages`, 'POST', { messaging_product: 'whatsapp', status: 'read', message_id: msgId, typing_indicator: { type: 'text' } }); } catch (e) {}
}

// baixa a mídia (áudio) que o cliente mandou
export async function baixarMidia(mediaId) {
  const info = await graph(`/${mediaId}`, 'GET');
  const c = await cfgWA();
  const r = await fetch(info.url, { headers: { Authorization: `Bearer ${c.token}` } });
  if (!r.ok) throw new Error(`mídia ${r.status}`);
  return { bytes: Buffer.from(await r.arrayBuffer()), mime: String(info.mime_type || 'audio/ogg').split(';')[0].trim() };
}

// Áudio do cliente vira texto. 1º o fluxo do n8n (ac:wa:cfg transcricao), senão o do board (o mesmo
// da LP; ele só aceita origem da Auto Curadoria, e daqui do servidor mandamos essa origem).
const TRANSCREVER_BOARD = 'https://psa-ia-board.vercel.app/api/auto-curadoria/transcrever';
export async function transcrever(mediaId, pergunta = '') {
  const { bytes, mime } = await baixarMidia(mediaId);
  if (bytes.length > 2_500_000) return { ok: false, erro: 'longo' };
  const c = await cfgWA();
  const corpo = JSON.stringify({ audio: bytes.toString('base64'), mime, pergunta: String(pergunta || '').slice(0, 400), origem: 'whatsapp' });
  for (const url of [c.transcricao, TRANSCREVER_BOARD].filter(Boolean)) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://psa-auto-curadoria.vercel.app' }, body: corpo });
      const j = await r.json().catch(() => ({}));
      const texto = String(j.texto || j.text || j.transcricao || (Array.isArray(j) && (j[0]?.texto || j[0]?.text)) || '').trim();
      if (r.ok && texto) return { ok: true, texto };
      console.error('WA_TRANSCRICAO', url.slice(0, 60), r.status, JSON.stringify(j).slice(0, 200));
    } catch (e) { console.error('WA_TRANSCRICAO', url.slice(0, 60), e.message); }
  }
  return { ok: false, erro: 'falhou' };
}
