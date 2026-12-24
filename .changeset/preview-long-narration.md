---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

Preview prepares short speed-adjusted clips with their pitch preserved and schedules them on the audio clock. This keeps narration audible through busy cuts and reduces memory use on long timelines. Studio also releases closed pages and opens fewer empty frames. On Apple silicon, mixed exports of scripted pages and footage start fewer encoding jobs and adjust concurrency as available memory changes.

Long WAV tracks now load in small windows. Seeking cancels obsolete audio work and prepares the limiter before playback. On Apple silicon, eligible Canvas scenes need fewer waits during export, and H.264 and HEVC bitrate passes can keep video frames in VideoToolbox.
