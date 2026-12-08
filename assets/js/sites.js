/* ============================================================
   skadi — Quadro de produção dos sites (aba "Sites")
   ------------------------------------------------------------
   Colunas: Construção → Ajustando → Revisão com o cliente → No ar.
   • A lista de sites vem do repositório (pastas em p/, via /api/site).
   • A etapa de cada site fica na tabela site_board (supabase/producao.sql).
   • Ajustes do cliente (link de revisão) aparecem no card; se o cliente
     pedir ajuste, o site vai sozinho pra "Ajustando".
   • Visão "Galeria": todos os sites em grade, com capa.
   Usa globais do app.js: $, $$, App, esc, previewSlug, toast, reviewsLoad.
   ============================================================ */

const SITE_STAGES = [
  { id: "construcao", label: "Construção",            hint: "gerado, falta revisar" },
  { id: "ajustando",  label: "Ajustando",             hint: "fazendo os ajustes" },
  { id: "revisao",    label: "Revisão com o cliente", hint: "link de revisão enviado" },
  { id: "no_ar",      label: "No ar",                 hint: "aprovado / publicado" }
];

App.sites = { list: [], meta: {}, loading: false, view: "quadro", showHidden: false, noTable: false, noApi: false };

function siteName(slug) {
  const m = App.sites.meta[slug];
  const lead = Object.values(App.crm).find(e => previewSlug(e.prospect.previewUrl) === slug);
  if (lead) return lead.prospect.nome;
  if (m && m.title) return m.title.split(/\s+[—|–-]\s+/)[0].trim();
  return slug.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

async function siteMeta(slug) {
  if (App.sites.meta[slug]) return App.sites.meta[slug];
  const meta = { title: "", thumb: "", criado: null };
  try {
    const r = await fetch(`/p/${slug}/index.html`, { cache: "no-store" });
    if (r.ok) {
      const doc = new DOMParser().parseFromString(await r.text(), "text/html");
      meta.title = (doc.querySelector("title")?.textContent || "").trim();
      let img = doc.querySelector('meta[property="og:image"]')?.getAttribute("content")
        || [...doc.querySelectorAll("img[src]")]
          .filter(i => !i.closest("header,nav,footer") && !/logo|icon|avatar/i.test((i.getAttribute("src") || "") + " " + (i.alt || "") + " " + (i.className || "")))
          .map(i => i.getAttribute("src")).find(s => s && !/\.svg($|\?)/i.test(s) && !s.startsWith("data:"))
        || "";
      if (img && !/^(https?:)?\/\//i.test(img) && !img.startsWith("/")) img = `/p/${slug}/${img.replace(/^\.\//, "")}`;
      meta.thumb = img;
      meta.criado = doc.querySelector('meta[name="arqhunter-criado"]')?.getAttribute("content") || null;
    }
  } catch (e) { /* sem meta, segue */ }
  App.sites.meta[slug] = meta;
  return meta;
}

function siteExpiry(slug) {
  const c = App.sites.meta[slug] && App.sites.meta[slug].criado;
  if (!c) return null;
  const fim = new Date(new Date(c + "T00:00:00").getTime() + 7 * 864e5);
  if (isNaN(fim)) return null;
  const dias = Math.ceil((fim - Date.now()) / 864e5);
  return { fim, dias, vencida: dias <= 0 };
}

async function siteBoardSave(slug, patch) {
  const sb = window.ARQHUNTER_SB;
  if (!sb || App.sites.noTable) return;
  const { error } = await sb.from("site_board").upsert({ slug, ...patch }, { onConflict: "owner,slug" });
  if (error) { console.warn("Quadro de sites:", error.message); toast("Não consegui salvar a etapa: " + error.message); }
}

async function loadSites() {
  const sb = window.ARQHUNTER_SB;
  if (!sb || App.sites.loading) return;
  App.sites.loading = true;
  renderSites();
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { App.sites.list = []; return; }

    // 1) sites publicados (repositório)
    let slugs = [];
    App.sites.noApi = false;
    try {
      const r = await fetch("/api/site", { headers: { Authorization: `Bearer ${session.access_token}` } });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || r.status);
      slugs = d.sites || [];
    } catch (e) { App.sites.noApi = true; }

    // 2) etapas salvas
    let rows = [];
    const b = await sb.from("site_board").select("slug, stage, hidden");
    App.sites.noTable = !!b.error;
    if (!b.error) rows = b.data || [];

    // 3) ajustes do cliente
    await reviewsLoad(true);

    // sem a API (ex.: local), monta a lista pelo que o banco/CRM conhecem
    if (App.sites.noApi) {
      const set = new Set(rows.map(r => r.slug));
      Object.keys(App.reqs.bySlug).forEach(s => set.add(s));
      Object.values(App.crm).forEach(e => { const s = previewSlug(e.prospect.previewUrl); if (s) set.add(s); });
      slugs = [...set];
    }

    const bySlug = Object.fromEntries(rows.map(r => [r.slug, r]));
    await Promise.all(slugs.map(siteMeta));
    App.sites.list = slugs.map(slug => ({
      slug,
      stage: (bySlug[slug] && bySlug[slug].stage) || "construcao",
      hidden: !!(bySlug[slug] && bySlug[slug].hidden)
    }));

    // regra automática: cliente pediu ajuste → vai pra "Ajustando"
    for (const s of App.sites.list) {
      const open = App.reqs.bySlug[s.slug] ? App.reqs.bySlug[s.slug].open : 0;
      if (open > 0 && (s.stage === "construcao" || s.stage === "revisao") && !s.hidden) {
        s.stage = "ajustando";
        siteBoardSave(s.slug, { stage: "ajustando" });
      }
    }
  } catch (e) {
    console.warn("Sites:", e.message || e);
  } finally {
    App.sites.loading = false;
    renderSites();
    updateSitesBadge();
  }
}

