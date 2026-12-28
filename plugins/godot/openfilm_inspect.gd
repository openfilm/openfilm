@tool
extends MainLoop

# Using MainLoop instead of SceneTree avoids starting project autoloads. Only
# inspect trusted projects: Godot can load extensions and embedded scripts.
func _initialize() -> void:
	var scene := OS.get_environment("OPENFILM_SCENE")
	var output := OS.get_environment("OPENFILM_REPORT")
	var filter := ExternalScriptFilter.new()
	ResourceLoader.add_resource_format_loader(filter, true)
	var report := Snapshot.new().saved(scene)
	ResourceLoader.remove_resource_format_loader(filter)
	if filter.skipped and report.has("warnings"):
		report.warnings.append("External scripts skipped. Only saved camera and animation data is shown.")
	write_report(output, report)


func _process(_delta: float) -> bool:
	return true


# Even without scene instantiation a script can have a static initializer.
# Only register this temporary loader in the separate headless process.
class ExternalScriptFilter extends ResourceFormatLoader:
	var skipped := false

	func _recognize_path(path: String, hint: StringName) -> bool:
		return path.get_extension().to_lower() in ["gd", "gdc", "cs"] \
			or hint in [&"GDScript", &"Script", &"CSharpScript"]

	func _load(_path: String, _original: String, _sub_threads: bool, _cache_mode: int) -> Variant:
		skipped = true
		return GDScript.new()


static func write_report(output: String, report: Dictionary) -> bool:
	var path := output.replace("\\", "/").simplify_path()
	if not path.is_absolute_path() or path.get_extension() != "json" \
			or ProjectSettings.localize_path(path).begins_with("res://") \
			or FileAccess.file_exists(path):
		push_error("OpenFilm needs a new absolute JSON path outside the project.")
		return false
	var data := JSON.stringify(report).to_utf8_buffer()
	if data.size() > 4 * 1024 * 1024:
		push_error("OpenFilm report exceeds 4 MiB.")
		return false
	var file := FileAccess.open(path, FileAccess.WRITE)
	if file == null:
		push_error("OpenFilm cannot open the report for writing.")
		return false
	file.store_buffer(data)
	file.flush()
	var success := file.get_error() == OK and file.get_length() == data.size()
	file.close()
	if not success:
		push_error("OpenFilm could not write the full report.")
	return success


