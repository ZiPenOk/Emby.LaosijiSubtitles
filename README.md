# Emby Laosiji Subtitles

在 Emby 影片详情页内完成字幕搜索、按需预览、本地/在线字幕对比、下载替换、命名保存、旧字幕清理和元数据刷新。

这个项目由两部分组成：

- Emby Server 插件：提供字幕搜索、下载、保存、本地字幕读取等后端接口。
- CustomCssJS 前端脚本：在 Emby Web 详情页“更多”按钮后插入“字幕”入口，并提供弹窗操作界面。

## 界面预览

详情页按钮：

<p>
  <img src="docs/images/button.png" alt="详情页字幕按钮" width="560">
</p>

在线字幕搜索结果：

<p>
  <img src="docs/images/search.png" alt="在线字幕搜索结果" width="760">
</p>

按需展开在线预览：

<p>
  <img src="docs/images/preview.png" alt="在线字幕按需预览" width="760">
</p>

本地字幕与在线字幕对比：

<p>
  <img src="docs/images/compare.png" alt="本地字幕和在线字幕双栏对比" width="760">
</p>

本地字幕列表与预览：

<p>
  <img src="docs/images/local.png" alt="本地字幕查看界面" width="760">
</p>

## 功能

- 在 Emby Web 影片详情页直接操作，不跳转插件页面。
- 字幕按钮优先插入到详情页主按钮区“更多”按钮后面，并使用 Emby 原生按钮风格。
- 字幕源沿用 `laosiji.js` 中的迅雷字幕接口：`https://api-shoulei-ssl.xunlei.com/oracle/subtitle`。
- 搜索只使用番号，不带语言参数；语言只用于保存字幕文件名。
- 番号提取逻辑按 `laosiji.js` 的 `extractCode/normalizeCode` 移植。
- 默认使用完整宽度展示在线字幕结果，不预留空白预览区；点击“预览”后才展开侧栏。
- 使用“在线字幕 / 本地字幕”分段视图，并在打开弹窗时自动探测本地字幕数量。
- 支持列出并预览当前影片同级目录下已有本地字幕，还可以指定一条本地字幕作为对比基准。
- 检测到可预览的本地字幕时，在线结果会出现“对比”入口；对比模式下可切换在线候选和本地基准，左右预览区会双向同步滚动。
- 对比确认在线字幕质量更高后，可点击“下载并替换”清理旧字幕并保存当前在线字幕。
- 下载前可选自动删除旧字幕。
- 保存后触发当前 Emby item 元数据刷新，并自动刷新当前详情页，让字幕下拉重新加载。
- 桌面端使用侧栏/双栏对比，手机端自动切换为全宽预览和上下对比。

## 命名规则

下载字幕时按 Emby 外挂字幕命名规则保存到影片同级目录：

```text
影片文件名去掉最后扩展名.语言码.字幕原后缀
```

示例：

```text
STCVS-048.(mp4).strm -> STCVS-048.(mp4).chs.srt
STCVS-048.(mp4).strm -> STCVS-048.(mp4).cht.ass
```

支持的语言码选项：

```text
chs, cht, chi, eng, jpn
```

## 旧字幕删除逻辑

“下载前删除旧字幕”只删除当前影片同级目录中严格匹配当前影片文件名 stem 的字幕文件。

例如影片文件是：

```text
ADN-764.(mp4).strm
```

媒体 stem 是：

```text
ADN-764.(mp4)
```

会删除：

```text
ADN-764.(mp4).srt
ADN-764.(mp4).chs.srt
ADN-764.(mp4).cht.ass
ADN-764.(mp4).zh.srt
```

不会删除：

```text
ADN-764.chs.srt
ADN-764.cht.srt
ADN-764.(mp4)-chs.srt
```

## 本地字幕预览

弹窗中的“本地”按钮会列出当前影片同级目录下匹配影片 stem 的字幕文件。

支持文本预览的扩展名：

```text
.srt, .ass, .ssa, .vtt, .smi, .sami
```

`.sub/.idx` 会被列出，但不做文本预览。

## 安装

### 1. 安装 Emby Server 插件

可直接使用仓库中的预构建 DLL：

```text
dist/Emby.LaosijiSubtitles.dll
```

安装步骤：

1. 停止 Emby Server。
2. 将 `Emby.LaosijiSubtitles.dll` 复制到 Emby 的 `plugins` 目录。
   - Windows 常见位置：`%APPDATA%\Emby-Server\programdata\plugins`
   - Docker 常见位置：`/config/plugins`
3. 启动 Emby Server。
4. 在 Emby 插件列表中确认出现 `Laosiji Subtitles`。

### 2. 安装详情页脚本

需要先安装并启用 CustomCssJS Provider 插件。

1. 打开 CustomCssJS Provider 的 JS 配置位置。
2. 粘贴或加载：

