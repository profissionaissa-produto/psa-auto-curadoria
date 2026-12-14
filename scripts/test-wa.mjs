// Conversas simuladas do WhatsApp (sem Meta, sem IA, sem Redis): o /api/chat é um dublê que
// responde um roteiro. Rodam no `npm test`. Cenários do desenho de 14/12/2026 (T1-T6 e produto).
import assert from 'node:assert/strict';
import { processar, novaSessao, telaWhats, ehConfirmacao, lerValor, rotulo } from '../api/_wa-fluxo.js';
import { canonFone, nacionais } from '../api/_wa-pessoa.js';
import { paraMeta, caber } from '../api/_wa.js';

let ok = 0;
const t = async (nome, fn) => { try { await fn(); ok++; } catch (e) { console.error('FALHOU:', nome, '\n ', e.message); process.exitCode = 1; } };

// roteiro do Márcio: cada chamada do chat devolve o próximo passo
function dubles({ pessoa = { fonte: 'nenhuma' }, roteiro = [] } = {}) {
  const enviadas = [], chamadas = [];
  let i = 0;
  return {
    enviadas, chamadas,
    deps: {
      enviar: async (m) => { enviadas.push(...caber(m)); },
      chat: async (corpo) => { chamadas.push(JSON.parse(JSON.stringify(corpo))); const p = roteiro[i++] || { mensagem: 'fim do roteiro', slots: corpo.slots }; return { slots: { ...corpo.slots, ...(p.add || {}) }, ...p }; },
      previa: async () => ({ ok: true, id: 'prev-1' }),
      curar: async () => ({ ok: true, id: 'cur-1' }),
      localizar: async () => pessoa,
      transcrever: async () => ({ ok: true, texto: 'evento de vendas para 200 pessoas em março' }),
      equipe: async () => ({ fone: '5511971279021', nome: 'Katyeli' }),
    },
  };
}
const ultima = (d) => d.enviadas[d.enviadas.length - 1];
const txt = (m) => String(m && m.texto || '');

await t('T3 número com e sem o 9 e o 55 viram o mesmo', () => {
  const alvo = '+5541999887766';
  for (const v of ['5541999887766', '554199887766', '41999887766', '4199887766', '+55 (41) 99988-7766']) assert.equal(canonFone(v), alvo, v);
  assert.deepEqual(nacionais(alvo), ['41999887766', '4199887766']);
});

await t('T1 número sem cadastro: boas-vindas e escolha do produto, sem nome', async () => {
  const d = dubles();
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  const m = ultima(d);
  assert.equal(m.tipo, 'botoes');
  assert.deepEqual(m.botoes.map((b) => b.id), ['p:gratis', 'p:essencial', 'p:assinante']);
  assert.match(m.texto, /^Oi! Eu sou o Márcio/);
  assert.equal(s.fase, 'produto');
});

await t('T2 conta da LP: chama pelo nome e segue no produto da conta', async () => {
  const d = dubles({ pessoa: { fonte: 'lp', nome: 'Carla Souza', email: 'carla@empresa.com.br', produto: 'essencial' },
    roteiro: [{ mensagem: 'Prazer, Carla! Me conta do evento.', widget: { campo: 'relato', tipo: 'texto' } }] });
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.match(txt(d.enviadas[0]), /^Oi, Carla!.*Essencial/);
  assert.equal(s.produto, 'essencial');
  assert.equal(s.slots.email, 'carla@empresa.com.br');
  assert.equal(d.chamadas[0].persona, 'marcio');
  assert.equal(d.chamadas[0].campoRespondido, 'nome');
  assert.ok(!d.enviadas.some((m) => m.tipo === 'botoes' && m.botoes.some((b) => b.id === 'p:gratis')), 'não pergunta o produto de novo');
});

