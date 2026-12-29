// Editor-only. All persistent assets for a shot live beside its scene.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization.Json;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;
using UnityEngine.Timeline;
using Object = UnityEngine.Object;

public sealed class OpenFilmShot
{
    // Nullable inputs distinguish an omitted field from a patch setting it to zero.
    public class Input
    {
        public string action, scene, output_dir;
        public int? frames;
        public int width, height;
        public Rate fps;
        public Actor[] actors;
        public Cut[] cuts;
    }
    public class Actor
    {
        public string name, kind;
        public float[] location, rotation, scale;
        public float? intensity, focal_length;
        public int[] color;
        public Pose[] keys;
    }
    public class Cut { public string camera; public int frame; }
    [Serializable] public class Rate { public int numerator, denominator; }
    [Serializable] public class Pose {
        public int frame;
        public float[] location;
        [System.Runtime.Serialization.OptionalField] public float[] rotation, scale;
    }
    [Serializable] class ActorState
    {
        public string name, kind, type;
        public float[] location, rotation, scale;
        public int[] color;
        public float intensity, focal_length;
    }
    [Serializable] class Binding
    {
        public string name, actor, animation;
        public int key_count;
        public Pose[] keys;
    }
    [Serializable] class ShotCut
    {
        public string camera_name;
        public int start_frame, end_frame_exclusive;
        public bool active;
    }
    [Serializable] class Report
    {
        public string connector = "unity", unityVersion = Application.unityVersion;
        public string project = Path.GetDirectoryName(Application.dataPath), scene, timeline, action;
        public Rate fps, frame_rate;
        public int frames, start_frame = 0, end_frame_exclusive, width, height;
        public List<ActorState> actors = new List<ActorState>();
        public List<Binding> bindings = new List<Binding>();
        public List<ShotCut> cuts = new List<ShotCut>();
        public List<string> warnings = new List<string>();
    }

    const string DirectorName = "OpenFilm Shot";
    static readonly string[] Geometry = { "cube", "sphere", "cylinder", "capsule", "plane" };
    static readonly string[] Properties = { "m_LocalPosition", "localEulerAnglesRaw", "m_LocalScale" };
    readonly Dictionary<string, GameObject> objects = new Dictionary<string, GameObject>();
    readonly Dictionary<string, AnimationTrack> animations = new Dictionary<string, AnimationTrack>();
    readonly List<ActivationTrack> activations = new List<ActivationTrack>();
    readonly HashSet<Object> changed = new HashSet<Object>();
    string folder, timelinePath;
    PlayableDirector director;
    TimelineAsset timeline;
    Scene scene;
    double rate;
    int frames;

