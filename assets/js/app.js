/* ============================================================
   ArcHunter — lógica do front-end (protótipo)
   Sem dependências. Estado em memória (reinicia ao recarregar).
   Pontos "TODO BACK-END" e "TODO CRM" marcam onde o servidor entra.
   ============================================================ */

const App = {
  prospects: [],          // resultados da última busca
  crm: {},                // { prospectId: { stage, prospect } }
  reqs: { bySlug: {}, at: 0 }, // ajustes pedidos pelos clientes (link de revisão), por site
  views: {},              // aberturas das prévias: { slug: { n, last, mobile } }
  activeView: "painel",   // a tela que abre primeiro (index.html: #view-painel)
  prospectFilter: "todos",
  prospectQuery: "",
  prospectSort: "nota",    // "nota" (ranking de oportunidade) ou "google" (ordem da busca)
  searched: false         // já rodou alguma busca? (pra mensagem de "vazio")
};

/* Integração com o CRM RoiData: feita no servidor (api/_wa.js), com a chave
   guardada na Vercel. Só os leads abordados pelo robô do WhatsApp vão pro RoiData. */

/* Busca real: o front chama nosso back-end /api/busca, que fala com o Google
   Places (a chave fica só no servidor). Se o back-end não responder (ex.: rodando
   local sem a chave), cai no modo demonstração com os dados de exemplo. */
const SEARCH_API = { endpoint: "/api/busca" };

