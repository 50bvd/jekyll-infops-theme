# Branch rulesets

Versioned copies of this repository's branch protection, so it is documented and
easy to re-apply.

- `main.json` — protects the default branch: no deletion, no force-push, linear
  history, requires a squash-merged pull request (0 approvals — solo friendly)
  and green CI checks. Nobody can bypass.
- `site-perso.json` — the author's site branch: no deletion, no force-push.

## Apply them (choose one)

### A. Import in the UI (easiest)

**Settings → Rules → Rulesets → New ruleset → Import a ruleset**, then select the
JSON file. Repeat for each file. Review and **Save**.

### B. GitHub CLI

```bash
gh api --method POST repos/50bvd/jekyll-infops-theme/rulesets --input .github/rulesets/main.json
gh api --method POST repos/50bvd/jekyll-infops-theme/rulesets --input .github/rulesets/site-perso.json
```

## Note on required checks

`main.json` requires these checks from `.github/workflows/`: `build`, `Lint (shell, JavaScript)`, `Analyze (JavaScript, Actions) (javascript-typescript)`, `Analyze (JavaScript, Actions) (actions)`.
If a job name changes, update the matching `context` value (or pick it from the
dropdown when importing) so pull requests are not blocked waiting on a
non-existent check.
