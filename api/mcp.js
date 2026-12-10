import { withPv } from "./_pv.js";
// ============================================================
// skadi — CONECTOR MCP (Claude / Codex) — servidor remoto
// ------------------------------------------------------------
// O usuário gera uma chave no skadi (botão "Claude / Codex") e cola o link
//   https://arqhunter.vercel.app/api/mcp?k=<chave>
// no Claude (Conectores), no Claude Code ou no Codex. Aí o Claude/Codex DELE
// (o plano dele, sem API paga do skadi) ganha as tools abaixo pra ler os
// leads, gerar o site e publicar — e a prévia aparece sozinha no CRM.
//
// Protocolo: MCP "Streamable HTTP" sem estado (JSON-RPC via POST, resposta
// em JSON). Sem dependências — cabe numa função serverless da Vercel.
//
// Segurança:
//   • a chave vai no link (?k=) ou no cabeçalho Authorization: Bearer <chave>
//   • o servidor só chama funções do Supabase que exigem a chave
//     (supabase/mcp.sql) — NÃO usa a chave service_role
//   • publicar grava p/<slug>/index.html no GitHub (GITHUB_TOKEN da Vercel,
//     o mesmo do editor) e NÃO sobrescreve site de outro dono
//
// Variáveis de ambiente (já existem): GITHUB_TOKEN, (opcional) GITHUB_REPO,
// SUPABASE_URL, SUPABASE_ANON_KEY.
// ============================================================

import { env as waEnv, rpc as waRpc, syncStage } from "./_wa.js";

const SUPABASE_URL = process.env.SUPABASE_URL || "https://vnevuzixflwqbviykijb.supabase.co";
const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable_MzLzZWbxOy4bCcC7abDkJQ_xB3jiPAV";
const REPO = process.env.GITHUB_REPO || "PrumoArq/arqhunter";
const BASE_URL = process.env.SKADI_PUBLIC_URL || "https://arqhunter.vercel.app";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const STAGES = ["novo", "diagnostico", "abordado", "conversa", "followup", "fechado", "descartado"];

/* ---------- regras de geração (resumo da skill arqhunter-site-builder) ---------- */
const GUIA = `COMO GERAR O SITE (padrão skadi):
- REGRA DE OURO: tem que ser RÁPIDO (PageSpeed mobile 90+). A venda é o "hoje 32 → depois 92".
- 1 arquivo HTML com CSS e JS inline. Sem framework, sem jQuery/GSAP/Three.js, sem build.
- Mobile-first (pense em 375px primeiro). Respeite prefers-reduced-motion.
- Imagens: loading="lazy" + width/height em todas (menos a do topo, que pode ter fetchpriority="high").
- Fontes: no máximo 2 famílias, Google Fonts com display=swap.
- Motion leve: reveal no scroll com IntersectionObserver, hover sutil, contador de números. Nada de WebGL.
- Seções: Nav (sticky + menu no celular) · Hero (benefício + 2 CTAs, WhatsApp primeiro) · Prova (nota e nº de avaliações do Google) · Serviços · Galeria · Diferenciais · Depoimentos · CTA forte · FAQ · Contato/Mapa · Footer.
- Copy em PT-BR, headline = benefício pro cliente final (nunca "Bem-vindo à X").
- WhatsApp com mensagem pronta (https://wa.me/<numero>?text=...) + telefone clicável (tel:) + botão flutuante.
- Se o negócio já tem site: REAPROVEITE logo, cores, tipografia (mesmas fontes, ou a mais parecida no Google Fonts), textos e fotos reais dele — só mais bonito e rápido.
- Se houver referência (refLink / refImageUrl), ela manda no estilo.
- SEO: <title> e meta description com nicho + cidade, um H1, alt em todas as imagens.
- Comece o arquivo com <!doctype html>.
Quando terminar, chame a tool publicar_site com o HTML completo e o lead_id.`;

