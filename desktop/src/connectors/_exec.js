// Helpers pra rodar comandos locais. Em app de GUI no Mac o PATH vem "pelado",
// então pra achar o CLI a gente passa por um shell de login (pega o PATH real).
const { execFile } = require("child_process");

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 20000, maxBuffer: 1024 * 1024 * 8, ...opts }, (err, stdout, stderr) => {
      if (err) return reject(Object.assign(err, { stdout: String(stdout || ""), stderr: String(stderr || "") }));
      resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

// caminho do binário (ou null) usando o shell de login pra herdar o PATH do usuário
async function which(bin) {
  const shell = process.env.SHELL || "/bin/zsh";
  try {
    const { stdout } = await run(shell, ["-lc", "command -v " + bin]);
    const p = stdout.trim().split("\n")[0];
    return p || null;
  } catch {
    return null;
  }
}

module.exports = { run, which };
