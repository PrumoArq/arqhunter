/* ============================================================
   skadi — inteligência do lead (fase 1)
   Nota de oportunidade (0–100 + letra), frase-motivo, gancho da abordagem,
   sequência de WhatsApp (dia 0/3/7), roteiro de ligação e objeções.
   Tudo calculado aqui no navegador, a partir dos dados do Google — sem IA,
   sem custo. Usa os helpers do app.js (notaStr, hasScore) na hora da chamada.
   ============================================================ */

/* ---------- datas (sempre no fuso local, não em UTC) ---------- */
function isoDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
const fmtDia = (iso) => iso ? iso.slice(8, 10) + "/" + iso.slice(5, 7) : "";

/* ---------- telefone ---------- */
function phoneDigits(p) {
  const d = String(p.telefone || p.whatsapp || "").replace(/\D/g, "");
  return d.length > 11 && d.startsWith("55") ? d.slice(2) : d;   // tira o 55 do país
}
// celular brasileiro = DDD + 9 + 8 dígitos (fixo não tem WhatsApp, em geral)
const isMobile = (p) => { const d = phoneDigits(p); return d.length === 11 && d[2] === "9"; };
const phoneKind = (p) => !phoneDigits(p) ? null : (isMobile(p) ? "celular" : "fixo");

/* ---------- nota de oportunidade ----------
   Quanto MAIOR, melhor o lead pra vender um site:
   • precisa de site (0–45): sem site > só link > site lento > site bom
   • reputação/demanda (0–35): nº de avaliações + nota no Google
   • dá pra falar com ele (0–20): celular > fixo > sem telefone            */
function leadScoreParts(p) {
  let site;
  if (!p.site) site = p.siteFraco ? 40 : 45;
  else if (hasScore(p)) site = Math.round((100 - p.siteScore) * 0.45);
  else site = 18;                                   // tem site, ainda não medido

  const aval = p.avaliacoes || 0;
  const volume = Math.min(1, Math.log10(aval + 1) / Math.log10(300)) * 22;   // 300+ avaliações = cheio
  const n = typeof p.notaGoogle === "number" ? p.notaGoogle : null;
  const rating = n == null ? 0 : n >= 4.7 ? 13 : n >= 4.4 ? 10 : n >= 4.0 ? 7 : n >= 3.5 ? 3 : 0;
  const reputacao = Math.round(volume + rating);

  const contato = !phoneDigits(p) ? 0 : (isMobile(p) ? 20 : 12);
  return { site, reputacao, contato, total: Math.max(0, Math.min(100, site + reputacao + contato)) };
}
const leadScore = (p) => leadScoreParts(p).total;
const leadGrade = (s) => s >= 70 ? "A" : s >= 50 ? "B" : "C";
const gradeClass = (g) => g === "A" ? "good" : g === "B" ? "warn" : "bad";

/* posição no ranking: dentro da busca atual (se o lead estiver nela)
   ou dentro dos leads ativos do CRM */
function leadRank(p) {
  let pool = App.prospects.some(x => x.id === p.id) ? App.prospects : null;
  if (!pool) pool = Object.values(App.crm).filter(e => !["fechado", "descartado"].includes(e.stage)).map(e => e.prospect);
  if (!pool.some(x => x.id === p.id)) return null;
  const sorted = [...pool].sort((a, b) => leadScore(b) - leadScore(a));
  return { pos: sorted.findIndex(x => x.id === p.id) + 1, total: sorted.length };
}

/* ---------- frases ---------- */
const notaBr = (p) => notaStr(p) ? notaStr(p).replace(".", ",") : null;

function siteFracoTipo(p) {
  const u = String(p.siteFraco || "").toLowerCase();
  if (/wa\.me|whatsapp/.test(u)) return "um link de WhatsApp";
  if (/instagram/.test(u)) return "o Instagram";
  if (/facebook|fb\./.test(u)) return "o Facebook";
  if (/linktr|bio\.link|beacons|linkme/.test(u)) return "um Linktree";
  return "um link";
}

