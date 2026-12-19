// ============================================================
// skadi — LISTA DA SEMANA: busca empresas da construção civil pelo Brasil
// e coloca em "Novos" no CRM. Usado por api/busca-semana.js (segunda de manhã)
// e api/wa.js?a=busca (botão "Buscar agora"). Precisa do supabase/busca.sql.
//
// Como anda pelo Brasil: cada consulta é 1 nicho em 1 cidade. A posição fica
// guardada, então cada semana continua de onde a anterior parou.
// ============================================================
import { env, rpc, uaz, waPhone, score } from "./_wa.js";

const PLACES_URL = "https://places.googleapis.com/v1/places:searchText";
const MASK = ["id", "displayName", "formattedAddress", "nationalPhoneNumber", "internationalPhoneNumber", "websiteUri",
  "rating", "userRatingCount", "googleMapsUri", "primaryTypeDisplayName", "businessStatus"].map(f => "places." + f).join(",") + ",nextPageToken";

export const NICHOS = [
  { busca: "arquiteto", nome: "Escritório de arquitetura" },
  { busca: "engenheiro civil", nome: "Engenharia civil" },
  { busca: "design de interiores", nome: "Design de interiores" },
  { busca: "construtora", nome: "Construtora" }
];

// capitais e cidades médias/grandes, com os estados misturados (cada semana pega o país todo)
export const CIDADES = `São Paulo/SP Curitiba/PR Salvador/BA Goiânia/GO Florianópolis/SC Fortaleza/CE Belo Horizonte/MG Manaus/AM Porto Alegre/RS Recife/PE
Campo Grande/MS Rio de Janeiro/RJ Vitória/ES Belém/PA Brasília/DF Joinville/SC Natal/RN Uberlândia/MG Sorocaba/SP Londrina/PR
Cuiabá/MT João Pessoa/PB Caxias do Sul/RS Niterói/RJ Feira de Santana/BA Maceió/AL Santos/SP Maringá/PR Juiz de Fora/MG Teresina/PI
Blumenau/SC São Luís/MA Anápolis/GO Vila Velha/ES Aracaju/SE Palmas/TO Campinas/SP Petrópolis/RJ Cascavel/PR Dourados/MS
Porto Velho/RO Caruaru/PE Passo Fundo/RS Montes Claros/MG Ribeirão Preto/SP Balneário Camboriú/SC Vitória da Conquista/BA Macapá/AP Ponta Grossa/PR Rondonópolis/MT
Campina Grande/PB Volta Redonda/RJ Bauru/SP Chapecó/SC Uberaba/MG Rio Verde/GO Pelotas/RS Boa Vista/RR Petrolina/PE Foz do Iguaçu/PR
Serra/ES São José dos Campos/SP Mossoró/RN Criciúma/SC Governador Valadares/MG Santarém/PA Campos dos Goytacazes/RJ Santa Maria/RS Sinop/MT Sobral/CE
Presidente Prudente/SP Itajaí/SC Ipatinga/MG Rio Branco/AC Guarapuava/PR Ilhéus/BA Novo Hamburgo/RS Aparecida de Goiânia/GO Jundiaí/SP Três Lagoas/MS
Arapiraca/AL Cabo Frio/RJ Divinópolis/MG Jaraguá do Sul/SC Juazeiro do Norte/CE São José do Rio Preto/SP Toledo/PR Cachoeiro de Itapemirim/ES Imperatriz/MA Bento Gonçalves/RS
Poços de Caldas/MG Marabá/PA Piracicaba/SP Lages/SC Barreiras/BA Nova Friburgo/RJ Umuarama/PR Parnamirim/RN Lajeado/RS Sete Lagoas/MG
Franca/SP Itumbiara/GO Tubarão/SC Garanhuns/PE Macaé/RJ Araçatuba/SP Varginha/MG Linhares/ES Santa Cruz do Sul/RS Lauro de Freitas/BA
Taubaté/SP Ji-Paraná/RO Apucarana/PR Pouso Alegre/MG Rio do Sul/SC Resende/RJ Parnaíba/PI Marília/SP Erechim/RS Patos de Minas/MG`
  .split(/(?<=\/[A-Z]{2})\s+/).map(x => { const [cidade, uf] = x.trim().split("/"); return { cidade, uf }; });

