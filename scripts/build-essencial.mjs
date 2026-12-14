// Gera a LP da Auto Curadoria ESSENCIAL (essencial.html) a partir da LP grátis (gratis.html).
// (Renato, 14/12/2026) "ajusta agora a essencial no mesmo formato das outras duas": mesma página e
// mesmo chat do Márcio da grátis, mas já no modo Essencial (só palestrantes com valores até R$ 10 mil).
// Antes era gerada de index.html, com topo e seções próprias.
// A fonte continua sendo uma só: mudou a grátis, roda `npm run embed` e a Essencial acompanha.
//   node scripts/build-essencial.mjs   (roda junto no `npm run embed`)
//
// Texto da Essencial nunca fala "cachê" nem "permuta": só "valores até R$ 10 mil" (Renato, 18/11).
import fs from 'node:fs';

const URL_PAGINA = 'https://psa-auto-curadoria.vercel.app/auto-curadoria-essencial';

let s = fs.readFileSync('gratis.html', 'utf8');

function trocar(de, para, vezes = 1) {
  const n = s.split(de).length - 1;
  if (n !== vezes) throw new Error(`essencial: esperava ${vezes}x "${de.slice(0, 70)}", achei ${n}. A gratis.html mudou?`);
  s = s.split(de).join(para);
}

// ── cabeçalho da página ──
trocar('<title>Auto Curadoria grátis: 5 palestrantes numa conversa | PSA</title>', '<title>Auto Curadoria Essencial | PSA Palestras</title>');
trocar('content="Conte o seu evento ao Márcio, a SuperInteligência de curadoria da PSA, e receba 5 palestrantes com o porquê de cada um. Grátis e sem cadastro para começar."',
  'content="Conte o seu evento ao Márcio, a SuperInteligência de curadoria da PSA, e receba 5 palestrantes com valores até R$ 10 mil, com o porquê de cada um. Grátis e sem cadastro para começar."');
trocar('https://psa-auto-curadoria.vercel.app/auto-curadoria-gratis"', URL_PAGINA + '"', 2);
trocar('content="Uma conversa rápida com o Márcio, a SuperInteligência de curadoria da PSA: 5 nomes para o seu evento, com o porquê de cada um. Grátis."',
  'content="Uma conversa rápida com o Márcio, a SuperInteligência de curadoria da PSA: 5 nomes com valores até R$ 10 mil para o seu evento, com o porquê de cada um. Grátis."');

// ── menu ──
trocar('<span class="nav__prod">Auto Curadoria <b>Grátis</b></span>', '<span class="nav__prod">Auto Curadoria <b>Essencial</b></span>');

// ── topo ──
trocar('<span class="eyebrow">Sem reunião · curadoria grátis em minutos</span>', '<span class="eyebrow">Sem reunião · palestrantes até R$ 10 mil</span>');
trocar('<strong>Você só paga se decidir contratar.</strong>', '<strong>Na Essencial, só palestrantes com valores até R$ 10 mil, e você só paga se decidir contratar.</strong>');
trocar('Escolhidos para o seu público e para o seu orçamento.', 'Escolhidos para o seu público, com valores até R$ 10 mil.');

// ── números ──
trocar('<span class="stat__e">Na curadoria</span><div class="stat__k">5 nomes</div><div class="stat__l">com o porquê de cada um</div>',
  '<span class="stat__e">Valores até</span><div class="stat__k">R$ 10 mil</div><div class="stat__l">por palestrante indicado</div>');

// ── comparativo ──
trocar('<span class="ccard__badge">Mais rápido · grátis</span>', '<span class="ccard__badge">Mais rápido · até R$ 10 mil</span>');
trocar('<div class="ccard__title">Auto Curadoria</div>', '<div class="ccard__title">Auto Curadoria Essencial</div>');
trocar('<span class="row__v">Uma palestra, decisão rápida</span>', '<span class="row__v">Eventos com orçamento enxuto</span>');

// ── dúvidas ──
trocar('<details><summary>Quanto custa?</summary>',
  '<details><summary>Por que só até R$ 10 mil?</summary><p>A Essencial é feita para eventos com orçamento enxuto: o Márcio só indica palestrantes com valores até R$ 10 mil. Se o seu evento pede nomes acima disso, fale com a nossa equipe.</p></details>\n      <details><summary>Quanto custa?</summary>');

// ── chamada final ──
trocar('<p>Conte o evento para o Márcio e receba, com justificativa, 5 palestrantes que a PSA indicaria para você.</p>',
  '<p>Conte o evento para o Márcio e receba, com justificativa, 5 palestrantes com valores até R$ 10 mil que a PSA indicaria para você.</p>');

// ── capa do chat: um botão só, já no modo Essencial ──
trocar(`      + '<div class="inicio__op"><button type="button" class="btn btn--primary" data-produto="gratis">▶ Curadoria Grátis</button><small>Todo o banco da PSA</small></div>'
      + '<div class="inicio__op"><button type="button" class="btn btn--ess" data-produto="essencial">▶ Curadoria Essencial</button><small>Palestrantes até R$ 10 mil</small></div>'
      + '</div><small>As duas sem cadastro para começar</small>';`,
`      + '<div class="inicio__op"><button type="button" class="btn btn--primary" data-produto="essencial">▶ Iniciar curadoria</button><small>Palestrantes até R$ 10 mil</small></div>'
      + '</div><small>Sem cadastro para começar</small>';`);
// sem clique (ex.: retomada), o produto padrão desta página é a Essencial
trocar("var PROD_URL = new URLSearchParams(location.search).get('produto') === 'essencial' ? 'essencial' : '';", "var PROD_URL = 'essencial';");
trocar("window.iniciarCuradoria(d.acProduto === 'essencial' ? 'essencial' : 'gratis');", "window.iniciarCuradoria('essencial');");

fs.writeFileSync('essencial.html', s.replace('<html lang="pt-BR">', '<html lang="pt-BR">\n<!-- GERADO por scripts/build-essencial.mjs a partir de gratis.html. Não editar à mão. -->'));
console.log('essencial.html gerada', s.length, 'bytes');