await t('Assinante Completa: conversa da ferramenta (Santiago, continuacao, sem persona) e /api/curar', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Paulo Lima', email: 'paulo@cliente.com.br', doc: '123', produto: 'completa' },
    roteiro: [{ mensagem: 'Qual o tema?', widget: { campo: 'macroTema', tipo: 'chips', opcoes: ['1. LIDERANÇA', '2. VENDAS'] } }, { mensagem: 'Tudo certo!', completo: true }] });
  let curou = null; d.deps.curar = async (corpo) => { curou = corpo; return { ok: true, id: 'c1' }; };
  const s = novaSessao('5511988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.match(txt(d.enviadas[0]), /assinante da Auto Curadoria/);
  assert.equal(d.chamadas[0].persona, undefined);
  assert.equal(d.chamadas[0].continuacao, true);
  assert.deepEqual(d.chamadas[0].pular, []);
  assert.equal(ultima(d).tipo, 'botoes');
  await processar(s, { tipo: 'botao', id: 'op1', titulo: 'Vendas' }, d.deps);
  assert.equal(d.chamadas[1].historico.at(-1).content, '2. VENDAS', 'toque no botão vira o valor exato');
  assert.ok(curou, 'chamou o /api/curar');
  assert.equal(curou.tetoCache, undefined);
  assert.equal(s.curadoria.id, 'c1');
});

await t('Assinante Essencial: não pergunta orçamento, pede o teto e manda tetoCache', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Ana', email: 'ana@x.com.br', doc: '9', produto: 'essencial' },
    roteiro: [{ mensagem: 'Pronto.', completo: true }] });
  let curou = null; d.deps.curar = async (corpo) => { curou = corpo; return { ok: true, id: 'c2' }; };
  const s = novaSessao('5511977776666');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.deepEqual(d.chamadas[0].pular, ['orcamento']);
  assert.equal(s.campo, 'tetoEssencial');
  assert.equal(ultima(d).tipo, 'lista');
  await processar(s, { tipo: 'texto', texto: 'uns 15 mil' }, d.deps);
  assert.equal(curou.tetoCache, 10000, 'Essencial trava em R$ 10 mil');
});

await t('LP Grátis ponta a ponta até a prévia: nome, relato, orçamento, resumo, montar, e-mail', async () => {
  const d = dubles({ roteiro: [
    { mensagem: 'Prazer, Rafa! Me conta do evento.', add: { nome: 'Rafa' }, widget: { campo: 'relato', tipo: 'texto' } },
    { mensagem: 'O que motivou?', add: { _relato: true, resumoEvento: 'Convenção de vendas, 120 pessoas' }, widget: { campo: 'motivacao', tipo: 'chips-livre', opcoes: ['A', 'B', 'C', 'D'], destaque: ['C'] } },
    { mensagem: 'Qual o seu e-mail?', add: { motivacao: 'C', macroTema: '2. VENDAS', publicoAlvo: 'Vendedores' }, widget: { campo: 'email', tipo: 'texto' } },
  ] });
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'p:gratis', titulo: 'Curadoria Grátis' }, d.deps);
  assert.equal(txt(ultima(d)), 'Como posso te chamar?');
  await processar(s, { tipo: 'texto', texto: 'Rafa' }, d.deps);
  assert.equal(d.chamadas[0].persona, 'marcio');
  assert.equal(d.chamadas[0].slots.telefone, '5541999887766', 'o WhatsApp já é o telefone');
  await processar(s, { tipo: 'audio', mediaId: 'm1' }, d.deps);   // T5: áudio vira texto
  assert.equal(d.chamadas[1].historico.at(-1).content, 'evento de vendas para 200 pessoas em março');
  const lista = ultima(d);
  assert.equal(lista.tipo, 'lista'); assert.equal(lista.linhas[0].titulo, 'C', 'sugerido pela IA vem primeiro');
  await processar(s, { tipo: 'botao', id: lista.linhas[0].id, titulo: 'C' }, d.deps);
  assert.equal(s.campo, 'orcamentoLP', 'chat chegou no e-mail: antes, o orçamento');
  await processar(s, { tipo: 'texto', texto: 'até 20 mil' }, d.deps);
  const conf = ultima(d);
  assert.equal(conf.tipo, 'botoes'); assert.match(conf.texto, /Cachê: até R\$ 20 mil/); assert.match(conf.texto, /Tema: Vendas/);
  await processar(s, { tipo: 'botao', id: 'ok', titulo: 'Está certo, pode montar' }, d.deps);
  assert.equal(s.previa.id, 'prev-1');
  assert.equal(s.fase, 'cadastro'); assert.equal(s.campo, 'email');
  assert.match(txt(ultima(d)), /Qual o seu e-mail\?/);
});

