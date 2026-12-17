// 画面 panel: place, size, rotate, flip, crop and keyframe the selected clip; its
// in / out / combo animation; the canvas background; reverse, freeze, picture in picture.
import { useEffect, useRef, useState } from "react";

type Values = { x: number; y: number; scale: number; rotation: number; opacity: number };
type Choice = { key: string; label: string };
type Motion = Values & {
  id: string;
  kind: string;
  start: number;
  duration: number;
  flipH: boolean;
  flipV: boolean;
  crop: [number, number, number, number];
  fit: "contain" | "cover";
  keyframes: (Values & { t: number })[];
  now: Values;
  animation: { in: string | null; out: string | null; combo: string | null };
  background: string | null;
  reversed: boolean;
  pip: boolean;
  animations: { in: Choice[]; out: Choice[]; combo: Choice[] };
};

type Props = {
  api: <T>(path: string, body?: unknown) => Promise<T>;
  run: (label: string, work: () => Promise<string>) => Promise<void>;
  playhead: () => number;
  selectedId: () => Promise<string | undefined>;
  projectId: string;
  canvas: { width: number; height: number };
  frame: string | null;
  busy: boolean;
};

const COLORS = ["#000000", "#ffffff", "#1c1d22", "#f4e9dc", "#ffb547", "#2a8d78", "#3b5bdb", "#e64980"];

