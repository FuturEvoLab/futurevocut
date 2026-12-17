<h1 align="center">FuturEvoCut</h1>

<p align="center"><b>开源剪映平替：人可以剪，AI 也可以剪。</b><br>
素材不出本机 · 中文优先 · 内置 MCP · 基于 <a href="https://github.com/heygen-com/hyperframes">HyperFrames</a> 构建</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="许可证：Apache-2.0"></a> ·
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="状态：早期开发中">
</p>

> [!IMPORTANT]
> **FuturEvoCut 还在早期开发阶段（pre-alpha）。** 已经可以：导入素材、加文字、本机识别中文语音生成字幕、切换抖音 / 小红书 / B 站画布尺寸、导出 MP4，全程离线；Claude Code、Codex、Cursor 等 AI 助手可以通过 MCP 和你一起剪同一个工程。点 Star 或 Watch 关注进展。

<p align="center"><img src="docs/screenshot-zh.png" alt="FuturEvoCut 中文界面：竖屏工程里有视频、文字和自动生成的中文字幕" width="860"></p>

## 试用

需要 [Node.js](https://nodejs.org) 22.19 以上版本和 [FFmpeg](https://ffmpeg.org)。

```bash
git clone https://github.com/FuturEvoLab/futurevocut.git
cd futurevocut
npm install
npm start -- my-video
```

会在 `my-video/` 里新建一个空的 9:16 竖屏工程，并在 http://localhost:4646 打开编辑器。可选参数：`--landscape` 横屏 16:9、`--port <端口>`、`--no-open` 不自动打开浏览器。顶栏可以切换中文 / English。

编辑器上方的快捷栏就是简易模式：

- **导入素材**：视频、图片、音乐，按顺序接在播放头后面
- **加文字**：在播放头位置加一段 3 秒的文字
- **去停顿（智能剪口播）**：在你的电脑上找出说话的部分，一键剪掉中间的停顿；上面的文字和字幕跟着说话的位置走，后面的片段自动接上
- **背景音乐**：选一首，自动铺满全片（不够长会循环），开头淡入、结尾淡出；有人说话时自动压低音乐
- **转场**：叠化、推移、擦除、拉近、圆形展开、旋转、模糊叠化、故障、闪白、黑场过渡。前后两个画面真正重叠（用素材多出来的部分，后一段的画面和声音时间不变，声音也跟着交叉淡化）；可以一键加到全部剪切点、混搭，或者每个剪切点单独选；鼠标移到样式上会播放预览
- **画面**：位置、缩放、旋转、不透明度、水平/垂直翻转、裁剪、适应/填充，都能加**关键帧**让画面动起来；**画中画**；横屏放进竖屏时用**模糊背景**填满；**倒放**、**定格**
- **片段动画**：入场 11 种、出场 9 种、组合 5 种（呼吸、摇摆、晃动、旋转、漂浮）
- **滤镜和调节**：鲜艳、胶片、黑白、复古、暖阳、冷调、日系、赛博、青橙、褪色，强度可调；亮度、对比度、饱和度、色温；可用在全部画面或选中的片段
- **画面特效**（18 种，分 5 组）：镜头（震屏、心跳、镜头推近、冲击）、故障（画面撕裂加红蓝错位、色差、录像带）、光影（闪光、漏光、梦幻光晕、镜头光晕、暗角）、复古（老电影、胶片颗粒、电影宽银幕）、氛围（散景光斑、飘雪、星光闪烁）。放在单独的特效轨上，能拖动、裁剪，可以叠加使用
- **文字动画**：打字机、弹出、上浮、弹跳落下、模糊渐显、逐字弹出、波浪
- **文字样式**：大标题、综艺描边、标题条、角标、副标题
- **生成字幕**：在你的电脑上识别中文语音，字幕放在单独的字幕轨上；有 5 种样式（经典白字黑边、综艺黄字、黑底白字条、跳动花字、清新小字），可调位置和大小
- **画布**：竖屏 9:16（抖音 / 视频号 / 快手）、小红书 3:4、方形 1:1、横屏 16:9（B 站 / YouTube）
- **导出视频**：导出 MP4

右上角的「简易 / 专业」开关切到专业模式，可以显示代码、模板库、变量等高级面板。

### 中文字幕用的语音模型

识别在本机完成，素材不会上传。第一次生成字幕时会下载语音模型到 `~/.cache/futurevocut/models`（Hugging Face 打不开时自动改用 hf-mirror.com），之后不用再下载。

| 引擎 | 大小 | 中文效果 | 许可 |
|---|---|---|---|
| Whisper small（默认） | 约 360 MB | 较好，偶有同音字错误 | MIT，可放心商用 |
| SenseVoice small | 约 230 MB | 更准、快约 10 倍、自带标点 | FunASR 模型许可：可以商用，但须注明来源并保留模型名 |

## 让 AI 助手一起剪（MCP）

编辑器开着的时候，Claude Code、Codex、Cursor 等 AI 助手可以通过 MCP 直接剪你眼前这个工程。改动会实时出现在编辑器里，顶栏状态灯会显示「Claude Code 正在……」。AI 的每一步都会记进编辑器的历史，标明是哪个助手做的，你随时可以撤销或接手。

**Claude Code**

```bash
claude mcp add --transport http futurevocut http://localhost:4646/mcp
```

**Codex**（`~/.codex/config.toml`）

```toml
[mcp_servers.futurevocut]
url = "http://localhost:4646/mcp"
```

**Cursor**（`~/.cursor/mcp.json`）

```json
{ "mcpServers": { "futurevocut": { "url": "http://localhost:4646/mcp" } } }
```

只支持命令方式的助手，可以用 `node <futurevocut 目录>/bin/futurevocut.mjs mcp` 作为命令，它会转接到正在运行的编辑器。

然后直接跟 AI 说，比如：「把视频在 5 秒处剪开，后半段加一句『人和 AI 一起剪』，生成字幕，把识别错的字改掉，截一帧给我看看」。

| 工具 | 作用 |
|---|---|
| `get_project` | 读取画布、时长和每个片段 |
| `get_selection` | 你在编辑器里选中的元素 |
| `view_frame` | 截取某一时刻的画面，AI 能看到效果 |
| `add_media` · `add_text` | 加视频、图片、音频、文字 |
| `update_clip` · `split_clip` · `delete_clip` | 移动、裁剪、变速、音量、改文字和样式、分割、删除 |
| `set_canvas` | 切换抖音 / 小红书 / B 站等画布尺寸 |
| `make_captions` · `get_captions` · `set_captions` | 本机生成中文字幕、读取、修改错字和时间 |
| `set_background_music` · `remove_background_music` | 背景音乐，说话时自动压低 |
| `add_transitions` · `set_cut_transition` | 全部剪切点（可混搭）或单个剪切点的转场 |
| `set_transition` | 单个片段（如标题）的进场、出场 |
| `set_filter` | 滤镜和亮度、对比度、饱和度、色温 |
| `add_effect` | 画面特效（震屏、颗粒、录像带等） |
| `set_text_animation` | 文字入场动画 |
| `set_clip_transform` | 位置、缩放、旋转、不透明度、翻转、裁剪；关键帧 |
| `get_clip_motion` / `remove_keyframe` | 读取片段的画面设置和关键帧；删除关键帧 |
| `set_clip_animation` | 片段入场、出场、组合动画 |
| `set_background` | 模糊背景或画布底色 |
| `reverse_clip` / `freeze_frame` | 倒放；定格 |
| `remove_pauses` | 剪掉说话间的停顿（智能剪口播） |
| `set_caption_style` | 换字幕样式、位置、大小 |
| `undo` | 撤销 AI 自己的上一步 |
| `export_video` | 导出 MP4 |

MCP 只接受本机连接，网页无法调用。

## 为什么做这个

- **像剪映一样简单，而且不收费。** 打开、拖进素材、剪、加字幕和文字、导出。默认竖屏 9:16。
- **你和 AI 剪的是同一个工程。** 内置本地 MCP 服务，Claude Code、Codex、Cursor 等 AI 助手可以直接在你眼前的时间轴上剪片段、加字幕、改样式，你随时可以接手。
- **素材不出本机。** 不用注册账号，不用上传，不扣积分。
- **中文优先。** 中文界面、中文语音转字幕、中文字体和花字，内置抖音、视频号、小红书、TikTok、Reels、Shorts 的尺寸预设。

## 对比

| | FuturEvoCut（规划中） | 剪映 | OpenCut | HyperFrames Studio |
|---|---|---|---|---|
| 开源 | ✅ Apache-2.0 | ❌ | ✅ MIT | ✅ Apache-2.0（桌面应用不开源） |
| 免费、不用注册 | ✅ | 部分功能要会员 | ✅ | 本地命令行可以；应用和云端要 HeyGen 账号 |
| 剪映式简易模式 | ✅ 目标 | ✅ | ✅ | 偏专业 |
| AI 能直接改时间轴（MCP） | ✅ 本地、免费，已可用 | ❌ | 计划中（正在重写） | ✅ 浏览器内 WebMCP；托管 MCP 扣积分 |
| 中文字幕和界面 | ✅ 目标 | ✅ | ❌ | ❌ |
| 完全离线可用 | ✅ 目标 | ❌ | ✅ | ✅（本地命令行） |

*对比截至 2026 年 12 月，有误欢迎指正。*

## 路线图

- [x] **阶段 0**：FuturEvoCut 外壳里跑起 HyperFrames Studio；一条命令启动；默认 9:16；第一版中文界面；关闭使用统计
- [x] **阶段 1**：简易模式（素材 · 文字 · 音频 · 字幕 · 导出）、更完整的中文界面、平台画布预设、本机中文语音转字幕、完全离线预览
- [x] **阶段 2a**：本地 MCP 服务，人和 AI 改同一个工程，AI 的每一步都能在历史里撤销
- [ ] **阶段 2b**：导入剪映 / CapCut 草稿
- [ ] **阶段 3**：模板库、各平台发布素材包、向 HyperFrames 官方贡献代码

## 开发

```bash
npm test        # 约 1 秒，不需要启动编辑器和浏览器
npm run typecheck
```

## 隐私

FuturEvoCut 在你自己的电脑上运行。它关闭了 HyperFrames Studio 的使用统计和反馈弹窗，也不显示、不加载 HeyGen 桌面应用的推广内容。GSAP 动画库从本地加载，不访问 CDN。唯一会联网的是第一次生成字幕时下载语音模型。

## 基于 HyperFrames 构建

FuturEvoCut 的编辑器、播放器和渲染器使用开源的 [HyperFrames](https://github.com/heygen-com/hyperframes)（Apache-2.0）。FuturEvoCut 是 FuturEvoLab 的独立项目，**与 HeyGen 没有关联，也未获其背书**。HyperFrames、HeyGen、剪映、CapCut 是各自所有者的商标。我们做的修复和功能，只要合适都会回馈给官方。

## 参与

欢迎提想法、报问题和提交 PR。比小修复更大的改动，请先开一个 [Issue](../../issues) 讨论做法。

## 许可证

[Apache-2.0](LICENSE) © 2026 FuturEvoLab。第三方声明见 [NOTICE](NOTICE)。
