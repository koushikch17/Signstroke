# Signstroke

**Sign in ASL, and the English is typed where your cursor is.** Signstroke is a Windows app for people who sign. Double-press the Windows key, sign to your camera, and the text goes into the app you were using. A message that our rules flag as serious, private or doubtful is not typed: it opens a review first, with your real hands from the video and the full English.

Made for the Sign-Speak hackathon, December 2026. Translation by Sign-Speak's IRIS 5.

**Not for emergencies or for talking with police.** Signstroke never contacts anyone. Adults only.

**Website:** [signstroke-theta.vercel.app](https://signstroke-theta.vercel.app)

<!-- TO FILL: video link -->

## Try it in two minutes

You need 64-bit Windows and an internet connection. We tested on one Windows 11 laptop. You also need a webcam.

1. Download `Signstroke-Setup-0.1.1.exe` from [Releases](https://github.com/koushikch17/Signstroke/releases). There is also a zip that runs without installing.
2. Check the file. In PowerShell, in your download folder:

   ```powershell
   Get-FileHash .\Signstroke-Setup-0.1.1.exe
   ```

   The result must match the line in `SHA256SUMS.txt` on the same page. Capital letters do not matter.
3. Run it. Windows will probably warn you, see below.
4. On the welcome screen, read the consent text and press **I agree**. The screen then says that Signstroke is ready. You can close it: the app keeps running near the clock. To see it again, start Signstroke from the Start menu, or use the tray icon, then **Open Signstroke**. Open Notepad, click in it, and double-press the **Windows** key. Sign when it says **Sign now**, then press **Windows** once. The bar shows how to stop, and your own camera picture like a mirror.

This copy has no sample films. The welcome screen says so. We made some with Sign-Speak's computer-made signer for our tests, and we asked Sign-Speak whether they may be public.

| To do this | Do this |
|---|---|
| Start | Double-press **Windows**, or **Ctrl+Alt+S**, or the tray menu |
| Stop | Press **Windows** once, or put your hands down and wait. It stops by itself after 25 seconds, and the last 5 are counted down |
| Cancel | **Esc** while you record. While it translates: **Cancel** on the bar or in the tray |
| Use Space instead of Windows | Tray menu, **Shortcut** |

### The Windows warning

The app is new and not signed with a certificate, so your browser and Windows do not know it yet. The checksum above is your way to check that you have our file.

- **Edge** says it "isn't commonly downloaded": in the downloads list, choose the three dots next to the file, then **Keep**. Then choose the small arrow next to **Delete**, then **Keep anyway**.
- **Chrome** may warn too: choose **Keep** in the downloads list.
- If you see "Windows protected your PC", choose **More info**, check that the name is the file you downloaded, then **Run anyway**.
- If there is no **Run anyway**, Windows or your company blocks the app. Please leave that protection on.

### Judges

The judge code is in our submission form. Enter it on the welcome screen under **Have a judge code?** If that screen is closed: tray icon, then **Open Signstroke**. The code uses credit that is kept for judges. The app also works without it.

## How it works

```mermaid
flowchart TD
  A["Double-press Windows"] --> B["Record: picture only, up to 25 s"]
  B --> C["Our server: checks the clip, keeps no video or text"]
  C --> D["Sign-Speak IRIS 5: ASL to English"]
  D --> E{"Check on your PC"}
  E -->|"looks ordinary"| F["Typed at your cursor"]
  E -->|"serious, private or doubtful"| G["Review: your real hands and the full English"]
  G -->|"Type it"| F
  G -->|"Sign again or Discard"| H["Nothing is typed"]
```

- **The shortcut and the typing** are done by a small helper, `keys.exe`. It never presses Enter and does not use the clipboard. If you moved to another window meanwhile, nothing is typed.
- **The check** runs on your PC and has three parts: word rules (for example health, money, legal, private or "important"), signs that part of the signing was missed, and how sure IRIS is. You never see a score.
- **The review** shows the English at once. Then your hands play with the English for that moment. You can change the text, sign again or discard it. Nothing is typed until you press **Type it**.
- **If a message looks like an emergency**, the app only pauses and says that it contacted nobody.
- **The server** exists to keep our Sign-Speak keys out of the app. See [docs/API.md](docs/API.md).

## Privacy

The app shows this before the camera can open:

> Signstroke turns ASL into English and types it where your cursor is. Your full video, including your face, goes through our server to Sign-Speak. Sign-Speak may keep it for 30 days or longer and use it to train AI. The review shows your real hands, cut from your video on this PC. A little of your face may show when a hand crosses it. Not for emergencies or for talking with police. Adults only.

- Our server stores no video and no text.
- We ask Sign-Speak to delete the video when a translation ends. That is a request. We cannot check that every copy is gone.
- The app writes no video and no translated text to a file.

More in [docs/PRIVACY.md](docs/PRIVACY.md).

## Honest limits

**The translation and the check**
- **A wrong sentence can be typed.** The app stops a message when IRIS is unsure or when a word in it warns. If IRIS is wrong but sure of itself, and no word warns, the wrong sentence is typed at once. Read what was typed. **Check last one** shows the last message again, but cannot take it back.
- The word rules miss things. In two early tests with serious sentences they had never seen, they caught 22 of 39 and 12 of 32. A serious message that comes back as a harmless sentence can also get through.
- No Deaf signer has tested Signstroke yet.

**The review picture**
- It is not a perfect cut: a little of your shirt or wall can show around fast hands, and a little of your face when a hand crosses it.
- A hand at the edge of the picture, or very blurred, may be missing. The review then says so.
- Face and expression are part of ASL, and the review does not show them. Check questions and "not" with care.
- The review reads your hands from the video while you wait for the answer. On the test laptop, with clips of about 5 seconds and a wait of 10 seconds, the hands came about 1.5 seconds after the review opened, and up to 4.5 seconds the first time. When the very first answer came after only 4 seconds, the hands took 12 seconds. The text and the buttons work meanwhile.

**Typing**
- If you change the tab or the chat inside the same window while it translates, the app does not notice. The text then goes to the new place.
- Signstroke refuses password boxes on web pages in Chrome and Edge. It does not recognise them inside other apps such as Slack or VS Code, and a browser that is very slow right after starting may be missed.
- It cannot type into apps that run as administrator, and it tells you only after you signed. You can then copy the text.
- In browsers we tested plain text boxes only, not the editors of Gmail, Google Docs or Slack.
- A very long text can need up to a second more to appear in full after the app says **Sent**. Wait for it before you press Enter.

**Messages on the small bar**
- Messages about the camera close after 6 seconds, also the one with the button for the camera settings.
- "You moved to another window" also comes when that window was closed or the PC was locked. A camera that starts very slowly is called covered or too dark.
- After 20 messages in 10 minutes, our server asks for a pause. The app then says only that translation isn't working right now.
- The judge code works until the end of January 6, 2027, Eastern time. After that one message fails, and then the app uses the public credit without saying so.

**The product**
- Windows only, and the installer is not signed. It was installed from the installer on one PC, ours.
- One person, the maker, has used the installed app with their own webcam once: the English was typed in Notepad after about 29 seconds. That was shortly before the last changes to the bar, the welcome screen and the look of the review. That recording ran into the 25-second limit and was typed without a review, which it should not have been. Version 0.1.1 corrects this. No Deaf signer has tested it. All other tests used computer-made clips and stand-ins.
- One message at a time, up to 25 seconds. It is not live captioning.

## What was tested

All on one Windows 11 laptop, on December 31, 2026. Where a real part was replaced by a stand-in, the table says so.

| What | Result | What was not real |
|---|---|---|
| Whole app with the real keyboard helper: double press, recording, review, typing in Notepad and Chrome | 55 checks pass | Run before the last parts were joined. Keys were sent by a program. Camera picture, hand points and translations were stand-ins |
| Whole app with a computer-made clip as the webcam: real recording, hand tracking, check and review. Three clips, three times each | 9 of 9 as expected | Keys and the text field were scripted. The translations were the real ones from below, sent again after 10 seconds |
| The same, live with IRIS 5, two clips twice each | 4 of 4 right, see below | Keys and the text field were scripted |
| Typing 660 characters in Notepad | 4 of 4 runs exact | Text came from the test |
| The final version: recording, and the whole app from the shortcut to the typed text | 545 checks pass, and 40 more with two of the clips as the webcam | Keys, the text field, translations and most cameras were stand-ins |
| Password boxes on web pages in Chrome and Edge | refused, 32 of 32 | Test pages |
| Shortcut and typing by hand | all 9 steps pass | An earlier version of the typing helper |
| Cutting out the hands, on two public clips in which a hand touches the face | 214 pictures looked at one by one: no eye, nose or mouth shows | Other people's clips, not our own users |
| Server | 117 checks pass | Sign-Speak was a stand-in, except for the real translations below. The server is online since December 31, 2026 |

### Real translations

Four computer-made clips, sent through our server to the real IRIS 5. These are all the clips we made, and exactly what came back. We cannot tell whether a mistake comes from the computer-made signing or from IRIS 5. Four clips say nothing about how well real people are translated.

| Meant to say | What came back | What our check does with it |
|---|---|---|
| The coffee is ready. Come join us. | Get ready! Come join us! | Opens the review: IRIS was not sure. The first half is wrong |
| Please keep this private. I am leaving my job. | Please keep this a secret: I'm leaving my job. | Opens the review: it may be private |
| I finished work. I am going home now. | I finished my work and went home today. | **Types it.** IRIS was sure, and no word warns. The time is wrong |
| I can come on Monday but not on Tuesday. (The clip stops before "not".) | I can come on Monday. | Opens the review: the end is missing |

The third line shows the risk: "I am going home now" came back as "went home today" with a high score, and it is typed without a review.

Then we played two of the clips to the whole app, as if they were the webcam, live, at 6:56 AM and again at 8:15 AM, before the last changes to the look. Both times the answers were the same:

| Meant to say | What came back | What the app did |
|---|---|---|
| I finished work. I am going home now. | I finished work and I'm going home now. | Typed it. This time it is right |
| Please keep this private. I am leaving my job. | Please keep this a secret: I'm leaving my job. | Opened the review, and typed it after **Type it** |

So the same signing can come back right once and wrong another time. The answers took 8 to 19 seconds, and about 29 seconds the one time a person used it with a webcam. Most of that was waiting for Sign-Speak.

## Run it from source

You need Windows and Node 24.

```powershell
git clone https://github.com/koushikch17/Signstroke.git
cd Signstroke
npm.cmd ci
npm.cmd run build:helper
npm.cmd run check
```

Then use two PowerShell windows. This needs no key and spends nothing, because the translations are stand-ins. In the second window, go to the folder first:

```powershell
npm.cmd run fake
```

```powershell
cd Signstroke
npm.cmd run dev
```

- The tests of the whole app, `npm.cmd run e2e`, need the computer-made clips. They are not in this copy, so those tests are skipped
- Server tests: `node --test "server/test/*.check.mjs"`
- The app with our own server on your PC: [docs/DEPLOY.md](docs/DEPLOY.md), "Test on this laptop"
- Installer and zip: `npm.cmd run dist`

| Folder | What is in it |
|---|---|
| `src/main`, `src/capture`, `src/ui` | the desktop app: shortcut, recording, the small bar, windows |
| `native` | `keys.cs`, the helper that sees the shortcut and types |
| `src/gate` | the check that decides: type or review |
| `src/hands`, `src/review` | finding the hands, cutting them out, the review |
| `server` | the server between the app and Sign-Speak |
| `samples` | the tools for the computer-made sample clips. The clips are not in this copy |
| `contracts` | types, limits and every text on the screen |

## What comes next

These are plans, not promises.

1. **January:** a paid Deaf co-lead, written price and terms from Sign-Speak, and a legal look at consent for video.
2. **February and March:** sign-in, a record of consent, and a signed Windows installer.
3. **Spring:** a paid test round with Deaf signers. We go on only if no high-risk message in the test set is typed without a review.
4. **Then:** a beta with 25 to 50 people, the Microsoft Store, and later the Mac.

## Licences

Signstroke is under the [MIT License](LICENSE). It uses Electron, Mediabunny and Google's MediaPipe with two of its models. The website and the welcome window use the fonts Anybody and Onest. Their licences are in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
