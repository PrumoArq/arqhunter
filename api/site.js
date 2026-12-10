import { withPv } from "./_pv.js";
// ============================================================
// skadi — BACK-END do editor de sites
// ------------------------------------------------------------
// GET  /api/site               → lista os sites publicados (pastas em p/)
// GET  /api/site?slug=x        → devolve o HTML atual de p/<x>/index.html (+ sha)
// PUT  /api/site  {slug, html, sha} → grava o HTML novo no GitHub (commit no main)
//                                     → a Vercel publica sozinha em ~1 minuto.
//
// Os sites continuam 100% estáticos (bom pro PageSpeed); o editor só reescreve
// o arquivo do site. Só quem está logado no skadi E está na lista de editores
// consegue ler/gravar por aqui.
//
// Variáveis de ambiente (Vercel → Settings → Environment Variables):
//   GITHUB_TOKEN   = token "fine-grained" do GitHub com acesso SÓ ao repositório
//                    PrumoArq/arqhunter, permissão "Contents: Read and write".
//   SKADI_EDITORS  = e-mails que podem editar, separados por vírgula.
//   (opcional) GITHUB_REPO = "PrumoArq/arqhunter"
// ============================================================

const SUPABASE_URL = process.env.SUPABASE_URL || "https://vnevuzixflwqbviykijb.supabase.co";
// chave PÚBLICA (a mesma do front) — só serve pra validar o login do usuário
const SUPABASE_ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable_MzLzZWbxOy4bCcC7abDkJQ_xB3jiPAV";
const REPO = process.env.GITHUB_REPO || "PrumoArq/arqhunter";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;

async function currentUser(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${token}` }
  });
  if (!r.ok) return null;
  return r.json();
}

function gh(path, init = {}) {
  return fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "skadi-editor",
      ...(init.headers || {})
    }
  });
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "PUT") {
    return res.status(405).json({ error: "Use GET ou PUT" });
  }
  if (!process.env.GITHUB_TOKEN) {
    return res.status(500).json({ error: "GITHUB_TOKEN não configurado na Vercel", code: "no_token" });
  }

  try {
    const user = await currentUser(req);
    if (!user || !user.email) return res.status(401).json({ error: "Entre no skadi pra editar" });
    const allowed = (process.env.SKADI_EDITORS || "")
      .split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!allowed.includes(String(user.email).toLowerCase())) {
      return res.status(403).json({ error: "Seu usuário não está na lista de editores (SKADI_EDITORS)" });
    }

    if (req.method === "GET" && !req.query.slug) {
      // lista os sites publicados (pastas em p/) — pro quadro de produção
      const r = await gh(`p?ref=main`);
      const d = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: d.message || "falha no GitHub" });
      const sites = (Array.isArray(d) ? d : []).filter(x => x.type === "dir" && SLUG_RE.test(x.name)).map(x => x.name);
      return res.status(200).json({ sites });
    }

    if (req.method === "GET") {
      const slug = String(req.query.slug || "");
      if (!SLUG_RE.test(slug)) return res.status(400).json({ error: "slug inválido" });
      const r = await gh(`p/${slug}/index.html?ref=main`);
      if (r.status === 404) return res.status(404).json({ error: "Site não encontrado no repositório" });
      const d = await r.json();
      if (!r.ok) return res.status(r.status).json({ error: d.message || "falha no GitHub" });
      const html = Buffer.from(d.content || "", "base64").toString("utf8");
      return res.status(200).json({ html, sha: d.sha });
    }

    // PUT
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const { slug, html, sha } = body;
    if (!SLUG_RE.test(String(slug || ""))) return res.status(400).json({ error: "slug inválido" });
    if (typeof html !== "string" || !/^\s*<!doctype html/i.test(html)) {
      return res.status(400).json({ error: "HTML inválido" });
    }
    if (html.length > 1_500_000) return res.status(413).json({ error: "HTML grande demais" });

    const r = await gh(`p/${slug}/index.html`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: `site: edita ${slug} (editor skadi)`,
        content: Buffer.from(withPv(html), "utf8").toString("base64"),   // + contador de aberturas
        branch: "main",
        ...(sha ? { sha } : {})
      })
    });
    const d = await r.json();
    if (r.status === 409 || r.status === 422) {
      return res.status(409).json({ error: "O site mudou desde que você abriu. Recarregue o editor.", code: "conflict" });
    }
    if (!r.ok) return res.status(r.status).json({ error: d.message || "falha ao gravar no GitHub" });
    return res.status(200).json({ sha: d.content && d.content.sha, commit: d.commit && d.commit.sha });
  } catch (err) {
    return res.status(500).json({ error: "Erro no editor", detail: String(err) });
  }
}
