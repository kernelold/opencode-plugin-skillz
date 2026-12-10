---
name: opencode-plugin-skillz-publishing
description: Release the opencode-plugin-skillz npm package from GitHub Actions with npm trusted publishing (OIDC). Use when bumping the version, tagging a release, verifying a publish, or debugging a failed npm.yaml workflow run.
---

# Publishing `opencode-plugin-skillz`

The package publishes from GitHub Actions using **npm trusted publishing (OIDC)**.
There is no `NPM_TOKEN` anywhere, and no 2FA prompt in CI.

## One-time setup (npmjs.com)

Package → **Settings** → **Trusted publishing** → **GitHub Actions**:

| Field | Value |
|---|---|
| Organization or user | `kernelold` |
| Repository | `opencode-plugin-skillz` |
| Workflow filename | `npm.yaml` (filename only, with extension) |
| Environment name | leave blank unless the workflow also sets `environment:` |
| Allowed actions | must include **`npm publish`** |

Notes:

- Configs created after 2026-09-03 allow only `npm stage publish` by default.
  If `npm publish` is not ticked, the workflow gets `E_STAGE_REQUIRED`.
- A new config must complete one successful publish within **48 hours** or it
  expires. Recreate it if it lapses.
- Editing the config requires an interactive 2FA challenge. npm no longer allows
  new TOTP/authenticator setups — only WebAuthn (passkey or security key). On a
  desktop without a BLE adapter Chrome hides the "use your phone" option; do the
  setup from the phone's own browser instead, where Face ID/fingerprint works.

After the first successful CI publish, lock the package down:
**Settings → Publishing access → Require two-factor authentication and disallow tokens.**

## Repo requirements (do not regress these)

- `.github/workflows/npm.yaml` — the filename must match the npm config exactly.
- `permissions: id-token: write` and `contents: write` on the job
  (`contents: write` is only for creating the GitHub release for the tag).
- No `NODE_AUTH_TOKEN`, no token in `.npmrc`, and no `registry-url` on
  `actions/setup-node`. Any token takes precedence over OIDC and breaks the
  publish with `ENEEDAUTH`/`E401`.
- `repository` in `package.json` is required — provenance generation fails
  without it.
- Trusted publishing needs Node ≥ 22.14 and npm ≥ 11.5.1; this repo builds with
  Node 26 and pnpm 12.
- Only `push`, `release` and `workflow_dispatch` may trigger publishing.
  `pull_request_target` and `issue_comment` are rejected by npm.

## Release steps

Tags are plain semver — `0.1.1`, not `v0.1.1`. The workflow triggers on
`v*` and `[0-9]*` tag pushes.

```sh
git switch main && git pull
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck      # optional gate
pnpm test           # optional gate

# bump the version without letting npm create its own commit/tag
npm version patch --no-git-tag-version   # or minor / major

git add package.json
git commit -m "chore(release): $(node -p "require('./package.json').version")"
git tag "$(node -p "require('./package.json').version")"
git push origin main
git push origin "$(node -p "require('./package.json').version")"
```

The tag push starts `.github/workflows/npm.yaml`:

1. checkout
2. `pnpm/action-setup` (12) + `actions/setup-node` (26)
3. verify the tag equals `package.json` version (fails the run otherwise)
4. create a **draft** GitHub release for the tag with generated notes
   (skipped if the release already exists, so re-runs are safe)
5. `pnpm install --frozen-lockfile`
6. `pnpm build`
7. `npm publish --access public`
8. publish the GitHub release (removes the draft flag)

Never reuse a version: `0.1.0` and any prior tag are immutable on the registry.
The GitHub release, like the npm publish, only happens for versions that
actually published — a failed publish leaves at most an invisible draft.

## Verify the release

```sh
V=$(node -p "require('./package.json').version")
curl -s "https://registry.npmjs.org/opencode-plugin-skillz/$V" | head -c 200
curl -s https://registry.npmjs.org/-/package/opencode-plugin-skillz/dist-tags
```

Expected: the version document resolves, `latest` points at it, and
`dist.attestations.provenance` is present (trusted publishing adds provenance
automatically — no `--provenance` flag needed). The matching GitHub release
should also be public (not draft) at
`https://github.com/kernelold/opencode-plugin-skillz/releases/tag/<version>`.

If a version was published before the release step existed (or the release
step failed), backfill it from **Actions → Release (manual) → Run workflow**
with the tag as input. That workflow refuses tags that don't exist or versions
that aren't on npm yet, then creates the release with generated notes (or
publishes it if it's still a draft).

A `404 version not found` immediately after the run is normal registry
propagation; wait 1–3 minutes and retry with a cache-busting query string.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `E404 Not Found - PUT ...` | Workflow filename, repo, owner, or environment does not match the npm config; or `id-token: write` is missing; or `npm publish` is not an allowed action |
| `ENEEDAUTH` / `E401` | A token in `NODE_AUTH_TOKEN` or `.npmrc` is overriding OIDC |
| `E_STAGE_REQUIRED` | Trust config is stage-only — tick `npm publish`, or switch to staged publishing |
| `E403 cannot publish over ...` | That version already exists — bump it |
| Provenance error | Missing or wrong `repository` in `package.json` |
| `does not match tag` | Tag name and `package.json` version differ (workflow check) |
| Release stuck as draft / `gh release` 403 | `contents: write` missing, or npm publish failed after the draft was created — publish the draft manually once the version is on npm |
| Config expired before first publish | 48-hour validation window lapsed — recreate the trusted publisher |

## Staged publishing (optional, stricter)

If the trust config is intentionally stage-only, replace the last workflow step
with `npm stage publish`. The release then lands in the registry's stage queue
and a maintainer promotes it:

```sh
npm stage list opencode-plugin-skillz
npm stage view <stage-id>
npm stage approve <stage-id>     # prompts for 2FA
npm stage reject <stage-id>
```

Approval always needs interactive 2FA (CLI or the npmjs.com **Staged** tab), so
staging trades hands-off releases for proof-of-presence on every version.