function updateSitesBadge() {
  const el = $("#navSitesCount");
  if (!el) return;
  const n = App.sites.list.filter(s => !s.hidden).length;
  el.textContent = n;
  el.hidden = !n;
}

function siteCard(s, mode) {
  const m = App.sites.meta[s.slug] || {};
  const name = siteName(s.slug);
  const rv = App.reqs.bySlug[s.slug];
  const open = rv ? rv.open : 0;
  const exp = siteExpiry(s.slug);
  const fmt = d => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const tags = [];
  if (open) tags.push(`<span class="stag stag--req">💬 ${open} ${open === 1 ? "ajuste" : "ajustes"}</span>`);
  if (rv && !open) tags.push(`<span class="stag">🔗 link de revisão</span>`);
  if (exp && exp.vencida) tags.push(`<span class="stag stag--bad">Prévia vencida</span>`);
  else if (exp && exp.dias <= 2) tags.push(`<span class="stag stag--warn">vence ${fmt(exp.fim)}</span>`);
  else if (exp) tags.push(`<span class="stag">no ar até ${fmt(exp.fim)}</span>`);
  const stageSel = `<select class="scard__stage" data-act="stage" aria-label="Etapa">${SITE_STAGES.map(st => `<option value="${st.id}" ${st.id === s.stage ? "selected" : ""}>${st.label}</option>`).join("")}</select>`;
  const thumb = m.thumb
    ? `<img src="${esc(m.thumb)}" alt="" loading="lazy" onerror="this.remove()" />`
    : "";
  return `
  <div class="scard ${mode === "gal" ? "scard--gal" : ""} ${s.hidden ? "is-hidden" : ""}" draggable="${mode === "gal" || s.hidden ? "false" : "true"}" data-slug="${esc(s.slug)}">
    <div class="scard__thumb"><span class="scard__letter">${esc(name.charAt(0))}</span>${thumb}
      ${mode === "gal" ? `<span class="scard__chip">${SITE_STAGES.find(x => x.id === s.stage)?.label || ""}</span>` : ""}</div>
    <div class="scard__body">
      <div class="scard__name" title="${esc(m.title || name)}">${esc(name)}</div>
      <div class="scard__slug">/p/${esc(s.slug)}/</div>
      ${tags.length ? `<div class="scard__tags">${tags.join("")}</div>` : ""}
      <div class="scard__acts">
        <a class="scard__btn scard__btn--main" href="editor.html?slug=${esc(s.slug)}" target="_blank" rel="noopener">✏️ Editar</a>
        <a class="scard__btn" href="/p/${esc(s.slug)}/" target="_blank" rel="noopener" title="Abrir o site">↗</a>
        ${s.hidden
          ? `<button class="scard__btn" data-act="unhide" type="button">Restaurar</button>`
          : `${stageSel}<button class="scard__btn" data-act="hide" type="button" title="Arquivar (tira do quadro)">🗄</button>`}
      </div>
    </div>
  </div>`;
}

