# Server API

The Signstroke app talks to this small server. The server talks to Sign-Speak, so the Sign-Speak keys never reach the app. The code is `server/lib/app.mjs`. The types are in `contracts/types.ts`.

## Routes

| Route | Needs | Answer when it works |
|---|---|---|
| `GET /api/health` | nothing | 200 `{ "ok": true, "ready": true }` |
| `POST /api/token` | JSON body, may be empty | 200 `{ token, tier, expires }` |
| `POST /api/translate` | token, MP4 body, `Idempotency-Key` | 202 `{ handle }` |
| `GET /api/translate/:handle` | token of the same install | 200 with the state of the job |
| `DELETE /api/translate/:handle` | token of the same install | 204, no body |

- The token goes in the header `Authorization: Bearer <token>`.
- Every answer has `Cache-Control: no-store`. There are no CORS headers: the app calls from Electron's main process, not from a web page.
- Tokens and handles are signed, not encrypted. A token holds a random install id, the tier and the end time. A handle also holds the job id and file id at Sign-Speak. Treat both as private.

## Errors

Every error from our code is JSON: `{ "code": "...", "retryAfter": 7 }`. `retryAfter` is in seconds and is there only when we know it. The header `Retry-After` then has the same number.

| `code` | HTTP | Meaning |
|---|---|---|
| `unauthorised` | 401 | The token or judge code is wrong or too old, or the handle is wrong or deleted |
| `no_credit` | 402 | The credit or quota at Sign-Speak is used up |
| `bad_clip` | 413 or 422 | The clip is too big (413) or not usable (422) |
| `busy` | 503 | Too many requests, or Sign-Speak is busy |
| `server` | 400, 404, 405, 502 or 503 | Everything else, see below |

`server` means:

| HTTP | Cause |
|---|---|
| 400 | The body of `POST /api/token` is not usable |
| 404 | No such route |
| 405 | The route exists, but not with this method. `HEAD` and `OPTIONS` get this too |
| 502 | Sign-Speak failed, did not answer in time, refused our key, or sent something we cannot read |
| 503 | A server setting is missing. We never say which one |

404 and 405 are checked before the settings. `GET /api/health` works without settings.

### Answers that are not ours

Vercel can answer before our code runs. Those replies are not our JSON:

- **413**: Vercel refuses a body over its own limit. The app maps this to `bad_clip`.
- **429**: the firewall rule in [DEPLOY.md](DEPLOY.md) was hit. The app maps this to `busy`.

Our own code never answers 429. If a reply is not our JSON, the app goes by the status: 401 is `unauthorised`, 402 is `no_credit`, everything else is `server`. The code `offline` is made only by the app, when no answer came at all.

## GET /api/health

`ready` is `true` when all four settings exist and the signing secret has at least 32 characters. It does not test the keys: a wrong key still shows `ready: true`.

## POST /api/token

Body: `{}` or `{ "code": "<judge code>" }`, at most 1,024 bytes. An empty body counts as `{}`.

| Case | Answer |
|---|---|
| No `code` | 200, `tier` is `user`, good for 30 days |
| Right `code` | 200, `tier` is `judge`, good until 2027-01-07 05:00 UTC |
| Wrong `code`, `code` that is not text, or any code after that time | 401 `unauthorised` |
| Over 1,024 bytes, not JSON, or `null` | 400 `server` |

Each call makes a new install id. The two tiers use different Sign-Speak keys, and one never stands in for the other.

## POST /api/translate

Headers: `Authorization`, `Content-Type: video/mp4`, and `Idempotency-Key` with one UUID per clip. The body is the MP4 file itself.

Checked in this order:

| Check | If it fails |
|---|---|
| Token | 401 `unauthorised` |
| `Content-Type` is `video/mp4` | 422 `bad_clip` |
| At most 4,200,000 bytes, by `Content-Length` and by the real size | 413 `bad_clip` |
| `Idempotency-Key` is a UUID | 422 `bad_clip` |
| A plain MP4: H.264 (`avc1`) video, not fragmented, 0.5 to 27 seconds, holding only the parts such a file needs: repeated edits, extra tracks and unknown parts are refused | 422 `bad_clip` |
| The same key was not used for other bytes in the last 15 minutes | 422 `bad_clip` |
| At most 20 clips in 10 minutes for one install | 503 `busy` with `retryAfter` |

