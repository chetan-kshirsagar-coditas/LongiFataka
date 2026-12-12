# Deployed code must run in its real runtime
Applies when: vercel, serverless, api/, deploy, deployed, handler, handlers, esm, import, config, env
- Serverless code under `api/` runs on Vercel as native ESM when package.json has `"type": "module"`. Relative imports there MUST carry an explicit `.js` extension (`from '../_lib/config.js'`, even though the source file is `.ts`). Extensionless imports pass Vite and Vitest but crash on Vercel with ERR_MODULE_NOT_FOUND.
- Never swallow a configuration error silently. Log, server-side only, which variable is missing or invalid (names, never values), and keep the HTTP response generic.
- Passing tests under Vite is not proof the deployed function runs. Add a test that guards runtime-only failure modes (module resolution, env vars) when you add serverless code.
Checked by: reviewer agent.
