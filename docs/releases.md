# Releasing Werk

[Release](https://github.com/n8n-io/werk/actions/workflows/release.yml) ships the Apple Silicon Mac app, x86_64 Linux AppImage and CLI together as a **stable** [GitHub release](https://github.com/n8n-io/werk/releases). Existing clients on the native feed receive these updates. Cloud Run has its own [deployment controls](#cloud-run).

| Trigger                                                    | Which commit ships                                                                        | Publication                                                |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Nightly at **03:17 Europe/Berlin**                         | The newest successful `main` push since the last release, if it contains relevant changes | Unattended once [enabled](#enable-nightlies)               |
| `pnpm release:now` or **Release → Run workflow → release** | The `main` commit at dispatch, after CI succeeds                                          | Approve the `release` environment in the same run          |
| **Release → prepared**                                     | The last [reviewed version and notes](#prepare-a-reviewed-release) merged into `main`     | Inspect the draft and dispatch [publish](#publish-a-draft) |

**The first native release always stops at a draft.** Publish it explicitly, [move existing installs](#move-existing-installs), then enable nightlies. Merges and tags never trigger publication.

## Release on demand

From the repository root with Node 24, the pinned pnpm and an authenticated `gh` CLI, preview or start a release.

```sh
pnpm release:now --dry-run
pnpm release:now
```

The preview prints the dispatch command without calling GitHub. The actual command dispatches the workflow on `main`, regardless of your local branch. Leave `build_run` empty in the Actions UI. A failed CI check stops the run. If `main` changes while the planner waits, dispatch again. A commit that has already shipped is skipped.

Both normal entry points choose a patch above the higher of the desktop package version and the highest stable `vX.Y.Z` release. The build jobs set the version in their temporary checkouts. The published tag and assets record the shipped version, so `apps/desktop/package.json` on `main` can lag behind. The workflow never pushes version commits. It generates public notes from up to 50 relevant commit subjects and links to the full comparison. The first release includes Loop CLI upgrade instructions.

The [workflow](../.github/workflows/release.yml) serializes release operations. It checks `check`, `linux-appimage`, `linux-sandbox`, `workflow-lint`, `cli-package` and `postgres` on the selected SHA. It signs and notarizes the Mac build, tests the Linux AppImage and installed CLI, and checks all 11 files and both updater manifests before publication. It binds the plan, notes, file hashes and tested SHA to the original run. Conflicting drafts or tags block the version.

## Configure GitHub once

Protect `main` with review and the six [CI jobs](../.github/workflows/ci.yml). Require reviewed changes to be current with `main`. Protect `v*` tags against updates and deletion, and allow the publisher to create them. Use read-only default Actions permissions. Restrict these [environments](https://github.com/n8n-io/werk/settings/environments) to `main` **before** enabling the workflow. GitHub can create missing environments without protection rules.

| Environment       | Access and approvals                                                                                                                                                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release-signing` | Set `MAC_CERTIFICATE_P12_BASE64`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` here. Keep the n8n Developer ID team and `com.riqwan.rokura` bundle identity. `POSTHOG_CLI_API_KEY` is optional. |
| `release-draft`   | Stages and verifies drafts. Treat this job as privileged because `contents: write` also permits publication.                                                                                                                                 |
| `release-nightly` | Publishes verified scheduled builds only. Restrict to `main` and leave off manual approvals for unattended runs.                                                                                                                             |
| `release`         | Require a release owner to approve on-demand publication and manual promotions. Prevent self-review where available.                                                                                                                         |
| `release-cloud`   | Require production approval. Restrict Google workload identity to this repository, workflow, environment and `main`. Set repository variables `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_RELEASE_SERVICE_ACCOUNT` for cloud deployment.       |

For unattended nightlies, `release-signing` and `release-draft` also need to run without a manual reviewer. Review changes to workflows, packaging and release scripts carefully. Draft and publish jobs use the short-lived `GITHUB_TOKEN`. No `RELEASES_REPO_TOKEN` is needed. Signing and build jobs have read-only repository access. Only the cloud job can obtain a Google identity.

## Rehearse and launch

Keep `WERK_NIGHTLY_RELEASES` unset. The default manual operation signs and notarizes a real Mac build at the source version, builds Linux and tests the staged CLI. It skips source map uploads, drafts, tags, cloud and publication. Actions keeps build artifacts for seven days. Review logs, artifacts, releases and fork runner policies before opening the repository.

```sh
gh workflow run release.yml --repo n8n-io/werk --ref main -f operation=rehearse
```

Check outstanding drafts with the owner of [werk-releases](https://github.com/n8n-io/werk-releases/releases) and pause competing releases during migration. The first build reads that public catalog to avoid downgrades. Use `pnpm release:now` or a reviewed proposal, inspect the draft, then [publish it](#publish-a-draft).

**Werk can still be private when you publish.** Only repository readers can download the release until the repository becomes public. Changing visibility exposes published releases and starts a read-only download check. A draft stays a draft. Leave the current installer links and old update feed working until [existing installs can update](#move-existing-installs).

## Enable nightlies

Once public delivery and the migration release have passed their checks, set the [repository Actions variable](https://github.com/n8n-io/werk/settings/variables/actions) `WERK_NIGHTLY_RELEASES` to `true`. To pause future nightlies, remove it or set it to `false`. On-demand dispatches remain available.

The [schedule](../.github/workflows/release.yml) follows Berlin local time, including daylight saving changes. GitHub can delay scheduled runs. The planner checks the first-parent history of `main` and can select an earlier successful push while newer work is still testing or has failed. It checks CI again for that exact commit. If relevant changes exist and no newer push has passed, the run fails before signing.

Nightlies skip a missing first native release, a pending reviewed proposal, a duplicate commit or no net changes to the desktop, CLI, shared packages, patches, dependency files or notices. Changes confined to the server, website, CI, root docs, READMEs or tests can wait. Bundled Markdown skills and prompts count as product changes. On-demand runs can ship changes outside that filter.

## Prepare a reviewed release

Use this optional path for curated public notes, minor or major releases, an explicit version or a [combined deployment](#cloud-run). Start a clean branch at freshly fetched `origin/main`. Write public Markdown highlights outside the checkout, using `###` for subheadings. Pass `--notes` or set `WERK_RELEASE_NOTES` to the file path.

```sh
pnpm release:prepare --dry-run --notes /path/to/highlights.md
pnpm release:prepare --notes /path/to/highlights.md
```

1. Optionally pass `minor`, `major` or `X.Y.Z` in place of the default patch. Review and submit only `apps/desktop/package.json`, `apps/desktop/release.json` and `apps/desktop/CHANGELOG.md`. The manifest records the base commit, previous release and target. Refresh the proposal if `main` advances before merge.
2. Merge the three files together. A pending proposal reserves its version and pauses automatic releases. Run the command below to build that reviewed commit. If a later version has shipped, prepare a fresh proposal.
3. [Publish the verified draft](#publish-a-draft) after inspection.

```sh
gh workflow run release.yml --repo n8n-io/werk --ref main -f operation=prepared
```

`pnpm release --desktop-only`, `pnpm release --mac-only` and `pnpm release:mac` are desktop preparation aliases.

## Publish a draft

For the first native build, a reviewed proposal or a recovered draft, check the original Release run summary, draft, public notes, signed app and all 11 files. Check both Mac installer aliases, update ZIP and blockmap, AppImage and alias, both updater manifests and both CLI tarballs. Test against the running server. Record the **original Release build run ID** from the Actions URL, the draft ID and hashes. Set `BUILD_RUN` to that original run ID.

```sh
gh workflow run release.yml --repo n8n-io/werk --ref main \
  -f operation=publish -f build_run="$BUILD_RUN"
```

The workflow rechecks the original build, CI and draft. Approve the `release` environment in Actions. Publication creates the `vX.Y.Z` tag at the tested SHA, makes the release stable and latest, and verifies its ID. Leave the hidden receipt at the end of the release body intact.

### Rehearse a Mac upgrade from a shipped version

Use an isolated Apple Silicon Mac account. Download the previous signed ZIP and the `desktop-mac` artifact from the original Release build run. Keep the candidate ZIP with its `latest-mac.yml` and blockmap. Use absolute paths and add `--from-loop` when the previous app is named n8n Loop.

```sh
pnpm --filter @n8n-werk/desktop e2e:update \
  --from-zip "$PREVIOUS_ZIP" --to-zip "$CANDIDATE_ZIP"
```

This checks both signatures, the new embedded repository, download from a local server, restart, the version on disk and a marker in the temporary profile. The live GitHub discovery and Settings checks below still apply.

## Verify public delivery

The [download check](../.github/workflows/release-delivery.yml) runs after public publication and on GitHub's `public` event. It verifies anonymous access to the Atom feed, latest release, Settings notes, tag, manifests, installers and payloads against the release receipt. No stable release yet is a valid outcome at the visibility change. To check a specific release locally, use the numeric release ID from the publish summary.

```sh
RELEASE_ID="$RELEASE_ID" node scripts/release-delivery.mjs
# Retry the current latest release in Actions
gh workflow run release-delivery.yml --repo n8n-io/werk --ref main
```

## Move existing installs

Only the first native version needs a copy in the old repository. The installed app has the old repository embedded in `app-update.yml`. The new signed build embeds `n8n-io/werk` and reads Settings notes there too.

1. **Publish in Werk first.** Wait for anonymous delivery and verify a clean install. Confirm the bridge is newer than every old version. Keep both README links unchanged while Werk is private or downloads are failing.
2. **Stage the same bytes once.** An operator with existing write access to `werk-releases` runs the following in a shell with `TAG` set to the verified `vX.Y.Z`. Use a fresh directory. Keep the native receipt in Werk only.

```sh
set -eu
native=n8n-io/werk
legacy=n8n-io/werk-releases
work=$(mktemp -d)
test "$(gh api "repos/$native/releases/latest" --jq .tag_name)" = "$TAG"
RELEASE_ID=$(gh api "repos/$native/releases/latest" --jq .id) node scripts/release-delivery.mjs
gh release download "$TAG" --repo "$native" --dir "$work/files"
gh release view "$TAG" --repo "$native" --json body \
  --jq '.body | split("<!-- werk-release ")[0]' > "$work/notes.md"
gh release create "$TAG" --repo "$legacy" --draft --title "n8n Werk ${TAG#v}" \
  --notes-file "$work/notes.md" "$work/files/"*
for repo in "$native" "$legacy"; do
  gh release view "$TAG" --repo "$repo" --json assets \
    --jq '.assets | map([.name, .size, .digest]) | sort' > "$work/${repo#*/}.json"
done
diff -u "$work/werk.json" "$work/werk-releases.json"
```

3. **Compare the draft and promote it.** Stop on any difference, missing digest, extra file or conflicting tag. After review, the operator publishes the old draft and checks both Loop redirects too.

```sh
gh release edit "$TAG" --repo n8n-io/werk-releases --draft=false --latest
node scripts/release-delivery.mjs --bridge
```

4. Verify a previous Loop and Werk install in Applications can update, restart and keep a seeded profile. Check the version and Settings notes with `WERK_UPDATE_FEED` and `LOOP_UPDATE_FEED` unset. Switch both README links to `https://github.com/n8n-io/werk/releases/latest/download/n8n-Werk-mac.dmg`.
5. Publish the next version in Werk alone. Test both hops from an older Mac install and a bridge AppImage update from a writable directory, including relaunch at the original path. Leave the old feed at the bridge for infrequent updaters.

## Cloud Run

`pnpm release:cloud` or `pnpm release --cloud-only` dispatches a protected deployment of tested `main`. Use `--dry-run` to preview it. Cloud-only deployments do not change the desktop version, tags or downloads. The legacy GKE path still requires explicit `--cloud-only --target=gke` and runs locally.

`pnpm release --notes /path/to/highlights.md` prepares a combined release. Follow the [reviewed release steps](#prepare-a-reviewed-release) with that command, then dispatch `prepared` and `publish`. Nightly and `release` dispatches never deploy Cloud Run. Leave `WERK_COMBINED_RELEASES` unset until the cloud owner has tested migrations, compatibility with both client versions and recovery on disposable Postgres. Set this repository variable to `true` to allow combined promotion. Approve cloud first, then desktop. The job records the previous revision, deploys an image by digest at the desktop SHA and verifies serving traffic, health, OAuth metadata and the client API challenge. See [GCP operations](../infra/gcp/README.md).

## Recover safely

- **Partial draft or failed upload** — Dispatch recovery within seven days using the original Release build run ID. It accepts successful build and verification jobs, checks the original evidence and uploads only missing files. Inspect the draft and dispatch `publish` separately. Avoid Actions' **Re-run jobs** button.
- **Promotion interrupted** — Repeat `publish` with the same ID. A matching live release is verified without rebuilding or republishing. A combined retry reuses an already serving revision. A failed cloud check leaves the draft unpublished. Startup can migrate the database, so check schema compatibility before directing traffic back to the recorded revision.
- **Failed build before staging** — Fix the error and start a new release. With no reserved draft or tag, the next nightly can retry the same version.
- **Expired evidence, conflicting files or superseded proposal** — Prepare a higher reviewed version. Keep public tags and shipped files immutable. For broken client updates, restore access at the embedded URL and ship a higher signed fix. Keep the old feed untouched if the bridge has yet to pass public checks.

```sh
gh workflow run release.yml --repo n8n-io/werk --ref main \
  -f operation=recover -f build_run="$BUILD_RUN"
```
