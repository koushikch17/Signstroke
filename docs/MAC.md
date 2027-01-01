# Signstroke on a Mac: a preview

**[Download the Mac preview](https://github.com/koushikch17/Signstroke/releases/download/v0.1.3/Signstroke-0.1.3-mac-arm64.zip)** (Apple silicon, 145 MB). Its code is on the branch [mac](https://github.com/koushikch17/Signstroke/tree/mac). The finished version is the Windows one: please judge that one if you can.

Press **fn** twice, sign in ASL to the camera, press **fn** once. The English is typed where your cursor is. Serious or doubtful messages show you your hands and the English first, and are typed only when you press **Type it**.

You need a Mac with Apple silicon (M1 or newer), macOS 13 or newer, and a camera.

**Your video leaves your Mac.** After each recording, your full video, **with your face** and everything behind you, goes through our server to a company called Sign-Speak. Our server does not keep it. Sign-Speak may keep it for 30 days or longer and use it to train AI. Show nothing private, and nobody else. Adults only. Not for emergencies.

## Start
1. **Move:** open Downloads. If you see a zip, double-click it. Drag Signstroke to your **Applications** folder before you open it.
2. **Open:** double-click it. macOS warns that it cannot check the app, because we have no Apple certificate. Choose **Done**. Then go to **System Settings, Privacy & Security**, scroll down to **Security**, and click **Open Anyway** next to Signstroke. Click **Open Anyway** again in the next warning, and confirm with your Mac password (you need an administrator account). If the button is missing, open Signstroke once more: it shows for about an hour. Leave every other protection as it is.
3. **Agree:** macOS may first ask about Accessibility or Input Monitoring. Choose **Open System Settings**, or leave it for step 4. Then read the first page, and choose **I agree** only if you are fine with where your video goes. Allow the camera when macOS asks.
4. **Two permissions:** in **Privacy & Security**, allow Signstroke under **Accessibility** and under **Input Monitoring**. If it is not in a list, add it with **+**. They let it hear the shortcut and type for you. This is a strong permission, so take it away after judging.
5. **Start again:** quit Signstroke with its icon in the menu bar, and open it again.
6. **fn key:** in **System Settings, Keyboard**, set **Press fn key to** (or the globe key) to **Do Nothing**. If the **Dictation** shortcut there is fn twice, choose another one.
7. **Judge code:** in Signstroke's window, open **Have a judge code?**, type your code, and press **Use code**. Do this again after each start of Signstroke.
8. **Try it:** click in an empty TextEdit page and press fn twice. When it says **Sign now**, sign one short sentence and press fn once. The English comes after about 10 to 20 seconds. Then sign something serious, for example DOCTOR and HURT: a review opens first.

**On macOS 27, Accessibility has another name:** up to 27.2 it is **Device Control and Data Access**. From 27.3 it is **System & App Protection Override**: click **+**, choose Signstroke, then **Override System Protections**. With **Choose Apps** the shortcut does not work.

## If something does not work
- **fn does nothing:** press **Control+Option+S** to start and to stop. Many keyboards that Apple did not make never send fn.
- **You don't want to give the permissions:** click in the practice box in Signstroke's own window and press **Control+Option+S**. The English should appear there. We have not tried this one.
- **A press does nothing:** press again. In our tests macOS now and then lost a press made by a program.
- **It asks for permissions that are already on:** remove Signstroke from both lists with **-**, add it again with **+**, and open it again.
- **Full screen:** do not use it in a full-screen app. The small bar may not show there.
- **It saw no signing:** use more light, and keep your face and both hands in the picture.

## What we have not tested
This Mac version is new. GitHub's Macs tested it with fn pressed by a program, a made-up camera and a stand-in for the translation. No person has tried it yet with a finger on fn, a real camera or a real translation from a Mac. The Windows version is the main one. The English can be wrong: please check it.

## Afterwards
Quit Signstroke. Switch it off under Accessibility, Input Monitoring and Camera. Put the fn key and Dictation back. Move the app to the Bin. Its settings are in `Library/Application Support/Signstroke` in your home folder.
