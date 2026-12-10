// POST /api/pv {s: slug} → registra 1 abertura da prévia (chamado pelo script das prévias)
import crypto from "node:crypto";
import { rpc } from "./_wa.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = {}; } }
  const slug = String((b && b.s) || "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) return res.status(204).end();
  const ua = String(req.headers["user-agent"] || "").slice(0, 200);
  if (/bot|crawl|spider|lighthouse|headless|whatsapp|facebookexternalhit|pagespeed/i.test(ua)) return res.status(204).end();
  const ip = String(req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "").split(",")[0].trim();
  const visitor = crypto.createHash("sha256").update(ip + "|" + ua).digest("hex").slice(0, 16);   // não guarda o IP
  try { await rpc("preview_hit", { p_slug: slug, p_visitor: visitor, p_ua: ua }); } catch (e) { /* sem a tabela ainda: ignora */ }
  return res.status(204).end();
}