// frase-motivo curta (card e cabeçalho): "Nota 4,9 e sem site próprio"
function leadMotivo(p) {
  const n = notaBr(p), aval = p.avaliacoes || 0;
  const rep = n ? `Nota ${n}` : (aval ? `${aval} avaliações` : "Poucas avaliações");
  let site;
  if (!p.site) site = p.siteFraco ? `só ${siteFracoTipo(p)} no lugar do site` : "sem site próprio";
  else if (!hasScore(p)) site = "site ainda não medido";
  else if (p.siteScore < 50) site = `site lento (${p.siteScore}/100)`;
  else if (p.siteScore < 70) site = `site fraco (${p.siteScore}/100)`;
  else if (p.siteScore < 90) site = `site ok (${p.siteScore}/100)`;
  else site = `site bom (${p.siteScore}/100)`;
  return `${rep} e ${site}`;
}

// gancho da abordagem: o argumento principal pra puxar a conversa
function leadHook(p) {
  const n = notaBr(p), aval = p.avaliacoes || 0;
  const prova = n ? `tem nota ${n} no Google${aval ? ` com ${aval} avaliações` : ""}` : (aval ? `tem ${aval} avaliações no Google` : "aparece no Google");
  let h;
  if (!p.site && !p.siteFraco) h = `A ${p.nome} ${prova}, mas não tem um site pra mostrar o trabalho a quem pesquisa antes de escolher.`;
  else if (!p.site) h = `A ${p.nome} ${prova}, mas quem procura só encontra ${siteFracoTipo(p)} — nada que mostre os serviços e passe confiança.`;
  else if (!hasScore(p)) h = `A ${p.nome} tem site, mas ainda não medimos. Meça antes de abordar pra ter um número concreto pra mostrar.`;
  else if (p.siteScore < 50) h = `O site da ${p.nome} demora pra abrir no celular (${p.siteScore}/100 no teste do Google) — muita gente desiste antes de carregar.`;
  else if (p.siteScore < 70) h = `O site da ${p.nome} tira ${p.siteScore}/100 no teste do Google no celular — dá pra deixar bem mais rápido e mostrar melhor ${aval ? `as ${aval} avaliações` : "o trabalho"}.`;
  else h = `O site da ${p.nome} já funciona (${p.siteScore}/100). O gancho aqui não é velocidade: é ${aval >= 50 ? `transformar as ${aval} avaliações em prova no site` : "design e conversão (agendamento e WhatsApp direto)"}.`;
  if (p.previewUrl) h += " Já tem uma prévia pronta pra mostrar.";
  return h;
}

// versão curta do gancho, pra caber numa mensagem
function hookCurto(p) {
  const n = notaBr(p);
  if (!p.site && !p.siteFraco) return `a ${p.nome} ${n ? `tem nota ${n} no Google, mas` : ""} não tem site`.replace(/\s+/g, " ");
  if (!p.site) return `a ${p.nome} ${n ? `tem nota ${n} no Google, mas` : ""} só aparece com ${siteFracoTipo(p)}, sem site`.replace(/\s+/g, " ");
  if (hasScore(p) && p.siteScore < 70) return `testei o site da ${p.nome} no celular e ele tirou ${p.siteScore}/100 no teste do Google`;
  return `dei uma olhada no site da ${p.nome} e pensei numa forma de ele trazer mais clientes`;
}

// canal indicado pro 1º contato
function leadCanal(p) {
  const k = phoneKind(p);
  if (k === "celular") return { canal: "WhatsApp", dica: "Tem celular: mande a 1ª mensagem no WhatsApp." };
  if (k === "fixo") return { canal: "Ligação", dica: "Só tem fixo: ligue e peça o WhatsApp do responsável." };
  return { canal: "Instagram / Maps", dica: "Sem telefone: tente o Instagram ou a mensagem pelo Google Maps." };
}

/* ---------- "seu nome" nas mensagens (fica salvo neste navegador) ---------- */
const SENDER_KEY = "skadi.sender";
const getSender = () => (localStorage.getItem(SENDER_KEY) || "").trim();
const setSender = (v) => localStorage.setItem(SENDER_KEY, (v || "").trim());
const senderOr = (fallback = "[seu nome]") => getSender() || fallback;

