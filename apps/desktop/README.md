# MyVault Desktop

Tauri 2 desktop client — React/TypeScript UI, Rust core (crypto, vault, SSH), SQLite.

See the repo root `README.md` and `docs/` for architecture and development setup.

```bash
pnpm dev          # Vite dev server only
pnpm tauri dev    # full desktop app (Rust core + UI)
pnpm test         # Vitest
pnpm lint         # ESLint
pnpm typecheck    # tsc --noEmit
```
