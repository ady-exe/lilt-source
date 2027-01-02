# Contributing to Lilt

Thanks for helping. Lilt is MIT licensed and contributions are welcome.

- **Security issues:** report them privately — see [SECURITY.md](SECURITY.md). Do not open a public issue with exploit details.
- **Bugs and feature requests:** use the issue forms in this repository or in the [public repository](https://github.com/ady-exe/lilt/issues). The public repo is where most users watch releases; the code lives here.

## Development setup

On Windows you need Windows 10/11, Node.js 24+ and the .NET Framework 4.x C# compiler that ships with Windows. On Linux you need Node.js 24+, `gcc`, `pkg-config`, `libglib2.0-dev` (to build the MPRIS helper), and for the helper integration test `dbus`, `dbus-x11`/`dbus-run-session` and `python3-gi`. There is no install step for the app runtime beyond `npm ci` for dev tooling.

```powershell
npm ci
npm run check              # TypeScript typecheck + 213 tests (C# artwork policy tests run on Windows)
npm run package            # Windows: dist/Lilt.exe, SHA256SUMS.txt, LICENSE.txt, THIRD-PARTY-NOTICES.txt
npm run package:linux      # Linux: build/lilt-media + dist/Lilt-linux-x64.tar.gz
npm run build:linux-media  # Linux helper only
npm run benchmark          # optional Windows tray/dashboard RAM+CPU run (needs dist/Lilt.exe and Spotify)
npm run widget-benchmark   # optional Windows mini-player/notification stress run
```

```bash
# On Linux (Ubuntu/Debian package names):
sudo apt-get install build-essential pkg-config libglib2.0-dev dbus dbus-x11 python3-gi gir1.2-glib-2.0
npm ci
npm run build:linux-media
dbus-run-session -- npm test
dbus-run-session -- node test/linux/mpris-helper-test.mjs
npm run package:linux
```

`npm test` compiles and runs `test/artworkPolicyTests.cs` against `src/desktop/ArtworkPolicy.cs` on Windows, so the artwork policy checks run in CI too. On Linux `test/linux/mpris-helper-test.mjs` runs the compiled helper against a mock MPRIS service, `test/linux/package-smoke.mjs` tests the packaged binary/API/`--doctor`, and `test/linux/install-test.mjs` exercises `install.sh`, autostart and `uninstall.sh`. The tests do not need a Spotify account, a running Discord client or the internet; only the optional benchmarks use real Spotify playback.

## Making changes

- Keep changes focused and consistent with the surrounding code.
- TypeScript runs directly on Node 24: stick to erasable syntax, explicit `.ts` imports and `import type` for types. `npm run typecheck` must pass.
- The Windows desktop host and helper are compiled with the .NET Framework C# compiler; keep new C# code compatible with the syntax used in `src/desktop/` (the build does not enable newer language versions).
- The Linux helper is C11/GIO (`src/media/linux/LiltMedia.c`); build it with `npm run build:linux-media` and keep it warning-clean with `-Wall -Wextra`. The Linux package and browser-dashboard limitations are documented in `README.md` and `scripts/linux/README-linux.txt`.
- No new runtime dependencies unless there is a strong reason; the distributed app uses Node built-ins, Windows/.NET, the pinned WebView2 SDK on Windows and system GLib/GIO on Linux.
- Preserve the MIT licence and the authorship/AI disclosure in `README.md` and `important.md`. If AI tools helped with a contribution, say so in the pull request.
- Do not commit release signing keys, tokens, personal paths, or built artefacts (`dist/`, `build/`, `node_modules/` are ignored).

Before opening a pull request:

1. Run `npm run check`.
2. If you changed desktop/UI code, run `npm run package` and do a quick manual check of the affected window/tray flow (or note what still needs a manual check).
3. Describe what changed and how you tested it. For user-visible changes, a before/after screenshot is appreciated.

## Release signing

Releases include `SHA256SUMS.txt.sig`, an Ed25519 signature over `SHA256SUMS.txt`. The public key and its key id are embedded in `src/updateSigningKey.ts`; the matching private key must never be committed. Maintainers run `npm run sign-release` with `LILT_RELEASE_KEY` pointing at the private key (default `~/.lilt/release-signing-key.pem`). `npm run release-keygen` creates a new key pair for a future key rotation. Losing the private key means existing installs will not accept updates signed with a new key, so back it up securely.

## Licence

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
