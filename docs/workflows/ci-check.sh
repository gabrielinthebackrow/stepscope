#!/bin/bash
# CI and native of one commit on GitHub (coordinator rules, 9/12): wait for every run of the commit; if a job is not green,
# rerun the failed and cancelled jobs once; after that, a macOS job cancelled by GitHub with no step run (runner capacity) is
# accepted and listed; any other job that is not green fails. Usage: ci-check.sh <sha> <branch>. Prints a report; exit 0 = ok.
set -u
SHA=$1
BRANCH=$2
cd "${REPO:-/root/git/personale/stepscope}" || exit 2
runs() { gh run list --branch "$BRANCH" --commit "$SHA" --json databaseId,name -q '.[] | select(.name=="CI" or .name=="native") | .databaseId'; }
wait_all() {
  for _ in $(seq 1 150); do
    local ids pending=0
    ids=$(runs)
    if [ -n "$ids" ] && [ "$(echo "$ids" | wc -l)" -ge 2 ]; then
      for r in $ids; do [ "$(gh run view "$r" --json status -q .status)" = completed ] || pending=1; done
      [ $pending = 0 ] && return 0
    fi
    sleep 60
  done
  echo "timeout waiting for the runs of $SHA"; return 1
}
# Jobs of the latest attempt that are not green: "<run> <cancelled-without-steps|other> <name>"
bad_jobs() {
  for r in $(runs); do
    gh api "repos/:owner/:repo/actions/runs/$r/jobs?filter=latest&per_page=100" -q '.jobs[] | select(.conclusion != "success" and .conclusion != "skipped") | "\(.conclusion == "cancelled" and ([.steps[]? | select(.conclusion != null and .conclusion != "skipped")] | length) == 0 and (.name | test("macos"))) \(.name)"' | sed "s/^/$r /"
  done
}
wait_all || exit 1
B=$(bad_jobs)
if [ -n "$B" ]; then
  echo "attempt 1, not green:"; echo "$B"
  for r in $(echo "$B" | awk '{print $1}' | sort -u); do gh run rerun "$r" --failed; done
  sleep 60
  wait_all || exit 1
  B=$(bad_jobs)
fi
for r in $(runs); do echo "run $r $(gh run view "$r" --json name,conclusion -q '"\(.name) \(.conclusion)"')"; done
REAL=$(echo "$B" | awk '$2 != "true"' | sed '/^$/d')
CAP=$(echo "$B" | awk '$2 == "true"' | sed '/^$/d')
[ -n "$CAP" ] && { echo "macOS jobs cancelled by GitHub twice with no step run (accepted):"; echo "$CAP" | cut -d' ' -f1,3-; }
if [ -n "$REAL" ]; then echo "NOT GREEN:"; echo "$REAL" | cut -d' ' -f1,3-; exit 1; fi
echo "GREEN"
