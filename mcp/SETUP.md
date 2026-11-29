# Conector MCP do skadi — como usar

O que é: um servidor MCP que dá ao **seu Claude** (e depois ao Codex) a tool
**`save_preview`** — ele gera o site do cliente e **publica a prévia** (`/p/<slug>/` →
`arqhunter.vercel.app/p/<slug>/`) **sem gastar API** (usa o seu plano).

## 1. Ativar (uma vez)
O arquivo `.mcp.json` já está na raiz do projeto. Quando você **abrir o Claude Code
nesta pasta (ARQHunter)**, ele detecta o servidor `skadi` e pede pra aprovar — é só
**aprovar**. (Se já estava aberto, reabra a sessão pra ele carregar.)

Pra conferir que entrou, na conversa do Claude Code você pode perguntar
"quais tools do skadi você tem?" — deve aparecer `save_preview`.

## 2. Gerar um site e publicar
Na conversa do Claude Code (dentro deste projeto, pra ter a skill
`arqhunter-site-builder`), peça algo como:

> Reconstrua o site da **Stéfani Nogueira** reaproveitando logo, cores, copy e fotos
> do site atual dela, em 1 arquivo HTML rápido e mobile-first (padrão da skill
> arqhunter-site-builder). Depois **publique com a tool `save_preview` do skadi**,
> usando `slug: stefani-nogueira`.

O Claude gera o HTML e chama a `save_preview` → ela salva, dá `git push` e te devolve
a **URL pública**. Você cola essa URL no campo **"Prévia do site novo"** do lead no
skadi, clica em **Medir site novo**, e o "hoje × depois" fica real.

## Observações
- O push usa a **deploy key** já configurada no repo (`core.sshCommand`). Nada de chave
  no código.
- Teste seguro (sem publicar): rode com `SKADI_MCP_DRYRUN=1` que ele só escreve o arquivo.
- Caminho do node no `.mcp.json` é absoluto (`/Users/lucasprini/.local/bin/node`) porque
  o app do Claude lança o server com PATH mínimo.
