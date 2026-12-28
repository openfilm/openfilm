// Embedded by studio.mjs in OpenFilmInspect.jsx so both paths use the same snapshot format.
function studio(snapshot, encode) {
    var job = /* OpenFilm job */ null;
    var project = app.project, comp, source, queue, module, title, panel, rule, first, second;
    var cut, frames, enter, scale, fps, duration, width, height;
    var changed = false, grouped = false;
    var result = new File(job.result), saved = new File(job.saved), movie = new File(job.movie);
    function check(ok, message) {
        if (!ok) throw new Error(message);
    }
    function report(value) {
        result.encoding = "UTF-8";
        if (result.exists || !result.open("w")) return;
        try { result.write(encode(value)); } finally { result.close(); }
    }
    // In the person's own session one Undo takes back the whole change.
    function begin() {
        changed = true;
        if (job.editor) { app.beginUndoGroup("OpenFilm shot"); grouped = true; }
    }
    function end() {
        if (grouped) { grouped = false; app.endUndoGroup(); }
    }
    // A change that failed half way: the project was saved, or empty, when it began, so nothing of the person's is lost.
    function restore() {
        if (!job.editor || !changed) return "";
        app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
        if (job.project) app.open(new File(job.project));
        else app.newProject();
        return job.project ? " The project was opened again as it was saved." : " The project is empty again.";
    }
    function empty() {
        return !project.file && !project.dirty && !project.numItems && !project.renderQueue.numItems;
    }
    function load() {
        if (job.project) {
            var input = new File(job.project);
            check(input.exists, "Missing input project.");
            if (empty()) project = app.open(input);
            check(project && project.file && !project.dirty &&
                  project.file.fsName.toLowerCase() === input.fsName.toLowerCase(),
                  "Save your work and open the exact OpenFilm project or use batch mode.");
            check(project.renderQueue.numItems === 1, "Expected the original shot render queue.");
            queue = project.renderQueue.item(1);
            comp = queue.comp;
            check(comp.name === "OpenFilm" && comp.comment === "OpenFilm motion v1" && comp.numLayers === 6,
                  "Choose an unmodified OpenFilm motion project.");
            source = comp.layer("Source").source;
            first = comp.layer("Camera A"); second = comp.layer("Camera B");
            panel = comp.layer("Plate"); rule = comp.layer("Accent"); title = comp.layer("Title");
            check(first && second && panel && rule && title && source && !source.footageMissing, "Missing layer or footage.");
        } else {
            check(empty(), "The editor has an open project or unsaved changes. Use batch mode or a new empty project.");
            var inputFile = new File(job.source);
            check(inputFile.exists, "Missing source video.");
            begin();
            var options = new ImportOptions(inputFile);
            options.sequence = false;
            options.importAs = ImportAsType.FOOTAGE;
            source = project.importFile(options);
            check(source.hasVideo && !source.mainSource.isStill, "Expected video footage.");
        }
        fps = source.frameRate;
        frames = Math.round(source.duration * fps);
        width = source.width; height = source.height;
        scale = Math.min(width / 1920, height / 1080);
        duration = frames / fps;
        check(frames >= 3 && fps > 0 && width > 0 && height > 0, "At least three frames of video are required.");
        cut = job.cutFrame || Math.floor(frames / 2);
        enter = job.enterFrames || Math.min(frames - 1, Math.max(1, Math.round(fps / 3)));
        check(cut < frames && enter < frames, "cutFrame and enterFrames must be inside the video.");
    }
    function transform(layer, name) { return layer.property("ADBE Transform Group").property(name); }
    function solid(name, color, size, y) {
        var layer = comp.layers.addShape();
        layer.name = name;
        var shapes = layer.property("ADBE Root Vectors Group");
        var rect = shapes.addProperty("ADBE Vector Shape - Rect");
        rect.property("ADBE Vector Rect Size").setValue([size[0] * scale, size[1] * scale]);
        rect.property("ADBE Vector Rect Roundness").setValue(4 * scale);
        shapes.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color").setValue(color);
        transform(layer,"ADBE Position").setValue([0,y * scale]);
        return layer;
    }
    function build() {
        comp = project.items.addComp("OpenFilm", width, height, source.pixelAspect, duration, fps);
        comp.comment = "OpenFilm motion v1";
        var video = comp.layers.add(source);
        video.name = "Source";
        video.startTime = 0; video.inPoint = 0; video.outPoint = duration;
        if (source.hasAudio) video.audioEnabled = true;
        first = comp.layers.addCamera("Camera A", [width / 2, height / 2]);
        second = comp.layers.addCamera("Camera B", [width / 2, height / 2]);
        for (var i = 0; i < 2; i++) {
            var camera = i ? second : first;
            camera.property("ADBE Camera Options Group").property("ADBE Camera Zoom").setValue(width * 1.5);
            transform(camera, "ADBE Position").setValue([width / 2, height / 2, -width * 1.5]);
            transform(camera, "ADBE Anchor Point").setValue([width / 2, height / 2, 0]);
        }
        panel = solid("Plate", [0.028,0.062,0.10], [500,94], 117);
        transform(panel,"ADBE Opacity").setValue(92);
        rule = solid("Accent", job.color, [8,60], 117);
        title = comp.layers.addText(job.title);
        title.name = "Title";
        rule.threeDLayer = true;
    }
    function animate(layer, x, y) {
        var pos = transform(layer, "ADBE Position");
        while (pos.numKeys) pos.removeKey(pos.numKeys);
        var xy = [x * scale, y * scale], start = [(x - 110) * scale, y * scale];
        if (layer.threeDLayer) { xy.push(0); start.push(0); }
        pos.setValueAtTime(0, start);
        pos.setValueAtTime(enter / fps, xy);
        pos.setInterpolationTypeAtKey(2, KeyframeInterpolationType.BEZIER);
        var opacity = transform(layer, "ADBE Opacity");
        while (opacity.numKeys) opacity.removeKey(opacity.numKeys);
        opacity.setValueAtTime(0, 0);
        opacity.setValueAtTime(enter / fps, layer.name === "Plate" ? 92 : 100);
    }
    function update() {
        first.inPoint = 0; first.outPoint = cut / fps;
        second.inPoint = cut / fps; second.outPoint = duration;
        var zoom = second.property("ADBE Camera Options Group").property("ADBE Camera Zoom");
        while (zoom.numKeys) zoom.removeKey(zoom.numKeys);
        zoom.setValueAtTime(cut / fps, width * 1.5);
        zoom.setValueAtTime(duration, width * 1.515);
        var prop = title.property("ADBE Text Properties").property("ADBE Text Document");
        var doc = prop.value;
        doc.text = job.title;
        if (/^[\x20-\x7e]+$/.test(job.title)) doc.font = "Arial-BoldMT";
        doc.fontSize = 40 * scale;
        doc.applyFill = true; doc.fillColor = [1,1,1]; doc.applyStroke = false;
        doc.justification = ParagraphJustification.LEFT_JUSTIFY;
        prop.setValue(doc);
        var rect = title.sourceRectAtTime(0, false);
        if (rect.width > 388 * scale) {
            doc.fontSize = doc.fontSize * 388 * scale / rect.width;
            prop.setValue(doc);
            rect = title.sourceRectAtTime(0, false);
        }
        transform(title, "ADBE Anchor Point").setValue([rect.left,rect.top + rect.height / 2]);
        rule.property("ADBE Root Vectors Group").property("ADBE Vector Graphic - Fill")
            .property("ADBE Vector Fill Color").setValue(job.color);
        animate(panel, 330, 117); animate(rule, 108, 117); animate(title, 136, 117);
        comp.time = cut / fps;
        check(comp.activeCamera && comp.activeCamera.name === "Camera B", "Invalid camera cut.");
        comp.time = 0;
        check(comp.activeCamera && comp.activeCamera.name === "Camera A", "Invalid opening camera.");
        if (queue) queue.remove();
        queue = project.renderQueue.items.add(comp);
        module = queue.outputModule(1);
        var templates = module.templates, preset;
        for (var i = 0; i < templates.length; i++) {
            if (/^H\.264\b/i.test(templates[i]) && (!preset || /15\s*Mbps/i.test(templates[i]))) preset = templates[i];
        }
        check(preset, "A built-in H.264 output module template is required.");
        module.applyTemplate(preset);
        module = queue.outputModule(1);
        module.file = movie;
        queue.timeSpanStart = 0; queue.timeSpanDuration = duration;
        queue.render = true;
        if (job.editor) {
            comp.openInViewer();
            for (var j = 1; j <= comp.numLayers; j++) comp.layer(j).selected = false;
        }
        check(!saved.exists && !movie.exists, "Output already exists.");
        end();
        if (job.render) {
            project.renderQueue.render();
            check(queue.status === RQItemStatus.DONE && movie.exists && movie.length > 0, "Render did not finish.");
            // Rendering dirties the UI project. Store a pending queue item with
            // a new destination, not a completed job pointing at the first movie.
            queue.remove();
            queue = project.renderQueue.items.add(comp);
            queue.outputModule(1).applyTemplate(preset);
            queue.outputModule(1).file = new File(movie.parent.fsName + "/Replay.mp4");
            queue.timeSpanStart = 0; queue.timeSpanDuration = duration;
            queue.render = true;
        }
        check(!saved.exists, "Output already exists.");
        project.save(saved);
        var data = snapshot(project, comp);
        data.title = prop.value.text;
        data.cutFrame = Math.round(second.inPoint * fps);
        data.enterFrames = Math.round(transform(title, "ADBE Position").keyTime(2) * fps);
        data.frames = frames; data.hasAudio = source.hasAudio;
        data.template = preset; data.rendered = job.render;
        return data;
    }
    app.beginSuppressDialogs();
    try {
        // Fail before modifying a project when the host will not let us report.
        var ready = new File(job.ready);
        if (ready.exists || !ready.open("w") || !ready.close()) return;
        check(!saved.exists && !movie.exists, "Output already exists.");
        load();
        if (job.project) begin();
        else build();
        report(update());
    } catch (e) {
        var note = "";
        try { end(); note = restore(); } catch (failed) { note = " Close the project without saving it: the change stopped half way."; }
        report({error: e.toString() + " (JSX line " + e.line + ")" + note});
    } finally {
        app.endSuppressDialogs(false);
    }
}
