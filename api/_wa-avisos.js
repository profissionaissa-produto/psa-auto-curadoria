// ── Etapa 8 do WhatsApp: o palestrante respondeu a agenda -> o cliente recebe no mesmo WhatsApp ──
// Chamado pelo avisarRespostas (api/disponibilidade-aviso.js), o mesmo ponto que manda o e-mail;
// o e-mail continua saindo. Nunca lança.
//   ac:wa:cur:<curadoriaId>  telefone do WhatsApp que montou a curadoria (gravado ao abrir a Mesa)
//   ac:wa:ultima:<fone>      última mensagem do cliente (janela de 24 h da Meta)
// Dentro das 24 h: mensagem livre com o botão "Quero contratar". Fora: só com o modelo aprovado
// (ac:wa:cfg tplResposta, idioma tplIdioma, padrão pt_BR), com 2 variáveis: {{1}} o palestrante e
// {{2}} a resposta; o botão de resposta rápida do modelo leva o payload "qc|<nome>". Sem modelo: só o e-mail.
import { redis } from './_lib.js';
import { cfgWA, saidaMeta, graphEnviarModelo } from './_wa.js';
import { nomeBonito } from './_wa-fluxo.js';

const LINK = (id) => `https://psa-auto-curadoria.vercel.app/ferramenta?id=${id}`;
const resposta = (r) => (r.disponivel === true ? `tem agenda na data do seu evento${r.valor ? `. Valor: ${r.valor}` : ''}`
  : r.disponivel === false ? 'não tem agenda na data do seu evento' : 'respondeu sobre a data do seu evento');

export async function avisarRespostaNoWhats(id, novas) {
  try {
    const r = redis();
    const fone = await r.get(`ac:wa:cur:${id}`);
    if (!fone) return { pulado: 'sem whatsapp' };
    const cfg = await cfgWA();
    if (!cfg.ligado || !cfg.token) return { pulado: 'desligado' };
    const para = (await r.get(`ac:wa:waid:${fone}`)) || fone;
    const naJanela = !!(await r.get(`ac:wa:ultima:${fone}`));
    const saida = saidaMeta(para);
    let enviados = 0;
    for (const n of novas) {
      const disp = n.r.disponivel === true;
      if (naJanela) {
        const texto = `${disp ? 'Boa notícia! ' : ''}${nomeBonito(n.nome)} ${resposta(n.r)}.${n.r.obs ? `\nObs.: ${n.r.obs}` : ''}\n\nA curadoria completa: ${LINK(id)}`;
        if (disp) await saida.enviar({ tipo: 'botoes', texto, botoes: [{ id: `qc|${n.nome}`.slice(0, 256), titulo: 'Quero contratar' }, { id: 'equipe', titulo: 'Falar com a equipe' }] });
        else await saida.enviar({ tipo: 'texto', texto });
        enviados++;
      } else if (cfg.tplResposta) {
        await graphEnviarModelo(para, cfg.tplResposta, cfg.tplIdioma || 'pt_BR', [nomeBonito(n.nome), resposta(n.r)], disp ? `qc|${n.nome}` : '');
        enviados++;
      }
    }
    return { enviados, naJanela };
  } catch (e) {
    console.error('WA_AVISO_RESPOSTA_FALHOU', id, e.message.slice(0, 300));
    return { erro: e.message };
  }
}
