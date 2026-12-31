/**
 * Windows: this app's own sound put back when another program left it turned down.
 *
 * Besides the slider in the volume mixer, Windows keeps a level for every channel of a program's sound on a device
 * (IChannelAudioVolume), which no page of Windows shows. The dictation of the Codex desktop app turns every other
 * program down by 18 dB there while one speaks, and does not always turn it up again (openai/codex issues 60161 and
 * 71301). Windows then keeps the level for the program's path, through restarts, updates and a new installation, and
 * the next one missed takes off another 18 dB: a film is heard at an eighth of the level its exported file has, with
 * every slider at 100% (a person on 0.6.1, 2026-12-30).
 *
 * While something of this app is heard, its channels are looked at every few seconds. A level that is exactly one or
 * more of those steps is turned up to full again, over a moment, unless the program that turns it down is at work. Any
 * other level is somebody's choice and stays, as do the mixer's slider and every other program's sound.
 *
 * Windows is asked through its own PowerShell, started at the first sound and closed a while after the last one.
 * Reads no Electron module, so `node --test` can use it.
 */
import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

/** What one step leaves of the sound: 18 dB less, as the 32-bit number Windows keeps. */
export const STEP = Math.fround(10 ** (-18 / 20));
const STEP_DB = 18;
/** More steps than were ever seen (4 are, in the reports): below it nothing is heard anyway. */
const MOST_STEPS = 8;

/**
 * By how many dB these channels were left turned down: 0 when they are at full, or stand where the steps alone cannot
 * have put them (a balance somebody set, a level on its way up or down).
 * @param {number[]} levels
 */
export function leftDown(levels) {
  let most = 0;
  for (const level of levels) {
    if (Math.abs(level - 1) < 1e-4) continue;
    const steps = Math.round(Math.log(level) / Math.log(STEP));
    if (!(steps >= 1 && steps <= MOST_STEPS) || Math.abs(level / STEP ** steps - 1) > 1e-3) return 0;
    most = Math.max(most, steps);
  }
  return most * STEP_DB;
}

const decibels = (/** @type {number} */ level) => (level > 0 ? `${(Math.round(200 * Math.log10(level)) / 10 || 0).toFixed(1)} dB` : 'off');

/** @typedef {{ index: number, volume: number, muted: boolean, levels: number[] }} Session */

/**
 * What the helper answers to `read`: `ok`, then for each sound of ours `|index volume muted level level …`; null when
 * it is anything else.
 * @param {string | null} answer @returns {Session[] | null}
 */
export function sessionsIn(answer) {
  if (answer === null || !/^ok(\||$)/.test(answer)) return null;
  return answer.split('|').slice(1).map((part) => {
    const [index, volume, muted, ...levels] = part.trim().split(' ').map(Number);
    return { index, volume, muted: muted === 1, levels };
  });
}

/* Compiled by Windows PowerShell's Add-Type, whose C# is version 5: no $"", no `out var`, no ?. here. The interfaces
   list Windows' methods in its own order up to the last one used (mmdeviceapi.h, audiopolicy.h, audioclient.h). */
