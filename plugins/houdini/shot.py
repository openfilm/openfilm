"""Author and render native Apprentice shots. The external API numbers frames from zero."""
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
from fractions import Fraction
from pathlib import Path

import hou


SHAPES = {"cube": "box", "sphere": "sphere", "cylinder": "tube", "plane": "grid"}
LIGHTS = {"point_light": "point", "directional_light": "distant"}
CHANNELS = {"location": "t", "rotation": "r", "scale": "s"}
SWITCH = "/obj/OpenFilmSwitcher"
RENDER = "/out/OpenFilmRender"


def check(ok, message):
    if not ok:
        raise ValueError(message)


def linear(color):
    return tuple(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in
                 (value / 255 for value in color))


def rgb(color):
    return [round(255 * max(0, min(1, 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055)))
            for c in color]


def actor_type(node):
    kind = node.type().nameComponents()[2]
    if kind == "cam":
        return "camera"
    if kind == "hlight":
        return next((k for k, v in LIGHTS.items() if v == node.parm("light_type").evalAsString()), None)
    if kind == "geo" and node.node("Shape") and node.node("Color"):
        return next((k for k, v in SHAPES.items() if v == node.node("Shape").type().name()), None)
    return None


def make_actor(spec):
    kind, name = spec["kind"], spec["name"]
    obj = hou.node("/obj")
    node = obj.createNode("cam" if kind == "camera" else "hlight" if kind in LIGHTS else "geo")
    node.setName(name if re.fullmatch(r"[a-zA-Z_][a-zA-Z_0-9]*", name) else "Actor", unique_name=True)
    node.setUserData("openfilm_actor", name)
    if name != node.name():
        node.setComment(name)
        node.setGenericFlag(hou.nodeFlag.DisplayComment, True)
    if kind == "camera":
        node.setParms({"focal": 35, "aperture": 36, "near": 0.05, "resx": 1920, "resy": 1080})
    elif kind in LIGHTS:
        node.parm("light_type").set(LIGHTS[kind])
    else:
        shape = node.createNode(SHAPES[kind], "Shape")
        if kind == "sphere":
            shape.setParms({"type": "polymesh", "rows": 48, "cols": 96, "scale": 0.5})
        elif kind == "cylinder":
            shape.setParms({"type": "poly", "cap": 1, "cols": 96, "height": 2, "radscale": 0.5})
        normal = shape.createOutputNode("normal", "Normals")
        color = normal.createOutputNode("color", "Color")
        color.setDisplayFlag(True)
        color.setRenderFlag(True)
        node.layoutChildren()
    return node


def key(frame, value, expression="linear()"):
    result = hou.Keyframe()
    result.setFrame(frame + 1)
    result.setValue(value)
    result.setExpression(expression, hou.exprLanguage.Hscript)
    return result


def transform_keys(parms):
    # Houdini exposes the default camera scale lock(1) as a key at frame 1.
    # It is not a motion curve and must survive edits to other channels.
    return [k for p in parms if p.rawValue() != "lock(1)" for k in p.keyframes()]


def place(node, spec):
    # Native object channels remain editable in the Animation Editor.
    keys = spec.get("keys", [])
    for field, channel in CHANNELS.items():
        parms = node.parmTuple(channel)
        animated = any(field in pose for pose in keys)
        if field not in spec and not animated and ("keys" not in spec or not transform_keys(parms)):
            continue
        base = spec.get(field, parms.evalAtFrame(1))
        if "keys" in spec:
            for parm in parms:
                parm.deleteAllKeyframes()
        parms.set(base)
        if animated:
            for i, parm in enumerate(parms):
                parm.setKeyframes([key(p["frame"], p.get(field, base)[i]) for p in keys])
    if "color" in spec:
        target = node.parmTuple("light_color") if spec["kind"] in LIGHTS else node.node("Color").parmTuple("color")
        target.set(linear(spec["color"]))
    if "intensity" in spec:
        node.parm("light_intensity").set(spec["intensity"])
    if "focal_length" in spec:
        node.parm("focal").set(spec["focal_length"])


