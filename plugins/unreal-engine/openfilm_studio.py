"""OpenFilm shot commands for an Unreal commandlet or an explicitly opened local editor session."""
import json
import os
import re
import runpy
import tempfile
import time
import traceback
import uuid
from pathlib import Path

import unreal


HERE = Path(__file__).resolve().parent
PROJECT = Path(unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path())).resolve()
SESSION = os.environ.pop("OPENFILM_SESSION_DIR", None)
INPUT = os.environ.pop("OPENFILM_UE_INPUT", None)
ACTIONS = ("create_shot", "edit_shot", "inspect_shot", "render_shot", "close_editor")


def publish(path, payload):
    part = path.with_name(uuid.uuid4().hex + ".tmp")
    with part.open("x", encoding="utf-8") as stream:
        json.dump(payload, stream, ensure_ascii=False, allow_nan=False)
    os.replace(part, path)


def dispatch(request, live, finish):
    action = request["action"]
    if action not in ACTIONS or Path(request["project"]).resolve() != PROJECT:
        raise ValueError("Unexpected operation or Unreal project.")
    request["live"] = live
    if action == "close_editor":
        if not live:
            raise ValueError("No editor session.")
        utils = unreal.EditorLoadingAndSavingUtils
        if utils.get_dirty_map_packages() or utils.get_dirty_content_packages():
            raise ValueError("Save or discard your unsaved changes in Unreal before closing.")
        finish({"closed": True})
        return
    for field in ("map", "sequence"):
        if not re.fullmatch(r"/Game/(?:[\w-]+/)*[\w-]+", request[field]):
            raise ValueError("Invalid Unreal package path.")
    if action == "render_shot":
        render = runpy.run_path(str(HERE / "render.py"))
        render["start"](request, finish)
    else:
        author = runpy.run_path(str(HERE / "author.py"))
        finish(author["apply"](request))


def response(task, data, live):
    return dict(data, connector="unreal-engine", project=str(PROJECT), action=task["action"],
                job_id=task["job_id"], source="editor" if live else "batch", pid=os.getpid())


def batch():
    request = json.loads(Path(INPUT).read_text(encoding="utf-8"))
    output = Path(os.environ.pop("OPENFILM_REPORT"))
    rendering = request["action"] == "render_shot"

    def finish(result):
        try:
            publish(output, response(request, result, False))
        finally:
            if rendering:
                unreal.EditorPythonScripting.set_keep_python_script_alive(False)

    if rendering:
        unreal.EditorPythonScripting.set_keep_python_script_alive(True)
    try:
        dispatch(request, False, finish)
    except Exception as exc:
        unreal.log_warning(traceback.format_exc())
        finish({"error": str(exc) or type(exc).__name__})


class EditorSession:
    """One local project, one pending request, no listening network port or arbitrary Python command."""

    def __init__(self):
        if SESSION:
            self.directory = Path(SESSION)
            unreal.EditorPythonScripting.set_keep_python_script_alive(True)
        else:
            directory = Path(os.environ.get("TEMP") or tempfile.gettempdir())
            self.directory = directory / ("openfilm-studio-" + uuid.uuid4().hex)
            self.directory.mkdir()
        self.pending = self.directory / "request.json"
        self.working = self.directory / "working.json"
        self.next_poll = 0
        self.busy = False
        self.handle = unreal.register_slate_post_tick_callback(self.tick)
        token = self.directory.name[-32:]
        publish(self.directory / "ready.json", {"project": str(PROJECT), "pid": os.getpid(),
                "session": token, "launched": bool(SESSION), "engine_version": unreal.SystemLibrary.get_engine_version()})
        unreal.log("OpenFilm editor session: " + token)

    def tick(self, delta):
        if self.busy or time.monotonic() < self.next_poll:
            return
        self.next_poll = time.monotonic() + 0.15
        if not self.pending.is_file():
            return
        self.busy = True
        try:
            self.pending.rename(self.working)
            request = json.loads(self.working.read_text(encoding="utf-8"))
            if not re.fullmatch("[0-9a-f]{32}", request["job_id"]):
                raise ValueError("Invalid job id.")
        except Exception:
            self.busy = False
            self.working.unlink(missing_ok=True)
            unreal.log_warning(traceback.format_exc())
            return

        def finish(result):
            closing = result.get("closed") is True
            try:
                if closing:
                    unreal.unregister_slate_post_tick_callback(self.handle)
                    (self.directory / "ready.json").unlink(missing_ok=True)
                self.working.unlink(missing_ok=True)
                publish(self.directory / (request["job_id"] + ".json"), response(request, result, True))
            finally:
                self.busy = False
                if closing and SESSION:
                    unreal.EditorPythonScripting.set_keep_python_script_alive(False)

        try:
            if time.time() > request["deadline"]:
                raise ValueError("Expired editor request. Retry after closing modal dialogs.")
            if unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_game_world():
                raise ValueError("Stop Play in Editor before modifying or rendering a shot.")
            dispatch(request, True, finish)
        except Exception as exc:
            unreal.log_warning(traceback.format_exc())
            finish({"error": str(exc) or type(exc).__name__})


if INPUT:
    batch()
else:
    _session = EditorSession()
