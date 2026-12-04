# vercel-render-pdf

A small Vercel project that turns HTML into PDFs with headless Chromium
(`@sparticuz/chromium` + `playwright-core`). Run it as its own project so your
main app's functions stop shipping a 64 MB Chromium binary, and so the code
that runs a browser cannot reach your database.

**It has no access to anything.** No database, no cloud keys. Its only secret
is its own bearer token. HTML comes in inline or through a presigned GET link;
the PDF goes back inline or through a presigned PUT link. Inside the browser,
every request except `data:`, `blob:` and the origins the caller lists in
`allowedOrigins` is blocked, and every WebSocket is closed before it connects.

## API

- `POST /v1/render-pdf` with `Authorization: Bearer <INTERNAL_SERVICE_TOKEN>`.
  Request and response shapes are in `src/contract.ts`; it has no imports, so
  callers can copy it. A breaking change becomes `/v2`.
- `GET /v1/health` returns `{ "ok": true, "api": "v1" }`.
- `/` is a status page (`public/index.html`) that calls `/v1/health`.
  `outputDirectory` is `public`, so nothing else is served as a static file.

## Environment

| Variable | Purpose |
| --- | --- |
| `INTERNAL_SERVICE_TOKEN` | The token callers must send. At least 32 characters; shorter or missing means every call gets 503. |
| `INTERNAL_SERVICE_TOKEN_NEXT` | Optional second token during a rotation. |
| `CHROMIUM_EXECUTABLE_PATH` | Local runs only: use this Chromium instead of `@sparticuz/chromium`. |
| `LOG_LEVEL` | pino level, default `info`. |

Rotate without downtime: set the new value as `INTERNAL_SERVICE_TOKEN_NEXT`,
switch callers to it, then move it to `INTERNAL_SERVICE_TOKEN` and clear
`_NEXT`.

## Deploy

1. Create a Vercel project from this repo, Framework Preset: Other.
2. Set `INTERNAL_SERVICE_TOKEN`.
3. Deploy. `vercel.json` gives the render function 300 s and bundles the
   Chromium binary.

The bearer token is the only gate, so Vercel Authentication can stay off.

## Logging

One JSON line per event (pino) with `service: "render-pdf"` and the deployed
commit as `version`, written synchronously to stdout. Presigned links are
logged by host only, and errors by name, never by message.

## Tests

```bash
bun install
bun test
bun run typecheck
```

## License

MIT © Brotsky, LLC
