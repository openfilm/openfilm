"""One trusted Apprentice project, via hython or a newly launched Houdini editor."""
import atexit
import json
import os
from pathlib import Path
import re
import runpy
import time
import uuid

import hou


# Houdini's waitforui loader does not define __file__. Resolve shot.py from
# the connector's launch environment, never the current .hip or project path.
PROJECT = Path(os.environ.pop("OPENFILM_HOUDINI_PROJECT")).resolve(strict=True)
SCRIPT = os.environ.pop("OPENFILM_HOUDINI_SHOT")
INPUT = os.environ.pop("OPENFILM_HOUDINI_INPUT", None)
SESSION = os.environ.pop("OPENFILM_SESSION_DIR", None)
PID = os.getpid()
ENGINE = hou.applicationVersionString()


def publish(file, value):
    temp = file.with_name(uuid.uuid4().hex + ".tmp")
    try:
        with temp.open("x", encoding="utf-8") as stream:
            json.dump(value, stream, ensure_ascii=False, allow_nan=False)
        temp.replace(file)
    finally:
        temp.unlink(missing_ok=True)


def dispatch(request, live):
    action = request["action"]
    metadata = dict(connector="houdini", action=action, job_id=request["job_id"], project=str(PROJECT),
                    source="editor" if live else "batch", pid=PID, engine=ENGINE)
    try:
        if Path(request["project"]).resolve(strict=True) != PROJECT:
            raise ValueError("Unexpected Houdini project.")
        if live:
            if not time.time() < request["deadline"]:
                raise RuntimeError("Expired editor request. Close any modal dialogs and retry.")
            if hou.hipFile.hasUnsavedChanges():
                raise RuntimeError("Save or discard unsaved changes in Houdini first.")
            if action == "close_editor":
                return dict(metadata, closed=True)
            if hou.playbar.isPlaying() or hou.hipFile.isLoadingHipFile():
                raise RuntimeError("Stop playback and wait for the scene to finish loading.")
        if hou.licenseCategory() != hou.licenseCategoryType.Apprentice:
            raise RuntimeError("These shot tools require Houdini Apprentice for personal non-commercial work.")
        if action not in ("create_shot", "edit_shot", "inspect_shot", "render_shot"):
            raise ValueError("Unknown Houdini shot operation.")
        scene = request["scene"]
        if not re.fullmatch(r"[\w -]+\.hipnc", scene) or scene != scene.strip():
            raise ValueError("Expected one .hipnc filename in the project folder.")
        if action == "render_shot" and not (64 <= request["width"] <= 1920 and 64 <= request["height"] <= 1080):
            raise ValueError("Apprentice output is limited to 1920 x 1080.")
        result = runpy.run_path(SCRIPT)["execute"](request, live)
        result.update(metadata)
        result["edition"] = "Apprentice"
        result["nonCommercial"] = True
        return result
    except Exception as error:
        return dict(metadata, error=str(error) or type(error).__name__)


class EditorSession:
    def __init__(self, directory):
        self.directory = directory
        self.ready = directory / "ready.json"
        self.pending = directory / "request.json"
        self.working = directory / "working.json"
        self.lock = PROJECT / "OpenFilmState" / "editor.lock"
        self.launched = False
        self.busy = False
        self.next_poll = 0
        hou.ui.addEventLoopCallback(self.tick)

    def start(self):
        window = hou.qt.mainWindow()
        if not window or not window.isVisible() or hou.hipFile.isLoadingHipFile():
            return
        with self.lock.open("x", encoding="utf-8") as stream:
            json.dump(dict(connector="houdini", pid=PID, project=str(PROJECT)), stream)
        atexit.register(self.release)
        self.launched = True
        publish(self.ready, dict(connector="houdini", project=str(PROJECT), session=self.directory.name[-32:],
                                 pid=PID, launched=True, engine=ENGINE, visible=True,
                                 apprentice=hou.licenseCategory() == hou.licenseCategoryType.Apprentice))

    def release(self):
        if self.launched:
            self.launched = False
            self.ready.unlink(missing_ok=True)
            self.lock.unlink(missing_ok=True)

    def tick(self):
        if self.busy or time.monotonic() < self.next_poll:
            return
        self.next_poll = time.monotonic() + 0.1
        if not self.launched:
            self.start()
            return
        if not self.pending.is_file():
            return
        try:
            self.pending.rename(self.working)
        except FileNotFoundError:
            return  # Withdrawn by the caller.
        self.busy = True
        try:
            request = json.loads(self.working.read_text(encoding="utf-8"))
            job_id = request["job_id"]
            if not re.fullmatch(r"[0-9a-f]{32}", job_id):
                return
            report = dispatch(request, True)
            publish(self.directory / (job_id + ".json"), report)
        finally:
            self.working.unlink(missing_ok=True)
            self.busy = False
        if report.get("closed") and request["action"] == "close_editor" and not hou.hipFile.hasUnsavedChanges():
            hou.ui.removeEventLoopCallback(self.tick)
            self.release()
            hou.exit(exit_code=0, suppress_save_prompt=False)


if hou.isUIAvailable() and SESSION and re.fullmatch(r"openfilm-studio-[a-f0-9]{32}", Path(SESSION).name):
    _editor = EditorSession(Path(SESSION))
elif not hou.isUIAvailable() and INPUT:
    _input = json.loads(Path(INPUT).read_text(encoding="utf-8"))
    publish(Path(os.environ.pop("OPENFILM_REPORT")), dispatch(_input, False))
else:
    raise RuntimeError("Start a new session with OpenFilm or run a batch shot operation.")