    static void Check(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    public static string Execute(string json, bool live)
    {
        using (var input = new MemoryStream(Encoding.UTF8.GetBytes(json)))
        {
            var request = (Input)new DataContractJsonSerializer(typeof(Input)).ReadObject(input);
            return new OpenFilmShot().Run(request, live);
        }
    }

    static Vector3 V(float[] v) => new Vector3(v[0], v[1], v[2]);
    static float[] Values(Vector3 v) => new[] { v.x, v.y, v.z };
    static int[] RGB(Color32 c) => new[] { (int)c.r, c.g, c.b };
    static Color Tint(int[] c) => new Color32((byte)c[0], (byte)c[1], (byte)c[2], 255);
    static int Frame(double time, double fps) => (int)Math.Round(time * fps);
    static Rate Rational(double fps)
    {
        for (int d = 1; d <= 10000; ++d)
        {
            int n = (int)Math.Round(fps * d);
            if (Math.Abs(fps - n / (double)d) < 1e-8) return new Rate { numerator = n, denominator = d };
        }
        throw new InvalidOperationException("Timeline frame rate cannot be represented precisely.");
    }

    static string Kind(GameObject actor)
    {
        if (actor.GetComponent<Camera>()) return "camera";
        var light = actor.GetComponent<Light>();
        if (light) return light.type == LightType.Directional ? "directional_light" :
            light.type == LightType.Point ? "point_light" : null;
        var mesh = actor.GetComponent<MeshFilter>();
        return mesh && mesh.sharedMesh ? mesh.sharedMesh.name.ToLowerInvariant() : null;
    }

    static void EnsureFolder(string path)
    {
        if (AssetDatabase.IsValidFolder(path)) return;
        int split = path.LastIndexOf('/');
        Check(split > 0, "Missing Assets directory.");
        var parent = path.Substring(0, split);
        EnsureFolder(parent);
        Check(!string.IsNullOrEmpty(AssetDatabase.CreateFolder(parent, path.Substring(split + 1))) &&
            AssetDatabase.IsValidFolder(path), "Could not create " + path);
    }

    void NewScene(Input q)
    {
        EnsureFolder(folder);
        scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        // A warm editor may already have baked the default skybox reflection
        // while a freshly started batch editor has no probe data yet.
        RenderSettings.skybox = null;
        RenderSettings.reflectionIntensity = 0;
        RenderSettings.ambientMode = AmbientMode.Flat;
        RenderSettings.ambientLight = new Color(0.32f, 0.34f, 0.38f);
        director = new GameObject(DirectorName).AddComponent<PlayableDirector>();
        director.playOnAwake = true;
        director.extrapolationMode = DirectorWrapMode.Hold;
        timeline = ScriptableObject.CreateInstance<TimelineAsset>();
        timeline.name = "Shot";
        timeline.editorSettings.frameRate = rate;
        timeline.durationMode = TimelineAsset.DurationMode.FixedLength;
        timeline.fixedDuration = frames / rate;
        AssetDatabase.CreateAsset(timeline, timelinePath);
        director.playableAsset = timeline;
    }

    void Load(string path)
    {
        Check(File.Exists(path) && File.Exists(timelinePath), "Missing OpenFilm scene or Shot.playable.");
        scene = SceneManager.GetActiveScene();
        if (scene.path != path) scene = EditorSceneManager.OpenScene(path, OpenSceneMode.Single);
        Check(scene.isLoaded && scene.path == path, "Could not open the requested scene.");
        director = scene.GetRootGameObjects().SingleOrDefault(o => o.name == DirectorName)?.GetComponent<PlayableDirector>();
        Check(director, "Expected the OpenFilm Shot director in this scene.");
        timeline = director.playableAsset as TimelineAsset;
        Check(timeline && AssetDatabase.GetAssetPath(timeline) == timelinePath, "Wrong Timeline for this scene.");
        rate = timeline.editorSettings.frameRate;
        frames = Frame(timeline.duration, rate);
        foreach (Transform anchor in director.transform)
        {
            Check(anchor.childCount == 1, "Unexpected shot hierarchy at " + anchor.name);
            var actor = anchor.GetChild(0).gameObject;
            Check(!objects.ContainsKey(actor.name), "Duplicate actor " + actor.name);
            objects.Add(actor.name, actor);
        }
        foreach (var track in timeline.GetOutputTracks())
        {
            var target = director.GetGenericBinding(track);
            if (track is ActivationTrack activation)
            {
                var go = target as GameObject;
                Check(go && go.GetComponent<Camera>() && objects.TryGetValue(go.name, out var obj) && obj == go,
                    "Missing camera binding on " + track.name);
                activations.Add(activation);
            }
            if (track is AnimationTrack animation)
            {
                var animator = target as Animator;
                Check(animator && animator.transform.parent == director.transform && animator.transform.childCount == 1,
                    "Missing animator binding on " + track.name);
                string actor = animator.transform.GetChild(0).name;
                Check(!animations.ContainsKey(actor), "Ambiguous animation tracks for " + actor);
                animations.Add(actor, animation);
            }
        }
    }

    static void ValidatePose(float[] location, float[] rotation, float[] scale)
    {
        Check(new[] { location, rotation, scale }.All(v => v == null ||
              (v.Length == 3 && v.All(f => !float.IsNaN(f) && !float.IsInfinity(f)))) &&
              (scale == null || !scale.Contains(0f)), "Use three finite coordinates and nonzero scales.");
    }

    void RequireLocal(Object asset, string kind)
    {
        Check(asset && AssetDatabase.GetAssetPath(asset).StartsWith(folder + "/", StringComparison.Ordinal),
            "Refusing to change an external " + kind + ".");
        Check(!EditorUtility.IsDirty(asset), "Save or discard unsaved changes to " + asset.name + " first.");
    }

    void Validate(Input q, bool create)
    {
        var types = objects.ToDictionary(pair => pair.Key, pair => Kind(pair.Value));
        var names = new HashSet<string>(types.Keys, StringComparer.OrdinalIgnoreCase);
        var changes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var actor in q.actors ?? Array.Empty<Actor>())
        {
            string name = actor.name, kind = actor.kind;
            Check(!string.IsNullOrWhiteSpace(name) && name.IndexOfAny(new[] { '/', '\\' }) < 0 &&
                changes.Add(name) && (names.Add(name) || objects.ContainsKey(name)), "Duplicate or invalid actor " + name);
            Check(Geometry.Contains(kind) || kind == "camera" || kind == "point_light" || kind == "directional_light",
                "Unsupported actor kind " + kind);
            Check(!types.ContainsKey(name) || types[name] == kind, "Actor kind mismatch for " + name);
            types[name] = kind;
            ValidatePose(actor.location, actor.rotation, actor.scale);
            if (actor.color != null)
            {
                Check(actor.color.Length == 3 && actor.color.All(c => c >= 0 && c <= 255), "Invalid RGB color.");
                if (Geometry.Contains(kind) && objects.TryGetValue(name, out var go))
                {
                    var material = go.GetComponent<MeshRenderer>().sharedMaterial;
                    RequireLocal(material, "material");
                    Check(!objects.Values.Any(o => o != go && o.TryGetComponent<MeshRenderer>(out var other) &&
                        other.sharedMaterial == material),
                        "Cannot recolor a material shared by multiple actors.");
                }
            }
            if (actor.intensity.HasValue)
                Check(kind.EndsWith("_light") && actor.intensity >= 0, "Expected a nonnegative light intensity.");
            if (actor.focal_length.HasValue)
                Check(kind == "camera" && actor.focal_length > 0, "Expected a positive camera focal length.");
            if (actor.keys == null) continue;
            int last = -1;
            foreach (var key in actor.keys)
            {
                Check(key.frame > last && key.frame < frames && key.location != null, "Invalid key frame on " + name);
                ValidatePose(key.location, key.rotation, key.scale);
                last = key.frame;
            }
            if (animations.TryGetValue(name, out var track))
            {
                Check(!track.lockedInHierarchy && track.GetClips().Count() == 1, "Cannot replace a locked or multi-clip track.");
                var playable = track.GetClips().Single().asset as AnimationPlayableAsset;
                Check(playable, "Missing animation for " + name);
                RequireLocal(playable.clip, "animation");
                Check(!animations.Values.Where(t => t != track).SelectMany(t => t.GetClips())
                    .Any(c => c.asset is AnimationPlayableAsset a && a.clip == playable.clip),
                    "Cannot replace an animation shared by multiple actors.");
            }
        }
        if (create || q.cuts != null)
        {
            Check(q.cuts?.Length > 0 && q.cuts[0].frame == 0, "Camera cuts must begin at frame zero.");
            int last = -1;
            foreach (var cut in q.cuts)
            {
                Check(cut.frame > last && cut.frame < frames && types.TryGetValue(cut.camera, out var kind) &&
                      kind == "camera", "Invalid cut or unknown camera " + cut.camera);
                last = cut.frame;
            }
            Check(!activations.Any(t => t.lockedInHierarchy), "A camera activation track is locked.");
        }
    }