/* ---------- helpers ---------- */
const $  = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const scoreClass = (s) => (typeof s !== "number" ? "na" : s < 40 ? "bad" : s < 70 ? "warn" : "good");
const hasScore = (p) => typeof p.siteScore === "number";   // site já medido (PageSpeed)?
const notaStr  = (p) => (typeof p.notaGoogle === "number") ? p.notaGoogle.toFixed(1) : null;
const siteUrl  = (p) => p.site ? (/^https?:\/\//.test(p.site) ? p.site : "https://" + p.site) : null;

/* slug da prévia (arqhunter.vercel.app/p/<slug>/) — pro editor de site */
function previewSlug(url) {
  const m = String(url || "").match(/\/p\/([a-z0-9][a-z0-9-]{0,80})\/?(?:index\.html)?(?:[?#].*)?$/i);
  return m ? m[1].toLowerCase() : null;
}

/* ajustes abertos que o cliente pediu pelo link de revisão (por site) */
function openReqs(url) {
  const slug = previewSlug(url);
  return slug && App.reqs.bySlug[slug] ? App.reqs.bySlug[slug].open : 0;
}
/* Quantas vezes o cliente abriu a prévia (supabase/visitas.sql + /api/pv). */
async function viewsLoad() {
  const sb = window.ARQHUNTER_SB;
  if (!sb) return;
  try {
    const { data, error } = await sb.from("preview_views").select("slug, ua, created_at").order("created_at", { ascending: false }).limit(5000);
    if (error) return;                                   // tabela ainda não criada: não mostra nada
    const v = {};
    (data || []).forEach(r => {
      const x = v[r.slug] || (v[r.slug] = { n: 0, last: r.created_at, mobile: /Mobi|Android|iPhone/i.test(r.ua || "") });
      x.n++;
    });
    const before = JSON.stringify(App.views);
    App.views = v;
    if (JSON.stringify(v) !== before) {
      if (App.activeView === "crm") renderBoard();
      const openId = !$("#drawer")?.hidden && $("#drawer")?.dataset?.id;
      const slot = $("#pvViews");
      if (slot && openId && App.crm[openId]) slot.outerHTML = viewsLine(App.crm[openId].prospect);
    }
  } catch (e) { console.warn("Aberturas:", e.message || e); }
}
function viewsOf(p) { const s = previewSlug(p && p.previewUrl); return s ? App.views[s] || null : null; }
function agoBR(iso) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (m < 1) return "agora há pouco";
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
}
function viewsLine(p) {
  if (!previewSlug(p.previewUrl)) return `<div id="pvViews"></div>`;
  const v = viewsOf(p);
  return v
    ? `<div id="pvViews" class="pv-views is-on">👁 <b>Abriu a prévia ${v.n} ${v.n === 1 ? "vez" : "vezes"}</b> · última ${agoBR(v.last)}${v.mobile ? " no celular" : " no computador"}</div>`
    : `<div id="pvViews" class="pv-views">👁 Ninguém abriu a prévia ainda.</div>`;
}

async function reviewsLoad(force) {
  const sb = window.ARQHUNTER_SB;
  if (!sb) return;
  if (!force && Date.now() - App.reqs.at < 30000) return;
  App.reqs.at = Date.now();
  try {
    const { data: revs, error } = await sb.from("site_reviews").select("slug, token");
    if (error) throw error;
    const bySlug = {};
    const slugOf = {};
    (revs || []).forEach(r => { bySlug[r.slug] = { open: 0, token: r.token }; slugOf[r.token] = r.slug; });
    if (revs && revs.length) {
      const { data: reqs, error: e2 } = await sb.from("site_requests").select("token").eq("status", "aberto");
      if (e2) throw e2;
      (reqs || []).forEach(q => { const sl = slugOf[q.token]; if (sl) bySlug[sl].open++; });
    }
    App.reqs.bySlug = bySlug;
    updateCounts();
    if (App.activeView === "crm") renderBoard();
  } catch (e) { console.warn("Ajustes do cliente:", e.message || e); }
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2200);
}

/* ============ NAVEGAÇÃO ============ */
function setView(view) {
  App.activeView = view;
  $$(".nav__item").forEach(b => b.classList.toggle("is-active", b.dataset.view === view));
  $$(".view").forEach(v => v.classList.toggle("is-active", v.id === `view-${view}`));
  if (view === "painel") { renderDashboard(); loadWeekStats(); }
  if (view === "busca") { renderProspects(); renderPagination(); }
  if (view === "crm") { renderBoard(); reviewsLoad(); }
  if (view === "sites" && typeof loadSites === "function") { renderSites(); loadSites(); }
}

/* ============ PAINEL / DASHBOARD ============ */
/* Gráficos em SVG puro (sem bibliotecas). Números são demonstrativos.
   TODO BACK-END: trocar os valores por métricas reais da conta do usuário. */
function svgSpark(vals, stroke) {
  const w = 120, h = 46, max = Math.max(...vals), min = Math.min(...vals);
  const pts = vals.map((v, i) => [i / (vals.length - 1) * w, h - 5 - ((v - min) / ((max - min) || 1)) * (h - 12)]);
  const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3" fill="${stroke}"/></svg>`;
}
function svgBars(vals, fill) {
  const w = 120, h = 46, n = vals.length, gap = 3, bw = (w - gap * (n - 1)) / n, max = Math.max(...vals);
  const r = vals.map((v, i) => {
    const bh = Math.max(3, (v / max) * (h - 6)), x = i * (bw + gap), y = h - bh;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${fill}"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${r}</svg>`;
}
function svgArea(vals, stroke) {
  const w = 120, h = 46, max = Math.max(...vals), min = Math.min(...vals);
  const pts = vals.map((v, i) => [i / (vals.length - 1) * w, h - 5 - ((v - min) / ((max - min) || 1)) * (h - 12)]);
  const line = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
    <path d="${line} L ${w} ${h} L 0 ${h} Z" fill="${stroke}" opacity=".18"/>
    <path d="${line}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
function svgWeekChart(vals, labels) {
  const w = 580, h = 190, padX = 10, padB = 26, padT = 10;
  const n = vals.length, gap = 16, bw = ((w - padX * 2) - gap * (n - 1)) / n, max = Math.max(...vals);
  const bars = vals.map((v, i) => {
    const bh = (v / max) * (h - padB - padT), x = padX + i * (bw + gap), y = h - padB - bh;
    const last = i === n - 1;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="6" fill="${last ? "var(--brand)" : "#cfd4fb"}"/>
      <text x="${(x + bw / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle" font-size="11" fill="var(--text-3)" font-weight="600">${labels[i]}</text>
      <text x="${(x + bw / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" fill="var(--text-2)" font-weight="700">${v}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${w} ${h}">${bars}</svg>`;
}

/* ---------- medidor da semana (animado) ---------- */
const GAUGE_C = 603.19;                     // circunferência (2π·96)
function gaugeGeom(v, goal) {
  const p = Math.max(0, Math.min(1, v / Math.max(1, goal)));
  const ha = (-90 + p * 360) * Math.PI / 180;
  return { p, arcOff: (GAUGE_C * (1 - p)).toFixed(1), hx: (120 + 96 * Math.cos(ha)).toFixed(1), hy: (120 + 96 * Math.sin(ha)).toFixed(1) };
}
function tickAttrs(i, p) {
  const a = (-90 + i * 6) * Math.PI / 180;
  const on = p > 0 && (i / 60) <= p;
  const r1 = on ? 101 : 104, r2 = 113;
  return `x1="${(120 + r1 * Math.cos(a)).toFixed(1)}" y1="${(120 + r1 * Math.sin(a)).toFixed(1)}" x2="${(120 + r2 * Math.cos(a)).toFixed(1)}" y2="${(120 + r2 * Math.sin(a)).toFixed(1)}" stroke="${on ? "#8ab4ff" : "currentColor"}" stroke-width="${on ? 2.3 : 1.4}" opacity="${on ? .95 : .22}" stroke-linecap="round"`;
}
function paintGauge(v, goal) {
  const root = $("#dashRoot"); if (!root) return;
  const g = gaugeGeom(v, goal), n = Math.round(v);
  const arc = root.querySelector(".gauge__arc"), h = root.querySelector(".gauge__handle");
  if (arc) { arc.style.transition = "none"; arc.setAttribute("stroke-dashoffset", g.arcOff); }
  if (h) { h.setAttribute("cx", g.hx); h.setAttribute("cy", g.hy); h.setAttribute("opacity", g.p > 0 ? 1 : 0); }
  root.querySelectorAll(".gauge__ticks line").forEach(l => {
    const i = +l.dataset.i, on = g.p > 0 && (i / 60) <= g.p;
    if (l._on === on) return;
    l._on = on;
    const tmp = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    tmp.innerHTML = `<line ${tickAttrs(i, g.p)}/>`;
    for (const at of tmp.firstChild.attributes) l.setAttribute(at.name, at.value);
  });
  const num = root.querySelector(".gauge__num"); if (num) num.textContent = n;
  const big = root.querySelector(".hero-side__big"); if (big) big.textContent = Math.round(g.p * 100) + "%";
  const sub = root.querySelector(".hero-side__sub"); if (sub) sub.textContent = `${n} de ${goal} abordados`;
}
function animateGauge(to, goal) {
  const from = App._gShown || 0;
  cancelAnimationFrame(animateGauge._raf);
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still || from === to) { App._gShown = to; paintGauge(to, goal); return; }
  const t0 = performance.now(), dur = Math.min(2200, 900 + Math.abs(to - from) * 25);
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    const t = Math.min(1, (now - t0) / dur), v = from + (to - from) * ease(t);
    App._gShown = v; paintGauge(v, goal);
    if (t < 1) animateGauge._raf = requestAnimationFrame(step); else App._gShown = to;
  };
  animateGauge._raf = requestAnimationFrame(step);
}
// quantos leads o robô abordou de segunda até agora (+ a meta: limite diário × 6 dias)
async function loadWeekStats() {
  const sb = window.ARQHUNTER_SB; if (!sb) return;
  try {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));   // segunda 00h
    const [msgs, cfg, tests] = await Promise.all([
      sb.from("wa_messages").select("lead_id").eq("direction", "out").eq("step", "d0").gte("created_at", d.toISOString()).limit(5000),
      sb.from("wa_config").select("daily_limit, enabled").maybeSingle(),
      sb.from("crm_leads").select("id").like("ext_id", "teste-%")
    ]);
    if (msgs.error) return;                    // sem a tabela do WhatsApp: fica como está
    const skip = new Set(((tests && tests.data) || []).map(r => r.id));    // "Testar o fluxo" não conta
    const n = new Set((msgs.data || []).map(r => r.lead_id).filter(id => id && !skip.has(id))).size;
    const lim = cfg && cfg.data && cfg.data.daily_limit;
    const goal = lim ? lim * 6 : 50;
    const changed = !App.week || App.week.n !== n || App.week.goal !== goal;
    App.week = { n, goal };
    if (changed && App.activeView === "painel") renderDashboard();     // redesenha e anima até o valor novo
  } catch (e) { console.warn("Semana:", e.message || e); }
}
window.loadWeekStats = loadWeekStats;

function renderDashboard() {
  const root = $("#dashRoot");
  if (!root) return;

  /* Métricas REAIS, a partir do estado atual do app.
     Começa zerado e vai preenchendo conforme você busca e move no CRM.
     (Em memória por enquanto: reinicia ao recarregar, até ter persistência.) */
  const prospectsWeek = App.prospects.length;      // (só pra "Últimos prospects", da busca atual)
  const crmList = Object.values(App.crm);
  const noCrm = crmList.length;

  const c = { novo:0, diagnostico:0, abordado:0, conversa:0, followup:0, fechado:0 };
  crmList.forEach(e => { if (c[e.stage] != null) c[e.stage]++; });

  const contatados  = c.abordado + c.conversa + c.followup + c.fechado;
  const responderam = c.conversa + c.followup + c.fechado;
  const pct = (part, whole) => whole ? Math.round(part / whole * 100) + "%" : "—";
  const taxaResposta    = pct(responderam, contatados);
  const taxaConvertidos = pct(c.fechado, noCrm);

  // medidor circular (meta da semana) — leads abordados de segunda até hoje.
  // Desenha no valor que já estava na tela e anima até o valor novo (animateGauge).
  const week = App.week || { n: 0, goal: 50 };
  const shown = App._gShown || 0;
  const g0 = gaugeGeom(shown, week.goal);
  const C = GAUGE_C;
  const arcOff = g0.arcOff;
  let gaugeTicks = "";
  for (let i = 0; i < 60; i++) gaugeTicks += `<line data-i="${i}" ${tickAttrs(i, g0.p)}/>`;
  const hx = g0.hx, hy = g0.hy, p = g0.p, pctGoal = Math.round(p * 100), META = week.goal;

  // funil do pipeline (real)
  const pipe = [
    { label: "Novos", v: c.novo }, { label: "Diagnosticados", v: c.diagnostico }, { label: "Abordados", v: c.abordado },
    { label: "Em conversa", v: c.conversa }, { label: "Follow-up", v: c.followup }, { label: "Fechados", v: c.fechado }
  ];
  const pipeMax = Math.max(1, ...pipe.map(x => x.v));
  const pipeInner = noCrm === 0
    ? `<div class="dash-empty">Seu funil aparece aqui quando você mandar prospects pro CRM.</div>`
    : pipe.map(x => `
      <div class="pipe2__row">
        <span class="pipe2__label">${x.label}</span>
        <span class="pipe2__track"><span class="pipe2__fill" style="width:${(x.v / pipeMax * 100).toFixed(0)}%"></span></span>
        <span class="pipe2__val">${x.v}</span>
      </div>`).join("");

  // últimos prospects (reais, da busca atual)
  const recentInner = prospectsWeek === 0
    ? `<div class="dash-empty">Nenhum prospect ainda. Rode uma busca em <b>Nova busca</b>.</div>`
    : App.prospects.slice(0, 5).map(x => `
      <div class="rec__row">
        <span class="rec__dot" style="background:${x.site ? "var(--warn)" : "var(--bad)"}"></span>
        <div>
          <div class="rec__name">${x.nome}</div>
          <div class="rec__cat">${x.categoria} · ${(x.cidade || "").split("—")[0].trim()}</div>
        </div>
        <span class="rec__meta" style="color:${x.site ? "var(--warn)" : "var(--bad)"}">${x.site ? (hasScore(x) ? x.siteScore + "/100" : "a medir") : "sem site"}</span>
      </div>`).join("");

  root.innerHTML = `
    <div class="dash2">
      <div class="nm-tile hero-tile">
        <div class="gauge">
          <div class="gauge__bezel"></div>
          <svg viewBox="0 0 240 240" aria-hidden="true">
            <defs>
              <linearGradient id="gaugeg" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stop-color="#d44afe"/><stop offset="1" stop-color="#002fff"/>
              </linearGradient>
              <filter id="gaugeglow" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
              </filter>
            </defs>
            <g class="gauge__ticks">${gaugeTicks}</g>
            <circle class="gauge__track" cx="120" cy="120" r="96"/>
            <circle class="gauge__arc" cx="120" cy="120" r="96" stroke="url(#gaugeg)" filter="url(#gaugeglow)"
                    stroke-dasharray="${C}" stroke-dashoffset="${arcOff}" transform="rotate(-90 120 120)"/>
            <circle class="gauge__handle" cx="${hx}" cy="${hy}" r="7" filter="url(#gaugeglow)" opacity="${p > 0 ? 1 : 0}"/>
          </svg>
          <div class="gauge__disc">
            <div class="gauge__num">${Math.round(shown)}</div>
            <div class="gauge__lbl">abordados<br>esta semana</div>
          </div>
        </div>
        <div class="hero-side">
          <div class="hero-side__cap">Meta da semana</div>
          <div class="hero-side__big">${pctGoal}%</div>
          <div class="hero-side__sub">${Math.round(shown)} de ${META} abordados</div>
          <button class="btn btn--primary btn--sm" id="dashNewSearch">Nova busca</button>
        </div>
      </div>

      <div class="bento">
        <div class="nm-tile stat2"><div class="stat2__ico">▦</div><div class="stat2__num">${noCrm}</div><div class="stat2__lbl">No CRM</div></div>
        <div class="nm-tile stat2"><div class="stat2__ico">↩</div><div class="stat2__num">${taxaResposta}</div><div class="stat2__lbl">Taxa de resposta</div></div>
        <div class="nm-tile stat2"><div class="stat2__ico">✓</div><div class="stat2__num">${taxaConvertidos}</div><div class="stat2__lbl">Taxa de convertidos</div></div>
      </div>

      <div class="dash2-cols">
        <div class="nm-tile">
          <div class="tile__head">Funil do pipeline</div>
          <div class="pipe2">${pipeInner}</div>
        </div>
        <div class="nm-tile">
          <div class="tile__head">Últimos prospects <span id="dashSeeAll">ver todos ↗</span></div>
          <div class="rec">${recentInner}</div>
        </div>
      </div>

      <div class="nm-tile cta-tile">
        <div>
          <div class="cta-tile__title">Rode a busca do dia</div>
          <div class="cta-tile__text">30 minutos por dia é o que separa quem espera indicação de quem escolhe cliente.</div>
        </div>
        <button class="btn" id="dashNewSearch2">Nova busca</button>
      </div>
    </div>
  `;

  animateGauge(week.n, week.goal);
  $("#dashNewSearch")?.addEventListener("click", () => setView("busca"));
  $("#dashNewSearch2")?.addEventListener("click", () => setView("busca"));
  $("#dashSeeAll")?.addEventListener("click", () => setView("busca"));
}

/* ============ BUSCA (simulada) ============ */
const SEARCH_STEPS = [
  "Conectando ao Google Maps…",
  "Coletando negócios do nicho…",
  "Buscando perfis no Instagram…",
  "Varrendo a biblioteca de anúncios (Meta)…",
  "Medindo os sites encontrados…",
  "Separando quem precisa de você…"
];

/* rola o conteúdo pro topo ao trocar de página */
function scrollMainTop() {
  const main = document.querySelector(".main");
  if (main && main.scrollTo) main.scrollTo({ top: 0, behavior: "smooth" });
  else window.scrollTo({ top: 0, behavior: "smooth" });
}

/* remove negócios já vistos (dedup entre zonas) e marca os novos */
function dedupPage(list, seen) {
  const out = [];
  for (const p of list) {
    if (p.id && seen.has(p.id)) continue;
    if (p.id) seen.add(p.id);
    out.push(p);
  }
  return out;
}

/* Uma "leva" da busca. `tiles` = zonas que faltam (null na 1ª busca).
   Devolve { prospects, tiles (zonas restantes), usouDemo }. */
async function fetchSearch(params, tiles) {
  try {
    const res = await fetch(SEARCH_API.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nicho: params.nicho,
        cidade: params.cidade,
        filtro: params.filtro,
        fontes: params.fontes,
        tiles: tiles || undefined
      })
    });
    if (!res.ok) throw new Error("backend respondeu " + res.status);
    const data = await res.json();
    const prospects = (data.prospects || []).map(p => ({ ...p, nicho: params.nicho }));
    return { prospects, tiles: Array.isArray(data.tiles) ? data.tiles : [], usouDemo: false };
  } catch (err) {
    // sem back-end/chave (ex.: rodando local) → modo demonstração
    console.warn("Busca real indisponível, usando demonstração:", err);
    let results = MOCK_PROSPECTS.filter(p => params.fontes.includes(p.fonte));
    if (params.filtro === "sem-site") results = results.filter(p => !p.site);
    else if (params.filtro === "precisa") results = results.filter(p => !p.site || p.siteScore < 70);
    const prospects = results.map(p => ({ ...p, nicho: params.nicho, cidade: params.cidade || p.cidade }));
    return { prospects, tiles: [], usouDemo: true };
  }
}

async function runSearch(params) {
  $("#searchHint").hidden = true;
  const box = $("#searching"); box.hidden = false;
  const btn = $("#searchBtn"); if (btn) btn.disabled = true;

  let i = 0;
  $("#searchingText").textContent = SEARCH_STEPS[0];
  const timer = setInterval(() => {
    i = (i + 1) % SEARCH_STEPS.length;
    $("#searchingText").textContent = SEARCH_STEPS[i];
  }, 650);

  const seen = new Set();
  const { prospects, tiles, usouDemo } = await fetchSearch(params, null);
  const page0 = dedupPage(prospects, seen);

  clearInterval(timer);
  box.hidden = true;
  if (btn) btn.disabled = false;

  // guarda as páginas (levas) e as zonas restantes pra navegar sem repetir
  App.searchCtx = { params, pages: [page0], tilesAfter: [tiles], page: 0, seen };
  App.prospects = page0;
  App.searched = true;
  updateCounts();
  const scope = params.cidade || "sua busca";
  toast(usouDemo
    ? `Modo demonstração · ${page0.length} negócios`
    : `${page0.length} negócios · ${scope}`);
  if (App.activeView !== "busca") setView("busca");
  renderProspects();
  renderPagination();
}

