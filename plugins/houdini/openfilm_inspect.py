"""Inspect an open Houdini session or a trusted file in a fresh hython process."""
import json
import os
import tempfile

import hou


# Keep File Cache's constructed paths as separate raw parameters. Evaluating a
# filename or following its references could execute expressions or cook a node.
CACHE_PARMS = {
    "file": ("file",),
    "filecache": ("file", "basedir", "basename", "filetype", "version"),
    "geometry": ("sopoutput",),
    "rop_geometry": ("sopoutput",),
    "dop": ("dopoutput",),
    "dopio": ("file", "sopoutput"),
    "rbdio": ("file", "sopoutput"),
    "alembic": ("fileName", "filename"),
    "rop_alembic": ("filename",),
    "usd_rop": ("lopoutput",),
    "rop_usd": ("lopoutput",),
}


def inspect_scene(warnings):
    children = hou.node("/").allSubChildren(
        recurse_in_locked_nodes=False, sync_delayed_definition=False
    )
    nodes, templates = [], []
    truncated = False
    for node in children:
        kind = node.type()
        path = node.path()
        if len(nodes) < 1000:
            nodes.append({"path": path, "type": kind.name(), "category": kind.category().name()})
        else:
            truncated = True
        for name in CACHE_PARMS.get(kind.nameComponents()[2], ()):
            parm = node.parm(name)
            if parm is None:
                continue
            value = parm.rawValue()
            if not value:
                continue
            if len(templates) >= 256 or len(value) > 2048:
                truncated = True
                continue
            templates.append({"node": path, "parameter": name, "template": value})
    return {
        "connector": "houdini",
        "source": hou.hipFile.path(),
        "mode": "gui" if hou.isUIAvailable() else "hython",
        "houdiniVersion": hou.applicationVersionString(),
        "fps": hou.fps(),
        "frame": hou.frame(),
        "frameRange": list(hou.playbar.frameRange()),
        "playbackRange": list(hou.playbar.playbackRange()),
        "nodeCount": len(children),
        "nodes": nodes,
        "cacheTemplates": templates,
        "truncated": truncated,
        "warnings": warnings,
    }


def main():
    warnings = []
    output = None
    if not hou.isUIAvailable():
        source = os.environ.get("OPENFILM_HOUDINI_SCENE")
        output = os.environ.get("OPENFILM_REPORT")
        if not source or not output or not os.path.isabs(source) or not os.path.isabs(output):
            raise ValueError("Run inspect_scene through OpenFilm or run this script in Houdini's Python Shell.")
        if os.path.splitext(source)[1].lower() not in (".hip", ".hipnc", ".hiplc"):
            raise ValueError("Expected a Houdini scene.")
        hou.setUpdateMode(hou.updateMode.Manual)
        try:
            hou.hipFile.load(source, ignore_load_warnings=False)
        except hou.LoadWarning as warning:
            # The scene loaded, but unresolved assets can make the result incomplete.
            warnings.append(str(warning)[:2000])

    # In a GUI always inspect the current scene, including unsaved edits. Never
    # replace it, alter the update mode or reuse an output path from the shell.
    report = inspect_scene(warnings)
    if output:
        stream = open(output, "x", encoding="utf-8")
    else:
        stream = tempfile.NamedTemporaryFile(
            mode="w", prefix="openfilm-houdini-", suffix=".json", encoding="utf-8", delete=False
        )
    with stream:
        json.dump(report, stream, ensure_ascii=False, allow_nan=False)
    if not output:
        print("OpenFilm Houdini report:", stream.name)


if __name__ == "__main__":
    main()