    void Place(Actor spec)
    {
        string name = spec.name, kind = spec.kind;
        if (!objects.TryGetValue(name, out var actor))
        {
            // The animator sits on an identity parent. Animating the child avoids
            // root-motion offsets and keeps camera activation independent.
            var anchor = new GameObject("Track " + name);
            anchor.transform.SetParent(director.transform, false);
            if (Geometry.Contains(kind))
            {
                actor = GameObject.CreatePrimitive((PrimitiveType)Enum.Parse(typeof(PrimitiveType), kind, true));
                var collider = actor.GetComponent<Collider>();
                if (collider) Object.DestroyImmediate(collider);
                var material = new Material(Shader.Find("Standard"));
                material.SetFloat("_Glossiness", 0.26f);
                AssetDatabase.CreateAsset(material, AssetDatabase.GenerateUniqueAssetPath(folder + "/Surface.mat"));
                var renderer = actor.GetComponent<Renderer>();
                renderer.lightProbeUsage = LightProbeUsage.Off;
                renderer.reflectionProbeUsage = ReflectionProbeUsage.Off;
                renderer.sharedMaterial = material;
            }
            else if (kind == "camera")
            {
                actor = new GameObject(name);
                var camera = actor.AddComponent<Camera>();
                camera.clearFlags = CameraClearFlags.SolidColor;
                camera.backgroundColor = new Color32(23, 29, 42, 255);
                camera.usePhysicalProperties = true;
                camera.sensorSize = new Vector2(36, 24);
                camera.gateFit = Camera.GateFitMode.Vertical;
                camera.focalLength = 35;
                camera.nearClipPlane = 0.05f;
                actor.SetActive(false);
            }
            else
            {
                actor = new GameObject(name);
                var light = actor.AddComponent<Light>();
                light.type = kind == "directional_light" ? LightType.Directional : LightType.Point;
                light.range = 20;
                light.shadows = LightShadows.Soft;
            }
            actor.name = name;
            actor.transform.SetParent(anchor.transform, false);
            objects.Add(name, actor);
        }
        var t = actor.transform;
        if (spec.location != null) t.localPosition = V(spec.location);
        if (spec.rotation != null) t.localEulerAngles = V(spec.rotation);
        if (spec.scale != null) t.localScale = V(spec.scale);
        if (spec.color != null)
        {
            Color color = Tint(spec.color);
            if (Geometry.Contains(kind))
            {
                var material = actor.GetComponent<Renderer>().sharedMaterial;
                material.color = color;
                changed.Add(material);
            }
            else if (kind == "camera") actor.GetComponent<Camera>().backgroundColor = color;
            else actor.GetComponent<Light>().color = color;
        }
        if (spec.intensity.HasValue) actor.GetComponent<Light>().intensity = spec.intensity.Value;
        if (spec.focal_length.HasValue) actor.GetComponent<Camera>().focalLength = spec.focal_length.Value;
        if (spec.keys != null) Animate(actor, spec.keys);
    }

