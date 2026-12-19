// ============================================================
// skadi — janela do WhatsApp (só pra você, logado no skadi)
//   GET  /api/wa?a=status → configurado? conectado? limite do WhatsApp?
//   POST /api/wa?a=setup  → liga o recebimento de respostas na uazapi
//                           (ADICIONA um destino; não mexe no do seu outro produto)
//   POST /api/wa?a=test   → manda uma mensagem de teste pro seu WhatsApp
//   POST /api/wa?a=trial  → teste do fluxo: manda a abertura pra um número
//                           seu (outro WhatsApp), como se fosse um lead
//   POST /api/wa?a=sendlink → manda o link da prévia pro lead (você aprovou)
//   POST /api/wa?a=skiplink → tira o lead da lista "Querem ver a prévia" ({sent:true} = "já mandei por fora")
//   POST /api/wa?a=sendfile → manda uma imagem ou PDF (proposta, orçamento…) pro lead, com legenda
//   POST /api/wa?a=run    → roda o disparo agora (fora do horário automático)
//   POST /api/wa?a=busca  → completa a lista da semana agora (api/_busca.js)
//   POST /api/wa?a=sync   → etapa mudou no CRM → RoiData + etiquetas
// Sempre exige o login do skadi (Authorization: Bearer <token do Supabase>)
// e só funciona pra quem é dono da chave do robô (CRON_SECRET).
// ============================================================
import { env, missingEnv, rpc, rest, userFromJwt, uaz, roi, ROI_STAGE, waStatus, waLimits, sendText, labelIds, syncStage, runDaily, messageFor, waPhone, wantsPreview, PUBLIC_URL } from "./_wa.js";