export function PicturePanel({ api, run, playhead, selectedId, projectId, canvas, frame, busy }: Props) {
  const [tab, setTab] = useState<"basic" | "anim" | "bg" | "tools">("basic");
  const [m, setM] = useState<Motion | null | undefined>(undefined);
  const [draft, setDraft] = useState<Partial<Values & { crop: number[] }>>({});
  const [side, setSide] = useState<"in" | "out" | "combo">("in");
  const [animLen, setAnimLen] = useState(0.5);
  const [freezeLen, setFreezeLen] = useState(2);
  const [blur, setBlur] = useState(40);
  const [t, setT] = useState(playhead());
  const pipInput = useRef<HTMLInputElement>(null);
  const lastSel = useRef<string | undefined>(undefined);

  async function load(id?: string) {
    const sel = id ?? (await selectedId());
    lastSel.current = sel;
    if (!sel) return setM(null);
    try {
      setM(await api<Motion>(`motion?id=${encodeURIComponent(sel)}&at=${playhead()}`));
      setDraft({});
    } catch {
      setM(null);
    }
  }

  // Follow the selection and the playhead while the panel is open.
  useEffect(() => {
    load();
    const timer = setInterval(async () => {
      const sel = await selectedId();
      if (sel !== lastSel.current) load(sel);
    }, 1200);
    const onHash = () => {
      setT(playhead());
      if (lastSel.current) load(lastSel.current);
    };
    window.addEventListener("hashchange", onHash);
    return () => {
      clearInterval(timer);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  const edit = (label: string, path: string, body: object, done: string) =>
    run(label, async () => {
      await api(path, body);
      await load(m?.id);
      return done;
    });

  const v = { ...(m?.now ?? { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }), ...draft } as Values;
  const crop = (draft.crop as number[] | undefined) ?? m?.crop ?? [0, 0, 0, 0];
  const local = m ? Math.max(0, t - m.start) : 0;
  const keyHere = m?.keyframes.find((k) => Math.abs(k.t - local) < 0.06);
  const commit = (changes: object) => m && edit(m.keyframes.length ? "关键帧" : "调整画面", "transform", { id: m.id, at: playhead(), ...changes }, m.keyframes.length ? "已更新这一处的关键帧" : "已调整画面");

  const slider = (key: keyof Values, label: string, min: number, max: number, step: number, show: (n: number) => string, scale = 1) => (
    <label className="fec-slider" key={key}>
      <span>{label}</span>
      <input
        className="fec-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={v[key] * scale}
        disabled={busy}
        onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) / scale })}
        onPointerUp={() => draft[key] !== undefined && commit({ [key]: draft[key] })}
        onKeyUp={() => draft[key] !== undefined && commit({ [key]: draft[key] })}
        onDoubleClick={() => commit({ [key]: key === "scale" || key === "opacity" ? 1 : 0 })}
      />
      <em>{show(v[key])}</em>
    </label>
  );

  async function addPip(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    await run("画中画", async () => {
      const form = new FormData();
      form.append("file", file);
      const up = await fetch(`/api/projects/${encodeURIComponent(projectId)}/upload?dir=assets`, { method: "POST", body: form });
      const j = await up.json();
      if (!up.ok || !j.files?.length) throw new Error(j.error ?? "上传失败");
      const r = await api<{ id: string }>("pip", { path: j.files[0], start: playhead() });
      await load(r.id);
      return "已添加画中画，可在「基础」里拖动位置和大小";
    });
    if (pipInput.current) pipInput.current.value = "";
  }

  async function reverse() {
    if (!m) return;
    await run("倒放", async () => {
      let job = await api<{ id: string; state: string; message: string }>("reverse", { id: m.id });
      while (job.state === "running") {
        await new Promise((r) => setTimeout(r, 700));
        job = await api(`jobs/${job.id}`);
      }
      if (job.state === "error") throw new Error(job.message);
      await load(m.id);
      return job.message;
    });
  }

  const media = m && (m.kind === "video" || m.kind === "image");
  const animType = (s: "in" | "out" | "combo") => (m?.animation[s] ?? "").split(" ")[0] || "none";

  return (
    <div className="fec-pop fec-pop-wide fec-pop-pic">
      <div className="fec-seg fec-fx-tabs">
        {(
          [
            ["basic", "基础"],
            ["anim", "动画"],
            ["bg", "背景"],
            ["tools", "倒放 · 定格 · 画中画"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} className={tab === k ? "is-on" : ""} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>

      {m === undefined ? (
        <p className="fec-note">读取中…</p>
      ) : !m && tab !== "tools" ? (
        <p className="fec-note">先在下方时间轴上点选一个视频、图片或文字片段。要叠加一段画面，到「倒放 · 定格 · 画中画」里添加画中画。</p>
      ) : tab === "basic" && m ? (
        <>
          <div className="fec-pic-head">
            <span className="fec-pic-id">{m.id}</span>
            {m.pip && <span className="fec-chip">画中画</span>}
            {m.reversed && <span className="fec-chip">倒放</span>}
            <span className="fec-grow" />
            <button
              className="fec-btn"
              disabled={busy}
              onClick={() =>
                m.keyframes.length
                  ? edit("清除关键帧", "keyframe/remove", { id: m.id, all: true }, "已清除全部关键帧").then(() =>
                      commit({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, crop: [0, 0, 0, 0], fit: "contain" }),
                    )
                  : commit({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, crop: [0, 0, 0, 0], fit: "contain" })
              }
            >
              重置
            </button>
          </div>
          <div className="fec-sliders">
            {slider("x", "位置 X", -canvas.width, canvas.width, 2, (n) => `${Math.round(n)}`)}
            {slider("y", "位置 Y", -canvas.height, canvas.height, 2, (n) => `${Math.round(n)}`)}
            {slider("scale", "缩放", 5, 300, 1, (n) => `${Math.round(n * 100)}%`, 100)}
            {slider("rotation", "旋转", -180, 180, 1, (n) => `${Math.round(n)}°`)}
            {slider("opacity", "不透明度", 0, 100, 1, (n) => `${Math.round(n * 100)}%`, 100)}
          </div>
          <div className="fec-look-row fec-pic-row">
            <button className={`fec-btn${m.flipH ? " is-on" : ""}`} disabled={busy} onClick={() => commit({ flipH: !m.flipH })}>
              ⇋ 水平翻转
            </button>
            <button className={`fec-btn${m.flipV ? " is-on" : ""}`} disabled={busy} onClick={() => commit({ flipV: !m.flipV })}>
              ⇵ 垂直翻转
            </button>
            {media && (
              <div className="fec-seg">
                {(
                  [
                    ["contain", "适应"],
                    ["cover", "填充"],
                  ] as const
                ).map(([k, l]) => (
                  <button key={k} className={m.fit === k ? "is-on" : ""} disabled={busy} onClick={() => commit({ fit: k })}>
                    {l}
                  </button>
                ))}
              </div>
            )}
          </div>
          {media && (
            <div className="fec-crop">
              <span className="fec-crop-title">裁剪</span>
              {(["上", "右", "下", "左"] as const).map((l, i) => (
                <label key={l} className="fec-crop-one">
                  <span>{l}</span>
                  <input
                    className="fec-range"
                    type="range"
                    min={0}
                    max={45}
                    step={1}
                    value={crop[i]}
                    disabled={busy}
                    onChange={(e) => {
                      const c = [...crop];
                      c[i] = Number(e.target.value);
                      setDraft({ ...draft, crop: c });
                    }}
                    onPointerUp={() => draft.crop && commit({ crop: draft.crop })}
                    onKeyUp={() => draft.crop && commit({ crop: draft.crop })}
                  />
                  <em>{crop[i]}%</em>
                </label>
              ))}
            </div>
          )}
          <div className="fec-kf">
            <div className="fec-kf-bar" title="关键帧在这个片段里的位置">
              {m.keyframes.map((k) => (
                <i key={k.t} className={`fec-kf-dot${keyHere === k ? " is-here" : ""}`} style={{ left: `${(k.t / Math.max(0.01, m.duration)) * 100}%` }} />
              ))}
              <b className="fec-kf-head" style={{ left: `${Math.min(100, (local / Math.max(0.01, m.duration)) * 100)}%` }} />
            </div>
            {keyHere ? (
              <button className="fec-btn" disabled={busy} onClick={() => edit("删除关键帧", "keyframe/remove", { id: m.id, at: playhead() }, "已删除这一处的关键帧")}>
                ◇ 删除此处关键帧
              </button>
            ) : (
              <button
                className="fec-btn fec-btn-primary"
                disabled={busy || t < m.start || t > m.start + m.duration}
                onClick={() => edit("添加关键帧", "transform", { id: m.id, at: playhead(), keyframe: true }, "已在播放头添加关键帧：移动播放头再改位置或大小，画面就会动起来")}
              >
                ◆ 在播放头添加关键帧
              </button>
            )}
          </div>
          <p className="fec-note">
            {m.keyframes.length
              ? `${m.keyframes.length} 个关键帧。移动播放头后调整上面的数值，会在那里自动加一个关键帧。`
              : "加两个以上关键帧，画面就会在它们之间移动、缩放、旋转或变透明。"}
          </p>
        </>
      ) : tab === "anim" && m ? (
        <>
          <div className="fec-seg">
            {(
              [
                ["in", "入场"],
                ["out", "出场"],
                ["combo", "组合"],
              ] as const
            ).map(([k, l]) => (
              <button key={k} className={side === k ? "is-on" : ""} onClick={() => setSide(k)}>
                {l}
                {animType(k) !== "none" ? " ●" : ""}
              </button>
            ))}
          </div>
          <div className="fec-looks fec-ca-grid">
            {[{ key: "none", label: "无" }, ...m.animations[side]].map((a) => (
              <button
                key={a.key}
                className={`fec-look fec-ca fec-ca-${side}-${a.key}${animType(side) === a.key ? " is-on" : ""}`}
                disabled={busy}
                onClick={() => edit("片段动画", "clip-animation", { id: m.id, side, type: a.key, duration: animLen }, a.key === "none" ? "已去掉动画" : `已加上「${a.label}」`)}
              >
                <span className="fec-look-sample">
                  <img className="fec-frame fec-ca-img" src={frame ?? undefined} alt="" draggable={false} />
                </span>
                <span className="fec-look-name">{a.label}</span>
              </button>
            ))}
          </div>
          {side !== "combo" && (
            <label className="fec-slider">
              <span>动画时长</span>
              <input
                className="fec-range"
                type="range"
                min={0.2}
                max={2}
                step={0.1}
                value={animLen}
                onChange={(e) => setAnimLen(Number(e.target.value))}
                onPointerUp={() => animType(side) !== "none" && edit("片段动画", "clip-animation", { id: m.id, side, type: animType(side), duration: animLen }, `动画时长 ${animLen} 秒`)}
              />
              <em>{animLen.toFixed(1)}s</em>
            </label>
          )}
          <p className="fec-note">入场和出场可以一起用；组合动画贯穿整个片段，会替换掉入场和出场。</p>
        </>
      ) : tab === "bg" && m ? (
        <>
          <div className="fec-looks fec-bg-grid">
            <button className={`fec-look${!m.background ? " is-on" : ""}`} disabled={busy} onClick={() => edit("背景", "background", { id: m.id, type: "none" }, "已去掉模糊背景")}>
              <span className="fec-look-sample fec-bg-tile">
                <span className="fec-bg-none" />
                <img className="fec-bg-fg" src={frame ?? undefined} alt="" />
              </span>
              <span className="fec-look-name">无</span>
            </button>
            {(
              [
                [20, "轻度模糊"],
                [40, "模糊"],
                [80, "强模糊"],
              ] as const
            ).map(([n, l]) => (
              <button
                key={n}
                className={`fec-look${m.background === `blur:${n}` ? " is-on" : ""}`}
                disabled={busy}
                onClick={() => {
                  setBlur(n);
                  edit("背景", "background", { id: m.id, type: "blur", amount: n }, `已用「${l}」填满画布`);
                }}
              >
                <span className="fec-look-sample fec-bg-tile">
                  <img className="fec-bg-blur" src={frame ?? undefined} alt="" style={{ filter: `blur(${n / 10}px) brightness(.82)` }} />
                  <img className="fec-bg-fg" src={frame ?? undefined} alt="" />
                </span>
                <span className="fec-look-name">{l}</span>
              </button>
            ))}
          </div>
          <div className="fec-look-row">
            <span>颜色</span>
            {COLORS.map((c) => (
              <button key={c} className="fec-swatch" style={{ background: c }} title={c} disabled={busy} onClick={() => edit("背景", "background", { type: "color", color: c }, "已换画布颜色")} />
            ))}
          </div>
          <button className="fec-btn" disabled={busy} onClick={() => edit("背景", "background", { type: "blur", amount: blur }, "所有主画面都用模糊背景填满了")}>
            模糊背景应用到全部画面
          </button>
          <p className="fec-note">横屏素材放进竖屏时，用它自己的模糊画面填满上下空白。颜色是整个画布的底色。</p>
        </>
      ) : (
        <>
          <div className="fec-tool-grid">
            <button className="fec-big" disabled={busy || !m || m.kind !== "video"} onClick={reverse}>
              <b>⟲</b>
              <span>{m?.reversed ? "恢复正放" : "倒放"}</span>
              <small>{m?.kind === "video" ? "整段倒着播放，声音一起倒" : "选中一个视频片段"}</small>
            </button>
            <div className="fec-big">
              <b>❚❚</b>
              <span>定格</span>
              <div className="fec-seg">
                {[1, 2, 3, 5].map((n) => (
                  <button key={n} className={freezeLen === n ? "is-on" : ""} onClick={() => setFreezeLen(n)}>
                    {n}秒
                  </button>
                ))}
              </div>
              <button
                className="fec-btn fec-btn-primary"
                disabled={busy || !m || m.kind !== "video" || t < m.start || t > m.start + m.duration}
                onClick={() => m && edit("定格", "freeze", { id: m.id, at: playhead(), duration: freezeLen }, `已在播放头定格 ${freezeLen} 秒，后面的内容往后顺延`)}
              >
                在播放头定格
              </button>
            </div>
            <button className="fec-big" disabled={busy} onClick={() => pipInput.current?.click()}>
              <b>⧉</b>
              <span>添加画中画</span>
              <small>在播放头叠加一段视频或图片</small>
            </button>
          </div>
          <input ref={pipInput} type="file" accept="video/*,image/*" hidden onChange={(e) => addPip(e.target.files)} />
        </>
      )}
    </div>
  );
}