/* Vai pra uma página carregada, ou busca a próxima ZONA (pula zonas vazias/repetidas). */
async function goToSearchPage(n) {
  const ctx = App.searchCtx;
  if (!ctx) return;
  if (n < ctx.pages.length) {
    ctx.page = n;
    App.prospects = ctx.pages[n];
    renderProspects(); renderPagination(); scrollMainTop();
    return;
  }
  let tiles = ctx.tilesAfter[ctx.tilesAfter.length - 1];
  if (!tiles || !tiles.length) return;

  const box = $("#searching"); if (box) box.hidden = false;
  $("#searchingText") && ($("#searchingText").textContent = "Buscando mais zonas da cidade…");

  // busca a próxima zona; se vier vazia ou só repetidos, pula pra próxima até achar algo
  let page = [];
  let rest = tiles;
  for (let guard = 0; guard < 12 && rest && rest.length; guard++) {
    const r = await fetchSearch(ctx.params, rest);
    rest = r.tiles || [];
    page = dedupPage(r.prospects, ctx.seen);
    if (page.length) break;
  }

  if (box) box.hidden = true;

  if (!page.length) {
    ctx.tilesAfter[ctx.tilesAfter.length - 1] = [];   // acabou
    renderPagination();
    toast("Acabaram os negócios novos nessa cidade.");
    return;
  }
  ctx.pages.push(page);
  ctx.tilesAfter.push(rest || []);
  ctx.page = ctx.pages.length - 1;
  App.prospects = page;
  renderProspects(); renderPagination(); scrollMainTop();
}

/* Barra de páginas: números das zonas carregadas + "Próxima" se houver mais zonas. */
function renderPagination() {
  const el = $("#pagination");
  if (!el) return;
  const ctx = App.searchCtx;
  const loaded = ctx ? ctx.pages.length : 0;
  const hasNext = ctx ? ((ctx.tilesAfter[loaded - 1] || []).length > 0) : false;
  if (!ctx || loaded === 0 || (loaded === 1 && !hasNext)) {
    el.hidden = true; el.innerHTML = ""; return;
  }
  el.hidden = false;
  let html = "";
  for (let i = 0; i < loaded; i++) {
    html += `<button class="page-btn${i === ctx.page ? " is-active" : ""}" data-page="${i}" type="button">${i + 1}</button>`;
  }
  if (hasNext) html += `<button class="page-btn page-btn--next" data-page="${loaded}" type="button">Próxima →</button>`;
  el.innerHTML = html;
  $$("#pagination .page-btn").forEach(b => b.addEventListener("click", () => goToSearchPage(Number(b.dataset.page))));
}

/* ============ PROSPECTS ============ */
function renderProspects() {
  const list = $("#prospectList");
  const empty = $("#prospectsEmpty");

  let items = App.prospects.filter(p => {
    if (App.prospectFilter === "sem-site" && p.site) return false;          // sem site real (inclui "só link")
    if (App.prospectFilter === "site-fraco" && !(!p.site && p.siteFraco)) return false; // só link
    if (App.prospectQuery && !p.nome.toLowerCase().includes(App.prospectQuery.toLowerCase())) return false;
    return true;
  });
  if (App.prospectSort === "nota") items = [...items].sort((a, b) => leadScore(b) - leadScore(a));

  // dica inicial some depois da 1ª busca; toolbar só com resultados; "vazio" só pós-busca sem resultado
  const hint = $("#searchHint"); if (hint) hint.hidden = App.searched;
  const toolbar = $("#prospectToolbar"); if (toolbar) toolbar.hidden = App.prospects.length === 0;
  empty.hidden = !(App.searched && App.prospects.length === 0);
  if (App.searched && !App.prospects.length) {
    empty.innerHTML = `<p>Nenhum negócio com esses filtros. Tente outra <b>cidade</b> ou deixe o filtro em <b>“Todos os negócios”</b>.</p>`;
  }
  list.innerHTML = items.map(cardProspect).join("");

  // resumo dos resultados (igual à "cara" do MIRA)
  const summary = $("#prospectSummary");
  if (summary) {
    const all = App.prospects;
    if (!all.length) { summary.hidden = true; }
    else {
      summary.hidden = false;
      const comTel  = all.filter(p => p.telefone).length;
      const fracos  = all.filter(p => !p.site && p.siteFraco).length;
      const semSite = all.filter(p => !p.site && !p.siteFraco).length;
      summary.innerHTML = `
        <span class="rs__item"><b>${all.length}</b> negócios</span>
        <span class="rs__item"><b>${comTel}</b> com telefone</span>
        <span class="rs__item rs__item--warn"><b>${fracos}</b> só link</span>
        <span class="rs__item rs__item--bad"><b>${semSite}</b> sem site</span>`;
    }
  }

  $$(".prospect", list).forEach(el =>
    el.addEventListener("click", () => openDrawer(el.dataset.id))
  );
}

function cardProspect(p) {
  const entry = App.crm[p.id];
  const inCrm = !!entry;
  const fraco = !p.site && !!p.siteFraco;   // só link (WhatsApp/Linktree) = oportunidade
  const siteTag = p.site
    ? (hasScore(p) ? (p.siteScore < 70 ? `<span class="tag tag--warn">Site ${p.siteScore}/100</span>` : `<span class="tag tag--src">Site ${p.siteScore}/100</span>`) : `<span class="tag tag--src">Com site</span>`)
    : (fraco ? `<span class="tag tag--warn">Só link</span>` : `<span class="tag tag--bad">Sem site</span>`);
  const crmTag = !inCrm ? "" : (entry.stage === "descartado"
    ? `<span class="tag tag--src">Descartado</span>`
    : `<span class="tag tag--good">No CRM</span>`);

  const score = leadScore(p), grade = leadGrade(score);
  const rank = App.prospectSort === "nota" ? leadRank(p) : null;
  const nota = notaStr(p);
  const avalTxt = nota ? `★ ${nota} · ${p.avaliacoes} aval.` : (p.avaliacoes ? `${p.avaliacoes} aval.` : "sem avaliações");

  return `
  <article class="prospect${inCrm && entry.stage === "descartado" ? " is-discarded" : ""}" data-id="${p.id}">
    <div class="prospect__main">
      <div class="prospect__name">${rank ? `<span class="rank">${rank.pos}º</span>` : ""}${p.nome} ${siteTag} ${crmTag}</div>
      <div class="prospect__why"><span class="why-dot why-dot--${gradeClass(grade)}"></span>${leadMotivo(p)}</div>
      <div class="prospect__meta">
        <span>${p.categoria}</span>
        <span>${avalTxt}</span>
        <span>${p.telefone ? `${p.telefone}${phoneKind(p) === "fixo" ? " (fixo)" : ""}` : "sem telefone"}</span>
      </div>
    </div>
    <div class="prospect__right">
      <div class="score score--${gradeClass(grade)}" title="Nota de oportunidade: quanto maior, melhor o lead pra vender um site">
        <div class="score__num">${score}</div>
        <div class="score__label">nota ${grade}</div>
      </div>
    </div>
  </article>`;
}

/* Projeção "depois do ARQHunter" (placeholder — vira dado real do back-end
   quando a gente medir o site atual E o site novo que você criar). */
function projectedScore(p) {
  if (typeof p.previewScore === "number") return p.previewScore; // MEDIDO (site novo real)
  if (!p.site) return 95;                 // sem site → site novo nasce forte
  return hasScore(p) ? Math.min(97, p.siteScore + 60) : null; // estimativa até medir
}
function improvedValue(nome) {
  const map = {
    "Site existe": "Novo site no ar",
    "Mobile": "100% responsivo",
    "Velocidade": "~1,0s",
    "SSL (cadeado)": "Ativo (HTTPS)",
    "SEO básico": "Títulos + metas ok",
    "Presença": "Site + Maps + Insta",
    "Agendamento online": "Online no site",
    "Agendamento": "Online no site",
    "Portfólio": "Portfólio no site",
    "Link na bio": "Site próprio",
    "Matrícula online": "Matrícula no site",
    "Cardápio online": "Cardápio rápido",
    "Busca de imóveis": "Busca rápida",
    "Design": "Design atual 2026"
  };
  return map[nome] || "Resolvido";
}

/* Resumo de uma linha do lead (por que vale a pena), estilo Escute. */
function leadInsight(p) {
  const nota = notaStr(p);
  const aval = p.avaliacoes || 0;
  const social = aval >= 100
    ? `tem ${aval} avaliações${nota ? ` (${nota}★)` : ""} — cliente não falta`
    : (aval ? `tem ${aval} avaliações${nota ? ` (${nota}★)` : ""}` : "ainda tem poucas avaliações");
  let site;
  if (!p.site) site = p.siteFraco ? "não tem site de verdade (só um link)" : "não tem site";
  else if (hasScore(p)) site = p.siteScore < 50 ? `site lento/fraco (${p.siteScore}/100)`
    : (p.siteScore < 90 ? `site dá pra melhorar (${p.siteScore}/100)` : `site bom (${p.siteScore}/100)`);
  else site = "site ainda não medido";
  return `${site.charAt(0).toUpperCase()}${site.slice(1)}, mas ${social}.`;
}

/* Monta um prompt pronto pra você colar numa conversa do Claude (pelo conector,
   sem gastar a chave da API). */
function buildClaudePrompt(p) {
  const nota = notaStr(p);
  const diag = (p.diagnostico || []).map(d => `${d.nome}: ${d.valor}`).join("; ");
  return [
    "Você é meu copiloto de prospecção (skadi). Escreva uma mensagem curta de WhatsApp pra abordar este lead — tom brasileiro, consultivo, sem parecer spam, terminando com uma pergunta pra falar com o responsável.",
    "",
    `Negócio: ${p.nome}`,
    `Categoria: ${p.categoria}${p.cidade ? ` · ${p.cidade}` : ""}`,
    `Site: ${p.site || (p.siteFraco ? `sem site de verdade (só ${p.siteFraco})` : "sem site")}${(p.site && hasScore(p)) ? ` — score ${p.siteScore}/100` : ""}`,
    `Avaliações: ${p.avaliacoes || 0}${nota ? ` (${nota}★ no Google)` : ""}`,
    diag ? `Diagnóstico: ${diag}` : "",
    p.nomeDono ? `Dono: ${p.nomeDono}` : "",
    p.anotacoes ? `Anotações: ${p.anotacoes}` : "",
    "",
    `Nota de oportunidade: ${leadScore(p)} (${leadGrade(leadScore(p))}) — ${leadMotivo(p)}`,
    `Gancho: ${leadHook(p)}`,
    getSender() ? `Quem assina: ${getSender()}` : "",
    "",
    "Ângulo: ofereça um diagnóstico rápido + uma prévia de um site novo (mais rápido e bonito), sem compromisso."
  ].filter(Boolean).join("\n");
}

/* Templates do skadi (aba Templates) — o pedido do "Gerar site" sugere os que
   mais combinam com o tipo de negócio, e o Claude escolhe olhando o site atual. */
