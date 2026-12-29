# AI application configuration backend

This private, dependency-free workspace package belongs to the plugin repository. Its source is bundled separately into the `ccswitch` and `codex-pets` Node backends; the eNest host does not import application adapters, config mergers, sessions or pet business DTOs.

- `ccswitch` 0.0.2 owns the application adapters, JSON/TOML/YAML updates, bounded session reads/batch deletion and backup internals.
- `codex-pets` 0.0.1 uses only the Codex adapter and `pets/` assets. Its mode cannot call config/session operations.
- Both require eNest >=0.0.1 and a new explicit `backend.node` grant. Old `config.agent.*` grants do not authorize this capability. A Node backend is fully trusted local code, **not an OS sandbox**.
- Generic control protocol v1 supplies the runtime owner and `appDataPath`. Writes, restores and deletes call the host's `dialog.confirm` and stop on false, failure or runtime closure. Renderer `confirmed` fields never substitute for native confirmation. No secrets are included in confirmation text.
- Saved provider credentials remain vault references in the frontend. Only after native confirmation does the backend call generic `secret.resolve`, injecting the existing Claude `env.ANTHROPIC_AUTH_TOKEN`, Gemini `env.GOOGLE_API_KEY`, or Codex `auth.json.OPENAI_API_KEY` field. No arbitrary secret target is supported, no resolved vault key is returned to the frontend, and failures after resolution use a generic error rather than parser/OS text that might contain a credential. Existing provider refs continue to work after reopening the plugin.
- `live` lists existing application-config providers without keys. When the user opens one for editing, the frontend separately calls `live.key` with its app and provider id to echo that config's current key into the masked form field; the key stays in form memory and is never written to `storage`, logs, or confirmation text. The reader covers each supported adapter's key location (Claude env, Codex provider table/auth.json, Gemini `.env`/settings env, ZCode rules/legacy options, OpenCode/OpenClaw/Pi/Hermes/MiniMax fields) and returns an empty string when the value is an env reference or unreadable.

## Data compatibility and boundaries

Application config/session/pet paths are unchanged. New snapshots use `<pluginDataPath>/backups/<app>/<id>` per plugin. Older hosts use `<dirname(appDataPath)>/agent-config-backups/<app>/<id>`. Existing shared snapshots and timestamp-only IDs remain readable. New IDs add a short collision-resistant suffix. Config updates keep the minimal-merge behavior and save all existing adapter files before writing. Restore validates all backup files and targets, then saves a safety snapshot before replacing any file.

Read/write targets use application whitelists and checked filesystem anchors. Symlink components, traversal, encoded separators, non-regular files and whole `pets/` root deletion are rejected. File writes use a same-directory private temporary file, fsync and rename. This is defense against accidental path escapes, not isolation from a malicious fully trusted backend or all external filesystem races.

Session reads are JSON/JSONL only and at most 512 KiB per call. Session deletion accepts 1–200 whitelisted relative session files, requires native confirmation, validates the full batch before unlinking, and rejects symlinks/non-regular files. Asset uploads keep the existing 8 MiB/file, 20 files and 32 MiB total limits while using <=256 KiB raw chunks under the generic 4 MiB request cap. Up to two upload stages may coexist. Stage files live in a private OS temporary directory, hold a generic activity lease, and expire after 60 seconds without a chunk. Explicit discard, commit, denial and shutdown clean up temporary files and release activity. A completed stage still requires native confirmation before touching application data.

## Focused migration verification

`node --test packages/agent-config-backend/tests/agent-migration.test.mjs`

The dedicated migration checks use synthetic configuration, sessions and assets under OS temporary directories plus a mocked generic host-control port. They do not read real application configs, sessions, API keys or connect to services. Existing historical suites are not part of this check.
