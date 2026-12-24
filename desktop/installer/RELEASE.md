**Chorus is now called Kite**, with a new logo, the wake word "Hey Kite" and a new installer.

Download **Kite-Setup.exe** and open it. It is for 64-bit Windows 10 and 11.

- If Chorus is installed, this setup closes and removes it after Kite is in place. Your settings, chats and keys stay.

- Windows may say that it does not know the publisher, because the installer is not signed. Choose **More info**, then **Run anyway**. `SHA256SUMS.txt` has the checksum if you want to compare.
- Node.js is included. The agents are not: install Claude Code, Codex or Gemini CLI yourself, the README says how.
- At the first start Kite downloads a speech model of about 640 MB for dictation.
- Other devices in your network can reach the sign-in page of Kite. Whoever signs in has a shell on your computer. Read [Security](https://github.com/xMrLeen/chorus#security) first.

Free software under the AGPL-3.0. The source code of this version is attached below.