    static AnimationCurve Linear(Keyframe[] points)
    {
        for (int i = 1; i < points.Length; ++i)
        {
            float slope = (points[i].value - points[i - 1].value) / (points[i].time - points[i - 1].time);
            points[i - 1].outTangent = slope;
            points[i].inTangent = slope;
        }
        return new AnimationCurve(points);
    }

    void Animate(GameObject actor, Pose[] keys)
    {
        var node = actor.transform;
        animations.TryGetValue(actor.name, out var track);
        if (keys.Length == 0)
        {
            if (!track) return;
            director.ClearGenericBinding(track);
            Check(timeline.DeleteTrack(track), "Cannot remove animation track.");
            animations.Remove(actor.name);
            return;
        }
        AnimationClip clip;
        if (track)
        {
            clip = ((AnimationPlayableAsset)track.GetClips().Single().asset).clip;
            clip.ClearCurves();
        }
        else
        {
            clip = new AnimationClip();
            AssetDatabase.CreateAsset(clip, AssetDatabase.GenerateUniqueAssetPath(folder + "/Motion.anim"));
            var animator = node.parent.GetComponent<Animator>();
            if (!animator) animator = node.parent.gameObject.AddComponent<Animator>();
            animator.cullingMode = AnimatorCullingMode.AlwaysAnimate;
            track = timeline.CreateTrack<AnimationTrack>(null, "Motion " + actor.name);
            track.CreateClip(clip);
            director.SetGenericBinding(track, animator);
            animations.Add(actor.name, track);
        }
        clip.frameRate = (float)rate;
        var curves = new AnimationCurve[9];
        var fields = new EditorCurveBinding[9];
        var angles = Values(node.localEulerAngles);
        var scales = Values(node.localScale);
        for (int i = 0; i < 9; ++i)
        {
            int axis = i % 3;
            fields[i] = EditorCurveBinding.FloatCurve(actor.name, typeof(Transform), Properties[i / 3] + "." + "xyz"[axis]);
            curves[i] = Linear(keys.Select(k => new Keyframe((float)(k.frame / rate),
                (i < 3 ? k.location : i < 6 ? k.rotation ?? angles : k.scale ?? scales)[axis])).ToArray());
        }
        AnimationUtility.SetEditorCurves(clip, fields, curves);
        var entry = track.GetClips().Single();
        entry.start = 0;
        entry.clipIn = 0;
        entry.timeScale = 1;
        entry.duration = frames / rate;
        entry.displayName = actor.name;
        var playable = (AnimationPlayableAsset)entry.asset;
        playable.removeStartOffset = false;
        playable.loop = AnimationPlayableAsset.LoopMode.Off;
        changed.Add(clip);
        changed.Add(playable);
        changed.Add(track);
    }

