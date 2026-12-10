// ============================================================
// skadi — RESPOSTAS DO WHATSAPP (webhook da uazapi)
// A uazapi chama /api/wa-hook?k=<hook_key> a cada mensagem que chega.
// Só reage a quem o robô do skadi abordou; o resto do seu WhatsApp
// (inclusive o seu outro produto) é ignorado.
//   • respondeu o "oi"  → o robô manda a sequência (um balão por parágrafo,
//                  com "digitando…"); "Em conversa" no skadi, "Em Negociação"
//                  no RoiData e etiqueta "Prospectados skadi"
//   • respondeu a sequência → aviso no seu WhatsApp: daqui pra frente é você
//   • pediu pra sair → "Descartado" / "Perdido", resposta educada e não
//                  recebe mais nada
// ============================================================
import { env, rpc, sendText, sendBubbles, bubblesFor, DEFAULT_MSGS, roiStage, setLabel, wantsPreview, PUBLIC_URL } from "./_wa.js";

export const config = { maxDuration: 60 };   // a sequência sai balão por balão (~20 s)

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(200).json({ ok: true });
  const k = String((req.query && req.query.k) || "");
  if (!k) return res.status(401).json({ error: "sem chave" });
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  const m = body && body.message;
  const ev = String((body && (body.EventType || body.event)) || "").toLowerCase();
  if (ev !== "messages" || !m || m.isGroup || m.wasSentByApi) return res.status(200).json({ ok: true, skip: true });

  const chatid = String(m.chatid || "");
  if (!/@(s\.whatsapp\.net|lid)$/.test(chatid)) return res.status(200).json({ ok: true, skip: true });

  // mensagem que VOCÊ mandou do celular: só interessa se tiver o link de uma prévia
  // (aí o lead sai de "Querem ver a prévia" sozinho). Nunca é tratada como resposta de lead.
  if (m.fromMe) {
    const txt = String(m.text || (m.content && (m.content.text || m.content.caption)) || "");
    const slugs = [...txt.matchAll(/\/p\/([a-z0-9][a-z0-9-]{0,80})/gi)].map(x => x[1].toLowerCase());
    if (slugs.length) {
      try {
        await rpc("wa_log", { p_key: env().runKey, p_rows: [{ lead_id: null, jid: chatid, step: "link_manual", body: txt.slice(0, 1000), direction: "out", wa_id: String(m.messageid || m.id || "") }] });
      } catch (e) { /* ignora */ }
    }
    return res.status(200).json({ ok: true, mine: true, link: slugs.length > 0 });
  }
  const fromJid = [chatid, String(m.sender || "")].find(x => /@s\.whatsapp\.net$/.test(x)) || "";
  const phone = fromJid ? fromJid.split("@")[0].replace(/\D/g, "") : "";
  const text = String(m.text || (m.messageType ? `[${m.messageType}]` : "")).slice(0, 4000);

  try {
    const r = await rpc("wa_inbound", { p_hook: k, p_jid: chatid, p_phone: phone, p_body: text, p_wa_id: String(m.messageid || m.id || "") });
    if (!r || !r.matched || r.dup) return res.status(200).json({ ok: true, matched: !!(r && r.matched) });

    const jobs = [];
    const teste = !!(r.prospect && r.prospect.teste);   // número de teste: sem RoiData e sem etiqueta
    const to = r.jid || chatid;
    if (r.optout) {
      jobs.push(sendText(to, "Combinado, não te mando mais mensagens. Obrigado pela atenção! 🙂"));
      if (!teste) jobs.push(roiStage(r.roidata_id, "descartado", r.phone));
    } else {
      if (r.first && !teste) {
        jobs.push(roiStage(r.roidata_id, "conversa", r.phone));
        if (!r.labeled) jobs.push(setLabel(to, "prospect"));
      }
      if (r.action === "pitch") {
        const tpl = (r.msg_pitch || "").trim() || DEFAULT_MSGS.pitch;
        const bubbles = bubblesFor(tpl, r.prospect || { nome: r.nome }, r.sender_name);
        jobs.push(sendBubbles(to, bubbles).then(() =>
          rpc("wa_log", { p_key: env().runKey, p_rows: bubbles.map(b => ({ lead_id: r.lead_id, phone: r.phone, jid: to, step: "pitch_txt", body: b, direction: "out" })) })));
      }
      // respondeu depois da sequência com um "sim"? → entra em "Querem ver a prévia" no skadi
      const quer = r.action !== "pitch" && wantsPreview(text);
      if (quer) {
        jobs.push(rpc("wa_log", { p_key: env().runKey, p_rows: [{ lead_id: r.lead_id, phone: r.phone, jid: to, step: "quer_previa", body: text.slice(0, 500), direction: "out" }] }));
      }
      if (r.action === "notify" && r.notify_number) {
        jobs.push(sendText(r.notify_number, quer
          ? `🎯 skadi: *${r.nome || "um lead"}* quer ver a prévia:\n“${text.slice(0, 300)}”\n\nAbra o skadi → WhatsApp → "Querem ver a prévia": gere no Claude/Codex e aprove o envio do link.\n${PUBLIC_URL}`
          : `🔔 skadi: *${r.nome || "um lead"}* respondeu:\n“${text.slice(0, 300)}”\n\nAgora é com você: continue a conversa no WhatsApp. Se a pessoa quiser ver a prévia, gere no Claude/Codex e mande o link.\n${PUBLIC_URL}`));
      }
    }
    await Promise.allSettled(jobs);
    return res.status(200).json({ ok: true, matched: true });
  } catch (e) {
    // responde 200 mesmo com erro, pra uazapi não travar a fila de webhooks
    return res.status(200).json({ ok: false, error: String(e.message || e) });
  }
}
