# Put the server online

For the owner. The server is the folder `server/`. It runs as one function on Vercel's Hobby plan. It has no packages to install and no database.

Nobody else, and no tool, does these steps without the owner's written yes. Each deployment, each call that spends credit and each publishing step needs its own yes.

**Never paste a key or the judge code into a chat, an issue, a commit or a file in this repository.** If it happens, revoke the key in the Sign-Speak portal and make a new one.

The server has been online since December 31, 2026, and the checks in step 6 passed. Steps marked **[only online]** can be proved only by a real deployment. The menu names come from Vercel's documentation in December 2026 and may change.

## 0. Before you start

- `node --test "server/test/*.check.mjs"` passes in the main folder of the repository.
- The page `server/public/index.html` exists. `server/vercel.json` tells Vercel to publish only the folder `public`. Without that folder, stop here.
- Two questions to Sign-Speak are answered: does a hackathon entry need their written approval of the consent screen, and does their approval of computer-made footage cover the samples in this entry?

- The owner has said yes or no to each of these, one by one: make the computer-made sample clips (spends credit), translate each one once (spends credit), publish them in the public repository.

## 1. Make two Sign-Speak keys

In the Sign-Speak portal, make two secret keys: "users" and "judges".

- Limit each key to about 40% of your credit. Keep 20% for yourself.
- If you see no limit setting, stop here. The limit on the key is what really caps the cost.
- Keep both in your password manager, not in a file.

## 2. Link the folder to Vercel

In your own PowerShell window, in the folder `server`:

```powershell
npx.cmd vercel@latest login
npx.cmd vercel@latest link
```

- Create a project named `signstroke` on your Hobby account.
- If it asks to connect GitHub, say **no**. Otherwise every push would deploy.
- If it asks to download environment variables, say **no**.

The questions can differ between versions of the tool.

## 3. Add the four settings

On vercel.com, open the project, then **Environment Variables**. Add each one with type **Secret** and environment **Production**:

| Name | Value |
|---|---|
| `SIGN_SPEAK_KEY_USERS` | the "users" key, pasted from the portal |
| `SIGN_SPEAK_KEY_JUDGES` | the "judges" key, pasted from the portal |
| `SIGNSTROKE_SIGNING_SECRET` | random text, at least 32 characters |
| `JUDGE_CODE` | other random text |

