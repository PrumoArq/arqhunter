/* ============================================================
   skadi — Revisão do cliente (revisao.html?t=TOKEN)
   ------------------------------------------------------------
   O cliente (sem login) abre o site dentro desta página, clica no ponto
   que quer mudar e escreve o pedido (pode anexar foto). Cada pedido vira
   um alfinete numerado. Tudo passa pelas funções review_* do Supabase,
   que só aceitam o token deste link.
   ?demo=<slug> → modo de teste local, sem banco.
   ============================================================ */
(function () {
  "use strict";
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const qs = new URLSearchParams(location.search);
  const TOKEN = qs.get("t") || "";
  const DEMO = qs.get("demo") || "";
  const cfg = window.ARQHUNTER_CONFIG || {};
  const sb = !DEMO && window.supabase && cfg.SUPABASE_URL ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: false } }) : null;

  const S = { info: null, list: [], mode: "mark", pending: null, file: null };
  const frame = $("#rvFrame");
  const fdoc = () => frame.contentDocument;

  function fail(msg) {
    document.body.insertAdjacentHTML("beforeend", `<div class="rv-msg"><div><h2>😕 ${esc(msg)}</h2><p>Peça um link novo pra quem te enviou.</p></div></div>`);
  }

  /* ---------- API (Supabase ou demo) ---------- */
  const api = {
    async info() {
      if (DEMO) return { slug: DEMO, round: 1 };
      const { data, error } = await sb.rpc("review_info", { p_token: TOKEN });
      if (error) throw error;
      return data;
    },
    async list() {
      if (DEMO) return S.list;
      const { data, error } = await sb.rpc("review_list", { p_token: TOKEN });
      if (error) throw error;
      return data || [];
    },
    async submit(p) {
      if (DEMO) {
        const row = { id: String(Date.now()), n: S.list.length + 1, round: 1, status: "aberto", ...p };
        return row;
      }
      const { data, error } = await sb.rpc("review_submit", {
        p_token: TOKEN, p_note: p.note, p_target: p.target, p_path: p.path,
        p_rx: p.rx, p_ry: p.ry, p_py: p.py, p_image_url: p.image_url || null
      });
      if (error) throw error;
      return data;
    },
    async remove(id) {
      if (DEMO) return;
      const { error } = await sb.rpc("review_delete", { p_token: TOKEN, p_id: id });
      if (error) throw error;
    },
    async upload(blob) {
      if (DEMO) return URL.createObjectURL(blob);
      const path = `${TOKEN}/${Date.now()}.webp`;
      const { error } = await sb.storage.from("revisao").upload(path, blob, { contentType: "image/webp" });
      if (error) throw error;
      return sb.storage.from("revisao").getPublicUrl(path).data.publicUrl;
    }
  };

  /* ---------- utilidades ---------- */
  function cssPath(el) {
    const d = el.ownerDocument;
    const parts = [];
    while (el && el !== d.body && el.nodeType === 1) {
      const tag = el.tagName.toLowerCase();
      let i = 1, s = el;
      while ((s = s.previousElementSibling)) if (s.tagName === el.tagName) i++;
      parts.unshift(`${tag}:nth-of-type(${i})`);
      el = el.parentElement;
    }
    return "body>" + parts.join(">");
  }
  function describe(el) {
    if (el.tagName === "IMG") return "Foto" + (el.alt ? `: ${el.alt}` : "");
    if (el.tagName === "VIDEO") return "Vídeo";
    const t = (el.textContent || "").replace(/\s+/g, " ").trim();
    return t ? (t.length > 90 ? t.slice(0, 88) + "…" : t) : el.tagName.toLowerCase();
  }
  function resizeToWebp(file, max = 1800) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(b => (b ? resolve(b) : reject(new Error("falha ao converter"))), "image/webp", 0.82);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error("imagem inválida"));
      img.src = URL.createObjectURL(file);
    });
  }

  /* ---------- alfinetes dentro do site ---------- */
  const PIN_CSS = `
    #sk-pins{position:absolute;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none}
    .sk-pin{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;
      background:linear-gradient(135deg,#d44afe,#002fff);color:#fff;font:700 13px/30px system-ui,sans-serif;text-align:center;
      box-shadow:0 0 0 3px #fff,0 6px 16px rgba(0,0,0,.35)}
    .sk-pin.is-new{background:#f5b53d;color:#1b1300}
    .sk-pin.is-done{opacity:.45}
    [data-rv-hover]{outline:2px dashed #d44afe !important;outline-offset:3px !important;cursor:crosshair !important}
    .sk-flash{animation:skflash 1.2s ease 2}
    @keyframes skflash{50%{outline:4px solid #f5b53d;outline-offset:6px}}`;

  function pinLayer() {
    const d = fdoc(); if (!d || !d.body) return null;
    let layer = d.getElementById("sk-pins");
    if (!layer) {
      const st = d.createElement("style"); st.textContent = PIN_CSS; d.head.appendChild(st);
      layer = d.createElement("div"); layer.id = "sk-pins"; d.body.appendChild(layer);
    }
    return layer;
  }
  function pinPos(q) {
    const d = fdoc(), w = d.defaultView;
    let el = null;
    try { el = q.path ? d.querySelector(q.path) : null; } catch (e) { el = null; }
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width || r.height) return { x: r.left + w.scrollX + (q.rx ?? 0.5) * r.width, y: r.top + w.scrollY + (q.ry ?? 0.5) * r.height, el };
    }
    const H = d.documentElement.scrollHeight, W = d.documentElement.clientWidth;
    return { x: (q.rx ?? 0.5) * W, y: (q.py ?? 0) * H, el: null };
  }
  function placePins() {
    const layer = pinLayer(); if (!layer) return;
    const items = S.list.slice();
    if (S.pending) items.push({ ...S.pending, n: "＋", _new: true });
    layer.innerHTML = items.map(q => {
      const p = pinPos(q);
      return `<div class="sk-pin ${q._new ? "is-new" : ""} ${q.status === "feito" ? "is-done" : ""}" style="left:${p.x}px;top:${p.y}px">${q.n}</div>`;
    }).join("");
  }

  /* ---------- lista lateral ---------- */
  function renderList() {
    $("#rvCount").textContent = S.list.length;
    const box = $("#rvList");
    if (!S.list.length) {
      box.innerHTML = `<div class="rv-empty">Nenhum pedido ainda.<br/>Clique em <b>＋ Pedir ajuste</b> e depois no ponto do site que você quer mudar.</div>`;
      return;
    }
    box.innerHTML = S.list.slice().reverse().map(q => `
      <div class="rv-item ${q.status === "feito" ? "is-done" : ""}" data-id="${esc(q.id)}">
        <span class="rv-item__n">${q.n}</span>
        <div style="min-width:0;flex:1">
          <p>${esc(q.note)}</p>
          ${q.target ? `<small>em “${esc(q.target)}”</small>` : ""}
          ${q.image_url ? `<img src="${esc(q.image_url)}" alt="foto anexada" loading="lazy" />` : ""}
          <div class="rv-item__acts">
            <button data-act="see">Ver no site</button>
            ${q.status === "feito" ? `<small>✓ feito</small>` : `<button class="rv-del" data-act="del">Apagar</button>`}
          </div>
        </div>
      </div>`).join("");
    box.querySelectorAll(".rv-item").forEach(row => {
      const q = S.list.find(x => String(x.id) === row.dataset.id);
      row.querySelector("[data-act=see]").onclick = () => {
        const p = pinPos(q);
        fdoc().defaultView.scrollTo({ top: Math.max(0, p.y - 220), behavior: "smooth" });
        if (p.el) { p.el.classList.add("sk-flash"); setTimeout(() => p.el.classList.remove("sk-flash"), 2600); }
      };
      const del = row.querySelector("[data-act=del]");
      if (del) del.onclick = async () => {
        if (!confirm(`Apagar o pedido ${q.n}?`)) return;
        try { await api.remove(q.id); S.list = S.list.filter(x => x !== q); renderList(); placePins(); }
        catch (e) { alert("Não consegui apagar: " + (e.message || e)); }
      };
    });
  }

  /* ---------- marcar ---------- */
  const PICK = "img,video,a,button,h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,label,figure";
  function wire() {
    const d = fdoc(); if (!d) return;
    pinLayer();
    let hov = null;
    d.addEventListener("mouseover", e => {
      if (S.mode !== "mark") return;
      const el = (e.target.closest && e.target.closest(PICK)) || e.target;
      if (hov && hov !== el) hov.removeAttribute("data-rv-hover");
      if (el && el !== d.body && el.id !== "sk-pins") { el.setAttribute("data-rv-hover", ""); hov = el; }
    });
    d.addEventListener("mouseout", () => { if (hov) hov.removeAttribute("data-rv-hover"); });
    d.addEventListener("click", e => {
      if (S.mode !== "mark") return;
      e.preventDefault(); e.stopPropagation();
      const el = (e.target.closest && e.target.closest(PICK)) || e.target;
      if (!el || el === d.body) return;
      el.removeAttribute("data-rv-hover");
      const r = el.getBoundingClientRect(), w = d.defaultView;
      S.pending = {
        target: describe(el),
        path: cssPath(el),
        rx: r.width ? Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) : 0.5,
        ry: r.height ? Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) : 0.5,
        py: (e.clientY + w.scrollY) / d.documentElement.scrollHeight
      };
      openPop();
      placePins();
    }, true);
    d.addEventListener("submit", e => { if (S.mode === "mark") e.preventDefault(); }, true);
    w_resize();
    setTimeout(placePins, 400); setTimeout(placePins, 1500);
  }
  function w_resize() {
    const w = fdoc().defaultView;
    let t; w.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(placePins, 150); });
  }

  function openPop() {
    $("#rvPopN").textContent = "#" + (S.list.length + 1);
    $("#rvPopTarget").textContent = "em “" + S.pending.target + "”";
    $("#rvNote").value = "";
    S.file = null; $("#rvFileName").textContent = "";
    $("#rvPop").hidden = false;
    setTimeout(() => $("#rvNote").focus(), 30);
  }
  function closePop() {
    $("#rvPop").hidden = true;
    S.pending = null; S.file = null;
    placePins();
  }
  $("#rvCancel").onclick = closePop;
  $("#rvFile").onchange = e => {
    S.file = e.target.files && e.target.files[0] || null;
    $("#rvFileName").textContent = S.file ? S.file.name : "";
    e.target.value = "";
  };
  $("#rvSend").onclick = async () => {
    const note = $("#rvNote").value.trim();
    if (!note) { $("#rvNote").focus(); return; }
    const btn = $("#rvSend");
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      let image_url = null;
      if (S.file) image_url = await api.upload(await resizeToWebp(S.file));
      const row = await api.submit({ ...S.pending, note, image_url });
      S.list.push(row);
      S.pending = null;
      $("#rvPop").hidden = true;
      renderList(); placePins();
      if (window.innerWidth > 860) $("#rvMain").classList.remove("is-closed");
    } catch (e) {
      alert("Não consegui enviar: " + (e.message || e));
    } finally {
      btn.disabled = false; btn.textContent = "Enviar pedido";
    }
  };

  function setMode(m) {
    S.mode = m;
    $$(".rv-mode").forEach(b => b.classList.toggle("is-on", b.dataset.mode === m));
    $("#rvTip").hidden = m !== "mark";
    if (m !== "mark" && !$("#rvPop").hidden) closePop();
  }
  $$(".rv-mode").forEach(b => (b.onclick = () => setMode(b.dataset.mode)));
  $("#rvToggle").onclick = () => $("#rvMain").classList.toggle("is-closed");

  /* ---------- start ---------- */
  async function start() {
    if (!TOKEN && !DEMO) return fail("Link de revisão incompleto");
    if (!DEMO && !sb) return fail("Não foi possível carregar a revisão");
    try {
      S.info = await api.info();
      if (!S.info || !S.info.slug) return fail("Esse link de revisão não existe mais");
      S.list = await api.list();
    } catch (e) {
      return fail("Não foi possível abrir a revisão");
    }
    $("#rvRound").textContent = `Rodada ${S.info.round} · clique em “Pedir ajuste” e depois no ponto do site que quer mudar`;
    renderList();
    frame.onload = wire;
    frame.src = `/p/${S.info.slug}/`;
    setTimeout(() => $("#rvTip") && S.mode === "mark" && ($("#rvTip").style.opacity = ".85"), 6000);
  }
  start();
})();
