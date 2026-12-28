@tool
extends RefCounted

# Keep all motion, camera cuts, geometry and materials in a single editable scene.
const MOTION := [Animation.TYPE_POSITION_3D, Animation.TYPE_ROTATION_3D, Animation.TYPE_SCALE_3D]
const MESHES := {"BoxMesh": "cube", "SphereMesh": "sphere", "CylinderMesh": "cylinder", "PlaneMesh": "plane"}
const LIGHTS := ["directional_light", "point_light"]
var root: Node3D
var player: AnimationPlayer
var animation: Animation
var actors := {}
var fps: Vector2i
var rate: float
var frames: int


static func execute(request: Dictionary, live: bool, tree: SceneTree) -> Dictionary:
	var shot = new()
	var result: Dictionary = await shot._run(request, live, tree)
	if is_instance_valid(shot.root):
		shot.root.free()
	return result


func _attach(node: Node, label: String) -> void:
	node.name = label
	root.add_child(node, true)
	node.owner = root


func _create() -> void:
	root = Node3D.new()
	root.name = "OpenFilmShot"
	root.set_meta("openfilm_fps", fps)
	var world := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color8(23, 29, 42)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.85, 0.91, 1.0)
	env.ambient_light_energy = 0.3
	world.environment = env
	_attach(world, "WorldEnvironment")
	player = AnimationPlayer.new()
	_attach(player, "AnimationPlayer")
	animation = Animation.new()
	animation.step = 1.0 / rate
	var library := AnimationLibrary.new()
	library.add_animation("Shot", animation)
	player.add_animation_library("", library)
	player.autoplay = &"Shot"


func _load_scene(path: String) -> String:
	# Work on an isolated instance. A failed patch must not touch resources
	# cached in an open editor tab.
	var packed := ResourceLoader.load(path, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE_DEEP) as PackedScene
	if packed == null:
		return "Could not load the saved Godot scene."
	var state := packed.get_state()
	for i in state.get_node_count():
		if state.get_node_instance(i) != null:
			return "Expected a self-contained OpenFilm shot."
		for j in state.get_node_property_count(i):
			if state.get_node_property_name(i, j) == &"script":
				return "Use a copy without attached scripts for shot editing."
	var instance := packed.instantiate()
	if not instance is Node3D or not instance.has_meta("openfilm_fps"):
		if instance != null:
			instance.free()
		return "Not an OpenFilm Godot shot."
	root = instance
	player = root.get_node_or_null("AnimationPlayer") as AnimationPlayer
	if not player or not player.has_animation("Shot"):
		return "Missing Shot animation."
	animation = player.get_animation("Shot")
	fps = root.get_meta("openfilm_fps")
	if fps.y <= 0:
		return "Invalid frame rate."
	rate = float(fps.x) / fps.y
	if rate < 1 or rate > 240 or absf(animation.step * rate - 1) > 0.0001:
		return "The animation step no longer matches the shot frame rate."
	frames = roundi(animation.length * rate)
	for node in root.get_children():
		if not node.has_meta("openfilm_actor"):
			continue
		var label: String = node.get_meta("openfilm_actor")
		if actors.has(label) or _kind(node).is_empty():
			return "Unknown or duplicate actor " + label
		actors[label] = node
	return ""


func _kind(node: Node) -> String:
	if node is Camera3D:
		return "camera"
	if node is DirectionalLight3D:
		return "directional_light"
	if node is OmniLight3D:
		return "point_light"
	if node is MeshInstance3D and node.mesh and node.material_override is StandardMaterial3D:
		return MESHES.get(node.mesh.get_class(), "")
	return ""


func _new_actor(label: String, kind: String) -> Node3D:
	var node: Node3D
	if kind == "camera":
		var camera := Camera3D.new()
		camera.keep_aspect = Camera3D.KEEP_WIDTH
		camera.fov = rad_to_deg(2.0 * atan(18.0 / 35.0))
		node = camera
	elif kind in LIGHTS:
		var light: Light3D
		if kind == "directional_light":
			light = DirectionalLight3D.new()
			light.directional_shadow_max_distance = 32.0
		else:
			light = OmniLight3D.new()
			light.omni_range = 20
		light.shadow_enabled = true
		node = light
	elif kind in MESHES.values():
		var shape := MeshInstance3D.new()
		match kind:
			"cube": shape.mesh = BoxMesh.new()
			"sphere": shape.mesh = SphereMesh.new()
			"cylinder": shape.mesh = CylinderMesh.new()
			"plane":
				shape.mesh = PlaneMesh.new()
				shape.mesh.size = Vector2(10, 10)
		var material := StandardMaterial3D.new()
		material.roughness = 0.55
		shape.material_override = material
		node = shape
	else:
		return null
	node.set_meta("openfilm_actor", label)
	var safe := label.validate_node_name()
	_attach(node, safe if safe != "" else "Actor")
	actors[label] = node
	return node


