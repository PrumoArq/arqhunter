// ============================================================
// skadi — LISTA DA SEMANA (chamado pelo cron da Vercel)
// vercel.json → toda segunda, 2 vezes: entre 6h e 7h e entre 7h e 8h de Brasília
// (a segunda só completa se faltou), antes do disparo das 9h.
// A Vercel manda "Authorization: Bearer <CRON_SECRET>"; sem isso, não roda.
// ============================================================
import { env, missingEnv, sendText } from "./_wa.js";
import { listaDaSemana } from "./_busca.js";

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const { runKey } = env();
  const auth = String(req.headers.authorization || "");
  if (!runKey || auth !== `Bearer ${runKey}`) return res.status(401).json({ error: "não autorizado" });
  const miss = missingEnv();
  if (miss.length) return res.status(500).json({ error: `Falta configurar na Vercel: ${miss.join(", ")}` });
  try {
    const { notify_number, ...r } = await listaDaSemana();
    // segunda tentativa e ainda faltou: avisa no WhatsApp
    const ultima = new Date().getUTCHours() >= 10;
    if (ultima && !r.off && r.n < r.meta && notify_number) await sendText(notify_number, `⚠️ skadi: ${r.note} Dá pra completar no skadi → WhatsApp → Buscar agora.`).catch(() => null);
    return res.status(200).json(r);
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
