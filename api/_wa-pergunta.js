// Perguntas livres sobre a curadoria no WhatsApp (fim da Mesa e durante os cartões).
// A IA só usa o que está na curadoria da pessoa (briefing + perfil e porquês de cada nome) e
// primeiro classifica a pergunta. Só o tipo 'curadoria' usa o texto da IA; os outros tipos têm
// resposta fixa no fluxo. As travas abaixo valem mesmo que o modelo escorregue.
import Anthropic from '@anthropic-ai/sdk';

// (16/12/2026) a 1ª pergunta real deu erro sem motivo à vista: tenta o Haiku e, se a chamada falhar,
// o mesmo modelo do chat (api/chat.js), que já roda nesta conta
const MODELOS = ['claude-haiku-5-5', 'claude-sonnet-5'];
export const TIPOS = ['curadoria', 'preco', 'equipe', 'fora'];

const SISTEMA = `Você é o Márcio, curador da Profissionais S.A. (PSA), respondendo no WhatsApp a um cliente que acabou de receber uma curadoria de palestrantes.

Primeiro classifique a mensagem do cliente em UM tipo:
- "curadoria": pergunta sobre os palestrantes desta curadoria, sobre qual combina mais com o evento, sobre os temas deles ou sobre o próprio evento descrito no briefing.
- "preco": pergunta sobre valor, cachê, preço, desconto, data, agenda ou disponibilidade de alguém.
- "equipe": contrato, nota fiscal, pagamento, reclamação, cancelamento, pedido para falar com pessoa, ou qualquer coisa que exija decisão comercial.
- "fora": qualquer coisa que não tenha relação com esta curadoria ou com contratar palestrantes (assuntos gerais, tarefas, opinião política, piadas, pedidos de código, outros serviços).

Regras para a resposta (só quando o tipo for "curadoria"):
- Use SOMENTE os dados abaixo (briefing e, para cada nome, perfil e porquês). Nada de conhecimento geral sobre os palestrantes, nem fatos, prêmios, livros, empresas ou números que não estejam nos dados.
- Se os dados não respondem, diga com naturalidade que essa informação não está na curadoria e sugira a curadoria completa (o link já vai junto) ou falar com a equipe.
- Nunca fale de valor, cachê, agenda ou disponibilidade. Nunca prometa nada.
- Nunca cite outro cliente, empresa atendida ou evento de terceiros.
- Nunca fale mal de nenhum palestrante; compare só pelo encaixe com o briefing.
- Português do Brasil, tom cordial e direto, no máximo 3 frases curtas, sem markdown além de *negrito* no nome.
- Não use travessão (—).

Responda APENAS com JSON: {"tipo":"curadoria|preco|equipe|fora","resposta":"texto (vazio se o tipo não for curadoria)"}`;

function dados({ briefing = {}, lista = [], manter = [], atual = '' }) {
  const b = Object.entries(briefing).filter(([k, v]) => v && !['nome', 'telefone', 'email', 'empresa', 'cnpj', 'documento', 'orcamento', 'tetoCache'].includes(k))
    .map(([k, v]) => `- ${k}: ${String(v).slice(0, 400)}`).join('\n');
  const n = lista.map((i) => `- ${i.nome}${manter.includes(i.nome) ? ' (o cliente manteve)' : ''}\n  perfil: ${i.perfil || '(sem perfil)'}\n  porquês: ${(i.porque || []).join(' | ') || '(sem porquês)'}`).join('\n');
  const agora = atual ? `\n\nNOME NO CARTÃO QUE O CLIENTE ESTÁ VENDO AGORA: ${atual} ("ele", "ela", "esse" sem nome se referem a este)` : '';
  return `BRIEFING DO EVENTO\n${b || '(sem detalhes)'}\n\nNOMES DA CURADORIA\n${n || '(nenhum)'}${agora}`;
}

// rede de segurança depois do modelo: texto com cara de valor ou de data não sai como resposta
const PARECE_PRECO = /R\$|\breais\b|\bcach[eê]\b|\bdispon[ií]ve(l|is)\b/i;

export function lerSaida(bruto) {
  let j = null;
  try { const a = bruto.indexOf('{'), z = bruto.lastIndexOf('}'); j = JSON.parse(bruto.slice(a, z + 1)); } catch { return { tipo: 'erro', resposta: '', motivo: 'json: ' + String(bruto).slice(0, 120) }; }
  const tipo = TIPOS.includes(j && j.tipo) ? j.tipo : 'erro';
  let resposta = tipo === 'curadoria' ? String(j.resposta || '').replace(/\s*—\s*/g, ', ').trim() : '';
  if (tipo === 'curadoria' && PARECE_PRECO.test(resposta)) return { tipo: 'preco', resposta: '' };
  if (tipo === 'curadoria' && !resposta) return { tipo: 'erro', resposta: '', motivo: 'resposta vazia' };
  if (resposta.length > 700) resposta = resposta.slice(0, 699) + '…';
  return { tipo, resposta };
}

export async function perguntarCuradoria({ pergunta, briefing, lista, manter, anteriores = [], atual = '' }) {
  const client = new Anthropic({ timeout: 20000, maxRetries: 1 });
  const msgs = [];
  for (const q of anteriores.slice(-3)) msgs.push({ role: 'user', content: q.p }, { role: 'assistant', content: JSON.stringify({ tipo: q.t, resposta: q.r || '' }) });
  msgs.push({ role: 'user', content: String(pergunta).slice(0, 1000) });
  let erro = '';
  for (const model of MODELOS) {
    try {
      const r = await client.messages.create({
        model, max_tokens: 600,
        thinking: { type: 'disabled' },   // (16/12/2026) com o raciocínio ligado por padrão, os 400 tokens acabavam antes do texto: resposta vazia
        system: `${SISTEMA}\n\n${dados({ briefing, lista, manter, atual })}`,
        messages: msgs,
      });
      const texto = (r.content.find((b) => b.type === 'text') || {}).text || '';
      if (!texto.trim()) { erro = `${model}: sem texto (${r.stop_reason})`; continue; }
      return lerSaida(texto);
    } catch (e) { erro = `${model}: ${String(e.message || e).slice(0, 150)}`; console.error('WA_PERGUNTA', erro); }
  }
  return { tipo: 'erro', resposta: '', motivo: erro };
}
