---
name: paseo-android-apk-release
description: Build a fresh Paseo fork Android release APK from the current HEAD, sign it with the local fork release key, and optionally install it on an ADB device. Use for requests to build, sign, install, or update the Paseo fork Android APK.
---

# Build and sign a Paseo release APK

Run from the current worktree's repository root. Read `AGENTS.md` and `docs/android.md` first for resource admission and Android build requirements.

Invoke with `/skill:paseo-android-apk-release` to build and sign a fresh release APK from the current `HEAD`. Optionally request installation on a connected ADB device (for example `/skill:paseo-android-apk-release install on <serial>`). Default to ARM64 (`arm64-v8a`) unless the user requests a universal multi-ABI APK.

A request to create or edit this skill only authorizes changing the skill; it does not itself request an APK build or device installation. Never touch or restart the main Paseo daemon on port `6767`.

## Build the current HEAD

An instruction to build or install a new release APK means **build a fresh release from the current `HEAD` and sign it**. Do not reuse an existing APK merely because its modification time is recent or its version matches. Re-read `HEAD` on every request.

1. Inspect `git status --short` and record `git rev-parse HEAD` and the commit title. Build the committed source at that `HEAD`. Preserve local changes; if uncommitted changes affect build inputs, build in a separate temporary detached Git worktree at the recorded commit. Include uncommitted source changes only if the user explicitly requests them, and disclose that provenance.
2. Use the repository's Android Nix shell and isolated runner (`npm run android:isolated -- run -- ...`, or `nix develop .#android --command ...`). Build tools (`apksigner`, `aapt2`) live under `$ANDROID_HOME/build-tools/<version>/` inside that shell even when not on `PATH`.
3. Queue the single-ABI release build through qex using the `android-build` declaration in `AGENTS.md` (2 CPUs / 8 GiB):

   ```bash
   agent-job run --e2e android-build -- \
     npm run android:isolated -- run -- npm run build:apk:arm64
   ```

   Use `npm run build:apk` only when the user explicitly requests a universal 4-ABI APK (requires a separate resource estimate if `android-build` does not cover multi-ABI). Do not overlap the build with an emulator or Metro runtime stack.

4. `scripts/build-apk.mjs` runs `npm run build:app-deps`, `expo prebuild --platform android --no-install`, clears `packages/app/android/app/build/generated/assets`, runs `./gradlew assembleRelease --no-daemon -PreactNativeArchitectures=<abi>`, and writes the staging APK to `artifacts/paseo-dogfood-arm64.apk` (or `artifacts/paseo-dogfood-universal.apk`). Require a zero exit code before signing.
5. Confirm the original worktree's `HEAD` has not changed during the build; if it has, rebuild for the new `HEAD`.

## Sign with the local fork key

`assembleRelease` uses Gradle's debug signing config by default. Treat `artifacts/paseo-dogfood-<target>.apk` as staging and re-sign it with the canonical local fork release key before distributing or installing it.

- Keystore: `/pool/main/storage/secrets/paseo-android-signing/paseo-local.jks`
- Alias: `paseo-local`
- Password file: `/pool/main/storage/secrets/paseo-android-signing/password`
- Established certificate SHA-256 digest:

  ```text
  5b1f6f58cfec4ce6ccfdaeefea70e54916319ca55ad45597f7894df5ddb3571d
  ```

- Keep all secrets local; never print password contents or pass them on the command line, in logs, in commits, or in uploads.

Sign inside `nix develop .#android` using `apksigner` from `$ANDROID_HOME/build-tools/<version>/`:

```bash
"$ANDROID_HOME/build-tools/<version>/apksigner" sign \
  --ks /pool/main/storage/secrets/paseo-android-signing/paseo-local.jks \
  --ks-key-alias paseo-local \
  --ks-pass file:/pool/main/storage/secrets/paseo-android-signing/password \
  --out "artifacts/paseo-<short-sha>-arm64-release-signed.apk" \
  "artifacts/paseo-dogfood-arm64.apk"
```

Omit `--key-pass`: this PKCS12 keystore uses the same password for store and key, and passing the same `file:` path twice can exhaust the file reader.

After signing:

1. Verify the signature with `apksigner verify --print-certs` and confirm the signer SHA-256 digest matches `5b1f6f58cfec4ce6ccfdaeefea70e54916319ca55ad45597f7894df5ddb3571d`.
2. Inspect package/version metadata (`aapt2 dump badging`) and confirm package ID `sh.paseo` for production builds.
3. Record `sha256sum` of the signed APK and write a small provenance file beside it (for example `artifacts/paseo-<short-sha>-arm64-release-signed.apk.provenance.txt`) containing the full commit SHA, target/ABI, package ID and version, APK SHA-256 checksum, and signer SHA-256 digest. Keep passwords and other secrets out of this file.
4. If built in a temporary worktree, copy the signed APK and provenance file back into the original worktree's `artifacts/` before removing the temporary worktree.

## Install and verify (when requested)

1. Confirm the target device with `adb devices -l` and pin all ADB commands with `adb -s <serial>`. If multiple devices are connected and none was specified, ask which one to use.
2. Check the device ABI (`adb -s <serial> shell getprop ro.product.cpu.abi`) and inspect any existing installation (`adb -s <serial> shell dumpsys package sh.paseo`).
3. If `sh.paseo` is already installed, verify whether its signer digest matches the local fork key (`adb -s <serial> shell pm path sh.paseo`, pull base APK, inspect with `apksigner verify --print-certs`):
   - **Same fork key:** install in place with `adb -s <serial> install -r --no-incremental <signed-apk>`. Always pass `--no-incremental`. Require `Success` and confirm `firstInstallTime` is preserved and older than `lastUpdateTime`.
   - **Different key (for example, switching from upstream Play Store / official `sh.paseo`):** do not uninstall or wipe app data automatically. Ask the user before performing the one-time uninstall + fresh install, which removes local app data and host pairings.
4. Report the commit SHA/title, build command and exit status, signing verification digest, APK SHA-256 checksum, artifact path, and (if installed) device serial, install result, and preserved install timestamp.
