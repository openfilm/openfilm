import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectProject, resolveScene } from './offline.mjs';

const name = '场景/测试 Shot.tscn';
const path = 'res://' + name;
const simple = '[gd_scene format=3 uid="uid://main123"]\n[node name="Root" type="Node2D"]\n';
async function fixture(t, main = path) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'of-godot-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = join(dir, '工程 4');
  const file = join(project, name);
  const config = join(project, 'project.godot');
  await mkdir(join(project, '场景'), { recursive: true });
  await writeFile(config, [
    '\uFEFF; Project', 'config_version=5', '[application]', String.raw`config/name="演示 \u6444\u50cf \"A\" ; #1"`,
    main && 'run/main_scene="' + main + '"', '[display]', 'window/size/viewport_width=1920 ; authored',
    'window/size/viewport_height=1080',
  ].join('\r\n'));
  await writeFile(file, simple);
  return { dir, project, file, config };
}

test('saved scene names, cameras, animation tracks, external references and missing files are read without running scripts', async t => {
  const { project, file } = await fixture(t);
  await writeFile(join(project, '启动 script.gd'), 'throw new Error("never run this");');
  const text = String.raw`[gd_scene load_steps=5 format=3 uid="uid://main123"]
[ext_resource type="Script" path="res://启动 script.gd" id="1_demo"]
[ext_resource type="PackedScene" path="../演员 A.tscn" id="2_actor"]
[sub_resource type="Animation" id="Animation_a"]
length = 2.5
tracks/1/type = "value"
tracks/1/path = NodePath("Close:current")
tracks/1/enabled = false
tracks/1/keys = {
"values": ["first", "[node name=\"ignored\"]"], ; not a header
"times": PackedFloat32Array(0, 1)
}
tracks/0/path = NodePath("Wide")
tracks/0/type = "position_3d"
[sub_resource type="AnimationLibrary" id="Library"]
_data = {
&"推镜 \"A\"": SubResource("Animation_a")
}
[node name="Stage" type="Node3D"]
script = ExtResource("1_demo")
[node name="Wide" type="Camera3D" parent="." unique_id=555]
current = true
fov = 66.0
[node name="Close" type="Camera3D" parent="."]
fov = 38
[node name="机位" type="AnimationPlayer" parent="." groups=["A B", "C"]]
autoplay = &"Opening"
libraries/ = SubResource("Library")
[node name="Actor" parent="." instance=ExtResource("2_actor")]
`;
  await writeFile(file, text);
  const before = await readdir(project, { recursive: true });
  const data = await inspectProject({ project });
  assert.equal(data.name, '演示 摄像 "A" ; #1');
  assert.equal(data.mainScene, path);
  assert.equal(data.scene, path);
  assert.equal(data.sceneUid, 'uid://main123');
  assert.deepEqual(data.resolution, { width: 1920, height: 1080 });
  assert.equal(data.nodes.length, 5);
  assert.equal(data.nodes.at(-1).instance, '2_actor');
  assert.deepEqual(data.cameras.map(c => [c.name, c.fov]), [['Wide', 66], ['Close', 38]]);
  assert.equal(data.cameras[0].current, true);
  assert.equal(data.animationPlayers[0].autoplay, 'Opening');
  assert.equal(data.animations[0].length, 2.5);
  assert.equal(data.animations[0].name, '推镜 "A"');
  assert.deepEqual(data.animations[0].tracks, [
    { index: 0, type: 'position_3d', path: 'Wide', enabled: true },
    { index: 1, type: 'value', path: 'Close:current', enabled: false },
  ]);
  assert.deepEqual(data.resources.map(r => [r.path, r.exists]), [['res://启动 script.gd', true], ['res://演员 A.tscn', false]]);
  assert.deepEqual(data.missing, ['res://演员 A.tscn']);
  assert.deepEqual(await readdir(project, { recursive: true }), before);
  assert.equal(await readFile(file, 'utf8'), text);
});

test('UID main scenes, renamed external resources and explicit paths work without an editor cache', async t => {
  const { project, file } = await fixture(t, 'uid://main123');
  await writeFile(file, [
    '[gd_scene format=4 uid="uid://main123"]',
    '[ext_resource type="Script" uid="uid://script0" path="res://old.gd" id="1"]',
    '[sub_resource type="Animation" id="A"]', 'resource_name = "Idle"',
    '[node name="Root" type="Node2D"]', '[node name="Draw" type="Camera2D" parent="."]', 'enabled = false',
  ].join('\n'));
  await writeFile(join(project, 'new.gd'), '# renamed');
  await writeFile(join(project, 'new.gd.uid'), 'uid://script0\n');
  await mkdir(join(project, '.godot'));
  await writeFile(join(project, '.godot', 'cached.tscn'), simple);
  const data = await inspectProject({ project });
  assert.equal(data.format, 4);
  assert.equal(data.mainSceneUid, 'uid://main123');
  assert.equal(data.mainScene, path);
  assert.equal(data.cameras[0].enabled, false);
  assert.equal(data.animations[0].length, 1);
  assert.deepEqual(data.resources[0], { id: '1', type: 'Script', uid: 'uid://script0', path: 'res://new.gd', exists: true });
  assert.deepEqual(data.missing, []);
  const variants = [undefined, path, name, file, name.replace('/', '\\'), 'uid://main123'];
  if (process.platform === 'win32') variants.push(join(project.toLowerCase(), name));
  for (const scene of variants) {
    assert.deepEqual(await resolveScene({ project, scene }), { project, scene: path });
    assert.deepEqual(await inspectProject({ project, scene }), data);
  }
});

