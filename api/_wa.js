// ============================================================
// skadi — núcleo da PROSPECÇÃO AUTOMÁTICA POR WHATSAPP
// ------------------------------------------------------------
// Usado por: api/wa-run.js (disparo diário), api/wa-hook.js (respostas),
// api/wa.js (janela do WhatsApp no skadi) e api/mcp.js (mudar_etapa).
// Arquivo com "_" na frente: a Vercel NÃO cria uma rota pra ele.
//
// Variáveis de ambiente (Vercel → Settings → Environment Variables):
//   UAZAPI_URL      → Server URL da uazapi (ex.: https://seuservidor.uazapi.com)
//   UAZAPI_TOKEN    → token da INSTÂNCIA (não o admintoken)
//   ROIDATA_API_KEY → chave da API do RoiData
//   CRON_SECRET     → "chave do robô" que aparece na janela do WhatsApp no skadi
//                     (a Vercel também usa ela pra autorizar o disparo diário)
// Já existentes: SUPABASE_URL, SUPABASE_ANON_KEY.
// ============================================================

export const SUPABASE_URL = process.env.SUPABASE_URL || "https://vnevuzixflwqbviykijb.supabase.co";
export const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable_MzLzZWbxOy4bCcC7abDkJQ_xB3jiPAV";
export const PUBLIC_URL = process.env.SKADI_PUBLIC_URL || "https://arqhunter.vercel.app";
const ROIDATA_URL = "https://roidata.com.br/api/public/leads";

export const LABELS = { prospect: "prospectados skadi", done: "finalizados skadi" };

// etapa do skadi → etapa do funil do RoiData
export const ROI_STAGE = {
  abordado: "Primeiro Contato",
  followup: "Primeiro Contato",
  conversa: "Proposta Enviada",       // respondeu → Proposta Enviada (pedido dele em 15/dez; antes ia pra Em Negociação)
  fechado: "Fechado / Ganho",
  descartado: "Perdido"
};

export const env = () => ({
  uazUrl: (process.env.UAZAPI_URL || "").trim().replace(/\/+$/, ""),
  uazToken: (process.env.UAZAPI_TOKEN || "").trim(),
  roiKey: (process.env.ROIDATA_API_KEY || "").trim(),
  runKey: (process.env.CRON_SECRET || "").trim()
});
export function missingEnv() {
  const e = env(), m = [];
  if (!e.uazUrl) m.push("UAZAPI_URL");
  if (!e.uazToken) m.push("UAZAPI_TOKEN");
  if (!e.roiKey) m.push("ROIDATA_API_KEY");
  if (!e.runKey) m.push("CRON_SECRET");
  return m;
}