def replace_cuts(switch, actors, cuts):
    for index in reversed(range(len(switch.inputs()))):
        switch.setInput(index, None)
    indices = {}
    for cut in cuts:
        name = cut["camera"]
        if name not in indices:
            indices[name] = len(indices)
            switch.setInput(indices[name], actors[name])
    parm = switch.parm("camswitch")
    parm.deleteAllKeyframes()
    parm.setKeyframes([key(c["frame"], indices[c["camera"]], "constant()") for c in cuts])


def pose_at(node, frame):
    return {field: list(node.parmTuple(channel).evalAtFrame(frame)) for field, channel in CHANNELS.items()}


def report(actors, switch):
    rate = Fraction(hou.fps()).limit_denominator(10000)
    fps = {"numerator": rate.numerator, "denominator": rate.denominator}
    first, end = hou.playbar.frameRange()
    check(first == 1 and 1 <= end <= 1000000 and end == int(end), "Expected a shot starting at Houdini frame 1.")
    frames = int(end)
    states, bindings, cuts = [], [], []
    for name, node in sorted(actors.items()):
        kind = actor_type(node)
        check(kind, "Unrecognized OpenFilm object " + name)
        state = dict(name=name, kind=kind, type=node.type().name(), path=node.path(), **pose_at(node, 1))
        if kind == "camera":
            state["focal_length"] = node.evalParm("focal")
        elif kind in LIGHTS:
            state.update(intensity=node.evalParm("light_intensity"), color=rgb(node.parmTuple("light_color").eval()))
        else:
            state["color"] = rgb(node.node("Color").parmTuple("color").eval())
        states.append(state)
        times = sorted({k.frame() for ch in CHANNELS.values() for k in transform_keys(node.parmTuple(ch))})
        if times:
            keys = [dict(frame=round(t) - 1, **pose_at(node, t)) for t in times]
            bindings.append(dict(name=node.path(), actor=name, key_count=len(keys), keys=keys))
    cameras = switch.inputs()
    for k in switch.parm("camswitch").keyframes():
        frame = round(k.frame()) - 1
        index = switch.parm("camswitch").evalAtFrame(k.frame())
        check(k.expression() == "constant()" and 0 <= index < len(cameras) and cameras[index] and
              0 <= frame < frames and (not cuts or frame > cuts[-1]["start_frame"]), "Invalid switcher key.")
        camera = cameras[index]
        label = camera.userData("openfilm_actor")
        check(actors.get(label) == camera and actor_type(camera) == "camera", "Unknown camera on the switcher.")
        if cuts:
            cuts[-1]["end_frame_exclusive"] = frame
        cuts.append(dict(camera_name=label, start_frame=frame, end_frame_exclusive=frames, active=True))
    check(cuts and cuts[0]["start_frame"] == 0, "Missing camera at the first frame.")
    result = dict(timeline=switch.path(), fps=fps, frame_rate=fps, frames=frames, start_frame=0,
                  end_frame_exclusive=frames, actors=states, bindings=bindings, cuts=cuts, warnings=[])
    while len(json.dumps(result)) > 3 * 1024 * 1024:
        check(any(len(b["keys"]) > 2 for b in bindings), "Shot report is too large.")
        result["warnings"] = ["Large animation sampled. key_count gives the original count."]
        for b in bindings:
            b["keys"] = b["keys"][:-1:2] + b["keys"][-1:]
    return result


