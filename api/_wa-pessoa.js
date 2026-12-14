// ── Quem está falando? Localiza a pessoa pelo número do WhatsApp (desenho de 14/12/2026) ──
// Ordem: (1) usuário da ferramenta com esse celular, (2) conta da LP grátis/Essencial com esse
// telefone, (3) contato do HubSpot com esse telefone ou celular. Número comparado com e sem o 9
// e com e sem o 55: tudo vira a forma canônica +55 DDD 9 XXXX-XXXX.
//
// Índice telefone -> conta no Redis, refeito a partir dos usuários (ac:org:<doc>:usuarios) quando
// passa de 10 min e alguém não foi achado. Conta criada pelo WhatsApp entra na hora (indexarFone).
//   ac:wa:fones      hash  +55... -> JSON {doc,email,nome,lp,produtoLP,em}
//   ac:wa:fones:em   string  carimbo da última reconstrução
import { redis, hs, produtoDaEmpresa } from './_lib.js';

const K_IDX = 'ac:wa:fones', K_IDX_EM = 'ac:wa:fones:em';
const IDX_VALIDADE = 10 * 60 * 1000;

// forma canônica. Celular BR salvo sem o 9 (10 dígitos com 6-9 depois do DDD) ganha o 9.
export function canonFone(bruto) {
  let d = String(bruto || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  if (d.length === 10 && /^[1-9][1-9][6-9]/.test(d)) d = d.slice(0, 2) + '9' + d.slice(2);
  if (d.length === 11 && /^[1-9][1-9]9/.test(d)) return '+55' + d;
  if (d.length === 10) return '+55' + d;   // fixo
  return '+' + d;                           // estrangeiro: como veio
}
// variações do número nacional, para buscar no HubSpot (com e sem o 9)
export function nacionais(canon) {
  const d = String(canon || '').replace(/\D/g, '').replace(/^55/, '');
  if (d.length === 11) return [d, d.slice(0, 2) + d.slice(3)];
  return d ? [d] : [];
}

async function reconstruirIndice() {
  const r = redis(), mapa = {};
  let cursor = '0';
  do {
    const [prox, chaves] = await r.scan(cursor, 'MATCH', 'ac:org:*:usuarios', 'COUNT', 500);
    cursor = prox;
    if (!chaves.length) continue;
    const p = r.pipeline();
    chaves.forEach(k => p.hgetall(k));
    const res = await p.exec();
    res.forEach(([erro, h], i) => {
      if (erro || !h) return;
      const doc = chaves[i].split(':')[2];
      for (const v of Object.values(h)) {
        let u; try { u = JSON.parse(v); } catch (e) { continue; }
        if (!u || !u.celular || u.status === 'removido' || u.status === 'inativo') continue;
        const f = canonFone(u.celular);
        if (!f) continue;
        const item = { doc, email: u.email, nome: u.nome || '', lp: !!(u.provisoria || u.origem === 'lp-gratis'), produtoLP: u.produtoLP || '', em: u.ultimoAcesso || u.criadoEm || '' };
        // mais de uma conta no mesmo número: a assinatura ganha da LP; empate, a mais recente
        const atual = mapa[f] && JSON.parse(mapa[f]);
        if (!atual || (atual.lp && !item.lp) || (atual.lp === item.lp && String(item.em) > String(atual.em))) mapa[f] = JSON.stringify(item);
      }
    });
  } while (cursor !== '0');
  const p = r.multi().del(K_IDX);
  if (Object.keys(mapa).length) p.hset(K_IDX, mapa);
  p.set(K_IDX_EM, String(Date.now()));
  await p.exec();
  return mapa;
}

// número confirmado por código ("Sou assinante"): não some quando o índice é refeito
const K_VINC = 'ac:wa:vinculos';
export async function vincularFone(fone, item) {
  const f = canonFone(fone);
  if (f) await redis().hset(K_VINC, f, JSON.stringify({ ...item, em: new Date().toISOString() }));
}

// desfaz o vínculo (número de teste, pessoa trocou de celular). Devolve se havia vínculo.
export async function desvincularFone(fone) {
  const f = canonFone(fone);
  return f ? (await redis().hdel(K_VINC, f)) > 0 : false;
}

export async function indexarFone(fone, item) {
  const f = canonFone(fone);
  if (f) await redis().hset(K_IDX, f, JSON.stringify({ ...item, em: new Date().toISOString() })).catch(() => {});
}

async function noIndice(f) {
  const r = redis();
  let v = await r.hget(K_IDX, f).catch(() => null);
  if (v) return JSON.parse(v);
  const em = Number(await r.get(K_IDX_EM).catch(() => 0)) || 0;
  if (Date.now() - em < IDX_VALIDADE) return null;
  const mapa = await reconstruirIndice();
  return mapa[f] ? JSON.parse(mapa[f]) : null;
}

async function noHubspot(f) {
  const nums = nacionais(f);
  if (!nums.length) return null;
  const grupos = [];
  for (const n of nums) for (const p of ['hs_searchable_calculated_mobile_number', 'hs_searchable_calculated_phone_number']) grupos.push({ filters: [{ propertyName: p, operator: 'EQ', value: n }] });
  const r = await hs('/crm/v3/objects/contacts/search', 'POST', {
    filterGroups: grupos.slice(0, 5), properties: ['firstname', 'lastname', 'email', 'company', 'mobilephone', 'phone'],
    sorts: [{ propertyName: 'lastmodifieddate', direction: 'DESCENDING' }], limit: 5,
  });
  const c = (r.results || [])[0];
  if (!c) return null;
  const p = c.properties || {};
  return { contatoId: c.id, nome: [p.firstname, p.lastname].filter(Boolean).join(' ').trim(), email: String(p.email || '').toLowerCase(), empresa: p.company || '', varios: (r.total || 0) > 1 };
}

/**
 * Resultado:
 *   {fonte:'ferramenta', nome, email, doc, produto:'completa'|'essencial'}   assinante
 *   {fonte:'lp', nome, email, doc, produto:'gratis'|'essencial'}             conta da LP
 *   {fonte:'hubspot', nome, email, contatoId, empresa}                       só contato
 *   {fonte:'nenhuma'}
 */
export async function localizarPessoa(fone) {
  const f = canonFone(fone);
  if (!f) return { fonte: 'nenhuma' };
  try {
    const v = await redis().hget(K_VINC, f).catch(() => null);
    const u = v ? JSON.parse(v) : await noIndice(f);
    if (u) {
      if (u.lp) return { fonte: 'lp', nome: u.nome, email: u.email, doc: u.doc, produto: u.produtoLP === 'essencial' ? 'essencial' : 'gratis' };
      const produto = await produtoDaEmpresa(u.doc).catch(() => 'completa');
      return { fonte: 'ferramenta', nome: u.nome, email: u.email, doc: u.doc, produto: produto || 'completa' };
    }
  } catch (e) { console.error('WA_INDICE', e.message); }
  try {
    const c = await noHubspot(f);
    if (c) return { fonte: 'hubspot', ...c };
  } catch (e) { console.error('WA_HUBSPOT_FONE', e.message); }
  return { fonte: 'nenhuma' };
}
