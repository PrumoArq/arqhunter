/* ============================================================
   skadi — janela "WhatsApp" (prospecção automática)
   Botão na barra lateral → liga/desliga o robô, limite por dia, seu nome,
   seu WhatsApp de avisos, valor do site (vai pro RoiData), status da
   conexão com a uazapi e as últimas respostas dos leads.
   Config na tabela wa_config (supabase/whatsapp.sql); o envio em si é
   feito no servidor (api/_wa.js) — nenhuma chave fica no navegador.
   ============================================================ */
(function () {
  const S = { cfg: null, st: null, stats: null, missing: false, err: "", loading: false, busy: "", showKey: false };
  let modal = null;
  const sb = () => window.ARQHUNTER_SB;
  const esc = (t) => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const say = (m) => (window.toast ? window.toast(m) : console.log(m));
  const ago = (iso) => {
    if (!iso) return "";
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 2) return "agora há pouco"; if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60); if (h < 48) return `há ${h} h`;
    return `há ${Math.round(h / 24)} dias`;
  };
  /* ---------- fluxo de mensagens (igual ao servidor: api/_wa.js) ---------- */
  const DEFAULT_MSGS = {
    d0: "Oi, {contato}! Tudo bem?\n---\nOi, {contato}, tudo bem?\n---\nOlá, {contato}! Tudo certo por aí?",
    pitch: "Tudo ótimo por aqui também, que bom! 😊\n\nEncontrei a {nome} pesquisando no Google. {elogio}\n\n{sobre_site}\n\nSou {meu_nome}, trabalho com criação de sites e {proposta}.\n\nPosso te mandar pra você dar uma olhada?\n---\nQue bom! Por aqui tudo certo também 🙂\n\nEu encontrei a {nome} pesquisando no Google. {elogio}\n\n{sobre_site}\n\nSou {meu_nome}, trabalho com criação de sites e {proposta}.\n\nPosso te mandar pra você ver como ficou?",
    d3: "Oi, {contato}! Conseguiu ver minha mensagem? 🙂\n---\nOi de novo, {contato}! Tudo bem?",
    d7: "Oi, {contato}! Vou parar de te chamar por aqui pra não incomodar. Eu tinha uma ideia pro site da {nome}: se um dia quiser ver, é só me chamar. Abraço!"
  };
  const STEPS = ["d0", "pitch", "d3", "d7"];
  const VARS = [
    ["{contato}", "nome do dono, se o Google tiver; senão o nome do negócio"],
    ["{nome}", "nome do negócio"], ["{dono}", "nome do dono"], ["{cidade}", "cidade"], ["{meu_nome}", "seu nome"],
    ["{elogio}", "ex.: Vi que vocês têm nota 4,8 com 120 avaliações, parabéns pelo trabalho 👏"],
    ["{sobre_site}", "o problema do site (sem site, só Instagram, site lento…), montado com os dados do Google"],
    ["{proposta}", "o que você fez: versão nova (sem site) ou versão melhorada do site atual (quem já tem)"],
    ["{saudacao}", "Oi, tudo bem? (com o nome do dono, se tiver)"],
    ["{gancho}", "versão curta do problema, pra usar depois de \"Vi que…\""]
  ];
  const splitVersions = (t) => String(t || "").replace(/\r/g, "").split(/\n\s*-{3,}\s*\n/).map(v => v.trim()).filter(Boolean);
  function sampleLead() {
    const e = window.App && App.crm && Object.values(App.crm).find(x => ["novo", "diagnostico"].includes(x.stage));
    return (e && e.prospect) || { nome: "Studio Lume", cidade: "Campinas", notaGoogle: 4.8, avaliacoes: 120 };
  }
  const notaBr = (p) => typeof p.notaGoogle === "number" ? p.notaGoogle.toFixed(1).replace(".", ",") : null;
  function fracoTipo(p) {
    const u = String(p.siteFraco || "").toLowerCase();
    if (/wa\.me|whatsapp/.test(u)) return "um link de WhatsApp";
    if (/instagram/.test(u)) return "o Instagram";
    if (/facebook|fb\./.test(u)) return "o Facebook";
    if (/linktr|bio\.link|beacons|linkme/.test(u)) return "um Linktree";
    return "um link";
  }
  const lento = (p) => typeof p.siteScore === "number" && p.siteScore < 70;
  function gancho(p) {
    const n = notaBr(p), nota = n ? `tem nota ${n} no Google, mas ` : "";
    if (!p.site && !p.siteFraco) return `a ${p.nome} ${nota}não tem site`;
    if (!p.site) return `a ${p.nome} ${nota}só aparece com ${fracoTipo(p)}, sem site próprio`;
    if (lento(p)) return `o site da ${p.nome} tirou ${p.siteScore}/100 no teste de velocidade do Google no celular`;
    return `o site da ${p.nome} tem espaço pra trazer mais clientes`;
  }
  function elogio(p) {
    const n = notaBr(p), a = p.avaliacoes || 0;
    if (n && a) return `Vi que vocês têm nota ${n} com ${a} avaliações, parabéns pelo trabalho 👏`;
    if (a) return `Vi as ${a} avaliações de vocês, parabéns pelo trabalho 👏`;
    if (n) return `Vi que vocês têm nota ${n}, parabéns pelo trabalho 👏`;
    return "";
  }
  function proposta(p) {
    if (!p.site && !p.siteFraco) return "decidi montar uma versão de como o site de vocês poderia ficar";
    if (!p.site) return "decidi montar uma versão de como seria um site próprio de vocês";
    if (lento(p)) return "decidi montar uma versão melhorada do site atual de vocês, bem mais rápida no celular";
    return "decidi montar uma versão melhorada do site atual de vocês";
  }
  function sobreSite(p) {
    if (!p.site && !p.siteFraco) return "Mas reparei que vocês ainda não têm um site pra mostrar esse trabalho pra quem pesquisa.";
    if (!p.site) return `Mas quem procura vocês só encontra ${fracoTipo(p)}, sem um site próprio.`;
    if (lento(p)) return `Mas o site de vocês demora pra abrir no celular: tirou ${p.siteScore}/100 no teste de velocidade do Google.`;
    return "Dei uma olhada no site de vocês e vi que dá pra ele trazer bem mais clientes.";
  }
  function fill(version, p, me) {
    const dono = (p.nomeDono || "").trim();
    const vars = { contato: dono || p.nome || "", saudacao: dono ? `Oi, ${dono}, tudo bem?` : "Oi, tudo bem?", nome: p.nome || "", dono,
      cidade: p.cidade || "", meu_nome: me || "", gancho: gancho(p), elogio: elogio(p), sobre_site: sobreSite(p), proposta: proposta(p) };
    let t = version.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
    t = t.split("\n").map(l => l.replace(/[ \t]{2,}/g, " ").replace(/ +([,.!?])/g, "$1").replace(/,([.!?])/g, "$1").trim()).join("\n").replace(/\n{3,}/g, "\n\n");
    return t.replace(/(^|[.!?]\s+|\n\s*)([a-zà-ú])/g, (m, a, c) => a + c.toUpperCase()).trim();
  }
  // na sequência (pitch) cada parágrafo é um balão; nas outras, a mensagem inteira é um balão só
  function previewHtml(step, text, me) {
    const vs = splitVersions(text);
    if (!vs.length) return `<i>Sem texto: essa mensagem não vai ser enviada.</i>`;
    const p = sampleLead();
    return vs.map((v, i) => {
      const t = fill(v, p, me);
      const parts = step === "pitch" ? t.split(/\n\s*\n/).filter(x => x.trim()) : [t];
      const tag = vs.length > 1 ? `<small class="wa-ver">versão ${i + 1} de ${vs.length}</small>` : "";
      return `<div class="wa-conv">${parts.map(x => `<div class="wa-bubble">${esc(x).replace(/\n/g, "<br>")}</div>`).join("")}${tag}</div>`;
    }).join("");
  }
  let lastArea = null;

  const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

  async function token() {
    const c = sb(); if (!c) return null;
    const { data } = await c.auth.getSession();
    return data && data.session ? data.session.access_token : null;
  }
  async function api(a, method = "GET", body) {
    const t = await token();
    const r = await fetch(`/api/wa?a=${a}`, {
      method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: body ? JSON.stringify(body) : undefined
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
    return d;
  }

  /* ---------- dados ---------- */
  // "Querem ver a prévia": quem disse sim depois da sequência e ainda não recebeu o link
  async function loadWants(c) {
    const { data } = await c.from("wa_messages").select("lead_id, step, body, created_at")
      .in("step", ["quer_previa", "link", "link_skip", "link_manual"]).order("created_at", { ascending: true }).limit(1000);
    const by = {}, manual = [];                       // manual: links que você mandou do celular
    (data || []).forEach(r => {
      if (!r.lead_id) {
        if (r.step === "link_manual") [...String(r.body || "").matchAll(/\/p\/([a-z0-9][a-z0-9-]{0,80})/gi)].forEach(x => manual.push({ slug: x[1].toLowerCase(), at: r.created_at }));
        return;
      }
      if (r.step === "quer_previa") by[r.lead_id] = { body: r.body, at: r.created_at };
      else delete by[r.lead_id];                     // já mandou o link (pelo skadi, por fora) ou dispensou
    });
    const ids = Object.keys(by);
    if (!ids.length) return [];
    const { data: ls } = await c.from("crm_leads").select("id, ext_id, prospect").in("id", ids);
    const slugOf = (u) => { const m = String(u || "").match(/\/p\/([a-z0-9][a-z0-9-]{0,80})/i); return m ? m[1].toLowerCase() : null; };
    return (ls || []).filter(l => l.prospect)
      .filter(l => { const s = slugOf(l.prospect.previewUrl); return !(s && manual.some(x => x.slug === s && x.at > by[l.id].at)); })
      .map(l => ({ id: l.id, ext_id: l.ext_id, p: { ...l.prospect, id: l.prospect.id || l.ext_id }, body: by[l.id].body, at: by[l.id].at }))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  const linkMsg = (w) => `Pronto! Montei essa versão pra ${w.p.nome || "vocês"} 👇\n${w.p.previewUrl || ""}\n\nDá uma olhada e me conta o que achou 🙂`;
  function wantsHtml() {
    const list = S.wants || [];
    if (!list.length) return "";
    return `
      <div class="wa-wants">
        <span class="mcp-label">🎯 Querem ver a prévia <b>${list.length}</b></span>
        <p class="mcp-note">Disseram sim depois da sequência. Gere a prévia no Claude ou no Codex (o pedido já vai com os templates que mais combinam). Quando ela for publicada, clique em <b>verificar</b> e aprove o envio do link. Se você mandar o link pelo celular, o lead sai daqui sozinho.</p>
        ${list.map((w, i) => {
          const tpls = (window.skadiSuggestTemplates ? window.skadiSuggestTemplates(w.p) : []).map(t => t.nome).join(", ");
          const has = /^https?:\/\//.test(w.p.previewUrl || "");
          return `
          <div class="wa-want">
            <div class="wa-want__head"><b>${esc(w.p.nome || "Lead")}</b><small>${ago(w.at)}</small></div>
            <div class="wa-want__said">“${esc(String(w.body || "").slice(0, 160))}”</div>
            ${tpls ? `<div class="wa-want__tpl">Templates sugeridos: ${esc(tpls)}</div>` : ""}
            <div class="wa-want__row">
              <button class="btn btn--sm btn--claude" data-act="aigen" data-ai="claude" data-i="${i}" type="button"><span class="ai-ico ai-ico--claude"></span>Gerar no Claude</button>
              <button class="btn btn--sm btn--codex" data-act="aigen" data-ai="codex" data-i="${i}" type="button"><span class="ai-ico ai-ico--codex"></span>Gerar no Codex</button>
            </div>
            ${genBox(i)}
            ${has ? `
            <a class="wa-want__link" href="${esc(w.p.previewUrl)}" target="_blank" rel="noopener">🔗 Abrir a prévia antes de mandar</a>
            <textarea class="field__input wa-want__msg" data-i="${i}" rows="4">${esc(linkMsg(w))}</textarea>
            <div class="wa-want__row">
              <button class="btn btn--brand" data-act="sendlink" data-i="${i}" type="button">${S.busy === "sendlink" + i ? "Mandando…" : "Mandar o link"}</button>
              <button class="btn btn--ghost btn--sm" data-act="sentlink" data-i="${i}" type="button">${S.busy === "sentlink" + i ? "…" : "✓ Já mandei"}</button>
              <button class="mcp-revoke" data-act="skiplink" data-i="${i}" type="button">Não mandar</button>
            </div>` : `
            <div class="wa-want__row"><small class="wa-want__wait">Esperando a prévia ser publicada…</small>
              <button class="btn btn--ghost btn--sm" data-act="sentlink" data-i="${i}" type="button">✓ Já mandei</button>
              <button class="mcp-revoke" data-act="skiplink" data-i="${i}" type="button">Tirar da lista</button></div>`}
          </div>`;
        }).join("")}
      </div>`;
  }

  async function load(quiet) {
    const c = sb(); if (!c) return;
    if (!quiet) { S.loading = true; render(); }
    try {
      const { data, error } = await c.from("wa_config").select("*").maybeSingle();
      if (error) throw error;
      S.cfg = data || null; S.missing = false; S.err = "";
      if (S.cfg) {
        const [today, replies] = await Promise.all([
          c.from("wa_messages").select("id", { count: "exact", head: true })
            .eq("direction", "out").in("step", ["d0", "d3", "d7"]).gte("created_at", startOfDay()),
          c.from("wa_messages").select("lead_id, body, created_at").eq("direction", "in").order("created_at", { ascending: false }).limit(6)
        ]);
        const ids = [...new Set((replies.data || []).map(r => r.lead_id).filter(Boolean))];
        let names = {};
        if (ids.length) {
          const { data: ls } = await c.from("crm_leads").select("id, prospect").in("id", ids);
          (ls || []).forEach(l => { names[l.id] = (l.prospect && l.prospect.nome) || "Lead"; });
        }
        S.stats = { today: today.count || 0, replies: (replies.data || []).map(r => ({ ...r, nome: names[r.lead_id] || "Lead" })) };
        S.wants = await loadWants(c);
      }
    } catch (e) {
      const m = String(e.message || e);
      S.missing = /wa_config|relation|schema cache|does not exist/i.test(m);
      S.err = S.missing ? "" : m;
    }
    try { S.st = await api("status"); } catch (e) { S.st = { error: e.message }; }
    S.loading = false;
    render(); paintDot();
  }

  async function save(extra) {
    const c = sb(); if (!c) return;
    const f = modal.querySelector("#waForm");
    const val = (n) => f.querySelector(`[name=${n}]`).value.trim();
    const row = {
      enabled: f.querySelector("[name=enabled]").checked,
      daily_limit: Math.max(1, Math.min(60, parseInt(val("daily_limit"), 10) || 30)),
      sender_name: val("sender_name") || null,
      notify_number: val("notify_number").replace(/\D/g, "") || null,
      site_value: val("site_value") ? Number(val("site_value").replace(/\./g, "").replace(",", ".")) || null : null,
      d3_on: f.querySelector("[name=d3_on]").checked,
      d7_on: f.querySelector("[name=d7_on]").checked,
      d3_after: Math.max(1, Math.min(30, parseInt(val("d3_after"), 10) || 3)),
      d7_after: Math.max(2, Math.min(60, parseInt(val("d7_after"), 10) || 7)),
      ...(extra || {})
    };
    const bOn = f.querySelector("[name=busca_on]"); if (bOn) row.busca_on = bOn.checked;
    const norm = (t) => String(t || "").replace(/\r/g, "").trim();
    row.pitch_on = f.querySelector("[name=pitch_on]").checked;
    STEPS.forEach(k => {
      const t = norm(val(`msg_${k}`));
      row[`msg_${k}`] = !t || t === norm(DEFAULT_MSGS[k]) ? null : t;
    });
    if (row.d3_on && row.d7_on && row.d7_after <= row.d3_after) return say("O encerramento precisa sair depois do follow-up.");
    const usaNome = STEPS.some(k => /\{meu_nome\}/.test(val(`msg_${k}`) || DEFAULT_MSGS[k]));
    if (row.enabled && usaNome && !row.sender_name) return say("Preencha o seu nome: as mensagens usam {meu_nome}.");
    S.busy = "save";
    const sbtn = modal.querySelector("[data-act=save]"); if (sbtn) sbtn.textContent = "Salvando…";
    try {
      const { data: { session } } = await c.auth.getSession();
      const { error } = await c.from("wa_config").upsert({ owner: session.user.id, ...row }, { onConflict: "owner" });
      if (error) throw error;
      if (row.sender_name) try { localStorage.setItem("skadi.sender", row.sender_name); } catch (e) {}
      // liga o recebimento de respostas na uazapi (se já der)
      if (S.st && S.st.owner_ok && S.st.connected && !(S.st.webhook && S.st.webhook.ok)) {
        await api("setup", "POST").catch(e => say("Respostas: " + e.message));
      }
      say(row.enabled ? "Salvo. O robô trabalha de segunda a sexta das 9h às 20h, e sábado das 9h ao meio-dia." : "Salvo. O disparo automático está desligado.");
    } catch (e) { say("Não salvou: " + (e.message || e)); }
    S.busy = ""; await load(true);
  }

  async function createCfg() {
    const c = sb(); if (!c) return;
    const { data: { session } } = await c.auth.getSession();
    let nome = ""; try { nome = localStorage.getItem("skadi.sender") || ""; } catch (e) {}
    const { error } = await c.from("wa_config").insert({ owner: session.user.id, sender_name: nome || null });
    if (error) return say("Não criou: " + error.message);
    load();
  }

  // lista da semana: toda segunda o skadi busca leads novos sozinho (api/_busca.js)
  function buscaHtml(c, ready) {
    if (c.busca_on === undefined) return `<p class="mcp-note wa-warnline">Lista automática de segunda: falta rodar o <b>supabase/busca.sql</b> no Supabase.</p>`;
    const meta = (c.daily_limit || 30) * 6;
    const d = new Date(Date.now() - 3 * 3600e3); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const n = c.busca_semana === d.toISOString().slice(0, 10) ? c.busca_n || 0 : 0;
    const falta = n < meta;
    return `
        <label class="wa-switch">
          <input type="checkbox" name="busca_on" ${c.busca_on ? "checked" : ""}>
          <span class="wa-switch__ui"></span>
          <span><b>Lista da semana automática</b><small>Toda segunda de manhã, antes do disparo, entram ${meta} leads novos no CRM: arquitetos, engenheiros, design de interiores e construtoras do Brasil todo, só com WhatsApp e sem repetir.</small></span>
        </label>
        <div class="mcp-row wa-busca"><span>Nesta semana: <b>${n} de ${meta}</b>${c.busca_at ? ` <small>(última busca ${ago(c.busca_at)})</small>` : ""}</span>
          ${falta ? `<button class="mcp-mini" data-act="busca" type="button" ${ready && c.busca_on && !S.busy ? "" : "disabled"}>${S.busy === "busca" ? "Buscando…" : "Buscar agora"}</button>` : ""}</div>`;
  }

  async function act(a, okMsg) {
    S.busy = a; render();
    try {
      const d = await api(a, "POST");
      say(a === "run" || a === "busca" ? (d.note || "Rodou.") : okMsg);
      if (a === "busca" && window.crmLoad) window.crmLoad();      // os leads novos já aparecem no CRM
    } catch (e) { say(e.message); }
    S.busy = ""; load(true);
  }

  async function trial() {
    const inp = modal.querySelector("#waTrialPhone");
    S.trialPhone = inp ? inp.value.trim() : "";
    if (!S.trialPhone) return say("Digite o número de teste (outro WhatsApp).");
    S.busy = "trial"; S.trialSent = ""; render();
    try {
      const d = await api("trial", "POST", { phone: S.trialPhone, sample: sampleLead() });
      S.trialSent = d.text || "";
      say("Mandei o \"oi\". Responda pelo número de teste.");
    } catch (e) { say(e.message); }
    S.busy = ""; render();
  }

  // copia o pedido ANTES de abrir o app (se abrir antes, a página perde o foco e a cópia falha)
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) {}
    try {
      const ta = document.createElement("textarea"); ta.value = text; ta.style.cssText = "position:fixed;opacity:0";
      modal.appendChild(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); return ok;
    } catch (e) { return false; }
  }
  async function aiGen(i, which) {
    const w = (S.wants || [])[i]; if (!w || !window.skadiSitePrompt) return;
    const name = which === "codex" ? "Codex" : "Claude";
    const text = window.skadiSitePrompt(w.p);
    const ok = await copyText(text);
    S.gen = { id: w.id, name, ok, text };
    render();
    if (ok) { const l = document.createElement("a"); l.href = which + "://"; l.click(); }
  }
  function genBox(i) {
    const w = (S.wants || [])[i];
    const g = S.gen; if (!g || !w || g.id !== w.id) return "";
    return `
      <div class="wa-want__gen">
        <b>${g.ok ? `✓ Pedido copiado. No ${g.name}, abra uma conversa nova e cole (Cmd+V).` : `Não consegui copiar sozinho. Copie o pedido abaixo e cole no ${g.name}.`}</b>
        <small>O ${g.name} precisa estar com o conector skadi ligado. Quando ele publicar a prévia, clique em <b>verificar</b> aqui.</small>
        <textarea class="field__input wa-want__prompt" data-i="${i}" rows="6" readonly>${esc(g.text)}</textarea>
        <div class="wa-want__row"><button class="mcp-mini" data-act="copyprompt" data-i="${i}" type="button">Copiar de novo</button></div>
      </div>`;
  }

  async function linkAct(a, i) {
    const w = (S.wants || [])[i]; if (!w) return;
    if (a === "skiplink" && !confirm(`Tirar ${w.p.nome || "esse lead"} da lista? O link não vai ser enviado.`)) return;
    const ta = modal.querySelector(`.wa-want__msg[data-i="${i}"]`);
    S.busy = a + i; render();
    try {
      if (a === "sentlink") await api("skiplink", "POST", { lead_id: w.id, sent: true });
      else await api(a, "POST", { lead_id: w.id, text: ta ? ta.value : "" });
      say(a === "sendlink" ? `Link enviado pra ${w.p.nome || "o lead"} no WhatsApp. 🚀` : a === "sentlink" ? `${w.p.nome || "Lead"}: marcado como enviado.` : "Tirado da lista.");
      S.wants = S.wants.filter(x => x.id !== w.id);
    } catch (e) { say(e.message); }
    S.busy = ""; render(); paintDot();
  }

  /* ---------- tela ---------- */
  function statusLine() {
    const st = S.st || {};
    if (st.error) return `<span class="mcp-status"><i></i> ${esc(st.error)}</span>`;
    if (st.missing && st.missing.length) return `<span class="mcp-status"><i></i> Falta configurar na Vercel</span>`;
    if (!st.connected) return `<span class="mcp-status wa-off"><i></i> WhatsApp desconectado${st.err ? ` · ${esc(st.err)}` : ""}</span>`;
    if (st.can_new === false) return `<span class="mcp-status"><i></i> Conectado, mas o WhatsApp limitou novas conversas</span>`;
    return `<span class="mcp-status mcp-status--on"><i></i> Conectado${st.profile ? ` como ${esc(st.profile)}` : ""}</span>`;
  }

  function setupBox() {
    const st = S.st || {};
    const miss = st.missing || [];
    if (!miss.length && st.owner_ok) return "";
    const key = S.cfg ? S.cfg.run_key : "";
    const masked = key ? key.slice(0, 6) + "•".repeat(20) + key.slice(-4) : "";
    const item = (name, txt) => `<li class="${miss.includes(name) ? "" : "wa-done"}"><code>${name}</code> ${txt}</li>`;
    return `
      <div class="wa-setup">
        <b>Ligar o skadi ao seu WhatsApp e ao RoiData</b>
        <p>Na <b>Vercel</b> → projeto <b>arqhunter</b> → <b>Settings → Environment Variables</b>, crie estas 4 (uma por vez) e depois faça um <b>Redeploy</b>:</p>
        <ol>
          ${item("UAZAPI_URL", "= o Server URL da uazapi (o endereço que aparece no topo do painel)")}
          ${item("UAZAPI_TOKEN", "= o <b>token da instância</b> (não o Admin Token)")}
          ${item("ROIDATA_API_KEY", "= a chave da API do RoiData")}
          ${item("CRON_SECRET", "= a chave do robô abaixo")}
        </ol>
        ${key ? `<div class="mcp-code mcp-code--url"><code>${esc(S.showKey ? key : masked)}</code>
          <button class="mcp-mini" data-act="showkey" type="button">${S.showKey ? "ocultar" : "mostrar"}</button>
          <button class="mcp-mini mcp-mini--brand" data-act="copykey" type="button">copiar</button></div>` : ""}
        ${!miss.length && !st.owner_ok ? `<p class="mcp-warn">A chave do robô na Vercel (CRON_SECRET) não é a desta conta. Copie a de cima e atualize lá.</p>` : ""}
      </div>`;
  }

  function flowHtml(c) {
    const me = c.sender_name || "";
    const txt = (k) => (c[`msg_${k}`] && c[`msg_${k}`].trim()) || DEFAULT_MSGS[k];
    const step = (k, head, note) => `
      <div class="wa-step">
        <div class="wa-step__head">${head}</div>
        ${note ? `<p class="wa-step__note">${note}</p>` : ""}
        <textarea class="field__input wa-msg" name="msg_${k}" rows="${k === "pitch" ? 9 : 4}" data-step="${k}">${esc(txt(k))}</textarea>
        <div class="wa-prev" data-prev="${k}">${previewHtml(k, txt(k), me)}</div>
      </div>`;
    return `
      <p class="mcp-note">O robô abre a conversa com um <b>"oi" curto</b>. Só quando a pessoa responde ele manda o restante, em <b>mensagens separadas</b>, com "digitando…" entre elas. Na resposta seguinte, a conversa passa pra você.</p>
      <p class="mcp-note">Dicas: <b>linha em branco</b> = outro balão. Uma linha só com <code>---</code> = outra versão: o robô sorteia uma por lead. Clique numa variável pra inserir onde está o cursor.</p>
      <div class="wa-vars">${VARS.map(([v, d]) => `<button type="button" class="mcp-mini" data-var="${v}" title="${esc(d)}">${v}</button>`).join("")}</div>
      ${step("d0", `<b>1 · Abertura</b><small>o "oi": sai quando o lead entra na fila</small>`)}
      ${step("pitch", `<label class="wa-check"><input type="checkbox" name="pitch_on" ${c.pitch_on !== false ? "checked" : ""}> <b>2 · Quando responder</b></label>
        <small>sai logo depois da 1ª resposta, um balão por parágrafo</small>`,
        `Termine oferecendo a prévia ("posso te mandar?"). Quando a pessoa responder de novo, você recebe um aviso e assume: gere a prévia no Claude/Codex e mande o link.`)}
      ${step("d3", `<label class="wa-check"><input type="checkbox" name="d3_on" ${c.d3_on !== false ? "checked" : ""}> <b>3 · Se não responder o "oi"</b></label>
        <small>sai <input class="field__input wa-days" type="number" name="d3_after" min="1" max="30" value="${esc(c.d3_after || 3)}"> dias depois da abertura</small>`)}
      ${step("d7", `<label class="wa-check"><input type="checkbox" name="d7_on" ${c.d7_on !== false ? "checked" : ""}> <b>4 · Encerramento</b></label>
        <small>sai <input class="field__input wa-days" type="number" name="d7_after" min="2" max="60" value="${esc(c.d7_after || 7)}"> dias depois da abertura, se ainda não respondeu</small>`)}
      <button class="mcp-revoke" data-act="resetmsgs" type="button">Voltar aos textos padrão</button>`;
  }

  function body() {
    if (S.err) return `<p class="mcp-warn">${esc(S.err)}</p>`;
    if (S.missing) return `
      <div class="mcp-warn"><b>Falta instalar no banco.</b><br>
        No Supabase → <b>SQL Editor</b>, cole o arquivo <code>supabase/whatsapp.sql</code> e clique em <b>Run</b>. Depois reabra esta janela.</div>`;
    if (S.loading && !S.cfg) return `<p class="mcp-note">Carregando…</p>`;
    if (!S.cfg) return `
      <div class="mcp-empty">
        <p>O skadi manda a 1ª mensagem pros seus leads pelo <b>seu WhatsApp</b> (uazapi), faz o follow-up sozinho, cadastra no <b>RoiData</b> e te avisa quem responder.</p>
        <button class="btn btn--brand" data-act="create" type="button">Começar a configurar</button>
      </div>`;

    const c = S.cfg, st = S.st || {}, ready = st.owner_ok && !(st.missing || []).length;
    const lbl = st.labels || {};
    const labelWarn = st.connected && st.labels && (!lbl.prospect || !lbl.done)
      ? `<p class="mcp-note wa-warnline">Não achei as etiquetas ${!lbl.prospect ? "<b>Prospectados skadi</b>" : ""}${!lbl.prospect && !lbl.done ? " e " : ""}${!lbl.done ? "<b>Finalizados skadi</b>" : ""} no WhatsApp desse número.</p>` : "";
    const hookLine = ready && st.connected
      ? (st.webhook && st.webhook.ok
          ? `<p class="mcp-note">✓ Recebendo respostas dos leads.</p>`
          : `<p class="mcp-note wa-warnline">As respostas dos leads ainda não chegam no skadi. <button class="mcp-mini" data-act="setup" type="button">${S.busy === "setup" ? "ligando…" : "ligar agora"}</button></p>`)
      : "";
    const replies = (S.stats && S.stats.replies) || [];

    return `
      <div class="mcp-row">${statusLine()}<button class="mcp-mini" data-act="refresh" type="button">${S.loading ? "verificando…" : "verificar"}</button></div>
      ${setupBox()}
      ${hookLine}${labelWarn}
      ${wantsHtml()}

      <form id="waForm" class="wa-form" onsubmit="return false">
        <label class="wa-switch">
          <input type="checkbox" name="enabled" ${c.enabled ? "checked" : ""}>
          <span class="wa-switch__ui"></span>
          <span><b>Disparo automático</b><small>Seg a sex das 9h às 20h e sábado das 9h ao meio-dia, com as mensagens espalhadas no período. Para sozinho se o WhatsApp desconectar ou limitar.</small></span>
        </label>
        ${buscaHtml(c, ready)}
        <div class="wa-grid">
          <label><span class="mcp-label">Pessoas novas por dia</span>
            <input class="field__input" name="daily_limit" type="number" min="1" max="60" value="${esc(c.daily_limit || 30)}">
            <small>Os retornos saem à parte e não gastam esse número.</small></label>
          <label><span class="mcp-label">Seu nome nas mensagens</span>
            <input class="field__input" name="sender_name" value="${esc(c.sender_name || "")}" placeholder="Ex.: Lucas"></label>
          <label><span class="mcp-label">Seu WhatsApp pra avisos</span>
            <input class="field__input" name="notify_number" inputmode="tel" value="${esc(c.notify_number || "")}" placeholder="5519999999999">
            <small>Onde você recebe "fulano respondeu".</small></label>
          <label><span class="mcp-label">Valor do site (R$)</span>
            <input class="field__input" name="site_value" inputmode="decimal" value="${c.site_value != null ? esc(String(c.site_value).replace(".", ",")) : ""}" placeholder="opcional">
            <small>Vai junto pro RoiData.</small></label>
        </div>
        <details class="wa-flowbox" ${S.flowOpen ? "open" : ""}>
          <summary>✎ Mensagens do robô <small>edite os textos e os dias</small></summary>
          ${flowHtml(c)}
        </details>
        <div class="wa-actions">
          <button class="btn btn--brand" data-act="save" type="button">${S.busy === "save" ? "Salvando…" : "Salvar"}</button>
          <button class="btn btn--ghost" data-act="run" type="button" ${ready && st.connected && c.enabled ? "" : "disabled"} title="${c.enabled ? "" : "Ligue o disparo automático e salve"}">${S.busy === "run" ? "Disparando…" : "Disparar agora"}</button>
        </div>
      </form>

      <div class="wa-trial">
        <span class="mcp-label">Testar o fluxo</span>
        <p class="mcp-note">O robô manda o "oi" pra um número de teste, como se fosse um lead. Responda de lá pra ver a sequência chegar e, na resposta seguinte, o aviso. Use <b>outro WhatsApp</b> (não o do robô). O teste não entra no CRM nem no RoiData.</p>
        <div class="wa-trial__row">
          <input class="field__input" id="waTrialPhone" inputmode="tel" placeholder="DDD + número, ex.: 19 99999-9999" value="${esc(S.trialPhone || "")}">
          <button class="btn btn--brand" data-act="trial" type="button" ${ready && st.connected ? "" : "disabled"}>${S.busy === "trial" ? "Enviando…" : "Mandar o \"oi\" de teste"}</button>
        </div>
        ${S.trialSent ? `<div class="wa-conv"><div class="wa-bubble">${esc(S.trialSent).replace(/\n/g, "<br>")}</div><small class="wa-ver">enviado agora · responda de lá pra continuar</small></div>` : ""}
      </div>

      <div class="wa-stats">
        <div><span class="mcp-label">Hoje</span><b>${(S.stats && S.stats.today) || 0}</b> mensagens enviadas</div>
        <div><span class="mcp-label">Última rodada</span>${c.last_run_at ? `${esc(c.last_run_note || "")} <small>(${ago(c.last_run_at)})</small>` : "ainda não rodou"}</div>
      </div>
      ${replies.length ? `<span class="mcp-label" style="margin-top:14px">Últimas respostas</span>
        <ul class="wa-replies">${replies.map(r => `<li><b>${esc(r.nome)}</b> <small>${ago(r.created_at)}</small><br>“${esc(String(r.body || "").slice(0, 140))}”</li>`).join("")}</ul>` : ""}

      <details class="mcp-more">
        <summary>Como o robô trabalha</summary>
        <ul>
          <li>Pega os leads em <b>Novos</b> e <b>Diagnosticados</b> que têm WhatsApp (confere antes de mandar), começando pelos de nota mais alta.</li>
          <li>Manda o "oi" → <b>Abordados</b> no skadi, <b>Primeiro Contato</b> no RoiData (nome, telefone, cidade) e, às 20h, etiqueta <b>Prospectados skadi</b>. As mensagens saem espalhadas no horário (seg a sex 9h–20h, sábado 9h–12h). Respostas são atendidas na hora, a qualquer momento.</li>
          <li>Respondeu o "oi": manda o restante em mensagens separadas, com "digitando…" → <b>Em conversa</b> (RoiData: <b>Em Negociação</b>).</li>
          <li>Respondeu de novo: o robô para e a conversa é sua. Se a resposta for um "sim, pode mandar", o lead aparece aqui em <b>Querem ver a prévia</b>: você gera no Claude/Codex (com os templates sugeridos) e aprova o envio do link.</li>
          <li>Não respondeu: manda a mensagem 3 e o encerramento, nos dias que você escolheu.</li>
          <li>Pediu pra sair: responde com educação e não manda mais nada (<b>Descartados</b> / <b>Perdido</b>).</li>
          <li>Quando você move o lead pra <b>Fechados</b>, ele vai pra <b>Fechado / Ganho</b> no RoiData e pra etiqueta <b>Finalizados skadi</b>.</li>
        </ul>
      </details>`;
  }

  function render() {
    if (!modal || modal.hidden) return;
    // preserva o que está sendo digitado se a tela for redesenhada
    const f = modal.querySelector("#waForm");
    const keep = f ? Object.fromEntries([...f.elements].filter(e => e.name).map(e => [e.name, e.type === "checkbox" ? e.checked : e.value])) : null;
    modal.querySelector(".mcp-body").innerHTML = body();
    const nf = modal.querySelector("#waForm");
    if (keep && nf) Object.entries(keep).forEach(([k, v]) => { const el = nf.elements[k]; if (el) el.type === "checkbox" ? (el.checked = v) : (el.value = v); });
  }

  function open() {
    if (!modal) {
      modal = document.createElement("div");
      modal.className = "mcp-modal";
      modal.hidden = true;
      modal.innerHTML = `
        <div class="mcp-scrim" data-close></div>
        <div class="mcp-card" role="dialog" aria-modal="true" aria-labelledby="waTitle">
          <button class="mcp-x" data-close aria-label="Fechar">×</button>
          <div class="mcp-head">
            <span class="mcp-badge wa-badge">WhatsApp</span>
            <h2 id="waTitle">Prospecção automática</h2>
            <p>Mensagem, follow-up e cadastro no RoiData sozinhos, pelo seu WhatsApp. Você só entra quando o lead responder.</p>
          </div>
          <div class="mcp-body"></div>
        </div>`;
      document.body.appendChild(modal);
      modal.addEventListener("click", onClick);
      modal.addEventListener("focusin", (e) => { if (e.target.matches("textarea.wa-msg")) lastArea = e.target; });
      modal.addEventListener("input", (e) => {
        if (e.target.matches("textarea.wa-msg")) updatePrev(e.target);
        if (e.target.name === "sender_name") modal.querySelectorAll("textarea.wa-msg").forEach(updatePrev);
      });
      modal.addEventListener("toggle", (e) => { if (e.target.matches(".wa-flowbox")) S.flowOpen = e.target.open; }, true);
      document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modal && !modal.hidden) close(); });
    }
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    render();
    load();
  }
  function updatePrev(ta) {
    const box = modal.querySelector(`[data-prev="${ta.dataset.step}"]`);
    const me = (modal.querySelector("[name=sender_name]") || {}).value || "";
    if (box) box.innerHTML = previewHtml(ta.dataset.step, ta.value, me.trim());
  }
  function close() { if (modal) modal.hidden = true; document.body.style.overflow = ""; }

  function onClick(e) {
    const t = e.target.closest("button, [data-close]");
    if (!t) return;
    if (t.hasAttribute("data-close")) return close();
    if (t.dataset.var) {
      const ta = lastArea && modal.contains(lastArea) ? lastArea : modal.querySelector("textarea.wa-msg");
      if (!ta) return;
      const i = ta.selectionStart ?? ta.value.length, j = ta.selectionEnd ?? i;
      ta.value = ta.value.slice(0, i) + t.dataset.var + ta.value.slice(j);
      ta.focus(); ta.selectionStart = ta.selectionEnd = i + t.dataset.var.length;
      return updatePrev(ta);
    }
    const a = t.dataset.act;
    if (!a) return;
    if (a === "create") return createCfg();
    if (a === "refresh") return load();
    if (a === "save") return save();
    if (a === "setup") return act("setup", "Pronto: as respostas dos leads agora chegam no skadi.");
    if (a === "trial") return trial();
    if (a === "aigen") return aiGen(+t.dataset.i, t.dataset.ai);
    if (a === "copyprompt") {
      const ta = modal.querySelector(`.wa-want__prompt[data-i="${t.dataset.i}"]`);
      if (ta) { ta.select(); copyText(ta.value).then(ok => { t.textContent = ok ? "✓ Copiado" : "Selecione e copie (Cmd+C)"; }); }
      return;
    }
    if (a === "sendlink" || a === "skiplink" || a === "sentlink") return linkAct(a, +t.dataset.i);
    if (a === "run") {
      if (confirm("Disparar agora? O robô manda as mensagens de hoje (as pessoas novas até o seu limite por dia, mais os retornos vencidos).")) act("run");
      return;
    }
    if (a === "busca") {
      say("Buscando pelo Brasil… leva até 1 minuto.");
      return act("busca");
    }
    if (a === "resetmsgs") {
      if (!confirm("Voltar as 3 mensagens pros textos padrão do skadi?")) return;
      modal.querySelectorAll("textarea.wa-msg").forEach(ta => { ta.value = DEFAULT_MSGS[ta.dataset.step]; updatePrev(ta); });
      return say("Textos padrão de volta. Clique em Salvar pra valer.");
    }
    if (a === "showkey") { S.showKey = !S.showKey; return render(); }
    if (a === "copykey" && S.cfg) {
      navigator.clipboard.writeText(S.cfg.run_key).then(() => say("Chave do robô copiada. Cole na Vercel como CRON_SECRET."));
    }
  }

  /* bolinha da barra lateral: verde = robô ligado e WhatsApp conectado */
  function paintDot() {
    const b = document.getElementById("waBtn");
    if (!b) return;
    const st = S.st || {}, c = S.cfg;
    const ready = st.owner_ok && !(st.missing || []).length;
    const on = !!(c && c.enabled && ready && st.connected && st.can_new !== false);
    b.classList.toggle("is-on", on);
    let label = "configurar";
    if (on) label = "ligado";
    else if (ready && !st.connected) label = "desconectado";
    else if (ready && st.can_new === false) label = "limitado";
    else if (ready) label = "desligado";
    const n = (S.wants || []).length;
    const small = b.querySelector("small");
    if (small) small.textContent = label;
    // aviso acima do WhatsApp: quem quer ver a prévia
    const wb = document.getElementById("waWantsBtn");
    if (wb) {
      wb.hidden = !n;
      wb.querySelector("b").textContent = n;
      wb.querySelector("span").textContent = n === 1 ? "quer ver a prévia" : "querem ver a prévia";
    }
    // avisa o CRM (selo no card de cada lead)
    window.skadiWants = (S.wants || []).map(w => ({ id: w.ext_id, ready: /^https?:\/\//.test(w.p.previewUrl || "") }));
    document.dispatchEvent(new CustomEvent("skadi:wants"));
  }

  function init() {
    if (init.done) return; init.done = true;
    const b = document.getElementById("waBtn");
    if (b) b.addEventListener("click", open);
    const wb = document.getElementById("waWantsBtn");
    if (wb) wb.addEventListener("click", open);
    let tries = 0, hooked = false;
    const t = setInterval(() => {
      const c = sb();
      if (c && !hooked) {
        hooked = true; clearInterval(t);
        c.auth.getSession().then(({ data }) => { if (data && data.session) load(true); });
        c.auth.onAuthStateChange((ev, session) => {
          if (session && (ev === "SIGNED_IN" || ev === "INITIAL_SESSION")) load(true);
          if (!session) { S.cfg = null; S.st = null; paintDot(); }
        });
      }
      if (++tries > 120) clearInterval(t);
    }, 500);
    setInterval(() => { if (document.visibilityState === "visible" && sb()) load(true); }, 5 * 60000);
  }
  document.addEventListener("DOMContentLoaded", init);
  if (document.readyState !== "loading") init();

  window.skadiWhatsApp = { open };
})();