func _vec(values: Array) -> Vector3:
	return Vector3(values[0], values[1], values[2])


func _array(v: Vector3) -> Array:
	return [v.x, v.y, v.z]


func _motion(node: Node3D, keys: Array) -> String:
	var path := root.get_path_to(node)
	for i in range(animation.get_track_count() - 1, -1, -1):
		if animation.track_get_type(i) in MOTION and animation.track_get_path(i) == path:
			animation.remove_track(i)
	if keys.is_empty():
		return ""
	var tracks := []
	for type in MOTION:
		var index := animation.add_track(type)
		animation.track_set_path(index, path)
		tracks.append(index)
	var previous := -1
	for k in keys:
		var frame := int(k.frame)
		if frame <= previous or frame >= frames:
			return "Invalid key frame on " + str(node.name)
		previous = frame
		var at := frame / rate
		var euler := _vec(k.rotation) * (PI / 180.0) if k.has("rotation") else node.rotation
		var rotation := Basis.from_euler(euler, node.rotation_order).get_rotation_quaternion()
		animation.position_track_insert_key(tracks[0], at, _vec(k.location))
		animation.rotation_track_insert_key(tracks[1], at, rotation)
		animation.scale_track_insert_key(tracks[2], at, _vec(k.scale) if k.has("scale") else node.scale)
	return ""


func _patch(request: Dictionary) -> String:
	var changed := {}
	for spec in request.get("actors", []):
		var label: String = spec.name
		if changed.has(label.to_lower()):
			return "Duplicate actor " + label
		changed[label.to_lower()] = true
		var node: Node3D = actors.get(label)
		if not node:
			for existing in actors:
				if existing.to_lower() == label.to_lower():
					return "Actor name case mismatch for " + label
			node = _new_actor(label, spec.kind)
		if not node or _kind(node) != spec.kind:
			return "Actor kind mismatch for " + label
		if spec.has("location"):
			node.position = _vec(spec.location)
		if spec.has("rotation"):
			node.rotation_degrees = _vec(spec.rotation)
		if spec.has("scale"):
			node.scale = _vec(spec.scale)
		if spec.has("color"):
			var color := Color8(spec.color[0], spec.color[1], spec.color[2])
			if node is Light3D:
				node.light_color = color
			elif node is MeshInstance3D:
				node.material_override = node.material_override.duplicate()
				node.material_override.albedo_color = color
		if spec.has("intensity") and node is Light3D:
			node.light_energy = spec.intensity
		if spec.has("focal_length") and node is Camera3D:
			node.fov = rad_to_deg(2.0 * atan(18.0 / spec.focal_length))
		if spec.has("keys"):
			var error := _motion(node, spec["keys"])
			if error != "":
				return error
	if request.has("cuts"):
		return _switch(request.cuts)
	return ""


func _is_camera_track(i: int) -> bool:
	var path := animation.track_get_path(i)
	return animation.track_get_type(i) == Animation.TYPE_VALUE and path.get_subname_count() == 1 \
		and path.get_subname(0) == &"current"


func _switch(cuts: Array) -> String:
	if cuts.is_empty() or cuts[0].frame != 0:
		return "Cuts must begin at zero."
	var last := -1
	for cut in cuts:
		if cut.frame <= last or cut.frame >= frames or not actors.get(cut.camera) is Camera3D:
			return "Invalid cut or unknown camera " + str(cut.camera)
		last = int(cut.frame)
	for i in range(animation.get_track_count() - 1, -1, -1):
		if _is_camera_track(i):
			animation.remove_track(i)
	for label in actors:
		var camera := actors[label] as Camera3D
		if not camera:
			continue
		camera.current = cuts[0].camera == label
		var track := animation.add_track(Animation.TYPE_VALUE)
		animation.track_set_path(track, NodePath(str(camera.name) + ":current"))
		animation.track_set_interpolation_type(track, Animation.INTERPOLATION_NEAREST)
		animation.value_track_set_update_mode(track, Animation.UPDATE_DISCRETE)
		for cut in cuts:
			animation.track_insert_key(track, cut.frame / rate, cut.camera == label)
	return ""