// a volta inteira: todas as cidades com um nicho cada, depois de novo com o nicho seguinte…
export const VOLTA = CIDADES.length * NICHOS.length;
export function alvo(pos) {
  const k = pos % VOLTA, i = k % CIDADES.length, v = Math.floor(k / CIDADES.length);
  return { ...CIDADES[i], nicho: NICHOS[(i + v) % NICHOS.length] };
}

const SITE_FALSO = /(wa\.me|whatsapp\.com|instagram\.com|facebook\.com|fb\.com|fb\.me|linktr\.ee|linktree|bio\.link|beacons\.ai|linkme\.bio|about\.me|t\.me|telegram\.me|linkbio|campsite\.bio|flowpage|solo\.to)/i;
// não é cliente: loja, fábrica, curso, órgão de classe, gigante do setor…
const FORA_CAT = /loja|fabricante|fornecedor|atacad|escola|faculdade|universidade|curso|associa|sindicato|governo|prefeitura|imobili|shopping|hotel|restaurante/i;
const FORA_NOME = /\b(crea|cau|iab|sinduscon|senai|senac|sesi|conselho|sindicato|associa[cç][aã]o|faculdade|universidade|prefeitura|curso|mrv|cyrela|direcional|tenda|odebrecht|gafisa)\b|materiais (de|para) constru/i;

export function paraLead(p, nicho, uf) {
  if (p.businessStatus && p.businessStatus !== "OPERATIONAL") return null;
  const end = p.formattedAddress || "";
  const m = end.match(/(?:^|,\s*|-\s*)([^,-][^,]*?) - ([A-Z]{2})(?:,|$)/);
  if (!m || m[2] !== uf) return null;                              // caiu em outro estado (ou sem endereço)
  const nome = (p.displayName && p.displayName.text) || "";
  const cat = (p.primaryTypeDisplayName && p.primaryTypeDisplayName.text) || "";
  if (!nome || FORA_CAT.test(cat) || FORA_NOME.test(nome)) return null;
  const tel = p.nationalPhoneNumber || p.internationalPhoneNumber || null;
  const phone = waPhone({ telefone: tel });
  if (!phone) return null;
  const raw = p.websiteUri || null, real = raw && !SITE_FALSO.test(raw);
  return { id: p.id, nome, categoria: cat || nicho.nome, nicho: nicho.nome, cidade: `${m[1].split(" - ").pop().trim()}, ${uf}, Brasil`, endereco: end,
    telefone: tel, whatsapp: phone, instagram: null, site: real ? raw : null, siteFraco: !real && raw ? raw : null,
    notaGoogle: typeof p.rating === "number" ? p.rating : null, avaliacoes: p.userRatingCount || 0,
    mapsUrl: p.googleMapsUri || null, fonte: "maps", origem: "lista-semana", siteScore: null, diagnostico: [] };
}

