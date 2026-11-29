// ============================================================
// skadi — app desktop (Electron). Abre o skadi numa janela nativa.
// A ponte MCP (Claude Code / Codex) entra pelos handlers IPC abaixo.
// ============================================================
const { app, BrowserWindow, shell, ipcMain, Menu, nativeImage } = require("electron");
const path = require("path");
const connectors = require("./src/connectors");

// URL do skadi. Dá pra apontar pro local em dev: SKADI_URL=http://localhost:8777 npm start
const APP_URL = process.env.SKADI_URL || "https://arqhunter.vercel.app";

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: "#0a0b10",          // evita flash branco no load (dark skadi)
    titleBarStyle: "default",             // barra padrão do Mac: arrasta e redimensiona normal
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.loadURL(APP_URL);

  // links externos (templates, WhatsApp, Maps…) abrem no navegador do sistema
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  // segurança: não deixa a janela navegar pra fora do skadi
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(APP_URL)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
}

app.whenReady().then(() => {
  // ícone do skadi no Dock mesmo em dev (no .dmg o ícone já vem do build/icon.png)
  if (process.platform === "darwin" && app.dock) {
    try {
      const img = nativeImage.createFromPath(path.join(__dirname, "build", "icon.png"));
      if (!img.isEmpty()) app.dock.setIcon(img);
    } catch (e) {}
  }
  createWindow();
  Menu.setApplicationMenu(buildMenu());
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---- Ponte com os conectores (Claude Code / Codex) ----
// O front chama via window.skadiDesktop.* (ver preload.js). Etapa 2 liga de verdade.
ipcMain.handle("skadi:providers", async () => connectors.list());
ipcMain.handle("skadi:detect", async (_e, id) => connectors.detect(id));
ipcMain.handle("skadi:generate", async (_e, { provider, context }) =>
  connectors.generate(provider, context)
);

function buildMenu() {
  const isMac = process.platform === "darwin";
  return Menu.buildFromTemplate([
    ...(isMac ? [{ role: "appMenu" }] : []),
    { role: "editMenu" },
    {
      label: "Ver",
      submenu: [
        { role: "reload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    { role: "windowMenu" }
  ]);
}
