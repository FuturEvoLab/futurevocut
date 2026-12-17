import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { Lang } from "./i18n";
import { IconCanvas, IconCaptions, IconExport, IconImport, IconMusic, IconPicture, IconSparkle, IconText, IconTransition, IconTrim, LogoMark } from "./icons";
import { PicturePanel } from "./picture";

// FuturEvoCut's deck: brand, project readout, the CapCut-style quick actions (import media,
// add text, captions, canvas size, export), status, mode and language. The buttons call
// FuturEvoCut's own /fec-api/ endpoints; the editor below picks up the changed files by itself.

type Preset = { key: string; label: string; width: number; height: number };
type Engine = { key: string; label: string; approxMB: number };
type ProjectInfo = {
  projectId: string;
  width: number;
  height: number;
  duration: number;
  clipCount: number;
  presets: Preset[];
  textStyles: Choice[];
  transitions: Choice[];
  engines: Engine[];
};
type SoundClip = { id: string; src: string; kind: string };
type Choice = { key: string; label: string };
type Look = { preset: string; position: string; size: string };
type EffectsInfo = {
  filters: { defs: string; items: { key: string; label: string; css: string }[] };
  effects: (Choice & { group: string })[];
  effectGroups: Choice[];
  textAnimations: Choice[];
};
type Cut = { from: string; to: string; at: number; type: string; label: string; duration: number | null };
type Music = { src: string; volume: number; duck: boolean; clips: string[] };
type CaptionLook = { count: number; look: Look | null; styles: Choice[]; positions: Choice[]; sizes: Choice[] };
type Job = { id: string; status: "running" | "done" | "failed"; message: string; error: string | null };
type Tone = "idle" | "busy" | "ok" | "error" | "agent";
type Activity = { who?: string; label?: string; state: string; message?: string };

async function fecApi<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/fec-api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "X-FEC": "1", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error ?? `请求失败（${res.status}）`);
  return json as T;
}

/** The playhead, in seconds, from the editor's address (#project/x?t=1.5). */
function playhead(): number {
  const query = location.hash.split("?")[1] ?? "";
  const t = Number.parseFloat(new URLSearchParams(query).get("t") ?? "0");
  return Number.isFinite(t) ? t : 0;
}

type Frames = { a: string | null; b: string | null };

/** A still from the user's own footage, or a quiet gradient when there is none yet. */
function Frame({ src, className = "", style }: { src: string | null | undefined; className?: string; style?: CSSProperties }) {
  return src ? (
    <img className={`fec-frame ${className}`} src={src} alt="" draggable={false} style={style} />
  ) : (
    <span className={`fec-frame fec-frame-empty ${className}`} style={style} />
  );
}

function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds + 0.001));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function ratio(w: number, h: number) {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(w, h) || 1;
  return `${w / g}:${h / g}`;
}

const ENGINE_KEY = "fec-caption-engine";

type DeckProps = { lang: Lang; onLang: (l: Lang) => void; simple: boolean; onMode: (simple: boolean) => void };

