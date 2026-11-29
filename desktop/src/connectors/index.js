// ============================================================
// Camada de conectores do skadi — abstrai o "cérebro" que gera os sites.
// Hoje: Claude Code e Codex (CLIs locais do usuário = usa o PLANO dele, sem API).
// Cada provider implementa a mesma interface, então o resto do app não muda
// quando o usuário troca entre Claude Code e Codex.
// ============================================================
const claudeCode = require("./claude-code");
const codex = require("./codex");

const PROVIDERS = { "claude-code": claudeCode, codex: codex };

function get(id) {
  return PROVIDERS[id] || null;
}

// lista pro front montar o seletor ("Claude Code" / "Codex")
function list() {
  return Object.values(PROVIDERS).map((p) => ({ id: p.id, label: p.label, bin: p.bin }));
}

// diz se o CLI do provider está instalado na máquina
async function detect(id) {
  const p = get(id);
  if (!p) return { id, installed: false, error: "provider desconhecido" };
  try {
    return await p.detect();
  } catch (e) {
    return { id, installed: false, error: String(e && e.message ? e.message : e) };
  }
}

// gera (site/mensagem) pelo provider escolhido — etapa 2 liga de verdade
async function generate(id, context) {
  const p = get(id);
  if (!p) throw new Error("provider desconhecido: " + id);
  return p.generate(context);
}

module.exports = { PROVIDERS, get, list, detect, generate };
