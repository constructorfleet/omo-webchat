# omo-webchat (npm wrapper)

The wrapper launches the matching prebuilt server and forwards arguments,
standard streams, signals and exit status. The release still contains seven npm
packages: this wrapper and six platform packages, selected by npm's `os`/`cpu`
fields. Every optional dependency has the exact wrapper version.

## Sealed engine companion

Use the companion from the **same webchat release**, not `npm install -g omo-ai`.
Release assets include `engine-release.json`, target-specific engine manifests,
`omo-webchat_engine_<os>_<arch>.tar.gz`, and `checksums.txt`. The release manifest
binds their digests; the server embeds its approved engine manifest identity and
rejects stock, changed, wrong-target or stale loaded engines.

Download the matching companion and verify its SHA-256 against the release
checksums before extracting it. Select the extracted entry explicitly:

```sh
CHAT_PI_BINARY=/absolute/path/to/engine/bin/omo.js \
  npx @constructorfleet/omo-webchat@0.11.2 --password '<secret>'
```

Node 24+ is required for the engine. No install hook downloads an engine, no
startup path installs one, and no global engine installation is replaced.
The native installer installs a versioned companion beside the server and prints
the explicit selection command. Image-managed installs select the sealed image
payload and retain `TH_MANAGED_BY_IMAGE=1`.

Existing discovery remains `CHAT_PI_BINARY`, then `omo` on PATH, then an existing
`omo-ai` package. Discovery is not approval: every connection must satisfy the
server's embedded policy. Set `CHAT_PI_BINARY` to avoid unrelated PATH entries.

The platform package `index.js` exports the absolute server executable path.
Linux/macOS binaries live under `exe/omo-webchat-bin`; Windows uses
`exe/omo-webchat-bin.exe`. Windows package names use `windows` while their npm
`os` field remains `win32`.

Stable npm versions use `latest`; prereleases use `next`. These webchat tags do
not select the engine version. Native targets without an approved engine build
and a passing native consumer are not release-ready.
