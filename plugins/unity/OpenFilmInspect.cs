// In a trusted project copy, put this file in Assets/Editor. No project installation is performed by the connector.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Playables;
using UnityEngine.SceneManagement;

public static class OpenFilmInspect
{
    [Serializable] class Report
    {
        public string connector = "unity", unityVersion = Application.unityVersion, scene;
        public int rootCount;
        public List<CameraInfo> cameras = new List<CameraInfo>();
        public List<DirectorInfo> directors = new List<DirectorInfo>();
        public List<AnimatorInfo> animators = new List<AnimatorInfo>();
    }

    [Serializable] class CameraInfo
    {
        public string name, path;
        public bool enabled, orthographic;
        public float depth, fieldOfView;
    }

    [Serializable] class AnimatorInfo
    {
        public string name, path, controller;
    }

    [Serializable] class DirectorInfo
    {
        public string name, path, asset, assetPath;
        public double duration;
        public List<Track> tracks = new List<Track>();
    }

    [Serializable] class Track
    {
        public string name, type;
        public BindingInfo binding = new BindingInfo();
        public List<Clip> clips = new List<Clip>();
    }

    [Serializable] class BindingInfo
    {
        public bool bound;
        public string name = "", type = "", path = "";
    }

    [Serializable] class Clip
    {
        public string name;
        public double start, duration;
    }

    static string Hierarchy(Transform item)
    {
        var names = new Stack<string>();
        for (; item != null; item = item.parent) names.Push(item.name);
        return string.Join("/", names);
    }

    // The Timeline package is optional. Use its public API only when a director has a TimelineAsset.
    static IEnumerable Items(object target, string method)
    {
        var call = target.GetType().GetMethod(method, Type.EmptyTypes);
        if (call == null) throw new MissingMethodException(target.GetType().Name, method);
        return (IEnumerable)call.Invoke(target, null);
    }

    static void ReadTrack(PlayableDirector director, object track, List<Track> tracks)
    {
        var key = (UnityEngine.Object)track;
        var entry = new Track { name = key.name, type = key.GetType().Name };
        // The same Timeline asset may be bound to different scene objects by different directors.
        var target = director.GetGenericBinding(key);
        if (target != null)
        {
            entry.binding.bound = true;
            entry.binding.name = target.name;
            entry.binding.type = target.GetType().FullName;
            if (target is Component component) entry.binding.path = Hierarchy(component.transform);
            else if (target is GameObject gameObject) entry.binding.path = Hierarchy(gameObject.transform);
        }
        tracks.Add(entry);
        foreach (var clip in Items(track, "GetClips"))
        {
            var type = clip.GetType();
            entry.clips.Add(new Clip {
                name = (string)type.GetProperty("displayName").GetValue(clip),
                start = (double)type.GetProperty("start").GetValue(clip),
                duration = (double)type.GetProperty("duration").GetValue(clip)
            });
        }
        foreach (var child in Items(track, "GetChildTracks")) ReadTrack(director, child, tracks);
    }

    static Report Inspect(Scene scene)
    {
        if (!scene.IsValid() || !scene.isLoaded) throw new InvalidOperationException("No active scene to inspect.");
        var report = new Report { scene = scene.path, rootCount = scene.rootCount };
        foreach (var root in scene.GetRootGameObjects())
        {
            foreach (var camera in root.GetComponentsInChildren<Camera>(true))
                report.cameras.Add(new CameraInfo {
                    name = camera.name, path = Hierarchy(camera.transform), enabled = camera.enabled,
                    depth = camera.depth, fieldOfView = camera.fieldOfView, orthographic = camera.orthographic
                });
            foreach (var animator in root.GetComponentsInChildren<Animator>(true))
                report.animators.Add(new AnimatorInfo {
                    name = animator.name, path = Hierarchy(animator.transform),
                    controller = animator.runtimeAnimatorController ? AssetDatabase.GetAssetPath(animator.runtimeAnimatorController) : ""
                });
            foreach (var director in root.GetComponentsInChildren<PlayableDirector>(true))
            {
                var asset = director.playableAsset;
                var duration = director.duration;
                var info = new DirectorInfo {
                    name = director.name, path = Hierarchy(director.transform),
                    asset = asset ? asset.name : "", assetPath = asset ? AssetDatabase.GetAssetPath(asset) : "",
                    duration = double.IsNaN(duration) || double.IsInfinity(duration) ? 0 : duration
                };
                if (asset && asset.GetType().FullName == "UnityEngine.Timeline.TimelineAsset")
                    foreach (var track in Items(asset, "GetRootTracks")) ReadTrack(director, track, info.tracks);
                report.directors.Add(info);
            }
        }
        return report;
    }

    [MenuItem("Tools/OpenFilm/Export Active Scene Report")]
    public static void Run()
    {
        var scene = SceneManager.GetActiveScene();
        string output;
        if (Application.isBatchMode)
        {
            output = Environment.GetEnvironmentVariable("OPENFILM_REPORT");
            var path = Environment.GetEnvironmentVariable("OPENFILM_SCENE");
            if (string.IsNullOrEmpty(output) || !Path.IsPathRooted(output) ||
                string.IsNullOrEmpty(path) || !path.StartsWith("Assets/", StringComparison.Ordinal) ||
                !path.EndsWith(".unity", StringComparison.OrdinalIgnoreCase) || path.Contains("\\") || path.Contains("/../"))
                throw new ArgumentException("Expected an Assets scene path and an absolute report path.");
            scene = EditorSceneManager.OpenScene(path, OpenSceneMode.Single);
        }
        else
        {
            output = Path.Combine(Path.GetTempPath(), "openfilm-unity-" + Guid.NewGuid().ToString("N") + ".json");
        }
        var json = JsonUtility.ToJson(Inspect(scene), true);
        using (var stream = new FileStream(output, FileMode.CreateNew, FileAccess.Write))
        using (var writer = new StreamWriter(stream, new UTF8Encoding(false))) writer.Write(json);
        Debug.Log("OpenFilm scene report saved to " + output);
        if (!Application.isBatchMode) EditorUtility.DisplayDialog("OpenFilm scene report", output, "OK");
    }
}