The same key with the same clip within 15 minutes gives the same handle again. No second job is made and it does not count as another clip.

Then the server uploads the file and creates one `iris.5.glance` job. What Sign-Speak answers becomes:

| Sign-Speak | Our answer |
|---|---|
| 402, or 429 `quota_exceeded` | 402 `no_credit` |
| Any other 429, or 503. A 503 without the code `overloaded` counts as a lost answer, see below | 503 `busy`, with `retryAfter` if Sign-Speak gave whole seconds |
| 413 | 413 `bad_clip` |
| 422 | 422 `bad_clip` |
| 409 `file_not_ready` | We wait 0.25, 0.25, 0.5, 1, 2 and 3.5 seconds and ask again each time. Still not ready: 502 `server`. The file stays, see below |
| 409 for a key that was used for another file | 202 with a handle that answers `failed`, unless an earlier answer for this clip was lost: then 502 `server` |
| Anything else, also 401, or no answer in time | 502 `server` |

Only `file_not_ready` is tried again by the server itself. What happens to the file when no handle can be given:

- **Sign-Speak clearly said no** (for example 402, 422 or 429): the server asks for the file to be deleted. The same key and clip then start fresh. If an earlier answer for this clip was lost, the next point counts instead.
- **The answer was lost, or was a 500 or something unreadable:** a job may exist and may have been paid for. The server keeps the file and remembers its id for 15 minutes. The same key and clip then ask Sign-Speak again with the same file and key, which by Sign-Speak's documents gives the same job and not a second one. If nobody tries again, the file stays at Sign-Speak under its own rules. After those 15 minutes the same key cannot work any more: the app then gets a handle that answers `failed` and takes a new key. A person who tries once more may pay a second time.
- **The app hung up during the upload:** the server makes no job and asks for the file to be deleted. The same happens while we wait for `file_not_ready`. If the app hangs up later than that, the job is made. Nobody reads it, and its file stays.

## GET /api/translate/:handle

Reads the job once. The app does the waiting. A handle is good for 15 minutes. After that the answer is `failed`, not 401, so that the app keeps its token.

| Case | Answer |
|---|---|
| Queued or running | 200 `{ "status": "working" }` |
| Finished | 200 `{ "status": "done", "translation": { text, confidence, segments, model } }` |
| Sign-Speak could not process the clip | 200 `{ "status": "failed", "code": "bad_clip" }` |
| The job failed in another way, or the handle is older than 15 minutes | 200 `{ "status": "failed", "code": "server" }` |
| Token wrong or too old; handle wrong, from another install or tier, or deleted | 401 `unauthorised` |
| More than 2 reads in one second for one install | 503 `busy` with `retryAfter: 1` |
| Sign-Speak answers the read with an error | the same table as for `POST /api/translate`, without the waiting |

`confidence` is a number from 0 to 1, or `null`. The app never shows it. An error on a read does not mean that the job failed: the app can ask again.

The server gives Sign-Speak 10 seconds for a read. When a job is finished or failed, or the handle is too old, the server asks Sign-Speak to delete the file. It waits at most 3 seconds and ignores a failure, so the text still arrives.

## DELETE /api/translate/:handle

For cancel and discard. The server asks Sign-Speak to delete the file and answers 204, also when Sign-Speak refused or did not answer. So 204 means "we asked", not "it is gone". That is the only request it makes: it does not ask Sign-Speak to stop the job or to delete the text result.

After that the handle gets 401 `unauthorised`, also for a second `DELETE`. Sending the same clip with the same `Idempotency-Key` within 15 minutes still answers 202 with this old handle. To translate the clip again, use a new key.

## Limits of this design

There is no database. The two limits per install, the 15-minute memory of repeated clips and the list of deleted handles live in the memory of one running copy of the function. Vercel can start another copy or stop this one, so they are best effort. Anyone can ask for a new token. What really caps the cost is the credit limit on each Sign-Speak key.

The server writes one log line for each request: route name, status, code and milliseconds.
