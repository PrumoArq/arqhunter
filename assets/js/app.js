/* ============================================================
   ArcHunter — lógica do front-end (protótipo)
   Sem dependências. Estado em memória (reinicia ao recarregar).
   Pontos "TODO BACK-END" e "TODO CRM" marcam onde o servidor entra.
   ============================================================ */

const App = {
  prospects: [],          // resultados da última busca
  crm: {},                // { prospectId: { stage, prospect } }
  activeView: "busca",
  prospectFilter: "todos",
  prospectQuery: "",
  searched: false         // já rodou alguma busca? (pra mensagem de "vazio")
};

/* Integração com o CRM RoiData.
   IMPORTANTE: a chave (x-api-key) NUNCA fica aqui no front-end — ficaria visível
   pra qualquer um que abrir o site. O front chama o NOSSO back-end (mesmo
   domínio), e o back-end é quem adiciona a chave e fala com a RoiData.
   Veja o arquivo api/crm-lead.js.
   Enquanto o back-end não estiver no ar, deixe enabled=false: o prospect é
   salvo só no pipeline local (o board que você vê). */
const CRM_API = { enabled: false, endpoint: "/api/crm-lead" };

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
  if (view === "painel") renderDashboard();
  if (view === "busca") { renderProspects(); renderPagination(); }
  if (view === "crm") renderBoard();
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

