# CHANGELOG.md

## [Unreleased]
- fix: implement advertised CORS headers and `OPTIONS` preflight handling in `MoqServer` (with safe header reflection); restrict mock method-prefix parsing to valid HTTP methods; fix proxy timeout 504/502 race and early client-disconnect cleanup; add watcher error handler, `close()` resource cleanup, hot-reload cache isolation, and CLI `--port` range validation.
- fix: point `npm start` and `npm run dev` scripts to `bin/cli.js` so they start the server instead of exiting immediately.
- fix: unify static and dynamic HTTP method-prefix parsing in `MoqServer` (support both `POST-api/...` and `api/POST-...`, prevent `GET /POST-api/...` bleed, preserve `port: 0`, and reject non-HTTP/HTTPS proxy URLs).
- docs: correct install instructions to `@shenald/moq` (`moq-server` does not exist on npm); replace inaccurate TypeScript badge/claims with Node.js; remove undocumented `--delay` flag; document `--no-reload` and proxy mode.
- chore: remove duplicated CHANGELOG history block introduced by an earlier auto-merge.
- chore(ci): reduce publish workflow `contents` permission to `read` (least privilege).
- chore: remove orphaned `.jules/` agent-state artifacts (zero code references).
- Restored bin/cli.js CLI entrypoint with yargs option parsing and MoqServer startup.
- Removed non-portable colon-named mock file to ensure clean Windows checkout compatibility.
* **[Optimized]:** Removed redundant `getMockFiles()` calls on the hot path (in `resolveMockPath` and `notFoundHandler`), hoisting cache population to the main `handleRequest` handler.
* **[Fixed]:** Fixed `exactMatchPathNoLeadingSlash` calculation to resolve `POST-api/users.json` format routing issues.
* **[Optimized]:** Expanded test coverage to explicitly test non-GET (POST) mock resolutions.
* **[Optimized]:** Safely updated minor dependencies via npm update to maintain hygiene and security.


## [0.2.18] - 2026-06-07

- d52dc6f chore(sentinel): update monitoring log
- 90990a5 Overhaul README with enterprise documentation
- b19ecf6 Merge pull request #94 from shenald-dev/jules-fix-trim-root-5646751652882847168
- 6915c8e Auto-resolve conflicts unconditionally
- e59cece Merge pull request #95 from shenald-dev/jules-6219130852591095488-3ee441d3
- 4118903 Auto-resolve conflicts unconditionally
- 145a183 Merge pull request #96 from shenald-dev/apex-forge/fix-root-slash-8525212284193958560
- 741d825 Auto-resolve conflicts unconditionally
- 010f366 Merge pull request #98 from shenald-dev/fix-trim-trailing-slash-root-path-12348278563932012308
- 74893ba Auto-resolve conflicts unconditionally

## v0.2.18

* **Quality Assurance / Lifecycle:**
  * Documented dependency updates and lifecycle maintenance.
  * Executed safe minor and patch dependency bumps.
  * Maintained test suite passing with 100% success rate.

## v0.2.17

* **Quality Assurance / Lifecycle:**
  * Assessed previous agent's optimizations. No dead code pruned.
  * Executed safe minor and patch dependency bumps.
  * Maintained test suite passing with 100% success rate.

## v0.2.16

* **Quality Assurance / Lifecycle:**
  * Verified structural integrity of the proxyBasePath optimization.
  * Executed safe minor and patch dependency bumps.
  * Maintained test suite passing with 100% success rate.

## v0.2.15

* **Quality Assurance / Lifecycle:**
  * Verified structural integrity of the proxy double-slash path concatenation fix for root proxy targets.
  * Executed safe minor and patch dependency bumps.
  * Maintained test suite passing with 100% success rate.

## v0.2.13

* **Quality Assurance / Lifecycle:**
  * Verified structural integrity of the static payload optimization replacing Express res.send with native Buffer serving.
  * Executed safe minor and patch dependency bumps.
  * Maintained test suite passing with 100% success rate.
