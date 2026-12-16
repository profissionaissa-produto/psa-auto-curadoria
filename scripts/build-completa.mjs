// Gera a LP da Auto Curadoria COMPLETA (completa.html) a partir da LP grátis (gratis.html).
// (Renato, 14/12/2026) "deixa o formato da gratuita como padrão e na pago vai apresentar só o
// produto pago": mesma página, mesmo chat do Márcio, mas o texto fala só da assinatura
// (preço, Oráculo PSA, Palestras gratuitas). Grátis e Essencial não aparecem aqui.
// A fonte continua sendo uma só: mudou a grátis, roda `npm run embed` e a Completa acompanha.
//   node scripts/build-completa.mjs   (roda junto no `npm run embed`)
import fs from 'node:fs';

// Preço e checkout. O plano mensal ainda usa o checkout do anual (não existe link próprio dele):
// quando existir, troque CHECKOUT_MENSAL aqui e rode `npm run embed`.
const CHECKOUT_ANUAL = 'https://checkout.profissionaissa.com.br/curadoria/checkout/4fbc7e0d-c39c-4241-9334-ef62c2326b55';
const CHECKOUT_MENSAL = CHECKOUT_ANUAL;
const URL_PAGINA = 'https://psa-auto-curadoria.vercel.app/auto-curadoria';

let s = fs.readFileSync('gratis.html', 'utf8');

function trocar(de, para, vezes = 1) {
  const n = s.split(de).length - 1;
  if (n !== vezes) throw new Error(`completa: esperava ${vezes}x "${de.slice(0, 70)}", achei ${n}. A gratis.html mudou?`);
  s = s.split(de).join(para);
}

const CHK = '<span class="row__ic"><svg class="chk" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg></span>';
const linha = (lbl, v) => `<li class="row">${CHK}<span><span class="row__lbl">${lbl}</span><span class="row__v">${v}</span></span></li>`;

// ── cabeçalho da página (título, descrição, links) ──
trocar('<title>Auto Curadoria grátis: 5 palestrantes numa conversa | PSA</title>', '<title>Auto Curadoria | PSA Palestras</title>');
trocar('content="Conte o seu evento ao Márcio, a SuperInteligência de curadoria da PSA, e receba 5 palestrantes com o porquê de cada um. Grátis e sem cadastro para começar."',
  'content="Assinatura da Auto Curadoria da PSA: curadorias ilimitadas com o Márcio, a SuperInteligência de curadoria da PSA, mais o Oráculo PSA e as Palestras gratuitas."');
trocar('https://psa-auto-curadoria.vercel.app/auto-curadoria-gratis"', URL_PAGINA + '"', 2);
trocar('content="Uma conversa rápida com o Márcio, a SuperInteligência de curadoria da PSA: 5 nomes para o seu evento, com o porquê de cada um. Grátis."',
  'content="Curadorias ilimitadas numa conversa com o Márcio, a SuperInteligência de curadoria da PSA, mais o Oráculo PSA e as Palestras gratuitas."');

// ── menu ──
// (Renato, 16/12/2026) o topo da Completa mostra só "Auto Curadoria", sem o nome do plano
trocar('<span class="nav__prod">Auto Curadoria <b>Grátis</b></span>', '<span class="nav__prod">Auto Curadoria</span>');
trocar('      <a href="#logistica">Logística</a>\n', '      <a href="#exclusivo">Só na Completa</a>\n      <a href="#planos">Planos</a>\n');

// ── topo ──
trocar('<span class="eyebrow">Sem reunião · curadoria grátis em minutos</span>', '<span class="eyebrow">Assinatura · curadorias ilimitadas</span>');
trocar('<strong>Você só paga se decidir contratar.</strong>', '<strong>Na assinatura, você monta quantas curadorias quiser e ainda tem o Oráculo PSA e as Palestras gratuitas.</strong>');
trocar('<a class="btn btn--primary so-mob-btn" href="#conversa" data-foca-chat>Conversar com o Márcio →</a>',
  '<a class="btn btn--primary so-mob-btn" href="#conversa" data-foca-chat>Conversar com o Márcio →</a>\n        <a class="btn btn--primary" href="#planos">Ver planos →</a>');

