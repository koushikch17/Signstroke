# S4-A server, workflows, server documents

**Goal:** a small server between the app and Sign-Speak that is ready to deploy, with the workflows and the documents for it. Work of session S3 on branch `service`.

**State:** FINISHED, not deployed. The welcome screen and samples are job S4-B (S2). README, page and notices: `status/S4-B-docs.md`.

**Last commit:** see `git log service`.

**Evidence (Windows 11, Node 24.11.1)**
| Check | Result |
|---|---|
| `node --test "server/test/*.check.mjs"` | 117 pass, 0 fail |
| `npm run check` parts: types, tests, build | all exit 0 |
| Independent review of 2c5b918, then of the fixes in 7d6c44c | both "ready with fixes". All findings are fixed. The last fixes have tests but no third review |
| Real Sign-Speak, four clips, six calls, through this server | all answered. `.plan/relay/REAL_IRIS.md` |
| 51 deliberate faults, one at a time | all caught, one of them only after a test was added |
| Length check on real files | takes 3 ffmpeg clips, 12 from mediabunny and 4 recorded ones; refuses 10 trick or long files |
| Workflows | parsed, every named script and path looked up, their shell steps tried on a made-up package. Never run on GitHub |

**Fixed after the review**
- A 27 KB file that said 2 seconds could play for 10 minutes. Edit lists, moved pictures, a second sample list, a compressed header, unknown boxes and too many pictures are now refused.
- "Try again" after a lost answer uses the same file and key, so it should give the same job and not a second bill.
- A handle older than 15 minutes answers `failed`, not 401. With 401 a judge lost the judge token.
- After a lost answer, a later "no" (busy, no credit) no longer throws away the paid job.
- After 15 minutes a lost start no longer fails for ever: the app gets a new key.
- A cancel during the upload makes no job and deletes the file.
- A read ends after 10 s, before the app gives up at 15 s. `--max-translations` limits uploads too.

**Different from the plan (`S4_SERVICE.md` 6A)**
- Handle too old: 200 `failed`, not 401.
- After an unclear answer to a create the file is kept, not deleted. If nobody tries again it stays at Sign-Speak.
- Firewall rule: path starts with `/api`, without the last slash.
- `vercel.json` sets `supportsCancellation`.

**Known limits**
- Memory belongs to one running copy: the repeat protection and the limits are best effort. Anyone can get a new token. The real cap is the credit limit on each key.
- A cancel after the job is made does not stop it when the app has no handle yet.
- Only a real call shows: how Sign-Speak counts seconds, error bodies other than "file not ready", repeated keys, and whether a delete touches a running job.
- Only a deployment shows: hidden source files, the rewrite, the firewall rule, `supportsCancellation`.

**Contract requests (S5)**
1. `package.json`: `npm run check` does not run the server tests. Add `node --test "server/test/*.check.mjs"` to it. The workflows run it as its own step until then.
2. `contracts/words.ts` and `.gitattributes`: as in `status/S3.md` on `review`. Until the consent text changes it contradicts `docs/PRIVACY.md`.

**For S5**
- After the merge read `docs/PRIVACY.md` and the error table in `docs/API.md` against the final app.
- One real translation: `node --env-file=<key file> server/dev.mjs --real --max-translations=1`, then the app with `--api=http://127.0.0.1:8790`. Only within Koushik's limits, with a line in `spend.md` before it.

**Only Koushik:** `docs/DEPLOY.md`, steps 0 to 7. In short: two keys with credit limits, link the Vercel project, four settings, one firewall rule, yes to deploy.

**Blocked by:** nothing.
