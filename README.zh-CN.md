<h1 align="center">FuturEvoCut</h1>

<p align="center"><b>开源剪映平替：人可以剪，AI 也可以剪。</b><br>
素材不出本机 · 中文优先 · 内置 MCP · 基于 <a href="https://github.com/heygen-com/hyperframes">HyperFrames</a> 构建</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="许可证：Apache-2.0"></a> ·
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="状态：早期开发中">
</p>

> [!IMPORTANT]
> **FuturEvoCut 还在早期开发阶段（pre-alpha）。** 编辑器已经能跑：打开 9:16 竖屏工程、预览、导出 MP4，有了第一版中文界面。简易模式、中文字幕和 MCP 服务是下一步。点 Star 或 Watch 关注进展。

<p align="center"><img src="docs/screenshot-zh.png" alt="FuturEvoCut 中文界面，打开了一个 9:16 竖屏工程" width="860"></p>

## 试用

需要 [Node.js](https://nodejs.org) 22.19 以上版本和 [FFmpeg](https://ffmpeg.org)。

```bash
git clone https://github.com/FuturEvoLab/futurevocut.git
cd futurevocut
npm install
npm start -- my-video
```

会在 `my-video/` 里新建一个 9:16 竖屏工程，并在 http://localhost:4646 打开编辑器。可选参数：`--landscape` 横屏 16:9、`--port <端口>`、`--no-open` 不自动打开浏览器。顶栏可以切换中文 / English。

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
| AI 能直接改时间轴（MCP） | ✅ 本地、免费 | ❌ | 计划中（正在重写） | ✅ 浏览器内 WebMCP；托管 MCP 扣积分 |
| 中文字幕和界面 | ✅ 目标 | ✅ | ❌ | ❌ |
| 完全离线可用 | ✅ 目标 | ❌ | ✅ | ✅（本地命令行） |

*对比截至 2026 年 12 月，有误欢迎指正。*

## 路线图

- [x] **阶段 0**：FuturEvoCut 外壳里跑起 HyperFrames Studio；一条命令启动；默认 9:16；第一版中文界面；关闭使用统计
- [ ] **阶段 1**：简易模式（素材 · 文字 · 音频 · 字幕 · 导出）、中文界面、9:16 预设、中文语音转字幕
- [ ] **阶段 2**：本地 MCP 服务，人和 AI 改同一个工程；导入剪映 / CapCut 草稿
- [ ] **阶段 3**：模板库、各平台发布素材包、向 HyperFrames 官方贡献代码

## 隐私

FuturEvoCut 在你自己的电脑上运行。它关闭了 HyperFrames Studio 的使用统计和反馈弹窗，也不显示、不加载 HeyGen 桌面应用的推广内容。目前已知的一个例外：新工程会从公共 CDN（cdn.jsdelivr.net）加载 GSAP 动画库，改成本地打包已列入阶段 1。

## 基于 HyperFrames 构建

FuturEvoCut 的编辑器、播放器和渲染器使用开源的 [HyperFrames](https://github.com/heygen-com/hyperframes)（Apache-2.0）。FuturEvoCut 是 FuturEvoLab 的独立项目，**与 HeyGen 没有关联，也未获其背书**。HyperFrames、HeyGen、剪映、CapCut 是各自所有者的商标。我们做的修复和功能，只要合适都会回馈给官方。

## 参与

欢迎提想法、报问题和提交 PR。比小修复更大的改动，请先开一个 [Issue](../../issues) 讨论做法。

## 许可证

[Apache-2.0](LICENSE) © 2026 FuturEvoLab。第三方声明见 [NOTICE](NOTICE)。