func _actor_state(label: String, node: Node3D) -> Dictionary:
	var state := {"name": label, "type": node.get_class(), "kind": _kind(node),
		"location": _array(node.position), "rotation": _array(node.rotation_degrees), "scale": _array(node.scale)}
	if node is Camera3D:
		state.focal_length = 18.0 / tan(deg_to_rad(node.fov) * 0.5)
	else:
		var color: Color
		if node is Light3D:
			state.intensity = node.light_energy
			color = node.light_color
		else:
			color = node.material_override.albedo_color
		state.color = [color.r8, color.g8, color.b8]
	return state


func _inspect() -> Dictionary:
	var ratio := {"numerator": fps.x, "denominator": fps.y}
	var result := {"frames": frames, "fps": ratio, "frame_rate": ratio, "timeline": "AnimationPlayer/Shot",
		"start_frame": 0, "end_frame_exclusive": frames, "actors": [], "bindings": [], "cuts": [], "warnings": []}
	for label in actors:
		result.actors.append(_actor_state(label, actors[label]))
	var poses := {}
	for i in animation.get_track_count():
		var type := animation.track_get_type(i)
		if not type in MOTION and not _is_camera_track(i):
			continue
		var path := animation.track_get_path(i)
		var node := root.get_node_or_null(NodePath(path.get_concatenated_names()))
		if not node or not node.has_meta("openfilm_actor"):
			return {"error": "Missing binding for " + str(path)}
		var label: String = node.get_meta("openfilm_actor")
		for k in animation.track_get_key_count(i):
			var frame := roundi(animation.track_get_key_time(i, k) * rate)
			if frame < 0 or frame >= frames:
				return {"error": "Supply replacement keys before shortening past " + label + "'s last key."}
			var value: Variant = animation.track_get_key_value(i, k)
			if type == Animation.TYPE_VALUE:
				if value:
					result.cuts.append({"camera_name": label, "start_frame": frame,
						"end_frame_exclusive": frames, "active": animation.track_is_enabled(i)})
				continue
			if not poses.has(label):
				poses[label] = {}
			if not poses[label].has(frame):
				poses[label][frame] = {"frame": frame}
			match type:
				Animation.TYPE_POSITION_3D: poses[label][frame].location = _array(value)
				Animation.TYPE_ROTATION_3D: poses[label][frame].rotation = _array(value.get_euler(node.rotation_order) * (180.0 / PI))
				Animation.TYPE_SCALE_3D: poses[label][frame].scale = _array(value)
	for label in poses:
		var keys: Array = poses[label].values()
		keys.sort_custom(func(a, b): return a.frame < b.frame)
		result.bindings.append({"actor": label, "name": str(actors[label].name), "key_count": keys.size(), "keys": keys})
	result.cuts.sort_custom(func(a, b): return a.start_frame < b.start_frame)
	if result.cuts.is_empty() or result.cuts[0].start_frame != 0:
		return {"error": "Missing camera at the first frame."}
	for i in range(1, result.cuts.size()):
		if result.cuts[i - 1].start_frame == result.cuts[i].start_frame:
			return {"error": "Overlapping camera cuts."}
		result.cuts[i - 1].end_frame_exclusive = result.cuts[i].start_frame
	while JSON.stringify(result).to_utf8_buffer().size() > 3 * 1024 * 1024:
		var reduced := false
		for binding in result.bindings:
			if binding["keys"].size() > 2:
				var entries: Array = binding["keys"]
				binding["keys"] = entries.slice(0, -1, 2) + [entries.back()]
				reduced = true
		if not reduced:
			return {"error": "Shot report is too large."}
		result.warnings = ["Large animation sampled. key_count gives the original count."]
	return result


func _scene_uid(path: String) -> String:
	# A fresh game process has no editor UID cache. Read the actual text
	# scene header so references survive an edit from either process.
	var source := FileAccess.open(path, FileAccess.READ)
	if not source:
		return ""
	var header := source.get_line()
	source.close()
	var item := RegEx.create_from_string(r'\buid\s*=\s*"(uid://[^"]+)"').search(header)
	return item.get_string(1) if item else ""


