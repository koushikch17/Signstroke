# Testing Signstroke on a Mac

Thank you for helping. This takes about 40 minutes.

**What it is:** you press fn twice, sign in ASL to the camera, press fn once, and the English is typed where your cursor is. If a message is serious or the app is not sure, it shows you your hands and the English first, and types only when you press **Type it**.

**Please know first: your video leaves your Mac**
- **This copy translates for real.** After each recording, your full video, **with your face** and everything behind you, goes through Koushik's server to a company called Sign-Speak. Koushik's server does not keep it. Sign-Speak may keep it for 30 days or longer and use it to train AI.
- So sit where nobody else is in the picture, and show nothing private. If you do not want this, stop here: that is fine.
- Only recordings that you finish are sent. When you press Esc while you record, nothing is sent.
- **Each message uses some of Koushik's Sign-Speak credit, and a longer one uses more. Please keep them short, about 3 to 5 seconds, and make at most 15.** The checks below need 7.
- It is for adults only, and not for emergencies.

**About this version**
- The Mac version is new. GitHub's Macs have built it and tested the typing, with fn pressed by a program and a made-up camera. **Nobody has tried it yet with a real finger on fn or a real camera.** Things may not work: that is what we want to find out.
- The English can be wrong. If you do not know ASL, look up a few signs in an online ASL video dictionary first, for example HELLO, THANK YOU, HOME, WORK. Random hand movements can give made-up English.
- It needs a Mac with Apple silicon (M1 or newer) and macOS 13 or newer.
- Use one screen and one desktop, and no full-screen apps.
- Save your work first. Do not test in a chat or an e-mail to a real person, and never on a real login page.
- **If you had the earlier test version** (always the same sentence): quit it, move it to the Bin, and remove Signstroke with **-** from the permission lists in step 2.5. This is a new app for macOS, so it needs the permissions again.

## 1. Prepare your Mac
First look which macOS you have: Apple menu, **About This Mac**. You need the number in step 2.5. The names below are from Apple's pages for macOS 27. On macOS 26 one or two may be a little different.

1. Open the Apple menu, **System Settings**, and choose **Keyboard** in the list at the side. Write down what you have now, so that you can put it back.
2. Set **Press fn key to** (it can also show a globe instead of fn) to **Do Nothing**.
3. On the same page, under **Dictation**, look at **Shortcut**. If it says **Press Fn (Function) Key Twice**, choose another one.

## 2. Start it
You see these things in this order. The exact words of macOS can differ.

1. Double-click `Signstroke-mac-real-arm64.zip`. Move **Signstroke** to your **Desktop**.
2. Open **Terminal** and paste this line. It starts the app and keeps a log on your Desktop:

   ```
   open --stderr ~/Desktop/signstroke-log.txt ~/Desktop/Signstroke.app
   ```
3. **A warning that Apple cannot check the app.** That is expected: the app has no Apple certificate. Choose **Done**, not Move to Trash.
4. **Allow this one app.** Go to **System Settings, Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to Signstroke. The button stays for about an hour. macOS then asks for your login password, or shows the warning again with **Open**. If the app does not start by itself, paste the line from step 2 again.
   If there is no such button, stop and write to us. Do not turn off any other protection.
5. **Two permissions, for Signstroke.** They let it hear the shortcut and type for you. This is a strong permission: with it an app can control your Mac. Give it only if you trust Koushik, and take it away after the test. If you would rather not, stop here: that is fine.
   Go to **System Settings, Privacy & Security**, and open the list for your macOS:

   | Your macOS | List | What to do |
   |---|---|---|
   | 13 to 26 | **Accessibility** | Allow Signstroke when macOS asks, or add it with **+**, and switch it on |
   | 27.0 to 27.2 | **Device Control and Data Access** | the same |
   | 27.3 or newer | **System & App Protection Override** | macOS asks nothing. Click **+**, choose Signstroke, then **Override System Protections**. With **Choose Apps** the shortcut does not work |

   Then open **Input Monitoring** in the same place and allow Signstroke there too, with **+** if it is not in the list.
6. **Quit Signstroke and start it again:** the small blue circle at the top right of the screen, **Quit**, then the line from step 2.
7. **Signstroke's first page.** Read it. Choose **I agree** only if you are fine with where your video goes. The page then says that Signstroke is ready.
8. **The camera question** comes at the first recording. Signstroke needs the camera to see your signing, and uses it only while the small bar says so. Allow it, then start that recording again. You can change it later under **Privacy & Security, Camera**.

## 3. The ten checks
Write **yes** or **no** for each, and a few words when it is no. The last column says how many messages it uses.

