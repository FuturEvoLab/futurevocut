<h1 align="center">FuturEvoCut</h1>

<p align="center"><b>开源剪映平替：人可以剪，AI 也可以剪。</b><br>
素材不出本机 · 中文优先 · 内置 MCP · 基于 <a href="https://github.com/heygen-com/hyperframes">HyperFrames</a> 构建</p>

<p align="center">
  <a href="README.md">English</a> ·
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="许可证：Apache-2.0"></a> ·
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="状态：早期开发中">
</p>

> [!IMPORTANT]
> **FuturEvoCut 还在早期开发阶段，目前还不能用。** 这个仓库里放的是规划和最初的框架。点 Star 或 Watch 可以关注进展。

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

- [ ] **阶段 0**：在 FuturEvoCut 外壳里跑起 HyperFrames Studio，搭好项目框架
- [ ] **阶段 1**：简易模式（素材 · 文字 · 音频 · 字幕 · 导出）、中文界面、9:16 预设、中文语音转字幕
- [ ] **阶段 2**：本地 MCP 服务，人和 AI 改同一个工程；导入剪映 / CapCut 草稿
- [ ] **阶段 3**：模板库、各平台发布素材包、向 HyperFrames 官方贡献代码

## 基于 HyperFrames 构建

FuturEvoCut 的编辑器、播放器和渲染器使用开源的 [HyperFrames](https://github.com/heygen-com/hyperframes)（Apache-2.0）。FuturEvoCut 是 FuturEvoLab 的独立项目，**与 HeyGen 没有关联，也未获其背书**。HyperFrames、HeyGen、剪映、CapCut 是各自所有者的商标。我们做的修复和功能，只要合适都会回馈给官方。

## 参与

想法和反馈欢迎提到 [Issues](../../issues)。阶段 0 完成后开放代码贡献。

## 许可证

[Apache-2.0](LICENSE) © 2026 FuturEvoLab。第三方声明见 [NOTICE](NOTICE)。
