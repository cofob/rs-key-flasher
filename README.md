# RS-Key Web Flasher

A web app for downloading, signing, and flashing [RS-Key](https://github.com/TheMaxMur/RS-Key) firmware on RP2350 devices.

**Live app:** [https://flash.rskey.dev/](https://flash.rskey.dev/)

## Features

- Select a release or local UF2 file.
- Search CI preview history by pull request, branch, actor, or commit.
- Verify the GitHub immutable-release attestation in the browser, and optionally also in the Worker.
- Verify firmware SHA-256 before downloading or flashing.
- Compare a local UF2 SHA-256 with all official release assets.
- Sign firmware with a key for each device and flash it on devices with Secure Boot.
- Set up Secure Boot step by step, in the order of the RS-Key production guide. The page reads the device and shows the next step.

Flashing requires a desktop Chromium browser on HTTPS or localhost. Firmware download and UF2 signing remain available without WebUSB.

## Development

Requires Node.js 24.11 or newer.

```sh
npm install
npm run dev
npm test
npm run typecheck
npm run build
```

The generated Rust/WASM preview archive fallback is committed. A normal Node.js build does not need Rust. To regenerate it, install Rust 1.98.0, `wasm32-unknown-unknown`, and `wasm-bindgen-cli` 0.2.127, then run:

```sh
npm run wasm:build
```

## Deployment

The service runs on Workers Free. The pages are exported at build time and Static Assets serves them, so a page view does not start the Worker. Select one of two layouts:

| Layout | Commands | Use |
| --- | --- | --- |
| Complete | `npm run deploy` | Pages, API, and storage in one account |
| Hybrid | `npm run deploy:frontend` and `npm run deploy:api` | Pages in one account, API and storage in a different account |

Set `CLOUDFLARE_ACCOUNT_ID` for each command when you use more than one account. Set the `GITHUB_TOKEN` secret on the Worker that has the API. Without it, GitHub applies the rate limit to the shared Cloudflare addresses and refreshes can fail.

### Complete layout

`wrangler.jsonc` configures this layout. Create the storage and add the IDs to the file:

```sh
wrangler kv namespace create GITHUB_CACHE
wrangler d1 create rs-key-flasher-previews
wrangler d1 migrations apply rs-key-flasher-previews --remote
wrangler r2 bucket create rs-key-flasher-release-assets
wrangler r2 bucket cors set rs-key-flasher-release-assets --file asset-storage-cors.json
wrangler secret put GITHUB_TOKEN
```

Connect a public domain to the bucket and set it in `ASSET_PUBLIC_BASE_URL`. If this domain cached objects before the CORS policy was applied, purge that hostname.

The old domain needs only a redirect rule in its zone (Rules, Redirect Rules) and a proxied DNS record. Use the expression `http.host eq "rskey.fob.wtf" and not starts_with(http.request.uri.path, "/api/")` and this dynamic target, with "Preserve query string" off:

```
concat("https://flash.rskey.dev", http.request.uri.path, "?from_old_domain=true&", http.request.uri.query)
```

Do not redirect `/api/` while the RS-Key publisher uses the old address. An HTTP client removes the `Authorization` header when a redirect goes to a different host.

### Hybrid layout

- `wrangler.api.jsonc` configures the API, the storage, and the scheduled jobs. It redirects page requests to `PAGES_REDIRECT_ORIGIN` and adds `from_old_domain=true`. It never redirects `/api/`.
- `wrangler.frontend.jsonc` configures the pages. The build puts the API origin from `VITE_FLASHER_API_BASE` in the pages. The default is `https://rskey.fob.wtf`.

To change without an interruption, deploy in this sequence:

1. `npm run deploy:api:with-pages` keeps the pages on the old domain and adds CORS to the API.
2. `npm run deploy:frontend` publishes the new domain. Test it.
3. `npm run deploy:api` starts the redirect. To stop it, do step 1 again.

The first API deployment deletes the `PreviewArchiver` Durable Object class. You cannot restore it with `wrangler rollback`. The class has no data.

### Preview archives

The RS-Key publisher sends one `tar.zst` archive for each build. The API stores it and does not decompress it. The browser verifies the SHA-256 of each file.

The API also accepts the earlier upload with 20 separate files, but this upload can exceed the CPU limit of Workers Free. On Workers Paid, the optional archiver Worker compresses these builds in a Cloudflare Container and removes the separate files after 24 hours:

```sh
wrangler queues create rs-key-preview-tasks-dlq
wrangler queues create rs-key-preview-tasks
npm run deploy:archiver
```

The privileged `preview-publish` workflow authenticates with a short-lived GitHub Actions OIDC token. The Worker verifies GitHub's signature, the dedicated audience, the immutable RS-Key repository ID, and the publisher workflow ref on `main`. Preview publishing does not use a shared secret.

### Release data

An hourly job refreshes the release list, and a second job copies missing assets to storage. The API reports the list as stale when the last successful refresh is more than 24 hours old.

`RELEASE_ATTESTATION_MODE` selects the check in the Worker:

- `claims` (default) checks that the attestation describes the repository, the tag, and the SHA-256 of every asset. It does not verify the signature.
- `signature` also verifies the keyless signature. One release needs more CPU time than Workers Free permits, so use this mode only on Workers Paid. `wrangler.api.jsonc` uses it because the API account is on Workers Paid.

The browser always verifies the signature before it trusts a release. `serverVerification` in `/api/releases` shows which check the Worker completed.

## Notes

Secure Boot and OTP changes can be permanent. Read the warnings in the app before provisioning a device.

`lib/github-trusted-root.json` contains the GitHub Sigstore trust root used for offline verification. Refresh it with a current `gh attestation trusted-root` result when GitHub rotates this root.

## License

Copyright © 2026 cofob (Egor Ternovoi) and RS-Key contributors. Licensed under [AGPL-3.0-only](LICENSE).

- The logo and the base of the styles come from the [RS-Key landing page](https://github.com/RS-Key/landing) and the [WebAuthn playground](https://github.com/RS-Key/demo), AGPL-3.0-only.
- [Geist](public/fonts/geist-LICENSE.txt) and [Geist Mono](public/fonts/geist-mono-LICENSE.txt) are distributed under the SIL Open Font License 1.1.
