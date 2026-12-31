# S4-B welcome screen and samples

**Goal:** the first screen (consent, samples, practice box, judge code, settings), and the scripts that make the three computer-signed samples and save their real replies.

**State:** FINISHED. All three samples ship: `ordinary`, `serious`, `cut_off`.

| Part | State |
|---|---|
| Welcome screen (`src/ui/welcome/`) | done; types, unit tests and the keyboard run pass; pictures looked at |
| Sample scripts (`samples/*.mjs`) | done; tested against stand-in servers. S3 makes the real calls with them (see `spend.md`) |
| `samples/`: `ordinary`, `serious` | real computer-made clips and their real replies, unchanged, made by S3 |
| README, page, notices | moved to S3, on `service` |

**Evidence**
- Unit tests: `test/unit/welcome.test.ts` (5), `test/unit/samples.test.ts` (15, with servers on this computer only).
- Keyboard run: `node src/ui/welcome/demo/keyboard.mjs <folder>`. Run Dec 31, 6:25 AM in Chrome: 17 steps passed, no blocked or outside request, text contrast at least 4.5. Pictures at 100 %, 200 % and forced colours were looked at.
- MP4 check: same answer as `server/lib/mp4.mjs` on nine made-up clips (plain, fragmented, HEVC, WebM, too short, too long, cut off, too big, small with sound).
- Trim: H.264 720p with B-frames, cut at 2.4 s: 72 pictures, the first 60 decode to the same pixels as the original.

**How to make a sample** (each `--spend` needs Koushik's yes)
1. `node samples/generate.mjs --id=ordinary`, then the same with `--spend` and the key in the environment. One clip per call.
2. `node samples/trim.mjs <clip> --id=ordinary`. For `cut_off` add `--end=<second just before "not">`, found by looking at the clip.
3. Start our server with the real Sign-Speak, then `node samples/record.mjs --id=ordinary`, then the same with `--spend`.
4. `node samples/generate.mjs --usage` shows today's credits. Write the real cost in the row in `spend.md`: until then no second call of that kind is made.

**What Sign-Speak's documentation says** (read Dec 31)
- Cost: billed in seconds of the video made. No price per second is given in the pages read. `GET /usage` reports credits afterwards. https://docs.sign-speak.com/guides/limits.md
- Format: MP4, 720p, unless the background is transparent. The codec is not named, so `checkClip` decides. https://docs.sign-speak.com/api-reference/sign/generate-a-signing-avatar-video.md
- If it is not H.264, `generate.mjs` prints the ffmpeg command. ffmpeg is on this PC. It is not part of the repo.

**Contract requests** (exact text for `contracts/words.ts`)
- `welcome.consent`: as S3 asks: replace `The review shows only drawn hands.` with `The review shows your real hands, cut from your video on this PC. A little of your face may show when a hand crosses it.`
- `welcome.judgeBad`: `That code didn't work. Check the code and your internet, then try again.` Now it blames the code, but `judge:code` also answers `false` when there is no internet or our server fails.
- `welcome.practiceHint`, wish: `(t: Trigger): string => ` followed by `` `Click here, then double-press ${keyName(t)} and sign. The English appears here.` `` Nothing on the screen says yet how to start. Needs one changed line in `mount.ts`.
- `types.ts`, wish: `WelcomeProps` has no settings and no way to fill the practice box. `mountWelcome` takes them as an optional third argument, `WelcomeExtras` in `mount.ts`. It can move to `types.ts` or stay.

**What others need to know**
- After consent the screen shows Close and Withdraw consent (`WORDS.review.close`, `WORDS.tray.withdraw`) in place of I agree and Not now.
- I agree closes the window, as before. The practice box is there again through "Open Signstroke" in the tray, and samples fill it before consent too.
- `src/main/samples.ts` on `desktop` (20a4434) now reads the real picture size from the MP4. Still to check once with a real 720p clip.
- `src/main/samples.ts` ships what `samples/` holds, so the four small scripts go into the app too. They hold no secret.

**Not proven here:** the look of the real avatar clips, their codec, and any real reply. The three samples in the real app with real clips. No Deaf signer has looked at this screen.

- Both real samples in the real app (server busy, saved reply, real hand tracking): `node test/unit/desktop/shell-harness/run.mjs shipped-samples`. The picture size 1012 x 720 is read from the clip, the hands show in the review, nothing is typed before Type it, then once.
- `ordinary` came back as "Get ready! Come join us!" with a score under our bar, so it opens the review. No sample shows the direct path yet.

**Next step:** none. The third sample was added and `shipped-samples` ran again in S5 (30 checks, all pass).
