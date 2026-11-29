# 快速开始

## 1. 添加 Skill

```
npx skills add openfilm/openfilm
```

它教会 Claude Code、Codex、Cursor 和其他支持 Skill 的智能体用 OpenFilm 做影片。

## 2. 告诉你的智能体

在一个文件夹里打开你的编程智能体，让它做一个视频：

```
给我的 CLI 做一个 20 秒的发布视频，加上音乐。
```

说清楚视频讲什么；如果有文件，也一起给它：视频素材、音乐、logo、脚本。智能体会运行 `npx openfilm`，读它打印出来的手册，然后写出影片：`film.html`、它的页面和素材。不支持 Skill 的智能体，只要你说“用 npx openfilm 做一个视频”，也会这样做。

## 3. 在 Studio 里观看和编辑

智能体会用 `npx openfilm open` 在 Studio 里打开影片。Studio 在你的电脑上运行，并在浏览器里打开。它跟着智能体走：智能体保存的每个文件，几秒内就会显示出来。

点画面里的任何东西都能修改：文字、颜色、位置、大小。在时间轴上修剪和移动片段。你的修改会写进 `film.html`，所以智能体也能看到，并在此基础上继续工作。

自己打开 Studio：

```
npx openfilm open
```

## 4. 渲染

```
npx openfilm render
```

MP4 保存在 `film.html` 旁边，以文件夹命名。加 `--4k` 输出 3840 px 宽的画面，加 `--fps 60` 提高帧率。

## 继续

用平常的话提出修改：“把标题放大”“第三个镜头卡在节拍上剪”“加一张路线地图”。智能体修改的就是你在 Studio 里编辑的同一批文件。