import { listaDaSemana } from "./_busca.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const jwt = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const user = await userFromJwt(jwt).catch(() => null);
  if (!user || !user.id) return res.status(401).json({ error: "Entre no skadi." });

  const a = String((req.query && req.query.a) || "status");
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const missing = missingEnv();
  const { runKey } = env();
  let ownerOk = false;
  if (runKey) { try { ownerOk = (await rpc("wa_whoami", { p_key: runKey })) === user.id; } catch (e) { ownerOk = false; } }

  try {
    if (a === "status") {
      const out = { missing, owner_ok: ownerOk, connected: false };
      if (ownerOk) out.rescued = await rescanWants(user.id, jwt, runKey).catch(() => 0);
      // na configuração inicial (sem chave do robô ainda) deixa conferir a conexão
      if (env().uazUrl && env().uazToken && (ownerOk || !runKey)) {
        const st = await waStatus().catch(e => ({ connected: false, err: e.message }));
        out.connected = st.connected; out.profile = st.profile || ""; if (st.err) out.err = st.err;
        if (st.connected) {
          const l = await waLimits(); out.can_new = l.canNew; out.limit_msg = l.msg;
          const ids = await labelIds().catch(() => ({}));
          out.labels = { prospect: !!ids.prospect, done: !!ids.done };
          const hooks = await uaz("GET", "/webhook").catch(() => null);
          const list = Array.isArray(hooks) ? hooks : (hooks && Array.isArray(hooks.webhooks) ? hooks.webhooks : (hooks ? [hooks] : []));
          const mine = list.find(h => String(h.url || "").includes("/api/wa-hook"));
          out.webhook = mine ? { ok: mine.enabled !== false, health: mine.health && (mine.health.status || mine.health.state) || null } : null;
          // ligação antiga ignorava as mensagens que você manda: atualiza sozinho (pra ver o link mandado do celular)
          const ex = mine && (Array.isArray(mine.excludeMessages) ? mine.excludeMessages : String(mine.excludeMessages || "").split(","));
          if (ownerOk && mine && mine.id && ex.map(x => String(x).trim()).includes("fromMeYes")) {
            await uaz("POST", "/webhook", { action: "update", id: mine.id, enabled: true, url: mine.url, events: ["messages"],
              excludeMessages: ["wasSentByApi", "isGroupYes"], addUrlEvents: false, addUrlTypesMessages: false }).catch(() => null);
          }
        }
      }
      return res.status(200).json(out);
    }

    if (!ownerOk) return res.status(403).json({ error: missing.length ? `Falta configurar na Vercel: ${missing.join(", ")}` : "Essa automação é de outra conta." });

    if (a === "setup") {
      const cfg = (await rest(`wa_config?select=hook_key&owner=eq.${user.id}`, jwt))[0];
      if (!cfg) return res.status(400).json({ error: "Salve a configuração do WhatsApp primeiro." });
      const url = `${PUBLIC_URL}/api/wa-hook?k=${cfg.hook_key}`;
      const hooks = await uaz("GET", "/webhook").catch(() => null);
      const list = Array.isArray(hooks) ? hooks : (hooks && Array.isArray(hooks.webhooks) ? hooks.webhooks : []);
      const mine = list.find(h => String(h.url || "").includes("/api/wa-hook"));
      const payload = {
        enabled: true, url, events: ["messages"],
        excludeMessages: ["wasSentByApi", "isGroupYes"],   // as suas (fromMe) chegam pra ver se você mandou o link da prévia
        addUrlEvents: false, addUrlTypesMessages: false
      };
      if (mine && mine.id) await uaz("POST", "/webhook", { action: "update", id: mine.id, ...payload });
      else await uaz("POST", "/webhook", { action: "add", ...payload });
      return res.status(200).json({ ok: true });
    }

    if (a === "test") {
      const cfg = (await rest(`wa_config?select=notify_number&owner=eq.${user.id}`, jwt))[0];
      const to = String((cfg && cfg.notify_number) || "").replace(/\D/g, "");
      if (!to) return res.status(400).json({ error: "Coloque o seu WhatsApp pra avisos e salve." });
      await sendText(to, "✅ skadi: o seu WhatsApp está ligado ao skadi. Daqui sai o disparo automático e os avisos de quem responder.");
      return res.status(200).json({ ok: true });
    }

    // teste do fluxo: cria um lead de teste (escondido do CRM, sem RoiData e sem
    // etiqueta) e manda a abertura de verdade. Quando esse número responder, sai a
    // sequência e, na resposta seguinte, o aviso — igual a um lead real.
    if (a === "trial") {
      const phone = waPhone({ telefone: body.phone });
      if (!phone) return res.status(400).json({ error: "Número inválido. Use DDD + número, ex.: 19 99999-9999." });
      const cfg = (await rest(`wa_config?select=sender_name,msg_d0&owner=eq.${user.id}`, jwt))[0];
      if (!cfg) return res.status(400).json({ error: "Salve a configuração do WhatsApp primeiro." });
      const chk = await uaz("POST", "/chat/check", { numbers: [phone] }).catch(() => null);
      const c = Array.isArray(chk) ? chk[0] : null;
      if (c && c.isInWhatsapp === false) return res.status(400).json({ error: "Esse número não tem WhatsApp." });
      const jid = (c && c.jid) || phone;
      const sample = body.sample && typeof body.sample === "object" ? body.sample : {};
      const pick = (k) => (sample[k] !== undefined ? sample[k] : undefined);
      const prospect = {
        id: `teste-${Date.now()}`, teste: true, telefone: phone, whatsapp: phone,
        nome: String(pick("nome") || "Studio Lume").slice(0, 120), cidade: pick("cidade") || (sample.nome ? "" : "Campinas"),
        nomeDono: pick("nomeDono") || "", site: pick("site") || "", siteFraco: pick("siteFraco") || "",
        siteScore: typeof pick("siteScore") === "number" ? pick("siteScore") : undefined,
        notaGoogle: typeof pick("notaGoogle") === "number" ? pick("notaGoogle") : (sample.nome ? undefined : 4.8),
        avaliacoes: typeof pick("avaliacoes") === "number" ? pick("avaliacoes") : (sample.nome ? undefined : 120)
      };
      // apaga o teste anterior (as mensagens ficam no histórico, soltas)
      await rest(`crm_leads?owner=eq.${user.id}&ext_id=like.teste-*`, jwt, { method: "DELETE" }).catch(() => null);
      // etapa "Em conversa": assim o disparo diário nunca manda follow-up pro número de teste
      const ins = await rest("crm_leads", jwt, { method: "POST", headers: { Prefer: "return=representation" },
        body: JSON.stringify({ owner: user.id, ext_id: prospect.id, stage: "conversa", prospect }) });
      const lead = Array.isArray(ins) ? ins[0] : ins;
      const text = messageFor(prospect, "d0", cfg);
      await sendText(jid, text);
      await rpc("wa_log", { p_key: runKey, p_rows: [
        { lead_id: lead.id, phone, jid, lid: (c && c.lid) || null, step: "d0", body: text, direction: "out" },
        { lead_id: lead.id, phone, jid, step: "lbl", direction: "out" }      // não etiqueta o teste
      ] });
      return res.status(200).json({ ok: true, text });
    }

    // manda um arquivo (imagem ou PDF) na conversa do lead — você escolhe na ficha do lead
    if (a === "sendfile") {
      const ext = String(body.ext_id || "");
      const lead = ext && (await rest(`crm_leads?select=id,prospect&owner=eq.${user.id}&ext_id=eq.${encodeURIComponent(ext)}`, jwt))[0];
      if (!lead) return res.status(404).json({ error: "Lead não encontrado no CRM." });
      const mime = String(body.mime || "");
      const data = String(body.data || "").replace(/^data:[^;]+;base64,/, "");
      if (!/^(image\/(png|jpe?g|webp)|application\/pdf)$/.test(mime)) return res.status(400).json({ error: "Mande uma imagem (PNG/JPG) ou um PDF." });
      if (!data || data.length > 4_000_000) return res.status(400).json({ error: "Arquivo grande demais (máx. ~3 MB)." });
      const last = (await rest(`wa_messages?select=jid,phone&lead_id=eq.${lead.id}&direction=eq.out&jid=not.is.null&order=created_at.desc&limit=1`, jwt))[0];
      const to = (last && (last.jid || last.phone)) || waPhone(lead.prospect || {});
      if (!to) return res.status(400).json({ error: "Esse lead não tem WhatsApp." });
      const isPdf = mime === "application/pdf";
      const name = String(body.name || (isPdf ? "proposta.pdf" : "proposta.png")).replace(/[^\w.\- ]+/g, "").slice(0, 80) || "arquivo";
      const caption = String(body.caption || "").trim().slice(0, 1500);
      await uaz("POST", "/send/media", { number: to, type: isPdf ? "document" : "image", file: data, text: caption, ...(isPdf ? { docName: name } : {}) });
      await rpc("wa_log", { p_key: runKey, p_rows: [{ lead_id: lead.id, phone: last && last.phone, jid: last && last.jid, step: "file", body: `[${name}] ${caption}`.slice(0, 2000), direction: "out" }] }).catch(() => null);
      return res.status(200).json({ ok: true });
    }

    // você aprovou: manda o link da prévia na conversa do lead
    if (a === "sendlink" || a === "skiplink") {
      const id = String(body.lead_id || "");
      if (!/^[0-9a-f-]{36}$/.test(id)) return res.status(400).json({ error: "Lead inválido." });
      const lead = (await rest(`crm_leads?select=id,prospect&id=eq.${id}&owner=eq.${user.id}`, jwt))[0];
      if (!lead) return res.status(404).json({ error: "Lead não encontrado." });
      const last = (await rest(`wa_messages?select=jid,phone&lead_id=eq.${id}&direction=eq.out&jid=not.is.null&order=created_at.desc&limit=1`, jwt))[0];
      if (a === "skiplink") {
        await rpc("wa_log", { p_key: runKey, p_rows: [{ lead_id: id, phone: last && last.phone, jid: last && last.jid, step: body.sent ? "link_manual" : "link_skip", direction: "out" }] });
        return res.status(200).json({ ok: true });
      }
      const link = String((lead.prospect && lead.prospect.previewUrl) || "").trim();
      if (!/^https?:\/\//.test(link)) return res.status(400).json({ error: "Esse lead ainda não tem prévia publicada. Gere no Claude/Codex primeiro." });
      const to = (last && (last.jid || last.phone)) || null;
      if (!to) return res.status(400).json({ error: "Não achei a conversa desse lead no WhatsApp." });
      let text = String(body.text || "").trim();
      if (!text) text = `Pronto! Montei essa versão pra ${lead.prospect.nome || "vocês"} 👇\n${link}\n\nDá uma olhada e me conta o que achou 🙂`;
      if (!text.includes(link)) text += `\n${link}`;
      await sendText(to, text.slice(0, 2000));
      await rpc("wa_log", { p_key: runKey, p_rows: [{ lead_id: id, phone: last.phone, jid: last.jid, step: "link", body: text.slice(0, 2000), direction: "out" }] });
      return res.status(200).json({ ok: true });
    }

    // completa a lista da semana agora (a mesma busca que roda sozinha na segunda)
    if (a === "busca") {
      if (!ownerOk) return res.status(403).json({ error: "Só o dono do robô." });
      const { notify_number, ...r } = await listaDaSemana();
      return res.status(200).json(r);
    }

    if (a === "run") {
      const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
      const n = await rest(`wa_messages?select=id&direction=eq.out&step=eq.d0&created_at=gte.${day}T03:00:00Z`, jwt).catch(() => null);
      return res.status(200).json(await runDaily({ manual: true, newToday: Array.isArray(n) ? n.length : null }));
    }

    if (a === "sync") {
      const ext = String(body.ext_id || "");
      if (!ext) return res.status(400).json({ error: "ext_id" });
      const lead = (await rest(`crm_leads?select=id,stage,roidata_id&ext_id=eq.${encodeURIComponent(ext)}&owner=eq.${user.id}`, jwt))[0];
      if (!lead) return res.status(404).json({ error: "lead não encontrado" });
      const m = (await rest(`wa_messages?select=jid,phone&lead_id=eq.${lead.id}&direction=eq.out&order=created_at.desc&limit=1`, jwt))[0];
      if (!m) return res.status(200).json({ ok: true, skip: "lead não foi abordado pelo robô" });
      return res.status(200).json({ ok: true, ...(await syncStage({ stage: lead.stage, roidata_id: lead.roidata_id, jid: m.jid, phone: m.phone })) });
    }

    // uma vez só: quem o robô levou pra "Em Negociação" no RoiData (lead em conversa no skadi) passa pra "Proposta Enviada".
    // Confere a etapa atual no RoiData antes: se você já mexeu no lead lá, não mexe.
    if (a === "roi_conversa") {
      if (!ownerOk) return res.status(403).json({ error: "Só o dono do robô." });
      const dry = !!body.dry;
      const leads = await rest(`crm_leads?select=id,roidata_id,prospect&owner=eq.${user.id}&stage=eq.conversa&roidata_id=not.is.null`, jwt);
      const out = { total: leads.length, movidos: [], ja_em_outra: [], erros: [] };
      const queue = leads.slice(); const t0 = Date.now();
      await Promise.all([0, 1, 2, 3].map(async () => {
        while (queue.length && Date.now() - t0 < 45000) {
          const l = queue.shift(); const nome = (l.prospect && l.prospect.nome) || l.id;
          if (l.prospect && l.prospect.teste) continue;
          try {
            const cur = await roi("GET", `/${encodeURIComponent(l.roidata_id)}`);
            const st = (cur && (cur.stage || (cur.lead && cur.lead.stage))) || "";
            if (st !== "Em Negociação") { out.ja_em_outra.push(`${nome} (${st || "?"})`); continue; }
            if (!dry) await roi("PATCH", `/${encodeURIComponent(l.roidata_id)}`, { stage: ROI_STAGE.conversa });
            out.movidos.push(nome);
          } catch (e) { out.erros.push(`${nome}: ${e.message}`); }
        }
      }));
      out.faltaram = queue.length;
      return res.status(200).json({ ok: true, dry, ...out });
    }

    return res.status(400).json({ error: "ação desconhecida" });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}

/* Relê as respostas dos últimos 7 dias: quem respondeu "sim" depois da sequência
   e ainda não está em "Querem ver a prévia" (nem recebeu o link) entra na lista.
   Corrige respostas que o robô não entendeu na hora. */
async function rescanWants(uid, jwt, runKey) {
  const since = new Date(Date.now() - 7 * 864e5).toISOString();
  const rows = await rest(`wa_messages?select=lead_id,phone,jid,step,direction,body,created_at&owner=eq.${uid}&lead_id=not.is.null&created_at=gte.${since}&order=created_at.asc&limit=5000`, jwt);
  const by = {};
  (rows || []).forEach(r => (by[r.lead_id] = by[r.lead_id] || []).push(r));
  const add = [];
  for (const [id, ms] of Object.entries(by)) {
    if (ms.some(m => ["quer_previa", "link", "link_skip", "link_manual"].includes(m.step))) continue;
    const lastPitch = ms.filter(m => m.step === "pitch_txt").pop();
    if (!lastPitch) continue;
    const yes = ms.find(m => m.direction === "in" && m.created_at > lastPitch.created_at && wantsPreview(m.body));
    if (yes) add.push({ lead_id: id, phone: yes.phone || lastPitch.phone, jid: lastPitch.jid || yes.jid, step: "quer_previa", body: String(yes.body || "").slice(0, 500), direction: "out" });
  }
  if (add.length) await rpc("wa_log", { p_key: runKey, p_rows: add });
  return add.length;
}
