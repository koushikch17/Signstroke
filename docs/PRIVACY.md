# Privacy

Short version: to translate, your full video, including your face, goes through our server to Sign-Speak. We store no video and no text on our server. Sign-Speak may keep the video for 30 days or longer and use it to train AI.

Signstroke is for adults. Not for emergencies or for talking with police.

## What happens to your video

1. **The camera** opens only after you agreed on the welcome screen and started a recording. It records picture only, no sound. It stops when you press the shortcut again, when your hands stay down, or after 25 seconds. With "Not now" the camera stays off.
2. **On your PC**, small Google MediaPipe models find your hands and mask your face. This runs in the app. The hand points are not sent.
3. **Our server** checks the clip and passes the full video on to Sign-Speak. It holds the clip in memory for that request only. It has no database and writes no clip to a disk.
4. **Sign-Speak** turns the video into English. The text comes back through our server to your PC.
5. **The app you are typing in** gets the text. From then on, that app decides what happens to it.

If you cancel while recording, nothing is sent. If you cancel later, the video may already be at Sign-Speak.

## The review on your screen

Some messages open a review before anything is typed. It shows your real hands, cut from your video on your PC. It is not a perfect cut: a little of your face can show when a hand crosses it, and a little of your clothes or wall can show around your hands. Think of this when you share your screen. Cutting out the hands is only for this view. Sign-Speak still gets the full video.

## What Sign-Speak keeps

- When a translation ends, our server asks Sign-Speak to delete the video file. It also asks when you cancel or discard after the upload. This is a request: we cannot check that every copy is gone. We do not ask for the text result to be deleted.
- That request is not always made. If you cancel **while the video is being sent**, our server tries to notice and to delete the file, but it can be too late for that. If the connection fails at the wrong moment and you do not try again, nothing deletes the file either. A copy can then stay at Sign-Speak under its own rules.
- Sign-Speak's own terms decide what it keeps and how it uses it. Read [Sign-Speak's terms](https://www.sign-speak.com/legal/commercial) and [its page about deleting files](https://docs.sign-speak.com/api-reference/files/delete-a-file.md).

## What our server keeps

- One log line for each request: route name, status, code and milliseconds. No video, text, token, handle, key or IP address.
- For about 15 minutes, in memory only: a random install id, the times of its latest clips and requests, the key of a clip, a checksum of the clip, the numbers of its file and job at Sign-Speak, its handle, and which jobs were deleted. This stops one clip from being translated and paid for twice, and stops misuse. Old entries are erased when new ones come in, or when the server stops.
- Vercel runs our server. Like any web host it sees your IP address and the address of each request, and it has its own logs and rules.

There are no accounts, no ads and no usage tracking in our code.

## What stays on your PC

| What | Where | How long |
|---|---|---|
| Your settings and the date you agreed | `settings.json` in the app's data folder | Until you delete it |
| A random token for our server | the file `token`, encrypted by Windows. Without encryption it stays in memory | Until it is replaced or you delete it |
| Your last sent message with its video, for "Check last one" | memory only | Up to 10 minutes |
| A message that is not sent yet, with its video and the hands found in it | memory only | Until you send it, discard it, start a new one or quit the app |
| Text you copy | the Windows clipboard | Until you copy something else. Windows clipboard history can keep it longer |

The app writes no video and no translated text to a file. Uninstalling may leave the app's data folder behind; you can delete it yourself.

**The keyboard.** To notice the double press, `keys.exe` sees every key press while the app runs. It looks for the shortcut and Esc. It does not save key presses or send them anywhere. It also sees which app you are typing in. In simple text boxes such as Notepad it reads all the text in the box before and after typing, to check that the English arrived. It does not save or send that text. The code is `native/keys.cs`.

## Stop using it

Choose **Withdraw consent** in the tray menu. The camera then stays off, and a recording or upload that is running is cancelled. Two copies can stay in memory for a while: a review that is open keeps its video until you close it, and the last sent message keeps its video up to 10 minutes. Quitting the app clears both. A video that was already sent stays under Sign-Speak's rules.

## Samples

This copy has no samples. A sample would use a computer-made signer, not a person, and not your camera.

## Questions

Open an issue in the GitHub repository. Issues are public: do not put a video, a private message, a token or a judge code in one.
