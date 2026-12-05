# Render HTML to PDF on Vercel

Vercel Render PDF is a deployable, token-authenticated HTTP service that converts HTML to PDF using headless Chromium. It is designed to run as a separate Vercel project.

[API contract](./src/contract.ts) · [License](./LICENSE)

A small Vercel project that turns HTML into PDFs with headless Chromium
(`@sparticuz/chromium` + `playwright-core`). Run it as its own project so your
main app's functions stop shipping a 64 MB Chromium binary, and so the code
that runs a browser cannot reach your database.

The service needs no database credentials or cloud keys. HTML comes in inline
or through a presigned GET link. The PDF goes back inline or through a
presigned PUT link. The renderer applies the caller's `allowedOrigins` list to
browser requests and blocks service workers and WebSockets.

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

Keep the bearer token on trusted application servers. Those callers choose
`htmlUrl`, `outputUrl`, and `allowedOrigins`. Use links and origins controlled
by your application when rendering user-submitted content.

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

## Frequently asked questions

### How does the renderer accept HTML and return a PDF?

Send HTML inline or through a presigned GET URL. Receive the PDF inline or send it to a presigned PUT URL. See the API contract for the request and response shapes.

## Credits

[Brotsky, LLC](https://www.brotskydesigns.com) built this service for
[MyGuardForce](https://www.myguardforce.com). Pull requests are managed with
[PRLane](https://www.prlane.com).

## License

MIT © Brotsky, LLC