function renderDashboard() {
  const root = $("#dashRoot");
  if (!root) return;

  /* Métricas REAIS, a partir do estado atual do app.
     Começa zerado e vai preenchendo conforme você busca e move no CRM.
     (Em memória por enquanto: reinicia ao recarregar, até ter persistência.) */
  const prospectsWeek = App.prospects.length;
  const crmList = Object.values(App.crm);
  const noCrm = crmList.length;

  const c = { novo:0, diagnostico:0, abordado:0, conversa:0, followup:0, fechado:0 };
  crmList.forEach(e => { if (c[e.stage] != null) c[e.stage]++; });

  const contatados  = c.abordado + c.conversa + c.followup + c.fechado;
  const responderam = c.conversa + c.followup + c.fechado;
  const pct = (part, whole) => whole ? Math.round(part / whole * 100) + "%" : "—";
  const taxaResposta    = pct(responderam, contatados);
  const taxaConvertidos = pct(c.fechado, noCrm);

  // medidor circular (meta da semana) — dial 3D com ticks + ponto de luz
  const META = 50;
  const p = Math.min(1, prospectsWeek / META);
  const pctGoal = Math.round(p * 100);
  const C = 603.19;                         // circunferência (2π·96)
  const arcOff = (C * (1 - p)).toFixed(1);
  let gaugeTicks = "";
  for (let i = 0; i < 60; i++) {
    const a = (-90 + i * 6) * Math.PI / 180;
    const on = (i / 60) <= p;
    const r1 = on ? 101 : 104, r2 = 113;
    const x1 = (120 + r1 * Math.cos(a)).toFixed(1), y1 = (120 + r1 * Math.sin(a)).toFixed(1);
    const x2 = (120 + r2 * Math.cos(a)).toFixed(1), y2 = (120 + r2 * Math.sin(a)).toFixed(1);
    gaugeTicks += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${on ? "#8ab4ff" : "currentColor"}" stroke-width="${on ? 2.3 : 1.4}" opacity="${on ? .95 : .22}" stroke-linecap="round"/>`;
  }
  const ha = (-90 + p * 360) * Math.PI / 180;
  const hx = (120 + 96 * Math.cos(ha)).toFixed(1);
  const hy = (120 + 96 * Math.sin(ha)).toFixed(1);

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
            ${p > 0 ? `<circle class="gauge__handle" cx="${hx}" cy="${hy}" r="7" filter="url(#gaugeglow)"/>` : ""}
          </svg>
          <div class="gauge__disc">
            <div class="gauge__num">${prospectsWeek}</div>
            <div class="gauge__lbl">prospects<br>esta semana</div>
          </div>
        </div>
        <div class="hero-side">
          <div class="hero-side__cap">Meta da semana</div>
          <div class="hero-side__big">${pctGoal}%</div>
          <div class="hero-side__sub">${prospectsWeek} de ${META} prospects</div>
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
  const inCrm = !!App.crm[p.id];
  const fraco = !p.site && !!p.siteFraco;   // só link (WhatsApp/Linktree) = oportunidade
  // sem site / site fraco = oportunidade; com site = "a medir" até rodar o PageSpeed
  const siteTag = p.site
    ? (hasScore(p) ? `<span class="tag tag--warn">Site ruim</span>` : `<span class="tag tag--src">Com site</span>`)
    : (fraco ? `<span class="tag tag--warn">Site fraco</span>` : `<span class="tag tag--bad">Sem site</span>`);
  const srcTag = `<span class="tag tag--src">${FONTES[p.fonte] || "Maps"}</span>`;
  const crmTag = inCrm ? `<span class="tag tag--good">No CRM</span>` : "";

  // bloco do score
  const sc = p.site ? (hasScore(p) ? scoreClass(p.siteScore) : "na") : (fraco ? "warn" : "bad");
  const scoreNum = (p.site && hasScore(p)) ? p.siteScore : "–";
  const scoreLbl = p.site ? (hasScore(p) ? "site" : "a medir") : (fraco ? "só link" : "sem site");

  const nota = notaStr(p);
  const avalTxt = nota ? `★ ${nota} · ${p.avaliacoes} aval.` : (p.avaliacoes ? `${p.avaliacoes} aval.` : "sem avaliações");

  return `
  <article class="prospect" data-id="${p.id}">
    <div class="prospect__main">
      <div class="prospect__name">${p.nome} ${siteTag} ${srcTag} ${crmTag}</div>
      <div class="prospect__meta">
        <span>${p.categoria}</span>
        <span>${avalTxt}</span>
        <span>${p.telefone || "sem telefone"}</span>
        <span>${p.site || (fraco ? "só link (WhatsApp/Linktree)" : "sem site")}</span>
      </div>
    </div>
    <div class="prospect__right">
      <div class="score score--${sc}">
        <div class="score__num">${scoreNum}</div>
        <div class="score__label">${scoreLbl}</div>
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
    "Ângulo: ofereça um diagnóstico rápido + uma prévia de um site novo (mais rápido e bonito), sem compromisso."
  ].filter(Boolean).join("\n");
}

/* Prompt pra gerar o SITE no Claude Code (via conector MCP): reconstrói e publica. */
function buildSitePrompt(p) {
  const slug = (p.nome || "cliente").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "cliente";
  const site = siteUrl(p);
  const nota = notaStr(p);
  return [
    "Reconstrua o site do negócio abaixo seguindo a skill arqhunter-site-builder: 1 arquivo HTML (CSS e JS inline), rápido e mobile-first (PageSpeed 90+).",
    site
      ? `REAPROVEITE o site atual dele (${site}) — mesmo logo, mesmas cores, a copy e as fotos reais. Só mais bonito e rápido. NÃO invente do zero.`
      : "Ele NÃO tem site: monte do zero com os dados abaixo + fotos do Google.",
    "",
    `Negócio: ${p.nome}`,
    `Categoria: ${p.categoria}${p.cidade ? ` · ${p.cidade}` : ""}`,
    p.telefone ? `Telefone/WhatsApp: ${p.telefone}${p.whatsapp ? ` (${p.whatsapp})` : ""}` : "",
    nota ? `Avaliações: ${p.avaliacoes} (${nota}★ no Google)` : "",
    p.refLink ? `Referência de estilo: ${p.refLink}` : "",
    "",
    `Ao terminar, PUBLIQUE com a tool \`save_preview\` do skadi (slug: "${slug}") e me devolva a URL.`
  ].filter((x) => x !== null && x !== undefined).join("\n");
}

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

