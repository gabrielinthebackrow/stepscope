# Release by hand

Two jobs are done by a person, with a browser and a GitHub account: the updater test on a throwaway repository (A6, PRD criterion 10), then the publication of 1.0.0 (A8). `.github/workflows/release.yml` builds the installers for both; a `v*` tag builds them into a draft release that you publish by hand (TDD 7).

The real signing key (`~/.tauri/stepscope.key`) and its password are never copied, printed or committed. The throwaway repository has its own key.

## A6: the updater test on a throwaway repository

Goal: an installed 0.0.1 finds 0.0.2 on the real GitHub endpoint, downloads it, checks its signature, installs it and restarts (decision Q16). Do it on Linux (AppImage) and on Windows. About 1 hour.

1. **Key.** Make a key pair that belongs to the test only:
   ```sh
   npx tauri signer generate -w ~/updater-test.key
   ```
   It asks for a password and writes `~/updater-test.key` and `~/updater-test.key.pub`.
2. **Repository.** On GitHub create a new public repository (for example `<owner>/stepscope-update-test`). It must be public, so that the app can fetch `latest.json` without logging in. Add two Actions secrets: `TAURI_SIGNING_PRIVATE_KEY` (the content of `~/updater-test.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`:
   ```sh
   gh secret set TAURI_SIGNING_PRIVATE_KEY -R <owner>/<repo> < ~/updater-test.key
   gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R <owner>/<repo>
   ```
3. **Scratch clone.** Never prepare the real repository. Clone a copy of Stepscope and point it at the throwaway one:
   ```sh
   git clone <path or url of stepscope> ~/update-test && cd ~/update-test
   git remote set-url origin https://github.com/<owner>/<repo>.git
   ```
4. **Version 0.0.1.** The script needs Node 22 and npm, Rust stable and a cached cargo registry, because it runs `npm install --package-lock-only` and `cargo update -p stepscope --offline`. In the scratch clone run `npm ci`, then `cargo fetch` in `src-tauri/` (with an empty `CARGO_HOME` the script fails with "no matching package named flate2 found ... offline mode"). Then set the version, the updater endpoint (`https://github.com/<owner>/<repo>/releases/latest/download/latest.json`) and the public key in the scratch clone:
   ```sh
   node scripts/prepare-update-test.mjs . 0.0.1 <owner>/<repo> ~/updater-test.key.pub
   ```
   The release workflow cuts the release notes from the `## 0.0.1` section of `CHANGELOG.md`. The script adds a short `## 0.0.1` section above the others when it is missing, so there is nothing to write by hand. Commit, tag and push:
   ```sh
   git commit -am "Update test 0.0.1" && git tag v0.0.1 && git push origin HEAD:main v0.0.1
   ```
5. **Build and publish 0.0.1.** Wait for the `release` run of the tag to be green (`gh run watch -R <owner>/<repo>`). The installers are in a draft release: open it on GitHub, check that `latest.json` is among the files, and publish it. Install the build of your system and start it.
6. **Version 0.0.2.** In the same clone run the script again with `0.0.2` (same repository and key file; it adds the `## 0.0.2` section too), commit, tag `v0.0.2` and push as above. When the run is green, publish the draft of `v0.0.2`.
7. **Check.** Start the installed 0.0.1 again and follow "Update check" in `docs/manual-checks.md`: the app proposes 0.0.2, an unsaved tab disables "Install and restart", and Install downloads, installs, restarts, and Settings shows 0.0.2.
8. **Also check:**
   - Windows: the installer closes the running app while it runs, and Install with a second Stepscope window open is refused. If the installer stalls, report it.
   - Linux without FUSE: start 0.0.1 with `--appimage-extract-and-run` and check that 0.0.2 comes up after Install.
9. **Clean up.** Delete the throwaway repository and `~/updater-test.key*` when done.

## A8: publish 1.0.0

Do it after the reference PC numbers (A3), the updater test (A6) and the testers (A7) are green.

1. On the release commit of `main`, check that every version file says 1.0.0:
   ```sh
   node scripts/check-version.mjs v1.0.0
   ```
2. Tag and push: `git tag v1.0.0 && git push origin v1.0.0`. The `version` job of `release.yml` runs the same check, the notes come from the `## 1.0.0` section of `CHANGELOG.md`.
3. Wait for a green `release` run (`gh run list --workflow release.yml`, then `gh run watch <id> --exit-status`). Its `latest-json` job first rewrites the api.github.com URLs that tauri-action writes (limited to 60 calls per hour per IP, so a classroom could not update) to `github.com/<repo>/releases/download/<tag>/<name>` with `scripts/latest-json-urls.mjs`, uploads `latest.json` again, then runs `scripts/check-latest-json.mjs` on the draft.
4. Publish the draft `v1.0.0` on GitHub (Releases, Edit, Publish release). Until then the app's update check finds nothing.
5. Check the published manifest: it must offer all four platforms with an https URL and a signature.
   ```sh
   gh release download v1.0.0 -p latest.json -D /tmp/stepscope-release
   node scripts/check-latest-json.mjs /tmp/stepscope-release/latest.json
   ```
   Then remove the directory.
6. Set the date in `CHANGELOG.md` (`## 1.0.0 - YYYY-MM-DD`; the release notes script reads the first word of the heading) and the status line of `README.md`, and commit.
7. Delete what is left over from the dry runs:
   - drafts: `gh release list` (a dry run names its draft `dry-run-<run id>`), then `gh release delete <tag> --yes` (a draft has no git tag, so no `--cleanup-tag`);
   - branches: `gh api repos/<owner>/<repo>/branches --paginate --jq '.[].name'` lists them; delete the ones that start with `gh-run/` or `release-dry-run/` with `git push origin --delete <branch>`.