| | Do this | Yes means | Uses |
|---|---|---|---|
| 1 | Open **TextEdit** with a new page and click in it. Press fn twice, quickly | A small bar appears at the top, and you see yourself, like in a mirror | |
| 2 | Sign one short everyday sentence, then press fn once | After 10 to 20 seconds the English stands at your cursor, once. Or a review opens: then press **Type it** | 1 |
| 3 | Start again with fn twice, then press **Esc** | It says that it was cancelled. Nothing is typed | 0 |
| 4 | Sign a little longer, about 8 seconds. Then put your hands down and wait, without pressing fn | It counts down and stops by itself. The English is complete | 1 |
| 5 | Sign something serious, for example DOCTOR and HURT | A review opens. You see your own hands, with hardly anything of your face, and the English. Nothing is typed before you press **Type it**. Choose **Discard** | 1 |
| 6 | Sign in TextEdit, press fn once, and at once click into another app | Nothing is typed in either app. The bar offers to insert or copy it | 1 |
| 7 | Click in a **Terminal** window and sign there | A review opens. **Nothing is in Terminal before you press Type it.** Then it goes in once. Do not press Enter. Clear the line with Control+U | 1 |
| 8 | In Safari, open any page with a **password box**, but no account of yours. Click in the box and sign | Nothing is typed in the box. It is also fine when fn does nothing there | 1 |
| 9 | Sign in a text box in **Chrome**, if you have it | The English is there. "We couldn't type here" is also useful to know: please write it down | 1 |
| 10 | Close Signstroke's window. Then double-click Signstroke on your Desktop | Its window opens again | 0 |

**How good is the English?** For two or three messages, please write down what you signed and what the app wrote. Use made-up sentences, nothing private.

**Stop at once** and tell us if text lands in a wrong place or in a password box.

**If nothing works although both permissions are on:** you may have an older copy of Signstroke in the lists. Remove it there with **-**, add the new one with **+**, and start Signstroke again.

**If it says "The shortcut stopped" again and again:** macOS may be blocking the small keyboard program inside the app. Look for a second **Open Anyway** under Privacy & Security, Security. If there is none, stop and tell us.

**If password boxes are named although you are in an ordinary text box:** log out of your Mac and in again. Another app can leave macOS in its password mode.

**If fn twice does nothing:** press **Control+Option+S** instead, to start and to stop, and do the checks that way. Or choose **Shortcut, Double-press Space** in the menu of the blue circle: then one of the two spaces also appears in your text. Tell us which keyboard you have. Many keyboards that Apple did not make never send fn to the Mac.

## 4. Send us
- your ten answers, and what you signed and what it wrote for two or three messages
- about how long you waited for the English
- your Mac model and macOS version (Apple menu, **About This Mac**)
- `signstroke-log.txt` from your Desktop. It holds no video, no English and no window titles. It can hold your Mac user name in a folder path: open it first if you want to look.

## 5. Clean up
1. **Quit Signstroke first.** Taking permissions away while it runs can block the keyboard for a moment.
2. **System Settings, Privacy & Security**: switch Signstroke off in the list from step 2.5, and under **Input Monitoring** and **Camera**. If there is a **-** under the list, you can also remove it there.
3. Put the fn key and Dictation settings back.
4. Move Signstroke and the log to the Bin. Its settings are in the folder `Library/Application Support/Signstroke` in your home folder: you can delete that too.

## Plan B: build it yourself
Only if the ready app does not open, and we ask you to. It takes about half an hour more, and 3 GB of free space.

1. Install **Node 24** from [nodejs.org](https://nodejs.org/en/download): the macOS installer (.pkg).
2. Open **Terminal** and paste this. It installs Apple's command line tools, with the Swift compiler. If it says that they are installed already, that is fine.

   ```
   xcode-select --install
   ```
3. Double-click `signstroke-mac-source-….zip` in your Downloads folder. Then paste these lines into Terminal, one at a time, and wait for each to end.

   ```
   cd ~/Downloads/signstroke-mac-source
   ```
   ```
   npm ci
   ```
   ```
   npm run build:helper 2>&1 | tee ~/Desktop/signstroke-build.txt
   ```
   Good: a line that starts with `helper ok`. If you see `error:`, stop and send us `signstroke-build.txt` from your Desktop. Lines with `warning:` are fine.
4. Look whether fn arrives. This runs for 15 seconds and says what to press:

   ```
   ./native/bin/keys check 2>&1 | tee ~/Desktop/signstroke-fn.txt
   ```
5. Start it, and leave this window open. The first start downloads one more part.

   ```
   npm start 2>&1 | tee ~/Desktop/signstroke-log.txt
   ```

Now macOS asks for the permissions for **Terminal**, not for Signstroke, because Terminal starts it. After you allow them, quit Terminal with **Cmd+Q**, open it, and go to the folder again. For checks 5 and 6 use a second Terminal window. Afterwards, switch Terminal off again in those lists, unless it was on before.

## If it does not translate
- **It says it is offline, busy or that something went wrong:** wait a minute and press **Try again** once. If it happens again, write down the words and the time, and stop: every try can use credit.
- **It says that it saw no signing:** use more light, and keep your face and both hands in the picture.