test('UID takes priority after a move even if the fallback path is reused, ignoring stale and ignored sidecars', async t => {
  const { project, file } = await fixture(t, 'uid://main123');
  await writeFile(file, [
    '; exported file', '[gd_scene version=4 uid="uid://main123"]',
    '[ext_resource type="Texture2D" uid="uid://image1" path="res://old.png" id="1"]',
    '[ext_resource type="Script" path="uid://lost" id="2"]',
    '[ext_resource type="Script" path="res://lost.gd" id="3"]',
    '[ext_resource type="Script" path="res://lost.gd" id="4"]',
    '[node name="Root" type="Node2D"]',
  ].join('\n'));
  for (const filename of ['old.png', 'moved.png']) await writeFile(join(project, filename), 'content');
  await writeFile(join(project, 'moved.png.import'), '[remap]\nuid="uid://image1"\n');
  await writeFile(join(project, 'stale.png.import'), '[remap]\nuid="uid://image1"\n');
  await writeFile(join(project, 'lost.gd.uid'), 'uid://lost');
  const ignored = join(project, 'ignored');
  await mkdir(ignored);
  await writeFile(join(ignored, '.gdignore'), '');
  await writeFile(join(ignored, 'duplicate.tscn'), simple);
  const data = await inspectProject({ project });
  assert.equal(data.mainScene, path);
  assert.equal(data.resources[0].path, 'res://moved.png');
  assert.equal(data.resources[0].exists, true);
  assert.deepEqual(data.missing, ['uid://lost', 'res://lost.gd']);
  await assert.rejects(resolveScene({ project, scene: 'uid://lost' }), /Unresolved scene UID/);
});

test('an absent, unresolved or ambiguous main scene never selects an arbitrary file', async t => {
  for (const main of ['', 'uid://absent', 'uid://main123', 'res://missing.tscn']) {
    const { project } = await fixture(t, main);
    await writeFile(join(project, 'other.tscn'), simple);
    const data = await inspectProject({ project });
    assert.equal(data.scene, null);
    if (main) assert(data.warnings.length);
    await assert.rejects(resolveScene({ project }));
    assert.equal((await inspectProject({ project, scene: path })).scene, path);
  }
});

test('binary scenes are selectable only for native inspection', async t => {
  const { project } = await fixture(t, 'res://movie.scn');
  await writeFile(join(project, 'movie.scn'), Buffer.from([0, 1, 2]));
  assert.deepEqual(await resolveScene({ project }), { project, scene: 'res://movie.scn' });
  assert.deepEqual(await resolveScene({ project, scene: join(project, 'movie.scn') }), { project, scene: 'res://movie.scn' });
  await assert.rejects(resolveScene({ project, scene: 'res://absent.scn' }), /Missing scene/);
  assert.equal((await inspectProject({ project })).scene, null);
  await assert.rejects(inspectProject({ project, scene: 'movie.scn' }), /tscn/);
});

test('reject invalid projects, missing scenes, unsupported text formats and oversized files', async t => {
  const { dir, project, file, config } = await fixture(t);
  for (const value of [null, '.', dir, config, '//host/share']) await assert.rejects(inspectProject({ project: value }));
  for (const scene of ['', false, null, 'absent.tscn', 'project.godot', 'res://missing.tscn']) {
    await assert.rejects(inspectProject({ project, scene }));
    await assert.rejects(resolveScene({ project, scene }));
  }
  for (const value of ['invalid', '[gd_scene format=3]', simple.replace('format=3', 'format=2'), simple + 'a = "bad', simple + '\0']) {
    await writeFile(file, value);
    await assert.rejects(inspectProject({ project }));
  }
  await truncate(file, 8 * 1024 * 1024 + 1);
  await assert.rejects(inspectProject({ project }), /at most/);
  await writeFile(config, 'config_version=4\n');
  await assert.rejects(inspectProject({ project }), /Godot 4/);
  await truncate(config, 1024 * 1024 + 1);
  await assert.rejects(inspectProject({ project }), /at most/);
});

test('scene and resource paths cannot escape through traversal, network locations or directory links', async t => {
  const { dir, project, file } = await fixture(t);
  const other = join(dir, 'outside');
  await mkdir(other);
  await writeFile(join(other, 'bad.tscn'), simple);
  await symlink(other, join(project, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const scene of ['res://../outside/bad.tscn', 'link/bad.tscn', join(other, 'bad.tscn'), 'res://link/hidden.scn',
    'res://C:/external/test.tscn', 'res:////server/share/test.tscn',
    '//other/share/bad.tscn', 'user://bad.tscn', 'C:bad.tscn', 'res://link/not-there.tscn']) {
    await assert.rejects(inspectProject({ project, scene }));
    await assert.rejects(resolveScene({ project, scene }));
  }
  for (const value of ['res://link/bad.tscn', 'res://../outside/bad.tscn', '../../outside/bad.tscn']) {
    await writeFile(file, simple + '[ext_resource type="PackedScene" id="1" path="' + value + '"]');
    await assert.rejects(inspectProject({ project }), /inside|links/);
  }
});