/* ============ DRAWER (detalhe + abordagem) ============ */
function openDrawer(id) {
  // procura na última busca; se não achar, pega do CRM (negócio já salvo)
  const p = App.prospects.find(x => x.id === id) || (App.crm[id] && App.crm[id].prospect);
  if (!p) return;

  const temDiag = Array.isArray(p.diagnostico) && p.diagnostico.length > 0;
  const proj = projectedScore(p);
  const nota = notaStr(p);
  const site = siteUrl(p);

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
    // dados reais do Google: o site ainda não foi medido (PageSpeed = próxima etapa)
    const fraco = !p.site && p.siteFraco;
    diagnosticoHtml = `
      <div class="section-label">Diagnóstico do site</div>
      <div class="diag-pending">
        ${p.site
          ? `Site encontrado: <a href="${site}" target="_blank" rel="noopener">${p.site.replace(/^https?:\/\//, "")}</a>.<br>Meça agora pra ver o score real e o “hoje × depois”.<div style="margin-top:12px"><button class="btn btn--sm btn--brand" id="medirBtn">⚡ Medir site (~20s)</button></div>`
          : (fraco
              ? `Este negócio <b>não tem site de verdade</b> — só um link (<a href="${p.siteFraco}" target="_blank" rel="noopener">${p.siteFraco.replace(/^https?:\/\//, "").slice(0, 40)}…</a>). Oportunidade clara pra criar um site profissional. 🎯`
              : `Este negócio <b>não tem site</b> — oportunidade clara pra criar um do zero. 🎯`)}
      </div>`;
  }

  const stage = App.crm[id]?.stage || "";
  const stageOptions = CRM_STAGES.map(s =>
    `<option value="${s.id}" ${s.id === stage ? "selected" : ""}>${s.label}</option>`).join("");
  const inCrm = !!App.crm[id];
  const sc = p.site ? (hasScore(p) ? scoreClass(p.siteScore) : "na") : (p.siteFraco ? "warn" : "bad");
  const scoreNum = (p.site && hasScore(p)) ? p.siteScore : "–";
  const scoreWord = (p.site && hasScore(p))
    ? (p.siteScore < 50 ? "Fraco" : p.siteScore < 70 ? "Ok" : p.siteScore < 90 ? "Bom" : "Ótimo")
    : (p.site ? "a medir" : (p.siteFraco ? "só link" : "sem site"));
  const insight = leadInsight(p);
  const lgC = 226.19;  // circunferência do anel (2π·36)
  const lgPct = (p.site && hasScore(p)) ? p.siteScore / 100 : 0;
  const lgOff = (lgC * (1 - lgPct)).toFixed(1);

  const refHtml = `
    <div class="siteref">
      <span class="field__label">Gerar o site novo</span>
      <button class="btn btn--sm btn--claude btn--block" id="genSiteBtn" type="button">✦ Gerar site no Claude <small>sem API</small></button>
      <p class="siteref__hint">Copia um prompt pronto. Cole no seu <b>Claude Code</b> (neste projeto, com o conector skadi ativo) — ele reconstrói o site, publica e te devolve a URL pra colar abaixo.</p>
      <div class="siteref__div"></div>
      <span class="field__label">Referência pro site novo</span>
      <input class="field__input" id="refLink" placeholder="Cole um link de referência (site que você curtiu)…" value="${(p.refLink || "").replace(/"/g, "&quot;")}" />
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
      <input class="field__input" id="previewUrl" placeholder="Cole o link da prévia gerada (arqhunter.vercel.app/p/…)" value="${(p.previewUrl || "").replace(/"/g, "&quot;")}" />
      <button class="btn btn--sm btn--block" id="previewSaveBtn">Salvar prévia</button>
      ${p.previewUrl ? `
      <div class="siteref__row">
        <a class="btn btn--sm btn--brand" href="${p.previewUrl}" target="_blank" rel="noopener">🔗 Abrir prévia</a>
        <button class="btn btn--sm btn--ghost" id="medirNovoBtn">⚡ Medir site novo</button>
      </div>
      ${typeof p.previewScore === "number"
        ? `<p class="siteref__hint">✅ Site novo: <b style="color:var(--good)">${p.previewScore}/100</b>${hasScore(p) ? ` &nbsp;·&nbsp; hoje <b>${p.siteScore}</b> → depois <b style="color:var(--good)">${p.previewScore}</b>` : ""}</p>`
        : `<p class="siteref__hint">Clique em “Medir site novo” pra preencher o “depois” real.</p>`}
      ` : ""}
    </div>`;

  $("#drawerInner").innerHTML = `
    <div class="drawer__head">
      <h2 class="drawer__title">${p.nome}</h2>
      <button class="drawer__close" id="drawerClose">×</button>
    </div>
    <div class="drawer__meta">
      <span>${p.categoria}${p.cidade ? " · " + p.cidade : ""}</span>
    </div>

    <div class="lead-top">
      <div class="lead-gauge score--${sc}">
        <svg viewBox="0 0 84 84" aria-hidden="true">
          <defs>
            <linearGradient id="lgGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#d44afe"/><stop offset="1" stop-color="#002fff"/>
            </linearGradient>
          </defs>
          <circle class="lg-track" cx="42" cy="42" r="36"/>
          <circle class="lg-arc" cx="42" cy="42" r="36" stroke="url(#lgGrad)" stroke-dasharray="${lgC}" stroke-dashoffset="${lgOff}" transform="rotate(-90 42 42)"/>
        </svg>
        <div class="lg-center"><b>${scoreNum}</b><small>${scoreWord}</small></div>
      </div>
      <div class="lead-top__right">
        <div class="lead-insight">${insight}</div>
        <div class="lead-links">
          ${p.whatsapp ? `<button class="lead-link" id="waIco" type="button">🟢 WhatsApp</button>` : ""}
          ${p.instagram ? `<button class="lead-link" id="igIco" type="button">📸 Instagram</button>` : ""}
          ${p.site ? `<button class="lead-link" id="siteIco" type="button">🌐 Site</button>` : ""}
          ${p.mapsUrl ? `<button class="lead-link" id="mapsIco" type="button">📍 Maps</button>` : ""}
        </div>
      </div>
    </div>

    <div class="crm-quick">
      <div class="field field--half">
        <span class="field__label">Etapa</span>
        <select class="field__input" id="stageSelect">
          <option value="">— escolher —</option>
          ${stageOptions}
        </select>
      </div>
      <div class="field field--half">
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
      <textarea class="field__input" id="notas" rows="2" placeholder="O que o dono disse, o que ele quer, quando ligar…">${p.anotacoes || ""}</textarea>
    </div>

    <div class="lead-tabs" id="tabs">
      <button class="lead-tab is-active" data-tab="msg" type="button">Mensagem</button>
      <button class="lead-tab" data-tab="diag" type="button">Diagnóstico</button>
      <button class="lead-tab" data-tab="prev" type="button">Prévia</button>
      <button class="lead-tab" data-tab="score" type="button">Score</button>
    </div>

    <div class="lead-panel is-active" data-panel="msg">
      <div class="owner-row">
        <input class="field__input" id="ownerName" placeholder="Nome do dono (opcional)" value="${(p.nomeDono || "").replace(/"/g, "&quot;")}" />
        <button class="btn btn--sm" id="ownerUseBtn" type="button">Usar</button>
      </div>
      <p class="connector-hint">Escreva no app ou no <b>Claude, pelo conector</b> — que <b>não gasta a sua chave</b>.</p>
      <textarea class="message" id="messageBox">${generateMessage(p)}</textarea>
      <div class="actions-grid">
        ${p.whatsapp ? `<button class="btn btn--sm btn--wa" id="waSendBtn" type="button">Enviar no WhatsApp</button>` : ""}
        <button class="btn btn--sm" id="copyBtn" type="button">Copiar</button>
        <button class="btn btn--sm btn--claude" id="claudeBtn" type="button">✦ Escrever no Claude <small>sem usar a chave</small></button>
        <button class="btn btn--sm btn--ghost" id="appWriteBtn" type="button">Escrever no app</button>
      </div>
    </div>

    <div class="lead-panel" data-panel="diag">
      ${diagnosticoHtml}
    </div>

    <div class="lead-panel" data-panel="prev">
      ${refHtml}
    </div>

    <div class="lead-panel" data-panel="score">
      <div class="score-detail">
        <div class="score score--${sc} score--xl">
          <div class="score__num">${scoreNum}</div>
          <div class="score__label">${scoreWord}</div>
        </div>
        <div>
          <p class="score-detail__txt">${insight}</p>
          <p class="muted">${p.site ? `🌐 ${p.site}` : "Sem site"}${p.telefone ? ` · ${p.telefone}` : ""}</p>
        </div>
      </div>
    </div>

    <div class="drawer__foot">
      <button class="btn btn--primary btn--block" id="toCrmBtn" type="button">
        ${inCrm ? "Atualizar no CRM" : "Adicionar ao CRM"}
      </button>
      <div class="foot-row">
        <button class="btn btn--sm" id="prospectadoBtn" type="button">✓ Marcar como prospectado</button>
        ${inCrm ? `<button class="btn btn--sm btn--danger" id="excluirBtn" type="button">🗑 Excluir lead</button>` : ""}
      </div>
    </div>
  `;

  // listeners
  $("#drawerClose").addEventListener("click", closeDrawer);

  // salva os campos rápidos (nome do dono, anotações, próximo contato) no lead
  function syncQuick() {
    p.nomeDono = ($("#ownerName")?.value || "").trim() || null;
    p.anotacoes = ($("#notas")?.value || "") || null;
    p.proximoContato = $("#proxContato")?.value || null;
    if (App.crm[p.id]) { App.crm[p.id].prospect = p; crmSave(App.crm[p.id]); }
  }

  // abas (Mensagem · Diagnóstico · Prévia · Score)
  $$("#tabs .lead-tab").forEach(t => t.addEventListener("click", () => {
    const name = t.dataset.tab;
    $$("#tabs .lead-tab").forEach(x => x.classList.toggle("is-active", x === t));
    $$("#drawerInner .lead-panel").forEach(pane =>
      pane.classList.toggle("is-active", pane.dataset.panel === name));
  }));

  // atalhos de contato (ícones do topo)
  $("#siteIco")?.addEventListener("click", () => window.open(siteUrl(p), "_blank"));
  $("#waIco")?.addEventListener("click", () => window.open(`https://wa.me/${p.whatsapp}`, "_blank"));
  $("#igIco")?.addEventListener("click", () => window.open("https://instagram.com/" + p.instagram.replace("@", ""), "_blank"));
  $("#mapsIco")?.addEventListener("click", () => window.open(p.mapsUrl, "_blank"));

  // mensagem — copiar / gerar no app / levar pro Claude / personalizar com o nome
  $("#copyBtn").addEventListener("click", () => {
    navigator.clipboard?.writeText($("#messageBox").value);
    toast("Mensagem copiada.");
  });
  $("#appWriteBtn")?.addEventListener("click", () => {
    $("#messageBox").value = generateMessage(p, true);
    toast("Nova mensagem gerada no app.");
  });
  $("#claudeBtn")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(buildClaudePrompt(p)); } catch (e) {}
    window.open("https://claude.ai/new", "_blank");
    toast("Prompt copiado — cola no Claude (sem gastar a chave). ✦");
  });
  $("#genSiteBtn")?.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(buildSitePrompt(p)); } catch (e) {}
    toast("Prompt de geração copiado — cole no seu Claude Code (projeto skadi). ✦");
  });
  $("#ownerUseBtn")?.addEventListener("click", () => {
    p.nomeDono = ($("#ownerName").value || "").trim() || null;
    $("#messageBox").value = generateMessage(p);
    syncQuick();
    toast(p.nomeDono ? "Mensagem personalizada com o nome." : "Nome removido.");
  });

  // próximo contato + anotações
  $("#proxContato")?.addEventListener("change", syncQuick);
  $("#notas")?.addEventListener("change", syncQuick);
  $("#ownerName")?.addEventListener("change", syncQuick);
  $$(".crm-quick .datechip").forEach(ch => ch.addEventListener("click", () => {
    const d = new Date(); d.setDate(d.getDate() + Number(ch.dataset.days));
    $("#proxContato").value = d.toISOString().slice(0, 10);
    $$(".crm-quick .datechip").forEach(x => x.classList.toggle("is-on", x === ch));
    syncQuick();
  }));
  $("#medirBtn")?.addEventListener("click", async () => {
    const btn = $("#medirBtn");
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
      // se já está no CRM, salva a medição junto (persiste no Supabase)
      if (App.crm[p.id]) { App.crm[p.id].prospect = p; crmSave(App.crm[p.id]); }
      renderProspects();
      openDrawer(p.id);                 // re-renderiza já com o "hoje × depois" real
      toast(`Site medido: ${d.siteScore}/100`);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "⚡ Medir site (~20s)";
      toast("Não consegui medir agora. Tente de novo em instantes.");
      console.warn("medir:", e.message || e);
    }
  });
  $("#waSendBtn")?.addEventListener("click", () => {
    const msg = encodeURIComponent($("#messageBox").value);
    window.open(`https://wa.me/${p.whatsapp}?text=${msg}`, "_blank");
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
      // persiste junto do negócio (cria no CRM se ainda não estiver)
      if (!App.crm[p.id]) App.crm[p.id] = { stage: "novo", prospect: p };
      App.crm[p.id].prospect = p;
      crmSave(App.crm[p.id]);
      updateCounts(); renderProspects();
      openDrawer(p.id);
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
    if (!App.crm[p.id]) App.crm[p.id] = { stage: "novo", prospect: p };
    App.crm[p.id].prospect = p;
    crmSave(App.crm[p.id]);
    updateCounts(); renderProspects(); renderBoard();
    openDrawer(p.id);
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
      openDrawer(p.id);
      toast(`Site novo: ${d.siteScore}/100 🎉`);
    } catch (e) {
      btn.disabled = false; btn.textContent = "⚡ Medir site novo";
      toast("Não consegui medir agora. Tente de novo.");
    }
  });

  $("#toCrmBtn").addEventListener("click", () => {
    syncQuick();
    const st = $("#stageSelect").value || "novo";
    addToCrm(p, st);
  });
  $("#prospectadoBtn")?.addEventListener("click", () => {
    syncQuick();
    addToCrm(p, "abordado");
  });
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

