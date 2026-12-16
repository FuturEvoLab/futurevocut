import { useEffect, useRef, useState } from "react";
import type { Lang } from "./i18n";
import { IconCanvas, IconCaptions, IconExport, IconImport, IconText, IconTrim, LogoMark } from "./icons";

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
  engines: Engine[];
};
type SoundClip = { id: string; src: string; kind: string };
type Choice = { key: string; label: string };
type Look = { preset: string; position: string; size: string };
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
  const [open, setOpen] = useState<"text" | "captions" | "pauses" | null>(null);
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
                      <span>标题</span>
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
                          <span>字幕</span>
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
