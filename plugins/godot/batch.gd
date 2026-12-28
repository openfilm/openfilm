@tool
extends SceneTree

# The editor plugin uses the same validation and reply format as the batch process.
static func project_path() -> String:
	return ProjectSettings.globalize_path("res://").trim_suffix("/")

static func publish(path: String, data: Dictionary) -> bool:
	var temp := path + ".part"
	var file := FileAccess.open(temp, FileAccess.WRITE)
	if not file:
		return false
	file.store_string(JSON.stringify(data, "", true, true))
	file.close()
	return DirAccess.rename_absolute(temp, path) == OK

static func reply(request: Dictionary, data: Dictionary, live: bool) -> Dictionary:
	data.merge({
		"connector": "godot", "project": project_path(), "scene": request.get("scene", ""),
		"job_id": request.job_id, "action": request.action, "pid": OS.get_process_id(),
		"source": "editor" if live else "batch", "editorVersion": Engine.get_version_info().string,
	}, true)
	return data

static func validate(request: Dictionary, live: bool) -> String:
	var version := Engine.get_version_info()
	if version.major != 4 or version.minor != 8:
		return "Use the matching Godot 4.8 editor."
	if str(request.get("project", "")).replace("\\", "/").simplify_path() != project_path():
		return "The request belongs to a different Godot project."
	if live and Time.get_unix_time_from_system() >= request.get("deadline", 0):
		return "Expired editor request. Close modal dialogs and retry."
	if live and request.action == "close_editor":
		return ""
	if request.action not in ["create_shot", "edit_shot", "inspect_shot", "render_shot"]:
		return "Unknown Godot shot operation."
	var scene: String = request.get("scene", "")
	if not scene.begins_with("res://") or not scene.ends_with(".tscn") or scene.simplify_path() != scene:
		return "Expected a local res:// scene."
	return ""

static func execute(request: Dictionary, live: bool, tree: SceneTree) -> Dictionary:
	var shot = load("res://addons/openfilm/shot.gd")
	if not shot or not shot.can_instantiate():
		return {"error": "Could not load the OpenFilm shot script."}
	var result: Dictionary = await shot.execute(request, live, tree)
	if request.action == "create_shot" and not result.has("error") and \
			ProjectSettings.get_setting("openfilm/studio", false) and \
			str(ProjectSettings.get_setting("application/run/main_scene", "")).is_empty():
		ProjectSettings.set_setting("application/run/main_scene", request.scene)
		if ProjectSettings.save() != OK:
			result.get_or_add("warnings", []).append("Set the main scene manually in Project Settings.")
	return result

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var input := OS.get_environment("OPENFILM_GODOT_INPUT")
	var output := OS.get_environment("OPENFILM_REPORT")
	OS.unset_environment("OPENFILM_GODOT_INPUT")
	OS.unset_environment("OPENFILM_REPORT")
	if input.is_empty() or output.is_empty():
		quit(1)
		return
	var request: Dictionary = JSON.parse_string(FileAccess.get_file_as_string(input))
	var error := validate(request, false)
	var result: Dictionary
	if not error.is_empty():
		result = {"error": error}
	elif request.action == "render_shot":
		var gpu := RenderingServer.get_video_adapter_name()
		if DisplayServer.get_name() == "headless" or gpu.is_empty():
			result = {"error": "A real graphics context is required for Godot rendering."}
		else:
			result = await execute(request, false, self)
			result["renderer_pid"] = OS.get_process_id()
			result["gpu"] = gpu
			result["display"] = DisplayServer.get_name()
	else:
		result = await execute(request, false, self)
	quit(0 if publish(output, reply(request, result, false)) else 1)
