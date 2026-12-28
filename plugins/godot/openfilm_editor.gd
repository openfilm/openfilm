@tool
extends EditorScript

# Run from the Script editor with the scene tab selected. No save is needed.
const Inspector = preload("openfilm_inspect.gd")


func _run() -> void:
	var root := get_scene()
	if root == null:
		push_error("Open a scene before running the OpenFilm inspection.")
		return
	var directory := str(OS.call("get_temp_dir")) if OS.has_method("get_temp_dir") else OS.get_cache_dir()
	var unique := Crypto.new().generate_random_bytes(16).hex_encode()
	var output := directory.path_join("openfilm-godot-" + unique + ".json")
	var report := Inspector.Snapshot.new().edited(root)
	if Inspector.write_report(output, report):
		print("OpenFilm report: ", output)
