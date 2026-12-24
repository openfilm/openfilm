// Launched by bench-six-hdr via Playwright. No user profile, project paths
// or public debugging ports. Exercise the production isolated subframe.
import { app, BrowserWindow, ipcMain, sharedTexture } from "electron";
import { fileURLToPath } from "node:url";
import { registerHevcBridge } from "../src/hevc-bridge.mjs";
import { createNativePreview } from "../src/hevc-native.mjs";
import { engineSwitches, engineFeatures } from "openfilm/engine";
const origin = process.env.OPENFILM_BENCH_SITE;
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin))
  throw Error("Local benchmark only");
// A 3840-pixel capture must include all 3840 film CSS pixels even on a
// Windows desktop configured at 125% or 150% scaling.
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
for (const [name, value] of engineSwitches())
  app.commandLine.appendSwitch(name, value);
if (engineFeatures().length)
  app.commandLine.appendSwitch("enable-features", engineFeatures().join(","));
app
  .whenReady()
  .then(() => {
    const options = {
      show: false,
      frame: false,
      opacity: 0,
      focusable: false,
      skipTaskbar: true,
      width: 3840,
      height: 2160,
      useContentSize: true,
      enableLargerThanScreen: true,
      webPreferences: {
        preload: fileURLToPath(new URL("../src/preload.cjs", import.meta.url)),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: true,
        autoplayPolicy: "no-user-gesture-required",
        backgroundThrottling: false,
      },
    };
    let win;
    const cleanup =
      process.env.OPENFILM_BENCH_NATIVE === "1"
        ? registerHevcBridge({
            ipcMain,
            sharedTexture,
            authorize: (event) =>
              event.sender === win?.webContents ? origin + "/" : null,
            createNativePreview: (opts) => {
              const engine = createNativePreview(opts);
              return {
                close: engine.close,
                warm: engine.warm,
                retire: engine.retire,
                request: async (...args) => {
                  try {
                    return await engine.request(...args);
                  } catch (e) {
                    console.error(e.stack);
                    throw e;
                  }
                },
              };
            },
          })
        : (() => {
            ipcMain.handle("desktop:hevc-preview", () => false);
            return () => ipcMain.removeHandler("desktop:hevc-preview");
          })();
    app.on("will-quit", cleanup);
    app.on("window-all-closed", () => app.quit());
    function open() {
      win = new BrowserWindow(options);
      win.showInactive();
      void win.loadURL("about:blank");
    }
    setTimeout(() => app.quit(), 240000).unref();
    if (process.env.OPENFILM_BENCH_SOAK === "1") {
      // Working sets for this Electron instance only. These exclude
      // the native helper and do not measure graphics memory.
      setInterval(() => {
        const row = {
          ms: Math.round(process.uptime() * 1000),
          externalBytes: process.memoryUsage().external,
        };
        for (const { type, memory } of app.getAppMetrics()) {
          const key = type === "Tab" ? "rendererKiB" : type === "GPU" ? "gpuProcessKiB" :
            type === "Browser" ? "browserKiB" : "otherKiB";
          row[key] = (row[key] ?? 0) + memory.workingSetSize;
        }
        console.error("OF_MEMORY " + JSON.stringify(row));
      }, 2000).unref();
    }
    open();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
