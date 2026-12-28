"""Start the pinned Blender Lab server with OpenFilm's stdio compatibility fixes."""
import sys
from pathlib import Path

from blmcp import main
from blmcp.tools import get_python_api_docs
from blmcp.tools_helpers import connection

if sys.platform == "win32":
    import subprocess
    from functools import partial
    from types import SimpleNamespace

    from blmcp.tools_helpers import blender_cli

    # The MCP reader has a pending read on stdin. Inheriting that pipe can block
    # Blender at startup until the 120s CLI timeout. Only change this helper's
    # subprocess reference, leaving the server's own stdin and subprocess intact.
    blender_cli.subprocess = SimpleNamespace(
        run=partial(subprocess.run, stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW,
                    encoding="utf-8", errors="replace"),
        TimeoutExpired=subprocess.TimeoutExpired,
    )

_send = connection.send_code
_find = get_python_api_docs.find_definition_in_doctree


def checked_send(code, strict_json):
    reply = _send(code, strict_json=strict_json)
    # FastMCP marks exceptions as tool failures. The socket can report a
    # successful execution of a built-in tool which itself found an error.
    # Free-form Python (strict_json=False) owns its result, including "status".
    if reply.get("status") == "error":
        raise RuntimeError(reply.get("message") or "Blender could not execute the request")
    result = reply.get("result")
    if strict_json and isinstance(result, dict) and result.get("status") == "error":
        raise RuntimeError(result.get("message") or "Blender tool failed")
    return reply


def find_definition(tree, name):
    # The server strips the entire filename from the query. For a file like
    # bpy.types.Scene.rst the tree still nests frame_current under Scene.
    match = _find(tree, name)
    stem = Path(tree.get("source", "")).stem
    if match is None and stem.startswith("bpy.types."):
        return _find(tree, stem.rsplit(".", 1)[-1] + "." + name)
    return match


if __name__ == "__main__":
    # main imports and registers the tools, which bind send_code on import.
    connection.send_code = checked_send
    get_python_api_docs.find_definition_in_doctree = find_definition

    # In the pinned Lab tool the GUI starts an asynchronous render, then
    # immediately restores the full scene resolution. Use its synchronous
    # path for the 320px thumbnail so the scoped overrides remain in force
    # until the image is written. Leave normal viewport renders asynchronous.
    from blmcp.tools import render_thumbnail_to_path as thumbnail

    thumbnail._TOOL_CALL = thumbnail._TOOL_CALL.replace(
        "use_deferred = not bpy.app.background", "use_deferred = False", 1
    )
    sys.exit(main())