// segunda-feira desta semana, no horário de Brasília (AAAA-MM-DD)
export function segunda(now = Date.now()) {
  const d = new Date(now - 3 * 3600e3);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

const POR_CIDADE = 6;        // no máximo 6 por cidade: espalha a lista pelo Brasil
const RODADA = 6;            // cidades buscadas ao mesmo tempo
const MAX_CONSULTAS = 80;    // trava de custo: o Google dá 1.000 consultas grátis por mês

export async function listaDaSemana() {
  const { runKey } = env();
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_PLACES_API_KEY não configurada na Vercel.");
  const t0 = Date.now();
  let plan;
  try { plan = await rpc("wa_busca_plan", { p_key: runKey }); }
  catch (e) { throw new Error(/inválida/.test(e.message) ? e.message : "Falta rodar o supabase/busca.sql no Supabase."); }
  const semana = segunda(), meta = (plan.daily_limit || 30) * 6;
  let n = plan.semana === semana ? plan.n || 0 : 0, pos = plan.pos || 0;
  const base = { ok: true, meta, notify_number: plan.notify_number };
  if (!plan.on) return { ...base, off: true, n, note: "Lista da semana desligada." };
  if (n >= meta) return { ...base, n, note: `A lista desta semana já está completa: ${n} leads.` };

  const ids = new Set(plan.ids || []), phones = new Set((plan.phones || []).map(f => waPhone({ telefone: f })).filter(Boolean));
  const ufs = new Set();
  let consultas = 0, erro = "", vazias = 0;

  // 1 nicho em 1 cidade: vai pra página seguinte só se faltou gente nova
  async function buscar({ cidade, uf, nicho }) {
    const out = []; let token = null;
    for (let pg = 0; pg < 3 && out.length < POR_CIDADE + 3 && consultas < MAX_CONSULTAS; pg++) {
      consultas++;
      const r = await fetch(PLACES_URL, { method: "POST", signal: AbortSignal.timeout(9000),
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": MASK },
        body: JSON.stringify({ textQuery: `${nicho.busca} em ${cidade}, ${uf}`, languageCode: "pt-BR", regionCode: "BR", pageSize: 20, ...(token ? { pageToken: token } : {}) }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { if (!pg) throw new Error((d.error && d.error.message) || `Google ${r.status}`); break; }
      for (const p of d.places || []) {
        const l = paraLead(p, nicho, uf);
        if (!l || ids.has(l.id) || phones.has(l.whatsapp)) continue;
        ids.add(l.id); phones.add(l.whatsapp); out.push(l);
      }
      token = d.nextPageToken; if (!token) break;
    }
    return out.sort((a, b) => score(b) - score(a)).slice(0, POR_CIDADE + 3);   // sem site primeiro
  }

  while (n < meta && consultas < MAX_CONSULTAS && Date.now() - t0 < 38000 && vazias < 4) {
    const alvos = Array.from({ length: RODADA }, (_, i) => alvo(pos + i));
    const res = await Promise.all(alvos.map(a => buscar(a).catch(e => { erro = e.message; return null; })));
    if (res.every(x => x === null)) break;                         // o Google recusou tudo: não gasta a volta
    // só entra quem tem WhatsApp (assim os 180 são 180 de verdade)
    const todos = res.flatMap(x => x || []);
    let tem = null;
    if (todos.length) {
      const chk = await uaz("POST", "/chat/check", { numbers: todos.map(l => l.whatsapp) }).catch(() => null);
      if (Array.isArray(chk)) tem = new Map(chk.map(c => [String(c.query || "").replace(/\D/g, ""), c.isInWhatsapp]));
    }
    const ok = (l) => tem ? tem.get(l.whatsapp) === true : l.whatsapp.length === 13;   // sem checagem: só celular
    const leads = res.flatMap(x => (x || []).filter(ok).slice(0, POR_CIDADE)).slice(0, meta - n);
    const total = n + leads.length;
    const d = await rpc("wa_busca_add", { p_key: runKey, p_semana: semana, p_pos: pos + RODADA, p_leads: leads,
      p_note: `${total} leads novos da construção civil.` });
    pos += RODADA; n = d && typeof d.n === "number" ? d.n : total;
    vazias = leads.length ? 0 : vazias + 1;
    leads.forEach(l => ufs.add(l.cidade.split(", ")[1]));
  }
  const note = n >= meta ? `${n} leads novos da construção civil na lista desta semana.`
    : `${n} de ${meta} leads entraram na lista desta semana.${erro ? ` O Google respondeu: ${erro}` : ""}`;
  await rpc("wa_busca_add", { p_key: runKey, p_semana: semana, p_pos: pos, p_leads: [], p_note: note }).catch(() => null);
  return { ...base, n, consultas, estados: ufs.size, note };
}
