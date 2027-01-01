<div align="center">

<img src="docs/images/icon.png" width="112" alt="Signstroke icon: a white hand signing I love you, bursting out of a blue key">

# Signstroke

**Your hands are the keyboard.**

Double-press the Windows key, sign in ASL, and the English is typed where your cursor is.

[**Website and download**](https://signstroke-theta.vercel.app) · [**Releases**](https://github.com/koushikch17/Signstroke/releases/latest) · [**Try it in two minutes**](#try-it-in-two-minutes) · [**How it works**](#how-it-works) · [**The story**](#the-story)

Made for the Sign-Speak IRIS 5 Hackathon, December 2026

</div>

![The Signstroke website: a hand signing "I love you" rises out of a wall of keyboard keys, above the words "Your hands are the keyboard."](docs/images/website.jpg)

<!-- TO FILL: video link -->

## What it is

In many apps, hearing people can talk instead of type. Signstroke brings that to ASL. It is a small Windows app that waits near the clock. You put your cursor in a chat, an email or a document, double-press the Windows key and sign to your webcam. Sign-Speak's IRIS 5 translates, and Signstroke types the English for you.

The part we care about most is what happens before it types. **A translation can be wrong, and it is your name on the message.** So when a message looks serious or private, or IRIS 5 is not sure, Signstroke stops. It shows you your own hands from the video next to the English, and types nothing until you say so.

| | |
|---|---|
| **Who it is for** | Deaf and hard of hearing adults who sign ASL and write to people in English on a Windows PC |
| **The problem** | ASL is [its own language, with its own grammar](https://www.nidcd.nih.gov/health/american-sign-language). Computers ask for typing or speech, so a signer has to leave their language to send a message |
| **What we built** | A Windows app, a small server that keeps the API keys safe, and a website. Our code and design are new, made during the hackathon. The libraries, models, fonts and 3D hand we built on are [credited below](#licences-and-credits) |
| **What it runs on** | The Sign-Speak API with `iris.5.glance`. Every translation is IRIS 5 |

## Why it stands out

**1. It works in the apps people already use.** There is no new chat app to join and no page to copy text out of. The English goes to your cursor. We tested Notepad and plain text boxes in Chrome.

**2. The signer has the last word.** The review shows your real hands, cut from your video on your own PC, with the English for that moment. You check a translation against your own signing, not against a transcript. You can change the text, sign again or throw it away.

**3. It knows when to stop and ask.** The check runs on your PC and looks at three things: what the message is about, whether part of the signing was missed, and how sure IRIS 5 is. Ordinary messages are not held up.

**4. It never sends for you.** Signstroke types and stops. It never presses Enter. If you moved to another window while it was translating, it types nothing. It cannot notice a changed tab or chat inside the same window, so stay where you are.

**5. It tells you the truth.** The consent screen says plainly where your video goes. This page says what does not work yet.

## See it

### The check before it types

![The review window: a signing hand cut out of the video on the left, and on the right the full English "I'll show you around!" with the buttons Discard, Sign again, Edit and Type it](docs/images/app-review.jpg)

<sub>The real review screen, run with a public domain [US National Park Service film in ASL](https://archive.org/details/nps-video-agfo-american-sign-language-agate-fossil-beds---visitor-center-tour). The sentence is the film's own caption and the low score was set by us, so this is not an IRIS 5 result. In a fast clip like this one, parts of the hands are missing in some moments. The Park Service has no part in this project.</sub>

### The welcome screen: consent first, in plain words

![The welcome window: what happens to your video, the buttons I agree and Not now, a practice box, and the choice of shortcut](docs/images/app-welcome.jpg)

### The website

| When it matters, you check first | What makes it wait |
|---|---|
| ![Website section: a hand glowing red next to an example of the check, with the buttons Type it, Sign again and Discard](docs/images/website-check.jpg) | ![Website section: red keyboard keys spell URGENT, above the words Urgent or important](docs/images/website-urgent.jpg) |

## Try it in two minutes

You need 64-bit Windows, a webcam and an internet connection.

1. **Download** the installer (`Signstroke-Setup-….exe`) from the [website](https://signstroke-theta.vercel.app) or from [Releases](https://github.com/koushikch17/Signstroke/releases/latest).
2. **Open it.** Windows will probably warn you. [Here is why, and what to press](#why-windows-warns-you).
3. **Agree.** Read the consent text on the welcome screen and press **I agree**.
4. **Sign.** Click in Notepad and double-press **Windows**. When the bar says **Sign now**, sign. Press **Windows** once to stop.
5. **Wait.** The English comes after about 8 to 30 seconds. Stay in the same window.

To see the review, sign something private or urgent, such as "Please keep this private."

| To do this | Do this |
|---|---|
| Start | Double-press **Windows**, or **Ctrl+Alt+S**, or the tray menu |
| Stop | Press **Windows** once, or put your hands down and wait. It stops by itself after 25 seconds |
| Cancel | **Esc** while you record. **Cancel** on the bar while it translates |
| Use Space instead | Tray menu, **Shortcut** |
| Open the welcome screen again | Tray icon, **Open Signstroke** |

> [!NOTE]
> **Judges:** your code is in our submission form. Enter it on the welcome screen under **Have a judge code?** It uses credit that is kept for you. The app also works without it.

### Why Windows warns you

Windows warns about apps that are new and have no paid signing certificate. Signstroke is both. The warning means "we don't know this app yet", not "we found a virus". The code is all here, and every release has checksums.

- **Edge:** in the downloads list, choose the three dots next to the file, then **Keep**. Then choose the small arrow next to **Delete**, then **Keep anyway**.
- **Chrome:** choose **Keep** in the downloads list.
- **"Windows protected your PC":** choose **More info**, check the file name, then **Run anyway**.
- **No "Run anyway"?** Windows or your company blocks the app. Please leave that protection on.

To check the file first, run this in PowerShell in your download folder. The result must match `SHA256SUMS.txt` on the release page.

```powershell
Get-FileHash .\Signstroke-Setup-*.exe
```

### Mac preview

There is also a preview for Macs with Apple silicon: `Signstroke-0.1.3-mac-arm64.zip` on the [release page](https://github.com/koushikch17/Signstroke/releases/latest). Double-press **fn** to start, or press **Control+Option+S**.

It passes our automated tests on macOS 15 and 26, but nobody has used it by hand on a Mac yet. The real fn key, a real camera, the permission questions and a translation from a Mac are all untried. It is not signed, so macOS will warn you. Please judge the Windows app. The steps are in the [Mac guide](docs/MAC.md), and its code is on the branch [mac](https://github.com/koushikch17/Signstroke/tree/mac).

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

### How it uses the Sign-Speak API

| Step | Call | What we do with it |
|---|---|---|
| 1 | `POST /files` | Upload the clip, an H.264 MP4 |
| 2 | `POST /sign/translations` | Start one `iris.5.glance` job. A retry finds the same job, so a clip is not paid for twice |
| 3 | `GET /sign/translations/{id}` | Read the English, the times of each phrase and the confidence |
| 4 | `DELETE /files/{id}` | Ask Sign-Speak to delete the video when the job ends |

We use more than the text. The **confidence** helps decide whether to open the review. The **phrase times** put the right English under your hands while they play. A missing score counts as "not sure".

### What is what

| Part | Folder | What it does |
|---|---|---|
| The app | `src/main`, `src/capture`, `src/ui` | Shortcut, recording, the small bar and the windows |
| The typing helper | `native` | `keys.cs`, a small program that sees the shortcut and types. It does not use the clipboard |
| The check | `src/gate` | Decides: type it, or open the review |
| The review | `src/hands`, `src/review` | Finds your hands in the video with MediaPipe, on your PC, and cuts them out |
| The server | `server` | Stands between the app and Sign-Speak, so no API key is ever in the app. See [docs/API.md](docs/API.md) |
| Shared rules | `contracts` | Types, limits and every text on the screen, in one place |

## For the judges

| Criterion | Where to look |
|---|---|
| **Impact on the Deaf community, 30%** | A signer can answer a work chat, an email or a form in ASL, in the app they already use, and check their own signing before a serious message goes out in their name. No Deaf signer has tested it yet, and [that is our next step](#what-comes-next) |
| **Technical implementation, 25%** | A working installer, IRIS 5 behind our own server, hand tracking on the PC, and hundreds of automated checks. [What was tested](docs/TESTING.md#what-was-tested) says what was real and what was a stand-in |
| **Innovation, 20%** | A sign language model used as a keyboard, with a review that shows you your own signing instead of asking you to trust the text |
| **Accessibility and experience, 15%** | Nothing depends on sound. The review and welcome screens work by keyboard. Half speed, replay, plain words, less motion when Windows asks for it, and a second shortcut |
| **Demonstration, 10%** | The [website](https://signstroke-theta.vercel.app) and the [two-minute guide](#try-it-in-two-minutes) |

## The story

### Inspiration

Voice dictation lets hearing people talk into any text box. It does nothing for someone whose language is ASL. We asked a simple question: what if signing worked everywhere typing does?

### How we built it

| Layer | Built with |
|---|---|
| Desktop app | Electron and TypeScript, with no interface framework |
| Shortcut and typing | C# and the Windows API |
| Translation | Sign-Speak API, `iris.5.glance` |
| Finding and cutting out the hands | MediaPipe hand landmarks and body segmentation, on the PC |
| Server | Node.js on Vercel, with no database and no outside packages |
| Website | One HTML page with our own WebGL wall of keys |

We started with the riskiest parts: can an app hear a double press of the Windows key, and can it type into another app without losing letters? Then we built the app, the review and the server side by side on shared types, and joined them.

### Challenges we ran into

- **Notepad lost letters.** At first, only 524 of 660 characters arrived. We changed how text goes into simple text boxes, and then all 660 arrived, four times out of four.
- **Hands cross faces.** We show real hands but not the face behind them. We combine hand points, a skin mask and a face mask for every moment, and we still list what it gets wrong.
- **IRIS 5 can be wrong and sure.** A score alone is not enough, so we added word rules and a check for missed signing. It still is not perfect, and we say so.
- **Our own mistakes.** In version 0.1.0, a recording that ran into the time limit could be typed without a review. In 0.1.1, a click made too early could press **Type it** before the review could be read. Both are fixed, and each fix has a test.

### What we are proud of

- The whole path works: from a key press, through a webcam and IRIS 5, to English in Notepad.
- The review: signers see their own hands again before the English goes out in their name.
- We publish our failures next to our results, in [docs/TESTING.md](docs/TESTING.md).

### What we learned

- The same signing can come back right once and wrong the next time. A person has to stay in charge.
- The hardest question is not "can we translate it?" but "when should we stop and ask?"
- We can test buttons, timing and typing. Only Deaf signers can tell us whether this is good, so they come first in our plan.

## Privacy

The app shows this before the camera can open:

> Signstroke turns ASL into English and types it where your cursor is. Your full video, including your face, goes through our server to Sign-Speak. Sign-Speak may keep it for 30 days or longer and use it to train AI. The review shows your real hands, cut from your video on this PC. A little of your face may show when a hand crosses it. Not for emergencies or for talking with police. Adults only.

- Our server stores no video and no text.
- We ask Sign-Speak to delete the video when a translation ends. We cannot check that every copy is gone.
- The app writes no video and no translated text to a file.

More in [docs/PRIVACY.md](docs/PRIVACY.md).

## What does not work yet

- **A wrong sentence can be typed.** If IRIS 5 is wrong but sure, and no word in it warns, it is typed at once. In one test, "I am going home now" came back as "went home today" with a high score. Read before you press Enter.
- **The check misses things.** In two early tests with serious sentences it had never seen, the word rules caught 22 of 39 and 12 of 32.
- **No Deaf signer has tested it**, and the maker does not know ASL.
- **It is not live.** One message at a time, up to 25 seconds, then a wait of about 8 to 30 seconds. Most of that is the translation.
- **The review shows hands, not your face.** Face and expression are part of ASL, so check questions and "not" with care.
- **Windows is the finished version**, the Mac one is an untried preview, and we have not tested the editors of Gmail, Google Docs or Slack.

**Not for emergencies or for talking with police.** Signstroke never contacts anyone.

Every test, every real translation we recorded with our sample clips, and the full list of limits: [docs/TESTING.md](docs/TESTING.md).

## Run it from source

You need Windows and Node 24.

```powershell
git clone https://github.com/koushikch17/Signstroke.git
cd Signstroke
npm.cmd ci
npm.cmd run build:helper
npm.cmd run check
```

Then use two PowerShell windows, both in the `Signstroke` folder. This needs no key and spends nothing, because the translations are stand-ins.

```powershell
npm.cmd run fake
```

```powershell
npm.cmd run dev
```

- The tests of the whole app, `npm.cmd run e2e`, need sample clips that are not in this copy, so those tests are skipped
- The app with our own server on your PC: [docs/DEPLOY.md](docs/DEPLOY.md), "Test on this laptop"
- Installer and zip: `npm.cmd run dist`

## What comes next

These are plans, not promises.

1. **First:** a paid Deaf co-lead, then a paid test round with Deaf signers. We go on only if no high-risk message in the test set is typed without a review.
2. **Then:** written terms from Sign-Speak, a legal look at consent for video, and a signed installer.
3. **Later:** a shorter wait, a small beta and the Microsoft Store.

## Who made it

Signstroke is a solo project by Koushik, [@koushikch17](https://github.com/koushikch17). Where this page says "we", it means the project.

## Licences and credits

Signstroke is under the [MIT License](LICENSE). Translation by Sign-Speak's IRIS 5. It uses Electron, Mediabunny and Google's MediaPipe with two of its models, and the fonts Anybody and Onest. See [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES). The hand on the website is a 3D model from WebXR Input Profiles, © 2019 Amazon, MIT License, posed by us. No Deaf signer has checked the pose.

This is an independent project. Windows is a trademark of Microsoft.
