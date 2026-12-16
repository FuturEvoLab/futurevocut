<h1 align="center">FuturEvoCut</h1>

<p align="center"><b>An open-source CapCut alternative that both people and AI agents can edit.</b><br>
Local-first · Chinese-first · MCP built in · Built on <a href="https://github.com/heygen-com/hyperframes">HyperFrames</a></p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a> ·
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="Status: pre-alpha">
</p>

> [!IMPORTANT]
> **FuturEvoCut is in early development and is not usable yet.** This repository holds the plan and the first scaffolding. Star or watch it to follow along.

## Why

- **CapCut-simple editing, no paywall.** Open the app, drop in clips, cut, add text and captions, export. Vertical 9:16 by default.
- **You and your AI agent edit the same project.** A local MCP server lets Claude Code, Codex, Cursor and other agents trim clips, add captions and change styles on the timeline you are looking at, and you can take over at any moment.
- **Your footage never leaves your computer.** No account, no upload, no credits.
- **Chinese-first.** Chinese UI, Chinese speech-to-captions, Chinese fonts and caption styles, presets for Douyin, WeChat Channels, Xiaohongshu, TikTok, Reels and Shorts.

## How it compares

| | FuturEvoCut (planned) | CapCut | OpenCut | HyperFrames Studio |
|---|---|---|---|---|
| Open source | ✅ Apache-2.0 | ❌ | ✅ MIT | ✅ Apache-2.0 (desktop app closed) |
| Free, no account | ✅ | Some features need Pro | ✅ | Local CLI yes; app and cloud need a HeyGen account |
| CapCut-style simple mode | ✅ goal | ✅ | ✅ | Pro-oriented |
| AI agents can edit the timeline (MCP) | ✅ local, free | ❌ | Planned (rewrite in progress) | ✅ WebMCP in browser; hosted MCP uses credits |
| Chinese captions and UI | ✅ goal | ✅ | ❌ | ❌ |
| Runs fully offline | ✅ goal | ❌ | ✅ | ✅ (local CLI) |

*Comparison as of December 2026. Corrections welcome.*

## Roadmap

- [ ] **Phase 0** — Run HyperFrames Studio inside a FuturEvoCut shell; project scaffolding
- [ ] **Phase 1** — Simple mode (media · text · audio · captions · export), Chinese UI, 9:16 presets, Chinese speech-to-captions
- [ ] **Phase 2** — Local MCP server: people and agents edit the same project; import CapCut / JianYing drafts
- [ ] **Phase 3** — Template library, platform publish packs, upstream contributions to HyperFrames

## Built on HyperFrames

FuturEvoCut uses the open-source [HyperFrames](https://github.com/heygen-com/hyperframes) packages (Apache-2.0) for its editor, player and renderer. FuturEvoCut is an independent project by FuturEvoLab and is **not affiliated with or endorsed by HeyGen**. HyperFrames, HeyGen, CapCut and JianYing are trademarks of their respective owners. We send fixes and features we build back upstream whenever they fit.

## Contributing

Ideas and feedback are welcome in [Issues](../../issues). Code contributions will open once Phase 0 lands.

## License

[Apache-2.0](LICENSE) © 2026 FuturEvoLab. See [NOTICE](NOTICE) for third-party attributions.