```text
customcssjs/emby-laosiji-subtitles.customcssjs.js
```

3. 刷新 Emby Web。
4. 进入影片详情页，主按钮区“更多”后面应该出现“字幕”按钮。

## 使用

1. 进入 Emby 影片详情页。
2. 点击主按钮区的“字幕”。
3. 弹窗会读取当前 item 的真实文件名、自动识别番号，并探测同级目录中的本地字幕。
4. 点击“搜索字幕”获取在线结果；默认只显示完整宽度的结果列表。
5. 点击在线结果的“预览”按需打开预览区。
6. 通过“本地字幕”标签查看已有字幕，可预览或选择一条作为对比基准。
7. 在线结果存在本地对比基准时，点击“对比”进入本地/在线双栏对比；可继续切换其他在线候选。
8. 选择保存语言码；直接点击“下载”保存，或在对比模式点击“下载并替换”。
9. 保存后插件会刷新元数据，前端会自动刷新当前详情页。

## 构建

项目默认按 Emby `4.9.1.90` 插件 API 构建：

```powershell
.\build.ps1
```

如果你的 Emby Server 版本不同，可以指定 API 包版本：

```powershell
.\build.ps1 -EmbyVersion 4.8.11.0
```

构建成功后 DLL 位于：

```text
src/bin/Release/netstandard2.1/Emby.LaosijiSubtitles.dll
```

## 项目结构

```text
customcssjs/
  emby-laosiji-subtitles.customcssjs.js
docs/
  images/
    button.png
    search.png
    preview.png
    compare.png
    local.png
dist/
  Emby.LaosijiSubtitles.dll
src/
  ApiContracts.cs
  CodeDetector.cs
  Emby.LaosijiSubtitles.csproj
  MediaItemResolver.cs
  Plugin.cs
  SubtitleApiService.cs
  ThunderSubtitleClient.cs
build.ps1
README.md
```

## 后端接口

所有接口都要求 Emby 登录认证。

```text
GET  /LaosijiSubtitles/ItemInfo?ItemId=...
GET  /LaosijiSubtitles/Search?ItemId=...&Query=...
POST /LaosijiSubtitles/Search
GET  /LaosijiSubtitles/DebugSearch?ItemId=...&Query=...
POST /LaosijiSubtitles/DebugSearch
POST /LaosijiSubtitles/Preview
GET  /LaosijiSubtitles/Local?ItemId=...
POST /LaosijiSubtitles/LocalPreview
POST /LaosijiSubtitles/Download
```

## 注意

- Emby 进程必须对影片目录有写权限。
- 如果媒体路径是 HTTP/HTTPS URL，插件无法保存同级字幕，也无法列出同级本地字幕。
- 如果 CustomCssJS 无法带上 Emby token，接口会返回 401；脚本里已经做了多种 token 读取兜底。
- Emby Web 改版后，详情页按钮插入位置可能需要微调选择器。

## 更新记录

- `0.2.0`：重设计字幕管理弹窗；预览区改为按需展开，新增在线/本地分段视图、本地对比基准、双栏字幕对比、在线候选切换和一键下载替换，并完善移动端布局与键盘/焦点状态。
- `0.1.10`：增加“本地”字幕列表和预览功能，可在同一个弹窗里对比已有本地字幕和字幕源字幕。
- `0.1.9`：字幕按钮优先插入到详情页主按钮区的“更多”按钮后面，并使用 Emby 原始 `detailButton-autotext` 按钮风格。
- `0.1.8`：恢复按钮在轨道选择表单外部独立行显示，不再向 Emby 的 `form.trackSelections` 内部插入新节点。
- `0.1.7`：字幕按钮改为插入到 Emby 详情页轨道选择表单内部，紧跟“字幕”下拉项后面。
- `0.1.6`：删除旧字幕改为严格匹配当前影片文件名 stem；修复弹窗结果列表/预览区滚动；下载保存后自动刷新当前详情页。
- `0.1.5`：字幕按钮优先插入到 Emby 详情页音视频/字幕轨道选择表单后面；下载请求增加默认开启的“下载前删除旧字幕”。
- `0.1.4`：将 Emby `IService` 返回从 `Task<T>` 改为同步 `T`，修复后端已搜索到结果但 Emby 返回 204 No Content 导致前端拿不到 JSON 的问题。
- `0.1.3`：前端搜索和诊断改用 POST JSON，后端同时支持 GET/POST，修复部分 Emby 环境下 GET 查询参数没有绑定导致后端收不到番号的问题。
- `0.1.2`：增加 Emby 日志、`/LaosijiSubtitles/DebugSearch` 诊断接口，以及详情页弹窗“诊断”按钮。
- `0.1.1`：增强迅雷字幕返回解析，兼容多种 JSON 返回结构，并增加手写 JSON 解析兜底。
