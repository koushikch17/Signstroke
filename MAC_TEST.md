# Testing Signstroke on a Mac

Thank you for helping. This takes about 30 minutes. You do not need to know sign language.

**What it is:** you press fn twice, move your hands in front of the camera, press fn once, and English text is typed where your cursor is.

**Please know first**
- This Mac version is new. A Mac at GitHub has compiled it, and opened its pages. **Nobody has tried it yet with a real finger on fn or a real camera.** Things may not work: that is what we want to find out.
- The English is **always the same test sentence**, whatever you do with your hands. A small stand-in inside the app answers. Your video stays on your Mac and is not kept. The first page says so too. If it does not, stop and tell us.
- It needs a Mac with Apple silicon (M1 or newer) and macOS 13 or newer.
- Use one screen and one desktop, and no full-screen apps.
- Save your work first. Do not test in a chat or an e-mail to a real person.

## 1. Prepare your Mac
First look which macOS you have: Apple menu, **About This Mac**. You need the number in step 2.5. The names below are from Apple's pages for macOS 27. On macOS 26 one or two may be a little different.

1. Open the Apple menu, **System Settings**, and choose **Keyboard** in the list at the side. Write down what you have now, so that you can put it back.
2. Set **Press fn key to** (it can also show a globe instead of fn) to **Do Nothing**.
3. On the same page, under **Dictation**, look at **Shortcut**. If it says **Press Fn (Function) Key Twice**, choose another one.

## 2. Start it
You see these things in this order. The exact words of macOS can differ.

1. Double-click `Signstroke-mac-test-arm64.zip`. Move **Signstroke** to your **Desktop**.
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
7. **Signstroke's first page.** Read it and choose **I agree**.
8. **The camera question** comes at the first recording. Allow it, then start that recording again. You can change it later under **Privacy & Security, Camera**.

## 3. The eight checks
Write **yes** or **no** for each, and a few words when it is no.

| | Do this | Yes means |
|---|---|---|
| 1 | Open **TextEdit** with a new page and click in it. Press fn twice, quickly | A small bar appears at the top, and you see yourself |
| 2 | Move your hands for 3 seconds, then press fn once | After some seconds "See you at lunch. Save me a seat." stands at your cursor, once and complete |
| 3 | Start again with fn twice, then press **Esc** | It says that it was cancelled. Nothing is typed |
| 4 | Start in TextEdit, move your hands, press fn once, and at once click into another app | Nothing is typed in either app |
| 5 | Click in a **Terminal** window and do check 2 there | A review window opens. **Nothing is in Terminal before you press Type it** |
| 6 | In that review, press **Type it** | The text goes into the same Terminal window, once. Do not press Enter. Clear the line with Control+U |
| 7 | Open a page with a **password box** in Safari, click in the box, and do check 2 there | Nothing is typed in the box. It is also fine when fn does nothing there |
| 8 | Do check 2 in a text box in **Chrome**, if you have it | The sentence is there. "We couldn't type here" is also useful to know: please write it down |

**Stop at once** and tell us if text lands in a wrong place or in a password box.

**If nothing works although both permissions are on:** you may have an older copy of Signstroke in the lists. Remove it there with **-**, add the new one with **+**, and start Signstroke again.

**If it says "The shortcut stopped" again and again:** macOS may be blocking the small keyboard program inside the app. Look for a second **Open Anyway** under Privacy & Security, Security. If there is none, stop and tell us.

**If password boxes are named although you are in an ordinary text box:** log out of your Mac and in again. Another app can leave macOS in its password mode.

**If fn twice does nothing:** press **Control+Option+S** instead, to start and to stop, and do the checks that way. Or choose **Shortcut, Double-press Space** in the menu of the blue circle: then one of the two spaces also appears in your text. Tell us which keyboard you have. Many keyboards that Apple did not make never send fn to the Mac.

## 4. Send us
- your eight answers
- your Mac model and macOS version (Apple menu, **About This Mac**)
- `signstroke-log.txt` from your Desktop. It holds no video, no typed text and no window titles. It can hold your Mac user name in a folder path: open it first if you want to look.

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

## Real translations
This copy cannot do them, on purpose. There is an online server, but each translation there costs Koushik credit, and your full video, with your face, would go to Sign-Speak. If you want to try that later, ask Koushik.
