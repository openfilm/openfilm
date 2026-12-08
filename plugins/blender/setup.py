# Blender Lab's MCP add-on, made ready by OpenFilm's Connect (plugin.json `local.setup`), from Blender Lab's own
# extensions repository, as its instructions say (https://www.blender.org/lab/mcp-server/): the repository added
# if Blender does not have it, the add-on installed and enabled if it is not, and Blender's "Allow Online Access"
# turned on (Blender starts the add-on's server, on this computer alone, only where it may), then the preferences
# saved. Doing it twice changes nothing. Run as
#   blender --background --online-mode --python setup.py
# It says what it did; it exits 1 saying why when it could not.
import sys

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
prefs.system.use_online_access = True

enabled = "bl_ext.{:s}.{:s}".format(repo.module, PACKAGE)
if enabled not in prefs.addons:
    try:
        bpy.ops.extensions.repo_sync_all()
        bpy.ops.extensions.package_mark_set(repo_index=index, pkg_id=PACKAGE)
        bpy.ops.extensions.package_install_marked(enable_on_install=True)
    except Exception as ex:
        fail("Blender could not install the MCP add-on from Blender Lab ({!s})".format(ex))
    if enabled not in prefs.addons:
        fail("Blender installed nothing from Blender Lab: is this computer online?")
    print("OPENFILM-SETUP installed and enabled the MCP add-on")
else:
    print("OPENFILM-SETUP the MCP add-on was already enabled")

if "FINISHED" not in bpy.ops.wm.save_userpref():
    fail("Blender could not save its preferences")
print("OPENFILM-SETUP done")
