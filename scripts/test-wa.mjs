// Conversas simuladas do WhatsApp (sem Meta, sem IA, sem Redis): o /api/chat é um dublê que
// responde um roteiro. Rodam no `npm test`. Cenários do desenho de 14/12/2026 (T1-T6 e produto).
import assert from 'node:assert/strict';
import { processar, novaSessao, telaWhats, cabecalhoEtapa, valorDoCartao, ehConfirmacao, lerValor, rotulo, lerData, lerHora, nomeCitado, LIMITE_PERGUNTAS } from '../api/_wa-fluxo.js';
import { lerSaida } from '../api/_wa-pergunta.js';
import { lerTemas } from '../api/_wa-temas.js';
import { pediuEvento, selecao } from '../api/_wa-fluxo.js';
import { FORMATOS, DURACOES, ESTADOS, CIDADES } from '../api/_enums.js';
import { canonFone, nacionais } from '../api/_wa-pessoa.js';
import { paraMeta, caber, portaDeEntrada, tipoDaImagem } from '../api/_wa.js';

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
      pendente: async () => {},
      enums: { FORMATOS, DURACOES, ESTADOS, CIDADES },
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

await t('T2/T9 conta da LP: chama pelo nome e segue a regra da LP (uma grátis por e-mail, convite da Essencial)', async () => {
  const d = dubles({ pessoa: { fonte: 'lp', nome: 'Carla Souza', email: 'carla@empresa.com.br', produto: 'gratis' } });
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.match(txt(d.enviadas[0]), /^Oi, Carla!/);
  assert.match(txt(d.enviadas[0]), /Essencial, que é gratuita/); assert.doesNotMatch(txt(d.enviadas[0]), /checkout/);
  assert.equal(d.chamadas.length, 0, 'não abre outra conversa grátis');
  await processar(s, { tipo: 'texto', texto: 'e agora?' }, d.deps);
  assert.equal(ultima(d).tipo, 'contato');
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

// estado logo depois da prévia: e-mail é a próxima resposta
function aposPrevia(extra = {}) {
  return Object.assign(novaSessao('5541999887766'), { fase: 'cadastro', modo: 'lp', produto: 'gratis', campo: 'email', teto: 20000, confirmou: true,
    previa: { estado: 'gerando', id: 'prev-1' }, slots: { nome: 'Rafa', telefone: '5541999887766', orcamento: 'x' } }, extra);
}
function dublesMesa(roteiro, extra = {}) {
  const d = dubles({ roteiro });
  const log = { cadastro: [], aceite: [], trocas: [], pendente: [] };
  let pronto = false;
  Object.assign(d.deps, {
    cadastro: async (dados) => { log.cadastro.push(dados); return extra.cadastro ? extra.cadastro(dados, log) : { ok: true, sessao: 'S1', previaId: dados.previaId }; },
    aceite: async (sessao, cur) => { log.aceite.push([sessao, cur]); return { ok: true, em: new Date().toISOString() }; },
    resultado: async () => (pronto ? { pronto: true, resultado: { indicacoes: [
      { nome: 'Ana A', foto: 'https://x/a.jpg', perfil: 'Vendas', porque: ['p1', 'p2', 'p3', 'p4'] }, { nome: 'Beto B', foto: 'data:x', porque: [] }, { nome: 'Caio C', porque: ['p'] }] } } : { pronto: false }),
    trocar: async (id, sessao, nome) => { log.trocas.push(nome); return log.trocas.length === 1 ? { ok: true, indicacao: { nome: 'Dani D', porque: ['novo'] } } : { ok: false, semReserva: true }; },
    pendente: async (on) => { log.pendente.push(on); },
  });
  return { d, log, ficarPronto: () => { pronto = true; } };
}

await t('T7/T10/T11 cadastro, Termos e Mesa: nenhum nome antes do aceite; Fica, Trocar e resumo', async () => {
  const { d, log, ficarPronto } = dublesMesa([{ mensagem: 'Pronto!', add: { email: 'rafa@empresa.com.br' }, completo: true }]);
  const s = aposPrevia();
  await processar(s, { tipo: 'texto', texto: 'rafa@empresa.com.br' }, d.deps);
  assert.equal(log.cadastro[0].celular, '5541999887766'); assert.equal(log.cadastro[0].previaId, 'prev-1'); assert.equal(log.cadastro[0].produto, 'gratis');
  assert.equal(s.fase, 'termos'); assert.equal(ultima(d).botoes[0].id, 'aceite');
  assert.match(ultima(d).texto, /termos-auto-curadoria/);
  await processar(s, { tipo: 'texto', texto: 'quero ver os nomes' }, d.deps);   // T10: sem aceite, sem nomes
  assert.equal(log.aceite.length, 0); assert.equal(s.fase, 'termos');
  await processar(s, { tipo: 'botao', id: 'aceite' }, d.deps);
  assert.deepEqual(log.aceite[0], ['S1', 'prev-1']);
  assert.equal(s.fase, 'aguardando'); assert.deepEqual(log.pendente, [true]);
  assert.ok(!d.enviadas.some((m) => /Ana A/.test(txt(m))), 'nenhum nome antes de ficar pronto');
  ficarPronto();
  await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
  assert.equal(s.fase, 'mesa');
  const c1 = ultima(d);
  assert.equal(c1.imagem, 'https://x/a.jpg'); assert.match(c1.texto, /1 de 3 · Ana A/); assert.ok(!/p4/.test(c1.texto), 'no máximo 3 porquês');
  assert.ok(!/Faixa/.test(c1.texto), 'Grátis não mostra faixa');
  await processar(s, { tipo: 'botao', id: 'fica' }, d.deps);
  assert.equal(ultima(d).imagem, '', 'foto que não é https não vai');
  await processar(s, { tipo: 'botao', id: 'nao' }, d.deps);   // (22/12/2026) sem troca na hora: segue para o próximo
  assert.match(ultima(d).texto, /3 de 3 · Caio C/); assert.equal(log.trocas.length, 0);
  await processar(s, { tipo: 'texto', texto: 'fica' }, d.deps);
  assert.equal(s.fase, 'mesa-fim'); assert.match(ultima(d).texto, /algum motivo para esse nome não ter combinado \(\*Beto B\*\)/);
  await processar(s, { tipo: 'botao', id: 'sem-motivo' }, d.deps);
  const res = d.enviadas.at(-2);   // seleção com botão de link, depois as opções
  assert.equal(res.tipo, 'link'); assert.match(res.cabecalho, /2 nomes/);
  assert.match(res.texto, /✅ \*Ana A\*\n✅ \*Caio C\*/);
  assert.match(res.url, /ferramenta\?id=prev-1/); assert.doesNotMatch(res.texto, /https/);
  assert.deepEqual(ultima(d).botoes.map((b) => b.id), ['agenda', 'rever', 'equipe']);
  await processar(s, { tipo: 'botao', id: 'rever' }, d.deps);
  assert.equal(s.fase, 'mesa'); assert.equal(s.mesa.manter.length, 0);
});

await t('T9 e-mail que já usou a grátis: oferece a Essencial e pede outro e-mail', async () => {
  const { d, log } = dublesMesa([{ mensagem: 'ok', add: { email: 'velho@empresa.com.br' }, completo: true }, { mensagem: 'ok', add: { email: 'novo@empresa.com.br' }, completo: true }],
    { cadastro: (dados) => (dados.email === 'velho@empresa.com.br' ? { ok: false, campo: 'email', motivo: 'ja_testou' } : { ok: true, sessao: 'S2' }) });
  const s = aposPrevia();
  await processar(s, { tipo: 'texto', texto: 'velho@empresa.com.br' }, d.deps);
  assert.match(txt(ultima(d)), /cadastre a sua empresa na Essencial, que é gratuita/);
  assert.equal(s.campo, 'email'); assert.equal(s.slots.email, undefined);
  await processar(s, { tipo: 'texto', texto: 'novo@empresa.com.br' }, d.deps);
  assert.equal(log.cadastro.length, 2); assert.equal(s.fase, 'termos');
});

await t('Essencial na Mesa mostra a faixa de valor', async () => {
  const { d, ficarPronto } = dublesMesa([]);
  ficarPronto();
  const s = aposPrevia({ produto: 'essencial', fase: 'aguardando', conta: { sessao: 'S' }, aceite: { em: new Date().toISOString() } });
  await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
  assert.match(ultima(d).texto, /Faixa de valor: sob consulta/);
});

// estado no fim da Mesa, com dois nomes mantidos
function noFimDaMesa(extra = {}) {
  return Object.assign(novaSessao('5541999887766'), { fase: 'mesa-fim', modo: 'lp', produto: 'gratis', conta: { sessao: 'S1' },
    slots: { nome: 'Rafa', telefone: '5541999887766' }, mesa: { id: 'prev-1', idx: 2, manter: ['Ana A', 'Dani D'], lista: [] } }, extra);
}
function dublesAgenda(respostas) {
  const d = dubles();
  const log = { briefing: [], disp: [] };
  Object.assign(d.deps, {
    briefing: async (id, sessao, campos) => { log.briefing.push(campos); return { ok: true }; },
    disponibilidade: async (id, sessao, nome, datas, extra) => { log.disp.push({ nome, datas, extra }); return (respostas && respostas.shift()) || { status: 200, j: { ok: true } }; },
  });
  return { d, log };
}

await t('Etapa 7 agenda: pergunta só o que falta, salva o evento e pede um nome por vez', async () => {
  const { d, log } = dublesAgenda();
  const s = noFimDaMesa();
  s.slots.formato = 'Palestra';   // já veio da conversa: não pergunta de novo
  await processar(s, { tipo: 'botao', id: 'agenda' }, d.deps);
  assert.equal(s.fase, 'agenda'); assert.match(txt(ultima(d)), /data do evento/);
  await processar(s, { tipo: 'texto', texto: '31/02' }, d.deps);
  assert.match(txt(d.enviadas.at(-2)), /Não entendi a data/);
  const ano = new Date().getFullYear() + 1;
  await processar(s, { tipo: 'texto', texto: `15/03/${ano}` }, d.deps);
  assert.match(txt(ultima(d)), /Que horas/);
  await processar(s, { tipo: 'texto', texto: '2 da tarde' }, d.deps);
  assert.equal(s.agenda.campos.horario, '14:00');
  assert.equal(ultima(d).tipo, 'lista', 'duração vem em lista');
  await processar(s, { tipo: 'texto', texto: '1 hora' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'Paraná' }, d.deps);
  assert.equal(s.agenda.campos.estado, 'PR');
  await processar(s, { tipo: 'texto', texto: 'curitiba' }, d.deps);
  // nada sai antes de o cliente confirmar nomes e evento
  assert.equal(log.disp.length, 0); assert.equal(log.briefing.length, 0);
  assert.match(txt(ultima(d)), /Vou pedir a agenda e o valor de:[\s\S]*Ana A[\s\S]*Curitiba\/PR[\s\S]*Confirma\?/);
  await processar(s, { tipo: 'texto', texto: 'quero mudar' }, d.deps);
  assert.equal(log.disp.length, 0, 'texto que não é confirmação não dispara');
  await processar(s, { tipo: 'botao', id: 'agenda-ok' }, d.deps);
  assert.equal(log.briefing[0].cidade, 'Curitiba'); assert.equal(log.briefing[0].local, 'PR'); assert.equal(log.briefing[0].formato, undefined);
  assert.deepEqual(log.disp.map((x) => x.nome), ['Ana A', 'Dani D']);
  assert.equal(log.disp[0].datas, `15/03/${ano}`);
  assert.equal(s.fase, 'mesa-fim'); assert.match(txt(ultima(d)), /Pedi a agenda e o valor de Ana A, Dani D/);
  await processar(s, { tipo: 'botao', id: 'agenda' }, d.deps);
  assert.match(txt(ultima(d)), /Já pedi a agenda/);
});

await t('Etapa 7 online não pergunta estado nem cidade; conta sem CNPJ pede o CNPJ e segue', async () => {
  const { d, log } = dublesAgenda([{ status: 428, j: { precisaCnpj: true, erro: 'Precisamos do CNPJ.' } }]);
  const s = noFimDaMesa({ slots: { data: '2099-05-10', horario: '09:00', duracao: '1 hora' } });
  await processar(s, { tipo: 'botao', id: 'agenda' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'Palestra online' }, d.deps);
  assert.match(txt(ultima(d)), /online[\s\S]*Confirma\?/);
  await processar(s, { tipo: 'texto', texto: 'sim, pode pedir' }, d.deps);
  assert.match(txt(ultima(d)), /CNPJ/);
  await processar(s, { tipo: 'texto', texto: '12.345' }, d.deps);
  assert.match(txt(d.enviadas.at(-1)), /14 números/);
  await processar(s, { tipo: 'texto', texto: '12.345.678/0001-90' }, d.deps);
  assert.equal(log.disp.at(-1).extra.documento, '12345678000190');
  assert.equal(log.briefing.length, 1, 'evento salvo uma vez só');
  assert.equal(log.briefing[0].estado, 'Online');
  assert.match(txt(ultima(d)), /Pronto! Pedi a agenda/);
});

await t('Etapa 7: "Rever a seleção" na confirmação volta para a Mesa sem pedir nada', async () => {
  const { d, log } = dublesAgenda();
  const s = noFimDaMesa({ slots: { data: '2099-05-10', horario: '09:00', duracao: '1 hora', formato: 'Palestra', estado: 'RS', cidade: 'Porto Alegre' } });
  s.mesa.lista = [{ nome: 'Ana A', foto: '', perfil: '', porque: [] }, { nome: 'Dani D', foto: '', perfil: '', porque: [] }];
  await processar(s, { tipo: 'texto', texto: 'quero pedir o valor' }, d.deps);
  assert.match(txt(ultima(d)), /Confirma\?/);
  await processar(s, { tipo: 'botao', id: 'rever' }, d.deps);
  assert.equal(log.disp.length, 0); assert.equal(s.fase, 'mesa');
});

await t('Fim da Mesa: "oi" não repete a seleção e "quero criar outra curadoria" recomeça (teste ao vivo 15/12)', async () => {
  const d = dubles();
  const s = noFimDaMesa();
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.doesNotMatch(txt(ultima(d)), /Sua seleção/);
  assert.deepEqual(ultima(d).botoes.map((b) => b.id), ['agenda', 'nova', 'equipe']);
  assert.equal(s.fase, 'mesa-fim');
  for (const frase of ['quero criar outra curadoria', 'nova curadoria', 'Recomeçar', 'vamos fazer uma nova seleção', 'queria montar outra curadoria pra outro evento']) {
    const s2 = noFimDaMesa(); const d2 = dubles();
    await processar(s2, { tipo: 'texto', texto: frase }, d2.deps);
    assert.notEqual(s2.fase, 'mesa-fim', frase); assert.deepEqual(s2.mesa, novaSessao('x').mesa, frase);
  }
  const s3 = noFimDaMesa(); const d3 = dubles();
  await processar(s3, { tipo: 'botao', id: 'nova' }, d3.deps);
  assert.notEqual(s3.fase, 'mesa-fim');
  // frase que só cita outra curadoria no meio não recomeça
  const s4 = noFimDaMesa(); const d4 = dubles();
  await processar(s4, { tipo: 'texto', texto: 'já fiz outra curadoria com vocês e gostei' }, d4.deps);
  assert.equal(s4.fase, 'mesa-fim');
});

await t('Nova curadoria de quem criou a conta na conversa: cai na regra da conta da LP, não na Grátis (simulador 15/12)', async () => {
  // a pessoa era 'nenhuma' no começo; o índice ainda não achou a conta nova: usa a conta da conversa
  const d = dubles();
  const s = noFimDaMesa(); s.pessoa = { fonte: 'nenhuma' }; s.conta = { sessao: 'x', email: 'ana@empresa.com.br' }; s.slots = { nome: 'Ana' };
  await processar(s, { tipo: 'texto', texto: 'quero criar outra curadoria' }, d.deps);
  assert.equal(s.fase, 'lp-conta');
  assert.match(txt(ultima(d)), /^Oi, Ana!/); assert.match(txt(ultima(d)), /Essencial, que é gratuita/);
  assert.equal(d.chamadas.length, 0, 'não abre outra conversa grátis');
  // o índice já achou a conta: usa a de lá
  const d2 = dubles({ pessoa: { fonte: 'lp', nome: 'Ana Lima', email: 'ana@empresa.com.br', produto: 'essencial' } });
  const s2 = noFimDaMesa(); s2.pessoa = { fonte: 'nenhuma' }; s2.conta = { sessao: 'x', email: 'ana@empresa.com.br' };
  await processar(s2, { tipo: 'botao', id: 'nova' }, d2.deps);
  assert.equal(s2.fase, 'lp-conta'); assert.equal(s2.pessoa.nome, 'Ana Lima');
  // sem conta criada (só viu a Mesa de outro jeito): continua o menu de produtos
  const d3 = dubles(); const s3 = noFimDaMesa(); s3.pessoa = { fonte: 'nenhuma' }; delete s3.conta;
  await processar(s3, { tipo: 'botao', id: 'nova' }, d3.deps);
  assert.equal(s3.fase, 'produto');
});

await t('Fim da Mesa: "me fala mais do cafu?" responde com a ficha do nome (teste ao vivo 15/12)', async () => {
  const lista = [{ nome: 'Cafu', foto: 'https://x/c.jpg', perfil: 'Capitão do penta', porque: ['Liderança'] }, { nome: 'carlos bertoldi', foto: '', perfil: 'Especialista em vendas', porque: ['Vendas B2B'] }, { nome: 'Thiago Ribeiro', foto: '', perfil: '', porque: [] }];
  assert.equal(nomeCitado(lista, 'pode me falar um pouco mais do cafu?').nome, 'Cafu');
  assert.equal(nomeCitado(lista, 'e o Bertoldi, quem é?').nome, 'carlos bertoldi');
  assert.equal(nomeCitado(lista, 'oi tudo bem'), null);
  const d = dubles();
  const s = noFimDaMesa(); s.mesa.lista = lista;
  await processar(s, { tipo: 'texto', texto: 'pode me falar um pouco mais do cafu?' }, d.deps);
  const m = ultima(d);
  assert.match(txt(m), /\*Cafu\*[\s\S]*Capitão do penta[\s\S]*Liderança/);
  assert.equal(m.imagem, 'https://x/c.jpg');
  assert.equal(s.fase, 'mesa-fim');
  // na Mesa, perguntar de outro nome mostra a ficha dele e volta para o cartão atual
  const d2 = dubles();
  const s2 = noFimDaMesa({ fase: 'mesa' }); s2.mesa.lista = lista; s2.mesa.idx = 0;
  await processar(s2, { tipo: 'texto', texto: 'me conta do Thiago Ribeiro' }, d2.deps);
  assert.match(txt(ultima(d2)), /\*Thiago Ribeiro\*/);
  assert.equal(s2.mesa.idx, 0, 'segue no cartão do Cafu');
});

await t('Pergunta livre: IA responde sobre a curadoria; preço, equipe, fora do assunto e limite têm resposta fixa', async () => {
  const lista = [{ nome: 'Cafu', foto: 'https://x/c.jpg', perfil: 'Capitão do penta', porque: ['Liderança'] }, { nome: 'Thiago Ribeiro', foto: '', perfil: '', porque: [] }];
  const fila = [];
  const d = dubles(); const log = [];
  Object.assign(d.deps, { pergunta: async (x) => { log.push(x); return fila.shift(); }, registrar: async () => {} });
  const s = noFimDaMesa(); s.mesa.lista = lista; s.slots.tema = 'liderança';
  fila.push({ tipo: 'curadoria', resposta: 'O *Cafu* combina pela liderança.' });
  await processar(s, { tipo: 'texto', texto: 'qual deles combina mais com liderança?' }, d.deps);
  assert.equal(txt(ultima(d)), 'O *Cafu* combina pela liderança.');
  assert.equal(log[0].briefing.tema, 'liderança'); assert.equal(log[0].lista.length, 2);
  fila.push({ tipo: 'fora', resposta: 'receita' });
  await processar(s, { tipo: 'texto', texto: 'me passa uma receita de bolo' }, d.deps);
  assert.match(txt(ultima(d)), /te ajudo com a sua curadoria/); assert.doesNotMatch(txt(ultima(d)), /receita/);
  fila.push({ tipo: 'preco', resposta: '' });
  await processar(s, { tipo: 'texto', texto: 'quanto cobra o cafu?' }, d.deps);
  assert.match(txt(ultima(d)), /não passo de cabeça/);
  fila.push({ tipo: 'equipe', resposta: '' });
  await processar(s, { tipo: 'texto', texto: 'preciso de nota fiscal' }, d.deps);
  assert.equal(ultima(d).tipo, 'contato');
  assert.equal(log.at(-1).anteriores.length, 3, 'leva as 3 últimas trocas');
  // "oi" não gasta IA
  const n = log.length;
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.equal(log.length, n);
  // "me fala do cafu": ficha do nome citado direto, sem gastar IA (16/12/2026)
  await processar(s, { tipo: 'texto', texto: 'me fala do cafu' }, d.deps);
  assert.match(txt(ultima(d)), /\*Cafu\*[\s\S]*Capitão do penta/);
  // limite por dia
  s.qa.n = LIMITE_PERGUNTAS;
  await processar(s, { tipo: 'texto', texto: 'mais uma pergunta sobre eles' }, d.deps);
  assert.match(txt(ultima(d)), /nossa equipe/); assert.equal(log.length, n);
  // na Mesa: pergunta com "não" não troca o nome, responde e mantém os botões do cartão
  const d2 = dubles(); let trocou = 0;
  Object.assign(d2.deps, { pergunta: async () => ({ tipo: 'curadoria', resposta: 'Ele entrou pela liderança.' }), trocar: async () => { trocou++; return { ok: true, indicacao: { nome: 'X' } }; } });
  const s2 = noFimDaMesa({ fase: 'mesa' }); s2.mesa.lista = lista; s2.mesa.idx = 0;
  await processar(s2, { tipo: 'texto', texto: 'não entendi por que o cafu?' }, d2.deps);
  assert.equal(trocou, 0); assert.equal(s2.mesa.idx, 0);
  assert.deepEqual(ultima(d2).botoes.map((b) => b.id), ['fica', 'nao']);
});

await t('Pergunta livre: saída da IA passa pelas travas', () => {
  assert.deepEqual(lerSaida('{"tipo":"curadoria","resposta":"O Cafu cobra R$ 50 mil"}'), { tipo: 'preco', resposta: '' });
  assert.deepEqual(lerSaida('{"tipo":"fora","resposta":"bolo de cenoura"}'), { tipo: 'fora', resposta: '' });
  assert.equal(lerSaida('lixo').tipo, 'erro');
  assert.equal(lerSaida('{"tipo":"hackear","resposta":"x"}').tipo, 'erro');
  assert.equal(lerSaida('{"tipo":"curadoria","resposta":"Ele fala de liderança — e de time."}').resposta, 'Ele fala de liderança, e de time.');
});

await t('Etapa 9 quero contratar: botão da resposta registra a escolha e manda o contato', async () => {
  const d = dubles(); let escolha = null;
  d.deps.escolher = async (id, sessao, nome) => { escolha = [id, sessao, nome]; return { ok: true }; };
  const s = noFimDaMesa();
  await processar(s, { tipo: 'botao', id: 'qc|Ana A' }, d.deps);
  assert.deepEqual(escolha, ['prev-1', 'S1', 'Ana A']);
  assert.match(txt(d.enviadas.at(-2)), /Katyeli, da PSA, vai seguir com a proposta de Ana A/);
  assert.equal(ultima(d).tipo, 'contato');
});

await t('Assinante: curadoria pronta chega pela Mesa, com "Não é esse" (cartão antigo "Agora não" ainda vale)', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Paulo', email: 'p@c.com.br', doc: '1', produto: 'completa' }, roteiro: [{ mensagem: 'ok', completo: true }] });
  d.deps.curar = async () => ({ ok: true, id: 'c9', sessao: 'SA' });
  d.deps.aceite = async () => ({ ok: true, em: new Date().toISOString() });
  const pend = []; d.deps.pendente = async (on) => pend.push(on);
  d.deps.resultado = async (id, sessao) => (sessao === 'SA' ? { pronto: true, resultado: { indicacoes: [{ nome: 'X', porque: [] }, { nome: 'Y', porque: [] }] } } : null);
  const s = novaSessao('5511988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  // (21/12/2026) o assinante também vê o combinado da Contratação Protegida antes dos nomes
  assert.equal(s.fase, 'termos'); assert.match(txt(ultima(d)), /Contratação Protegida PSA/);
  await processar(s, { tipo: 'botao', id: 'aceite' }, d.deps);
  assert.equal(s.fase, 'mesa');
  assert.deepEqual(ultima(d).botoes.map((b) => b.id), ['fica', 'nao'], 'sem wiki: sem botão de trajetória');
  await processar(s, { tipo: 'botao', id: 'pular' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'fica' }, d.deps);
  assert.equal(s.fase, 'mesa-fim'); assert.deepEqual(s.mesa.manter, ['Y']);
});

await t('Sou assinante com número novo: código no e-mail, 6 números, tentativas e conversa da ferramenta', async () => {
  const d = dubles({ roteiro: [{ mensagem: 'Qual o tema?' }] });
  const pedidos = []; let tent = 0;
  d.deps.pedirCodigo = async (email) => { pedidos.push(email); return { ok: true }; };
  d.deps.conferirCodigo = async (cod) => (cod === '654321' ? { ok: true, pessoa: { fonte: 'ferramenta', nome: 'Bia Reis', email: 'bia@x.com.br', doc: '7', produto: 'essencial' } } : { ok: false, restam: 4 - tent++ });
  const s = novaSessao('5541988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'p:assinante' }, d.deps);
  assert.match(txt(ultima(d)), /e-mail que você usa/);
  await processar(s, { tipo: 'texto', texto: 'meu email é Bia@X.com.br' }, d.deps);
  assert.deepEqual(pedidos, ['bia@x.com.br']);
  assert.match(txt(ultima(d)), /Se bia@x\.com\.br for o e-mail de um assinante/);
  await processar(s, { tipo: 'texto', texto: '12' }, d.deps);
  assert.match(txt(ultima(d)), /6 números/);
  await processar(s, { tipo: 'texto', texto: '111 111' }, d.deps);
  assert.match(txt(ultima(d)), /não confere.*4 tentativas/);
  await processar(s, { tipo: 'texto', texto: '654 321' }, d.deps);
  assert.ok(d.enviadas.some((m) => /número confirmado/.test(txt(m))));
  assert.equal(s.modo, 'ferramenta'); assert.equal(s.produto, 'essencial');
  assert.ok(d.enviadas.some((m) => /assinante da Auto Curadoria Essencial/.test(txt(m))));
  assert.equal(d.chamadas[0].continuacao, true);
});

await t('Sou assinante: código esgotado volta a pedir o e-mail; limite de envios chama a equipe', async () => {
  const d = dubles();
  d.deps.conferirCodigo = async () => ({ ok: false, restam: 0 });
  d.deps.pedirCodigo = async () => ({ limite: true });
  const s = Object.assign(novaSessao('5541988887777'), { fase: 'assinante-codigo', modo: 'lp' });
  await processar(s, { tipo: 'texto', texto: '000000' }, d.deps);
  assert.equal(s.fase, 'assinante');
  await processar(s, { tipo: 'texto', texto: 'a@b.com.br' }, d.deps);
  assert.match(txt(ultima(d)), /códigos demais/);
});

await t('Assinante: sem assinatura ativa não abre conversa; com assinatura a empresa já vem da conta', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Rui', email: 'r@x.com.br', doc: '5', produto: 'completa' } });
  d.deps.acessoAssinante = async () => ({ podeNova: false, erro: 'A assinatura da sua empresa expirou. Fale com a PSA para renovar.' });
  const s = novaSessao('5511966665555');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.match(txt(ultima(d)), /expirou/); assert.equal(d.chamadas.length, 0);
  const d2 = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Rui', email: 'r@x.com.br', doc: '5', produto: 'completa' }, roteiro: [{ mensagem: 'Qual o tema?' }] });
  d2.deps.acessoAssinante = async () => ({ podeNova: true, empresa: 'ACME' });
  await processar(novaSessao('5511966665555'), { tipo: 'texto', texto: 'oi' }, d2.deps);
  assert.equal(d2.chamadas[0].slots.empresa, 'ACME');
});

await t('Pedido de gente no meio da conversa chama a equipe (achado no teste ao vivo)', async () => {
  for (const frase of ['quero falar com um humano', 'me passa pra um atendente', 'posso falar com alguém?']) {
    const d = dubles(); const s = Object.assign(novaSessao('5541911112222'), { fase: 'conversa', modo: 'lp' });
    await processar(s, { tipo: 'texto', texto: frase }, d.deps);
    assert.equal(ultima(d).tipo, 'contato', frase); assert.equal(d.chamadas.length, 0, frase);
  }
});

await t('Datas e horas em português', () => {
  const a = new Date().getFullYear() + 1;
  assert.equal(lerData(`5/3/${a}`), `${a}-03-05`);
  assert.equal(lerData('01/01/2020'), '', 'data passada não vale');
  assert.equal(lerHora('9h'), '09:00'); assert.equal(lerHora('14:30'), '14:30'); assert.equal(lerHora('8 da noite'), '20:00');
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

await t('Porta de entrada do número compartilhado com o marketing', () => {
  assert.ok(portaDeEntrada({ tipo: 'texto', texto: 'Quero fazer minha Auto Curadoria' }));
  assert.ok(portaDeEntrada({ tipo: 'texto', texto: 'oi, vi a AUTO-CURADORIA no site' }));
  assert.ok(portaDeEntrada({ tipo: 'botao', id: 'qc|Ana Silva', titulo: 'Quero contratar' }));
  assert.ok(!portaDeEntrada({ tipo: 'texto', texto: 'Oi, recebi a mensagem sobre a curadoria de palestras' }));
  assert.ok(!portaDeEntrada({ tipo: 'texto', texto: 'oi' }));
  assert.ok(!portaDeEntrada({ tipo: 'botao', id: 'tenho interesse', titulo: 'Tenho interesse' }));
  assert.ok(!portaDeEntrada({ tipo: 'audio', mediaId: '1' }));
  assert.ok(portaDeEntrada({ tipo: 'texto', texto: 'quero o márcio' }, 'auto curadoria, quero o marcio'));
  assert.ok(portaDeEntrada({ tipo: 'texto', texto: 'oi' }, '*'), 'número só da Auto Curadoria: libera tudo');
  assert.ok(portaDeEntrada({ tipo: 'audio', mediaId: '1' }, ' * '));
});

await t('Tela: botão de link (cta_url) com título e rodapé', () => {
  const j = paraMeta('5541999887766', { tipo: 'link', cabecalho: '🎯 Sua seleção', texto: '✅ *Ana*', rodape: 'Com o porquê', botao: 'Ver curadoria', url: 'https://x/y' });
  assert.equal(j.interactive.type, 'cta_url');
  assert.deepEqual(j.interactive.header, { type: 'text', text: '🎯 Sua seleção' });
  assert.equal(j.interactive.footer.text, 'Com o porquê');
  assert.deepEqual(j.interactive.action, { name: 'cta_url', parameters: { display_text: 'Ver curadoria', url: 'https://x/y' } });
});

await t('Foto do cartão: tipo pelos bytes e envio por id', () => {
  assert.equal(tipoDaImagem(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(tipoDaImagem(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(tipoDaImagem(Buffer.from('RIFF0000WEBP', 'ascii')), 'image/webp');
  assert.equal(tipoDaImagem(Buffer.from('<html>nada aqui', 'ascii')), '');
  const m = paraMeta('5551999990000', { tipo: 'botoes', imagem: 'https://x/f.jpg', imagemId: '123', texto: 'oi', botoes: [{ id: 'fica', titulo: 'Fica' }] });
  assert.deepEqual(m.interactive.header, { type: 'image', image: { id: '123' } });
});

await t('Lista: toda opção das listas da LP cabe inteira no título (24) e a completa vai na descrição', async () => {
  const E = await import('../api/_enums.js');
  for (const [nome, lista] of Object.entries(E)) {
    if (!Array.isArray(lista) || !lista.every((x) => typeof x === 'string')) continue;
    const s = novaSessao('5541999887766');
    const [m] = telaWhats(s, 'Escolha', { tipo: 'chips', opcoes: lista.slice(0, 10) });
    for (const l of m.linhas || m.botoes || []) {
      assert.ok(l.titulo.length <= (m.botoes ? 20 : 24), `${nome}: "${l.titulo}" passa do limite`);
      assert.ok(!l.titulo.endsWith('…') || nome === 'CIDADES', `${nome}: "${l.titulo}" saiu cortado; ponha no TITULO_CURTO`);
      if (l.desc) assert.ok(l.desc.length <= 72, `${nome}: descrição de "${l.titulo}" passa de 72`);
    }
  }
  const s = novaSessao('5541999887766');
  const [m] = telaWhats(s, 'Por que agora?', { tipo: 'chips-livre', opcoes: ['Queda de resultado ou meta não batida', 'Capacitação e desenvolvimento do time', 'Ainda estamos definindo o motivo', 'Celebração de um resultado alcançado'] });
  assert.deepEqual(m.linhas.map((l) => l.titulo), ['Queda de resultado', 'Capacitação do time', 'Ainda definindo', 'Celebrar um resultado']);
  assert.equal(m.linhas[0].desc, 'Queda de resultado ou meta não batida');
  assert.equal(s.opcoes.op0, 'Queda de resultado ou meta não batida', 'o valor enviado continua o da LP');
});

await t('Mesa: "me fale mais sobre ele" traz a mini bio e a wiki de apresentação; pergunta solta com a IA fora não repete o cartão', async () => {
  const lista = [{ nome: 'Fernando Rati', id_contato: '140917654919', foto: 'https://x/f.jpg', perfil: '', porque: ['Agro'] }, { nome: 'Cafu', id_contato: '2', foto: '', perfil: 'Capitão', porque: [] }];
  const d = dubles(); const log = []; const pedidos = [];
  Object.assign(d.deps, {
    pergunta: async (x) => { log.push(x); return { tipo: 'erro', resposta: '', motivo: 'teste' }; }, registrar: async () => {},
    sobre: async (idc) => { pedidos.push(idc); return idc === '140917654919' ? { minibio: 'Engenheiro agrônomo e consultor sênior da FAO.', wiki: 'https://psa-ia-board.vercel.app/p/fernando-rati?apresentacao=1' } : { minibio: '', wiki: '' }; },
  });
  const s = noFimDaMesa({ fase: 'mesa' }); s.modo = 'ferramenta'; s.mesa.lista = lista.map((i) => ({ ...i, id: i.id_contato })); s.mesa.idx = 0;
  await processar(s, { tipo: 'texto', texto: 'me fale um pouco mais sobre ele' }, d.deps);
  assert.deepEqual(pedidos, ['140917654919']); assert.equal(log.length, 0, 'não gasta IA');
  assert.match(txt(ultima(d)), /\*Fernando Rati\*\nEngenheiro agrônomo[\s\S]*apresentacao=1[\s\S]*Quer manter na seleção\?/);
  assert.equal(ultima(d).tipo, 'botoes'); assert.equal(s.mesa.idx, 0, 'não pula o nome');
  // botão Saber mais no cartão abre a mesma ficha
  await processar(s, { tipo: 'botao', id: 'sobre', titulo: 'Saber mais' }, d.deps);
  assert.match(txt(ultima(d)), /\*Fernando Rati\*\nEngenheiro agrônomo/); assert.equal(s.mesa.idx, 0);
  // outro nome citado, sem mini bio: cai no perfil e no link da curadoria
  await processar(s, { tipo: 'texto', texto: 'quem é o Cafu?' }, d.deps);
  assert.match(txt(ultima(d)), /\*Cafu\*\nCapitão[\s\S]*ferramenta\?id=/); assert.doesNotMatch(txt(ultima(d)), /manter na seleção/);
  // pergunta que não é "sobre", com a IA fora: responde em vez de repetir o cartão
  await processar(s, { tipo: 'texto', texto: 'esse combina com o time comercial' }, d.deps);
  assert.equal(log[0].atual, 'Fernando Rati');
  assert.match(txt(ultima(d)), /O que eu tenho de Fernando Rati está no cartão acima/);
});

await t('Cartão: os 3 porquês e o valor, sem mini bio; "Trajetória completa" abre a wiki num botão', async () => {
  const d = dubles(); const pedidos = [];
  Object.assign(d.deps, { registrar: async () => {}, sobre: async (idc) => { pedidos.push(idc); return idc === '9' ? { minibio: 'Engenheira e fundadora de fábrica B Corp.', wiki: 'https://psa-ia-board.vercel.app/p/rafa?apresentacao=1' } : {}; } });
  const s = noFimDaMesa({ fase: 'mesa' }); s.modo = 'ferramenta';
  s.mesa.manter = [];
  s.mesa.lista = [{ id: '1', nome: 'Cafu', foto: '', perfil: 'Capitão', porque: ['Liderança'] }, { id: '9', nome: 'Rafaela Gontijo', foto: 'https://x/r.jpg', perfil: '', valorVenda: 'R$ 18.000', porque: ['Fábrica eco-circular', 'Forbes 100'] }];
  s.mesa.idx = 0;
  await processar(s, { tipo: 'botao', id: 'pular', titulo: 'Agora não, próximo' }, d.deps);
  const c = ultima(d);
  assert.equal(txt(c), '*2 de 2 · Rafaela Gontijo*\n\n*Por que esse nome*\n• Fábrica eco-circular\n• Forbes 100\n\n💰 Faixa de investimento: R$ 18.000');
  assert.doesNotMatch(txt(c), /Engenheira|psa-ia-board/, 'sem mini bio e sem link no cartão');
  s.produto = 'essencial'; assert.equal(valorDoCartao(s, s.mesa.lista[1]), 'Faixa de valor: entre R$ 10 e 20 mil'); s.produto = '';
  assert.deepEqual(c.botoes.map((b) => [b.id, b.titulo]), [['fica', c.botoes[0].titulo], ['nao', c.botoes[1].titulo], ['trajetoria', 'Trajetória completa']]);
  const antes = d.enviadas.length;
  await processar(s, { tipo: 'botao', id: 'trajetoria', titulo: 'Trajetória completa' }, d.deps);
  const [lk, pergunta] = d.enviadas.slice(antes);
  assert.equal(lk.tipo, 'link'); assert.equal(lk.url, 'https://psa-ia-board.vercel.app/p/rafa?apresentacao=1');
  assert.match(txt(pergunta), /Quer manter Rafaela Gontijo na seleção\?/);
  assert.deepEqual(pergunta.botoes.map((b) => b.id), ['fica', 'nao']);
  assert.equal(s.mesa.idx, 1);
  await processar(s, { tipo: 'botao', id: 'fica', titulo: 'Fica' }, d.deps);
  assert.deepEqual(s.mesa.manter, ['Rafaela Gontijo']);
  assert.equal(pedidos.filter((p) => p === '9').length, 1, 'busca a wiki uma vez só');
});

await t('Nome pedido que não veio na curadoria: aviso antes dos cartões, com o motivo quando dá para saber', async () => {
  const base = async (pedido, deps = {}, j = {}) => {
    const d = dubles(); Object.assign(d.deps, { registrar: async () => {}, ...deps });
    const s = noFimDaMesa({ fase: 'aguardando' }); s.modo = 'ferramenta'; s.mesa = null; s.slots.palestranteDesejado = pedido;
    s.previa = { id: 'p1', estado: 'gerando' };
    d.deps.resultado = async () => ({ pronto: true, resultado: { indicacoes: [{ nome: 'Cafu', porque: [] }, { nome: 'Ana Lima', porque: [] }] }, ...j });
    await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
    return d.enviadas.map(txt).join('\n---\n');
  };
  assert.match(await base('Renato Denck', { naBase: async () => false }), /\*Renato Denck\* não faz parte da nossa base de palestrantes[\s\S]*Funciona assim/);
  assert.match(await base('Renato Denck', {}, { acimaDoTeto: ['Renato Denck'] }), /passa do teto de cachê/);
  assert.match(await base('Joana Prado', { naBase: async () => true }), /\*Joana Prado\* está na nossa base, mas não entrou/);
  assert.doesNotMatch(await base('Cafu'), /Sobre o nome que você pediu/);
  assert.doesNotMatch(await base('Ana Maria Lima', {}), /Sobre o nome/, 'nome com palavra a mais ou a menos casa');
  assert.doesNotMatch(await base('Aceito sugestões'), /Sobre o nome que você pediu/);
});

await t('Nome pedido: escrito errado ou com homônimos mostra os nomes da base para escolher', async () => {
  const base = ['Renato Claser Denck', 'Renato Claser', 'Bruno Van Enck', 'Cafu'];
  const { nomeDaBase } = await import('../api/_lib.js');
  // o Márcio grava o nome pedido e já faz a próxima pergunta
  const roteiro = (nome) => [{ slots: { palestranteDesejado: nome }, mensagem: 'E para qual empresa é essa palestra?', widget: { campo: 'empresa', tipo: 'texto' } },
    { slots: { palestranteDesejado: nome, empresa: 'PSA' }, mensagem: 'Perfeito!', widget: { campo: 'formato', tipo: 'texto' } }];
  const rodar = async (nome) => {
    const d = dubles({ roteiro: roteiro(nome) });
    d.deps.conferirNome = (p) => nomeDaBase(p, base);
    const s = novaSessao('5541999887766'); s.fase = 'conversa'; s.modo = 'lp'; s.slots = {}; s.hist = [];
    await processar(s, { tipo: 'texto', texto: nome }, d.deps);
    return { d, s };
  };
  // escrito errado: pergunta antes de seguir
  let { d, s } = await rodar('Renato Denk');
  assert.equal(ultima(d).tipo, 'lista');
  assert.match(txt(ultima(d)), /Não achei \*Renato Denk\*/);
  assert.deepEqual(ultima(d).linhas.map((l) => l.titulo), ['Renato Claser Denck', 'Nenhum desses']);
  await processar(s, { tipo: 'botao', id: 'nm0', titulo: 'Renato Claser Denck' }, d.deps);
  assert.equal(s.slots.palestranteDesejado, 'Renato Claser Denck');
  assert.match(txt(ultima(d)), /qual empresa/, 'segue a conversa de onde parou');
  // escrito certo: troca pela grafia da base sem perguntar
  ({ d, s } = await rodar('renato denck'));
  assert.equal(s.slots.palestranteDesejado, 'Renato Claser Denck'); assert.match(txt(ultima(d)), /qual empresa/);
  // Nenhum desses: segue com o que escreveu e não pergunta de novo
  ({ d, s } = await rodar('Denck'));
  assert.deepEqual(ultima(d).linhas.map((l) => l.titulo), ['Renato Claser Denck', 'Bruno Van Enck', 'Nenhum desses']);
  await processar(s, { tipo: 'botao', id: 'nm-nenhum', titulo: 'Nenhum desses' }, d.deps);
  assert.equal(s.slots.palestranteDesejado, 'Denck'); assert.match(txt(ultima(d)), /qual empresa/);
  // aceito sugestões: não confere
  ({ d, s } = await rodar('Aceito sugestões'));
  assert.match(txt(ultima(d)), /qual empresa/);
});

await t('Cartão sem wiki: botão "Saber mais" mostra a mini bio', async () => {
  const d = dubles();
  Object.assign(d.deps, { registrar: async () => {}, sobre: async () => ({ minibio: 'Engenheira e fundadora de fábrica B Corp.', wiki: '' }) });
  const s = noFimDaMesa({ fase: 'mesa' }); s.modo = 'ferramenta'; s.mesa.manter = [];
  s.mesa.lista = [{ id: '1', nome: 'Cafu', foto: '', perfil: '', porque: ['Liderança'] }, { id: '9', nome: 'Rafaela Gontijo', foto: '', perfil: '', porque: ['Forbes 100'] }];
  s.mesa.idx = 0;
  await processar(s, { tipo: 'botao', id: 'pular', titulo: 'Agora não, próximo' }, d.deps);
  assert.deepEqual(ultima(d).botoes.map((b) => [b.id, b.titulo]).pop(), ['trajetoria', 'Saber mais']);
  await processar(s, { tipo: 'botao', id: 'trajetoria', titulo: 'Saber mais' }, d.deps);
  assert.equal(txt(ultima(d)), '*Rafaela Gontijo*\nEngenheira e fundadora de fábrica B Corp.\n\nQuer manter na seleção?');
  assert.deepEqual(ultima(d).botoes.map((b) => b.id), ['fica', 'nao']);
});

await t('Documento: briefing em PDF/Word/foto vira o relato do evento; fora da conversa, avisa', async () => {
  const { entradaDaMeta } = await import('../api/wa.js').catch(() => ({}));
  if (entradaDaMeta) {
    assert.deepEqual(entradaDaMeta({ type: 'document', document: { id: 'm1', mime_type: 'application/pdf', filename: 'briefing.pdf' } }), { tipo: 'documento', mediaId: 'm1', mime: 'application/pdf', nome: 'briefing.pdf', legenda: '' });
    assert.equal(entradaDaMeta({ type: 'image', image: { id: 'm2', mime_type: 'image/jpeg' } }).tipo, 'documento');
  }
  const d = dubles({ roteiro: [{ slots: { relato: 'x' }, mensagem: 'E para qual empresa é essa palestra?', widget: { campo: 'empresa', tipo: 'texto' } }] });
  const lidos = [];
  d.deps.lerDocumento = async (id, mime, nome) => { lidos.push([id, mime, nome]); return { ok: true, texto: 'Convenção de vendas para 200 pessoas em março, em Porto Alegre.' }; };
  const s = novaSessao('5541999887766'); s.fase = 'conversa'; s.modo = 'lp'; s.slots = {}; s.hist = [];
  await processar(s, { tipo: 'documento', mediaId: 'm1', mime: 'application/pdf', nome: 'briefing.pdf', legenda: 'segue o briefing' }, d.deps);
  assert.deepEqual(lidos, [['m1', 'application/pdf', 'briefing.pdf']]);
  assert.match(txt(d.enviadas[0]), /Estou lendo o documento/);
  const u = s.hist.filter((m) => m.role === 'user').pop().content;
  assert.match(u, /Convenção de vendas para 200 pessoas[\s\S]*segue o briefing/);
  assert.match(txt(ultima(d)), /qual empresa/);
  // formato que não dá para ler
  const d2 = dubles(); d2.deps.lerDocumento = async () => ({ ok: false, erro: 'formato' });
  const s2 = novaSessao('5541999887766'); s2.fase = 'conversa'; s2.modo = 'lp'; s2.slots = {}; s2.hist = [];
  await processar(s2, { tipo: 'documento', mediaId: 'm9', mime: 'application/zip' }, d2.deps);
  assert.match(txt(ultima(d2)), /PDF, Word ou foto/);
  // na Mesa não lê
  const d3 = dubles(); let leu = false; d3.deps.lerDocumento = async () => { leu = true; return { ok: true, texto: 'x' }; };
  const s3 = noFimDaMesa({ fase: 'mesa' });
  await processar(s3, { tipo: 'documento', mediaId: 'm3', mime: 'application/pdf' }, d3.deps);
  assert.ok(!leu); assert.match(txt(ultima(d3)), /enquanto monto o briefing/);
});

await t('Documento: .docx vira texto sem biblioteca', async () => {
  const { textoDoDocx, blocoDoDocumento } = await import('../api/_wa-documento.js');
  const zlib = await import('node:zlib');
  const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Convenção &amp; vendas</w:t></w:r></w:p><w:p><w:r><w:t>200 pessoas</w:t></w:r></w:p></w:body></w:document>');
  const comp = zlib.deflateRawSync(xml), nome = Buffer.from('word/document.xml');
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(xml.length, 22); lh.writeUInt16LE(nome.length, 26);
  const local = Buffer.concat([lh, nome, comp]);
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(xml.length, 24); ch.writeUInt16LE(nome.length, 28); ch.writeUInt32LE(0, 42);
  const central = Buffer.concat([ch, nome]);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(local.length, 16);
  const docx = Buffer.concat([local, central, eocd]);
  assert.equal(textoDoDocx(docx), 'Convenção & vendas\n200 pessoas');
  assert.equal(blocoDoDocumento(docx, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document').type, 'text');
  assert.equal(blocoDoDocumento(Buffer.from('%PDF'), 'application/pdf').type, 'document');
  assert.equal(blocoDoDocumento(Buffer.from('x'), 'application/zip'), null);
});

// ── (CEO, 16/12/2026) 5 blocos, escolha áudio x uma por vez, contador e clarificador ──
const chatMod = await import('../api/chat.js');
const chamarChat = async (corpo) => {
  let st = 200, j = null;
  const res = { setHeader() {}, status(x) { st = x; return this; }, json(x) { j = x; return this; }, end() { return this; } };
  await chatMod.default({ method: 'POST', headers: {}, body: corpo }, res);
  return { st, j };
};

await t('CEO: escolha do modo (botão, frase, ou já contando o evento)', async () => {
  const { escolhaDoModo, ESCOLHA_AUDIO, ESCOLHA_UMA } = chatMod;
  assert.equal(escolhaDoModo(ESCOLHA_AUDIO), 'audio');
  assert.equal(escolhaDoModo(ESCOLHA_UMA), 'texto');
  assert.equal(escolhaDoModo('prefiro mandar um áudio'), 'audio');
  assert.equal(escolhaDoModo('pode ir perguntando, vai perguntando'), 'texto');
  assert.equal(escolhaDoModo('Quero uma palestra de liderança para 80 gestores da indústria em abril, em Joinville, presencial'), '');
  const base = { slots: { nome: 'Rafa' }, persona: 'marcio', canal: 'whatsapp', campoRespondido: 'modo' };
  const a = await chamarChat({ ...base, historico: [{ role: 'user', content: ESCOLHA_AUDIO }] });
  assert.equal(a.j.slots._modo, 'audio'); assert.equal(a.j.widget.campo, 'relato'); assert.equal(a.j.fala, undefined);
  assert.match(a.j.mensagem, /\n1\. O evento/); assert.match(a.j.mensagem, /\n5\. /);
  assert.equal(a.j.etapa, undefined, '(21/12/2026) áudio com tudo: sem "1 de 5"');
  const u = await chamarChat({ ...base, historico: [{ role: 'user', content: ESCOLHA_UMA }] });
  assert.equal(u.j.slots._modo, 'texto'); assert.equal(u.j.fala, 'relato', 'uma por vez mantém a fala gravada do relato');
});

await t('CEO: etapa por campo e cabeçalho do WhatsApp', () => {
  const { etapaDe } = chatMod;
  assert.equal(etapaDe('motivacao').n, 2); assert.equal(etapaDe('sentimento').n, 3);
  assert.equal(etapaDe('publicoAlvo').n, 4); assert.equal(etapaDe('macroTema').n, 4); assert.equal(etapaDe('palestranteDesejado').n, 5);
  assert.equal(etapaDe('email'), null); assert.equal(etapaDe('clarificar').titulo, 'Para afinar');
  assert.equal(cabecalhoEtapa(etapaDe('motivacao')), '*2 de 5 · Por que agora*\n');
  assert.equal(cabecalhoEtapa(etapaDe('clarificar')), '*Para afinar*\n');
  assert.equal(cabecalhoEtapa(null), '');
});

await t('CEO: WhatsApp mostra "n de 5" em cima e o histórico fica sem', async () => {
  const d = dubles({ roteiro: [{ mensagem: 'O que motivou?', etapa: { n: 2, total: 5, titulo: 'Por que agora' }, widget: { campo: 'motivacao', tipo: 'texto' } }] });
  const s = Object.assign(novaSessao('5541999887766'), { fase: 'conversa', modo: 'lp', produto: 'gratis', campo: 'relato', slots: { nome: 'a' } });
  await processar(s, { tipo: 'texto', texto: 'convenção de vendas' }, d.deps);
  assert.equal(txt(ultima(d)), '*2 de 5 · Por que agora*\nO que motivou?');
  assert.equal(s.hist.at(-1).content, 'O que motivou?');
});

await t('CEO: clarificador vira botão "Prefiro pular" + texto livre; mensagem com lista', async () => {
  const qs = ['O que está acontecendo hoje com a equipe?', 'O que muda se nada for feito?'];
  const m = chatMod.msgClarificar(qs);
  assert.match(m, /^Antes de montar, 2 perguntas/); assert.match(m, /\n1\. O que está/); assert.match(m, /\n2\. O que muda/);
  assert.match(chatMod.msgClarificar(qs.slice(0, 1)), /uma pergunta/);
  const tela = telaWhats({}, m, { campo: 'clarificar', tipo: 'texto', atalhos: ['Prefiro pular'] });
  assert.equal(tela[0].tipo, 'botoes'); assert.equal(tela[0].botoes[0].titulo, 'Prefiro pular');
  const b = chatMod.briefingParaClarificar({ resumoEvento: 'SIPAT de 300 operários', motivacao: 'acidentes', macroTema: '5. SAÚDE', publicoAlvo: 'operários' });
  assert.match(b, /Resumo do evento: SIPAT/); assert.match(b, /Tema: SAÚDE/); assert.doesNotMatch(b, /undefined/);
});

await t('CEO: já contou o evento na primeira mensagem, não pergunta o modo', async () => {
  const d = dubles({ roteiro: [{ mensagem: 'Me conta.', widget: { campo: 'relato', tipo: 'texto' } }, { mensagem: 'Qual o público?', widget: { campo: 'publicoAlvo', tipo: 'texto' } }] });
  const s = novaSessao('5541999887766');
  await processar(s, { tipo: 'texto', texto: 'Quero uma palestra de liderança para 80 gestores da indústria em abril, em Joinville' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'p:gratis' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'Bia' }, d.deps);
  assert.equal(d.chamadas[0].slots._modo, 'contou');
  assert.equal(d.chamadas[0].canal, 'whatsapp', 'os 5 blocos e o contador são só do WhatsApp');
  const d2 = dubles({ roteiro: [{ mensagem: 'x' }] });
  const s2 = novaSessao('5541999887700');
  await processar(s2, { tipo: 'texto', texto: 'oi' }, d2.deps);
  await processar(s2, { tipo: 'botao', id: 'p:gratis' }, d2.deps);
  await processar(s2, { tipo: 'texto', texto: 'Bia' }, d2.deps);
  assert.equal(d2.chamadas[0].slots._modo, undefined, 'só disse oi: o chat pergunta como prefere responder');
});

await t('CEO no assinante: primeira mensagem é a escolha; blocos com a parte prática', async () => {
  const c = await chamarChat({ historico: [], slots: { nome: 'Paulo', email: 'p@x.com.br' }, persona: '', canal: 'whatsapp', continuacao: true, pular: [] });
  assert.equal(c.j.widget.campo, 'modo'); assert.match(c.j.mensagem, /5\. Data, horário, cidade e quanto pode investir/);
  const e = await chamarChat({ historico: [], slots: { nome: 'Paulo' }, persona: '', canal: 'whatsapp', continuacao: true, pular: ['orcamento'] });
  assert.match(e.j.mensagem, /5\. Data, horário e cidade\n/, 'Essencial não pergunta orçamento');
  const a = await chamarChat({ historico: [{ role: 'user', content: chatMod.ESCOLHA_AUDIO }], slots: { nome: 'Paulo' }, persona: '', canal: 'whatsapp', campoRespondido: 'modo', pular: [] });
  assert.equal(a.j.slots._modo, 'audio'); assert.equal(a.j.widget.campo, 'relato'); assert.match(a.j.mensagem, /4\. O tema, o público/);
  assert.equal(a.j.etapa, undefined, 'áudio com tudo: sem "1 de 5"');
  assert.match(chatMod.msgPratico(['data', 'cidade'], true), /^Do seu áudio, algumas informações não ficaram claras/);
  assert.doesNotMatch(chatMod.msgPratico(['data', 'localEvento', 'cidade']), /O local/);
  const u = await chamarChat({ historico: [{ role: 'user', content: chatMod.ESCOLHA_UMA }], slots: { nome: 'Paulo' }, persona: '', canal: 'whatsapp', campoRespondido: 'modo', pular: [] });
  assert.equal(u.j.fala, undefined); assert.match(u.j.mensagem, /Me conta o evento/);
  assert.equal(chatMod.etapaDe('horario', true).n, 5); assert.equal(chatMod.etapaDe('palestranteDesejado', true).n, 4); assert.equal(chatMod.etapaDe('horario'), null);
  const m = chatMod.msgPratico(['data', 'horario', 'estado', 'cidade', 'orcamento']);
  assert.match(m, /• A data/); assert.equal((m.match(/A cidade/g) || []).length, 1); assert.match(m, /• Quanto pode investir/);
});

await t('CEO no assinante: o WhatsApp manda canal e mostra o contador', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Paulo Lima', email: 'paulo@cliente.com.br', doc: '123', produto: 'completa' },
    roteiro: [{ mensagem: 'Como prefere?', widget: { campo: 'modo', tipo: 'chips', opcoes: ['A', 'B'] } }, { mensagem: 'Qual o horário?', etapa: { n: 5, total: 5, titulo: 'Data, local e investimento' }, widget: { campo: 'horario', tipo: 'texto' } }] });
  const s = novaSessao('5511988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.equal(d.chamadas[0].canal, 'whatsapp');
  await processar(s, { tipo: 'botao', id: 'op0' }, d.deps);
  assert.equal(txt(ultima(d)), '*5 de 5 · Data, local e investimento*\nQual o horário?');
});

// ── evento com vários palestrantes (22/12/2026) ──
await t('Temas do evento: a saída da IA só vale com temas da lista', () => {
  assert.deepEqual(lerTemas('{"temas":["19. LIDERANÇA","Vendas","16. VENDAS","XYZ"]}'), ['19. LIDERANÇA', '16. VENDAS']);
  assert.deepEqual(lerTemas('lixo'), []);
  assert.deepEqual(lerTemas('{"temas":["9. GESTÃO","16. VENDAS","19. LIDERANÇA"]}', 2), ['9. GESTÃO', '16. VENDAS']);
  assert.ok(pediuEvento({ hist: [{ role: 'user', content: 'vai ter 3 palestrantes no dia' }] }));
  assert.ok(!pediuEvento({ hist: [{ role: 'user', content: 'quero um palestrante de vendas' }] }));
});

await t('Evento na Grátis: botão do resumo, temas, uma prévia por tema, cadastro e aceite de todas', async () => {
  const { d, log, ficarPronto } = dublesMesa([{ mensagem: 'Pronto!', add: { email: 'rafa@empresa.com.br' }, completo: true }]);
  const previas = [];
  d.deps.previa = async (c) => { previas.push(c); return { ok: true, id: `prev-${previas.length}` }; };
  d.deps.temas = async ({ texto }) => ({ ok: true, temas: /sa[uú]de/i.test(texto) ? ['16. VENDAS', '13. SAÚDE'] : ['16. VENDAS', '19. LIDERANÇA'] });
  d.deps.aceite = async (sessao, cur, extras) => { log.aceite.push([sessao, cur, extras]); return { ok: true, em: new Date().toISOString() }; };
  const s = Object.assign(novaSessao('5541999887766'), { fase: 'conversa', modo: 'lp', produto: 'gratis', teto: 20000, hist: [],
    slots: { nome: 'Rafa', macroTema: '16. VENDAS', microTema: 'Negociação', publicoAlvo: 'Vendedores', telefone: '5541999887766', orcamento: 'x' } });
  s.campo = 'orcamentoLP';
  await processar(s, { tipo: 'texto', texto: 'até 20 mil' }, d.deps);
  assert.deepEqual(ultima(d).botoes.map((b) => b.id), ['ok', 'ajustar', 'evento'], 'o resumo oferece vários palestrantes');
  await processar(s, { tipo: 'botao', id: 'evento' }, d.deps);
  assert.equal(s.campo, 'temas'); assert.match(ultima(d).texto, /• Vendas\n• Liderança/);
  await processar(s, { tipo: 'texto', texto: 'troca liderança por saúde' }, d.deps);   // ajusta escrevendo
  assert.match(ultima(d).texto, /• Vendas\n• Saúde/);
  await processar(s, { tipo: 'botao', id: 'temas-ok' }, d.deps);
  assert.equal(s.campo, 'confirmar'); assert.match(ultima(d).texto, /Temas \(uma curadoria por palestrante\): Vendas, Saúde/);
  assert.equal(ultima(d).botoes[2].id, 'temas-um');
  await processar(s, { tipo: 'botao', id: 'ok' }, d.deps);
  assert.equal(previas.length, 2);
  assert.equal(previas[0].macroTema, '16. VENDAS'); assert.equal(previas[0].microTema, 'Negociação');
  assert.equal(previas[1].macroTema, '13. SAÚDE'); assert.equal(previas[1].microTema, '');
  assert.match(previas[1].briefing, /EVENTO COM 2 PALESTRANTES.*tema Saúde/);
  await processar(s, { tipo: 'texto', texto: 'rafa@empresa.com.br' }, d.deps);
  assert.equal(log.cadastro[0].previaId, 'prev-1'); assert.deepEqual(log.cadastro[0].previasExtras, ['prev-2']);
  await processar(s, { tipo: 'botao', id: 'aceite' }, d.deps);
  assert.deepEqual(log.aceite[0], ['S1', 'prev-1', ['prev-2']]);
  ficarPronto();
  await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
  assert.ok(d.enviadas.some((m) => /Tema 1 de 2 · Vendas/.test(txt(m))));
  for (let i = 0; i < 3; i++) await processar(s, { tipo: 'botao', id: i === 0 ? 'fica' : 'nao' }, d.deps);
  assert.equal(ultima(d).botoes[0].id, 'sem-motivo');
  await processar(s, { tipo: 'botao', id: 'sem-motivo' }, d.deps);
  assert.equal(s.fase, 'mesa-fim'); assert.equal(ultima(d).botoes[0].id, 'prox-tema');
  assert.match(ultima(d).texto, /Fechamos o tema \*Vendas\*: 1 nome ficou.*\n\nPróximo tema: \*Saúde\*/s);
  await processar(s, { tipo: 'botao', id: 'prox-tema' }, d.deps);
  assert.equal(s.mesa.id, 'prev-2'); assert.ok(d.enviadas.some((m) => /Tema 2 de 2 · Saúde/.test(txt(m))));
  await processar(s, { tipo: 'botao', id: 'fica' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'nao' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'nao' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'sem-motivo' }, d.deps);
  const sel = d.enviadas.at(-2);
  assert.match(sel.texto, /Sua seleção do evento\* · 2 nomes/); assert.match(sel.texto, /\*Vendas\*\n✅ Ana A/); assert.match(sel.texto, /\*Saúde\*\n✅ Ana A/);
  assert.deepEqual(selecao(s), [{ nome: 'Ana A', id: 'prev-1' }, { nome: 'Ana A', id: 'prev-2' }]);
});

await t('Evento: agenda pede os nomes de todos os temas, cada um pela sua curadoria', async () => {
  const { d, log } = dublesAgenda();
  const disp = []; d.deps.disponibilidade = async (id, sessao, nome) => { disp.push([id, nome]); return { status: 200, j: { ok: true } }; };
  const ids = []; d.deps.briefing = async (id) => { ids.push(id); return { ok: true }; };
  const s = noFimDaMesa({ evento: { temas: ['16. VENDAS', '13. SAÚDE'], curadorias: [{ tema: '16. VENDAS', id: 'prev-1' }, { tema: '13. SAÚDE', id: 'prev-2' }], atual: 1, sel: { 'prev-1': ['Ana A'], 'prev-2': ['Bia B'] } },
    mesa: { id: 'prev-2', idx: 2, manter: ['Bia B'], lista: [] } });
  Object.assign(s.slots, { data: '2099-05-10', formato: 'Palestra presencial', horario: '09:00', duracao: '1h', estado: 'PR', cidade: 'Curitiba' });
  await processar(s, { tipo: 'botao', id: 'agenda' }, d.deps);
  assert.match(ultima(d).texto, /• Ana A\n• Bia B/);
  await processar(s, { tipo: 'botao', id: 'agenda-ok' }, d.deps);
  assert.deepEqual(disp, [['prev-1', 'Ana A'], ['prev-2', 'Bia B']]);
  assert.equal(log.briefing.length + ids.length, 0, 'nada a salvar: os dados do evento já vieram da conversa');
});

await t('Evento no assinante: contou que são vários palestrantes, confirma os temas e cria uma curadoria por tema', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Paulo Lima', email: 'paulo@cliente.com.br', doc: '123', produto: 'completa' },
    roteiro: [{ mensagem: 'Me conta do evento.', widget: { campo: 'relato', tipo: 'texto' } }, { mensagem: 'Tudo certo!', add: { macroTema: '19. LIDERANÇA' }, completo: true }] });
  const curas = []; d.deps.curar = async (c) => { curas.push(c); return { ok: true, id: `c${curas.length}`, sessao: 'SS' }; };
  d.deps.temas = async () => ({ ok: true, temas: ['19. LIDERANÇA', '16. VENDAS', '13. SAÚDE'] });
  const s = novaSessao('5511988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  assert.match(txt(d.enviadas[0]), /vários palestrantes/);
  await processar(s, { tipo: 'texto', texto: 'convenção com 3 palestrantes para os gestores' }, d.deps);
  assert.equal(s.campo, 'temas'); assert.equal(curas.length, 0, 'não monta antes de confirmar os temas');
  await processar(s, { tipo: 'texto', texto: 'sim' }, d.deps);
  assert.deepEqual(curas.map((c) => c.macroTema), ['19. LIDERANÇA', '16. VENDAS', '13. SAÚDE']);
  assert.deepEqual(s.evento.curadorias.map((c) => c.id), ['c1', 'c2', 'c3']);
  assert.equal(s.fase, 'termos');
});

await t('Evento: "Só um palestrante" segue com uma curadoria só', async () => {
  const d = dubles({ pessoa: { fonte: 'ferramenta', nome: 'Paulo Lima', email: 'paulo@cliente.com.br', doc: '123', produto: 'completa' },
    roteiro: [{ mensagem: 'Me conta do evento.', widget: { campo: 'relato', tipo: 'texto' } }, { mensagem: 'Tudo certo!', add: { macroTema: '19. LIDERANÇA' }, completo: true }] });
  const curas = []; d.deps.curar = async (c) => { curas.push(c); return { ok: true, id: 'c1', sessao: 'SS' }; };
  d.deps.temas = async () => ({ ok: true, temas: ['19. LIDERANÇA', '16. VENDAS'] });
  const s = novaSessao('5511988887777');
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'evento com vários palestrantes' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'temas-um' }, d.deps);
  assert.equal(curas.length, 1); assert.equal(s.evento, null); assert.equal(curas[0].macroTema, '19. LIDERANÇA');
});

await t('Feedback (Márcio 22/12): depois dos nomes, o motivo dos que não ficaram vira a refação e volta só com nomes novos', async () => {
  const { d, log, ficarPronto } = dublesMesa([]);
  ficarPronto();
  const refeitas = []; let refeito = false;
  d.deps.refazer = async (id, sessao, manter, ajuste) => { refeitas.push({ id, sessao, manter, ajuste }); refeito = true; return { ok: true }; };
  const base = d.deps.resultado;
  d.deps.resultado = async (...a) => (refeito ? { pronto: true, resultado: { indicacoes: [{ nome: 'Ana A', porque: [] }, { nome: 'Eva E', porque: ['nova'] }, { nome: 'Gil G', porque: ['nova'] }] } } : base(...a));
  const s = aposPrevia({ fase: 'aguardando', conta: { sessao: 'S1' }, aceite: { em: new Date().toISOString() } });
  await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
  assert.match(d.enviadas.find((m) => /Funciona assim/.test(txt(m))).texto, /✕ Não é esse.*motivo/s);
  await processar(s, { tipo: 'botao', id: 'fica' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'nao' }, d.deps);
  await processar(s, { tipo: 'texto', texto: 'não quero' }, d.deps);   // texto também vale como "Não é esse"
  assert.match(ultima(d).texto, /\*Beto B\* e \*Caio C\*/);
  await processar(s, { tipo: 'texto', texto: 'oi' }, d.deps);   // não é motivo: pergunta de novo
  assert.equal(refeitas.length, 0);
  await processar(s, { tipo: 'texto', texto: 'queria alguém mais jovem e com pegada de tecnologia' }, d.deps);
  assert.deepEqual(refeitas[0], { id: 'prev-1', sessao: 'S1', manter: ['Ana A'], ajuste: 'queria alguém mais jovem e com pegada de tecnologia' });
  assert.equal(s.fase, 'aguardando'); assert.match(txt(ultima(d)), /novos nomes com esse ajuste/);
  await processar(s, { tipo: 'interno', acao: 'pendente' }, d.deps);
  assert.match(d.enviadas.at(-2).texto, /Seus novos nomes chegaram! 🎯 São 2/);
  assert.match(ultima(d).texto, /1 de 2 · Eva E/);
  await processar(s, { tipo: 'botao', id: 'fica' }, d.deps);
  await processar(s, { tipo: 'botao', id: 'nao' }, d.deps);   // segunda rodada: não pergunta de novo
  assert.equal(refeitas.length, 1);
  const res = d.enviadas.at(-2);
  assert.equal(res.tipo, 'link'); assert.match(res.texto, /✅ \*Ana A\*\n✅ \*Eva E\*/);
});

await t('Feedback: refação esgotada anota e segue com a seleção', async () => {
  const { d } = dublesMesa([]);
  d.deps.refazer = async () => ({ ok: false, limite: true });
  const s = noFimDaMesa({ mesa: { id: 'prev-1', idx: 3, manter: ['Ana A'], nao: ['Beto B'], lista: [], pedeMotivo: true } });
  await processar(s, { tipo: 'texto', texto: 'muito caro para o nosso público' }, d.deps);
  assert.ok(d.enviadas.some((m) => /já teve a sua nova rodada/.test(txt(m))));
  assert.equal(d.enviadas.at(-2).tipo, 'link'); assert.equal(s.mesa.refeita, true);
});

console.log(process.exitCode ? 'WhatsApp: houve falhas' : `WhatsApp: ${ok} checagens passaram`);
process.exit(process.exitCode || 0);