const TEMPLATES = [
  { slug: "arquitetura",         nome: "Studio Lume",       tags: "arquitet interior design", desc: "escritório de arquitetura e interiores, editorial e minimalista" },
  { slug: "arquitetura-traco",   nome: "Traço",             tags: "arquitet constru engenh alto padrão casa", desc: "arquitetura e construção de casas, escuro e sofisticado, abertura que vira do croqui pra foto, galeria em movimento" },
  { slug: "arquitetura-aurora",  nome: "Aurora",            tags: "arquitet alto padrão",     desc: "arquitetura de alto padrão, cards arredondados, carrossel de projetos, moderno" },
  { slug: "interiores-atrio",    nome: "Átrio",             tags: "interior design reforma",  desc: "interiores e reforma, quente e editorial, títulos fortes, portfólio grande" },
  { slug: "interiores-oliva",    nome: "Oliva",             tags: "interior móve mobili marcenar", desc: "interiores e mobiliário autoral, verde-oliva, serifa elegante" },
  { slug: "interiores-sereno",   nome: "Sereno",            tags: "interior arquitet design", desc: "interiores minimalista, calmo, fotos grandes, muito respiro" },
  { slug: "interiores-abrigo",   nome: "Abrigo",            tags: "interior arquitet luxo",   desc: "interiores de luxo, tipografia enorme, fotos em tela cheia" },
  { slug: "construtora",         nome: "Marco Zero",        tags: "constru incorpor empreend", desc: "construtora e incorporadora, empreendimentos, agende uma visita" },
  { slug: "construtora-brava",   nome: "Brava",             tags: "constru obra empreit incorpor", desc: "obras e incorporação, industrial, laranja e preto, títulos gigantes" },
  { slug: "engenharia",          nome: "EstruturaPro",      tags: "engenh estrutur laudo projeto topograf", desc: "projetos, laudos e gerenciamento de obra, técnico, azul" },
  { slug: "reforma-refaz",       nome: "Refaz",             tags: "reforma pedreiro pintur manuten", desc: "reformas de cozinha, banheiro e casa, antes e depois" },
  { slug: "imobiliaria-morada",  nome: "Morada",            tags: "imobili corretor imóve imove", desc: "imobiliária com vitrine de imóveis e filtro venda/aluguel" },
  { slug: "esquadrias",          nome: "Alumix",            tags: "esquadri alumín alumin vidra vidro pvc janela", desc: "alumínio, PVC e vidro, industrial clean, foco no produto" },
  { slug: "materiais",           nome: "Casa Forte",        tags: "material depósito deposito construção loja", desc: "loja e depósito de material, comercial, categorias e ofertas" }
];
function suggestTemplates(p, n = 3) {
  const cat = `${p.categoria || ""} ${p.nome || ""}`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const norm = (t) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  const scored = TEMPLATES.map((t, i) => ({ t, i, s: norm(t.tags).split(/\s+/).filter(w => w && cat.includes(w)).length }));
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  const top = scored.filter(x => x.s > 0).slice(0, n).map(x => x.t);
  return top.length ? top : TEMPLATES.slice(0, n);     // sem pista: os de arquitetura
}

/* Prompt pra gerar o SITE no Claude Code (via conector MCP): reconstrói e publica. */
function buildSitePrompt(p) {
  const slug = (p.nome || "cliente").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "cliente";
  const base = "https://arqhunter.vercel.app";        // o Claude/Codex abre os templates no site no ar
  const tpls = suggestTemplates(p);
  return [
    `Use o conector skadi. Gere o site do lead "${p.nome}" (lead_id: ${p.id}).`,
    "1) Chame ver_lead com esse lead_id pra pegar os dados, a referência e o guia de geração.",
    siteUrl(p)
      ? `2) REAPROVEITE o site atual dele (${siteUrl(p)}): mesmo logo, cores, tipografia (as mesmas fontes, ou a mais parecida no Google Fonts), textos e fotos reais. Só mais bonito e rápido.`
      : "2) Ele não tem site: monte do zero com os dados do lead.",
    "3) Escolha UM destes templates do skadi como base de layout e estrutura (abra o link pra ver). Escolha o que mais combina com o tipo de negócio" + (siteUrl(p) ? " e com o estilo do site atual dele" : "") + ", e me diga qual escolheu e por quê. Se o lead tiver referência anexada, ela manda mais que o template:",
    ...tpls.map(t => `   • ${t.nome} — ${base}/templates/${t.slug}/ — ${t.desc}`),
    "   Do template, use a estrutura, as seções e o estilo; o conteúdo (nome, textos, fotos, contatos" + (siteUrl(p) ? ", logo e cores" : "") + ") é todo do lead.",
    "4) Gere 1 arquivo HTML (CSS e JS inline), rápido e mobile-first (PageSpeed 90+).",
    `5) Publique com publicar_site (lead_id: ${p.id}, slug: ${slug}) e me devolva a URL.`
  ].join("\n");
}
window.skadiSitePrompt = buildSitePrompt;       // usado pela janela do WhatsApp ("Querem ver a prévia")
window.skadiSuggestTemplates = suggestTemplates;

/* Exclui o lead do CRM (memória + Supabase). */
async function crmDelete(id) {
  const sb = window.ARQHUNTER_SB;
  delete App.crm[id];
  updateCounts(); renderProspects(); renderBoard();
  if (App.activeView === "painel") renderDashboard();
  closeDrawer();
  toast("Lead excluído.");
  if (!sb) return;
  try {
    const { data: { session } } = await sb.auth.getSession();
    const uid = session && session.user && session.user.id;
    if (!uid) return;
    await sb.from("crm_leads").delete().match({ owner: uid, ext_id: id });
  } catch (e) { console.warn("CRM excluir:", e.message || e); }
}

