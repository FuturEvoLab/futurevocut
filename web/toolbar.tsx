import { useEffect, useRef, useState } from "react";

// FuturEvoCut's CapCut-style quick bar: import media, add text, captions, canvas size, export.
// The buttons call FuturEvoCut's own /fec-api/ endpoints; the editor below picks up the
// changed project files by itself.

type Preset = { key: string; label: string; width: number; height: number };
type Engine = { key: string; label: string; approxMB: number };
type ProjectInfo = { projectId: string; presets: Preset[]; engines: Engine[] };
type SoundClip = { id: string; src: string; kind: string };
type Job = { id: string; status: "running" | "done" | "failed"; message: string; error: string | null };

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

const ENGINE_KEY = "fec-caption-engine";

export function QuickBar({ simple, onToggleSimple }: { simple: boolean; onToggleSimple: () => void }) {
  const [info, setInfo] = useState<ProjectInfo | null>(null);
  const [status, setStatus] = useState<{ text: string; tone: "info" | "ok" | "error" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [textValue, setTextValue] = useState("");
  const [captionOpen, setCaptionOpen] = useState(false);
  const [clips, setClips] = useState<SoundClip[]>([]);
  const [clipId, setClipId] = useState("");
  const [engine, setEngine] = useState(() => localStorage.getItem(ENGINE_KEY) ?? "whisper");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fecApi<ProjectInfo>("project").then(setInfo, (e) => setStatus({ text: String(e.message), tone: "error" }));
  }, []);

  const say = (text: string, tone: "info" | "ok" | "error" = "info") => setStatus({ text, tone });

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
    }
  }

  async function importFiles(files: FileList | null) {
    if (!files?.length || !info) return;
    await run("导入素材", async () => {
      let start = playhead();
      const added: string[] = [];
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
        added.push(file.name);
      }
      return `已导入 ${added.length} 个素材`;
    });
    if (fileInput.current) fileInput.current.value = "";
  }

  async function addText() {
    const text = textValue.trim();
    if (!text) return;
    setTextOpen(false);
    setTextValue("");
    await run("加文字", async () => {
      await fecApi("text", { text, start: playhead(), duration: 3 });
      return "已添加文字（3 秒），可以在右侧「设计」里改样式";
    });
  }

  async function openCaptions() {
    setCaptionOpen((v) => !v);
    try {
      const { clips: list } = await fecApi<{ clips: SoundClip[] }>("sound-clips");
      setClips(list);
      setClipId((cur) => (list.some((c) => c.id === cur) ? cur : list[0]?.id ?? ""));
    } catch (e) {
      say(String((e as Error).message), "error");
    }
  }

  async function makeCaptions() {
    setCaptionOpen(false);
    localStorage.setItem(ENGINE_KEY, engine);
    if (busy) return;
    setBusy(true);
    say("生成字幕…");
    try {
      let job = await fecApi<Job>("captions", { clipId, engine });
      while (job.status === "running") {
        say(job.message);
        await new Promise((r) => setTimeout(r, 1000));
        job = await fecApi<Job>(`jobs/${job.id}`);
      }
      if (job.status === "failed") throw new Error(job.error ?? "未知错误");
      say(`${job.message}，在时间轴的字幕轨上`, "ok");
    } catch (e) {
      say(`生成字幕失败：${(e as Error).message}`, "error");
    } finally {
      setBusy(false);
    }
  }

  async function setCanvas(preset: string) {
    if (!preset) return;
    await run("修改画布", async () => {
      const r = await fecApi<{ width: number; height: number; label: string }>("canvas", { preset });
      return `画布已改为 ${r.width}×${r.height}`;
    });
  }

  function exportVideo() {
    const button = document.querySelector<HTMLButtonElement>('[data-testid="header-export"]');
    if (button) button.click();
    else say("找不到导出按钮", "error");
  }

  return (
    <div className="fec-quick" data-fec-no-translate>
      <input
        ref={fileInput}
        type="file"
        multiple
        accept="video/*,audio/*,image/*"
        hidden
        onChange={(e) => importFiles(e.target.files)}
      />
      <button className="fec-q" disabled={busy || !info} onClick={() => fileInput.current?.click()}>
        <span className="fec-q-icon">＋</span>导入素材
      </button>

      <div className="fec-pop-wrap">
        <button className="fec-q" disabled={busy || !info} onClick={() => setTextOpen((v) => !v)}>
          <span className="fec-q-icon">T</span>加文字
        </button>
        {textOpen && (
          <div className="fec-pop">
            <input
              autoFocus
              placeholder="输入要显示的文字"
              value={textValue}
              onChange={(e) => setTextValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addText()}
            />
            <button className="fec-primary" onClick={addText}>
              添加
            </button>
          </div>
        )}
      </div>

      <div className="fec-pop-wrap">
        <button className="fec-q" disabled={busy || !info} onClick={openCaptions}>
          <span className="fec-q-icon">字</span>生成字幕
        </button>
        {captionOpen && (
          <div className="fec-pop fec-pop-col">
            {clips.length === 0 ? (
              <span className="fec-muted">时间轴上还没有带声音的视频或音频，先导入素材</span>
            ) : (
              <>
                <label>
                  识别哪段声音
                  <select value={clipId} onChange={(e) => setClipId(e.target.value)}>
                    {clips.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.src.split("/").pop()}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  识别引擎
                  <select value={engine} onChange={(e) => setEngine(e.target.value)}>
                    {info?.engines.map((en) => (
                      <option key={en.key} value={en.key}>
                        {en.label}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="fec-muted">在你的电脑上识别，素材不会上传。第一次使用会下载语音模型。</span>
                <button className="fec-primary" onClick={makeCaptions}>
                  开始识别
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <label className="fec-q fec-select">
        画布
        <select value="" disabled={busy || !info} onChange={(e) => setCanvas(e.target.value)}>
          <option value="">选择尺寸…</option>
          {info?.presets.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
      </label>

      <button className="fec-q fec-export" disabled={!info} onClick={exportVideo}>
        导出视频
      </button>

      <span className={`fec-status fec-${status?.tone ?? "info"}`}>{status?.text}</span>

      <button className="fec-mode" onClick={onToggleSimple} title="简易模式只显示常用功能">
        {simple ? "切到专业模式" : "切到简易模式"}
      </button>
    </div>
  );
}