function renderSites() {
  const root = $("#sitesRoot");
  if (!root) return;
  const S = App.sites;
  const visible = S.list.filter(s => !s.hidden);
  const hidden = S.list.filter(s => s.hidden);
  const ajustes = visible.reduce((n, s) => n + (App.reqs.bySlug[s.slug] ? App.reqs.bySlug[s.slug].open : 0), 0);
  const vencidas = visible.filter(s => { const e = siteExpiry(s.slug); return e && e.vencida && s.stage !== "no_ar"; }).length;
  const count = id => visible.filter(s => s.stage === id).length;

  const warn = [];
  if (S.noTable) warn.push(`⚠️ Falta rodar o SQL <b>supabase/producao.sql</b> no Supabase pra salvar as etapas. Por enquanto tudo aparece em “Construção”.`);
  if (S.noApi) warn.push(`Lista montada pelos sites que o skadi conhece (o servidor de sites não respondeu).`);

  const stats = [
    { label: "Sites", num: visible.length },
    ...SITE_STAGES.map(st => ({ label: st.label, num: count(st.id) })),
    { label: "Ajustes abertos", num: ajustes, cls: ajustes ? "crm-stat--req" : "" },
    { label: "Prévias vencidas", num: vencidas, cls: vencidas ? "crm-stat--hot" : "" }
  ];

  let body;
  if (S.loading && !S.list.length) {
    body = `<div class="sites-empty">Carregando sites…</div>`;
  } else if (!visible.length && !hidden.length) {
    body = `<div class="sites-empty">Nenhum site ainda. Gere uma prévia pelo botão “Gerar site no Claude” na ficha de um lead — ela aparece aqui.</div>`;
  } else if (S.view === "gal") {
    body = `<div class="sgal">${visible.map(s => siteCard(s, "gal")).join("")}</div>`;
  } else {
    body = `<div class="board sboard">${SITE_STAGES.map(st => {
      const cards = visible.filter(s => s.stage === st.id)
        .sort((a, b) => ((App.reqs.bySlug[b.slug]?.open || 0) - (App.reqs.bySlug[a.slug]?.open || 0)) || siteName(a.slug).localeCompare(siteName(b.slug)));
      return `
        <div class="column">
          <div class="column__head">
            <span class="column__title">${st.label}</span>
            <span class="column__count">${cards.length}</span>
          </div>
          <div class="column__hint">${st.hint}</div>
          <div class="column__body sboard__body" data-stage="${st.id}">${cards.length ? cards.map(s => siteCard(s)).join("") : `<div class="card__empty">—</div>`}</div>
        </div>`;
    }).join("")}</div>`;
  }

  root.innerHTML = `
    ${warn.map(w => `<div class="sites-warn">${w}</div>`).join("")}
    <div class="crm-stats">${stats.map(k => `
      <div class="crm-stat ${k.cls || ""}"><div class="crm-stat__label">${k.label}</div><div class="crm-stat__num">${k.num}</div></div>`).join("")}
    </div>
    <div class="sites-bar">
      <div class="sortseg" role="group" aria-label="Visualização">
        <button class="sortseg__btn ${S.view === "quadro" ? "is-active" : ""}" data-sview="quadro" type="button">Quadro</button>
        <button class="sortseg__btn ${S.view === "gal" ? "is-active" : ""}" data-sview="gal" type="button">Galeria</button>
      </div>
      <button class="btn btn--sm btn--ghost" id="sitesReload" type="button">${S.loading ? "Atualizando…" : "↻ Atualizar"}</button>
      ${hidden.length ? `<button class="btn btn--sm btn--ghost" id="sitesHidden" type="button">${S.showHidden ? "Esconder" : "Ver"} arquivados (${hidden.length})</button>` : ""}
    </div>
    ${body}
    ${S.showHidden && hidden.length ? `<h3 class="sites-h">Arquivados</h3><div class="sgal">${hidden.map(s => siteCard(s, "gal")).join("")}</div>` : ""}`;

  wireSites(root);
}

function wireSites(root) {
  $$("[data-sview]", root).forEach(b => (b.onclick = () => { App.sites.view = b.dataset.sview; renderSites(); }));
  const rl = $("#sitesReload"); if (rl) rl.onclick = () => { App.sites.meta = {}; loadSites(); };
  const hd = $("#sitesHidden"); if (hd) hd.onclick = () => { App.sites.showHidden = !App.sites.showHidden; renderSites(); };

  const setStage = (slug, stage) => {
    const s = App.sites.list.find(x => x.slug === slug);
    if (!s || s.stage === stage) return;
    s.stage = stage;
    renderSites();
    siteBoardSave(slug, { stage });
    toast(`${siteName(slug)} → ${SITE_STAGES.find(x => x.id === stage).label}`);
  };

  $$(".scard", root).forEach(card => {
    const slug = card.dataset.slug;
    let moved = false;
    card.addEventListener("dragstart", e => { moved = true; e.dataTransfer.setData("text/slug", slug); card.classList.add("dragging"); });
    card.addEventListener("dragend", () => { card.classList.remove("dragging"); setTimeout(() => (moved = false), 0); });
    card.addEventListener("click", e => {
      if (moved || e.target.closest("a,button,select")) return;
      window.open(`editor.html?slug=${slug}`, "_blank", "noopener");
    });
    const sel = $("[data-act=stage]", card);
    if (sel) sel.onchange = () => setStage(slug, sel.value);
    const hide = $("[data-act=hide]", card);
    if (hide) hide.onclick = () => {
      const s = App.sites.list.find(x => x.slug === slug); s.hidden = true;
      renderSites(); updateSitesBadge(); siteBoardSave(slug, { hidden: true, stage: s.stage });
      toast(`${siteName(slug)} arquivado.`);
    };
    const un = $("[data-act=unhide]", card);
    if (un) un.onclick = () => {
      const s = App.sites.list.find(x => x.slug === slug); s.hidden = false;
      renderSites(); updateSitesBadge(); siteBoardSave(slug, { hidden: false, stage: s.stage });
    };
  });

  $$(".sboard__body", root).forEach(col => {
    col.addEventListener("dragover", e => { e.preventDefault(); col.classList.add("is-drop"); });
    col.addEventListener("dragleave", () => col.classList.remove("is-drop"));
    col.addEventListener("drop", e => {
      e.preventDefault(); col.classList.remove("is-drop");
      const slug = e.dataTransfer.getData("text/slug");
      if (slug) setStage(slug, col.dataset.stage);
    });
  });
}