def validate(request, frames, actors):
    check(1 <= frames <= 1000000, "Invalid frame range.")
    kinds = {name: actor_type(node) for name, node in actors.items()}
    names = {name.casefold() for name in actors}
    changes = set()
    for spec in request.get("actors", []):
        kind, name = spec["kind"], spec["name"]
        check(kind in SHAPES or kind in LIGHTS or kind == "camera", "Unsupported actor " + kind)
        check(name.casefold() not in changes and (name in actors or name.casefold() not in names),
              "Duplicate actor " + name)
        check(kinds.get(name, kind) == kind, "Actor kind mismatch for " + name)
        kinds[name] = kind
        changes.add(name.casefold())
        last = -1
        for k in spec.get("keys", []):
            check(last < k["frame"] < frames, "Invalid key frame on " + name)
            last = k["frame"]
    for name, node in actors.items():
        patch = next((a for a in request.get("actors", []) if a["name"] == name), {})
        if "keys" not in patch:
            for field, channel in CHANNELS.items():
                keys = transform_keys(node.parmTuple(channel))
                check(not keys or field not in patch, "Supply replacement keys to move animated " + field + " on " + name)
                check(all(k.frame() <= frames + 1e-5 for k in keys), "Supply replacement keys before shortening " + name)
    if "cuts" in request or request["action"] == "create_shot":
        check(request.get("cuts") and request["cuts"][0]["frame"] == 0, "Cuts must begin at zero.")
        last = -1
        for cut in request["cuts"]:
            check(last < cut["frame"] < frames and kinds.get(cut["camera"]) == "camera",
                  "Invalid cut or unknown camera " + cut["camera"])
            last = cut["frame"]


def author(request, file, actors, switch, live):
    create = switch is None
    frames = request.get("frames", 48 if create else int(hou.playbar.frameRange()[1]))
    validate(request, frames, actors)
    if create:
        fps = request.get("fps", {"numerator": 24, "denominator": 1})
        rate = fps["numerator"] / fps["denominator"]
        check(1 <= rate <= 240, "Invalid frame rate.")
        hou.hipFile.clear(suppress_save_prompt=True)
        hou.setFps(rate)
        switch = hou.node("/obj").createNode("switcher", "OpenFilmSwitcher")
        switch.setUserData("openfilm_shot", "1")
        driver = hou.node("/out").createNode("flipbook", "OpenFilmRender")
        driver.setParms({"camera": switch.path(), "useraytrace": 0, "trange": 1})
    if create or "frames" in request:
        hou.playbar.setFrameRange(1, frames)
        hou.playbar.setPlaybackRange(1, frames)
    if create:
        hou.setFrame(1)
    for spec in request.get("actors", []):
        name = spec["name"]
        if name not in actors:
            actors[name] = make_actor(spec)
            if not create:
                actors[name].moveToGoodPosition()
        place(actors[name], spec)
    if "cuts" in request:
        replace_cuts(switch, actors, request["cuts"])
    if create:
        hou.node("/obj").layoutChildren()
        if live:
            viewer = hou.ui.paneTabOfType(hou.paneTabType.SceneViewer)
            if viewer:
                viewport = viewer.curViewport()
                viewport.lockCameraToView(False)
                viewport.setCamera(switch)
    result = report(actors, switch)
    if create:
        check(not file.exists(), "Scene already exists.")
    hou.hipFile.save(file_name=file.as_posix(), save_to_recent_files=False)
    check(file.is_file() and file.stat().st_size, "Houdini did not save the shot.")
    return result


