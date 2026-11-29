// Expõe uma API mínima e segura pro front do skadi (window.skadiDesktop).
// Assim o mesmo site funciona no navegador (sem isso) e no app (com a ponte MCP).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("skadiDesktop", {
  isDesktop: true,
  version: "0.1.0",
  // lista os conectores disponíveis (Claude Code, Codex)
  providers: () => ipcRenderer.invoke("skadi:providers"),
  // verifica se um conector está instalado na máquina
  detect: (id) => ipcRenderer.invoke("skadi:detect", id),
  // gera (site/mensagem) usando o conector local — SEM gastar API (etapa 2)
  generate: (provider, context) => ipcRenderer.invoke("skadi:generate", { provider, context })
});