func _save(path: String, original: String) -> String:
	var prior := _scene_uid(path) if original != "" else ""
	var uid := ResourceUID.text_to_id(prior) if prior != "" else ResourceUID.INVALID_ID
	if prior != "" and uid == ResourceUID.INVALID_ID:
		return "Invalid scene UID. Please resave the scene in Godot."
	var packed := PackedScene.new()
	if packed.pack(root) != OK:
		return "Could not pack the shot."
	var tmp := "res://.openfilm-%d-%d.tscn" % [OS.get_process_id(), Time.get_ticks_usec()]
	if ResourceSaver.save(packed, tmp) != OK:
		return "Could not save the shot."
	var error := ""
	if prior != "" and (ResourceSaver.set_uid(tmp, uid) != OK or _scene_uid(tmp) != prior):
		error = "Could not preserve the scene UID."
	elif (original == "" and FileAccess.file_exists(path)) or (original != "" and FileAccess.get_sha256(path) != original):
		error = "The scene already exists or changed during the operation."
	elif DirAccess.rename_absolute(tmp, path) != OK:
		error = "Could not publish the Godot scene."
	if error != "":
		DirAccess.remove_absolute(tmp)
	return error


func _render(request: Dictionary, tree: SceneTree, result: Dictionary) -> String:
	if DisplayServer.get_name() == "headless" or RenderingServer.get_video_adapter_name().is_empty():
		return "A GPU display is required for rendering."
	var output: String = request.output_dir
	var dir := DirAccess.open(output)
	if not output.is_absolute_path() or not dir or not dir.get_files().is_empty() or not dir.get_directories().is_empty():
		return "Expected an empty local PNG directory."
	await tree.process_frame
	var viewport := SubViewport.new()
	viewport.size = Vector2i(request.width, request.height)
	viewport.own_world_3d = true
	viewport.msaa_3d = Viewport.MSAA_4X
	viewport.render_target_update_mode = SubViewport.UPDATE_ALWAYS
	tree.root.add_child(viewport)
	player.callback_mode_process = AnimationMixer.ANIMATION_CALLBACK_MODE_PROCESS_MANUAL
	player.autoplay = &""
	viewport.add_child(root)
	player.play(&"Shot")
	var current := 0
	var error := ""
	for frame in frames:
		if frame >= result.cuts[current].end_frame_exclusive:
			current += 1
		player.advance(0.0 if frame == 0 else 1.0 / rate)
		await RenderingServer.frame_post_draw
		if viewport.get_camera_3d() != actors[result.cuts[current].camera_name]:
			error = "Unexpected active camera at frame %d." % frame
			break
		var image := viewport.get_texture().get_image()
		var path := output.path_join("frame_%04d.png" % frame)
		if image == null or image.get_size() != viewport.size or FileAccess.file_exists(path) or image.save_png(path) != OK:
			error = "Could not save frame %d." % frame
			break
	viewport.free()
	result.width = int(request.width)
	result.height = int(request.height)
	result.renderer = RenderingServer.get_current_rendering_method()
	result.gpu = RenderingServer.get_video_adapter_name()
	result.renderer_pid = OS.get_process_id()
	return error


func _run(request: Dictionary, live: bool, tree: SceneTree) -> Dictionary:
	var path: String = request.scene
	if not path.begins_with("res://") or path != path.simplify_path() or not path.ends_with(".tscn") \
			or path.trim_prefix("res://").contains("/"):
		return {"error": "Expected a scene such as res://Shot.tscn."}
	var create: bool = request.action == "create_shot"
	var edit: bool = request.action == "edit_shot"
	var error := ""
	var original := ""
	if create:
		if FileAccess.file_exists(path):
			return {"error": "Scene already exists."}
		var ratio: Dictionary = request.get("fps", {"numerator": 24, "denominator": 1})
		fps = Vector2i(ratio.numerator, ratio.denominator)
		rate = float(fps.x) / fps.y
		if rate < 1 or rate > 240:
			return {"error": "Invalid shot frame rate."}
		frames = int(request.get("frames", 48))
		_create()
	else:
		if not FileAccess.file_exists(path):
			return {"error": "Missing Godot scene."}
		if edit:
			original = FileAccess.get_sha256(path)
		error = _load_scene(path)
		if error != "":
			return {"error": error}
	if create or edit:
		frames = int(request.get("frames", frames))
		animation.length = frames / rate
		error = _patch(request)
		if error != "":
			return {"error": error}
	var result := _inspect()
	if result.has("error"):
		return result
	if create or edit:
		error = _save(path, original)
	elif request.action == "render_shot" and not live:
		error = await _render(request, tree, result)
	elif request.action != "inspect_shot":
		error = "Run rendering in a separate GPU process."
	if error != "":
		return {"error": error}
	result.merge({"connector": "godot", "project": ProjectSettings.globalize_path("res://").trim_suffix("/"),
		"scene": path, "action": request.action, "editorVersion": Engine.get_version_info().string})
	return result
