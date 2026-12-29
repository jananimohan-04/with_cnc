#!/usr/bin/env bash
# Builds the installer for old Windows (8.1, and any 32-bit Windows), signs it, adds it to the GitHub release v$VERSION
# and lists it in that release's latest.json as "windows-i686", so installed copies on old Windows update themselves.
# Run by .github/workflows/desktop-release.yml after the normal installer is published (dist/ is already built).
set -euo pipefail
cd "$(dirname "$0")/.."

rustup toolchain install nightly --profile minimal -c rust-src --no-self-update

# Everything the app needs from the C runtime goes inside the exe: old Windows may not have it installed.
export TAURI_CONFIG='{"build":{"beforeBuildCommand":"","windows":{"staticVCRuntime":false}},"bundle":{"createUpdaterArtifacts":false}}'
(cd src-tauri && RUSTFLAGS="-C target-feature=+crt-static" cargo +nightly build --release \
  --target i686-win7-windows-msvc --features tauri/custom-protocol -Z build-std=std,panic_abort)

# Tauri's installer maker only knows the ordinary 32-bit target name, so the exe is handed over under that name.
OUT=src-tauri/target/i686-pc-windows-msvc/release
mkdir -p "$OUT"
cp src-tauri/target/i686-win7-windows-msvc/release/cncforge-erp.exe "$OUT/cncforge-erp.exe"
cp "$OUT/cncforge-erp.exe" "$OUT/Argus Business Intelligence.exe"
npx tauri bundle --target i686-pc-windows-msvc --bundles nsis --config "$TAURI_CONFIG" --ci

NAME="Argus.Business.Intelligence_${VERSION}_x86-setup.exe"
WORK=$(mktemp -d)
cp "$OUT/bundle/nsis/"*"_${VERSION}_x86-setup.exe" "$WORK/$NAME"
npx tauri signer sign "$WORK/$NAME"

gh release download "v${VERSION}" --repo "$GITHUB_REPOSITORY" --pattern latest.json --dir "$WORK" --clobber
node -e '
  const fs = require("fs"); const [file, sig, url] = process.argv.slice(1);
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const p = { signature: fs.readFileSync(sig, "utf8").trim(), url };
  j.platforms["windows-i686"] = p; j.platforms["windows-i686-nsis"] = p;
  fs.writeFileSync(file, JSON.stringify(j, null, 2));
' "$WORK/latest.json" "$WORK/$NAME.sig" "https://github.com/${GITHUB_REPOSITORY}/releases/download/v${VERSION}/${NAME}"
gh release upload "v${VERSION}" --repo "$GITHUB_REPOSITORY" --clobber "$WORK/$NAME" "$WORK/$NAME.sig" "$WORK/latest.json"