/* ---------- sequência de WhatsApp ---------- */
function leadSequence(p) {
  const oi = p.nomeDono ? `Oi, ${p.nomeDono}, tudo bem?` : "Oi, tudo bem?";
  const eu = `Aqui é ${senderOr()}.`;
  const gancho = hookCurto(p);
  const d3 = !p.site
    ? `Quem acha a ${p.nome} no Google e quer saber mais não tem um site pra ver. Montei uma prévia de como ficaria — posso te mandar?`
    : (hasScore(p) && p.siteScore < 70
        ? `Fiz uma versão do site da ${p.nome} que abre rápido no celular, com as mesmas fotos e textos de vocês. Posso te mandar pra comparar?`
        : `Pensei numa versão do site da ${p.nome} que mostra melhor ${p.avaliacoes ? `as ${p.avaliacoes} avaliações` : "o trabalho de vocês"} e leva direto pro WhatsApp. Posso te mandar?`);
  return [
    { id: "d0", dia: 0, titulo: "Primeira mensagem", objetivo: 'Conseguir um "pode mandar".',
      texto: `${oi} ${eu} ${gancho.charAt(0).toUpperCase() + gancho.slice(1)}. Posso te mostrar uma ideia?` },
    { id: "d3", dia: 3, titulo: "Follow-up", objetivo: "Ângulo novo, sem repetir a primeira.",
      texto: d3 },
    { id: "d7", dia: 7, titulo: "Encerramento", objetivo: "Fechar o ciclo sem queimar a porta.",
      texto: `${p.nomeDono ? `Oi, ${p.nomeDono}!` : "Oi!"} Última mensagem pra não ficar chato 🙂 Se um dia quiser ver a prévia do site da ${p.nome}, é só me chamar por aqui. Abraço!` }
  ];
}

// respostas pra quando o lead responder
function leadReplies(p) {
  const link = p.previewUrl || "[link da prévia]";
  const oi = p.nomeDono ? `${p.nomeDono}, ` : "";
  return [
    { id: "respondeu", titulo: "Respondeu (pode mandar)",
      texto: `Show! Aqui está a prévia: ${link}\nFiz com as informações e fotos que já estão no Google de vocês. Me conta o que achou?` },
    { id: "reuniao", titulo: "Apresentação marcada",
      texto: `Combinado, ${oi}te mostro tudo [dia] às [hora]. Vou levar a prévia do site e o diagnóstico do Google de vocês. Até lá!` },
    { id: "proposta", titulo: "Proposta enviada",
      texto: `Oi${p.nomeDono ? `, ${p.nomeDono}` : ""}! Conseguiu olhar a proposta? Se tiver qualquer dúvida, te explico em 5 minutinhos por aqui ou por ligação.` }
  ];
}