For the two random ones, run this twice, once for each. It copies a new value to the clipboard and does not show it:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" | clip
```

Save the judge code in your password manager. It goes only into the private part of the submission form.

Do not add `SIGN_SPEAK_BASE_URL`. It is for tests, and the server ignores it in production.

## 4. Add the firewall rule

The Hobby plan allows one rate-limit rule for each project. In the project: **Firewall**, **Configure**, **New Rule**.

| Field | Value |
|---|---|
| If | Method equals `POST` |
| And | Request Path starts with `/api`, with **no slash at the end** |
| Then | Rate Limit, Fixed Window |
| Time window | 60 seconds |
| Request limit | 10 |
| Counted by | IP address |
| Action | Too Many Requests (429) |

Why no last slash: `/api?path=token` reaches the same function as `/api/token`. A rule for `/api/` would miss it.

Then **Save Rule**, **Review Changes**, **Publish**.

Vercel counts for each region separately, so this slows abuse down but does not end it. People behind one shared address share the 10 requests.

## 5. Deploy

After the owner's yes, in the folder `server`:

```powershell
npx.cmd vercel@latest deploy --prod
```

Use the **production address** of the project. The longer address of a single deployment can ask for a login.

If Vercel refuses because of the commit author, copy the folder `server` with its `.vercel` folder to a place outside the repository and deploy from there. This way out has not been tried.

## 6. Check it online

Put your address in place of `YOUR-ADDRESS`. None of these spends credit.

```powershell
$a = "https://YOUR-ADDRESS"
curl.exe -i "$a/api/health"
curl.exe -i "$a/api/translate/test"
curl.exe -i "$a/api/nothing"
curl.exe -i "$a/lib/app.mjs"
curl.exe -i "$a/dev.mjs"
curl.exe -i "$a/package.json"
curl.exe -i "$a/vercel.json"
```

| Request | Must answer | What it proves |
|---|---|---|
| `/api/health` | 200, `"ready":true`, no login | The four settings exist **[only online]** |
| `/api/translate/test` | 401, `{"code":"unauthorised"}` | The rewrite brings longer addresses to our function **[only online]** |
| `/api/nothing` | 404, `{"code":"server"}` | Our function answers unknown routes too **[only online]** |
| The four files | 404, and no source code | Source files are hidden **[only online]** |

Also open `/api/health` in a private browser window. `ready: true` does not mean that the keys work. Only a real translation shows that, and it spends credit.

To test the firewall rule, send 15 requests with a wrong body. They reach only our own check, and Sign-Speak is not called:

```powershell
1..15 | ForEach-Object { curl.exe -s -o NUL -w "%{http_code}`n" -X POST -d "x" "$a/api?path=token" }
```

The early ones answer 400. After about 10, the answer must be 429 **[only online]**. If a new minute began in between, run it once more. Wait a minute before you use the app.

One more thing only a deployment shows: `server/vercel.json` asks Vercel to tell our function when the app hangs up (`supportsCancellation`). A cancelled upload should then make no job. To see it, cancel in the app during an upload and look in the Sign-Speak portal for a new job. If the cancel comes too late, this test spends credit **[only online]**.

If something is wrong: 404 without our JSON means that the rewrite does not work. If you can read a source file, take the deployment down and check `outputDirectory` in `server/vercel.json`.

## 7. Connect the app

1. Put the production address, without a slash at the end, in `API_BASE` in `src/main/api-base.ts`.
2. Build and test the app again. An installed copy cannot be pointed at another server.
3. Pushing a tag such as `v0.1.0` runs `.github/workflows/release.yml`. It makes a **draft** release. Look at the files, then publish the draft by hand. Pushing and publishing need the owner's yes.

## Later

- A changed setting works only after another deployment.
- **A key leaked:** revoke it in the portal, make a new one, change the setting, deploy.
- **End all tokens at once:** change `SIGNSTROKE_SIGNING_SECRET` and deploy. The app gets a new user token by itself; judges must type their code again.
- **After the judging:** judge tokens end on 2027-01-07 at 05:00 UTC, and the code stops working then. Revoke the "judges" key after that.
- **Stop spending at once:** revoke both keys in the Sign-Speak portal.

# Test on this laptop

This needs no Vercel. Run the commands in the main folder of the repository. The server listens on 127.0.0.1 only, so no other computer can reach it.

## With the fake Sign-Speak

This is the default. It sends nothing to the internet and spends nothing.

```powershell
node server/dev.mjs
```

Then, in a second window. This needs a copy of the repository in which the desktop app is finished:

```powershell
npm.cmd start -- --api=http://127.0.0.1:8790
```

- `node server/dev.mjs --reply=serious` gives another answer. The names are the files in `contracts/fixtures/`.
- `--port=<number>` uses another port. Then change `--api` too.
- The judge code for this fake server is written at the top of `server/dev.mjs`. It works nowhere else.

The fake's answers are partly guesses. They prove nothing about the real Sign-Speak.

`npm.cmd run dev` is something else: it uses the stand-in in `tools/fake-server.mjs` on port 8787, not this server.

## With the real Sign-Speak: spends credit

**Only the owner may allow this, each time.** The clip really goes to Sign-Speak. Do not use a clip of a person who did not agree.

Open a separate PowerShell window. The `Read-Host` line waits: paste your key there and press Enter. Nobody else should see the screen.

```powershell
$env:SIGN_SPEAK_API_KEY = Read-Host
node server/dev.mjs --real --max-translations=1
```

- `--max-translations` is the most translations this start may make. The default is 1. After that the server answers `busy`.
- A billing or quota error stops all uploads and translations until you start it again.
- There is no usable judge code here. The server makes a random one and does not show it.
- Stop it with Ctrl+C when you are done, and close the window. The key is then gone from it.

## What the laptop cannot show

- that source files are hidden,
- that the rewrite works,
- the firewall rule,
- that Vercel tells our function when the app hangs up,
- Vercel's own limits for size and time.