export function Deck({ lang, onLang, simple, onMode }: DeckProps) {
  const [info, setInfo] = useState<ProjectInfo | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: Tone }>({ text: "就绪", tone: "idle" });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<"text" | "captions" | "pauses" | "music" | "transitions" | "effects" | "picture" | null>(null);
  const [fxInfo, setFxInfo] = useState<EffectsInfo | null>(null);
  const [frames, setFrames] = useState<Frames>({ a: null, b: null });
  const loadFrames = () =>
    fecApi<Frames>(`preview-frames?at=${playhead()}`).then(setFrames, () => setFrames({ a: null, b: null }));
  const [fxTab, setFxTab] = useState<"filter" | "effect" | "text">("filter");
  const [filterKey, setFilterKey] = useState("none");
  const [intensity, setIntensity] = useState(1);
  const [adjust, setAdjust] = useState({ brightness: 0, contrast: 0, saturation: 0, warmth: 0 });
  const [effectKey, setEffectKey] = useState("shake");
  const [effectAmount, setEffectAmount] = useState(1);
  const [effectLength, setEffectLength] = useState<number>(2);
  const [textAnim, setTextAnim] = useState("typewriter");
  const [music, setMusic] = useState<Music | null>(null);
  const [transition, setTransition] = useState("dissolve");
  const [transitionLength, setTransitionLength] = useState(0.6);
  const [cuts, setCuts] = useState<Cut[]>([]);
  const musicInput = useRef<HTMLInputElement>(null);
  const [textValue, setTextValue] = useState("");
  const [textLook, setTextLook] = useState("title");
  const [minPause, setMinPause] = useState(0.4);
  const [clips, setClips] = useState<SoundClip[]>([]);
  const [clipId, setClipId] = useState("");
  const [engine, setEngine] = useState(() => localStorage.getItem(ENGINE_KEY) ?? "whisper");
  const [captionLook, setCaptionLook] = useState<CaptionLook | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const deckRef = useRef<HTMLElement>(null);

  // Tool buttons show only icons in narrow windows: keep their names as tooltips.
  useEffect(() => {
    deckRef.current?.querySelectorAll<HTMLButtonElement>(".fec-tool").forEach((b) => {
      if (!b.title) b.title = b.textContent?.trim() ?? "";
    });
  });

  const refresh = () =>
    fecApi<ProjectInfo>("project").then(setInfo, (e) => say(String((e as Error).message), "error"));
  useEffect(() => {
    refresh();
  }, []);

  // What AI agents are doing to the project, streamed from the server.
  useEffect(() => {
    const stop = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      for (let attempt = 0; !stop.signal.aborted; attempt++) {
        try {
          const res = await fetch("/fec-api/events", { headers: { "X-FEC": "1" }, signal: stop.signal });
          const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
          let buffer = "";
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += value;
            let nl;
            while ((nl = buffer.indexOf("\n")) >= 0) {
              const line = buffer.slice(0, nl).trim();
              buffer = buffer.slice(nl + 1);
              if (!line) continue;
              const e = JSON.parse(line) as Activity;
              if (!e.who || e.who === "person") continue;
              if (e.state === "start") setStatus({ text: `${e.who} 正在${e.label}${e.message ? ` · ${e.message}` : ""}`, tone: "agent" });
              else if (e.state === "done") setStatus({ text: `${e.who} 完成：${e.label}`, tone: "ok" });
              else if (e.state === "error") setStatus({ text: `${e.who} ${e.label}失败：${e.message ?? ""}`, tone: "error" });
              clearTimeout(refreshTimer);
              refreshTimer = setTimeout(refresh, 300);
            }
          }
        } catch {}
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1000 * (attempt + 1))));
      }
    })();
    return () => {
      stop.abort();
      clearTimeout(refreshTimer);
    };
  }, []);

  // Close the popovers on an outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      // The 画面 panel stays open while a clip is picked on the timeline.
      if (open === "picture") return;
      if (!(e.target as Element).closest(".fec-pop-wrap")) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(null);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function say(text: string, tone: Tone = "busy") {
    setStatus({ text, tone });
  }

  async function run(label: string, work: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    say(`${label}…`);
    try {
      say(await work(), "ok");
    } catch (e) {
      say(`${label}失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function importFiles(files: FileList | null) {
    if (!files?.length || !info) return;
    await run("导入素材", async () => {
      let start = playhead();
      for (const file of Array.from(files)) {
        say(`上传「${file.name}」…`);
        const form = new FormData();
        form.append("file", file);
        const up = await fetch(`/api/projects/${encodeURIComponent(info.projectId)}/upload?dir=assets`, {
          method: "POST",
          body: form,
        });
        const upJson = await up.json();
        if (!up.ok || !upJson.files?.length) throw new Error(upJson.error ?? "上传失败");
        const clip = await fecApi<{ start: number; duration: number }>("media", { path: upJson.files[0], start });
        // Several files go one after another, like CapCut's main track.
        start = clip.start + clip.duration;
      }
      return `已导入 ${files.length} 个素材`;
    });
    if (fileInput.current) fileInput.current.value = "";
  }

  async function addText() {
    const text = textValue.trim();
    if (!text) return;
    setOpen(null);
    setTextValue("");
    await run("加文字", async () => {
      await fecApi("text", { text, start: playhead(), duration: 3, look: textLook });
      return "已添加文字（3 秒），可在右侧「设计」里改样式";
    });
  }

  async function openMusic() {
    if (open === "music") return setOpen(null);
    setOpen("music");
    try {
      setMusic((await fecApi<{ music: Music | null }>("music")).music);
    } catch {
      setMusic(null);
    }
  }

  async function changeMusic(change: { path?: string; volume?: number; duck?: boolean }, label = "背景音乐") {
    await run(label, async () => {
      const r = await fecApi<{ clips: string[]; speech: number; duck: boolean; volume: number }>("music", change);
      setMusic((await fecApi<{ music: Music | null }>("music")).music);
      return r.duck ? `背景音乐已铺满，${r.speech} 处说话时自动压低` : `背景音乐已铺满（音量 ${Math.round(r.volume * 100)}%）`;
    });
  }

  async function uploadAndLay(files: FileList | null) {
    const file = files?.[0];
    if (!file || !info) return;
    if (musicInput.current) musicInput.current.value = "";
    let path = "";
    try {
      say(`上传「${file.name}」…`);
      const form = new FormData();
      form.append("file", file);
      const up = await fetch(`/api/projects/${encodeURIComponent(info.projectId)}/upload?dir=assets`, { method: "POST", body: form });
      const upJson = await up.json();
      if (!up.ok || !upJson.files?.length) throw new Error(upJson.error ?? "上传失败");
      path = upJson.files[0];
    } catch (e) {
      return say(`上传失败：${(e as Error).message}`, "error");
    }
    await changeMusic({ path, duck: music?.duck ?? true, volume: music?.volume ?? 0.3 });
  }

  async function removeMusic() {
    await run("去掉背景音乐", async () => {
      await fecApi("music/remove", {});
      setMusic(null);
      return "已去掉背景音乐";
    });
  }

  async function openEffects() {
    if (open === "effects") return setOpen(null);
    setOpen("effects");
    loadFrames();
    if (!fxInfo) fecApi<EffectsInfo>("effects").then(setFxInfo, () => setFxInfo(null));
  }

  /** The clip picked in the editor, if any. */
  async function selectedId(): Promise<string | undefined> {
    if (!info) return undefined;
    try {
      const r = await fetch(`/api/projects/${encodeURIComponent(info.projectId)}/selection`).then((x) => x.json());
      return r?.selection?.target?.id || undefined;
    } catch {
      return undefined;
    }
  }

  async function applyFilter(onlySelected: boolean) {
    await run("滤镜和调节", async () => {
      const id = onlySelected ? await selectedId() : undefined;
      if (onlySelected && !id) throw new Error("先在画面或时间轴上选中一个视频或图片");
      const r = await fecApi<{ clips: string[]; label: string }>("filter", { id, filter: filterKey, intensity, ...adjust });
      return `${r.label}：已应用到 ${r.clips.length} 个片段`;
    });
  }

  async function applyEffect() {
    await run("添加特效", async () => {
      const whole = effectLength === 0;
      const r = await fecApi<{ label: string; start: number; duration: number }>("effect", {
        type: effectKey,
        start: playhead(),
        duration: effectLength || 2,
        amount: effectAmount,
        whole,
      });
      return `已添加「${r.label}」：${clock(r.start)} 起 ${r.duration} 秒（在特效轨上可拖动、裁剪）`;
    });
  }

  async function applyTextAnim(scope: "selected" | "all" | "none") {
    await run("文字动画", async () => {
      const id = scope === "selected" ? await selectedId() : undefined;
      if (scope === "selected" && !id) throw new Error("先在画面或时间轴上选中一段文字");
      const r = await fecApi<{ clips: string[]; label: string }>("text-animation", {
        id,
        type: scope === "none" ? "none" : textAnim,
        duration: 0.8,
      });
      return scope === "none" ? "已去掉文字动画" : `「${r.label}」已应用到 ${r.clips.length} 段文字`;
    });
  }

  const loadCuts = () =>
    fecApi<{ cuts: Cut[] }>("cuts").then(
      (r) => setCuts(r.cuts),
      () => setCuts([]),
    );

  async function openTransitions() {
    if (open === "transitions") return setOpen(null);
    setOpen("transitions");
    loadFrames();
    loadCuts();
  }

  async function applyTransitions(type = transition) {
    await run("加转场", async () => {
      const r = await fecApi<{ cuts: number; overlapped: number; fadedThrough: number; label: string }>("transitions", {
        type,
        duration: transitionLength,
      });
      await loadCuts();
      if (type === "none") return "已去掉全部转场";
      const note = r.fadedThrough ? `，其中 ${r.fadedThrough} 个素材不够长，改用渐变` : "";
      return `已在 ${r.cuts} 个剪切点加上「${r.label}」${note}`;
    });
  }

  async function changeCut(cut: Cut, type: string) {
    await run("修改转场", async () => {
      const r = await fecApi<{ label: string; how: string }>("cut-transition", { from: cut.from, to: cut.to, type, duration: transitionLength });
      await loadCuts();
      return r.how === "edge" ? `${r.label}：素材不够长，改用渐变` : `${clock(cut.at)} 的转场：${r.label}`;
    });
  }

  async function openPauses() {
    if (open === "pauses") return setOpen(null);
    setOpen("pauses");
    try {
      setClips((await fecApi<{ clips: SoundClip[] }>("sound-clips")).clips);
    } catch {
      setClips([]);
    }
  }

  async function cutPauses() {
    setOpen(null);
    await run("去掉停顿", async () => {
      const r = await fecApi<{ removedSeconds: number; pieces: number; message?: string }>("remove-pauses", {
        clipId: clipId || undefined,
        minPause,
      });
      return r.removedSeconds ? `去掉了 ${r.removedSeconds} 秒停顿，分成 ${r.pieces} 段，可以撤销` : (r.message ?? "没有需要去掉的停顿");
    });
  }

  async function openCaptions() {
    if (open === "captions") return setOpen(null);
    setOpen("captions");
    loadFrames();
    try {
      const [{ clips: list }, look] = await Promise.all([
        fecApi<{ clips: SoundClip[] }>("sound-clips"),
        fecApi<CaptionLook>("caption-look"),
      ]);
      setClips(list);
      setCaptionLook(look);
      setClipId((cur) => (list.some((c) => c.id === cur) ? cur : ""));
    } catch (e) {
      say(String((e as Error).message), "error");
    }
  }

  async function makeCaptions() {
    setOpen(null);
    localStorage.setItem(ENGINE_KEY, engine);
    await run("生成字幕", async () => {
      let job = await fecApi<Job>("captions", { clipId: clipId || undefined, engine });
      while (job.status === "running") {
        say(job.message);
        await new Promise((r) => setTimeout(r, 1000));
        job = await fecApi<Job>(`jobs/${job.id}`);
      }
      if (job.status === "failed") throw new Error(job.error ?? "未知错误");
      return `${job.message}，在时间轴的字幕轨上`;
    });
  }

  async function changeLook(change: Partial<Look>) {
    if (busy || !captionLook?.look) return;
    setCaptionLook({ ...captionLook, look: { ...captionLook.look, ...change } });
    setBusy(true);
    say("修改字幕样式…");
    try {
      const r = await fecApi<{ label: string }>("caption-look", change);
      say(`字幕样式：${r.label}`, "ok");
    } catch (e) {
      say(`修改字幕样式失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  async function setCanvas(preset: string) {
    if (!preset) return;
    await run("修改画布", async () => {
      const r = await fecApi<{ width: number; height: number }>("canvas", { preset });
      return `画布已改为 ${r.width}×${r.height}`;
    });
  }

  function exportVideo() {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="header-export"]');
    if (button) button.click();
    else say("找不到导出按钮", "error");
  }

  const zh = lang === "zh";
  const disabled = busy || !info;

  return (
    <header className="fec-deck" ref={deckRef} data-fec-no-translate>
      <a className="fec-brand" href="https://github.com/FuturEvoLab/futurevocut" target="_blank" rel="noreferrer">
        <LogoMark size={22} />
        <span>
          FuturEvo <em>Cut</em>
        </span>
      </a>

      <div className="fec-lcd" title={info ? `${info.width}×${info.height}` : undefined}>
        <span className="fec-lcd-main">{info ? clock(info.duration) : "--:--"}</span>
        <span className="fec-lcd-sub">
          <b>{info?.projectId ?? "…"}</b>
          {info && (
            <>
              {info.width}×{info.height} · {ratio(info.width, info.height)}
            </>
          )}
        </span>
      </div>

      <span className="fec-sep" />

      <input
        ref={fileInput}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        hidden
        onChange={(e) => importFiles(e.target.files)}
      />
      <nav className="fec-tools">
        <button className="fec-tool" disabled={disabled} onClick={() => fileInput.current?.click()}>
          <IconImport />
          {zh ? "导入素材" : "Import"}
        </button>

        <div className="fec-pop-wrap">
          <button
            className={`fec-tool${open === "text" ? " is-on" : ""}`}
            disabled={disabled}
            onClick={() => setOpen(open === "text" ? null : "text")}
          >
            <IconText />
            {zh ? "加文字" : "Text"}
          </button>
          {open === "text" && (
            <div className="fec-pop fec-pop-wide">
              <div className="fec-pop-title">{zh ? "在播放头处加文字" : "Text at the playhead"}</div>
              <div className="fec-pop-row">
                <input
                  className="fec-input"
                  autoFocus
                  placeholder={zh ? "输入要显示的文字" : "Type the text to show"}
                  value={textValue}
                  onChange={(e) => setTextValue(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && addText()}
                />
                <button className="fec-btn fec-btn-primary" onClick={addText}>
                  {zh ? "添加" : "Add"}
                </button>
              </div>
              <div className="fec-looks fec-text-looks">
                {info?.textStyles.map((s) => (
                  <button
                    key={s.key}
                    className={`fec-look fec-tlook-${s.key}${textLook === s.key ? " is-on" : ""}`}
                    onClick={() => setTextLook(s.key)}
                    title={s.label}
                  >
                    <span className="fec-look-sample">
                      <Frame src={frames.a} className="is-dim" />
                      <span className="fec-sample-text"><span>标题</span></span>
                    </span>
                    <span className="fec-look-name">{s.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="fec-pop-wrap">
          <button className={`fec-tool${open === "pauses" ? " is-on" : ""}`} disabled={disabled} onClick={openPauses}>
            <IconTrim />
            {zh ? "去停顿" : "Cut pauses"}
          </button>
          {open === "pauses" && (
            <div className="fec-pop fec-pop-wide">
              <div className="fec-pop-title">{zh ? "智能剪口播：去掉说话间的停顿" : "Cut the pauses between speech"}</div>
              {clips.length === 0 ? (
                <p className="fec-note">时间轴上还没有带声音的视频或音频，先导入素材。</p>
              ) : (
                <>
                  <label className="fec-field">
                    <span>剪哪段</span>
                    <select className="fec-input" value={clipId} onChange={(e) => setClipId(e.target.value)}>
                      <option value="">第一段有声音的片段</option>
                      {clips.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} · {c.src.split("/").pop()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="fec-look-row">
                    <span>停顿超过</span>
                    <div className="fec-seg">
                      {[0.3, 0.4, 0.6, 1].map((v) => (
                        <button key={v} className={minPause === v ? "is-on" : ""} onClick={() => setMinPause(v)}>
                          {v} 秒
                        </button>
                      ))}
                    </div>
                    <span>就剪掉</span>
                  </div>
                  <p className="fec-note">
                    <span className="fec-chip">LOCAL</span>
                    在你的电脑上分析声音。上面的文字和字幕会跟着说话的位置移动，后面的片段自动往前接上。
                  </p>
                  <button className="fec-btn fec-btn-primary fec-btn-block" onClick={cutPauses}>
                    去掉停顿
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="fec-pop-wrap">
          <button className={`fec-tool${open === "music" ? " is-on" : ""}`} disabled={disabled} onClick={openMusic}>
            <IconMusic />
            {zh ? "音乐" : "Music"}
          </button>
          <input ref={musicInput} type="file" accept="audio/*,.mp3,.m4a,.wav,.aac,.flac,.ogg" hidden onChange={(e) => uploadAndLay(e.target.files)} />
          {open === "music" && (
            <div className="fec-pop fec-pop-wide">
              <div className="fec-pop-title">{zh ? "背景音乐" : "Background music"}</div>
              {music ? (
                <>
                  <div className="fec-music-now">
                    <IconMusic size={16} />
                    <span>{music.src.split("/").pop()}</span>
                    <em>{music.clips.length > 1 ? `循环 ${music.clips.length} 次` : "铺满全片"}</em>
                  </div>
                  <label className="fec-field">
                    <span>音量 {Math.round(music.volume * 100)}%</span>
                    <input
                      className="fec-range"
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={music.volume}
                      onChange={(e) => setMusic({ ...music, volume: Number(e.target.value) })}
                      onPointerUp={() => changeMusic({ volume: music.volume }, "调整音量")}
                      onKeyUp={() => changeMusic({ volume: music.volume }, "调整音量")}
                    />
                  </label>
                  <label className="fec-check">
                    <input type="checkbox" checked={music.duck} onChange={(e) => changeMusic({ duck: e.target.checked })} />
                    有人说话时自动压低音乐
                  </label>
                  <div className="fec-pop-row">
                    <button className="fec-btn" onClick={() => musicInput.current?.click()}>
                      换一首
                    </button>
                    <button className="fec-btn" onClick={() => changeMusic({}, "重新铺音乐")} title="剪辑后时长变了，重新铺满并对齐说话的位置">
                      重新对齐
                    </button>
                    <button className="fec-btn fec-btn-danger" onClick={removeMusic}>
                      去掉
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <p className="fec-note">
                    选一首音乐，自动铺满整个视频（不够长会循环），开头淡入、结尾淡出。
                    <br />
                    <span className="fec-chip">LOCAL</span> 有人说话的地方音乐自动变小，说完再恢复。
                  </p>
                  <button className="fec-btn fec-btn-primary fec-btn-block" onClick={() => musicInput.current?.click()}>
                    选择音乐文件
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="fec-pop-wrap">
          <button className={`fec-tool${open === "transitions" ? " is-on" : ""}`} disabled={disabled} onClick={openTransitions}>
            <IconTransition />
            {zh ? "转场" : "Transitions"}
          </button>
          {open === "transitions" && (
            <div className="fec-pop fec-pop-wide fec-pop-trans">
              <div className="fec-pop-title">{zh ? "转场" : "Transitions"}</div>
              <div className="fec-looks fec-trans-grid">
                {info?.transitions.map((t) => (
                  <button key={t.key} className={`fec-look fec-tr fec-tr-${t.key}${transition === t.key ? " is-on" : ""}`} onClick={() => setTransition(t.key)} title={t.label}>
                    <span className="fec-look-sample">
                      <Frame src={frames.a} className="fec-tr-a" />
                      <Frame src={frames.b} className="fec-tr-b fec-frame-alt" />
                    </span>
                    <span className="fec-look-name">{t.label}</span>
                  </button>
                ))}
              </div>
              <div className="fec-look-row">
                <span>时长</span>
                <div className="fec-seg">
                  {[0.3, 0.6, 1, 1.5].map((v) => (
                    <button key={v} className={transitionLength === v ? "is-on" : ""} onClick={() => setTransitionLength(v)}>
                      {v} 秒
                    </button>
                  ))}
                </div>
              </div>
              <div className="fec-pop-row">
                <button className="fec-btn fec-btn-primary" onClick={() => applyTransitions()}>
                  应用到全部剪切点
                </button>
                <button className="fec-btn" onClick={() => applyTransitions("mix")} title="每个剪切点用不同的转场">
                  混搭
                </button>
                <button className="fec-btn fec-btn-danger" onClick={() => applyTransitions("none")}>
                  全部去掉
                </button>
              </div>
              {cuts.length > 0 ? (
                <div className="fec-cuts">
                  <div className="fec-cuts-head">单独设置 · {cuts.length} 个剪切点</div>
                  {cuts.map((c) => (
                    <div key={c.from + c.to} className="fec-cut">
                      <span className="fec-cut-at">{clock(c.at)}</span>
                      <span className="fec-cut-ids">
                        {c.from} → {c.to}
                      </span>
                      <select className="fec-input" value={c.type} onChange={(e) => changeCut(c, e.target.value)}>
                        <option value="none">无</option>
                        {info?.transitions.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="fec-note">视频或图片首尾相接的地方就是剪切点。先导入两段以上素材，或用分割把一段切开。</p>
              )}
            </div>
          )}
        </div>

        <div className="fec-pop-wrap">
          <button
            className={`fec-tool${open === "picture" ? " is-on" : ""}`}
            disabled={disabled}
            onClick={() => {
              if (open === "picture") return setOpen(null);
              setOpen("picture");
              loadFrames();
            }}
          >
            <IconPicture />
            {zh ? "画面" : "Picture"}
          </button>
          {open === "picture" && info && (
            <PicturePanel
              api={fecApi}
              run={run}
              playhead={playhead}
              selectedId={selectedId}
              projectId={info.projectId}
              canvas={{ width: info.width, height: info.height }}
              frame={frames.a}
              busy={busy}
            />
          )}
        </div>

        <div className="fec-pop-wrap">
          <button className={`fec-tool${open === "effects" ? " is-on" : ""}`} disabled={disabled} onClick={openEffects}>
            <IconSparkle />
            {zh ? "特效" : "Effects"}
          </button>
          {open === "effects" && (
            <div className="fec-pop fec-pop-fx">
              {fxInfo && <svg className="fec-defs" aria-hidden="true" dangerouslySetInnerHTML={{ __html: fxInfo.filters.defs }} />}
              <svg className="fec-defs" aria-hidden="true">
                <filter id="fec-tile-noise" x="0" y="0" width="100%" height="100%">
                  <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" stitchTiles="stitch" />
                  <feColorMatrix type="matrix" values="2 0 0 0 -0.5 2 0 0 0 -0.5 2 0 0 0 -0.5 0 0 0 0 1" />
                </filter>
              </svg>
              <div className="fec-seg fec-fx-tabs">
                {(
                  [
                    ["filter", "滤镜调节"],
                    ["effect", "画面特效"],
                    ["text", "文字动画"],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} className={fxTab === k ? "is-on" : ""} onClick={() => setFxTab(k)}>
                    {l}
                  </button>
                ))}
              </div>
              {!fxInfo ? (
                <p className="fec-note">载入中…</p>
              ) : fxTab === "filter" ? (
                <>
                  <div className="fec-looks fec-filter-grid">
                    {[{ key: "none", label: "原图", css: "" }, ...fxInfo.filters.items].map((f) => (
                      <button key={f.key} className={`fec-look${filterKey === f.key ? " is-on" : ""}`} onClick={() => setFilterKey(f.key)}>
                        <span className="fec-look-sample">
                          <Frame src={frames.a} style={{ filter: f.css || undefined }} />
                        </span>
                        <span className="fec-look-name">{f.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="fec-sliders">
                    {(
                      [
                        ["intensity", "滤镜强度"],
                        ["brightness", "亮度"],
                        ["contrast", "对比度"],
                        ["saturation", "饱和度"],
                        ["warmth", "色温"],
                      ] as const
                    ).map(([k, l]) => {
                      const isI = k === "intensity";
                      const v = isI ? Math.round(intensity * 100) : adjust[k];
                      return (
                        <label key={k} className="fec-slider" data-disabled={isI && filterKey === "none" ? "" : undefined}>
                          <span>{l}</span>
                          <input
                            className="fec-range"
                            type="range"
                            min={isI ? 0 : -100}
                            max={100}
                            step={5}
                            value={v}
                            disabled={isI && filterKey === "none"}
                            onChange={(e) => (isI ? setIntensity(Number(e.target.value) / 100) : setAdjust({ ...adjust, [k]: Number(e.target.value) }))}
                            onDoubleClick={() => (isI ? setIntensity(1) : setAdjust({ ...adjust, [k]: 0 }))}
                          />
                          <em>{isI ? `${v}%` : v > 0 ? `+${v}` : v}</em>
                        </label>
                      );
                    })}
                  </div>
                  <div className="fec-pop-row">
                    <button className="fec-btn fec-btn-primary" onClick={() => applyFilter(false)}>
                      应用到全部画面
                    </button>
                    <button className="fec-btn" onClick={() => applyFilter(true)}>
                      只用在选中的片段
                    </button>
                  </div>
                </>
              ) : fxTab === "effect" ? (
                <>
                  {fxInfo.effectGroups.map((g) => (
                  <div key={g.key} className="fec-fx-group">
                  <div className="fec-fx-group-name">{g.label}</div>
                  <div className="fec-looks fec-fx-grid">
                    {fxInfo.effects.filter((f) => f.group === g.key).map((f) => (
                      <button key={f.key} className={`fec-look fec-fx fec-fx-${f.key}${effectKey === f.key ? " is-on" : ""}`} onClick={() => setEffectKey(f.key)}>
                        <span className="fec-look-sample">
                          <Frame src={frames.a} className="fec-fx-img" />
                          {(f.key === "glitch" || f.key === "rgbsplit") && <Frame src={frames.a} className="fec-fx-img fec-glitch-copy" />}
                          {f.key === "bloom" && <Frame src={frames.a} className="fec-fx-img fec-bloom-copy" />}
                          {f.key === "grain" || f.key === "oldfilm" ? (
                            <svg className="fec-fx-o fec-grain-o" aria-hidden="true">
                              <rect width="100%" height="100%" filter="url(#fec-tile-noise)" />
                            </svg>
                          ) : (
                            <i className="fec-fx-o" />
                          )}
                          {f.key === "vhs" && <em className="fec-vhs-label">PLAY ▶</em>}
                          {f.key === "oldfilm" && <i className="fec-fx-o fec-scratch-o" />}
                          {f.key === "lensflare" && (
                            <>
                              <i className="fec-lf-streak" />
                              <i className="fec-lf-core" />
                              <i className="fec-lf-ghost" />
                            </>
                          )}
                          {(f.key === "bokeh" || f.key === "snow") &&
                            [0, 1, 2, 3, 4, 5, 6, 7].map((i) => <i key={i} className={`fec-dot fec-dot-${i}`} />)}
                          {f.key === "sparkle" &&
                            [0, 1, 2].map((i) => (
                              <svg key={i} className={`fec-star fec-star-${i}`} viewBox="0 0 20 20" aria-hidden="true">
                                <path d="M10 0l1.6 8.4L20 10l-8.4 1.6L10 20l-1.6-8.4L0 10l8.4-1.6z" fill="#fff" />
                              </svg>
                            ))}
                        </span>
                        <span className="fec-look-name">{f.label}</span>
                      </button>
                    ))}
                  </div>
                  </div>
                  ))}
                  <div className="fec-look-row">
                    <span>强度</span>
                    <div className="fec-seg">
                      {[
                        [0.5, "轻"],
                        [1, "中"],
                        [1.6, "强"],
                      ].map(([v, l]) => (
                        <button key={l} className={effectAmount === v ? "is-on" : ""} onClick={() => setEffectAmount(v as number)}>
                          {l}
                        </button>
                      ))}
                    </div>
                    <span>时长</span>
                    <div className="fec-seg">
                      {[1, 2, 3, 0].map((v) => (
                        <button key={v} className={effectLength === v ? "is-on" : ""} onClick={() => setEffectLength(v)}>
                          {v ? `${v} 秒` : "全片"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="fec-note">特效放在单独的特效轨上，和普通片段一样可以拖动、裁剪、删除。</p>
                  <button className="fec-btn fec-btn-primary fec-btn-block" onClick={applyEffect}>
                    {effectLength === 0 ? "加到整个视频" : "在播放头处添加"}
                  </button>
                </>
              ) : (
                <>
                  <div className="fec-looks fec-anim-grid">
                    {fxInfo.textAnimations.map((a) => (
                      <button key={a.key} className={`fec-look fec-ta fec-ta-${a.key}${textAnim === a.key ? " is-on" : ""}`} onClick={() => setTextAnim(a.key)}>
                        <span className="fec-look-sample">
                          <Frame src={frames.a} className="is-dim" />
                          <span className="fec-sample-text">
                            {Array.from("标题").map((c, i) => (
                              <b key={i} style={{ animationDelay: `${i * 0.12}s` }}>
                                {c}
                              </b>
                            ))}
                          </span>
                        </span>
                        <span className="fec-look-name">{a.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="fec-pop-row">
                    <button className="fec-btn fec-btn-primary" onClick={() => applyTextAnim("selected")}>
                      用在选中的文字
                    </button>
                    <button className="fec-btn" onClick={() => applyTextAnim("all")}>
                      全部文字
                    </button>
                    <button className="fec-btn fec-btn-danger" onClick={() => applyTextAnim("none")}>
                      去掉
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="fec-pop-wrap">
          <button className={`fec-tool${open === "captions" ? " is-on" : ""}`} disabled={disabled} onClick={openCaptions}>
            <IconCaptions />
            {zh ? "生成字幕" : "Captions"}
          </button>
          {open === "captions" && (
            <div className="fec-pop fec-pop-wide">
              <div className="fec-pop-title">{zh ? "中文语音转字幕" : "Chinese speech to captions"}</div>
              {clips.length === 0 ? (
                <p className="fec-note">时间轴上还没有带声音的视频或音频，先导入素材。</p>
              ) : (
                <>
                  <label className="fec-field">
                    <span>识别哪段声音</span>
                    <select className="fec-input" value={clipId} onChange={(e) => setClipId(e.target.value)}>
                      <option value="">全部有声音的片段（{clips.length} 段）</option>
                      {clips.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.id} · {c.src.split("/").pop()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="fec-field">
                    <span>识别引擎</span>
                    <select className="fec-input" value={engine} onChange={(e) => setEngine(e.target.value)}>
                      {info?.engines.map((en) => (
                        <option key={en.key} value={en.key}>
                          {en.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p className="fec-note">
                    <span className="fec-chip">LOCAL</span>
                    在你的电脑上识别，素材不会上传。第一次使用会下载语音模型。
                  </p>
                  <button className="fec-btn fec-btn-primary fec-btn-block" onClick={makeCaptions}>
                    {captionLook?.count ? "重新识别" : "开始识别"}
                  </button>
                </>
              )}
              {captionLook?.look && captionLook.count > 0 && (
                <>
                  <div className="fec-pop-title fec-pop-sub">字幕样式 · {captionLook.count} 条</div>
                  <div className="fec-looks">
                    {captionLook.styles.map((s) => (
                      <button
                        key={s.key}
                        className={`fec-look fec-look-${s.key}${captionLook.look!.preset === s.key ? " is-on" : ""}`}
                        onClick={() => changeLook({ preset: s.key })}
                        title={s.label}
                      >
                        <span className="fec-look-sample">
                          <Frame src={frames.a} />
                          <span className="fec-sample-cap">
                            <span>字幕示例</span>
                          </span>
                        </span>
                        <span className="fec-look-name">{s.label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="fec-look-row">
                    <span>位置</span>
                    <div className="fec-seg">
                      {captionLook.positions.map((p) => (
                        <button key={p.key} className={captionLook.look!.position === p.key ? "is-on" : ""} onClick={() => changeLook({ position: p.key })}>
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <span>大小</span>
                    <div className="fec-seg">
                      {captionLook.sizes.map((p) => (
                        <button key={p.key} className={captionLook.look!.size === p.key ? "is-on" : ""} onClick={() => changeLook({ size: p.key })}>
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <label className={`fec-tool fec-tool-select${disabled ? " is-disabled" : ""}`}>
          <IconCanvas />
          {zh ? "画布" : "Canvas"}
          <select value="" disabled={disabled} onChange={(e) => setCanvas(e.target.value)} aria-label="画布尺寸">
            <option value="">{zh ? "选择尺寸…" : "Choose size…"}</option>
            {info?.presets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </nav>

      <div className={`fec-status is-${status.tone}`} role="status" title={status.text}>
        <i className="fec-led" />
        <span>{status.text}</span>
      </div>

      <div className="fec-seg" role="group" aria-label={zh ? "界面模式" : "Mode"}>
        <button className={simple ? "is-on" : ""} onClick={() => onMode(true)} title="只显示常用功能">
          {zh ? "简易" : "Simple"}
        </button>
        <button className={simple ? "" : "is-on"} onClick={() => onMode(false)} title="显示代码、模板库、变量等高级面板">
          {zh ? "专业" : "Pro"}
        </button>
      </div>

      <select className="fec-input fec-lang" value={lang} onChange={(e) => onLang(e.target.value as Lang)} aria-label="Language">
        <option value="zh">简体中文</option>
        <option value="en">English</option>
      </select>

      <button className="fec-btn fec-btn-primary fec-export" disabled={!info} onClick={exportVideo}>
        <IconExport />
        {zh ? "导出视频" : "Export"}
      </button>

      {info && info.clipCount === 0 && !busy && (
        <div
          className={`fec-empty${dragging ? " is-drag" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            importFiles(e.dataTransfer.files);
          }}
        >
          <LogoMark size={36} />
          <h2>{zh ? "开始剪辑" : "Start editing"}</h2>
          <p>{zh ? "把视频、图片或音乐拖到这里，或者" : "Drop video, images or music here, or"}</p>
          <button className="fec-btn fec-btn-primary" onClick={() => fileInput.current?.click()}>
            <IconImport />
            {zh ? "导入素材" : "Import media"}
          </button>
          <p className="fec-empty-ai">
            {zh ? "也可以让 AI 助手帮你剪：" : "Or let your AI agent edit:"}
            <code>claude mcp add --transport http futurevocut {location.origin}/mcp</code>
          </p>
        </div>
      )}
    </header>
  );
}
