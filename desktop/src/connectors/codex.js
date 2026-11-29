// Conector: Codex (CLI `codex`, do ChatGPT). Usa o PLANO do usuário, sem gastar API.
const { which } = require("./_exec");

module.exports = {
  id: "codex",
  label: "Codex",
  bin: "codex",

  async detect() {
    const path = await which("codex");
    return { id: "codex", label: "Codex", installed: !!path, path: path || null };
  },

  // ETAPA 2: roda o Codex local em modo não-interativo pra gerar o site/mensagem.
  // ex.: codex exec "<prompt com os dados do lead>" e devolve o HTML gerado.
  async generate(/* context */) {
    throw new Error("Conector Codex: a geração chega na etapa 2.");
  }
};