// ── números ──
trocar('<span class="stat__e">Na curadoria</span><div class="stat__k">5 nomes</div><div class="stat__l">com o porquê de cada um</div>',
  '<span class="stat__e">Na assinatura</span><div class="stat__k">Ilimitadas</div><div class="stat__l">curadorias, com o porquê de cada nome</div>');

// ── só na Completa (entra depois do Como funciona) ──
const EXCLUSIVO = `
<section class="sec" id="exclusivo">
  <div class="wrap">
    <div class="sechead"><span class="eyebrow">Só na Completa</span><h2>Mais do que uma curadoria.</h2><p class="lead">A assinatura junta a curadoria do Márcio a duas ferramentas que só quem assina tem.</p></div>
    <div class="grid3">
      <div class="card card--hi"><span class="card__k">Sem limite</span><h3>Curadorias ilimitadas</h3><p>Monte uma curadoria para cada evento, cada área ou cada cliente, quantas vezes precisar.</p></div>
      <div class="card"><span class="card__k">Oráculo PSA</span><h3>Consulte qualquer palestrante</h3><p>Veja a faixa de valor e onde ele já palestrou antes de pedir orçamento.</p></div>
      <div class="card"><span class="card__k">Palestras gratuitas</span><h3>Publique a sua demanda</h3><p>Receba candidaturas de palestrantes que topam palestrar sem custo.</p></div>
    </div>
  </div>
</section>
`;
trocar('\n<section class="sec sec--laranja">', EXCLUSIVO + '\n<section class="sec sec--laranja">');

// ── Contratação Protegida ──
trocar('<div><b>R$ 0</b><span>Para montar a curadoria e consultar a agenda</span></div>',
  '<div><b>ILIMITADAS</b><span>Curadorias e consultas de agenda, sem custo por pedido</span></div>');

// ── comparativo ──
trocar('<span class="ccard__badge">Mais rápido · grátis</span>', '<span class="ccard__badge">Mais rápido · assinatura</span>');
trocar('<div class="ccard__title">Auto Curadoria</div>', '<div class="ccard__title">Auto Curadoria Completa</div>');
trocar('<p class="ccard__tag">Uma conversa com o Márcio, versão SuperInteligência, e os nomes em poucos minutos.</p>',
  '<p class="ccard__tag">Conversas com o Márcio, versão SuperInteligência, e os nomes em poucos minutos, quantas vezes precisar.</p>');
trocar('<span class="row__v">Uma palestra, decisão rápida</span>', '<span class="row__v">Quem contrata palestra com frequência</span>');
trocar('<a class="btn btn--primary" href="#conversa" data-foca-chat>Começar agora →</a>', '<a class="btn btn--primary" href="#planos">Ver planos →</a>');

// ── planos (entra antes das dúvidas) ──
const PLANOS = `
<section class="sec" id="planos">
  <div class="wrap">
    <div class="sechead"><span class="eyebrow">Investimento</span><h2>Curadorias ilimitadas,<br>numa assinatura só.</h2><p class="lead">O cachê do palestrante não está incluso: ele vem à parte, na proposta de cada indicação.</p></div>
    <div class="ccards">
      <div class="ccard">
        <span class="ccard__k">Mensal · sem fidelidade</span>
        <div class="ccard__title">R$ 1.150<small style="font-size:.5em;font-weight:400"> /mês</small></div>
        <p class="ccard__tag">Cobrança mensal, cancele quando quiser.</p>
        <ul class="rows">${linha('Curadorias', 'Até 50 por mês')}${linha('Oráculo PSA', 'Incluso')}${linha('Palestras gratuitas', 'Incluso')}${linha('Agenda e orçamento', 'Conduzidos pelo time PSA')}</ul>
        <a class="btn btn--ghost" href="${CHECKOUT_MENSAL}">Assinar o mensal →</a>
      </div>
      <div class="ccard ccard--auto">
        <span class="ccard__badge">Melhor valor</span>
        <span class="ccard__k">Anual</span>
        <div class="ccard__title">R$ 996<small style="font-size:.5em;font-weight:400"> /mês</small></div>
        <p class="ccard__tag">R$ 11.952 por ano, cobrança recorrente.</p>
        <ul class="rows">${linha('Curadorias', 'Ilimitadas')}${linha('Oráculo PSA', 'Incluso')}${linha('Palestras gratuitas', 'Incluso')}${linha('Agenda e orçamento', 'Conduzidos pelo time PSA')}</ul>
        <a class="btn btn--primary" href="${CHECKOUT_ANUAL}">Assinar o anual →</a>
      </div>
    </div>
  </div>
</section>
`;
trocar('\n<section class="sec sec--bone" id="duvidas">', PLANOS + '\n<section class="sec sec--bone" id="duvidas">');