/* ---- gerador de abordagem (placeholder da IA) ---- */
function generateMessage(p, variant = false) {
  /* TODO BACK-END:
     Trocar por chamada à IA no servidor (a chave NUNCA fica no front):
       const r = await fetch("/api/abordagem", { method:"POST", body: JSON.stringify(p) });
       return (await r.json()).mensagem;
     Abaixo, só um texto montado com os dados do diagnóstico. */
  const pontos = (p.diagnostico || []).filter(d => d.status !== "good").map(d => d.nome.toLowerCase()).slice(0, 2).join(" e ");
  const problema = !p.site
    ? "não achei um site de vocês — hoje quem procura no Google acaba indo pro concorrente que tem"
    : (pontos
        ? `dei uma olhada no site de vocês e encontrei alguns pontos que estão custando clientes (${pontos})`
        : "achei o site de vocês e acho que dá pra deixar ele bem mais forte — mais rápido, aparecendo melhor no Google e redondo no celular");

  const saud = p.nomeDono ? `Oi, ${p.nomeDono}! ` : "Oi! ";
  const aberturas = [
    `${saud}Encontrei a ${p.nome} aqui no ${FONTES[p.fonte] === "Instagram" ? "Instagram" : "Google"} e me chamou atenção.`,
    `${saud}Tava procurando ${p.categoria.toLowerCase()} na região e cheguei na ${p.nome}.`
  ];
  const abertura = aberturas[variant ? 1 : 0];

  // ângulo das avaliações (igual ao MIRA): prova social que o site não mostra
  const reviews = p.avaliacoes >= 100
    ? `\n\nVocês têm ${p.avaliacoes} avaliações${notaStr(p) ? ` (${notaStr(p)}★)` : ""} no Google — mas o site não conta nada dessa história.`
    : "";

  return `${abertura}

Pra ajudar, ${problema}.${reviews}

Tomei a iniciativa de montar um diagnóstico rápido e uma prévia de como ficaria melhor — sem compromisso. Posso te mandar?

Com quem eu falo sobre isso?`;
}

