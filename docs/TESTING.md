# Tests and known limits

Everything we tested, what was a stand-in, and what still goes wrong. The short version is in the [README](../README.md).

## Known limits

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

**Found by our own tests**
- In versions 0.1.0 and 0.1.1, on a busy PC, a click that came just as the review opened could press **Type it** before anyone had read the message. Version 0.1.2 corrects this, and a test with a slowed page now covers it.
- Before 0.1.3, **Sign again** typed in the window you had looked at last, not in the one you started in. A click meant for another window could press a button in the review, and a held Enter could go on in the chat behind it. Version 0.1.3 corrects these, with tests.

**The product**
- Windows is the finished version. The [Mac preview](MAC.md) passes our automated tests on macOS 15 and 26, with made-up keys, camera and translation, and no person has tried it on a Mac. The Windows installer is not signed. It was installed from the installer on one PC, ours.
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
| The final version: recording, and the whole app from the shortcut to the typed text | 579 checks pass on 0.1.3, and 40 more with two of the clips as the webcam. When other work kept the laptop busy, some runs of 0.1.2 and 0.1.3 failed: a window or the hands came later than the test allows, or memory was still high. Nothing wrong was typed in any of them | Keys, the text field, translations and most cameras were stand-ins |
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
