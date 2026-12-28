// After Effects > File > Scripts > Run Script File. Reads only the active composition.
(function (studio) {
    // ExtendScript hosts do not consistently supply JSON.stringify. Escape each
    // UTF-16 code unit so the ASCII length is also the UTF-8 byte length.
    function quote(text) {
        return '"' + text.replace(/["\\\x00-\x1f\x7f-\uffff]/g, function (character) {
            return "\\u" + ("0000" + character.charCodeAt(0).toString(16)).slice(-4);
        }) + '"';
    }

    function encode(value) {
        if (value === null) return "null";
        if (typeof value === "string") return quote(value);
        if (typeof value === "boolean" || (typeof value === "number" && isFinite(value))) return String(value);
        var parts = [], key;
        if (value instanceof Array) {
            for (var i = 0; i < value.length; i++) parts.push(encode(value[i]));
            return "[" + parts.join(",") + "]";
        }
        if (typeof value !== "object") throw new Error("Unsupported report value.");
        for (key in value) {
            if (value.hasOwnProperty(key)) parts.push(quote(key) + ":" + encode(value[key]));
        }
        return "{" + parts.join(",") + "}";
    }

    function sourceOf(layer) {
        if (!(layer instanceof AVLayer)) return null;
        var item = layer.source;
        if (!item) return null;
        if (item instanceof CompItem) return {name: item.name, type: "composition", file: null, missing: false};
        if (!(item instanceof FootageItem)) return null;
        var file = item.file;
        return {name: item.name, type: "footage", file: file ? file.fsName : null, missing: item.footageMissing};
    }

    function layerType(layer) {
        if (layer instanceof CameraLayer) return "camera";
        if (layer instanceof LightLayer) return "light";
        if (layer instanceof TextLayer) return "text";
        if (layer instanceof ShapeLayer) return "shape";
        if (layer.nullLayer) return "null";
        if (layer instanceof AVLayer && layer.adjustmentLayer) return "adjustment";
        return "av";
    }

    function snapshot(project, comp) {
        var camera = comp.activeCamera;
        var layers = [];
        for (var i = 1; i <= comp.numLayers; i++) {
            var layer = comp.layer(i);
            layers.push({
                index: i, name: layer.name, type: layerType(layer),
                inPoint: layer.inPoint, outPoint: layer.outPoint, startTime: layer.startTime,
                enabled: layer.enabled, solo: layer.solo, active: layer.activeAtTime(comp.time),
                parentIndex: layer.parent ? layer.parent.index : null, source: sourceOf(layer)
            });
        }
        return {
            connector: "after-effects", source: "editor", editorVersion: app.version,
            project: project.file ? project.file.fsName : null,
            composition: {
                name: comp.name, width: comp.width, height: comp.height, frameRate: comp.frameRate,
                duration: comp.duration, time: comp.time, displayStartTime: comp.displayStartTime,
                workAreaStart: comp.workAreaStart, workAreaDuration: comp.workAreaDuration,
                activeCameraIndex: camera ? camera.index : null
            },
            layers: layers
        };
    }

    if (studio) return studio(snapshot, encode);
    try {
        var project = app.project;
        var comp = project && project.activeItem;
        if (!(comp instanceof CompItem)) {
            alert("OpenFilm: Select a single composition in After Effects, then run this script again.");
            return;
        }
        var data = encode(snapshot(project, comp));
        if (data.length > 4 * 1024 * 1024 - 4096) throw new Error("Report exceeds the 4 MiB limit.");
        var suffix = new Date().getTime() + "-" + Math.floor(Math.random() * 1000000000);
        var output = new File(Folder.temp.fullName + "/openfilm-after-effects-" + suffix + ".json");
        if (output.exists) throw new Error("The temporary filename already exists. Run the script again.");
        output.encoding = "UTF-8";
        if (!output.open("w")) {
            throw new Error("Cannot write to the temporary folder. Check the script file-writing permission in Scripting & Expressions.");
        }
        var written = false, closed = false;
        try {
            written = output.write(data);
        } finally {
            closed = output.close();
        }
        if (!written || !closed) throw new Error("Could not finish writing the report.");
        alert("OpenFilm report\n" + output.fsName);
    } catch (error) {
        alert("OpenFilm: " + error.toString());
    }
})(/* OpenFilm studio */ null);
