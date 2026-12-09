// ============================================================
// skadi — DISPARO DIÁRIO do WhatsApp (chamado pelo cron da Vercel)
// vercel.json → seg a sex, 9h de Brasília. A Vercel manda
// "Authorization: Bearer <CRON_SECRET>"; sem isso, não roda.
// ============================================================
import { env, missingEnv, runDaily } from "./_wa.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const { runKey } = env();
  const auth = String(req.headers.authorization || "");
  if (!runKey || auth !== `Bearer ${runKey}`) return res.status(401).json({ error: "não autorizado" });
  const miss = missingEnv();
  if (miss.length) return res.status(500).json({ error: `Falta configurar na Vercel: ${miss.join(", ")}` });
  try {
    const r = await runDaily({ manual: false });
    return res.status(200).json(r);
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