/* ============ CRM ============ */
/* Monta o corpo exatamente como a API do RoiData espera
   (name obrigatório; phone, email, company, notes, source). */
function buildLeadPayload(p, stage) {
  const etapa = CRM_STAGES.find(s => s.id === stage)?.label || "";
  return {
    name: p.nome,
    phone: p.whatsapp,
    // email: não temos no protótipo — viria do enriquecimento no back-end
    company: p.nome,
    notes: [
      "Origem: skadi",
      `${p.categoria}${p.cidade ? " · " + p.cidade : ""}`,
      `Site: ${p.site || "sem site"}${(p.site && hasScore(p)) ? ` (score ${p.siteScore}/100)` : ""}`,
      p.instagram ? `Instagram: ${p.instagram}` : "",
      `Avaliações: ${p.avaliacoes}${notaStr(p) ? ` (${notaStr(p)}★)` : ""}`,
      etapa ? `Etapa: ${etapa}` : ""
    ].filter(Boolean).join(" · "),
    source: "skadi"
  };
}

/* Mapa: estágio do nosso kanban → status aceito pelo RoiData.
   (Mapeamento sugerido pelo RoiData; edite à vontade.) */
const ROIDATA_STATUS = {
  novo:        "novo",
  diagnostico: "novo",
  abordado:    "primeiro_contato",
  conversa:    "primeiro_contato",
  followup:    "em_negociacao",
  fechado:     "ganho"
};
const statusFor = (stage) => ROIDATA_STATUS[stage] || "novo";