class Snapshot:
	const TRACK_TYPES := ["value", "position_3d", "rotation_3d", "scale_3d",
		"blend_shape", "method", "bezier", "audio", "animation"]
	const CAMERA_PROPS := ["current", "enabled", "zoom", "projection", "fov", "size", "near", "far"]
	var report := {
		"connector": "godot", "editorVersion": Engine.get_version_info().string,
		"project": ProjectSettings.globalize_path("res://").trim_suffix("/"),
		"cameras": [], "animationPlayers": [], "warnings": []
	}
	var nodes := {}
	var nodes_left := 50000
	# Reserve room for track metadata even when animation samples are large.
	var bytes_left := 3 * 1024 * 1024
	var key_bytes_left := 2 * 1024 * 1024

	func _warn(message: String) -> void:
		if not report.warnings.has(message):
			report.warnings.append(message)

	func _append(items: Array, item: Dictionary, key := false) -> bool:
		var cost := JSON.stringify(item).to_utf8_buffer().size() + 1
		if cost > bytes_left or (key and cost > key_bytes_left):
			_warn("Report size limited. Some entries were omitted.")
			return false
		bytes_left -= cost
		if key:
			key_bytes_left -= cost
		items.append(item)
		return true

	func saved(scene: String) -> Dictionary:
		if not scene.begins_with("res://") or scene != scene.simplify_path() \
				or not scene.get_extension().to_lower() in ["tscn", "scn"]:
			return {"connector": "godot", "error": "Expected a res:// .tscn or .scn scene."}
		var packed := ResourceLoader.load(scene, "PackedScene") as PackedScene
		if packed == null or packed.get_state().get_node_count() == 0:
			return {"connector": "godot", "error": "Godot could not load the scene. Check its dependencies and imports."}
		_read_state(packed.get_state(), ".", 0)
		if not nodes.has(".") or nodes["."].type == "":
			return {"connector": "godot", "error": "Godot could not resolve the scene root."}
		report.source = "headless"
		report.scene = scene
		report.root = {"name": nodes["."].name, "type": nodes["."].type}
		for path in nodes:
			_describe(path, nodes[path])
		return report

	# Expand inherited and instanced scenes first, then layer on local overrides.
	# Never instantiate the packed scene, run its nodes or play an animation.
	func _read_state(state: SceneState, prefix: String, depth: int) -> void:
		if depth > 64 or nodes_left <= 0:
			_warn("Scene traversal limited. Some nodes were omitted.")
			return
		var base := state.get_base_scene_state()
		if base != null:
			_read_state(base, prefix, depth + 1)
		for i in state.get_node_count():
			if nodes_left <= 0:
				_warn("Scene traversal limited. Some nodes were omitted.")
				return
			nodes_left -= 1
			var path := str(state.get_node_path(i)).trim_prefix("./")
			if i == 0:
				path = prefix
			elif prefix != ".":
				path = prefix.path_join(path)
			if state.is_node_instance_placeholder(i):
				_warn("Instance placeholders were not loaded.")
				continue
			var instance := state.get_node_instance(i)
			if instance != null and not (i == 0 and base != null):
				_read_state(instance.get_state(), path, depth + 1)
			var kind := str(state.get_node_type(i))
			if kind == "" and nodes.has(path):
				kind = nodes[path].type
			if path != "." and not kind in ["Camera2D", "Camera3D", "AnimationPlayer"]:
				continue
			var props: Dictionary = nodes.get(path, {}).get("props", {})
			for j in state.get_node_property_count(i):
				var key := str(state.get_node_property_name(i, j))
				if key in CAMERA_PROPS or key in ["root_node", "libraries"] or key.begins_with("libraries/"):
					props[key] = state.get_node_property_value(i, j)
			nodes[path] = {"name": str(state.get_node_name(i)), "type": kind, "props": props}

	func edited(root: Node) -> Dictionary:
		report.source = "editor"
		report.scene = root.scene_file_path
		report.root = {"name": str(root.name), "type": root.get_class()}
		var pending := [root]
		while not pending.is_empty():
			if nodes_left <= 0:
				_warn("Scene traversal limited. Some nodes were omitted.")
				break
			nodes_left -= 1
			var node: Node = pending.pop_back()
			var children := node.get_children()
			children.reverse()
			pending.append_array(children)
			var props := {}
			if node is Camera2D:
				props = {"current": node.is_current(), "enabled": node.enabled, "zoom": node.zoom}
			elif node is Camera3D:
				props = {"current": node.current, "projection": node.projection,
					"fov": node.fov, "size": node.size, "near": node.near, "far": node.far}
			elif node is AnimationPlayer:
				props = {"root_node": node.root_node, "libraries": {}}
				for library in node.get_animation_library_list():
					props.libraries[library] = node.get_animation_library(library)
			else:
				continue
			_describe(str(root.get_path_to(node)), {"name": str(node.name), "type": node.get_class(), "props": props})
		return report

	func _describe(path: String, node: Dictionary) -> void:
		var item := {"name": node.name, "type": node.type, "path": path}
		var props: Dictionary = node.props
		if node.type == "Camera2D":
			# In a saved scene, viewport selection is unknown until the game runs.
			item.current = props.get("current")
			item.enabled = props.get("enabled", true)
			item.zoom = _value(props.get("zoom", Vector2.ONE))
			_append(report.cameras, item)
		elif node.type == "Camera3D":
			item.current = props.get("current", false)
			item.projection = props.get("projection", Camera3D.PROJECTION_PERSPECTIVE)
			item.fov = props.get("fov", 75.0)
			item.size = props.get("size", 1.0)
			item.near = props.get("near", 0.05)
			item.far = props.get("far", 4000.0)
			_append(report.cameras, item)
		elif node.type == "AnimationPlayer":
			item.rootNode = str(props.get("root_node", ".."))
			item.animations = []
			if not _append(report.animationPlayers, item):
				return
			# Godot 4 supports both the older dictionary and per-library fields.
			var libraries: Dictionary = props.get("libraries", {}).duplicate()
			for key in props:
				if key.begins_with("libraries/"):
					libraries[key.trim_prefix("libraries/")] = props[key]
			for library_name in libraries:
				var library := libraries[library_name] as AnimationLibrary
				if library == null:
					_warn("An animation library was unavailable.")
					continue
				var prefix := "" if library_name == "" else str(library_name) + "/"
				for clip in library.get_animation_list():
					_animation(item.animations, prefix + str(clip), library.get_animation(clip))

	func _animation(animations: Array, title: String, anim: Animation) -> void:
		var clip := {"name": title, "length": anim.length, "loopMode": anim.loop_mode,
			"trackCount": anim.get_track_count(), "tracks": []}
		if not _append(animations, clip):
			return
		for i in anim.get_track_count():
			var count := anim.track_get_key_count(i)
			var kind := anim.track_get_type(i)
			var track := {"index": i, "path": str(anim.track_get_path(i)),
				"type": TRACK_TYPES[kind] if kind < TRACK_TYPES.size() else "unknown",
				"enabled": anim.track_is_enabled(i), "keyCount": count, "keys": []}
			if not _append(clip.tracks, track):
				break
			if count > 256:
				_warn("Long tracks show up to 256 sampled keys including the first and last.")
			for k in mini(count, 256):
				var idx := k if count <= 256 else roundi(k * (count - 1) / 255.0)
				var key := {"index": idx, "time": anim.track_get_key_time(i, idx),
					"value": _value(anim.track_get_key_value(i, idx))}
				if not _append(track.keys, key, true):
					break

	# Don't serialize arbitrary Resources, method arguments or nested containers.
	func _value(value: Variant) -> Variant:
		match typeof(value):
			TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_FLOAT:
				return value
			TYPE_VECTOR2, TYPE_VECTOR2I:
				return [value.x, value.y]
			TYPE_VECTOR3, TYPE_VECTOR3I:
				return [value.x, value.y, value.z]
			TYPE_VECTOR4, TYPE_VECTOR4I, TYPE_QUATERNION:
				return [value.x, value.y, value.z, value.w]
			TYPE_COLOR:
				return [value.r, value.g, value.b, value.a]
			TYPE_STRING, TYPE_STRING_NAME, TYPE_NODE_PATH:
				if str(value).length() <= 256:
					return str(value)
		return {"omittedType": type_string(typeof(value))}