/* ---------- Supabase (funções do supabase/whatsapp.sql) ---------- */
export async function rpc(fn, args, jwt) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${jwt || SUPABASE_ANON}`, "Content-Type": "application/json" },
    body: JSON.stringify(args || {})
  });
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) {
    const msg = (d && (d.message || d.hint)) || t || `HTTP ${r.status}`;
    if (/wa_plan|wa_config|does not exist|schema cache/i.test(msg) && !/inválida/.test(msg)) throw new Error("Falta rodar o supabase/whatsapp.sql no Supabase.");
    throw new Error(msg);
  }
  return d;
}
// leitura/escrita com o login do usuário (respeita o RLS)
export async function rest(path, jwt, init = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${jwt}`, "Content-Type": "application/json", ...(init.headers || {}) }
  });
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error((d && d.message) || `HTTP ${r.status}`);
  return d;
}
export async function userFromJwt(jwt) {
  if (!jwt) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${jwt}` } });
  if (!r.ok) return null;
  return r.json();
}

/* ---------- uazapi ---------- */
export async function uaz(method, path, body) {
  const { uazUrl, uazToken } = env();
  if (!uazUrl || !uazToken) throw new Error("uazapi não configurada (UAZAPI_URL / UAZAPI_TOKEN).");
  const r = await fetch(uazUrl + path, {
    method,
    headers: { token: uazToken, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(path === "/sender/advanced" || path === "/send/media" ? 30000 : path === "/chat/labels" ? 8000 : 15000)   // não deixa uma chamada travar a rodada
  });
  const t = await r.text();
  let d; try { d = t ? JSON.parse(t) : null; } catch { d = t; }
  if (!r.ok) throw new Error(`uazapi ${path}: ${(d && (d.error || d.message)) || r.status}`);
  return d;
}
export async function waStatus() {
  const s = await uaz("GET", "/instance/status");
  const connected = !!((s && s.status && s.status.connected) || (s && s.instance && s.instance.status === "connected"));
  return { connected, profile: (s && s.instance && (s.instance.profileName || s.instance.name)) || "", raw: s };
}
export async function waLimits() {
  try {
    const l = await uaz("GET", "/instance/wa_messages_limits");
    return { canNew: l && l.can_send_new_messages !== false, msg: (l && (l.provider_message_ptbr || l.message_ptbr)) || "" };
  } catch (e) { return { canNew: true, msg: "" }; }   // se a consulta falhar, não trava o disparo
}
export async function sendText(number, text) {
  return uaz("POST", "/send/text", { number, text, delay: 1500, readchat: true });
}
let labelCache = null;
export async function labelIds() {
  if (labelCache) return labelCache;
  const list = await uaz("GET", "/labels").catch(() => []);
  const find = (name) => {
    const l = (Array.isArray(list) ? list : []).find(x => String(x.name || "").trim().toLowerCase() === name);
    return l ? String(l.labelid || l.id) : null;
  };
  labelCache = { prospect: find(LABELS.prospect), done: find(LABELS.done) };
  return labelCache;
}
export async function setLabel(number, addKey, removeKey) {
  const ids = await labelIds();
  const done = [];
  if (removeKey && ids[removeKey]) {
    await uaz("POST", "/chat/labels", { number, remove_labelid: ids[removeKey] }).catch(() => null);
  }
  if (addKey && ids[addKey]) {
    await uaz("POST", "/chat/labels", { number, add_labelid: ids[addKey] });
    done.push(addKey);
  }
  return done;
}

/* ---------- RoiData ---------- */
export async function roi(method, path, body) {
  const { roiKey } = env();
  if (!roiKey) throw new Error("ROIDATA_API_KEY não configurada.");
  const r = await fetch(ROIDATA_URL + path, {
    method,
    headers: { "Content-Type": "application/json", "x-api-key": roiKey },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`RoiData ${r.status}: ${d.error || ""}`);
  return d;
}
// cadastra (sem duplicar por telefone): só nome, telefone, cidade (+ valor, se definido)
export async function roiCreate(p, phone, value) {
  const body = { name: p.nome, phone, city: p.cidade || undefined, stage: ROI_STAGE.abordado, source: "skadi" };
  if (value != null && value !== "" && Number(value) > 0) body.value = Number(value);
  return roi("POST", "", body);
}
export async function roiStage(roidataId, stage, phone) {
  const target = ROI_STAGE[stage];
  if (!target) return null;
  if (roidataId) return roi("PATCH", `/${encodeURIComponent(roidataId)}`, { stage: target });
  if (phone) return roi("PATCH", `/by-phone/${encodeURIComponent(phone)}`, { stage: target });
  return null;
}

/* ---------- etapa mudou no skadi → RoiData + etiquetas ---------- */
export async function syncStage({ stage, roidata_id, jid, phone }) {
  const out = {};
  if (!jid && !phone) return out;                       // lead que o robô nunca abordou: não mexe
  try { if (ROI_STAGE[stage]) out.roidata = !!(await roiStage(roidata_id, stage, phone)); } catch (e) { out.roidataErr = e.message; }
  if (stage === "fechado") {
    try { out.labels = await setLabel(jid || phone, "done", "prospect"); } catch (e) { out.labelErr = e.message; }
  }
  return out;
}

/* ---------- telefone ---------- */
export function waPhone(p) {
  let d = String((p && (p.whatsapp || p.telefone)) || "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("0")) d = d.replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  if (!(d.startsWith("55") && (d.length === 12 || d.length === 13))) return null;
  return d;
}

/* ---------- textos (os mesmos da aba WhatsApp do skadi: assets/js/lead.js) ---------- */
const hasScore = (p) => typeof p.siteScore === "number";
const notaBr = (p) => typeof p.notaGoogle === "number" ? p.notaGoogle.toFixed(1).replace(".", ",") : null;
function siteFracoTipo(p) {
  const u = String(p.siteFraco || "").toLowerCase();
  if (/wa\.me|whatsapp/.test(u)) return "um link de WhatsApp";
  if (/instagram/.test(u)) return "o Instagram";
  if (/facebook|fb\./.test(u)) return "o Facebook";
  if (/linktr|bio\.link|beacons|linkme/.test(u)) return "um Linktree";
  return "um link";
}
// {gancho}: o motivo do contato, escrito pra caber depois de "Vi que…"
function gancho(p) {
  const n = notaBr(p);
  const nota = n ? `tem nota ${n} no Google, mas ` : "";
  if (!p.site && !p.siteFraco) return `a ${p.nome} ${nota}não tem site`;
  if (!p.site) return `a ${p.nome} ${nota}só aparece com ${siteFracoTipo(p)}, sem site próprio`;
  if (hasScore(p) && p.siteScore < 70) return `o site da ${p.nome} tirou ${p.siteScore}/100 no teste de velocidade do Google no celular`;
  return `o site da ${p.nome} tem espaço pra trazer mais clientes`;
}

/* ---------- fluxo de mensagens editável ----------
   Você escreve na janela do WhatsApp do skadi.
     • linha em branco  → mensagem separada (na sequência pós-resposta, cada
                          parágrafo sai como um balão, com "digitando…" antes)
     • linha com ---    → outra versão; o robô sorteia uma por lead
   Variáveis:
     {contato}  → nome do dono, se o Google tiver; senão o nome do negócio
     {saudacao} → "Oi, Ana, tudo bem?" (ou "Oi, tudo bem?")
     {nome} negócio · {dono} · {cidade} · {meu_nome} seu nome
     {elogio}     → "Vi que vocês têm nota 4,8 com 120 avaliações, parabéns pelo trabalho 👏"
     {sobre_site} → o problema do site, montado com os dados do Google
     {proposta}   → "decidi montar uma versão de como o site de vocês poderia ficar"
                    (ou "…versão melhorada do site atual de vocês", se já tiver site)
     {gancho}     → versão curta pra usar depois de "Vi que…"                       */
export const DEFAULT_MSGS = {
  d0: "Oi, {contato}! Tudo bem?\n---\nOi, {contato}, tudo bem?\n---\nOlá, {contato}! Tudo certo por aí?",
  pitch: "Tudo ótimo por aqui também, que bom! 😊\n\nEncontrei a {nome} pesquisando no Google. {elogio}\n\n{sobre_site}\n\nSou {meu_nome}, trabalho com criação de sites e {proposta}.\n\nPosso te mandar pra você dar uma olhada?\n---\nQue bom! Por aqui tudo certo também 🙂\n\nEu encontrei a {nome} pesquisando no Google. {elogio}\n\n{sobre_site}\n\nSou {meu_nome}, trabalho com criação de sites e {proposta}.\n\nPosso te mandar pra você ver como ficou?",
  d3: "Oi, {contato}! Conseguiu ver minha mensagem? 🙂\n---\nOi de novo, {contato}! Tudo bem?",
  d7: "Oi, {contato}! Vou parar de te chamar por aqui pra não incomodar. Eu tinha uma ideia pro site da {nome}: se um dia quiser ver, é só me chamar. Abraço!"
};

function elogio(p) {
  const n = notaBr(p), a = p.avaliacoes || 0;
  if (n && a) return `Vi que vocês têm nota ${n} com ${a} avaliações, parabéns pelo trabalho 👏`;
  if (a) return `Vi as ${a} avaliações de vocês, parabéns pelo trabalho 👏`;
  if (n) return `Vi que vocês têm nota ${n}, parabéns pelo trabalho 👏`;
  return "";
}
// {proposta}: o que você fez, pra usar depois de "trabalho com criação de sites e…"
function proposta(p) {
  if (!p.site && !p.siteFraco) return "decidi montar uma versão de como o site de vocês poderia ficar";
  if (!p.site) return "decidi montar uma versão de como seria um site próprio de vocês";
  if (hasScore(p) && p.siteScore < 70) return "decidi montar uma versão melhorada do site atual de vocês, bem mais rápida no celular";
  return "decidi montar uma versão melhorada do site atual de vocês";
}
function sobreSite(p) {
  if (!p.site && !p.siteFraco) return "Mas reparei que vocês ainda não têm um site pra mostrar esse trabalho pra quem pesquisa.";
  if (!p.site) return `Mas quem procura vocês só encontra ${siteFracoTipo(p)}, sem um site próprio.`;
  if (hasScore(p) && p.siteScore < 70) return `Mas o site de vocês demora pra abrir no celular: tirou ${p.siteScore}/100 no teste de velocidade do Google.`;
  return "Dei uma olhada no site de vocês e vi que dá pra ele trazer bem mais clientes.";
}
const versionsOf = (tpl) => String(tpl || "").replace(/\r/g, "").split(/\n\s*-{3,}\s*\n/).map(v => v.trim()).filter(Boolean);
function fillOne(v, p, senderName) {
  const dono = (p.nomeDono || "").trim();
  const vars = {
    contato: dono || p.nome || "", saudacao: dono ? `Oi, ${dono}, tudo bem?` : "Oi, tudo bem?",
    nome: p.nome || "", dono, cidade: p.cidade || "", meu_nome: (senderName || "").trim(),
    gancho: gancho(p), elogio: elogio(p), sobre_site: sobreSite(p), proposta: proposta(p)
  };
  let t = v.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  t = t.split("\n").map(l => l.replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").replace(/,([.!?])/g, "$1").trim()).join("\n");
  t = t.replace(/\n{3,}/g, "\n\n");
  // primeira letra de cada frase em maiúscula (o {gancho} começa em minúscula)
  t = t.replace(/(^|[.!?]\s+|\n\s*)([a-zà-ú])/g, (m, a, c) => a + c.toUpperCase());
  return t.trim();
}
// texto pronto (uma versão sorteada); parágrafos ficam na mesma mensagem
export function fillTemplate(tpl, p, senderName) {
  const vs = versionsOf(tpl);
  if (!vs.length) return "";
  return fillOne(vs[Math.floor(Math.random() * vs.length)], p, senderName);
}
// sequência pós-resposta: cada parágrafo vira um balão separado
export function bubblesFor(tpl, p, senderName) {
  return fillTemplate(tpl, p, senderName).split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
}
export function messageFor(p, step, cfg) {
  const c = cfg || {};
  const custom = (c[`msg_${step}`] || "").trim();
  return fillTemplate(custom || DEFAULT_MSGS[step], p, c.sender_name);
}
// manda os balões UM POR VEZ, na ordem: cada envio só volta depois que a mensagem
// saiu (sem "async"), com "digitando…" proporcional ao tamanho. Antes ia tudo pra
// fila ao mesmo tempo e o balão com a espera maior chegava por último.
export async function sendBubbles(to, bubbles) {
  let first = true;
  for (const b of bubbles) {
    const typing = Math.max(1800, Math.min(5000, b.length * 30)) + (first ? 2500 : 0);   // 1º: tempo de "ler" a resposta
    await uaz("POST", "/send/text", { number: to, text: b, delay: typing, readchat: first });
    first = false;
  }
}

/* ---------- "sim, quero ver" ----------
   Depois da sequência, a resposta é um sim pra prévia? (sem IA: palavras-chave).
   Na dúvida, NÃO marca — aí segue como hoje: você vê a conversa e decide. */
export function wantsPreview(text) {
  const t = " " + String(text || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim() + " ";
  if (t.length > 200) return false;                                   // textão: melhor você ler
  const POS = /(^|\W)(sim|ss+|claro|pode|podes|manda|mande|envia|envie|quero|queria|gostaria|adoraria|bora|vamos|ok|okay|blz|beleza|show|top|perfeito|otimo|massa|legal|com certeza|por favor|pf|pfv|pode ser|fechou|demorou|opa|uhum|aham)(\W|$)|👍|🙏|👏|😍|🤩/;
  // recusa clara, em qualquer lugar da frase
  if (/agora nao|nao agora|depois|mais tarde|sem tempo|ocupad|ja temos|ja tenho|nao precis|nao quero|nao tenho interesse|sem interesse|nao obrigad|nao, obrigad|dispenso|nao me interess/.test(t)) return false;
  // começa com um sim ("Pode sim, se não tiver custo", "Sim, quanto fica?") → é sim
  const head = t.trim().split(" ").slice(0, 3).join(" ");
  if (/^(nao|n|nem|nunca)(\W|$)/.test(head)) return false;
  if (POS.test(" " + head + " ")) return true;
  // senão: sim no meio da frase, sem "não" e sem ser só uma pergunta
  const t2 = t.replace(/(^|\W)se nao(\W)/g, "$1se$2");              // "se não tiver custo" é condição, não recusa
  if (/(^|\W)(nao|n|nem|nunca)(\W|$)|\?/.test(t2)) return false;
  return POS.test(t2);
}

/* nota de oportunidade (mesma lógica do lead.js) — define quem é abordado primeiro */
export function score(p) {
  let site;
  if (!p.site) site = p.siteFraco ? 40 : 45;
  else if (hasScore(p)) site = Math.round((100 - p.siteScore) * 0.45);
  else site = 18;
  const aval = p.avaliacoes || 0;
  const volume = Math.min(1, Math.log10(aval + 1) / Math.log10(300)) * 22;
  const n = typeof p.notaGoogle === "number" ? p.notaGoogle : null;
  const rating = n == null ? 0 : n >= 4.7 ? 13 : n >= 4.4 ? 10 : n >= 4.0 ? 7 : n >= 3.5 ? 3 : 0;
  return site + Math.round(volume + rating);
}

/* ---------- hora de Brasília ---------- */
function brNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).reduce((a, x) => (a[x.type] = x.value, a), {});
  const hour = Number(parts.hour) % 24, minute = Number(parts.minute);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, hour, minute };
}
// horário de trabalho do robô (Brasília): seg a sex 9h–20h, sábado 9h–12h, domingo não
export const WORK_START = 9;
export function workEnd(weekday) { return weekday === "Sun" ? 0 : weekday === "Sat" ? 12 : 20; }
export function inWorkHours() { const { hour, weekday } = brNow(); return hour >= WORK_START && hour < workEnd(weekday); }
// espaçamento entre mensagens pra que o lote do dia termine antes das 20h
export function spreadDelays(count) {
  const { hour, minute, weekday } = brNow();
  const left = Math.max(0, (workEnd(weekday) * 60 - (hour * 60 + minute)) * 60);   // segundos até o fim do expediente
  const avg = Math.max(90, Math.floor((left * 0.85) / Math.max(1, count)));
  const min = Math.max(90, Math.round(avg * 0.8));
  return { delayMin: min, delayMax: Math.max(min + 30, Math.round(avg * 1.2)) };
}

// quantas mensagens cabem até o fim do expediente (o intervalo mínimo é de 90 a 120 s)
function dayRoom() {
  const { hour, minute, weekday } = brNow();
  return Math.floor(Math.max(0, (workEnd(weekday) * 60 - (hour * 60 + minute)) * 60) / 105);
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k).catch(e => ({ error: e.message })); }
  }));
  return out;
}

/* ============================================================
   RODADA DO DIA
   1) follow-ups vencidos (3º e 7º dia)  2) leads novos com WhatsApp
   3) manda tudo como UM envio em massa da uazapi, com intervalo aleatório
   4) cadastra os novos no RoiData  5) registra e anda a etapa no skadi
   6) etiqueta "Prospectados skadi" nos abordados das rodadas anteriores
   ============================================================ */
/* ---------- etiqueta "Prospectados skadi" ----------
   Só dá pra etiquetar depois que o "oi" saiu (antes a conversa não existe).
   Roda às 20h (api/wa-label.js), quando o lote do dia já terminou, e de novo
   às 9h pra pegar o que sobrar. Só marca como etiquetado quando deu certo. */
export async function labelPending(plan, runKey, budgetMs = 25000) {
  // com limite de tempo: o que não der agora fica pra próxima rodada (nunca trava o disparo)
  const t0 = Date.now(), list = (plan.to_label || []).slice(0, 80);
  let labeled = 0, i = 0;
  const worker = async () => {
    while (i < list.length && Date.now() - t0 < budgetMs - 8000) {   // cada etiqueta leva no máx. 8 s
      const t = list[i++];
      try {
        const d = await setLabel(t.jid || t.phone, "prospect");
        if (d.length) {
          labeled++;
          await rpc("wa_log", { p_key: runKey, p_rows: [{ lead_id: t.id, phone: t.phone, jid: t.jid, step: "lbl", direction: "out" }] }).catch(() => null);
        }
      } catch (e) {}
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return labeled;
}
export async function runLabels() {
  const { runKey } = env();
  const plan = await rpc("wa_plan", { p_key: runKey });
  const st = await waStatus().catch(e => ({ connected: false, err: e.message }));
  if (!st.connected) return { ok: false, note: "WhatsApp desconectado: etiquetas ficam pra próxima rodada." };
  const n = await labelPending(plan, runKey, 45000);
  return { ok: true, labeled: n, pending: (plan.to_label || []).length };
}

// newToday: quantas pessoas NOVAS já foram chamadas hoje (o botão "Disparar agora" informa)
export async function runDaily({ manual = false, newToday = null } = {}) {
  const { runKey } = env();
  const note = async (t) => { try { await rpc("wa_run_note", { p_key: runKey, p_note: t }); } catch (e) {} return t; };
  const plan = await rpc("wa_plan", { p_key: runKey });
  const cfg = plan.config || {};
  if (!cfg.enabled) return { ok: true, note: await note("Disparo automático desligado.") };

  const { date, weekday } = brNow();
  if (!inWorkHours()) return { ok: true, note: await note("Fora do horário do robô (seg a sex 9h–20h, sábado 9h–12h): nada foi enviado.") };

  const st = await waStatus().catch(e => ({ connected: false, err: e.message }));
  if (!st.connected) return { ok: false, note: await note(`WhatsApp desconectado: nada foi enviado. ${st.err || ""}`.trim()) };

  // (etiquetas das rodadas anteriores: agora vão DEPOIS do disparo, com limite de tempo)
  const t0 = Date.now();
  let labeled = 0;
  const labelLeft = async () => { const left = 52000 - (Date.now() - t0); if (left > 10000) labeled = await labelPending(plan, runKey, left); return labeled; };

  // o limite por dia vale SÓ pra gente nova; os retornos (d3/d7) saem à parte e não gastam essas vagas
  const limit = cfg.daily_limit || 30;
  const room = dayRoom();                                       // quantas mensagens ainda cabem no horário de hoje
  const newLeft = Math.min(room, Math.max(0, limit - (newToday == null ? (plan.sent_today || 0) : newToday)));
  const due = plan.followups || [];
  if (!newLeft && !due.length) { await labelLeft(); return { ok: true, note: await note(`As ${limit} pessoas novas de hoje já foram chamadas e não há retorno vencido.${labeled ? ` · ${labeled} etiquetados` : ""}`) }; }

  const optout = new Set(plan.optout || []);
  const news = [];        // { lead, step, number, phone, jid, lid, text }

  const limits = await waLimits();
  const semWa = [];
  if (newLeft && limits.canNew) {
    const seen = new Set(due.map(f => f.phone));
    const fresh = (plan.fresh || [])
      .map(l => ({ l, phone: waPhone(l.prospect) }))
      .filter(x => x.phone && !optout.has(x.phone) && !seen.has(x.phone) && (seen.add(x.phone), true))
      .sort((a, b) => score(b.l.prospect || {}) - score(a.l.prospect || {}))
      .slice(0, Math.min(80, newLeft * 3));
    if (fresh.length) {
      const chk = await uaz("POST", "/chat/check", { numbers: fresh.map(x => x.phone) }).catch(() => null);
      const byQuery = new Map((Array.isArray(chk) ? chk : []).map(c => [String(c.query || "").replace(/\D/g, ""), c]));
      for (const x of fresh) {
        const c = byQuery.get(x.phone);
        if (!c) continue;                                   // sem resposta da checagem: tenta amanhã
        if (!c.isInWhatsapp) { semWa.push({ lead_id: x.l.id, phone: x.phone, step: "sem_wa", direction: "out" }); continue; }
        if (news.length >= newLeft) continue;
        news.push({ lead: x.l, step: "d0", number: c.jid || x.phone, phone: x.phone, jid: c.jid || null, lid: c.lid || null,
                    text: messageFor(x.l.prospect || {}, "d0", cfg) });
      }
    }
  }
  // retornos: todos os vencidos (se não couberem no horário, o resto sai no próximo dia)
  const fupsOut = due.slice(0, Math.max(0, room - news.length))
    .map(f => ({ lead: f, step: f.next, number: f.jid || f.phone, phone: f.phone, jid: f.jid, text: messageFor(f.prospect || {}, f.next, cfg) }));
  const msgs = [...fupsOut, ...news];
  if (semWa.length) await rpc("wa_log", { p_key: runKey, p_rows: semWa }).catch(() => null);

  if (!msgs.length) {
    const why = !limits.canNew ? `O WhatsApp limitou novas conversas agora. ${limits.msg}` : "Nenhum lead novo com WhatsApp e nenhum follow-up vencido.";
    await labelLeft();
    return { ok: true, note: await note(`${why}${labeled ? ` · ${labeled} etiquetados` : ""}`) };
  }

  // um envio em massa: a uazapi espaça as mensagens ao longo do dia (intervalo
  // aleatório), pra que a última saia antes das 20h
  const spread = spreadDelays(msgs.length);
  await uaz("POST", "/sender/advanced", {
    ...spread, info: `skadi ${date}`,
    messages: msgs.map(m => ({ number: m.number, type: "text", text: m.text }))
  });

  // registra JÁ o que foi pra fila (assim ninguém recebe duas vezes, mesmo se o resto demorar)
  await rpc("wa_log", {
    p_key: runKey,
    p_rows: msgs.map(m => ({ lead_id: m.lead.id, phone: m.phone, jid: m.jid, lid: m.lid, step: m.step, body: m.text, direction: "out" }))
  });

  // RoiData: cadastra os novos (Primeiro Contato) — follow-up continua em Primeiro Contato
  const roiIds = await pool(msgs.filter(m => m.step === "d0"), 4, async (m) => {
    const d = await roiCreate(m.lead.prospect || {}, m.phone, cfg.site_value);
    m.roidata_id = d && d.id ? String(d.id) : null;
    return m.roidata_id;
  });
  const roiFail = roiIds.filter(x => x && x.error).length;
  const roiRows = msgs.filter(m => m.roidata_id).map(m => ({ lead_id: m.lead.id, step: "roi", direction: "out", roidata_id: m.roidata_id }));
  if (roiRows.length) await rpc("wa_log", { p_key: runKey, p_rows: roiRows }).catch(() => null);

  await labelLeft();                                   // etiquetas pendentes, com o tempo que sobrou
  const novos = msgs.filter(m => m.step === "d0").length, fups = msgs.length - novos;
  const t = `${msgs.length} mensagens na fila (${novos} novos, ${fups} follow-ups)${semWa.length ? ` · ${semWa.length} sem WhatsApp` : ""}${labeled ? ` · ${labeled} etiquetados` : ""}${roiFail ? ` · ${roiFail} falharam no RoiData` : ""}${!limits.canNew ? " · WhatsApp limitou novas conversas" : ""}.`;
  if (cfg.notify_number) sendText(cfg.notify_number, `🤖 skadi: disparo de hoje começou. ${t} Elas saem aos poucos ao longo do dia, até ${workEnd(weekday)}h.`).catch(() => null);
  return { ok: true, sent: msgs.length, note: await note(t) };
}
