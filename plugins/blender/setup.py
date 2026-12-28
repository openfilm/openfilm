# Blender Lab's MCP add-on, made ready by OpenFilm's Connect (plugin.json `local.setup`), from Blender Lab's own
# extensions repository, as its instructions say (https://www.blender.org/lab/mcp-server/): the repository added
# if Blender does not have it, the add-on installed and enabled if it is not, and Blender's "Allow Online Access"
# turned on (Blender starts the add-on's server, on this computer alone, only where it may), then the preferences
# saved. Doing it twice changes nothing. Run as
#   blender --background --online-mode --python-exit-code 1 --python setup.py
# It says what it did; it exits 1 saying why when it could not.
import sys
from pathlib import Path

import addon_utils
import bpy

LAB = "https://lab.blender.org/"
PACKAGE = "mcp"


def fail(why):
    print("OPENFILM-SETUP failed: " + why)
    sys.exit(1)


prefs = bpy.context.preferences
repos = prefs.extensions.repos
same = lambda url: (url or "").rstrip("/") == LAB.rstrip("/")
index = next((i for i, r in enumerate(repos) if r.use_remote_url and same(r.remote_url)), -1)
if index < 0:
    taken = {r.module for r in repos}
    module = next(m for m in ("blender_lab", "blender_lab_mcp", "openfilm_blender_lab") if m not in taken)
    repos.new(name="Blender Lab", module=module, remote_url=LAB)
    index = len(repos) - 1
    print("OPENFILM-SETUP added the Blender Lab repository")
repo = repos[index]
repo.enabled = True
if not prefs.system.use_online_access:
    prefs.system.use_online_access = True

name = "bl_ext.{:s}.{:s}".format(repo.module, PACKAGE)


def enable_installed():
    # A repair can restore the files without loading the add-on if it was still listed in preferences.
    if addon_utils.check(name) != (True, True) and Path(repo.directory, PACKAGE, "__init__.py").is_file():
        addon_utils.enable(name, default_set=True)
    return addon_utils.check(name) == (True, True)


if addon_utils.check(name) == (True, True):
    print("OPENFILM-SETUP the MCP add-on was already enabled")
elif enable_installed():
    print("OPENFILM-SETUP enabled the installed MCP add-on")
else:
    # Blender numbers only active repositories, so an index in preferences can point elsewhere.
    try:
        bpy.ops.extensions.repo_sync(repo_directory=repo.directory)
        bpy.ops.extensions.package_install(repo_directory=repo.directory, pkg_id=PACKAGE, enable_on_install=True)
    except Exception as ex:
        fail("Blender could not install the MCP add-on from Blender Lab ({!s})".format(ex))
    if not enable_installed():
        fail("Blender could not load the MCP add-on from Blender Lab.")
    print("OPENFILM-SETUP installed and enabled the MCP add-on")

if "FINISHED" not in bpy.ops.wm.save_userpref():
    fail("Blender could not save its preferences")
print("OPENFILM-SETUP done")
