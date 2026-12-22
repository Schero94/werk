# Release & Hotfix Process

This document describes how changes move from a bug report or feature branch to production for **n8n Werk** (macOS desktop, Linux AppImage, CLI tarball, and GCP Cloud Run server).

## Standard flow: bugfix / feature → merge → release

1. **Branch & PR:** Create a branch off `main` and open a pull request. Wait for all `CI` checks (`check`, `linux-appimage`, `linux-sandbox`, `workflow-lint`, `cli-package`, `postgres`) to pass and get at least one peer review.
2. **Merge to `main`:** Squash-merge the PR into `main`. Wait for the `CI` workflow on the resulting `main` commit to complete with `success`.
3. **Dispatch Release (CI only):** Go to **Actions → Release → Run workflow** on `main`.
   - `target`: `all` (default), `desktop` (macOS + Linux + CLI), or `cloud`.
   - `version`: `patch` (default), `minor`, `major`, or an explicit `x.y.z`.
   - `prerelease`: set to `true` to publish a GitHub pre-release that does **not** trigger auto-updates (recommended for risky changes so the team can soak the build first).
   - The workflow verifies `main`, checks that `CI` passed on `GITHUB_SHA` (`scripts/release-ci-gate.mjs`), checks required secrets, builds/signs/notarizes, publishes to `n8n-io/werk` (and mirrors to `n8n-io/werk-releases` during the updater migration), and commits the version bump back to `main`.
4. **Verify after release:**
   - **Desktop:** Download and launch the DMG/AppImage from `n8n-io/werk`. If published with `prerelease: true`, promote both the primary release and the `n8n-io/werk-releases` bridge mirror to Latest once verified:
     ```bash
     gh release edit v<version> --repo n8n-io/werk --prerelease=false --latest
     gh release edit v<version> --repo n8n-io/werk-releases --prerelease=false --latest
     ```
   - **Cloud:** Confirm `https://n8n-loop-804240560056.europe-west1.run.app/api/health` returns `200 {"ok":true}` and check recent logs/errors.

Avoid running `pnpm release` from a developer laptop except in break-glass situations where GitHub Actions is unavailable.

## Hotfix flow

1. Fix the bug (or revert the offending PR) in a small PR targeting `main`.
2. Get review, merge once `CI` is green, and wait for `CI` on `main` to pass.
3. Dispatch **Actions → Release** with `version: patch` (and `target: desktop` or `cloud` if only one side is affected).

## Containment & Rollback

### Desktop (`n8n-io/werk` and `n8n-io/werk-releases` mirror)

Installed desktop apps check for updates every 30 minutes and **do not automatically downgrade**. If a bad release ships:

1. **Stop the rollout immediately** by pointing `Latest` back to the previous known-good release and marking the bad release as a pre-release on **both** `n8n-io/werk` and the `n8n-io/werk-releases` bridge mirror:
   ```bash
   gh release edit v<bad-version> --repo n8n-io/werk --prerelease
   gh release edit v<prev-good-version> --repo n8n-io/werk --latest
   gh release edit v<bad-version> --repo n8n-io/werk-releases --prerelease
   gh release edit v<prev-good-version> --repo n8n-io/werk-releases --latest
   ```
2. **Ship a forward fix** (a higher patch version) via the hotfix flow above so users who already updated to `v<bad-version>` automatically move forward.

### Cloud server (GCP Cloud Run)

Cloud Run keeps previous revisions immutable. To roll back traffic immediately:

```bash
# List recent revisions
gcloud run revisions list --service=n8n-loop --region=europe-west1 --project=loop-515720

# Route 100% of traffic back to the previous healthy revision
gcloud run services update-traffic n8n-loop \
  --region=europe-west1 \
  --project=loop-515720 \
  --to-revisions=<previous-revision-name>=100
```

> **Important:** `--to-revisions` pins 100% of traffic to that revision, so subsequent `gcloud run deploy` runs will create a new revision at **0% traffic** (and the service health check will keep hitting the pinned revision). Once the forward fix is deployed, unpin traffic so new revisions serve:
>
> ```bash
> gcloud run services update-traffic n8n-loop \
>   --region=europe-west1 \
>   --project=loop-515720 \
>   --to-latest
> ```

## Required repository setup (for repo admins)

- **Branch ruleset on `main`:** Require pull requests, at least 1 approval, and passing `CI` checks (allow `github-actions[bot]` bypass or a dedicated app token for `commit-version`).
- **GitHub Code Security:** Enable Dependabot alerts, Secret Scanning with Push Protection, and CodeQL.
- **Release secrets & variables:** `MAC_CERTIFICATE_P12_BASE64`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, `RELEASES_REPO_TOKEN`, `GCP_WORKLOAD_IDENTITY_PROVIDER`, and `GCP_RELEASE_SERVICE_ACCOUNT`.