/* Fala com o RoiData SEMPRE via nosso back-end (api/crm-lead.js), que injeta a
   chave. method "POST" cria o lead; "PATCH" atualiza o status. */
async function roidataSend(method, payload) {
  const res = await fetch(CRM_API.endpoint, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return res.json();
}

/* Cria o lead no RoiData, guarda o id retornado e já acerta o status
   conforme a coluna escolhida. Best-effort (não trava o pipeline local). */
async function roidataSync(prospectId, stage) {
  const entry = App.crm[prospectId];
  if (!entry) return;
  try {
    const created = await roidataSend("POST", buildLeadPayload(entry.prospect, stage));
    if (created && created.id) {
      entry.roidataId = created.id;
      await roidataSend("PATCH", { id: created.id, status: statusFor(stage) });
    }
  } catch (err) {
    console.warn("CRM RoiData (criar):", err);
  }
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
      if (r.prospect) App.crm[r.ext_id] = { stage: r.stage, prospect: r.prospect, roidataId: r.roidata_id || null };
    });
    updateCounts();
    renderBoard();
    if (App.activeView === "painel") renderDashboard();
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

  // 3) (parado) envia pro RoiData via back-end quando CRM_API.enabled = true
  if (CRM_API.enabled) roidataSync(p.id, stage);
}