    void ReplaceCuts(Cut[] cuts)
    {
        foreach (var track in activations)
        {
            director.ClearGenericBinding(track);
            Check(timeline.DeleteTrack(track), "Cannot replace camera track.");
        }
        activations.Clear();
        foreach (var actor in objects.Values.Where(o => o.GetComponent<Camera>()))
        {
            actor.SetActive(actor.name == cuts[0].camera);
            if (!cuts.Any(c => c.camera == actor.name)) continue;
            var track = timeline.CreateTrack<ActivationTrack>(null, "Camera " + actor.name);
            track.postPlaybackState = ActivationTrack.PostPlaybackState.Revert;
            director.SetGenericBinding(track, actor);
            for (int i = 0; i < cuts.Length; ++i)
            {
                if (cuts[i].camera != actor.name) continue;
                var clip = track.CreateDefaultClip();
                clip.start = cuts[i].frame / rate;
                clip.duration = ((i + 1 < cuts.Length ? cuts[i + 1].frame : frames) - cuts[i].frame) / rate;
                clip.displayName = actor.name;
            }
            activations.Add(track);
            changed.Add(track);
        }
    }

    ActorState Describe(GameObject go)
    {
        var t = go.transform;
        var state = new ActorState {
            name = go.name, kind = Kind(go), location = Values(t.localPosition),
            rotation = Values(t.localEulerAngles), scale = Values(t.localScale)
        };
        var camera = go.GetComponent<Camera>();
        var light = go.GetComponent<Light>();
        if (camera)
        {
            state.type = "Camera";
            state.focal_length = camera.focalLength;
            state.color = RGB(camera.backgroundColor);
        }
        else if (light)
        {
            state.type = "Light";
            state.intensity = light.intensity;
            state.color = RGB(light.color);
        }
        else
        {
            var renderer = go.GetComponent<MeshRenderer>();
            Check(renderer && renderer.sharedMaterial, "Missing material on " + go.name);
            state.type = "MeshRenderer";
            state.color = RGB(renderer.sharedMaterial.color);
        }
        return state;
    }

    Binding ReadAnimation(string name, TimelineClip entry)
    {
        var clip = ((AnimationPlayableAsset)entry.asset).clip;
        Check(clip, "Missing animation clip on " + name);
        var curves = new AnimationCurve[9];
        var times = new SortedSet<float>();
        for (int i = 0; i < 9; i++)
        {
            var field = EditorCurveBinding.FloatCurve(name, typeof(Transform), Properties[i / 3] + "." + "xyz"[i % 3]);
            curves[i] = AnimationUtility.GetEditorCurve(clip, field);
            Check(curves[i] != null, "Missing transform channel " + field.propertyName + " on " + name);
            foreach (var key in curves[i].keys) times.Add(key.time);
        }
        float[] Value(int axis, float t) => new[] { curves[axis].Evaluate(t), curves[axis+1].Evaluate(t), curves[axis+2].Evaluate(t) };
        return new Binding {
            name = entry.displayName, actor = name, animation = AssetDatabase.GetAssetPath(clip), key_count = times.Count,
            keys = times.Select(t => new Pose {
                frame = Frame(entry.start + (t - entry.clipIn) / entry.timeScale, rate),
                location = Value(0, t), rotation = Value(3, t), scale = Value(6, t)
            }).ToArray()
        };
    }

    Report Inspect(Input q)
    {
        var fps = Rational(timeline.editorSettings.frameRate);
        var report = new Report {
            action = q.action, scene = q.scene, timeline = AssetDatabase.GetAssetPath(timeline),
            fps = fps, frame_rate = fps, frames = Frame(timeline.duration, rate),
            end_frame_exclusive = Frame(timeline.duration, rate), width = q.width, height = q.height
        };
        foreach (var go in objects.Values.OrderBy(o => o.name, StringComparer.Ordinal))
        {
            report.actors.Add(Describe(go));
            if (animations.TryGetValue(go.name, out var track))
                foreach (var entry in track.GetClips()) report.bindings.Add(ReadAnimation(go.name, entry));
        }
        foreach (var track in activations)
        {
            var camera = (GameObject)director.GetGenericBinding(track);
            foreach (var clip in track.GetClips())
                report.cuts.Add(new ShotCut {
                    camera_name = camera.name, start_frame = Frame(clip.start, rate),
                    end_frame_exclusive = Frame(clip.end, rate), active = !track.mutedInHierarchy
                });
        }
        report.cuts.Sort((a, b) => a.start_frame.CompareTo(b.start_frame));
        return report;
    }