await t('T6 resposta vaga: volta para a IA como correção, sem montar', async () => {
  const d = dubles({ roteiro: [{ mensagem: 'O que quer mudar?', widget: { campo: 'macroTema', tipo: 'chips', opcoes: ['1. X'] } }] });
  const s = Object.assign(novaSessao('5541999887766'), { fase: 'conversa', modo: 'lp', produto: 'gratis', campo: 'confirmar', teto: 5000, slots: { nome: 'a' } });
  await processar(s, { tipo: 'texto', texto: 'na verdade o público é outro' }, d.deps);
  assert.equal(d.chamadas[0].campoRespondido, 'correcao');
  assert.equal(s.previa, null);
});

await t('Essencial pela LP: orçamento acima de 10 mil vira 10 mil', async () => {
  const d = dubles();
  const s = Object.assign(novaSessao('5541999887766'), { fase: 'conversa', modo: 'lp', produto: 'essencial', campo: 'orcamentoLP', slots: { nome: 'a' } });
  await processar(s, { tipo: 'texto', texto: '30 mil' }, d.deps);
  assert.equal(s.teto, 10000);
  assert.ok(d.enviadas.some((m) => /até R\$ 10 mil/.test(txt(m))));
});

await t('Falar com a equipe: contato da Katyeli', async () => {
  const d = dubles();
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'quero falar com uma pessoa' }, d.deps);
  assert.equal(ultima(d).tipo, 'contato'); assert.equal(ultima(d).fone, '5511971279021');
});

await t('Primeira mensagem já contando o evento: vira o relato', async () => {
  const relato = 'Quero uma palestra de liderança para 80 gestores da indústria em abril, em Joinville';
  const d = dubles({ roteiro: [
    { mensagem: 'Prazer! Me conta do evento.', widget: { campo: 'relato', tipo: 'texto' } },
    { mensagem: 'Qual o público?', widget: { campo: 'publicoAlvo', tipo: 'texto' } },
  ] });
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: relato }, d.deps);
  await processar(s, { tipo: 'botao', id: 'p:gratis' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'Bia' }, d.deps);
  assert.equal(d.chamadas[1].historico.at(-1).content, relato);
  assert.equal(txt(ultima(d)), 'Qual o público?');
});

await t('Tela: limites do WhatsApp (3 botões de 20, lista de 10 de 24)', () => {
  const s = novaSessao('1');
  const ops = Array.from({ length: 25 }, (_, i) => `${i + 1}. TEMA NÚMERO ${i + 1} COM NOME BEM COMPRIDO MESMO`);
  const [m] = telaWhats(s, 'Qual o tema?', { campo: 'macroTema', tipo: 'chips', opcoes: ops });
  assert.equal(m.linhas.length, 10); assert.equal(m.linhas[9].id, 'outro');
  const meta = paraMeta('55', m);
  assert.ok(meta.interactive.action.sections[0].rows.every((r) => r.title.length <= 24 && (!r.description || r.description.length <= 72)));
  const b = paraMeta('55', { tipo: 'botoes', texto: 'x', botoes: [{ id: 'a', titulo: 'Um título com mais de vinte' }] });
  assert.ok(b.interactive.action.buttons[0].reply.title.length <= 20);
  assert.equal(caber({ tipo: 'botoes', texto: 'x'.repeat(1100), botoes: [] }).length, 2);
});

await t('Utilidades iguais às da LP', () => {
  assert.equal(lerValor('R$ 15.000'), 15000); assert.equal(lerValor('8 mil'), 8000); assert.equal(lerValor('5'), 5000);
  assert.ok(ehConfirmacao('tá ótimo, pode mandar')); assert.ok(!ehConfirmacao('pode mudar o tema'));
  assert.equal(rotulo('1. LIDERANÇA E GESTÃO'), 'Liderança e gestão'); assert.equal(rotulo('SIPAT'), 'SIPAT');
});

console.log(process.exitCode ? 'WhatsApp: houve falhas' : `WhatsApp: ${ok} checagens passaram`);
process.exit(process.exitCode || 0);
