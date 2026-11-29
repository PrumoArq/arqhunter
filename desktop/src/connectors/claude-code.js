// Conector: Claude Code (CLI `claude`). Usa o PLANO do usuário, sem gastar API.
const { which } = require("./_exec");

module.exports = {
  id: "claude-code",
  label: "Claude Code",
  bin: "claude",

  async detect() {
    const path = await which("claude");
    return { id: "claude-code", label: "Claude Code", installed: !!path, path: path || null };
  },

  // ETAPA 2: roda o Claude Code local em modo headless pra gerar o site/mensagem.
  // ex.: claude -p "<prompt com os dados do lead + a skill arqhunter-site-builder>"
  //      e devolve o HTML gerado, que o skadi salva como prévia /p/<id>.
  async generate(/* context */) {
    throw new Error("Conector Claude Code: a geração chega na etapa 2.");
  }
};
