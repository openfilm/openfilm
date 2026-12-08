---
"openfilm": patch
---

A render or an export of a range that starts exactly where a sound ends, or ends where one starts, is mixed, where it used to fail with ffmpeg's "Invalid duration for option t". Rounding left a piece of that sound a few 1e-17 seconds long in the range (0.1 + 0.2 is a hair more than 0.3), and its length reached ffmpeg written with an exponent, which ffmpeg does not read. When the piece's length rounded to 0 instead, ffmpeg took it for no limit and the rest of the sound's file played over the range. A piece shorter than one sample of the mix is now no sound, in one range, in ranges joined, and in a timeline used as a clip, and where a sound's part starts and how long it is are written in plain digits.
