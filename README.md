<h1 align="center">FuturEvoCut</h1>

<p align="center"><b>An open-source CapCut alternative that both people and AI agents can edit.</b><br>
Local-first · Chinese-first · MCP built in · Built on <a href="https://github.com/heygen-com/hyperframes">HyperFrames</a></p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a> ·
  <img src="https://img.shields.io/badge/status-pre--alpha-orange" alt="Status: pre-alpha">
</p>

> [!IMPORTANT]
> **FuturEvoCut is in early development (pre-alpha).** You can import media, add text, turn Chinese speech into captions on your own computer, switch between Douyin / Xiaohongshu / Bilibili canvas sizes and export MP4, all offline. Claude Code, Codex, Cursor and other agents can edit the same project with you over MCP. Star or watch to follow along.

<p align="center"><img src="docs/screenshot-zh.png" alt="FuturEvoCut editor in Chinese: a vertical project with a video, a title and generated Chinese captions" width="860"></p>

## Try it

Needs [Node.js](https://nodejs.org) 22.19+ and [FFmpeg](https://ffmpeg.org).

```bash
git clone https://github.com/FuturEvoLab/futurevocut.git
cd futurevocut
npm install
npm start -- my-video
```

This creates an empty 9:16 project in `my-video/` and opens the editor at http://localhost:4646. Options: `--landscape` for 16:9, `--port <n>`, `--no-open`. Switch between Chinese and English in the top bar.

The quick bar above the editor is simple mode:

- **Import media**: videos, images and music, placed one after another from the playhead
- **Add text**: three seconds of text at the playhead
- **Cut pauses** (CapCut's 智能剪口播): finds the speech on your computer and cuts the pauses between, in one click; text and captions follow their words and later clips close up
- **Background music**: pick a song and it fills the video (repeating if short), fades in and out, and dips whenever someone speaks
- **Transitions**: dissolve, push, wipe, zoom, circle, spin, blur, glitch, flash, dip to black. The two shots really overlap (using spare footage, so the shot after the cut keeps its timing and sound, and the sound crossfades); on every cut, mixed, or per cut; hover a swatch to see it play
- **Picture**: position, scale, rotation, opacity, flip, crop, fit / fill, all keyframeable; **picture in picture**; a **blurred background** for landscape footage in a vertical video; **reverse** and **freeze frame**
- **Clip animations**: 11 in, 9 out, 5 combo (breathe, swing, wobble, spin, float)
- **Filters and adjustments**: vivid, film, B&W, retro, warm, cool, Japanese, cyber, teal-orange, faded, with strength; brightness, contrast, saturation, warmth; for every shot or the selected one
- **Picture effects** (18, in 5 groups): camera (shake, heartbeat, push-in, impact), glitch (tearing with RGB split, chromatic aberration, VHS), light (flash, light leak, dreamy glow, lens flare, vignette), retro (old film, film grain, letterbox), atmosphere (bokeh, snow, sparkles). On their own effects track (move and trim them like clips); they stack
- **Text animations**: typewriter, pop, rise, bounce, blur in, letter by letter, wave
- **Text looks**: big title, variety-show outline, banner, corner label, subtitle
- **Captions**: recognises Chinese speech on your computer and puts the captions on their own track, in 5 looks (classic, variety-show yellow, boxed, bouncy pop, soft) with position and size
- **Canvas**: vertical 9:16 (Douyin, WeChat Channels, Kuaishou, Shorts, Reels), Xiaohongshu 3:4, square 1:1, horizontal 16:9 (Bilibili, YouTube)
- **Export**: MP4

The Simple / Pro switch on the right brings back the code, catalog, variables and blur panels.

### Speech models for captions

Recognition runs on your computer; your footage is never uploaded. The first time you make captions, FuturEvoCut downloads a speech model to `~/.cache/futurevocut/models` (from Hugging Face, or hf-mirror.com when Hugging Face can't be reached).

| Engine | Size | Chinese | License |
|---|---|---|---|
| Whisper small (default) | ~360 MB | Good; sometimes picks the wrong homophone | MIT |
| SenseVoice small | ~230 MB | More accurate, ~10× faster, adds punctuation | FunASR Model License: commercial use allowed with attribution, keep the model name |

## Edit with your AI agent (MCP)

While the editor is open, Claude Code, Codex, Cursor and other agents can edit the project you are looking at through MCP. Changes show up live, the status lamp in the top bar says what the agent is doing, and every step goes into the editor's history under the agent's name, so you can undo it or take over at any time.

**Claude Code**

```bash
claude mcp add --transport http futurevocut http://localhost:4646/mcp
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.futurevocut]
url = "http://localhost:4646/mcp"
```

**Cursor** (`~/.cursor/mcp.json`)

```json
{ "mcpServers": { "futurevocut": { "url": "http://localhost:4646/mcp" } } }
```

For agents that only start servers as a command, use `node <futurevocut folder>/bin/futurevocut.mjs mcp`; it forwards to the running editor.

Then just ask, e.g. "cut the video at 5 s, put a title over the second half, make Chinese captions, fix the misheard words and show me a frame".

| Tool | What it does |
|---|---|
| `get_project` | Canvas, length and every clip |
| `get_selection` | What you have selected in the editor |
| `view_frame` | A picture of any moment, so the agent can check its work |
| `add_media` · `add_text` | Add video, images, audio, text |
| `update_clip` · `split_clip` · `delete_clip` | Move, trim, speed, volume, text and style; split; delete |
| `set_canvas` | Douyin / Xiaohongshu / Bilibili sizes |
| `make_captions` · `get_captions` · `set_captions` | On-device Chinese captions; read and fix them |
| `set_background_music` · `remove_background_music` | Music that dips under speech |
| `add_transitions` · `set_cut_transition` | Transitions at every cut (or mixed), or at one cut |
| `set_transition` | How one clip (e.g. a title) comes in or goes out |
| `set_filter` | Filters and brightness / contrast / saturation / warmth |
| `add_effect` | Picture effects (shake, grain, VHS…) |
| `set_text_animation` | Text entrance animations |
| `set_clip_transform` | Position, scale, rotation, opacity, flip, crop; keyframes |
| `get_clip_motion` / `remove_keyframe` | Read a clip's placement and keyframes; remove keyframes |
| `set_clip_animation` | Clip in / out / combo animations |
| `set_background` | Blurred background or canvas colour |
| `reverse_clip` / `freeze_frame` | Reverse; freeze frame |
| `remove_pauses` | Cut the pauses between speech |
| `set_caption_style` | Caption look, position and size |
| `undo` | Undo the agent's own last edit |
| `export_video` | Render an MP4 |

The MCP endpoint only accepts connections from this computer; web pages cannot call it.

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
| AI agents can edit the timeline (MCP) | ✅ local, free, available now | ❌ | Planned (rewrite in progress) | ✅ WebMCP in browser; hosted MCP uses credits |
| Chinese captions and UI | ✅ goal | ✅ | ❌ | ❌ |
| Runs fully offline | ✅ goal | ❌ | ✅ | ✅ (local CLI) |

*Comparison as of December 2026. Corrections welcome.*

## Roadmap

- [x] **Phase 0** — HyperFrames Studio inside a FuturEvoCut shell; one-command start; 9:16 by default; first Chinese UI; analytics off
- [x] **Phase 1** — Simple mode (media · text · audio · captions · export), fuller Chinese UI, platform canvas presets, on-device Chinese speech-to-captions, fully offline preview
- [x] **Phase 2a** — Local MCP server: people and agents edit the same project; every agent step can be undone from the history
- [ ] **Phase 2b** — Import CapCut / JianYing drafts
- [ ] **Phase 3** — Template library, platform publish packs, upstream contributions to HyperFrames

## Development

```bash
npm test        # about a second; no editor or browser needed
npm run typecheck
```

## Privacy

FuturEvoCut runs on your computer. It turns off HyperFrames Studio's usage analytics and feedback prompts, and does not show or load HeyGen's desktop-app promotions. The GSAP animation library loads from your computer, not a CDN. The only download is the speech model, the first time you make captions.

## Built on HyperFrames

FuturEvoCut uses the open-source [HyperFrames](https://github.com/heygen-com/hyperframes) packages (Apache-2.0) for its editor, player and renderer. FuturEvoCut is an independent project by FuturEvoLab and is **not affiliated with or endorsed by HeyGen**. HyperFrames, HeyGen, CapCut and JianYing are trademarks of their respective owners. We send fixes and features we build back upstream whenever they fit.

## Contributing

Ideas, bug reports and pull requests are welcome. For anything larger than a small fix, open an [issue](../../issues) first so we can agree on the approach.

## License

[Apache-2.0](LICENSE) © 2026 FuturEvoLab. See [NOTICE](NOTICE) for third-party attributions.
