// ============================================================
// Servidor MCP do skadi. Dá pro Claude/Codex do usuário tools pra
// PUBLICAR a prévia de um site gerado — usando o PLANO dele, sem API.
// Transporte: stdio (é assim que o app do Claude conversa com o server).
// ============================================================
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
// o repo do skadi é a pasta acima de mcp/ (onde fica /p e o git com a deploy key)
const REPO = path.resolve(__dirname, "..");
const BASE_URL = process.env.SKADI_PREVIEW_BASE || "https://arqhunter.vercel.app";

function slugify(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "preview";
}

async function git(args) {
  return run("git", ["-C", REPO, ...args], { maxBuffer: 1024 * 1024 * 16 });
}

const server = new McpServer({ name: "skadi", version: "0.1.0" });

server.tool(
  "save_preview",
  "Publica a prévia de um site gerado para um lead do skadi. Salva o HTML em /p/<slug>/index.html, faz commit e push (vai pro ar na Vercel) e devolve a URL pública pra mandar pro cliente. Passe o HTML COMPLETO de 1 arquivo (HTML+CSS+JS inline), rápido e mobile-first.",
  {
    slug: z
      .string()
      .describe("identificador curto da prévia, só a-z/0-9/hífen (ex.: stefani-nogueira). Use o nome do negócio."),
    html: z.string().describe("o HTML COMPLETO do site, um único arquivo (com CSS e JS inline)."),
  },
  async ({ slug, html }) => {
    try {
      const s = slugify(slug);
      const rel = `p/${s}`;
      const dir = path.join(REPO, "p", s);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, "index.html"), html, "utf8");

      // modo de teste: escreve o arquivo mas não publica (sem commit/push)
      if (process.env.SKADI_MCP_DRYRUN === "1") {
        return { content: [{ type: "text", text: `(dry-run) HTML salvo em ${rel}/index.html — sem publicar.` }] };
      }

      await git(["add", "--", rel]);
      try {
        await git(["commit", "-m", `preview: ${s}`, "--", rel]);
      } catch (e) {
        // "nothing to commit" = HTML idêntico ao que já estava; segue e republica
        if (!/nothing to commit/i.test(String(e.stdout || e.stderr || e.message))) throw e;
      }
      await git(["push", "origin", "main"]);

      const url = `${BASE_URL}/${rel}/`;
      return { content: [{ type: "text", text: `✅ Prévia publicada: ${url}\n(cole esse link no campo "Prévia do site novo" do lead no skadi)` }] };
    } catch (err) {
      const msg = String(err && (err.stderr || err.message) ? err.stderr || err.message : err);
      return { content: [{ type: "text", text: `Falhou ao publicar a prévia: ${msg}` }], isError: true };
    }
  }
);

const transport = new StdioServerTransport();
await server.connect(transport);
