@tool
extends EditorPlugin

const Bridge = preload("res://addons/openfilm/batch.gd")
var directory := ""
var marker := ""
var next_poll := 0
var busy := false

func _enter_tree() -> void:
	set_process(false)
	# A manually opened copy has a lock but never accepts OpenFilm commands.
	marker = ProjectSettings.globalize_path("res://.godot/openfilm-%d.lock" % OS.get_process_id())
	if not Bridge.publish(marker, {"pid": OS.get_process_id(), "project": Bridge.project_path()}):
		return
	directory = OS.get_environment("OPENFILM_SESSION_DIR").replace("\\", "/")
	OS.unset_environment("OPENFILM_SESSION_DIR")
	if not directory.get_file().begins_with("openfilm-studio-") or not DirAccess.dir_exists_absolute(directory):
		directory = ""
		return
	call_deferred("_ready_session")

func _ready_session() -> void:
	while EditorInterface.get_resource_filesystem().is_scanning() or not get_tree().root.visible:
		await get_tree().process_frame
	var token := directory.right(32)
	if token.length() == 32 and token.is_valid_hex_number(false):
		set_process(Bridge.publish(directory.path_join("ready.json"), {
			"connector": "godot", "project": Bridge.project_path(), "pid": OS.get_process_id(),
			"session": token, "launched": true, "visible": true, "editorVersion": Engine.get_version_info().string,
		}))

func _exit_tree() -> void:
	if not directory.is_empty():
		DirAccess.remove_absolute(directory.path_join("ready.json"))
	if not marker.is_empty():
		DirAccess.remove_absolute(marker)

func _guard() -> String:
	if EditorInterface.is_playing_scene():
		return "Stop the running Godot project before continuing."
	if not EditorInterface.get_unsaved_scenes().is_empty() or not EditorInterface.get_script_editor().get_unsaved_files().is_empty():
		return "Save or discard unsaved Godot scenes and scripts before continuing."
	return ""

func _dispatch(request: Dictionary) -> Dictionary:
	var error := Bridge.validate(request, true)
	if error.is_empty():
		error = _guard()
	if not error.is_empty():
		return {"error": error}
	if request.action == "close_editor":
		return {"closed": true}
	if request.action == "render_shot":
		# An isolated GPU process renders the saved scene, leaving the editor viewport alone.
		return {"ready_to_render": true}
	var result: Dictionary = await Bridge.execute(request, true, get_tree())
	if result.has("error"):
		return result
	var scene: String = request.scene
	if request.action in ["create_shot", "edit_shot"]:
		if not _guard().is_empty():
			return {"error": "Scene saved. Review unsaved editor changes before reloading it."}
		EditorInterface.get_resource_filesystem().update_file(scene)
		if scene in EditorInterface.get_open_scenes():
			EditorInterface.reload_scene_from_path(scene)
		EditorInterface.open_scene_from_path(scene)
		await get_tree().process_frame
		await get_tree().process_frame
	var root := EditorInterface.get_edited_scene_root()
	result["active_scene"] = root.scene_file_path if root else ""
	return result

func _process(_delta: float) -> void:
	if busy or Time.get_ticks_msec() < next_poll:
		return
	next_poll = Time.get_ticks_msec() + 100
	var pending := directory.path_join("request.json")
	var working := directory.path_join("working.json")
	if not FileAccess.file_exists(pending) or DirAccess.rename_absolute(pending, working) != OK:
		return
	busy = true
	var request = JSON.parse_string(FileAccess.get_file_as_string(working))
	if not request is Dictionary or not request.get("job_id") is String or \
			request.job_id.length() != 32 or not request.job_id.is_valid_hex_number(false):
		DirAccess.remove_absolute(working)
		busy = false
		return
	var result: Dictionary = await _dispatch(request)
	var sent := Bridge.publish(directory.path_join(request.job_id + ".json"), Bridge.reply(request, result, true))
	DirAccess.remove_absolute(working)
	busy = false
	if sent and request.action == "close_editor" and result.get("closed") and _guard().is_empty():
		set_process(false)
		get_tree().quit(0)