/* ============ DRAWER (ficha do lead) ============ */
const esc = (t) => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
function addDaysIso(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
const stageIndex = (st) => CRM_STAGES.findIndex(s => s.id === st);
const STAGE_SHORT = { novo: "Novo", diagnostico: "Diagnóstico", abordado: "Abordado", conversa: "Conversa", followup: "Follow-up", fechado: "Fechado" };

function openDrawer(id, tab = "geral") {
  // procura na última busca; se não achar, pega do CRM (negócio já salvo)
  const p = App.prospects.find(x => x.id === id) || (App.crm[id] && App.crm[id].prospect);
  if (!p) return;
  $("#drawer").dataset.id = id;
  viewsLoad();                                          // atualiza "abriu a prévia N vezes"

  const temDiag = Array.isArray(p.diagnostico) && p.diagnostico.length > 0;
  const proj = projectedScore(p);
  const nota = notaStr(p);
  const site = siteUrl(p);
  const entry = App.crm[id];
  const inCrm = !!entry;
  const stage = entry?.stage || "";
  const descartado = stage === "descartado";

  /* ---- diagnóstico do site (igual antes) ---- */
  let diagnosticoHtml;
  if (temDiag) {
    const now = p.site ? p.siteScore : 0;
    const delta = (proj != null) ? proj - now : null;
    const diagRows = p.diagnostico.map(d => `
      <div class="diag__row">
        <span class="diag__dot diag__dot--${d.status}"></span>
        <span class="diag__name">${d.nome}</span>
        <span class="diag__val">${d.valor}</span>
        <span class="diag__after">→ ${improvedValue(d.nome)}</span>
      </div>`).join("");
    diagnosticoHtml = `
      <div class="section-label">Diagnóstico — hoje × depois</div>
      <div class="compare">
        <div class="compare__col compare__col--now">
          <div class="compare__cap">Site hoje</div>
          <div class="compare__score">${p.site ? now : "—"}<small>/100</small></div>
        </div>
        <div class="compare__col compare__col--after">
          <div class="compare__cap">Com o skadi ${typeof p.previewScore === "number" ? "(medido)" : "(estimado)"}</div>
          <div class="compare__score">${proj}<small>/100</small></div>
          ${delta != null ? `<div class="compare__delta">▲ +${delta} pts</div>` : ""}
        </div>
      </div>
      <div class="diag">${diagRows}</div>`;
  } else {
    const fraco = !p.site && p.siteFraco;
    diagnosticoHtml = `
      <div class="section-label">Diagnóstico do site</div>
      <div class="diag-pending">
        ${p.site
          ? `Site encontrado: <a href="${site}" target="_blank" rel="noopener">${p.site.replace(/^https?:\/\//, "")}</a>.<br>Meça agora pra ver o score real e o “hoje × depois”.<div style="margin-top:12px"><button class="btn btn--sm btn--brand medir-btn" type="button">⚡ Medir site (~20s)</button></div>`
          : (fraco
              ? `Este negócio <b>não tem site de verdade</b> — só um link (<a href="${p.siteFraco}" target="_blank" rel="noopener">${p.siteFraco.replace(/^https?:\/\//, "").slice(0, 40)}…</a>). Oportunidade clara pra criar um site profissional. 🎯`
              : `Este negócio <b>não tem site</b> — oportunidade clara pra criar um do zero. 🎯`)}
      </div>`;
  }

  /* ---- prévia / referência (igual antes) ---- */
  const refHtml = `
    <div class="siteref">
      <span class="field__label">Gerar o site novo</span>
      <div class="ai-row">
        <button class="btn btn--sm btn--claude" id="genSiteBtn" type="button" data-ai="claude"><span class="ai-ico ai-ico--claude" aria-hidden="true"></span> Gerar site no Claude</button>
        <button class="btn btn--sm btn--codex" id="genSiteCodexBtn" type="button" data-ai="codex"><span class="ai-ico ai-ico--codex" aria-hidden="true"></span> Gerar site no Codex</button>
      </div>
      <p class="siteref__hint">Copia um pedido pronto e abre o app. Cole numa conversa nova (Cmd+V) com o conector skadi ligado: ele gera o site, publica e a prévia aparece sozinha aqui. Sem gastar API. <a href="#" class="mcp-open-link">Conectar Claude / Codex</a></p>
      <div class="siteref__div"></div>
      <span class="field__label">Referência pro site novo</span>
      <input class="field__input" id="refLink" placeholder="Cole um link de referência (site que você curtiu)…" value="${esc(p.refLink || "")}" />
      <div class="siteref__row">
        <label class="btn btn--sm btn--ghost" for="refFile">📎 Anexar imagem</label>
        <input type="file" id="refFile" accept="image/*" hidden />
        <span class="siteref__name" id="refFileName">${p.refImageUrl ? "imagem anexada ✓" : ""}</span>
      </div>
      ${p.refImageUrl ? `<a href="${p.refImageUrl}" target="_blank" rel="noopener"><img src="${p.refImageUrl}" class="siteref__thumb" alt="referência" /></a>` : ""}
      <button class="btn btn--sm btn--brand btn--block" id="refSaveBtn">Salvar referência</button>
      <p class="siteref__hint">Fica salvo no negócio (entra no seu CRM). Na hora de gerar o site, eu uso essa referência.</p>

      <div class="siteref__div"></div>
      <span class="field__label">Prévia do site novo</span>
      <input class="field__input" id="previewUrl" placeholder="Cole o link da prévia gerada (arqhunter.vercel.app/p/…)" value="${esc(p.previewUrl || "")}" />
      <button class="btn btn--sm btn--block" id="previewSaveBtn">Salvar prévia</button>
      ${p.previewUrl ? `
      <div class="siteref__row">
        <a class="btn btn--sm btn--brand" href="${p.previewUrl}" target="_blank" rel="noopener">🔗 Abrir prévia</a>
        <button class="btn btn--sm btn--ghost" id="medirNovoBtn">⚡ Medir site novo</button>
      </div>
      ${viewsLine(p)}
      ${openReqs(p.previewUrl) ? `
      <div class="req-note">💬 O cliente pediu <b>${openReqs(p.previewUrl)} ${openReqs(p.previewUrl) === 1 ? "ajuste" : "ajustes"}</b> no site. Abra o editor, aba <b>Pedidos</b>.</div>` : ""}
      ${previewSlug(p.previewUrl) ? `
      <a class="btn btn--sm btn--block editsite-btn" href="editor.html?slug=${previewSlug(p.previewUrl)}" target="_blank" rel="noopener">✏️ Editar site · mandar pro cliente revisar</a>` : ""}
      ${typeof p.previewScore === "number"
        ? `<p class="siteref__hint">✅ Site novo: <b style="color:var(--good)">${p.previewScore}/100</b>${hasScore(p) ? ` &nbsp;·&nbsp; hoje <b>${p.siteScore}</b> → depois <b style="color:var(--good)">${p.previewScore}</b>` : ""}</p>`
        : `<p class="siteref__hint">Clique em “Medir site novo” pra preencher o “depois” real.</p>`}
      ` : ""}
    </div>`;

  /* ---- nota de oportunidade ---- */
  const parts = leadScoreParts(p);
  const score = parts.total, grade = leadGrade(score);
  const rank = leadRank(p);
  const lgC = 226.19;                                   // circunferência do anel (2π·36)
  const lgOff = (lgC * (1 - score / 100)).toFixed(1);
  const kind = phoneKind(p);
  const digits = phoneDigits(p);
  const canal = leadCanal(p);

  /* ---- barra de etapas ---- */
  const curIdx = stageIndex(stage);
  const stepperHtml = descartado
    ? `<div class="discard-banner">Descartado${p.descarteMotivo ? ` · ${esc(p.descarteMotivo)}` : ""}
         <button class="btn btn--sm" id="reativarBtn" type="button">Reativar</button></div>`
    : `<div class="stepper">
        <div class="stepper__track">
          ${CRM_STAGES.map((s, i) => `
            <button class="stepper__dot${i <= curIdx ? " is-done" : ""}${i === curIdx ? " is-current" : ""}" data-stage="${s.id}" type="button" title="${s.label}">
              <span>${STAGE_SHORT[s.id] || s.label}</span>
            </button>`).join("")}
        </div>
        <div class="discard">
          <button class="discard__btn" id="discardBtn" type="button">Descartar ▾</button>
          <div class="discard__menu" id="discardMenu" hidden>
            ${DESCARTE_MOTIVOS.map(m => `<button type="button" data-motivo="${esc(m)}">${esc(m)}</button>`).join("")}
          </div>
        </div>
      </div>`;

  /* ---- Visão geral ---- */
  const bar = (v, max) => `<span class="wbar"><i style="width:${Math.round(v / max * 100)}%"></i></span>`;
  const siteFato = !p.site
    ? (p.siteFraco ? `Só ${siteFracoTipo(p)}` : "Sem site próprio")
    : (hasScore(p) ? `${p.siteScore}/100 no celular` : "Tem site (a medir)");
  const geralHtml = `
    <div class="hook">
      <div class="hook__head"><span class="hook__label">Gancho da abordagem</span>
        <button class="hook__copy" id="hookCopy" type="button" title="Copiar">⧉</button></div>
      <p class="hook__txt">${esc(leadHook(p))}</p>
    </div>

    <div class="whyscore">
      <div class="whyscore__title">Por que nota ${score} (${grade})</div>
      <div class="whyscore__row"><span>Precisa de site</span>${bar(parts.site, 45)}<b>${parts.site}/45</b></div>
      <div class="whyscore__row"><span>Reputação no Google</span>${bar(parts.reputacao, 35)}<b>${parts.reputacao}/35</b></div>
      <div class="whyscore__row"><span>Dá pra contatar</span>${bar(parts.contato, 20)}<b>${parts.contato}/20</b></div>
    </div>

    <div class="facts">
      <div class="fact">
        <span class="fact__label">Reputação no Google</span>
        <b class="fact__val">${nota ? `${nota.replace(".", ",")} ★` : "—"}</b>
        <span class="fact__sub">${p.avaliacoes ? `${p.avaliacoes} avaliações` : "Sem avaliações visíveis"}</span>
      </div>
      <div class="fact">
        <span class="fact__label">Site</span>
        <b class="fact__val">${siteFato}</b>
        <span class="fact__sub">${p.site ? p.site.replace(/^https?:\/\//, "").slice(0, 32) : "Oportunidade de site novo"}</span>
      </div>
      <div class="fact">
        <span class="fact__label">Contato</span>
        <b class="fact__val">${p.telefone || "Sem telefone"}</b>
        <span class="fact__sub">${kind === "celular" ? "Celular (tem WhatsApp)" : kind === "fixo" ? "Fixo (sem WhatsApp)" : "Não encontrado no Google"}</span>
      </div>
      <div class="fact">
        <span class="fact__label">Instagram</span>
        <b class="fact__val">${p.instagram ? esc(p.instagram) : "Não conferido"}</b>
        <span class="fact__sub">${p.instagram ? "Perfil encontrado" : "Confira antes de abordar"}</span>
      </div>
    </div>

    <div class="decisor">
      <span class="field__label">Quem decide</span>
      <div class="owner-row">
        <input class="field__input" id="ownerName" placeholder="Nome do dono ou responsável" value="${esc(p.nomeDono || "")}" />
      </div>
      <p class="decisor__canal">Canal indicado: <b>${canal.canal}</b> — ${canal.dica}</p>
    </div>

    <div class="crm-quick crm-quick--one">
      <div class="field">
        <span class="field__label">Próximo contato</span>
        <input class="field__input" type="date" id="proxContato" value="${p.proximoContato || ""}" />
        <div class="chips-row">
          <button class="datechip" data-days="1" type="button">Amanhã</button>
          <button class="datechip" data-days="3" type="button">3 dias</button>
          <button class="datechip" data-days="7" type="button">1 semana</button>
        </div>
      </div>
    </div>
    <div class="field">
      <span class="field__label">Anotações</span>
      <textarea class="field__input" id="notas" rows="2" placeholder="O que o dono disse, o que ele quer, quando ligar…">${esc(p.anotacoes || "")}</textarea>
    </div>`;

  /* ---- WhatsApp ---- */
  const seq = p.seq || {};
  const base = seq.d0 || null;
  const seqHtml = leadSequence(p).map(st => {
    const sent = seq[st.id];
    const planned = base && st.dia > 0 ? addDaysIso(base, st.dia) : null;
    const status = sent ? `<span class="seq__status is-sent">✓ Enviada em ${fmtDia(sent)}</span>`
      : (planned ? `<span class="seq__status${planned <= isoDate(0) ? " is-due" : ""}">${planned <= isoDate(0) ? "Mandar hoje" : `Previsto ${fmtDia(planned)}`}</span>`
        : `<span class="seq__status">A enviar</span>`);
    return `
      <div class="seq${sent ? " is-sent" : ""}" data-step="${st.id}">
        <div class="seq__head"><b>${st.titulo}</b><span class="seq__day">dia ${st.dia}</span>${status}</div>
        <p class="seq__goal">${st.objetivo}</p>
        <textarea class="bubble" rows="3">${esc(st.texto)}</textarea>
        <div class="seq__actions">
          ${kind === "celular" ? `<button class="btn btn--sm btn--wa seq-wa" type="button">Abrir no WhatsApp</button>` : ""}
          <button class="btn btn--sm seq-copy" type="button">Copiar</button>
          <button class="btn btn--sm ${sent ? "btn--ghost" : "btn--brand"} seq-mark" type="button">${sent ? "Desmarcar" : "✓ Marcar como enviada"}</button>
        </div>
      </div>`;
  }).join("");
  const repliesHtml = leadReplies(p).map(r => `
      <details class="reply">
        <summary>${r.titulo}</summary>
        <textarea class="bubble" rows="3">${esc(r.texto)}</textarea>
        <div class="seq__actions">
          ${kind === "celular" ? `<button class="btn btn--sm btn--wa seq-wa" type="button">Abrir no WhatsApp</button>` : ""}
          <button class="btn btn--sm seq-copy" type="button">Copiar</button>
        </div>
      </details>`).join("");
  const waHtml = `
    <div class="sender-row">
      <span class="field__label">Seu nome nas mensagens</span>
      <input class="field__input" id="senderName" placeholder="Ex.: Lucas, da ODI" value="${esc(getSender())}" />
    </div>
    <div class="wa-goal${kind === "celular" ? "" : " is-warn"}">
      <b>${kind === "celular" ? "WhatsApp" : "Sem WhatsApp"}</b>
      <span>${kind === "celular" ? "Celular encontrado no Google." : (kind === "fixo" ? "Só tem fixo — peça o número direto na ligação." : "Sem telefone — use Instagram ou o Maps.")}</span>
      <span class="wa-goal__obj">Objetivo: conseguir um “pode mandar” e transformar a resposta numa prévia do site aceita.</span>
    </div>
    ${App.crm[p.id] && kind === "celular" ? `
    <div class="wa-file">
      <span class="field__label">📎 Mandar arquivo no WhatsApp</span>
      <small>Proposta, orçamento ou contrato (imagem ou PDF, até 3 MB). Sai pelo WhatsApp do robô, na conversa com ${esc(p.nome)}.</small>
      <input class="field__input" id="waFileIn" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" />
      <textarea class="field__input" id="waFileCap" rows="3" placeholder="Legenda (opcional)">Segue a proposta do site novo 👇 Qualquer dúvida é só me chamar por aqui.</textarea>
      <button class="btn btn--sm btn--brand btn--block" id="waFileBtn" type="button">Mandar no WhatsApp</button>
    </div>` : ""}
    ${seqHtml}
    <div class="section-label">Depois do primeiro contato</div>
    ${repliesHtml}
    <div class="seq__claude">
      <button class="btn btn--sm btn--claude btn--block" id="claudeBtn" type="button"><span class="ai-ico ai-ico--claude" aria-hidden="true"></span> Escrever outra no Claude <small>sem usar a chave</small></button>
    </div>`;

  /* ---- Ligação ---- */
  const call = leadCallScript(p);
  const callHtml = `
    <div class="callnav">${call.etapas.map(e => `<button class="callnav__chip" data-go="call-${e.id}" type="button">${e.titulo}</button>`).join("")}</div>
    <div class="callcard">
      <div class="callcard__title">Antes de ligar</div>
      <div class="callnum"><b>${esc(call.antes.numero)}</b>${call.antes.tipo ? `<span>${call.antes.tipo}</span>` : ""}
        ${digits ? `<a class="btn btn--sm btn--brand" href="tel:+55${digits}">📞 Ligar</a>` : ""}</div>
      <div class="callrow"><span>Pergunte por</span><b>${esc(call.antes.quem)}</b></div>
      <div class="callrow"><span>Objetivo</span><b>${call.antes.objetivo}</b></div>
      ${call.antes.alertas.length ? `<ul class="alerts">${call.antes.alertas.map(a => `<li>${esc(a)}</li>`).join("")}</ul>` : ""}
    </div>
    ${call.etapas.map(e => `
      <div class="callcard" id="call-${e.id}">
        <div class="callcard__title">${e.titulo}<button class="hook__copy call-copy" type="button" title="Copiar">⧉</button></div>
        <p class="callcard__txt">${esc(e.texto)}</p>
      </div>`).join("")}
    <div class="section-label">Objeções comuns</div>
    ${leadObjections(p).map(o => `
      <details class="reply">
        <summary>“${esc(o.q)}”</summary>
        <p class="callcard__txt">${esc(o.a)}</p>
      </details>`).join("")}`;

  $("#drawerInner").innerHTML = `
    <div class="drawer__head">
      <h2 class="drawer__title">${p.nome}</h2>
      <button class="drawer__close" id="drawerClose">×</button>
    </div>
    <div class="drawer__meta">
      <span>${p.categoria}${p.cidade ? " · " + p.cidade : ""}${rank ? ` · <b>${rank.pos}º de ${rank.total}</b> no ranking` : ""}</span>
    </div>

    <div class="lead-top">
      <div class="lead-gauge score--${gradeClass(grade)}" title="Nota de oportunidade">
        <svg viewBox="0 0 84 84" aria-hidden="true">
          <defs>
            <linearGradient id="lgGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#d44afe"/><stop offset="1" stop-color="#002fff"/>
            </linearGradient>
          </defs>
          <circle class="lg-track" cx="42" cy="42" r="36"/>
          <circle class="lg-arc" cx="42" cy="42" r="36" stroke="url(#lgGrad)" stroke-dasharray="${lgC}" stroke-dashoffset="${lgOff}" transform="rotate(-90 42 42)"/>
        </svg>
        <div class="lg-center"><b>${score}</b><small>nota ${grade}</small></div>
      </div>
      <div class="lead-top__right">
        <div class="lead-insight">${leadMotivo(p)}</div>
        <div class="lead-links">
          ${digits ? `<a class="lead-link lead-link--call" href="tel:+55${digits}">📞 ${p.telefone}</a>` : ""}
          ${kind === "celular" && p.whatsapp ? `<button class="lead-link" id="waIco" type="button">🟢 WhatsApp</button>` : ""}
          ${p.instagram ? `<button class="lead-link" id="igIco" type="button">📸 Instagram</button>` : ""}
          ${p.site ? `<button class="lead-link" id="siteIco" type="button">🌐 Site</button>` : ""}
          ${p.mapsUrl ? `<button class="lead-link" id="mapsIco" type="button">📍 Maps</button>` : ""}
        </div>
      </div>
    </div>

    ${stepperHtml}

    <div class="lead-tabs" id="tabs">
      <button class="lead-tab" data-tab="geral" type="button">Visão geral</button>
      <button class="lead-tab" data-tab="wa" type="button">WhatsApp</button>
      <button class="lead-tab" data-tab="call" type="button">Ligação</button>
      <button class="lead-tab" data-tab="diag" type="button">Diagnóstico</button>
      <button class="lead-tab" data-tab="prev" type="button">Prévia${openReqs(p.previewUrl) ? ` <span class="tab-req">${openReqs(p.previewUrl)}</span>` : ""}</button>
    </div>

    <div class="lead-panel" data-panel="geral">${geralHtml}</div>
    <div class="lead-panel" data-panel="wa">${waHtml}</div>
    <div class="lead-panel" data-panel="call">${callHtml}</div>
    <div class="lead-panel" data-panel="diag">${diagnosticoHtml}</div>
    <div class="lead-panel" data-panel="prev">${refHtml}</div>

    <div class="drawer__foot">
      ${!inCrm
        ? `<button class="btn btn--primary btn--block" id="toCrmBtn" type="button">Adicionar ao CRM</button>`
        : `<div class="foot-row">
            ${stageIndex(stage) < stageIndex("abordado") && !descartado ? `<button class="btn btn--sm" id="prospectadoBtn" type="button">✓ Marcar como prospectado</button>` : ""}
            <button class="btn btn--sm btn--danger" id="excluirBtn" type="button">🗑 Excluir lead</button>
          </div>`}
    </div>
  `;

  /* ===== comportamento ===== */
  const root = $("#drawerInner");
  $("#drawerClose").addEventListener("click", closeDrawer);

  // salva o lead (cria no CRM se preciso) e atualiza as telas
  function persist(newStage) {
    if (!App.crm[p.id]) App.crm[p.id] = { stage: newStage || "novo", prospect: p };
    else if (newStage) App.crm[p.id].stage = newStage;
    App.crm[p.id].prospect = p;
    crmSave(App.crm[p.id]);
    updateCounts(); renderProspects(); renderBoard();
    if (App.activeView === "painel") renderDashboard();
  }
  // sobe de etapa, mas nunca rebaixa (ex.: "Em conversa" não volta pra "Abordados")
  const stageAtLeast = (target) => {
    const cur = App.crm[p.id]?.stage;
    return (cur && cur !== "descartado" && stageIndex(cur) >= stageIndex(target)) ? cur : target;
  };
  const activeTab = () => $("#tabs .lead-tab.is-active")?.dataset.tab || "geral";
  const reopen = () => { const t = activeTab(), y = $("#drawer").scrollTop; openDrawer(p.id, t); $("#drawer").scrollTop = y; };

  // campos rápidos (nome do dono, anotações, próximo contato)
  function syncQuick() {
    p.nomeDono = ($("#ownerName")?.value || "").trim() || null;
    p.anotacoes = ($("#notas")?.value || "") || null;
    p.proximoContato = $("#proxContato")?.value || null;
    if (App.crm[p.id]) { App.crm[p.id].prospect = p; crmSave(App.crm[p.id]); renderBoard(); }
  }

  // abas
  const showTab = (name) => {
    $$("#tabs .lead-tab").forEach(x => x.classList.toggle("is-active", x.dataset.tab === name));
    $$(".lead-panel", root).forEach(pane => pane.classList.toggle("is-active", pane.dataset.panel === name));
  };
  $$("#tabs .lead-tab").forEach(t => t.addEventListener("click", () => showTab(t.dataset.tab)));
  showTab(tab);

  // atalhos de contato
  $("#siteIco")?.addEventListener("click", () => window.open(siteUrl(p), "_blank"));
  $("#waIco")?.addEventListener("click", () => window.open(`https://wa.me/${p.whatsapp}`, "_blank"));
  $("#igIco")?.addEventListener("click", () => window.open("https://instagram.com/" + p.instagram.replace("@", ""), "_blank"));
  $("#mapsIco")?.addEventListener("click", () => window.open(p.mapsUrl, "_blank"));

  // etapas e descarte
  $$(".stepper__dot", root).forEach(b => b.addEventListener("click", () => {
    persist(b.dataset.stage); reopen();
    toast(`${p.nome} → ${CRM_STAGES.find(s => s.id === b.dataset.stage)?.label}`);
  }));
  $("#discardBtn")?.addEventListener("click", () => { $("#discardMenu").hidden = !$("#discardMenu").hidden; });
  $$("#discardMenu button").forEach(b => b.addEventListener("click", () => {
    p.descarteMotivo = b.dataset.motivo;
    p.proximoContato = null;
    persist("descartado");
    closeDrawer();
    toast(`${p.nome} descartado (${b.dataset.motivo}).`);
  }));
  $("#reativarBtn")?.addEventListener("click", () => {
    delete p.descarteMotivo;
    persist("novo"); reopen();
    toast("Lead reativado.");
  });

  // gancho
  $("#hookCopy")?.addEventListener("click", () => { navigator.clipboard?.writeText(leadHook(p)); toast("Gancho copiado."); });

  // campos rápidos
  $("#proxContato")?.addEventListener("change", syncQuick);
  $("#notas")?.addEventListener("change", syncQuick);
  $("#ownerName")?.addEventListener("change", () => { syncQuick(); reopen(); });   // nome entra nas mensagens
  $$(".datechip", root).forEach(ch => ch.addEventListener("click", () => {
    $("#proxContato").value = isoDate(Number(ch.dataset.days));
    $$(".datechip", root).forEach(x => x.classList.toggle("is-on", x === ch));
    syncQuick();
  }));

  // WhatsApp: seu nome, copiar, abrir, marcar como enviada
  $("#senderName")?.addEventListener("change", (e) => { setSender(e.target.value); reopen(); toast("Seu nome foi salvo nas mensagens."); });
  $$(".seq-copy", root).forEach(b => b.addEventListener("click", () => {
    const txt = b.closest(".seq, .reply").querySelector(".bubble").value;
    navigator.clipboard?.writeText(txt); toast("Mensagem copiada.");
  }));
  $$(".seq-wa", root).forEach(b => b.addEventListener("click", () => {
    const txt = b.closest(".seq, .reply").querySelector(".bubble").value;
    window.open(`https://wa.me/${p.whatsapp}?text=${encodeURIComponent(txt)}`, "_blank");
  }));
  $$(".seq-mark", root).forEach(b => b.addEventListener("click", () => {
    const step = b.closest(".seq").dataset.step;
    p.seq = p.seq || {};
    let next = null;
    if (p.seq[step]) delete p.seq[step];
    else {
      p.seq[step] = isoDate(0);
      if (step === "d0") { next = stageAtLeast("abordado"); p.proximoContato = isoDate(3); }
      if (step === "d3") { next = stageAtLeast("followup"); p.proximoContato = isoDate(4); }
      if (step === "d7") p.proximoContato = null;
    }
    persist(next); reopen();
    toast(p.seq[step] ? (p.proximoContato ? `Enviada ✓ Próximo contato: ${fmtDia(p.proximoContato)}` : "Enviada ✓ Sequência encerrada.") : "Marcação desfeita.");
  }));
  // mandar arquivo (proposta) pelo WhatsApp do robô
  $("#waFileBtn")?.addEventListener("click", async () => {
    const f = $("#waFileIn").files && $("#waFileIn").files[0];
    if (!f) return toast("Escolha a imagem ou o PDF primeiro.");
    if (f.size > 3 * 1024 * 1024) return toast("Arquivo grande demais (máx. 3 MB).");
    if (!confirm(`Mandar "${f.name}" pra ${p.nome} no WhatsApp agora?`)) return;
    const btn = $("#waFileBtn"); btn.disabled = true; btn.textContent = "Mandando…";
    try {
      const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(f); });
      const { data: { session } } = await window.ARQHUNTER_SB.auth.getSession();
      const r = await fetch("/api/wa?a=sendfile", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session && session.access_token}` },
        body: JSON.stringify({ ext_id: p.id, data, mime: f.type, name: f.name, caption: $("#waFileCap").value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
      toast(`Enviado pra ${p.nome} no WhatsApp. 📎`);
      $("#waFileIn").value = "";
    } catch (e) { toast("Não foi: " + e.message); }
    btn.disabled = false; btn.textContent = "Mandar no WhatsApp";
  });

  $("#claudeBtn")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(buildClaudePrompt(p)); } catch (e) {}
    window.open("https://claude.ai/new", "_blank");
    toast("Prompt copiado — cola no Claude (sem gastar a chave). ✦");
  });

  // Ligação: atalhos das etapas e copiar
  $$(".callnav__chip", root).forEach(c => c.addEventListener("click", () =>
    document.getElementById(c.dataset.go)?.scrollIntoView({ behavior: "smooth", block: "start" })));
  $$(".call-copy", root).forEach(b => b.addEventListener("click", () => {
    navigator.clipboard?.writeText(b.closest(".callcard").querySelector(".callcard__txt").textContent);
    toast("Roteiro copiado.");
  }));

  // gerar site no Claude
  ["#genSiteBtn", "#genSiteCodexBtn"].forEach(sel => $(sel)?.addEventListener("click", async (e) => {
    const which = e.currentTarget.dataset.ai;            // claude | codex
    const name = which === "codex" ? "Codex" : "Claude";
    const text = buildSitePrompt(p);
    try { await navigator.clipboard.writeText(text); } catch (err) { window.prompt("Copie o pedido:", text); }
    toast(`Pedido copiado! Abrindo o ${name}… cole numa conversa nova (Cmd+V). ✦`);
    const link = document.createElement("a");          // abre o app (claude:// ou codex://)
    link.href = which + "://";
    link.click();
  }));

  // medir o site atual
  $(".medir-btn", root)?.addEventListener("click", async () => {
    const btn = $(".medir-btn", root);
    btn.disabled = true;
    btn.textContent = "Medindo o site… (~20s)";
    try {
      const r = await fetch("/api/medir", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: p.site })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "falhou");
      p.siteScore = d.siteScore;
      p.diagnostico = Array.isArray(d.diagnostico) ? d.diagnostico : [];
      if (App.crm[p.id]) { App.crm[p.id].prospect = p; crmSave(App.crm[p.id]); }
      renderProspects();
      openDrawer(p.id, "diag");          // re-renderiza já com o "hoje × depois" real
      toast(`Site medido: ${d.siteScore}/100`);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "⚡ Medir site (~20s)";
      toast("Não consegui medir agora. Tente de novo em instantes.");
      console.warn("medir:", e.message || e);
    }
  });

  // referência pro site novo (link + imagem)
  $("#refFile")?.addEventListener("change", (e) => {
    const f = e.target.files[0];
    $("#refFileName").textContent = f ? f.name : "";
  });
  $("#refSaveBtn")?.addEventListener("click", async () => {
    const btn = $("#refSaveBtn");
    const link = $("#refLink").value.trim();
    const file = $("#refFile").files[0];
    if (!link && !file && !p.refImageUrl) { toast("Cole um link ou anexe uma imagem."); return; }
    btn.disabled = true; btn.textContent = "Salvando…";
    try {
      let imgUrl = p.refImageUrl || null;
      if (file) {
        const sb = window.ARQHUNTER_SB;
        if (!sb) throw new Error("sem supabase");
        const { data: { session } } = await sb.auth.getSession();
        const uid = session && session.user && session.user.id;
        if (!uid) throw new Error("sem sessão");
        const safe = file.name.replace(/[^\w.\-]+/g, "_");
        const path = `${uid}/${p.id}/${Date.now()}-${safe}`;
        const { error: upErr } = await sb.storage.from("referencias").upload(path, file, { upsert: true });
        if (upErr) throw upErr;
        imgUrl = sb.storage.from("referencias").getPublicUrl(path).data.publicUrl;
      }
      p.refLink = link || null;
      p.refImageUrl = imgUrl;
      persist();
      openDrawer(p.id, "prev");
      toast("Referência salva. ✓");
    } catch (err) {
      btn.disabled = false; btn.textContent = "Salvar referência";
      const msg = /bucket|not found|referencias|storage/i.test(String(err.message || err))
        ? "Pra anexar imagem, rode o SQL do Storage primeiro (te mandei). O link já salva."
        : "Não consegui salvar agora. Tente de novo.";
      toast(msg);
      console.warn("ref salvar:", err.message || err);
    }
  });

  // prévia do site novo
  $("#previewSaveBtn")?.addEventListener("click", () => {
    const url = $("#previewUrl").value.trim();
    p.previewUrl = url || null;
    if (!url) p.previewScore = null;
    persist();
    openDrawer(p.id, "prev");
    toast(url ? "Prévia salva. ✓" : "Prévia removida.");
  });
  $("#medirNovoBtn")?.addEventListener("click", async () => {
    const btn = $("#medirNovoBtn");
    btn.disabled = true; btn.textContent = "Medindo… (~20s)";
    try {
      const r = await fetch("/api/medir", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: p.previewUrl })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "falhou");
      p.previewScore = d.siteScore;
      if (App.crm[p.id]) { App.crm[p.id].prospect = p; crmSave(App.crm[p.id]); }
      renderProspects();
      openDrawer(p.id, "prev");
      toast(`Site novo: ${d.siteScore}/100 🎉`);
    } catch (e) {
      btn.disabled = false; btn.textContent = "⚡ Medir site novo";
      toast("Não consegui medir agora. Tente de novo.");
    }
  });

  // rodapé
  $("#toCrmBtn")?.addEventListener("click", () => { syncQuick(); addToCrm(p, "novo"); });
  $("#prospectadoBtn")?.addEventListener("click", () => { syncQuick(); addToCrm(p, "abordado"); });
  $("#excluirBtn")?.addEventListener("click", () => {
    if (confirm(`Excluir ${p.nome} do CRM? Isso não dá pra desfazer.`)) crmDelete(p.id);
  });

  $("#drawer").hidden = false;
  $("#drawerOverlay").hidden = false;
  document.body.classList.add("has-drawer");   // reserva o espaço do painel no layout
}
function closeDrawer() {
  $("#drawer").hidden = true;
  $("#drawerOverlay").hidden = true;
  document.body.classList.remove("has-drawer");
}

/* ============ CRM ============ */
/* RoiData: quem cadastra e move o lead lá é o servidor (api/_wa.js), só para
   os leads abordados pelo robô do WhatsApp. Aqui o skadi só avisa o servidor
   quando a etapa muda (arrastar card, botões da ficha). */
const WA_SYNC_STAGES = ["abordado", "followup", "conversa", "fechado", "descartado"];
async function waSyncStage(entry) {
  if (!entry || !entry.prospect || entry._syncedStage === entry.stage) return;
  entry._syncedStage = entry.stage;
  if (!WA_SYNC_STAGES.includes(entry.stage)) return;   // novo/diagnóstico: nada a levar
  try {
    const sb = window.ARQHUNTER_SB;
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return;
    await fetch("/api/wa?a=sync", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ ext_id: entry.prospect.id })
    });
  } catch (e) { /* melhor-esforço: o CRM do skadi já salvou */ }
}

/* ---- Persistência do CRM no Supabase (tabela crm_leads) ----
   Se não houver login/Supabase (ex.: rodando local), fica só na memória. */
async function crmSave(entry) {
  const sb = window.ARQHUNTER_SB;
  if (!sb || !entry || !entry.prospect) return;
  try {
    const { data: { session } } = await sb.auth.getSession();
    const uid = session && session.user && session.user.id;
    if (!uid) return;  // sem sessão → não dá pra salvar
    const { error } = await sb.from("crm_leads").upsert(
      { owner: uid, ext_id: entry.prospect.id, stage: entry.stage, prospect: entry.prospect },
      { onConflict: "owner,ext_id" }
    );
    if (error) throw error;
    waSyncStage(entry);
  } catch (e) { console.warn("CRM salvar:", e.message || e); }
}

async function crmLoad() {
  const sb = window.ARQHUNTER_SB;
  if (!sb) return;
  try {
    const { data, error } = await sb.from("crm_leads").select("ext_id, stage, prospect, roidata_id");
    if (error) throw error;
    App.crm = {};
    (data || []).forEach(r => {
      if (r.prospect && !r.prospect.teste) App.crm[r.ext_id] = { stage: r.stage, prospect: r.prospect, roidataId: r.roidata_id || null, _syncedStage: r.stage };
    });
    updateCounts();
    renderBoard();
    if (App.activeView === "painel") renderDashboard();
    reviewsLoad(true);
    loadWeekStats();
    viewsLoad();
  } catch (e) { console.warn("CRM carregar:", e.message || e); }
}

function addToCrm(p, stage) {
  // 1) pipeline local (sempre) — é o que aparece no board do CRM
  App.crm[p.id] = { stage, prospect: p };
  updateCounts();
  renderProspects();
  closeDrawer();
  toast(`${p.nome} → ${CRM_STAGES.find(s => s.id === stage)?.label}`);

  // 2) salva no Supabase pra NÃO sumir ao atualizar a página
  crmSave(App.crm[p.id]);

}

function renderBoard() {
  // números do funil no topo (reais, a partir do estado atual)
  const crmStats = $("#crmStats");
  const all = Object.values(App.crm);
  if (crmStats) {
    const c = { novo:0, diagnostico:0, abordado:0, conversa:0, followup:0, fechado:0, descartado:0 };
    all.forEach(e => { if (c[e.stage] != null) c[e.stage]++; });
    const ativos      = all.filter(e => isActiveStage(e.stage)).length;
    const emContato   = c.abordado + c.conversa + c.followup;
    const responderam = c.conversa + c.followup + c.fechado;
    const contatados  = c.abordado + responderam;
    const paraHoje    = all.filter(isDueToday).length;
    const pct = (part, whole) => whole ? Math.round(part / whole * 100) + "%" : "—";
    const ajustes = Object.values(App.reqs.bySlug).reduce((n, r) => n + r.open, 0);
    const cards = [
      { label: "Ativos",           num: ativos },
      { label: "Em contato",       num: emContato },
      { label: "Para hoje",        num: paraHoje, hot: paraHoje > 0 },
      { label: "Ajustes do cliente", num: ajustes, hot: ajustes > 0, req: true },
      { label: "Ganhos",           num: c.fechado },
      { label: "Taxa de resposta", num: pct(responderam, contatados) },
      { label: "Descartados",      num: c.descartado, act: "descartados" }
    ];
    crmStats.innerHTML = cards.map(k => `
      <div class="crm-stat${k.hot ? (k.req ? " crm-stat--req" : " crm-stat--hot") : ""}${k.act ? " crm-stat--btn" : ""}${k.act && App.crmOnlyDiscarded ? " is-active" : ""}"${k.act ? ` data-act="${k.act}" role="button" tabindex="0" title="${App.crmOnlyDiscarded ? "Voltar pro funil" : "Ver só os descartados"}"` : ""}>
        <div class="crm-stat__label">${k.label}${k.act ? `<span class="crm-stat__hint">${App.crmOnlyDiscarded ? "✕ voltar" : "ver ›"}</span>` : ""}</div>
        <div class="crm-stat__num">${k.num}</div>
      </div>`).join("");
    const disc = crmStats.querySelector('[data-act="descartados"]');
    if (disc) {
      const toggle = () => { App.crmOnlyDiscarded = !App.crmOnlyDiscarded; renderBoard(); };
      disc.addEventListener("click", toggle);
      disc.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    }
  }

  // faixa com os sites que têm ajuste pedido pelo cliente (inclui prévias sem lead no CRM)
  const board = $("#board");
  let strip = $("#crmReqs");
  if (!strip) { strip = document.createElement("div"); strip.id = "crmReqs"; strip.className = "crm-reqs"; board.before(strip); }
  const comAjuste = Object.entries(App.reqs.bySlug).filter(([, r]) => r.open > 0);
  if (comAjuste.length) {
    const nomeDo = slug => {
      const e = all.find(x => previewSlug(x.prospect.previewUrl) === slug);
      return e ? e.prospect.nome : slug.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    };
    strip.hidden = false;
    strip.innerHTML = `<span class="crm-reqs__t">💬 Clientes pediram ajustes</span>` + comAjuste.map(([slug, r]) =>
      `<a class="crm-reqs__chip" href="editor.html?slug=${slug}" target="_blank" rel="noopener">${esc(nomeDo(slug))} <b>${r.open} ${r.open === 1 ? "ajuste" : "ajustes"}</b> →</a>`).join("");
  } else { strip.hidden = true; strip.innerHTML = ""; }

  // clicou em "Descartados": mostra só eles (o lead volta pro funil mudando a etapa na ficha)
  const stages = App.crmOnlyDiscarded ? [{ id: "descartado", label: "Descartados" }] : CRM_STAGES;
  board.classList.toggle("board--discarded", !!App.crmOnlyDiscarded);
  let note = $("#crmDiscNote");
  if (!note) { note = document.createElement("div"); note.id = "crmDiscNote"; note.className = "crm-discard-note"; board.before(note); }
  note.hidden = !App.crmOnlyDiscarded;
  note.innerHTML = App.crmOnlyDiscarded ? `Mostrando só os <b>descartados</b>. Abra o lead e mude a etapa pra trazê-lo de volta ao funil. <button class="mcp-mini" type="button" id="crmDiscBack">✕ Voltar pro funil</button>` : "";
  board.innerHTML = stages.map(stage => {
    // atrasados/hoje primeiro, depois pela nota
    const cards = all.filter(c => c.stage === stage.id)
      .sort((a, b) => (isDueToday(b) - isDueToday(a)) || (leadScore(b.prospect) - leadScore(a.prospect)));
    const cardsHtml = cards.length
      ? cards.map(c => cardCrm(c)).join("")
      : `<div class="card__empty">—</div>`;
    return `
      <div class="column">
        <div class="column__head">
          <span class="column__title">${stage.label}</span>
          <span class="column__count">${cards.length}</span>
        </div>
        <div class="column__body" data-stage="${stage.id}">${cardsHtml}</div>
      </div>`;
  }).join("");
  $("#crmDiscBack")?.addEventListener("click", () => { App.crmOnlyDiscarded = false; renderBoard(); });

  setupDragDrop();
}

function cardCrm(entry) {
  const p = entry.prospect;
  const score = leadScore(p), grade = leadGrade(score);
  const due = isDueToday(entry);
  const prox = p.proximoContato;
  const ajustes = openReqs(p.previewUrl);
  const want = (window.skadiWants || []).find(w => w.id === p.id);
  return `
  <div class="card${ajustes ? " card--req" : ""}${want ? " card--want" : ""}" draggable="true" data-id="${p.id}">
    ${want ? `<div class="card__want">${want.ready ? "🎯 Quer ver · mandar o link" : "🎯 Quer ver · gerar o site"}</div>` : ""}
    <div class="card__top">
      <div class="card__name">${p.nome}</div>
      <span class="card__score card__score--${gradeClass(grade)}">${score}</span>
    </div>
    <div class="card__why">${leadMotivo(p)}</div>
    <div class="card__meta">
      <span>${p.categoria}</span>
      ${prox ? `<span class="card__due${due ? " is-due" : ""}">${due ? (prox < isoDate(0) ? "Atrasado · " + fmtDia(prox) : "Hoje") : "📅 " + fmtDia(prox)}</span>` : ""}
      ${ajustes ? `<span class="card__req">💬 ${ajustes} ${ajustes === 1 ? "ajuste" : "ajustes"}</span>` : ""}
      ${viewsOf(p) ? `<span class="card__views" title="Vezes que o cliente abriu a prévia · última ${agoBR(viewsOf(p).last)}">👁 ${viewsOf(p).n}</span>` : ""}
    </div>
  </div>`;
}

/* ---- drag & drop entre colunas ---- */
function setupDragDrop() {
  let dragId = null;

  $$(".card").forEach(card => {
    let moved = false;
    card.addEventListener("dragstart", () => {
      dragId = card.dataset.id;
      moved = true;
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      setTimeout(() => (moved = false), 0);
    });
    // clicar no card (sem arrastar) reabre o detalhe do negócio
    card.addEventListener("click", () => { if (!moved) openDrawer(card.dataset.id); });
  });

  $$(".column__body").forEach(col => {
    col.addEventListener("dragover", e => { e.preventDefault(); col.classList.add("is-drop"); });
    col.addEventListener("dragleave", () => col.classList.remove("is-drop"));
    col.addEventListener("drop", e => {
      e.preventDefault();
      col.classList.remove("is-drop");
      if (dragId && App.crm[dragId]) {
        const entry = App.crm[dragId];
        entry.stage = col.dataset.stage;
        renderBoard();
        crmSave(entry);   // persiste o novo estágio no Supabase

      }
    });
  });
}

/* ============ CONTADORES ============ */
function updateCounts() {
  const npc = $("#navProspectsCount"); if (npc) npc.textContent = App.prospects.length;
  $("#navCrmCount").textContent = Object.values(App.crm).filter(e => e.stage !== "descartado").length;
  const aj = Object.values(App.reqs.bySlug).reduce((n, r) => n + r.open, 0);
  const nav = $("#navCrmCount");
  if (nav) { nav.classList.toggle("nav__badge--req", aj > 0); nav.title = aj ? `${aj} ajuste(s) pedido(s) pelo cliente` : ""; }
}

/* ============ COMBOBOX (nicho e cidade) ============
   Clicar no campo abre uma lista; digitar filtra (nicho) ou puxa sugestões
   do Google (cidade). Dá pra escolher uma opção OU digitar livre. */
function setupCombo(input, { source, minChars = 0, debounce = 0, caret = false }) {
  if (!input) return;
  const field = input.closest(".field") || input.parentElement;
  field.classList.add("field--combo");
  if (caret) field.classList.add("field--combo-caret");
  const pop = document.createElement("div");
  pop.className = "combo-pop";
  pop.hidden = true;
  field.appendChild(pop);

  let items = [];
  let active = -1;

  function render(list) {
    items = list || [];
    active = -1;
    if (!items.length) { pop.hidden = true; return; }
    pop.innerHTML = items.map((t, i) => `<div class="combo-opt" data-i="${i}">${t}</div>`).join("");
    pop.hidden = false;
  }
  async function update() {
    const q = input.value.trim();
    if (q.length < minChars) { if (minChars === 0) render(await source("")); else pop.hidden = true; return; }
    render(await source(q));
  }
  function pick(i) {
    if (items[i] == null) return;
    input.value = items[i];
    pop.hidden = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  let t;
  const fire = () => { if (debounce) { clearTimeout(t); t = setTimeout(update, debounce); } else update(); };
  input.addEventListener("focus", update);
  input.addEventListener("click", update);
  input.addEventListener("input", fire);
  input.addEventListener("blur", () => setTimeout(() => (pop.hidden = true), 140));
  input.addEventListener("keydown", (e) => {
    if (pop.hidden) return;
    const opts = [...pop.children];
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(active + 1, opts.length - 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(active - 1, 0); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(active); return; }
    else if (e.key === "Escape") { pop.hidden = true; return; }
    else return;
    opts.forEach((o, i) => o.classList.toggle("is-active", i === active));
    if (opts[active]) opts[active].scrollIntoView({ block: "nearest" });
  });
  pop.addEventListener("mousedown", (e) => {        // mousedown p/ vir antes do blur
    const opt = e.target.closest(".combo-opt");
    if (!opt) return;
    e.preventDefault();
    pick(+opt.dataset.i);
  });
}

/* fonte de sugestões de cidade: nosso back-end -> Google Places Autocomplete */
async function cidadeSource(q) {
  if (q.length < 3) return [];
  try {
    const r = await fetch("/api/autocomplete", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ q })
    });
    if (!r.ok) return [];
    const d = await r.json();
    return d.cidades || [];
  } catch { return []; }
}

/* ============ BOOT ============ */
document.addEventListener("DOMContentLoaded", () => {
  // nav
  $$(".nav__item").forEach(b => b.addEventListener("click", () => setView(b.dataset.view)));

  // busca
  $("#searchForm").addEventListener("submit", e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    runSearch({
      nicho: fd.get("nicho"),
      cidade: fd.get("cidade"),
      fontes: fd.getAll("fonte"),
      abrangencia: fd.get("abrangencia"),
      filtro: fd.get("filtro")
    });
  });

  // quem quer ver a prévia (vem da janela do WhatsApp): selo no card
  document.addEventListener("skadi:wants", () => { if (App.activeView === "crm") renderBoard(); });

  // aberturas das prévias: confere a cada 2 min com o skadi aberto
  setInterval(() => { if (document.visibilityState === "visible") viewsLoad(); }, 120000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") viewsLoad(); });

  // medidor da semana: confere a cada minuto (o robô vai abordando ao longo do dia)
  setInterval(() => { if (App.activeView === "painel" && document.visibilityState === "visible") loadWeekStats(); }, 60000);

  // comboboxes do formulário de busca
  const semAcento = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  setupCombo($('input[name="nicho"]'), {
    minChars: 0, caret: true,
    source: (q) => { const ql = semAcento(q.trim()); return ql ? NICHOS.filter(n => semAcento(n).includes(ql)) : NICHOS; }
  });
  setupCombo($('input[name="cidade"]'), { minChars: 3, debounce: 300, source: cidadeSource });

  // filtros prospects
  $$(".filter").forEach(f => f.addEventListener("click", () => {
    $$(".filter").forEach(x => x.classList.remove("is-active"));
    f.classList.add("is-active");
    App.prospectFilter = f.dataset.filter;
    renderProspects();
  }));
  $$("#prospectSort .sortseg__btn").forEach(b => b.addEventListener("click", () => {
    $$("#prospectSort .sortseg__btn").forEach(x => x.classList.toggle("is-active", x === b));
    App.prospectSort = b.dataset.sort;
    renderProspects();
  }));
  $("#prospectSearch").addEventListener("input", e => {
    App.prospectQuery = e.target.value;
    renderProspects();
  });

  // drawer overlay
  $("#drawerOverlay").addEventListener("click", closeDrawer);

  updateCounts();
  renderDashboard();

  // carrega o CRM salvo no Supabase (persistência) e reage a login/logout
  const sb = window.ARQHUNTER_SB;
  if (sb) {
    crmLoad();
    sb.auth.onAuthStateChange((_e, session) => {
      if (session) crmLoad();
      else { App.crm = {}; updateCounts(); renderBoard(); renderDashboard(); }
    });
  }
});
