# Exercise normal scene playback without the connector's render code or seeking.
# The GPU output is verified separately by scripts/check-shot.mjs.
extends SceneTree

func _initialize() -> void:
	call_deferred("_play")

func _play() -> void:
	var scene: String = ProjectSettings.get_setting("application/run/main_scene", "")
	if scene.is_empty() or change_scene_to_file(scene) != OK:
		push_error("Cannot open the project's main scene")
		quit(1)
		return
	await scene_changed
	var players := current_scene.find_children("*", "AnimationPlayer", true, false)
	if players.size() != 1:
		push_error("Expected a single native AnimationPlayer")
		quit(1)
		return
	var player: AnimationPlayer = players[0]
	var samples: Array = []
	for i in range(46):
		await process_frame
		var camera := root.get_camera_3d()
		if camera and player.is_playing():
			var p := camera.global_position
			samples.append({"time": player.current_animation_position, "camera": str(camera.name),
				"x": p.x, "y": p.y, "z": p.z})
	print("OPENFILM_PLAY ", JSON.stringify(samples))
	quit(0)
