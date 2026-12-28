// Entry points for a trusted Unity project. Only the editor launched by OpenFilm
// starts polling. A normal editor opening the same project never listens.
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

public static class OpenFilmSession
{
    const string State = "OpenFilm.SessionDirectory";
    static readonly int Pid = System.Diagnostics.Process.GetCurrentProcess().Id;
    static string Project => Path.GetFullPath(Path.GetDirectoryName(Application.dataPath));
    static string folder;
    static double nextPoll;
    static bool busy;
    // OpenFilm writes this file to end the render under way. Null when no request came from it.
    internal static string CancelFile;

    [Serializable] class Request
    {
        public string project, job_id, action;
        public double deadline;
    }

    [Serializable] class Ready
    {
        public string connector = "unity", project = Project, unityVersion = Application.unityVersion, session;
        public int pid = Pid;
        public bool launched = true;
    }

    [Serializable] class Routing
    {
        public int pid = Pid;
        public string source, job_id;
    }

    [Serializable] class Status : Routing
    {
        public string connector = "unity", project = Project, action, error;
        public bool closed;
    }

    static void Publish(string file, string json)
    {
        string temp = Path.Combine(Path.GetDirectoryName(file), Guid.NewGuid().ToString("N") + ".tmp");
        try
        {
            File.WriteAllText(temp, json, new UTF8Encoding(false));
            File.Move(temp, file);
        }
        finally { File.Delete(temp); }
    }

    static void RequireClean()
    {
        if (EditorApplication.isPlayingOrWillChangePlaymode || EditorApplication.isCompiling || EditorApplication.isUpdating)
            throw new InvalidOperationException("Stop Play mode and wait for Unity to finish importing or compiling.");
        string message = "Save or discard unsaved changes in Unity first.";
        var prefab = PrefabStageUtility.GetCurrentPrefabStage();
        if (prefab != null && prefab.scene.isDirty) throw new InvalidOperationException(message);
        for (int i = 0; i < SceneManager.sceneCount; i++)
            if (SceneManager.GetSceneAt(i).isDirty) throw new InvalidOperationException(message);
        foreach (var asset in Resources.FindObjectsOfTypeAll<UnityEngine.Object>())
        {
            if (!asset || !EditorUtility.IsPersistent(asset) || !EditorUtility.IsDirty(asset)) continue;
            string path = AssetDatabase.GetAssetPath(asset);
            if (path.StartsWith("Assets/", StringComparison.Ordinal) || path.StartsWith("ProjectSettings/", StringComparison.Ordinal))
                throw new InvalidOperationException(message + " " + path);
        }
    }

    static bool Dispatch(string json, Request request, bool live, string output)
    {
        var status = new Status { job_id = request.job_id, action = request.action, source = live ? "editor" : "batch" };
        string result;
        try
        {
            if (!String.Equals(Path.GetFullPath(request.project), Project, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The request targets another Unity project.");
            if (live)
            {
                if (!(request.deadline > DateTimeOffset.UtcNow.ToUnixTimeSeconds()))
                    throw new InvalidOperationException("Expired request. Close any modal dialogs and retry.");
                RequireClean();
            }
            if (request.action == "close_editor" && live && folder == SessionState.GetString(State, ""))
            {
                status.closed = true;
                result = JsonUtility.ToJson(status);
            }
            else
            {
                switch (request.action)
                {
                    case "create_shot": case "edit_shot": case "inspect_shot": case "render_shot": break;
                    default: throw new InvalidOperationException("Unknown Unity shot operation.");
                }
                // Keep optional fields and array values intact across the transport.
                string payload = OpenFilmShot.Execute(json, live).Trim();
                if (!payload.StartsWith("{") || !payload.EndsWith("}"))
                    throw new InvalidDataException("Unity returned an invalid shot report.");
                string routing = JsonUtility.ToJson(new Routing { job_id = request.job_id, source = status.source });
                result = payload.Substring(0, payload.Length - 1) + "," + routing.Substring(1);
            }
        }
        catch (Exception error)
        {
            status.error = error.Message;
            result = JsonUtility.ToJson(status);
        }
        Publish(output, result);
        return status.closed;
    }

    public static void Run()
    {
        if (!Application.isBatchMode) throw new InvalidOperationException("Expected a Unity batch process.");
        string json = File.ReadAllText(Environment.GetEnvironmentVariable("OPENFILM_UNITY_INPUT"));
        Dispatch(json, JsonUtility.FromJson<Request>(json), false, Environment.GetEnvironmentVariable("OPENFILM_REPORT"));
    }

    public static void Open()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-executeMethod");
        string path = Environment.GetEnvironmentVariable("OPENFILM_SESSION_DIR");
        if (Application.isBatchMode || index < 0 || index + 1 >= args.Length || args[index + 1] != "OpenFilmSession.Open" ||
            String.IsNullOrEmpty(path) || !Path.IsPathRooted(path) || !Directory.Exists(path) ||
            !Regex.IsMatch(Path.GetFileName(path), "[a-f0-9]{32}$"))
            throw new InvalidOperationException("Open a new session with the OpenFilm open_editor tool.");
        Environment.SetEnvironmentVariable("OPENFILM_SESSION_DIR", null);
        var ready = new Ready { session = path.Substring(path.Length - 32) };
        Publish(Path.Combine(path, "ready.json"), JsonUtility.ToJson(ready));
        SessionState.SetString(State, path);
        Restore();
    }

    [InitializeOnLoadMethod]
    static void Restore()
    {
        if (Application.isBatchMode) return;
        folder = SessionState.GetString(State, "");
        if (folder.Length == 0 || !File.Exists(Path.Combine(folder, "ready.json"))) return;
        EditorApplication.update -= Tick;
        EditorApplication.update += Tick;
        EditorApplication.quitting -= Disconnect;
        EditorApplication.quitting += Disconnect;
    }

    static void Disconnect()
    {
        EditorApplication.update -= Tick;
        EditorApplication.quitting -= Disconnect;
        SessionState.EraseString(State);
        File.Delete(Path.Combine(folder, "ready.json"));
    }

    static void Tick()
    {
        if (busy || EditorApplication.timeSinceStartup < nextPoll) return;
        nextPoll = EditorApplication.timeSinceStartup + 0.1;
        string input = Path.Combine(folder, "request.json");
        if (!File.Exists(input)) return;
        string working = Path.Combine(folder, "working.json");
        try { File.Move(input, working); }
        catch (IOException) { return; } // Withdrawn before this editor claimed it.
        busy = true;
        bool close = false;
        try
        {
            string json = File.ReadAllText(working);
            var request = JsonUtility.FromJson<Request>(json);
            if (request == null || !Regex.IsMatch(request.job_id ?? "", "^[a-f0-9]{32}$")) return;
            CancelFile = Path.Combine(folder, request.job_id + ".cancel");
            close = Dispatch(json, request, true, Path.Combine(folder, request.job_id + ".json"));
        }
        finally
        {
            if (CancelFile != null) File.Delete(CancelFile);
            CancelFile = null;
            File.Delete(working);
            busy = false;
        }
        if (close)
        {
            Disconnect();
            EditorApplication.Exit(0);
        }
    }
}
