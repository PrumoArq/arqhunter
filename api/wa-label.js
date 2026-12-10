// ============================================================
// skadi — ETIQUETAS do WhatsApp (chamado pelo cron da Vercel às 20h)
// Põe "Prospectados skadi" em quem recebeu o "oi" hoje. Não manda mensagem.
// A Vercel manda "Authorization: Bearer <CRON_SECRET>"; sem isso, não roda.
// ============================================================
import { env, missingEnv, runLabels } from "./_wa.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const { runKey } = env();
  const auth = String(req.headers.authorization || "");
  if (!runKey || auth !== `Bearer ${runKey}`) return res.status(401).json({ error: "não autorizado" });
  const miss = missingEnv();
  if (miss.length) return res.status(500).json({ error: `Falta configurar na Vercel: ${miss.join(", ")}` });
  try {
    return res.status(200).json(await runLabels());
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
