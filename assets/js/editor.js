/* ============================================================
   skadi — Editor visual dos sites-prévia (editor.html?slug=x)
   ------------------------------------------------------------
   Como funciona:
   • Carrega o HTML-fonte do site (via /api/site, que lê do GitHub; local:
     lê direto /p/<slug>/index.html só pra visualizar).
   • Mantém DUAS cópias: o "fonte" (src, um DOM que nunca roda JS) e o
     "vivo" (o iframe, que roda os scripts/animações do site). Cada elemento
     editável ganha um data-sk="n" nas duas, pra ligar uma à outra.
   • Toda edição é escrita no fonte; o vivo só mostra. Assim as animações
     (que mexem no DOM) nunca vão parar no arquivo salvo.
   • "Gravar no site" manda o fonte (sem os data-sk) pro /api/site → commit
     no GitHub → a Vercel publica em ~1 minuto. Sem gastar IA.
   ============================================================ */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const params = new URLSearchParams(location.search);
  const slug = (params.get("slug") || "").toLowerCase();
  const cfg = window.ARQHUNTER_CONFIG || {};
  const sb = window.supabase && cfg.SUPABASE_URL ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

  const S = {
    src: null,            // Document do fonte
    original: "",         // HTML original (pra Comparar)
    sha: null,            // versão no GitHub
    canSave: false,
    dirty: false,
    history: [],
    selId: null,
    mode: "select",
    comparing: false,
    nextId: 1,
    review: null,         // { token, round }
    requests: []
  };

  const frame = $("#edFrame");
  const fdoc = () => frame.contentDocument;

  function toast(msg, ms = 2600) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
  }
  $("#toast").hidden = true;

  function setStatus(txt, kind) {
    const el = $("#edStatus");
    el.textContent = txt;
    el.className = "ed-status" + (kind ? " ed-status--" + kind : "");
  }

  /* ---------------- carregar ---------------- */
  async function token() {
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session ? data.session.access_token : null;
  }

  async function loadSource() {
    const tk = await token();
    if (tk) {
      try {
        const r = await fetch(`/api/site?slug=${encodeURIComponent(slug)}`, { headers: { Authorization: `Bearer ${tk}` } });
        const d = await r.json().catch(() => ({}));
        if (r.ok) { S.sha = d.sha; S.canSave = true; return d.html; }
        S.saveBlock = d.error || `Erro ${r.status}`;
      } catch (e) { S.saveBlock = "Servidor do editor indisponível"; }
    } else {
      S.saveBlock = "Entre no skadi pra poder gravar";
    }
    // fallback: só visualizar/editar sem gravar
    const r = await fetch(`/p/${slug}/index.html?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error("Site não encontrado: /p/" + slug + "/");
    return r.text();
  }

  const TEXT_SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "svg", "SVG"]);
  function annotate(doc) {
    const body = doc.body;
    if (!body) return;
    const walk = el => {
      if (TEXT_SKIP.has(el.tagName) || el.closest("svg")) return;
      const hasText = Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim());
      const t = el.tagName;
      if (hasText || t === "IMG" || t === "A" || t === "BUTTON") {
        if (!el.hasAttribute("data-sk")) el.setAttribute("data-sk", String(S.nextId++));
      }
      Array.from(el.children).forEach(walk);
    };
    Array.from(body.children).forEach(walk);
  }

  function parse(html) {
    return new DOMParser().parseFromString(html, "text/html");
  }
  function serialize(doc) {
    return "<!DOCTYPE html>\n" + doc.documentElement.outerHTML + "\n";
  }
  function cleanHtml() {
    const clone = S.src.documentElement.cloneNode(true);
    clone.querySelectorAll("[data-sk]").forEach(e => e.removeAttribute("data-sk"));
    clone.querySelectorAll("[contenteditable]").forEach(e => e.removeAttribute("contenteditable"));
    return "<!DOCTYPE html>\n" + clone.outerHTML + "\n";
  }

  const EDITOR_CSS = `
    [data-sk-hover]{outline:2px dashed #d44afe !important;outline-offset:3px !important;cursor:pointer !important}
    [data-sk-sel]{outline:2px solid #d44afe !important;outline-offset:3px !important}
    [contenteditable="true"]{cursor:text !important;outline:2px solid #002fff !important;outline-offset:3px !important}
    .sk-flash{animation:skflash 1.4s ease 2}
    @keyframes skflash{50%{outline:4px solid #f5b53d;outline-offset:6px}}`;

  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const EXP_RE = /(<meta\s+name=["']?arqhunter-criado["']?\s+content=["'])[^"']*/i;

  function frameHtml(html) {
    // no editor o site aparece sempre, mesmo com a prévia vencida
    html = html.replace(EXP_RE, `$1${today()}`);
    const inject = `<base href="/p/${slug}/"><style id="sk-editor-css">${EDITOR_CSS}</style>`;
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + inject) : inject + html;
  }

  function render(keepScroll = true, htmlOverride) {
    const y = keepScroll && fdoc() && fdoc().defaultView ? fdoc().defaultView.scrollY : 0;
    frame.onload = () => {
      const w = fdoc().defaultView;
      if (y) { w.scrollTo(0, y); setTimeout(() => w.scrollTo(0, y), 60); }
      if (!S.comparing) wireFrame();
      if (S.selId && !S.comparing) markSelected(S.selId);
    };
    frame.srcdoc = frameHtml(htmlOverride || serialize(S.src));
  }

  /* ---------------- iframe: seleção ---------------- */
  function wireFrame() {
    const d = fdoc();
    let hovered = null;
    d.addEventListener("mouseover", e => {
      if (S.mode !== "select") return;
      const el = e.target.closest && e.target.closest("[data-sk]");
      if (hovered && hovered !== el) hovered.removeAttribute("data-sk-hover");
      if (el && el.getAttribute("contenteditable") !== "true") { el.setAttribute("data-sk-hover", ""); hovered = el; }
    });
    d.addEventListener("mouseout", e => {
      const el = e.target.closest && e.target.closest("[data-sk]");
      if (el) el.removeAttribute("data-sk-hover");
    });
    d.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest("a[href]");
      if (S.mode === "browse") {
        if (!a) return;
        const href = a.getAttribute("href") || "";
        e.preventDefault();
        if (href.startsWith("#")) {
          const t = href.length > 1 && d.getElementById(href.slice(1));
          if (t) t.scrollIntoView({ behavior: "smooth" });
        } else if (/^(https?:|mailto:|tel:)/i.test(href)) {
          window.open(href, "_blank", "noopener");
        }
        return;
      }
      const el = e.target.closest && e.target.closest("[data-sk]");
      if (el && el.getAttribute("contenteditable") === "true") return; // clique dentro do texto em edição
      e.preventDefault(); e.stopPropagation();
      if (el) select(el.getAttribute("data-sk"));
      else deselect();
    }, true);
    d.addEventListener("submit", e => e.preventDefault(), true);
    d.addEventListener("keydown", e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !(e.target.isContentEditable)) { e.preventDefault(); undo(); }
    });
  }

  const liveEl = id => fdoc() && fdoc().querySelector(`[data-sk="${id}"]`);
  const srcEl = id => S.src.querySelector(`[data-sk="${id}"]`);

  function markSelected(id) {
    const d = fdoc(); if (!d) return;
    d.querySelectorAll("[data-sk-sel]").forEach(e => e.removeAttribute("data-sk-sel"));
    const el = liveEl(id);
    if (el) el.setAttribute("data-sk-sel", "");
  }

  function finishTextEdit() {
    const d = fdoc(); if (!d) return;
    d.querySelectorAll('[contenteditable="true"]').forEach(el => {
      el.removeAttribute("contenteditable");
      el.blur();
    });
  }

  const INLINE = new Set(["B", "STRONG", "EM", "I", "SPAN", "BR", "A", "SMALL", "SUP", "SUB", "U", "MARK", "S", "CODE"]);
  function isTextual(el) {
    if (el.tagName === "IMG") return false;
    if (Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) return true;
    // sem texto direto: só conta como texto se os filhos forem todos "de linha" (negrito, span…)
    return !!el.textContent.trim() && Array.from(el.children).every(c => INLINE.has(c.tagName) && !c.querySelector("img,svg"));
  }

  function select(id) {
    finishTextEdit();
    S.selId = id;
    markSelected(id);
    const live = liveEl(id), src = srcEl(id);
    if (!live || !src) return deselect();
    if (src.tagName !== "IMG" && isTextual(src)) startTextEdit(id);
    renderSel();
  }

  function deselect() {
    finishTextEdit();
    S.selId = null;
    const d = fdoc();
    if (d) d.querySelectorAll("[data-sk-sel]").forEach(e => e.removeAttribute("data-sk-sel"));
    renderSel();
  }

  function startTextEdit(id) {
    const live = liveEl(id), src = srcEl(id);
    if (!live || !src) return;
    // restaura a marcação do fonte (as animações podem ter picotado o texto em spans)
    if (live.innerHTML !== src.innerHTML) live.innerHTML = src.innerHTML;
    live.setAttribute("contenteditable", "true");
    live.removeAttribute("data-sk-hover");
    let snap = false;
    live.oninput = () => {
      if (!snap) { pushHistory(); snap = true; }
      src.innerHTML = live.innerHTML;
      src.querySelectorAll("[contenteditable],[data-sk-hover],[data-sk-sel]").forEach(e => {
        e.removeAttribute("contenteditable"); e.removeAttribute("data-sk-hover"); e.removeAttribute("data-sk-sel");
      });
      markDirty();
    };
    live.onkeydown = e => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); deselect(); }
      if (e.key === "Escape") { e.preventDefault(); deselect(); }
    };
    live.onpaste = e => { // cola só texto puro
      e.preventDefault();
      const txt = (e.clipboardData || window.clipboardData).getData("text/plain");
      fdoc().execCommand("insertText", false, txt);
    };
    live.focus();
    try {
      const sel = fdoc().getSelection(), r = fdoc().createRange();
      r.selectNodeContents(live); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
    } catch (e) { /* ok */ }
  }

  /* ---------------- painel "Editar" ---------------- */
  const TAG_NAMES = { H1: "Título principal", H2: "Título", H3: "Subtítulo", H4: "Subtítulo", P: "Parágrafo", A: "Link / botão", BUTTON: "Botão", IMG: "Foto", LI: "Item de lista", SPAN: "Texto", BLOCKQUOTE: "Citação", FIGCAPTION: "Legenda", LABEL: "Rótulo", SMALL: "Texto pequeno", STRONG: "Destaque", EM: "Ênfase", DIV: "Texto", LEGEND: "Texto" };

  function renderSel() {
    const box = $("#edSel");
    if (!S.selId) {
      box.innerHTML = `
        <div class="ed-empty">
          <div class="ed-empty__ico">✎</div>
          <p><b>Clique em qualquer texto, foto ou botão do site.</b></p>
          <p class="ed-hint">Texto: digite direto na página (Enter termina). Foto: troque pelo botão aqui do lado. Use “Navegar” pra rolar e clicar no site normalmente.</p>
        </div>${expiryHtml()}`;
      wireExpiry();
      return;
    }
    const src = srcEl(S.selId);
    if (!src) { box.innerHTML = ""; return; }
    const tag = src.tagName;
    const name = tag === "IMG" || isTextual(src) ? (TAG_NAMES[tag] || "Texto") : "Bloco / seção";
    const link = src.closest("a[href]");
    let html = `<div class="ed-card"><div class="ed-card__head"><span class="ed-chip">${name}</span><button class="ed-x" id="edDesel" title="Fechar">×</button></div>`;

    if (tag === "IMG") {
      html += `
        <div class="ed-imgprev"><img src="${esc(absUrl(src.getAttribute("src")))}" alt="" /></div>
        <button class="btn btn--sm btn--brand btn--block" id="edImgBtn">Trocar foto</button>
        <label class="ed-lbl">Descrição da foto (Google e acessibilidade)</label>
        <input class="field__input" id="edAlt" value="${esc(src.getAttribute("alt") || "")}" />`;
    } else if (isTextual(src)) {
      html += `<p class="ed-hint">Digite direto no site. <b>Enter</b> termina · <b>Shift+Enter</b> quebra linha.</p>`;
    }
    if (link) {
      html += `
        <label class="ed-lbl">Endereço do link</label>
        <input class="field__input" id="edHref" value="${esc(link.getAttribute("href") || "")}" placeholder="https://… ou https://wa.me/55…" />
        <p class="ed-hint">WhatsApp: https://wa.me/55DDDNÚMERO · Telefone: tel:+55DDDNÚMERO</p>`;
    }
    html += `
      <div class="ed-row">
        <button class="btn btn--sm btn--ghost" id="edParent" title="Selecionar o bloco em volta">⬑ Bloco de cima</button>
        <button class="btn btn--sm btn--ghost ed-danger" id="edDel">Apagar</button>
      </div></div>`;
    box.innerHTML = html;

    $("#edDesel").onclick = deselect;
    $("#edImgBtn") && ($("#edImgBtn").onclick = () => $("#edFile").click());
    const alt = $("#edAlt");
    if (alt) alt.onchange = () => { pushHistory(); src.setAttribute("alt", alt.value.trim()); const l = liveEl(S.selId); l && l.setAttribute("alt", alt.value.trim()); markDirty(); };
    const href = $("#edHref");
    if (href) href.onchange = () => {
      pushHistory();
      link.setAttribute("href", href.value.trim());
      const id = link.getAttribute("data-sk"), l = id && liveEl(id);
      if (l) l.setAttribute("href", href.value.trim());
      markDirty(); toast("Link atualizado ✓");
    };
    $("#edDel").onclick = () => {
      pushHistory();
      const l = liveEl(S.selId);
      src.remove(); l && l.remove();
      S.selId = null; markDirty(); renderSel(); toast("Apagado. Ctrl+Z desfaz.");
    };
    $("#edParent").onclick = () => {
      let p = src.parentElement;
      while (p && p !== S.src.body && !p.hasAttribute("data-sk")) {
        p.setAttribute("data-sk", String(S.nextId++));
        const lp = liveEl(S.selId) && liveEl(S.selId).parentElement;
        // o vivo precisa ganhar o mesmo id no mesmo nível
        if (lp) lp.setAttribute("data-sk", p.getAttribute("data-sk"));
      }
      if (p && p !== S.src.body) select(p.getAttribute("data-sk"));
    };
  }

  /* validade da prévia (meta arqhunter-criado: some depois de 7 dias) */
  function expiryHtml() {
    const m = S.src && S.src.querySelector('meta[name="arqhunter-criado"]');
    if (!m) return "";
    const c = new Date((m.getAttribute("content") || "") + "T00:00:00");
    if (isNaN(c)) return "";
    const fim = new Date(c.getTime() + 7 * 864e5);
    const dias = Math.ceil((fim - Date.now()) / 864e5);
    const fmt = d => d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    const txt = dias > 0 ? `Prévia no ar até <b>${fmt(fim)}</b> (${dias} ${dias === 1 ? "dia" : "dias"})` : `<b style="color:var(--bad)">Prévia vencida</b> desde ${fmt(fim)} — o cliente vê “Prévia expirada”`;
    return `<div class="ed-card ed-exp"><p class="ed-hint" style="margin:0 0 10px">⏳ ${txt}</p>
      <button class="btn btn--sm btn--block ed-renew" id="edRenew">⟳ Renovar por mais 7 dias</button></div>`;
  }
  function wireExpiry() {
    const b = $("#edRenew"); if (!b) return;
    b.onclick = () => {
      const m = S.src.querySelector('meta[name="arqhunter-criado"]'); if (!m) return;
      pushHistory(); m.setAttribute("content", today()); markDirty(); renderSel();
      // renovar já grava sozinho (antes dependia de clicar em "Gravar no site" e confundia)
      if (S.canSave) { save().then(() => { if (!S.dirty) toast("Renovada e gravada ✓ O site volta pro ar em ~1 minuto.", 4500); }); }
      else toast("Renovada aqui, mas sem permissão pra gravar: " + (S.saveBlock || ""));
    };
  }

  function absUrl(u) {
    if (!u) return "";
    if (/^(https?:|data:|blob:|\/)/i.test(u)) return u;
    return `/p/${slug}/${u.replace(/^\.\//, "")}`;
  }

  /* ---------------- trocar foto ---------------- */
  function resizeToWebp(file, max = 1800) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(b => (b ? resolve({ blob: b, w: c.width, h: c.height }) : reject(new Error("falha ao converter"))), "image/webp", 0.82);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error("imagem inválida"));
      img.src = URL.createObjectURL(file);
    });
  }

  $("#edFile").addEventListener("change", async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file || !S.selId) return;
    const src = srcEl(S.selId); if (!src || src.tagName !== "IMG") return;
    try {
      setStatus("Enviando foto…");
      const { blob, w, h } = await resizeToWebp(file);
      let url;
      const sess = sb && (await sb.auth.getSession()).data.session;
      if (sess) {
        const path = `${sess.user.id}/sites/${slug}/${Date.now()}.webp`;
        const { error } = await sb.storage.from("referencias").upload(path, blob, { contentType: "image/webp", upsert: true });
        if (error) throw error;
        url = sb.storage.from("referencias").getPublicUrl(path).data.publicUrl;
      } else {
        url = URL.createObjectURL(blob); // local, sem login: só pré-visualiza
        toast("Sem login: a foto aparece aqui, mas não dá pra gravar.");
      }
      pushHistory();
      src.setAttribute("src", url);
      src.removeAttribute("srcset");
      const pic = src.closest("picture");
      if (pic) pic.querySelectorAll("source").forEach(s => s.remove());
      // mantém a proporção certa pra não dar "pulo" de layout
      if (src.hasAttribute("width") || src.hasAttribute("height")) {
        const ow = +src.getAttribute("width") || 0;
        if (ow) { src.setAttribute("height", String(Math.round(ow * h / w))); }
        else { src.setAttribute("width", String(w)); src.setAttribute("height", String(h)); }
      }
      markDirty();
      render(true);
      setStatus(S.dirty ? "Edições não gravadas" : "", S.dirty ? "warn" : "");
      toast("Foto trocada ✓");
    } catch (err) {
      setStatus("Falha ao enviar foto", "bad");
      toast("Não consegui enviar a foto: " + (err.message || err));
    }
  });

  /* ---------------- Estilo: cores ---------------- */
  function rootStyleEl() {
    return $$("style", S.src).find(s => /:root\s*\{/.test(s.textContent));
  }
  function allCss() {
    return $$("style", S.src).map(s => s.textContent).join("\n") + "\n" + $$("[style]", S.src).map(e => e.getAttribute("style")).join("\n");
  }
  const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))$/i;
  function readVars() {
    const st = rootStyleEl(); if (!st) return [];
    const m = st.textContent.match(/:root\s*\{([^}]*)\}/); if (!m) return [];
    const out = [];
    m[1].replace(/--([\w-]+)\s*:\s*([^;]+)/g, (_, n, v) => { out.push({ name: n, value: v.trim() }); return _; });
    return out;
  }
  function setVar(name, value) {
    const st = rootStyleEl(); if (!st) return;
    const re = new RegExp(`(:root\\s*\\{[^}]*?--${name.replace(/[-]/g, "\\-")}\\s*:\\s*)([^;}]+)`);
    st.textContent = st.textContent.replace(re, `$1${value}`);
    const d = fdoc(); d && d.documentElement.style.setProperty("--" + name, value);
  }
  function toHex6(v) {
    v = v.trim();
    if (/^#[0-9a-f]{3}$/i.test(v)) return "#" + v.slice(1).split("").map(c => c + c).join("");
    if (/^#[0-9a-f]{6}$/i.test(v)) return v;
    return null;
  }
  function renderColors() {
    const box = $("#edColors");
    const css = allCss();
    const vars = readVars().filter(v => COLOR_RE.test(v.value));
    if (!vars.length) { box.innerHTML = `<p class="ed-hint">Esse site não usa variáveis de cor.</p>`; return; }
    box.innerHTML = vars.map(v => {
      const uses = (css.match(new RegExp(`var\\(--${v.name.replace(/[-]/g, "\\-")}[),\\s]`, "g")) || []).length;
      const hex = toHex6(v.value);
      return `<div class="ed-color" data-var="${esc(v.name)}">
        <label class="ed-swatch" style="background:${esc(v.value)}">${hex ? `<input type="color" value="${hex}" />` : ""}</label>
        <div class="ed-color__info"><b>${esc(v.name)}</b><span>usada em ${uses} ${uses === 1 ? "lugar" : "lugares"}</span></div>
        <input class="ed-color__val" value="${esc(v.value)}" spellcheck="false" />
      </div>`;
    }).join("");
    $$(".ed-color", box).forEach(row => {
      const name = row.dataset.var;
      const pick = $("input[type=color]", row), val = $(".ed-color__val", row), sw = $(".ed-swatch", row);
      let snap = false;
      const apply = v => {
        if (!snap) { pushHistory(); snap = true; }
        setVar(name, v); sw.style.background = v; markDirty();
      };
      if (pick) {
        pick.oninput = () => { val.value = pick.value; apply(pick.value); };
        pick.onchange = () => { snap = false; };
      }
      val.onchange = () => {
        const v = val.value.trim();
        if (!COLOR_RE.test(v)) { toast("Cor inválida. Ex.: #1a2b3c"); return; }
        apply(v); snap = false;
        const hx = toHex6(v); if (pick && hx) pick.value = hx;
      };
    });
  }

  /* ---------------- Estilo: fontes ---------------- */
  const FONTS = [
    ["Inter", "wght@300..800", "sans"], ["Manrope", "wght@300..800", "sans"], ["Poppins", "wght@300;400;500;600;700;800", "sans"],
    ["Montserrat", "wght@300..800", "sans"], ["Sora", "wght@300..800", "sans"], ["Outfit", "wght@300..800", "sans"],
    ["DM Sans", "wght@300..800", "sans"], ["Nunito", "wght@300..800", "sans"], ["Raleway", "wght@300..800", "sans"],
    ["Work Sans", "wght@300..800", "sans"], ["Lato", "wght@300;400;700;900", "sans"], ["Space Grotesk", "wght@300..700", "sans"],
    ["Fraunces", "opsz,wght@9..144,300..900", "serif"], ["Playfair Display", "wght@400..900", "serif"],
    ["Cormorant Garamond", "wght@300;400;500;600;700", "serif"], ["Lora", "wght@400..700", "serif"],
    ["DM Serif Display", "", "serif"], ["Libre Baskerville", "wght@400;700", "serif"], ["Bebas Neue", "", "display"]
  ];
  function fontLink() {
    return $$("link[href*='fonts.googleapis.com/css']", S.src)[0] || null;
  }
  function linkFamilies(link) {
    const href = link.getAttribute("href");
    const q = href.split("?")[1] || "";
    return q.split("&").filter(p => p.startsWith("family=")).map(p => decodeURIComponent(p.slice(7).split(":")[0].replace(/\+/g, " ")));
  }
  function usageOf(family) {
    // onde a família aparece no site (pra dizer "títulos" / "texto")
    const d = fdoc(); if (!d) return "";
    const first = el => el ? getComputedStyle(el).fontFamily.split(",")[0].replace(/["']/g, "").trim() : "";
    const roles = [];
    if (first(d.querySelector("h1,h2")) === family) roles.push("nos títulos");
    if (first(d.querySelector("p")) === family || first(d.body) === family) roles.push("no texto");
    return roles.join(" e ");
  }
  function swapFont(from, to) {
    const spec = FONTS.find(f => f[0] === to);
    const link = fontLink();
    if (link) {
      const [base, q = ""] = link.getAttribute("href").split("?");
      const parts = q.split("&").map(p => {
        if (!p.startsWith("family=")) return p;
        const name = decodeURIComponent(p.slice(7).split(":")[0].replace(/\+/g, " "));
        if (name !== from) return p;
        return "family=" + to.replace(/ /g, "+") + (spec && spec[1] ? ":" + spec[1] : "");
      });
      link.setAttribute("href", base + "?" + parts.join("&"));
    }
    const reName = new RegExp(`(["']?)${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1(?=\\s*[,;}"'!]|\\s*$)`, "g");
    const q = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const quoted = new RegExp(`(["'])${q}\\1`, "g");
    const fix = css => css.replace(quoted, `'${to}'`).replace(/(font(?:-family)?\s*:[^;}]*|--[\w-]*font[\w-]*\s*:[^;}]*)/gi, seg => seg.replace(reName, `'${to}'`));
    $$("style", S.src).forEach(s => { s.textContent = fix(s.textContent); });
    $$("[style]", S.src).forEach(e => e.setAttribute("style", fix(e.getAttribute("style"))));
  }
  function renderFonts() {
    const box = $("#edFonts");
    const link = fontLink();
    if (!link) { box.innerHTML = `<p class="ed-hint">Esse site não usa Google Fonts.</p>`; return; }
    const fams = linkFamilies(link);
    box.innerHTML = fams.map(f => {
      const role = usageOf(f);
      const opts = [f, ...FONTS.map(x => x[0]).filter(x => x !== f)];
      return `<div class="ed-font" data-font="${esc(f)}">
        <div class="ed-font__prev" style="font-family:'${esc(f)}'">Aa Bb Cc 123</div>
        <div class="ed-font__meta"><b>${esc(f)}</b><span>${role ? "usada " + role : "&nbsp;"}</span></div>
        <select class="field__input ed-font__sel">${opts.map(o => `<option ${o === f ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>
      </div>`;
    }).join("");
    $$(".ed-font", box).forEach(row => {
      $("select", row).onchange = e => {
        const to = e.target.value, from = row.dataset.font;
        if (to === from) return;
        pushHistory(); swapFont(from, to); markDirty();
        render(true);
        setTimeout(renderFonts, 700);
        toast(`Fonte trocada: ${from} → ${to}`);
      };
    });
    // carrega as fontes da lista pra prévia do seletor ficar fiel
    ensurePreviewFonts(fams);
  }
  function ensurePreviewFonts(fams) {
    const id = "ed-font-prev";
    if (document.getElementById(id)) document.getElementById(id).remove();
    const l = document.createElement("link");
    l.id = id; l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?" + fams.map(f => "family=" + f.replace(/ /g, "+")).join("&") + "&display=swap";
    document.head.appendChild(l);
  }

  /* ---------------- histórico / gravar ---------------- */
  function pushHistory() {
    S.history.push(serialize(S.src));
    if (S.history.length > 40) S.history.shift();
    $("#edUndo").disabled = false;
  }
  function undo() {
    const prev = S.history.pop();
    $("#edUndo").disabled = !S.history.length;
    if (!prev) return;
    S.src = parse(prev);
    S.selId = null;
    markDirty();
    render(true);
    renderSel(); renderColors(); setTimeout(renderFonts, 500);
  }
  function markDirty() {
    S.dirty = true;
    $("#edSave").disabled = !S.canSave;
    setStatus(S.canSave ? "Edições não gravadas" : "Só visualização · " + (S.saveBlock || "sem permissão pra gravar"), "warn");
  }

  async function save() {
    if (!S.canSave || !S.dirty) return;
    finishTextEdit();
    const btn = $("#edSave");
    btn.disabled = true; btn.textContent = "Gravando…";
    try {
      const tk = await token();
      const r = await fetch("/api/site", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tk}` },
        body: JSON.stringify({ slug, html: cleanHtml(), sha: S.sha })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Erro ${r.status}`);
      S.sha = d.sha; S.dirty = false;
      setStatus("Gravado ✓ · no ar em ~1 minuto", "good");
      toast("Gravado! O site atualiza sozinho em ~1 minuto.", 4000);
    } catch (err) {
      setStatus("Não gravou: " + err.message, "bad");
      toast("Não gravou: " + err.message, 5000);
      btn.disabled = false;
    } finally {
      btn.textContent = "Gravar no site";
    }
  }

  /* ---------------- Pedidos do cliente ---------------- */
  const REVIEW_URL = tk => `${location.origin}/revisao.html?t=${tk}`;

  async function loadReview() {
    const box = $("#edReq");
    const sess = sb && (await sb.auth.getSession()).data.session;
    if (!sess) { box.innerHTML = `<p class="ed-hint">Entre no skadi (na aba principal) pra criar o link de revisão e ver os pedidos do cliente.</p>`; return; }
    const { data, error } = await sb.from("site_reviews").select("token, round").eq("slug", slug).maybeSingle();
    if (error) {
      box.innerHTML = /site_reviews|relation|schema cache/i.test(error.message || "")
        ? `<p class="ed-hint">⚠️ Falta rodar o SQL <b>supabase/revisao.sql</b> no Supabase pra ligar os pedidos do cliente.</p>`
        : `<p class="ed-hint">Erro: ${esc(error.message)}</p>`;
      return;
    }
    S.review = data || null;
    if (S.review) {
      const r = await sb.from("site_requests").select("*").eq("token", S.review.token).order("n");
      S.requests = r.data || [];
    } else S.requests = [];
    renderReview();
  }

  function claudePrompt(list) {
    const lines = list.map(q => `#${q.n} — ${q.note}${q.target ? `\n   (onde: “${q.target}”)` : ""}${q.image_url ? `\n   foto enviada pelo cliente: ${q.image_url}` : ""}`).join("\n");
    return `Ajustes pedidos pelo cliente no site-prévia "${slug}" (arquivo p/${slug}/index.html do repositório do skadi, no ar em ${location.origin}/p/${slug}/).

Aplique estes pedidos mantendo o design, a velocidade (PageSpeed 90+) e o mobile-first. Fotos novas: use a URL enviada, com width/height e loading="lazy".

${lines}

Depois de aplicar, publique a prévia de novo (tool save_preview do skadi, ou commit em p/${slug}/index.html) e me diga o que mudou em cada número.`;
  }

  function renderReview() {
    const box = $("#edReq");
    const open = S.requests.filter(q => q.status !== "feito");
    const badge = $("#edReqCount");
    badge.hidden = !open.length; badge.textContent = open.length;
    if (!S.review) {
      box.innerHTML = `
        <div class="ed-empty">
          <div class="ed-empty__ico">💬</div>
          <p><b>Mande o site pro cliente revisar.</b></p>
          <p class="ed-hint">Ele abre um link, clica em qualquer parte do site e escreve o que quer mudar (pode anexar foto). Os pedidos aparecem aqui, numerados.</p>
          <button class="btn btn--sm btn--brand btn--block" id="edMkReview">Criar link de revisão</button>
        </div>`;
      $("#edMkReview").onclick = async () => {
        const { data, error } = await sb.from("site_reviews").insert({ slug }).select("token, round").single();
        if (error) { toast("Erro: " + error.message); return; }
        S.review = data; S.requests = []; renderReview();
        // quadro de produção: o site passa pra "Revisão com o cliente"
        sb.from("site_board").upsert({ slug, stage: "revisao" }, { onConflict: "owner,slug" }).then(() => {}, () => {});
      };
      return;
    }
    const url = REVIEW_URL(S.review.token);
    const byRound = {};
    S.requests.forEach(q => { (byRound[q.round] = byRound[q.round] || []).push(q); });
    const rounds = Object.keys(byRound).map(Number).sort((a, b) => b - a);
    box.innerHTML = `
      <div class="ed-card">
        <label class="ed-lbl">Link de revisão do cliente</label>
        <div class="ed-linkrow"><input class="field__input" readonly value="${esc(url)}" id="edRevUrl" /><button class="btn btn--sm" id="edCopyRev">Copiar</button></div>
        <div class="ed-row">
          <a class="btn btn--sm btn--ghost" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent("Fiz uma prévia do seu site novo. Dá uma olhada e, se quiser mudar algo, é só clicar no ponto do site e escrever: " + url)}">Mandar no WhatsApp</a>
          <a class="btn btn--sm btn--ghost" target="_blank" rel="noopener" href="${esc(url)}">Abrir como cliente</a>
        </div>
      </div>
      <div class="ed-reqhead">
        <b>Rodada ${S.review.round}</b> · ${open.length} ${open.length === 1 ? "pedido aberto" : "pedidos abertos"}
        <span class="ed-reqhead__btns">
          <button class="btn btn--sm btn--ghost" id="edReload" title="Atualizar">↻</button>
          <button class="btn btn--sm btn--ghost" id="edNewRound">Nova rodada</button>
        </span>
      </div>
      ${open.length ? `<button class="btn btn--sm btn--brand btn--block" id="edToClaude">Copiar ${open.length} ${open.length === 1 ? "pedido" : "pedidos"} pro Claude</button>` : ""}
      ${S.requests.length ? rounds.map(rd => `
        <div class="ed-round">Rodada ${rd}</div>
        ${byRound[rd].map(q => `
          <div class="ed-req ${q.status === "feito" ? "is-done" : ""}" data-id="${q.id}">
            <span class="ed-req__n">${q.n}</span>
            <div class="ed-req__body">
              <p>${esc(q.note)}</p>
              ${q.target ? `<small>em “${esc(q.target)}”</small>` : ""}
              ${q.image_url ? `<a href="${esc(q.image_url)}" target="_blank" rel="noopener"><img src="${esc(q.image_url)}" alt="foto do cliente" class="ed-req__img" loading="lazy" /></a>` : ""}
              <div class="ed-req__acts">
                <button class="ed-link" data-act="see">Ver no site</button>
                <label class="ed-check"><input type="checkbox" data-act="done" ${q.status === "feito" ? "checked" : ""}/> Feito</label>
              </div>
            </div>
          </div>`).join("")}`).join("") : `<p class="ed-hint">Nenhum pedido ainda. Quando o cliente marcar algo no link, aparece aqui (clique ↻ pra atualizar).</p>`}`;

    $("#edCopyRev").onclick = () => { navigator.clipboard.writeText(url); toast("Link copiado ✓"); };
    $("#edReload").onclick = loadReview;
    $("#edNewRound").onclick = async () => {
      const nr = S.review.round + 1;
      const { error } = await sb.from("site_reviews").update({ round: nr }).eq("token", S.review.token);
      if (error) { toast("Erro: " + error.message); return; }
      S.review.round = nr; renderReview(); toast(`Rodada ${nr} aberta. Os próximos pedidos entram nela.`);
    };
    $("#edToClaude") && ($("#edToClaude").onclick = () => { navigator.clipboard.writeText(claudePrompt(open)); toast("Copiado! Cole no Claude Code.", 3500); });
    $$(".ed-req", box).forEach(row => {
      const q = S.requests.find(x => x.id === row.dataset.id);
      $("[data-act=see]", row).onclick = () => seeRequest(q);
      $("[data-act=done]", row).onchange = async e => {
        const status = e.target.checked ? "feito" : "aberto";
        const { error } = await sb.from("site_requests").update({ status }).eq("id", q.id);
        if (error) { toast("Erro: " + error.message); e.target.checked = !e.target.checked; return; }
        q.status = status; renderReview();
      };
    });
  }

  function seeRequest(q) {
    const d = fdoc(); if (!d) return;
    if (S.mode !== "browse") setMode("browse");
    let el = null;
    try { el = q.path ? d.querySelector(q.path) : null; } catch (e) { el = null; }
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.classList.add("sk-flash"); setTimeout(() => el.classList.remove("sk-flash"), 3000);
    } else if (typeof q.py === "number") {
      const h = d.documentElement.scrollHeight;
      d.defaultView.scrollTo({ top: Math.max(0, q.py * h - 200), behavior: "smooth" });
    }
  }

  /* ---------------- UI geral ---------------- */
  function setMode(m) {
    S.mode = m;
    $$(".ed-mode").forEach(b => b.classList.toggle("is-on", b.dataset.mode === m));
    if (m === "browse") deselect();
  }
  $$(".ed-mode").forEach(b => (b.onclick = () => setMode(b.dataset.mode)));

  $$(".ed-tab").forEach(b => (b.onclick = () => {
    $$(".ed-tab").forEach(x => x.classList.toggle("is-on", x === b));
    $$(".ed-pane").forEach(p => (p.hidden = p.dataset.pane !== b.dataset.tab));
    if (b.dataset.tab === "style") { renderColors(); renderFonts(); }
    if (b.dataset.tab === "req") loadReview();
  }));

  const DEV = { desk: "100%", tab: "820px", cel: "390px" };
  $$(".ed-dev").forEach(b => (b.onclick = () => {
    $$(".ed-dev").forEach(x => x.classList.toggle("is-on", x === b));
    $("#edWrap").style.width = DEV[b.dataset.dev];
    $("#edWrap").classList.toggle("is-device", b.dataset.dev !== "desk");
  }));

  $("#edCompare").onclick = () => {
    S.comparing = !S.comparing;
    finishTextEdit();
    $("#edCompare").classList.toggle("is-on", S.comparing);
    $("#edCompare").textContent = S.comparing ? "Voltar à edição" : "Comparar";
    $("#edCompareTag").hidden = !S.comparing;
    $(".ed-side").classList.toggle("is-muted", S.comparing);
    render(true, S.comparing ? S.original : undefined);
  };
  $("#edUndo").onclick = undo;
  $("#edSave").onclick = save;
  document.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { e.preventDefault(); undo(); }
  });
  window.addEventListener("beforeunload", e => { if (S.dirty && S.canSave) { e.preventDefault(); e.returnValue = ""; } });

  /* ---------------- start ---------------- */
  async function start() {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) {
      setStatus("Abra pelo skadi (falta o site na URL)", "bad");
      $("#edSel").innerHTML = `<p class="ed-hint">Use <code>editor.html?slug=nome-do-site</code> — ou o botão “Editar site” na ficha do lead.</p>`;
      return;
    }
    $("#edSlug").textContent = slug;
    $("#edOpen").href = `/p/${slug}/`;
    document.title = `Editar ${slug} · skadi`;
    try {
      const html = await loadSource();
      S.src = parse(html);
      annotate(S.src);
      S.original = serialize(S.src);
      render(false);
      renderSel();
      setStatus(S.canSave ? "Tudo gravado" : "Só visualização · " + S.saveBlock, S.canSave ? "" : "warn");
      if (sb) loadReview(); // pra mostrar o número de pedidos abertos na aba
    } catch (err) {
      setStatus(err.message, "bad");
    }
  }
  start();
})();
