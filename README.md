# RS-Key Web Flasher

Download, sign, and flash [RS-Key](https://github.com/TheMaxMur/RS-Key) firmware on RP2350 devices from the browser: **[flash.rskey.dev](https://flash.rskey.dev/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="The flasher with three steps: firmware, board, and flash">
</picture>

Flashing requires a desktop Chromium browser. Secure Boot and OTP changes can be permanent, so read the warnings in the app first.

## Development

Requires Node.js 24.11 or newer.

```sh
npm install
npm run dev
npm test
```

See [Deployment](docs/deployment.md) for the Cloudflare setup.

## License

[AGPL-3.0-only](LICENSE). Copyright © 2026 cofob (Egor Ternovoi) and RS-Key contributors.
