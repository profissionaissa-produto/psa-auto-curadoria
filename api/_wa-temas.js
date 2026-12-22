// Evento com vários palestrantes no WhatsApp (Renato, 22/12/2026): a IA lê o relato (ou o que a
// pessoa escreveu ao ajustar) e devolve um macro tema da lista para cada palestrante. Igual ao
// "Um evento > quero ajuda" da ferramenta: uma curadoria por tema, com o mesmo briefing.
import Anthropic from '@anthropic-ai/sdk';
import { MACRO } from './_enums.js';

const MODELOS = ['claude-haiku-5-5', 'claude-sonnet-5'];

const SISTEMA = `Você ajuda a montar a curadoria de palestrantes de um evento que terá MAIS DE UM palestrante.
Leia o texto do cliente e diga o tema de cada palestrante, escolhendo SOMENTE da lista abaixo (copie o item exatamente como está, com o número).
- Um item por palestrante. Dois palestrantes no mesmo tema contam uma vez só.
- Se o cliente disse quantos palestrantes são mas não disse os temas de todos, complete com os temas que mais combinam com o evento descrito.
- No máximo 5 temas.
- Se o texto não deixa claro nenhum tema, devolva a lista vazia.

LISTA DE TEMAS
${MACRO.join('\n')}

Responda APENAS com JSON: {"temas":["19. LIDERANÇA","16. VENDAS"]}`;

const semAcento = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
// confere a saída: só itens da lista (aceita sem o número), sem repetir, até `max`
export function lerTemas(bruto, max = 5) {
  let j = null;
  try { const a = bruto.indexOf('{'), z = bruto.lastIndexOf('}'); j = JSON.parse(bruto.slice(a, z + 1)); } catch { return []; }
  const saida = [];
  for (const t of (Array.isArray(j && j.temas) ? j.temas : [])) {
    const x = semAcento(String(t).replace(/^\s*\d+\.\s*/, '')).trim();
    const hit = MACRO.find((m) => semAcento(m) === semAcento(t) || semAcento(m.replace(/^\d+\.\s*/, '')) === x);
    if (hit && !saida.includes(hit)) saida.push(hit);
  }
  return saida.slice(0, max);
}

export async function temasDoEvento({ texto, max = 5 }) {
  const client = new Anthropic({ timeout: 20000, maxRetries: 1 });
  for (const model of MODELOS) {
    try {
      const r = await client.messages.create({
        model, max_tokens: 300, thinking: { type: 'disabled' }, system: SISTEMA,
        messages: [{ role: 'user', content: String(texto || '').slice(0, 6000) }],
      });
      const bruto = (r.content.find((b) => b.type === 'text') || {}).text || '';
      if (bruto.trim()) return { ok: true, temas: lerTemas(bruto, max) };
    } catch (e) { console.error('WA_TEMAS', model, String(e.message || e).slice(0, 150)); }
  }
  return { ok: false, temas: [] };
}