// ── dúvidas ──
trocar('<details><summary>Preciso criar conta para começar?</summary><p>Não. Você conversa com o Márcio direto aqui. Pedimos o e-mail da empresa e o WhatsApp só no fim, para liberar os nomes e guardar a sua curadoria. A curadoria grátis vale uma vez por empresa.</p></details>',
  '<details><summary>Como funciona a assinatura?</summary><p>São dois planos: mensal (R$ 1.150/mês, sem fidelidade, até 50 curadorias por mês) ou anual (R$ 996/mês, R$ 11.952/ano, curadorias ilimitadas). Os dois incluem o Oráculo PSA e as Palestras gratuitas.</p></details>');
trocar('<details><summary>Quanto custa?</summary><p>Montar a curadoria e consultar a agenda é grátis. Se contratar, você paga o investimento total do palestrante. No presencial, a viagem dele é à parte quando não está inclusa, e a PSA pode organizar.</p></details>',
  '<details><summary>O cachê do palestrante está incluso?</summary><p>Não. A assinatura cobre as curadorias e as ferramentas. Se contratar, você paga o investimento total do palestrante, que vem na proposta de cada indicação. No presencial, a viagem dele é à parte quando não está inclusa, e a PSA pode organizar.</p></details>');

// ── chamada final ──
trocar('<span class="eyebrow" style="color:var(--psa-yellow)">Comece agora</span>', '<span class="eyebrow" style="color:var(--psa-yellow)">Assine agora</span>');
trocar('<p>Conte o evento para o Márcio e receba, com justificativa, 5 palestrantes que a PSA indicaria para você.</p>',
  '<p>Curadorias ilimitadas com o Márcio, mais o Oráculo PSA e as Palestras gratuitas, numa assinatura só.</p>');
trocar('<a class="btn btn--primary" href="#conversa" data-foca-chat>Montar minha curadoria grátis →</a>', '<a class="btn btn--primary" href="#planos">Ver planos →</a>');

// ── capa do chat: um botão só (sem a escolha Grátis/Essencial) ──
trocar(`      + '<div class="inicio__op"><button type="button" class="btn btn--primary" data-produto="gratis">▶ Curadoria Grátis</button><small>Todo o banco da PSA</small></div>'
      + '<div class="inicio__op"><button type="button" class="btn btn--ess" data-produto="essencial">▶ Curadoria Essencial</button><small>Palestrantes até R$ 10 mil</small></div>'
      + '</div><small>As duas sem cadastro para começar</small>';`,
`      + '<div class="inicio__op"><button type="button" class="btn btn--primary" data-produto="gratis">▶ Iniciar curadoria</button><small>Todo o banco da PSA</small></div>'
      + '</div>';`);

// rastro: a Completa se identifica como lp=completa
s = s.replace('// ── rastro (mesmo da LP da Essencial, com lp=gratis) ──', '// ── rastro (gerado de gratis.html; esta é a LP da Completa) ──');

fs.writeFileSync('completa.html', s.replace('<html lang="pt-BR">', '<html lang="pt-BR">\n<!-- GERADO por scripts/build-completa.mjs a partir de gratis.html. Não editar à mão. -->'));
console.log('completa.html gerada', s.length, 'bytes');