def render(request, result):
    folder = Path(request["output_dir"])
    width, height = request["width"], request["height"]
    check(folder.is_absolute() and folder.is_dir() and not any(folder.iterdir()) and
          not re.search(r"[$\x60]", str(folder)), "Expected an empty local PNG folder without expressions.")
    check(64 <= width <= 1920 and 64 <= height <= 1080, "Unsupported Apprentice resolution.")
    driver = hou.node(RENDER)
    check(driver and driver.type().name() in ("flipbook", "opengl") and driver.evalParm("camera") == SWITCH,
          "Expected the OpenFilm viewport renderer and camera switcher.")
    driver.setParms({"tres": 1, "res1": width, "res2": height})
    # Keep the native output, including the Apprentice watermark. Only the
    # frame number in the filename is translated from Houdini's one-based range.
    pattern = folder.as_posix() + "/frame_\x60padzero(4,$F-1)\x60.png"
    driver.render(frame_range=(1, result["frames"], 1), output_file=pattern, ignore_inputs=True)
    for i in range(result["frames"]):
        with (folder / f"frame_{i:04d}.png").open("rb") as stream:
            header = stream.read(24)
        check(header[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", header[16:24]) == (width, height),
              "Unexpected image dimensions at frame " + str(i))
    result.update(width=width, height=height, renderer=driver.type().name(), renderer_pid=os.getpid())


def render_worker(request, expected):
    # In 22.0.508 a second Vulkan render at a different size can terminate
    # the host process. Keep both GPU state and overrides out of the editor.
    deadline = min(request.get("deadline", time.time() + 215), time.time() + 215)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("OPENFILM_")}
    hython = Path(hou.getenv("HFS")) / "bin" / "hython.exe"
    check(hython.is_file(), "Cannot locate this Houdini installation's hython.exe.")
    with tempfile.TemporaryDirectory(prefix="openfilm-houdini-") as temp:
        task = Path(temp) / "render.json"
        task.write_text(json.dumps(request), encoding="utf-8")
        command = [str(hython), str(Path(__file__).resolve()), "--render", str(task)]
        with hou.InterruptableOperation("Rendering OpenFilm shot", open_interrupt_dialog=True) as progress:
            with subprocess.Popen(command, env=env, cwd=request["project"], stdin=subprocess.DEVNULL,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                  creationflags=subprocess.CREATE_NO_WINDOW) as child:
                try:
                    while child.poll() is None:
                        check(time.time() < deadline, "Houdini render timed out.")
                        try:
                            child.wait(timeout=0.3)
                        except subprocess.TimeoutExpired:
                            count = sum(1 for _ in Path(request["output_dir"]).glob("frame_*.png"))
                            progress.updateProgress(min(0.99, count / expected["frames"]))
                finally:
                    if child.poll() is None:
                        child.kill()
                check(child.returncode == 0, "Rendering failed. Check the Apprentice license, GPU and saved scene.")
        result = json.loads((Path(temp) / "result.json").read_text(encoding="utf-8"))
        check(result["renderer_pid"] == child.pid and all(result[k] == expected[k] for k in
              ("frames", "fps", "cuts", "actors", "bindings")),
              "The saved scene differs from the active Houdini shot. Save changes and retry.")
        return result


def execute(request, live):
    project, name = Path(request["project"]), request["scene"]
    check(project.is_absolute() and project.is_dir() and Path(name).name == name and
          name.endswith(".hipnc"), "Expected a local project and an Apprentice scene filename.")
    file = project / name
    action = request["action"]
    check(action in ("create_shot", "edit_shot", "inspect_shot", "render_shot"), "Unsupported shot operation.")
    check(not live or not hou.hipFile.hasUnsavedChanges(), "Save or discard unsaved Houdini changes first.")
    actors, switch = {}, None
    if action == "create_shot":
        check(not os.path.lexists(file), "Scene already exists.")
    else:
        check(file.is_file() and not file.is_symlink(), "Missing Houdini scene.")
        if not live or Path(hou.hipFile.path()) != file:
            hou.hipFile.load(file.as_posix(), suppress_save_prompt=True)
        switch = hou.node(SWITCH)
        check(switch and switch.type().name() == "switcher" and switch.userData("openfilm_shot") == "1",
              "Not an OpenFilm Houdini shot.")
        for node in hou.node("/obj").children():
            label = node.userData("openfilm_actor")
            if label:
                check(label not in actors, "Duplicate actor " + label)
                actors[label] = node
        result = report(actors, switch)
    if action in ("create_shot", "edit_shot"):
        with hou.undos.group("OpenFilm shot"):
            result = author(request, file, actors, switch, live)
    elif action == "render_shot":
        if live:
            result = render_worker(request, result)
        else:
            render(request, result)
    result.update(connector="houdini", action=action, project=str(project), scene=name,
                  houdiniVersion=hou.applicationVersionString())
    return result


if __name__ == "__main__":
    check(len(sys.argv) == 3 and sys.argv[1] == "--render" and not hou.isUIAvailable(),
          "Launch the OpenFilm renderer through its Houdini connector.")
    check(hou.licenseCategory() == hou.licenseCategoryType.Apprentice, "Expected Houdini Apprentice.")
    task = Path(sys.argv[2])
    request = json.loads(task.read_text(encoding="utf-8"))
    check(request["action"] == "render_shot", "Expected a render request.")
    result = execute(request, False)
    with (task.parent / "result.json").open("x", encoding="utf-8") as stream:
        json.dump(result, stream, allow_nan=False)