/* ---------- roteiro de ligação ---------- */
function leadCallScript(p) {
  const eu = senderOr();
  const quem = p.nomeDono || "o responsável (dono ou gerente)";
  const k = phoneKind(p);
  const alertas = [];
  if (!k) alertas.push("Sem telefone no Google — tente o Instagram ou a mensagem do Maps.");
  if (k === "fixo") alertas.push("Só tem fixo: peça o WhatsApp do responsável durante a ligação.");
  if (!p.nomeDono) alertas.push("Não sabemos o nome do dono: pergunte na recepção e anote em “Quem decide”.");
  if (p.site && !hasScore(p)) alertas.push("Site ainda não medido: meça antes de ligar pra ter um número pra citar.");
  if ((p.avaliacoes || 0) < 10) alertas.push("Poucas avaliações no Google: não use o argumento de reputação.");
  if (!p.previewUrl) alertas.push("Ainda não tem prévia do site: gere antes, ou ofereça mandar depois.");

  const descoberta = [
    "Hoje, de onde vem a maioria dos clientes de vocês?",
    `Quando alguém pesquisa “${(p.categoria || "o serviço").toLowerCase()}${p.cidade ? " em " + p.cidade.split(/[—-]/)[0].trim() : ""}”, o que encontra de vocês?`,
    p.site ? "Quem cuida do site hoje? Vocês conseguem mudar sozinhos?" : "Já pensaram em ter um site? O que travou até agora?",
    "Vocês sabem quantos clientes chegam pelo Google por mês?"
  ];

  return {
    antes: {
      numero: p.telefone || "sem telefone",
      tipo: k ? (k === "celular" ? "Celular" : "Fixo") : "",
      quem,
      objetivo: k === "fixo"
        ? 'Sair da ligação com o "pode mandar" da prévia e o WhatsApp do responsável.'
        : "Sair da ligação com um horário marcado (15 min) pra mostrar a prévia.",
      alertas
    },
    etapas: [
      { id: "recepcao", titulo: "Recepção",
        texto: `“Bom dia! Aqui é ${eu}. Queria falar com ${p.nomeDono || "o responsável pela " + p.nome} — é sobre a presença de vocês no Google, coisa rápida.”\nSe perguntarem do que se trata: “Montei uma ideia de site pra ${p.nome} e queria mostrar pra quem decide. Com quem eu falo?”` },
      { id: "abertura", titulo: "Abertura",
        texto: `“Oi${p.nomeDono ? ", " + p.nomeDono : ""}, tudo bem? Aqui é ${eu}. Vou ser rápido: ${hookCurto(p)}. Tem 2 minutinhos?”` },
      { id: "descoberta", titulo: "Descoberta",
        texto: descoberta.map(q => "• " + q).join("\n") },
      { id: "previa", titulo: "Prévia",
        texto: `“Pra não ficar só na conversa: ${p.previewUrl ? "eu já montei" : "eu monto"} uma prévia de como ficaria o site da ${p.nome}, com as fotos e as avaliações de vocês. Posso te mandar no WhatsApp pra você ver com calma?”` },
      { id: "proximo", titulo: "Próximo passo",
        texto: `“Fechado. Qual o melhor WhatsApp pra eu te mandar? Te mando a prévia agora e a gente marca 15 minutos [dia] pra eu te mostrar o que dá pra fazer.”\nDepois: marque a data em “Próximo contato”.` },
      { id: "semresposta", titulo: "Sem resposta",
        texto: `Não deixe recado longo. Mande no WhatsApp ou no Instagram: “Oi! Tentei te ligar agora — é sobre uma prévia de site que montei pra ${p.nome}. Posso te mandar?”\nE marque nova tentativa pra daqui 2 dias.` }
    ]
  };
}

/* ---------- objeções comuns ---------- */
function leadObjections(p) {
  const cidade = p.cidade ? p.cidade.split(/[—-]/)[0].trim() : "na sua cidade";
  const cat = (p.categoria || "o seu serviço").toLowerCase();
  return [
    { q: "Já tenho site",
      a: `Ótimo, assim fica mais fácil. ${hasScore(p) ? `Testei ele no celular e tirou ${p.siteScore}/100 no teste do Google.` : "Dá pra deixar ele mais rápido e mais bonito."} A prévia usa o mesmo conteúdo de vocês — vale comparar lado a lado.` },
    { q: "Agora não tenho dinheiro / tá caro",
      a: "Entendo. A prévia não custa nada e fica no ar uns dias pra você avaliar. Se fizer sentido, a gente acha um formato que caiba — dá pra começar só com a página principal." },
    { q: "Meu sobrinho / um conhecido faz",
      a: "Perfeito, pode até mostrar pra ele. A diferença é que esta já está pronta e testada no Google. Se preferir seguir com ele, a prévia serve de referência." },
    { q: "Só uso Instagram, não preciso de site",
      a: `O Instagram é ótimo pra quem já te segue. O site é pra quem ainda não te conhece e pesquisa “${cat} em ${cidade}” no Google — é ali que o cliente novo decide.` },
    { q: "Me manda por e-mail / vou pensar",
      a: "Claro! Te mando agora no WhatsApp, que abre mais fácil no celular. Posso te chamar [dia] pra saber o que achou?" },
    { q: "Não tenho tempo pra isso",
      a: "Por isso já trouxe pronto: você não precisa fazer nada, só olhar a prévia. Leva 1 minuto." }
  ];
}

/* ---------- agenda ---------- */
const isActiveStage = (st) => !["fechado", "descartado"].includes(st);
function isDueToday(entry) {
  const d = entry && entry.prospect && entry.prospect.proximoContato;
  return !!d && isActiveStage(entry.stage) && d <= isoDate(0);
}

const DESCARTE_MOTIVOS = ["Sem interesse", "Já tem fornecedor", "Dados errados / fechou", "Outro motivo"];
