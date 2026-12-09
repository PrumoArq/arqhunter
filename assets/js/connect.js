/* ============================================================
   skadi — Conectar Claude / Codex (MCP)
   ------------------------------------------------------------
   Botão "Claude / Codex" da barra lateral → janela com:
     • o SEU link do conector (https://…/api/mcp?k=<chave>)
     • passo a passo pra colar no Claude (app/site), Claude Code e Codex
     • status (conectado / aguardando) + gerar link novo (revoga o antigo)
   A chave fica na tabela mcp_keys do Supabase (supabase/mcp.sql).
   ============================================================ */
(function () {
  const PUBLIC_ORIGIN = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? "https://arqhunter.vercel.app" : location.origin;
  const S = { key: null, row: null, tab: "claude", show: false, loading: false, missing: false, err: "" };
  let modal = null;

  const sb = () => window.ARQHUNTER_SB;
  const esc = (t) => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const say = (m) => (window.toast ? window.toast(m) : console.log(m));
  const url = () => (S.key ? `${PUBLIC_ORIGIN}/api/mcp?k=${S.key}` : "");
  const masked = () => (S.key ? `${PUBLIC_ORIGIN}/api/mcp?k=${S.key.slice(0, 7)}${"•".repeat(18)}${S.key.slice(-4)}` : "");

  function ago(iso) {
    if (!iso) return "";
    const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return "agora há pouco";
    const m = Math.round(s / 60); if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60); if (h < 48) return `há ${h} h`;
    return `há ${Math.round(h / 24)} dias`;
  }
  function clientName(c) {
    c = String(c || "").toLowerCase();
    if (!c) return "";
    if (c.includes("codex")) return "Codex";
    if (c.includes("claude-code") || c.includes("claude code")) return "Claude Code";
    if (c.includes("claude")) return "Claude";
    return c.slice(0, 24);
  }

  /* ---------- dados ---------- */
  async function load(quiet) {
    const c = sb();
    if (!c) { S.err = "Entre no skadi pra conectar."; return; }
    if (!quiet) { S.loading = true; render(); }
    try {
      const { data, error } = await c.from("mcp_keys")
        .select("key, created_at, last_used_at, last_client")
        .eq("revoked", false).order("created_at", { ascending: false }).limit(1);
      if (error) throw error;
      S.row = (data && data[0]) || null;
      S.key = S.row ? S.row.key : null;
      S.missing = false; S.err = "";
    } catch (e) {
      const m = String(e.message || e);
      S.missing = /mcp_keys|relation|schema cache|does not exist/i.test(m);
      S.err = S.missing ? "" : m;
    }
    S.loading = false;
    render(); paintDot();
  }

  async function createKey(revokeOld) {
    const c = sb(); if (!c) return;
    S.loading = true; render();
    try {
      if (revokeOld && S.key) {
        const { error: e1 } = await c.from("mcp_keys").update({ revoked: true }).eq("key", S.key);
        if (e1) throw e1;
      }
      const { data, error } = await c.from("mcp_keys").insert({}).select("key, created_at, last_used_at, last_client").single();
      if (error) throw error;
      S.row = data; S.key = data.key; S.show = true;
      say(revokeOld ? "Link novo gerado. O antigo parou de funcionar." : "Seu link do conector está pronto.");
    } catch (e) {
      say("Não consegui gerar o link agora.");
      console.warn("mcp key:", e.message || e);
    }
    S.loading = false;
    render(); paintDot();
  }

  async function copy(t, msg) {
    try { await navigator.clipboard.writeText(t); say(msg || "Copiado."); }
    catch (e) { window.prompt("Copie:", t); }
  }

  /* ---------- UI ---------- */
  function steps() {
    const u = url();
    const cc = `claude mcp add --transport http --scope user skadi "${u}"`;
    const cx = `codex mcp add skadi --url "${u}"`;
    const toml = `[mcp_servers.skadi]\nurl = "${u}"`;
    if (S.tab === "claude") return `
      <ol class="mcp-steps">
        <li>No <b>Claude</b> (app ou claude.ai): <b>Configurações → Conectores</b>.</li>
        <li>Clique em <b>Adicionar conector personalizado</b>.</li>
        <li>Nome: <b>skadi</b> · URL: cole o seu link <button class="mcp-mini" data-copy="url">copiar link</button></li>
        <li>Salve. Numa conversa nova, ative o <b>skadi</b> no menu de ferramentas e peça:<br>
          <i>“Liste meus leads do skadi e gere o site do [nome do negócio]”.</i></li>
      </ol>
      <p class="mcp-note">Funciona no Claude do computador, no site e no celular, usando o seu plano. O skadi não paga API.</p>`;
    if (S.tab === "code") return `
      <ol class="mcp-steps">
        <li>No Terminal, rode uma vez:</li>
      </ol>
      <div class="mcp-code"><code>${esc(cc)}</code><button class="mcp-mini" data-copy="cc">copiar</button></div>
      <ol class="mcp-steps" start="2">
        <li>Abra o <b>Claude Code</b> de novo e peça: <i>“Use o skadi: gere e publique o site do [lead]”.</i></li>
      </ol>
      <p class="mcp-note">Com <code>--scope user</code> o skadi fica disponível em qualquer pasta, não só no projeto.</p>`;
    return `
      <ol class="mcp-steps">
        <li>No Terminal, rode uma vez:</li>
      </ol>
      <div class="mcp-code"><code>${esc(cx)}</code><button class="mcp-mini" data-copy="cx">copiar</button></div>
      <p class="mcp-note">Ou, se preferir, cole no <code>~/.codex/config.toml</code>:</p>
      <div class="mcp-code"><code>${esc(toml).replace(/\n/g, "<br>")}</code><button class="mcp-mini" data-copy="toml">copiar</button></div>
      <ol class="mcp-steps" start="2">
        <li>Abra o <b>Codex</b> e peça: <i>“Use o skadi: liste meus leads e gere o site do [lead]”.</i></li>
      </ol>`;
  }

  function body() {
    if (S.err) return `<p class="mcp-warn">${esc(S.err)}</p>`;
    if (S.missing) return `
      <div class="mcp-warn">
        <b>Falta instalar o conector no banco.</b><br>
        No Supabase → <b>SQL Editor</b>, cole o arquivo <code>supabase/mcp.sql</code> e clique em <b>Run</b>. Depois reabra esta janela.
      </div>`;
    if (S.loading && !S.key) return `<p class="mcp-note">Carregando…</p>`;
    if (!S.key) return `
      <div class="mcp-empty">
        <p>Gere o seu link de conexão. Ele é pessoal: dá acesso aos <b>seus</b> leads e publica sites no <b>seu</b> nome.</p>
        <button class="btn btn--brand" id="mcpCreate" type="button">Gerar meu link de conexão</button>
      </div>`;

    const used = S.row && S.row.last_used_at;
    const status = used
      ? `<span class="mcp-status mcp-status--on"><i></i> Conectado · usado ${ago(S.row.last_used_at)}${clientName(S.row.last_client) ? ` pelo ${esc(clientName(S.row.last_client))}` : ""}</span>`
      : `<span class="mcp-status"><i></i> Aguardando a primeira conexão</span>`;
    return `
      <div class="mcp-row">${status}<button class="mcp-mini" id="mcpRefresh" type="button">${S.loading ? "verificando…" : "verificar"}</button></div>
      <span class="mcp-label">Seu link do conector</span>
      <div class="mcp-code mcp-code--url"><code>${esc(S.show ? url() : masked())}</code>
        <button class="mcp-mini" id="mcpShow" type="button">${S.show ? "ocultar" : "mostrar"}</button>
        <button class="mcp-mini mcp-mini--brand" data-copy="url" type="button">copiar</button></div>
      <p class="mcp-note">Não compartilhe esse link: quem tiver ele consegue ver seus leads e publicar sites.</p>

      <div class="mcp-tabs" role="tablist">
        <button role="tab" data-tab="claude" class="${S.tab === "claude" ? "on" : ""}">Claude</button>
        <button role="tab" data-tab="code" class="${S.tab === "code" ? "on" : ""}">Claude Code</button>
        <button role="tab" data-tab="codex" class="${S.tab === "codex" ? "on" : ""}">Codex</button>
      </div>
      <div class="mcp-pane">${steps()}</div>

      <details class="mcp-more">
        <summary>O que o Claude / Codex consegue fazer com o skadi</summary>
        <ul>
          <li><b>listar_leads</b> e <b>ver_lead</b>: lê os leads do seu CRM (nome, site, nota no Google, referência…).</li>
          <li><b>publicar_site</b>: publica o site gerado em arqhunter.vercel.app/p/… e liga a prévia no lead sozinho.</li>
          <li><b>pedidos_do_cliente</b> + <b>ler_site</b>: lê os ajustes que o cliente pediu e corrige o site.</li>
          <li><b>mudar_etapa</b>: move o lead no funil.</li>
        </ul>
      </details>
      <button class="mcp-revoke" id="mcpRotate" type="button">Gerar link novo (o atual para de funcionar)</button>`;
  }

  function render() {
    if (!modal) return;
    modal.querySelector(".mcp-body").innerHTML = body();
  }

  function open() {
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "mcp-modal";
      modal.hidden = true;
      modal.innerHTML = `
        <div class="mcp-scrim" data-close></div>
        <div class="mcp-card" role="dialog" aria-modal="true" aria-labelledby="mcpTitle">
          <button class="mcp-x" data-close aria-label="Fechar">×</button>
          <div class="mcp-head">
            <span class="mcp-badge">MCP</span>
            <h2 id="mcpTitle">Conectar Claude / Codex</h2>
            <p>Seu Claude ou Codex passa a ler seus leads, gerar os sites e publicar as prévias direto no skadi, usando o <b>seu plano</b>, sem API.</p>
          </div>
          <div class="mcp-body"></div>
        </div>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", onClick);
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.hidden) close(); });
    }
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    render();
    load();
  }
  function close() { if (modal) modal.hidden = true; document.body.style.overflow = ""; }

  function onClick(e) {
    const t = e.target.closest("button, [data-close]");
    if (!t) return;
    if (t.hasAttribute("data-close")) return close();
    if (t.dataset.tab) { S.tab = t.dataset.tab; return render(); }
    if (t.dataset.copy) {
      const u = url();
      const map = {
        url: [u, "Link copiado. Cole no conector do Claude/Codex."],
        cc: [`claude mcp add --transport http --scope user skadi "${u}"`, "Comando copiado. Cole no Terminal."],
        cx: [`codex mcp add skadi --url "${u}"`, "Comando copiado. Cole no Terminal."],
        toml: [`[mcp_servers.skadi]\nurl = "${u}"`, "Trecho copiado."]
      };
      const [txt, msg] = map[t.dataset.copy] || [];
      return txt && copy(txt, msg);
    }
    if (t.id === "mcpCreate") return createKey(false);
    if (t.id === "mcpRefresh") return load();
    if (t.id === "mcpShow") { S.show = !S.show; return render(); }
    if (t.id === "mcpRotate") {
      if (confirm("Gerar um link novo? O link atual para de funcionar e você vai precisar atualizar no Claude/Codex.")) createKey(true);
    }
  }

  /* bolinha da barra lateral
     verde  = chave ativa + conector no ar + usado pelo Claude/Codex nos últimos 30 dias
     cinza  = qualquer outra coisa (sem login, sem chave, nunca usado, conector fora do ar, erro) */
  const FRESH_MS = 30 * 24 * 3600 * 1000;
  async function serverUp() {
    if (!S.key) return false;
    try {
      const r = await fetch(`${PUBLIC_ORIGIN}/api/mcp?k=${encodeURIComponent(S.key)}`, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }), cache: "no-store"
      });
      return r.ok;
    } catch (e) { return false; }
  }
  async function paintDot() {
    const b = document.getElementById("connectMcp");
    if (!b) return;
    const small = b.querySelector("small");
    const used = S.row && S.row.last_used_at && (Date.now() - new Date(S.row.last_used_at).getTime() < FRESH_MS);
    const up = S.key && !S.err && !S.missing ? await serverUp() : false;
    const on = !!(used && up);
    b.classList.toggle("is-on", on);
    let label = "conectar";
    if (on) label = "conectado";
    else if (S.key && !up) label = "fora do ar";
    else if (S.key) label = "aguardando";
    if (small) small.textContent = label;
    b.title = on ? `Conectado · usado ${ago(S.row.last_used_at)}${clientName(S.row.last_client) ? ` pelo ${clientName(S.row.last_client)}` : ""}`
      : label === "fora do ar" ? "O conector não respondeu agora." : label === "aguardando" ? "Link criado: falta usar no Claude ou no Codex." : "Conectar Claude / Codex";
  }
  function resetDot() {
    S.key = null; S.row = null; S.err = ""; S.missing = false;
    paintDot();
  }

  document.addEventListener("DOMContentLoaded", init);
  if (document.readyState !== "loading") init();
  function init() {
    if (init.done) return; init.done = true;
    const b = document.getElementById("connectMcp");
    if (b) b.addEventListener("click", open);
    // link "Conectar Claude / Codex" dentro da ficha do lead
    document.addEventListener("click", (e) => {
      const a = e.target.closest(".mcp-open-link");
      if (a) { e.preventDefault(); open(); }
    });
    // acompanha o login: entrou → confere o status; saiu → bolinha cinza
    let hooked = false, tries = 0;
    const t = setInterval(() => {
      const c = sb();
      if (c && !hooked) {
        hooked = true; clearInterval(t);
        c.auth.getSession().then(({ data }) => { if (data && data.session) load(); else resetDot(); });
        c.auth.onAuthStateChange((ev, session) => {
          if (session && (ev === "SIGNED_IN" || ev === "INITIAL_SESSION" || ev === "USER_UPDATED")) load();
          if (!session || ev === "SIGNED_OUT") resetDot();
        });
      }
      if (++tries > 120) clearInterval(t);
    }, 500);
    // revisa sozinho a cada 1 min com a aba aberta (ex.: acabou de usar no Claude/Codex)
    setInterval(() => { if (document.visibilityState === "visible" && sb()) load(true); }, 60000);
  }

  // quando você volta pra aba do skadi (ex.: depois de gerar no Claude),
  // recarrega o CRM — assim a prévia publicada pelo conector aparece sozinha.
  let lastSync = Date.now();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible" || Date.now() - lastSync < 15000) return;
    lastSync = Date.now();
    if (typeof window.crmLoad === "function") window.crmLoad();
    if (sb()) load(true);
  });

  window.skadiConnect = { open };
})();
