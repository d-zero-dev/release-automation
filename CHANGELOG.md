# Changelog

## 0.2.3 (2026-12-25)

- fix: start the changelog at the last release of the line (40b6719)

## 0.2.2 (2026-12-24)

- fix: count the settings files that a package ships (c6799ac)

## 0.2.1 (2026-12-24)

- fix: keep the formatting of renovate.json in the first stable release of a major (5ed3dcd)
- fix: open the rotation Issue with the facts after the release (04a3699)
- fix: count the Rust sources of a native binary as a change that reaches users (37d30e2)
- fix: give up on a request that gets no answer, and try a read again (63b77e1)
- fix: count a Cargo workspace below the root, and no crate of the tests (b9ba226)
- fix: open one rotation Issue for a release, and stop a release of nothing (f3191f3)
- fix: keep every part of a token out of the error of a request (d6874e9)
- fix: label a Release PR that a run left without its label (49dd906)

## 0.2.0 (2026-12-24)

- fix(github): make full-ci-ok read the result of every job of the run (985d715)
- fix: name the wait for the Renovate fix PR first in the audit Issue (c641ee4)
- fix: report age gate exceptions that are not one exact version (214b52c)
- fix(github): fail ci-ok unless every job it needs succeeded (f3d0f77)
- fix: tell whether the Nightly stopped from its own successful runs (1745f7b)
- feat: tell how many people approve a Release PR (d12d97b)
- feat: run the jobs of the Full CI again that no runner took (78c0521)
- fix: freeze a Release PR only on an approval that GitHub counts (ee21ac0)
- feat: merge a pull request by itself once people approved it (11f19f0)
- feat: hold auto-merge of a Release PR until it has its approvals (af11fdf)
- feat: generate an unapproved Release PR again after an update of the package (7434a32)
- fix: keep the promotion of a Release PR when it is updated (bb405b3)

## 0.1.4 (2026-12-03)

- fix(release): keep the formatting of lerna.json in a release commit (12c8001)

## 0.1.3 (2026-12-03)

- fix(release): create the first Release PR of a next-major line (a040de7)

## 0.1.2 (2026-11-30)

- fix: enable auto-merge on an open Release PR that has none (605bf00)

## 0.1.1 (2026-11-30)

- fix: allow a promotion to skip stages (f57679b)

## 0.1.0 (2026-11-28)

- fix: make publish safe to run again and wait longer for the registry (3cc2fb6)
- feat: let a release line name the dist-tag it is published under (2212562)

## 0.0.5 (2026-11-27)

- fix: generate a release on a local branch, not a detached HEAD (020d3f5)

## 0.0.4 (2026-11-27)

- fix: read the version of dev from origin/dev on a previous line (9ef7048)

## 0.0.3 (2026-11-27)

- fix: count a Nightly that never ran from when its workflow was added (10ea03a)

## 0.0.2 (2026-11-27)

- fix: report only vulnerabilities in the audit and keep its Issue when the audit fails (daef0ee)

## 0.0.1 (2026-11-26)

- fix: redact credentials from failed command errors (d316b47)
- fix: check a pull request against the lines it proposes (d133cbb)
- fix: push as the GitHub App, not as the workflow's token (bc68a33)
- fix: write a changelog that ends with one newline (c57baa4)