    // Drawing a shot holds the editor. Say how far it is, and end it when asked to here or by OpenFilm.
    void Progress(int frame)
    {
        if (File.Exists(OpenFilmSession.CancelFile))
            throw new OperationCanceledException("Render cancelled.");
        if (EditorUtility.DisplayCancelableProgressBar("OpenFilm", "Rendering frame " + (frame + 1) + " of " + frames, frame / (float)frames))
            throw new OperationCanceledException("Render cancelled in Unity.");
    }

    void Render(Input q, Report report, bool live)
    {
        Check(SystemInfo.graphicsDeviceType != GraphicsDeviceType.Null, "Rendering needs a graphics device.");
        Check(Path.IsPathRooted(q.output_dir) && Directory.Exists(q.output_dir) &&
            !Directory.EnumerateFileSystemEntries(q.output_dir).Any(), "Expected a new empty PNG directory.");
        Check(q.width >= 64 && q.height >= 64 && q.width <= 8192 && q.height <= 8192, "Invalid render dimensions.");
        int cursor = 0;
        foreach (var cut in report.cuts)
        {
            Check(cut.active && cut.start_frame == cursor && cut.end_frame_exclusive > cursor,
                "The camera tracks contain a gap, overlap or muted cut.");
            cursor = cut.end_frame_exclusive;
        }
        Check(cursor == frames, "Camera cuts must cover the whole shot.");
        // Evaluate an isolated copy. Never move the editor playhead or write
        // animated transforms back to a saved scene.
        var preview = EditorSceneManager.NewPreviewScene();
        var previous = RenderTexture.active;
        RenderTexture target = null;
        Texture2D pixels = null;
        try
        {
            var root = Object.Instantiate(director.gameObject);
            SceneManager.MoveGameObjectToScene(root, preview);
            var player = root.GetComponent<PlayableDirector>();
            var cameras = root.GetComponentsInChildren<Camera>(true).ToDictionary(c => c.name);
            foreach (var track in timeline.GetOutputTracks())
            {
                var bound = player.GetGenericBinding(track);
                var gameObject = bound is Component c ? c.gameObject : bound as GameObject;
                Check(gameObject && gameObject.scene == preview, "Cannot isolate Timeline binding " + track.name);
            }
            target = RenderTexture.GetTemporary(q.width, q.height, 24, RenderTextureFormat.ARGB32, RenderTextureReadWrite.sRGB);
            pixels = new Texture2D(q.width, q.height, TextureFormat.RGB24, false);
            player.timeUpdateMode = DirectorUpdateMode.Manual;
            player.RebuildGraph();
            player.Play();
            int index = 0;
            var sinceShown = System.Diagnostics.Stopwatch.StartNew();
            for (int frame = 0; frame < frames; frame++)
            {
                if (live && (frame == 0 || sinceShown.ElapsedMilliseconds > 200))
                {
                    RenderTexture.active = previous;
                    Progress(frame);
                    sinceShown.Restart();
                }
                if (frame >= report.cuts[index].end_frame_exclusive) ++index;
                player.time = frame / rate;
                player.Evaluate();
                var camera = cameras[report.cuts[index].camera_name];
                Check(camera.isActiveAndEnabled && cameras.Values.Count(c => c.isActiveAndEnabled) == 1,
                    "Unexpected active camera at frame " + frame);
                camera.scene = preview;
                camera.targetTexture = target;
                camera.Render();
                RenderTexture.active = target;
                pixels.ReadPixels(new Rect(0, 0, q.width, q.height), 0, 0, false);
                camera.targetTexture = null;
                var bytes = pixels.EncodeToPNG();
                var path = Path.Combine(q.output_dir, "frame_" + frame.ToString("D4") + ".png");
                using (var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write))
                    stream.Write(bytes, 0, bytes.Length);
            }
            player.Stop();
        }
        finally
        {
            if (live) EditorUtility.ClearProgressBar();
            RenderTexture.active = previous;
            EditorSceneManager.ClosePreviewScene(preview);
            if (pixels) Object.DestroyImmediate(pixels);
            if (target) RenderTexture.ReleaseTemporary(target);
        }
    }

    static string Serialize(Report report)
    {
        string json = JsonUtility.ToJson(report);
        while (Encoding.UTF8.GetByteCount(json) > 3 * 1024 * 1024 - 4096)
        {
            Check(report.bindings.Any(b => b.keys.Length > 2), "Shot report is too large. Inspect a smaller scene.");
            if (report.warnings.Count == 0) report.warnings.Add("Large animation sampled. key_count gives the original count.");
            foreach (var binding in report.bindings)
                binding.keys = binding.keys.Where((k, i) => i % 2 == 0 || i == binding.keys.Length - 1).ToArray();
            json = JsonUtility.ToJson(report);
        }
        return json;
    }

    string Run(Input q, bool live)
    {
        bool create = q.action == "create_shot", edit = q.action == "edit_shot";
        Check(create || edit || q.action == "inspect_shot" || q.action == "render_shot", "Unknown shot action.");
        Check(!EditorApplication.isPlayingOrWillChangePlaymode && !AnimationMode.InAnimationMode(),
            "Exit Play mode or Timeline preview first.");
        Check(q.scene.StartsWith("Assets/Shots/", StringComparison.Ordinal) &&
            q.scene.EndsWith(".unity", StringComparison.Ordinal) && !q.scene.Contains("\\") &&
            q.scene.Split('/').All(p => p != "." && p != ".." && p.Length > 0), "Expected an Assets/Shots scene.");
        folder = q.scene.Substring(0, q.scene.Length - 6) + "_OpenFilm";
        timelinePath = folder + "/Shot.playable";
        for (int i = 0; i < SceneManager.sceneCount; i++)
            Check(!SceneManager.GetSceneAt(i).isDirty, "Save or discard unsaved scene changes first.");
        if (create)
        {
            Check(!File.Exists(q.scene) && !File.Exists(q.scene + ".meta") && !Directory.Exists(folder) &&
                !File.Exists(folder) && !File.Exists(folder + ".meta"), "Scene or shot folder already exists.");
            rate = q.fps == null ? 24 : q.fps.numerator / (double)q.fps.denominator;
            frames = q.frames ?? 48;
        }
        else Load(q.scene);
        Check(rate >= 1 && rate <= 240 && frames > 0, "Invalid Timeline frame rate or duration.");
        if (!create && !edit)
        {
            var snapshot = Inspect(q);
            string json = Serialize(snapshot);
            if (q.action == "render_shot") Render(q, snapshot, live);
            return json;
        }
        if (edit)
        {
            // Preflight the entire patch before creating assets or changing any actor.
            RequireLocal(timeline, "Timeline");
            var before = Inspect(q);
            if (q.frames.HasValue && q.frames != frames)
            {
                Check(q.cuts != null && q.frames > 0, "Supply all cuts when changing the duration.");
                frames = q.frames.Value;
                foreach (var binding in before.bindings)
                    Check(!binding.keys.Any(k => k.frame >= frames) ||
                        (q.actors != null && q.actors.Any(a => a.name == binding.actor && a.keys != null)),
                        "Supply replacement keys for " + binding.actor + " before shortening past its last key.");
            }
        }
        Validate(q, create);
        if (create) NewScene(q);
        if (edit && q.frames.HasValue) timeline.fixedDuration = frames / rate;
        foreach (var actor in q.actors ?? Array.Empty<Actor>()) Place(actor);
        if (q.cuts != null) ReplaceCuts(q.cuts);
        var result = Serialize(Inspect(q));
        EditorUtility.SetDirty(director);
        EditorSceneManager.MarkSceneDirty(scene);
        foreach (var obj in changed) EditorUtility.SetDirty(obj);
        EditorUtility.SetDirty(timeline);
        foreach (var obj in changed) AssetDatabase.SaveAssetIfDirty(obj);
        AssetDatabase.SaveAssetIfDirty(timeline);
        Check(EditorSceneManager.SaveScene(scene, q.scene), "Failed to save shot scene.");
        if (live) Selection.activeGameObject = director.gameObject;
        return result;
    }
}