/* ---------- Supabase (RPC com a chave anon; quem valida é a função) ---------- */
async function rpc(fn, args) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, "Content-Type": "application/json" },
    body: JSON.stringify(args)
  });
  const text = await r.text();
  let d = null;
  try { d = text ? JSON.parse(text) : null; } catch (e) { d = text; }
  if (!r.ok) {
    const msg = (d && (d.message || d.hint)) || `erro ${r.status}`;
    const err = new Error(/inválida ou revogada/.test(msg)
      ? "Chave do conector inválida ou revogada. Gere uma nova no skadi (botão Claude / Codex) e atualize o link do conector."
      : /Could not find the function|PGRST202/.test(msg) || r.status === 404
        ? "O banco do skadi ainda não tem o conector instalado (rode supabase/mcp.sql no Supabase)."
        : msg);
    err.status = r.status;
    throw err;
  }
  return d;
}

/* ---------- GitHub (grava o site em p/<slug>/index.html) ---------- */
function gh(path, init = {}) {
  return fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "skadi-mcp",
      ...(init.headers || {})
    }
  });
}

function slugify(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

/* ---------- as tools ---------- */
const TOOLS = [
  {
    name: "listar_leads",
    title: "Listar leads do CRM",
    description: "Lista os leads do CRM do skadi do usuário (mais recentes primeiro). Use pra achar o id do lead antes de gerar o site. Etapas: novo, diagnostico, abordado, conversa, followup, fechado, descartado.",
    inputSchema: {
      type: "object",
      properties: {
        etapa: { type: "string", enum: STAGES, description: "filtra por etapa do funil (opcional)" },
        busca: { type: "string", description: "texto pra procurar no nome, categoria ou cidade (opcional)" },
        limite: { type: "integer", minimum: 1, maximum: 100, description: "quantos devolver (padrão 30)" }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "ver_lead",
    title: "Ver lead (dados pra gerar o site)",
    description: "Devolve tudo do lead (nome, categoria, cidade, telefone/WhatsApp, site atual, nota e avaliações no Google, diagnóstico, referência de estilo) + o guia de como gerar o site no padrão skadi. Aceita o id do lead ou parte do nome.",
    inputSchema: {
      type: "object",
      properties: { lead_id: { type: "string", description: "id do lead (de listar_leads) ou parte do nome do negócio" } },
      required: ["lead_id"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "publicar_site",
    title: "Publicar site (prévia)",
    description: "Publica o site gerado como prévia em arqhunter.vercel.app/p/<slug>/ (no ar em ~1 min) e, se passar lead_id, liga a prévia no lead do CRM e põe o site no quadro Sites. Passe o HTML COMPLETO de 1 arquivo (começando com <!doctype html>). Republicar o mesmo slug atualiza o site.",
    inputSchema: {
      type: "object",
      properties: {
        html: { type: "string", description: "o HTML completo do site (CSS e JS inline)" },
        lead_id: { type: "string", description: "id do lead no CRM (recomendado — assim a prévia aparece sozinha no lead)" },
        slug: { type: "string", description: "nome da pasta da prévia, só a-z, 0-9 e hífen (ex.: studio-lume). Se faltar, usa o nome do lead." }
      },
      required: ["html"]
    },
    annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true }
  },
  {
    name: "ler_site",
    title: "Ler site publicado",
    description: "Devolve o HTML atual de uma prévia publicada (arqhunter.vercel.app/p/<slug>/), pra fazer ajustes e republicar com publicar_site.",
    inputSchema: {
      type: "object",
      properties: { slug: { type: "string", description: "a pasta da prévia (ex.: studio-lume)" } },
      required: ["slug"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "pedidos_do_cliente",
    title: "Pedidos de ajuste do cliente",
    description: "Lista os pedidos de ajuste que o cliente deixou no link de revisão do site (\"troca essa foto\", \"muda esse texto\"). Use com ler_site + publicar_site pra aplicar os ajustes.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "a pasta da prévia (ex.: studio-lume)" },
        todos: { type: "boolean", description: "true = inclui os já feitos (padrão: só os em aberto)" }
      },
      required: ["slug"]
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: "mudar_etapa",
    title: "Mudar etapa do lead",
    description: "Move o lead pra outra etapa do funil no CRM do skadi.",
    inputSchema: {
      type: "object",
      properties: {
        lead_id: { type: "string", description: "id do lead" },
        etapa: { type: "string", enum: STAGES }
      },
      required: ["lead_id", "etapa"]
    },
    annotations: { idempotentHint: true }
  }
];

const text = (t) => ({ content: [{ type: "text", text: t }] });

async function callTool(name, a, key, client) {
  a = a || {};
  switch (name) {
    case "listar_leads": {
      const rows = await rpc("mcp_list_leads", { p_key: key, p_stage: a.etapa || null, p_q: a.busca || null, p_limit: a.limite || 30 });
      if (!rows || !rows.length) return text("Nenhum lead encontrado no CRM com esse filtro.");
      const lines = rows.map(r => `• ${r.nome} — ${r.categoria || "?"}${r.cidade ? ` · ${r.cidade}` : ""} · etapa: ${r.stage}${r.preview_url ? ` · prévia: ${r.preview_url}` : ""}${r.site ? "" : " · sem site"}\n  id: ${r.id}`);
      return text(`${rows.length} lead(s):\n${lines.join("\n")}`);
    }
    case "ver_lead": {
      if (!a.lead_id) throw new Error("Informe lead_id.");
      const d = await rpc("mcp_get_lead", { p_key: key, p_id: String(a.lead_id) });
      if (!d) return text(`Não achei o lead "${a.lead_id}". Use listar_leads pra ver os ids.`);
      const p = d.prospect || {};
      const slug = slugify(p.nome) || "cliente";
      const nota = typeof p.notaGoogle === "number" ? p.notaGoogle.toFixed(1) : null;
      const resumo = [
        `LEAD: ${p.nome || "?"} (id: ${d.id}) · etapa: ${d.stage}`,
        `Categoria: ${p.categoria || "?"}${p.cidade ? ` · ${p.cidade}` : ""}`,
        p.endereco ? `Endereço: ${p.endereco}` : null,
        p.telefone ? `Telefone: ${p.telefone}` : null,
        p.whatsapp ? `WhatsApp: ${p.whatsapp}` : null,
        p.site ? `Site atual: ${p.site}${typeof p.siteScore === "number" ? ` (PageSpeed hoje: ${p.siteScore}/100)` : ""} — REAPROVEITE logo, cores, tipografia, textos e fotos dele.` : "Sem site atual — monte do zero com estes dados.",
        nota ? `Google: ${nota}★${p.avaliacoes ? ` · ${p.avaliacoes} avaliações` : ""}` : null,
        p.instagram ? `Instagram: ${p.instagram}` : null,
        p.mapsUrl ? `Google Maps: ${p.mapsUrl}` : null,
        p.refLink ? `Referência de estilo (link): ${p.refLink}` : null,
        p.refImageUrl ? `Referência de estilo (imagem): ${p.refImageUrl}` : null,
        p.previewUrl ? `Prévia já publicada: ${p.previewUrl}` : null,
        "",
        `Slug sugerido pra publicar: ${slug}`,
        "",
        GUIA,
        "",
        "DADOS COMPLETOS (JSON):",
        JSON.stringify(p, null, 2)
      ].filter(x => x !== null).join("\n");
      return text(resumo);
    }
    case "publicar_site": {
      const html = withPv(a.html);   // + contador de aberturas
      if (typeof html !== "string" || !/^\s*<!doctype html/i.test(html)) throw new Error("O HTML precisa ser o arquivo completo, começando com <!doctype html>.");
      if (html.length > 1_500_000) throw new Error("HTML grande demais (máx. ~1,5 MB). Tire imagens embutidas em base64 e use links.");
      if (!process.env.GITHUB_TOKEN) throw new Error("O servidor do skadi está sem GITHUB_TOKEN configurado.");

      let lead = null;
      if (a.lead_id) {
        lead = await rpc("mcp_get_lead", { p_key: key, p_id: String(a.lead_id) });
        if (!lead) throw new Error(`Não achei o lead "${a.lead_id}". Use listar_leads.`);
      } else {
        await rpc("mcp_whoami", { p_key: key, p_client: client });   // valida a chave antes de gravar
      }
      const slug = slugify(a.slug || (lead && lead.prospect && lead.prospect.nome));
      if (!SLUG_RE.test(slug)) throw new Error("Informe um slug (a-z, 0-9 e hífen).");

      // não deixa sobrescrever site de outra pessoa: se a pasta já existe,
      // só regrava se ela é sua (está no seu quadro Sites / link de revisão / lead).
      const path = `p/${slug}/index.html`;
      const cur = await gh(`${path}?ref=main`);
      let sha;
      if (cur.ok) {
        const d = await cur.json();
        sha = d.sha;
        const mine = await rpc("mcp_owns_slug", { p_key: key, p_slug: slug });
        if (!mine) {
          const alt = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
          if (!lead) throw new Error(`Já existe um site de outra pessoa em /p/${slug}/. Use outro slug (ex.: ${alt}).`);
          return publish(alt);
        }
      } else if (cur.status !== 404) {
        const d = await cur.json().catch(() => ({}));
        throw new Error(`GitHub: ${d.message || cur.status}`);
      }
      return publish(slug, sha);

      async function publish(s, existingSha) {
        const r = await gh(`p/${s}/index.html`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: `preview: ${s} (conector ${client || "mcp"})`,
            content: Buffer.from(html, "utf8").toString("base64"),
            branch: "main",
            ...(existingSha ? { sha: existingSha } : {})
          })
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(`GitHub: ${d.message || r.status}`);
        const url = `${BASE_URL}/p/${s}/`;
        const link = await rpc("mcp_set_preview", { p_key: key, p_id: lead ? lead.id : null, p_url: url, p_slug: s });
        return text([
          `✅ Site publicado: ${url}`,
          "Fica no ar em ~1 minuto (a Vercel publica sozinha).",
          link && link.lead_atualizado ? `A prévia já está ligada no lead "${lead.prospect.nome}" no CRM do skadi e o site entrou no quadro Sites (Construção).` : "O site entrou no quadro Sites do skadi (Construção). Passe lead_id na próxima vez pra ligar no lead.",
          "Próximo passo no skadi: abrir o lead → Medir site novo (pra preencher o hoje × depois)."
        ].join("\n"));
      }
    }
    case "ler_site": {
      const slug = slugify(a.slug);
      if (!SLUG_RE.test(slug)) throw new Error("slug inválido");
      await rpc("mcp_whoami", { p_key: key, p_client: client });
      const r = await gh(`p/${slug}/index.html?ref=main`);
      if (r.status === 404) return text(`Não existe site publicado em /p/${slug}/.`);
      const d = await r.json();
      if (!r.ok) throw new Error(`GitHub: ${d.message || r.status}`);
      return text(Buffer.from(d.content || "", "base64").toString("utf8"));
    }
    case "pedidos_do_cliente": {
      const slug = slugify(a.slug);
      const rows = await rpc("mcp_site_requests", { p_key: key, p_slug: slug, p_only_open: !a.todos });
      if (!rows || !rows.length) return text(`Nenhum pedido ${a.todos ? "" : "em aberto "}no site ${slug}.`);
      return text(rows.map(q => `#${q.n} (rodada ${q.rodada}, ${q.status}): ${q.pedido}${q.alvo ? `\n   onde: "${q.alvo}"` : ""}${q.foto ? `\n   foto anexada: ${q.foto}` : ""}`).join("\n"));
    }
    case "mudar_etapa": {
      if (!STAGES.includes(a.etapa)) throw new Error(`Etapa inválida. Use: ${STAGES.join(", ")}`);
      const d = await rpc("mcp_set_stage", { p_key: key, p_id: String(a.lead_id || ""), p_stage: a.etapa });
      // lead abordado pelo robô do WhatsApp → leva a etapa pro RoiData (e etiqueta, se fechou)
      if (d && d.ok && waEnv().runKey) {
        try {
          const info = await waRpc("wa_sync_info", { p_key: waEnv().runKey, p_mcp_key: key, p_ext_id: String(a.lead_id || "") });
          if (info) await syncStage(info);
        } catch (e) { /* a mudança no skadi já valeu; o resto é melhor-esforço */ }
      }
      return text(d && d.ok ? `Lead movido para "${a.etapa}".` : `Não achei o lead "${a.lead_id}".`);
    }
    default: {
      const e = new Error(`Tool desconhecida: ${name}`);
      e.rpcCode = -32602;
      throw e;
    }
  }
}

/* ---------- JSON-RPC ---------- */
async function handleMessage(msg, key, ctx) {
  const { id, method, params } = msg || {};
  const isNotification = id === undefined || id === null;
  const ok = (result) => ({ jsonrpc: "2.0", id, result });
  const fail = (code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

  if (!msg || msg.jsonrpc !== "2.0" || typeof method !== "string") {
    return msg && msg.result !== undefined ? null : fail(-32600, "Requisição inválida");
  }
  if (isNotification) return null;     // notifications/initialized etc.

  try {
    switch (method) {
      case "initialize": {
        const asked = params && params.protocolVersion;
        ctx.client = params && params.clientInfo && params.clientInfo.name;
        return ok({
          protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "skadi", title: "skadi — prospecção e sites", version: "1.0.0" },
          instructions: "Conector do skadi: leads do CRM do usuário + publicação de sites-prévia. Fluxo típico: listar_leads → ver_lead → gerar o HTML seguindo o guia que vem no ver_lead → publicar_site (com lead_id). Pra ajustes do cliente: pedidos_do_cliente → ler_site → publicar_site."
        });
      }
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: TOOLS });
      case "tools/call": {
        if (!key) return ok({ ...text("Falta a chave do conector no link (?k=...). Gere a sua no skadi → botão Claude / Codex."), isError: true });
        const name = params && params.name;
        if (!TOOLS.some(t => t.name === name)) return fail(-32602, `Tool desconhecida: ${name}`);
        try {
          return ok(await callTool(name, params.arguments, key, ctx.client));
        } catch (e) {
          return ok({ ...text(`Erro: ${e.message || e}`), isError: true });
        }
      }
      case "resources/list": return ok({ resources: [] });
      case "prompts/list": return ok({ prompts: [] });
      default:
        return fail(-32601, `Método não suportado: ${method}`);
    }
  } catch (e) {
    return fail(-32603, String(e.message || e));
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS, DELETE");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Accept");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method === "GET" || req.method === "DELETE") {
    // sem stream SSE / sem sessão: servidor sem estado
    res.setHeader("Allow", "POST");
    return res.status(405).json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST (MCP Streamable HTTP, sem estado)." } });
  }
  if (req.method !== "POST") return res.status(405).end();

  const auth = String(req.headers.authorization || "");
  const key = String((req.query && (req.query.k || req.query.key)) || (auth.startsWith("Bearer ") ? auth.slice(7) : "")).trim();

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body || "null"); } catch (e) { body = undefined; } }
  if (body === undefined || body === null) {
    return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } });
  }

  const ctx = { client: String(req.headers["user-agent"] || "").slice(0, 40) };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(m => handleMessage(m, key, ctx)))).filter(Boolean);
    return out.length ? res.status(200).json(out) : res.status(202).end();
  }
  const out = await handleMessage(body, key, ctx);
  return out ? res.status(200).json(out) : res.status(202).end();
}