const SOURCE = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
internal class DeviceEnumerator { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, int states, out IDeviceCollection devices);
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IDeviceCollection {
  [PreserveSig] int GetCount(out int count);
  [PreserveSig] int Item(int index, out IDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IDevice {
  [PreserveSig] int Activate(ref Guid id, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object made);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISessionManager {
  [PreserveSig] int GetAudioSessionControl(IntPtr session, int flags, out IntPtr control);
  [PreserveSig] int GetSimpleAudioVolume(IntPtr session, int flags, out IntPtr volume);
  [PreserveSig] int GetSessionEnumerator(out ISessionEnumerator sessions);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISessionEnumerator {
  [PreserveSig] int GetCount(out int count);
  [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}

[ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISessionControl {
  [PreserveSig] int GetState(out int state);
  [PreserveSig] int GetDisplayName(out IntPtr name);
  [PreserveSig] int SetDisplayName(IntPtr name, IntPtr context);
  [PreserveSig] int GetIconPath(out IntPtr path);
  [PreserveSig] int SetIconPath(IntPtr path, IntPtr context);
  [PreserveSig] int GetGroupingParam(out Guid group);
  [PreserveSig] int SetGroupingParam(IntPtr group, IntPtr context);
  [PreserveSig] int RegisterAudioSessionNotification(IntPtr events);
  [PreserveSig] int UnregisterAudioSessionNotification(IntPtr events);
  [PreserveSig] int GetSessionIdentifier(out IntPtr id);
  [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr id);
  [PreserveSig] int GetProcessId(out int id);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface ISessionVolume {
  [PreserveSig] int SetMasterVolume(float level, IntPtr context);
  [PreserveSig] int GetMasterVolume(out float level);
  [PreserveSig] int SetMute(int mute, IntPtr context);
  [PreserveSig] int GetMute(out int mute);
}

[ComImport, Guid("1C158861-B533-4B30-B1CF-E853E51C59B8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IChannelVolume {
  [PreserveSig] int GetChannelCount(out int count);
  [PreserveSig] int SetChannelVolume(int channel, float level, IntPtr context);
  [PreserveSig] int GetChannelVolume(int channel, out float level);
}

public static class OpenFilmSound {
  static readonly List<IChannelVolume> found = new List<IChannelVolume>();

  static void Check(int result) { if (result < 0) Marshal.ThrowExceptionForHR(result); }

  static string Text(float value) { return value.ToString("R", CultureInfo.InvariantCulture); }

  // The program that turns the others down while one speaks: it puts back what it took by itself.
  static bool AtWork() {
    Process[] at = Process.GetProcessesByName("dictation-ducking");
    foreach (Process one in at) one.Dispose();
    return at.Length > 0;
  }

  static float[] Levels(IChannelVolume channels) {
    int count;
    Check(channels.GetChannelCount(out count));
    float[] levels = new float[count];
    for (int i = 0; i < count; i++) Check(channels.GetChannelVolume(i, out levels[i]));
    return levels;
  }

  // The sounds of these processes, on every device that is there.
  static string Read(int[] own) {
    found.Clear();
    StringBuilder said = new StringBuilder("ok");
    IDeviceCollection devices;
    Check(((IDeviceEnumerator)(object)new DeviceEnumerator()).EnumAudioEndpoints(0, 1, out devices));
    int deviceCount;
    Check(devices.GetCount(out deviceCount));
    for (int d = 0; d < deviceCount; d++) {
      IDevice device;
      if (devices.Item(d, out device) < 0) continue;
      Guid id = typeof(ISessionManager).GUID;
      object made;
      if (device.Activate(ref id, 23, IntPtr.Zero, out made) < 0) continue;
      ISessionEnumerator sessions;
      int count;
      if (((ISessionManager)made).GetSessionEnumerator(out sessions) < 0 || sessions.GetCount(out count) < 0) continue;
      for (int s = 0; s < count; s++) {
        object session;
        int process;
        if (sessions.GetSession(s, out session) < 0) continue;
        if (((ISessionControl)session).GetProcessId(out process) < 0 || Array.IndexOf(own, process) < 0) continue;
        // one whose device has just gone answers no more: the others are still said
        try {
          IChannelVolume channels = (IChannelVolume)session;
          float volume;
          int muted;
          Check(((ISessionVolume)session).GetMasterVolume(out volume));
          Check(((ISessionVolume)session).GetMute(out muted));
          float[] levels = Levels(channels);
          said.Append('|').Append(found.Count).Append(' ').Append(Text(volume)).Append(' ').Append(muted == 0 ? 0 : 1);
          foreach (float level in levels) said.Append(' ').Append(Text(level));
          found.Add(channels);
        }
        catch (Exception) { }
      }
    }
    return said.ToString();
  }

  // Every channel of one sound to this level, over so many milliseconds.
  static string Set(int index, float target, int milliseconds) {
    if (AtWork()) return "busy";
    IChannelVolume channels = found[index];
    float[] start = Levels(channels);
    int steps = Math.Max(1, milliseconds / 30);
    for (int step = 1; step <= steps; step++) {
      for (int i = 0; i < start.Length; i++) {
        float level = step == steps ? target : start[i] + (target - start[i]) * step / steps;
        Check(channels.SetChannelVolume(i, level, IntPtr.Zero));
      }
      if (step < steps) Thread.Sleep(30);
    }
    return "ok";
  }

  static string Answer(string[] words) {
    if (words[0] == "read") {
      int[] own = new int[words.Length - 1];
      for (int i = 0; i < own.Length; i++) own[i] = int.Parse(words[i + 1], CultureInfo.InvariantCulture);
      return Read(own);
    }
    if (words[0] == "set") {
      return Set(int.Parse(words[1], CultureInfo.InvariantCulture), float.Parse(words[2], CultureInfo.InvariantCulture),
        int.Parse(words[3], CultureInfo.InvariantCulture));
    }
    return "error unknown";
  }

  public static void Serve() {
    string line;
    while ((line = Console.In.ReadLine()) != null) {
      string said;
      try { said = Answer(line.Trim().Split(' ')); }
      catch (Exception e) { said = "error " + e.GetType().Name + " " + Marshal.GetHRForException(e).ToString("x8"); }
      Console.Out.WriteLine(said);
      Console.Out.Flush();
    }
  }
}
`;

/* the source goes beside the command, in the environment: nothing of it has to be quoted. A warning of the compiler
   is an error to Add-Type unless told otherwise */
const COMMAND = [
  "$ErrorActionPreference = 'Stop'",
  "$env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')",
  'Add-Type -IgnoreWarnings -TypeDefinition $env:OPENFILM_SOUND_SOURCE',
  '[OpenFilmSound]::Serve()',
].join('; ');

/** @typedef {{ ask: (line: string) => Promise<string | null>, close: () => void }} Helper */

/**
 * PowerShell with the source above, answering one line for each it is given. An answer is null once it has gone or
 * does not answer: it is then of no more use. It ends by itself when this app does (its input closes).
 * @returns {Helper}
 */
export function openHelper() {
  const shell = win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', COMMAND], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, OPENFILM_SOUND_SOURCE: SOURCE },
  });
  /** @type {Array<(answer: string | null) => void>} */
  const waiting = [];
  let gone = false;
  let text = '';
  const close = () => {
    gone = true;
    child.kill();
    for (const done of waiting.splice(0)) done(null);
  };
  child.once('error', close);
  child.once('exit', close);
  child.stdin.on('error', close);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (piece) => {
    text += piece;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n')) {
      waiting.shift()?.(text.slice(0, end).trim());
      text = text.slice(end + 1);
    }
  });
  return {
    close,
    ask(line) {
      if (gone) return Promise.resolve(null);
      return new Promise((resolve) => {
        /* the first answer waits for PowerShell and the compiler, slow on a busy computer */
        const late = setTimeout(close, 30_000);
        waiting.push((answer) => { clearTimeout(late); resolve(answer); });
        child.stdin.write(`${line}\n`);
      });
    },
  };
}

/**
 * Looks after this app's sound. `heard(id, on)` says that a page is heard, or no longer; `describe()` is the
 * diagnostic report's line, null before the first look.
 * @param {{ processes: () => number[], log?: (line: string) => void, open?: () => Helper, first?: number, every?: number,
 *           rest?: number, retry?: number, rise?: number }} options
 * `processes`: this app's own; `first`: from the first sound to the look at it; `every`: from one look to the next
 * while something is heard; `rest`: how long the helper is kept after the last sound; `retry`: how long it is let be
 * after it failed; `rise`: how long the sound takes to come up (all ms)
 */
export function keepSoundUp({ processes, log = () => {}, open = openHelper, first = 400, every = 5000, rest = 300_000, retry = 600_000, rise = 600 }) {
  /** @type {Set<unknown>} */
  const heardNow = new Set();
  /** @type {Helper | null} */
  let helper = null;
  /** @type {NodeJS.Timeout | undefined} */
  let next;
  /** @type {NodeJS.Timeout | undefined} */
  let resting;
  let looking = false;
  let stopped = false;
  let notBefore = 0;
  /** @type {Session[] | null} */
  let last = null;
  let putBack = '';

  const letGo = () => { helper?.close(); helper = null; };
  let said = '';
  /* no answer: PowerShell or its compiler is not to be had here, let be for a while. An error is said once, and
     asked again next time: a device was taken away between two questions, say */
  const failed = (/** @type {string | null} */ answer) => {
    if (answer === null) { letGo(); notBefore = Date.now() + retry; }
    const why = answer ?? 'no answer';
    if (why !== said) log(`sound: Windows could not be asked for this app's channels (${why})`);
    said = why;
  };

  async function look() {
    if (looking || stopped || Date.now() < notBefore) return;
    const own = processes();
    if (!own.length) return;
    looking = true;
    try {
      const asked = helper ??= open();
      const answer = await asked.ask(`read ${own.join(' ')}`);
      if (stopped) return;
      const sessions = sessionsIn(answer);
      if (!sessions) return failed(answer);
      last = sessions;
      for (const session of sessions) {
        const down = leftDown(session.levels);
        if (!down) continue;
        const done = await asked.ask(`set ${session.index} 1 ${rise}`);
        if (stopped) return;
        /* being turned down on purpose just now: looked at again next time */
        if (done === 'busy') continue;
        if (done !== 'ok') { failed(done); if (done === null) return; continue; }
        session.levels = session.levels.map(() => 1);
        putBack = `${new Date().toISOString()} from -${down} dB`;
        log(`sound: another program had left this app's channels at -${down} dB in Windows, put back to full`);
      }
    } finally { looking = false; }
  }

  const soon = (/** @type {number} */ ms) => {
    clearTimeout(next);
    next = setTimeout(async () => {
      await look();
      if (heardNow.size && !stopped) soon(every);
    }, ms);
    next.unref?.();
  };

  return {
    /** @param {unknown} id @param {boolean} on */
    heard(id, on) {
      if (stopped || on === heardNow.has(id)) return;
      if (!on) {
        heardNow.delete(id);
        if (heardNow.size) return;
        resting = setTimeout(letGo, rest);
        resting.unref?.();
        return;
      }
      heardNow.add(id);
      clearTimeout(resting);
      /* a short sound is looked at too: Windows keeps its session a while after it */
      if (heardNow.size === 1) soon(first);
    },
    describe() {
      if (!last) return null;
      const sounds = last.map(({ volume, muted, levels }) =>
        `${Math.round(volume * 100)}%${muted ? ' muted' : ''}, channels ${levels.map(decibels).join(' / ')}`);
      return `${sounds.join('; ') || 'none open'}${putBack ? ` (put back ${putBack})` : ''}`;
    },
    stop() {
      stopped = true;
      clearTimeout(next);
      clearTimeout(resting);
      letGo();
    },
  };
}