function renderBoard() {
  // resumo de métricas no topo (reais, a partir do estado atual)
  const crmStats = $("#crmStats");
  if (crmStats) {
    const crmList = Object.values(App.crm);
    const noCrm = crmList.length;
    const c = { novo:0, diagnostico:0, abordado:0, conversa:0, followup:0, fechado:0 };
    crmList.forEach(e => { if (c[e.stage] != null) c[e.stage]++; });
    const contatados  = c.abordado + c.conversa + c.followup + c.fechado;
    const responderam = c.conversa + c.followup + c.fechado;
    const pct = (part, whole) => whole ? Math.round(part / whole * 100) + "%" : "—";
    const cards = [
      { label: "Prospects na semana", num: String(App.prospects.length) },
      { label: "No CRM",              num: String(noCrm) },
      { label: "Taxa de resposta",    num: pct(responderam, contatados) },
      { label: "Taxa de convertidos", num: pct(c.fechado, noCrm) }
    ];
    crmStats.innerHTML = cards.map(c => `
      <div class="crm-stat">
        <div class="crm-stat__label">${c.label}</div>
        <div class="crm-stat__num">${c.num}</div>
      </div>`).join("");
  }

  const board = $("#board");
  board.innerHTML = CRM_STAGES.map(stage => {
    const cards = Object.values(App.crm).filter(c => c.stage === stage.id);
    const cardsHtml = cards.length
      ? cards.map(c => cardCrm(c.prospect)).join("")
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

  setupDragDrop();
}

function cardCrm(p) {
  return `
  <div class="card" draggable="true" data-id="${p.id}">
    <div class="card__name">${p.nome}</div>
    <div class="card__meta">
      <span>${p.categoria}</span>
      <span>·</span>
      <span>${p.site ? (hasScore(p) ? p.siteScore + "/100" : "a medir") : "sem site"}</span>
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

        // atualiza o status no RoiData (via back-end). Usa o id do lead;
        // se ainda não tiver, o RoiData aceita identificar pelo telefone.
        if (CRM_API.enabled) {
          const payload = entry.roidataId
            ? { id: entry.roidataId, status: statusFor(entry.stage) }
            : { phone: entry.prospect.whatsapp, status: statusFor(entry.stage) };
          roidataSend("PATCH", payload).catch(err => console.warn("CRM RoiData (status):", err));
        }
      }
    });
  });
}

/* ============ CONTADORES ============ */
function updateCounts() {
  const npc = $("#navProspectsCount"); if (npc) npc.textContent = App.prospects.length;
  $("#navCrmCount").textContent = Object.keys(App.crm).length;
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
