import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { parseSourceDocument } from "@hyperframes/studio-server";
import {
  addMedia,
  addText,
  bringIntoProject,
  captionsHtml,
  createProjectApi,
  emptyStarterProject,
  getCaptions,
  getProject,
  addEffect,
  EFFECTS,
  addTransitions,
  keepIntervals,
  setFilter,
  setTextAnimation,
  listCuts,
  setCutTransition,
  listSoundClips,
  removeBackgroundMusic,
  setBackgroundMusic,
  setClipTransition,
  phrasesFromTranscript,
  removePauses,
  removeClip,
  setCanvas,
  setCaptions,
  setCaptionLook,
  splitClip,
  updateClip,
  setClipTransform,
  removeKeyframe,
  getClipMotion,
  setClipAnimation,
  setBackground,
  reverseClip,
  freezeFrame,
  syncIfNeeded,
} from "../src/project.mjs";
import { STARTER_HTML, fakeHyperFrames, makeTestMusic, makeTestVideo } from "./helpers.mjs";

describe("phrasesFromTranscript", () => {
  test("turns Traditional into Simplified and splits at punctuation", () => {
    const out = phrasesFromTranscript([{ text: "大家好，歡迎使用開源視頻剪輯器。", start: 0, end: 3 }]);
    assert.deepEqual(
      out.map((p) => p.text),
      ["大家好", "欢迎使用开源视频剪辑器"],
    );
    assert.equal(out[0].start, 0);
    assert.equal(out.at(-1).end, 3);
  });

  test("cuts long runs to 12 characters and shares time by length", () => {
    const out = phrasesFromTranscript([{ text: "一二三四五六七八九十一二三四五六", start: 10, end: 14 }]);
    assert.deepEqual(
      out.map((p) => p.text.length),
      [12, 4],
    );
    assert.equal(out[0].end, 13);
  });

  test("drops music and empty segments", () => {
    assert.deepEqual(phrasesFromTranscript([{ text: "♪", start: 0, end: 1 }, { text: " ", start: 1, end: 2 }]), []);
  });
});

test("keepIntervals keeps speech, pads it and bridges short pauses", () => {
  const speech = [{ start: 1, end: 2 }, { start: 2.2, end: 3 }, { start: 5, end: 6 }];
  assert.deepEqual(keepIntervals(speech, 0, 10, { minPause: 0.4, pad: 0.1 }), [
    { start: 0.9, end: 3.1 },
    { start: 4.9, end: 6.1 },
  ]);
  assert.deepEqual(keepIntervals(speech, 1.5, 5.5, { pad: 0 }), [
    { start: 1.5, end: 3 },
    { start: 5, end: 5.5 },
  ]);
});

test("emptyStarterProject removes only the template's placeholder title", () => {
  const out = emptyStarterProject(STARTER_HTML);
  const doc = parseSourceDocument(out).document;
  assert.equal(doc.getElementById("title"), null);
  assert.equal(doc.getElementById("root").getAttribute("data-duration"), "1");
  assert.equal(emptyStarterProject(out), null, "a second call leaves the project alone");
});

describe("project edits", () => {
  let hf;
  let api;
  before(async () => {
    hf = await fakeHyperFrames({ html: emptyStarterProject(STARTER_HTML) });
    api = createProjectApi(hf);
  });
  after(() => hf.close());

  test("add, restyle, split and remove text; the video length follows the clips", async () => {
    const added = await addText(api, { text: "开源剪映平替", start: 1, duration: 4 });
    assert.equal(added.id, "text-1");
    let project = await getProject(api);
    assert.equal(project.duration, 5);
    assert.equal(project.clips[0].text, "开源剪映平替");

    const styled = await updateClip(api, "text-1", { text: "人和 AI 一起剪", style: { top: "30%", fontSize: "96px" } });
    assert.match(styled.style, /top: 30%/);
    assert.match(styled.style, /font-size: 96px/);
    assert.equal(styled.text, "人和 AI 一起剪");

    const { first, second } = await splitClip(api, "text-1", 3);
    assert.deepEqual([first.start, first.end, second.start, second.end], [1, 3, 3, 5]);
    assert.equal(second.id, "text-2");

    await removeClip(api, "text-2");
    project = await getProject(api);
    assert.equal(project.clips.length, 1);
    assert.equal(project.duration, 3, "the video shrinks when its last clip goes");
  });

  test("text looks set their CSS and keep the Chinese font", async () => {
    const t = await addText(api, { text: "角标", start: 0, duration: 1, look: "label" });
    const clip = (await getProject(api)).clips.find((c) => c.id === t.id);
    assert.match(clip.style, /border-radius: 999px/);
    assert.match(clip.style, /left: 6%/);
    assert.doesNotMatch(clip.style, /left: 0;/, "the look replaces the base position");
    assert.match(clip.style, /font-family/);
    await assert.rejects(addText(api, { text: "x", look: "neon" }), /文字样式只能是/);
    await removeClip(api, t.id);
  });

  test("refuses bad edits with a clear message", async () => {
    await assert.rejects(updateClip(api, "nope-1", { start: 1 }), /没有 id 为「nope-1」/);
    await assert.rejects(updateClip(api, "text-1", { volume: 1 }), /只有视频和音频/);
    await assert.rejects(updateClip(api, "text-1", { style: { color: "red; background: url(x)" } }), /不能包含/);
    await assert.rejects(splitClip(api, "text-1", 99), /分割点要在片段内部/);
  });

  test("canvas presets resize the page and full-frame clips", async () => {
    const r = await setCanvas(api, "horizontal");
    assert.deepEqual([r.width, r.height], [1920, 1080]);
    const html = await hf.readIndex();
    assert.match(html, /data-width="1920"/);
    assert.match(html, /width=1920, height=1080/);
    assert.match(html, /width: 1920px/);
    await assert.rejects(setCanvas(api, "tiktok-huge"), /没有这个画布预设/);
    await setCanvas(api, "vertical");
  });

  test("a video from elsewhere is copied in and placed with its sound", async () => {
    const mediaDir = await mkdtemp(join(tmpdir(), "fec-media-"));
    const video = await makeTestVideo(mediaDir, 2);
    const rel = await bringIntoProject(api, video);
    assert.match(rel, /^assets\/clip(-\d+)?\.mp4$/);
    const clip = await addMedia(api, { path: rel, start: 0 });
    assert.equal(clip.kind, "video");
    assert.ok(Math.abs(clip.duration - 2) < 0.1, `duration ${clip.duration}`);
    const project = await getProject(api);
    const v = project.clips.find((c) => c.id === clip.id);
    assert.equal(v.muted, false, "video with sound is not muted");

    const halves = await splitClip(api, clip.id, 0.5);
    assert.equal(halves.second.mediaStart, 0.5, "the second half starts later in the file");
    await updateClip(api, halves.second.id, { speed: 2, volume: 0.5 });
    const after = (await getProject(api)).clips.find((c) => c.id === halves.second.id);
    assert.equal(after.speed, 2);
    assert.equal(after.volume, 0.5);
    await assert.rejects(bringIntoProject(api, "/no/such/file.mp4"), /找不到文件/);
    await rm(mediaDir, { recursive: true, force: true });
  });

  test("captions can be read and rewritten", async () => {
    assert.deepEqual((await getCaptions(api)).phrases, []);
    await assert.rejects(setCaptions(api, [{ text: "x", start: 0, end: 1 }]), /还没有字幕/);
    await api.writeText(
      "compositions/captions.html",
      captionsHtml({ phrases: [{ text: "剪机器", start: 0, end: 1 }], width: 1080, height: 1920, duration: 1 }),
    );
    assert.equal((await getCaptions(api)).phrases[0].text, "剪机器");
    await setCaptions(api, [
      { text: "第二句", start: 1, end: 2 },
      { text: "剪辑器", start: 0, end: 1 },
    ]);
    const { phrases } = await getCaptions(api);
    assert.deepEqual(
      phrases.map((p) => p.text),
      ["剪辑器", "第二句"],
      "sorted by time",
    );
    await assert.rejects(setCaptions(api, [{ text: "坏", start: 2, end: 1 }]), /时间不对/);
  });

  test("caption looks are kept when lines change and follow the canvas", async () => {
    const r = await setCaptionLook(api, { preset: "yellow", position: "top" });
    assert.deepEqual(r.look, { preset: "yellow", position: "top", size: "medium" });
    let file = await api.readText("compositions/captions.html");
    assert.match(file.content, /color: #ffe14d/);
    await setCaptions(api, [{ text: "还是黄字", start: 0, end: 1 }]);
    assert.equal((await getCaptions(api)).look.preset, "yellow", "editing lines keeps the look");
    await setCaptionLook(api, { preset: "pop" });
    file = await api.readText("compositions/captions.html");
    assert.match(file.content, /back\.out/, "pop captions bounce in");
    await setCanvas(api, "horizontal");
    file = await api.readText("compositions/captions.html");
    assert.match(file.content, /data-width="1920"/, "captions are redrawn for the new canvas");
    await setCanvas(api, "vertical");
    await assert.rejects(setCaptionLook(api, { preset: "rainbow" }), /preset 只能是/);
  });

  test("cutting pauses closes the gaps and moves text and captions with the words", async () => {
    const mediaDir = await mkdtemp(join(tmpdir(), "fec-media-"));
    const rel = await bringIntoProject(api, await makeTestVideo(mediaDir, 6));
    await rm(mediaDir, { recursive: true, force: true });
    const start = (await getProject(api)).duration;
    const clip = await addMedia(api, { path: rel, start });
    const title = await addText(api, { text: "第二句", start: start + 4, duration: 1 });
    const tail = await addText(api, { text: "片尾", start: start + 6, duration: 1 });
    await setCaptions(api, [
      { text: "第一句", start: start + 0.5, end: start + 1.5 },
      { text: "第二句", start: start + 4, end: start + 5 },
    ]);
    // Speech at 0.5–1.5 s and 4–5 s of the file: 3.5 s of pause and silence to cut.
    const speech = [{ start: 0.5, end: 1.5 }, { start: 4, end: 5 }];
    await setClipTransition(api, { id: clip.id, side: "both", type: "zoom", duration: 0.3 });
    const r = await removePauses(api, { clipId: clip.id, pad: 0, detect: async () => speech });
    assert.equal(r.pieces, 2);
    assert.equal(r.removedSeconds, 4);
    const p = await getProject(api);
    const pieces = p.clips.filter((c) => r.clips.includes(c.id));
    assert.deepEqual(pieces.map((c) => [c.start, c.duration, c.mediaStart]), [
      [start, 1, 0.5],
      [start + 1, 1, 4],
    ]);
    assert.equal(pieces[0].transitionIn, "zoom 0.3", "the first piece keeps the way in");
    assert.equal(pieces[0].transitionOut, undefined, "no transition inside the cut-down clip");
    assert.equal(pieces[1].transitionIn, undefined);
    assert.equal(pieces[1].transitionOut, "zoom 0.3", "the last piece keeps the way out");
    assert.equal(p.clips.find((c) => c.id === title.id).start, start + 1, "text follows its words");
    assert.equal(p.clips.find((c) => c.id === tail.id).start, start + 2, "later clips move up");
    const caps = (await getCaptions(api)).phrases;
    assert.deepEqual(caps.map((c) => [c.text, c.start, c.end]), [
      ["第一句", start, start + 1],
      ["第二句", start + 1, start + 2],
    ]);
    const again = await removePauses(api, { clipId: r.clips[0], pad: 0, detect: async () => [{ start: 0.5, end: 1.5 }] });
    assert.equal(again.removedSeconds, 0, "nothing left to cut");
  });

  test("transitions go on the cuts between shots, once, and splits keep them at the ends", async () => {
    const shots = (await getProject(api)).clips.filter((c) => c.kind === "video");
    const r = await addTransitions(api, { type: "zoom", duration: 0.6 });
    assert.ok(r.cuts >= 1, `cuts ${r.cuts}`);
    let html = await hf.readIndex();
    assert.equal(html.match(/id="fec-transitions"/g).length, 1);
    await addTransitions(api, { type: "flash" });
    html = await hf.readIndex();
    assert.equal(html.match(/id="fec-transitions"/g).length, 1, "the page script is added only once");
    let p = await getProject(api);
    const second = p.clips.find((c) => c.id === shots[1].id);
    assert.match(second.transitionIn, /^flash /, "flash fades through the cut");
    const last = p.clips.filter((c) => c.kind === "video").at(-1);
    assert.equal(last.transitionOut, "fade 0.8", "the video fades out at the end");
    const halves = await splitClip(api, last.id, last.start + last.duration / 2);
    assert.equal(halves.first.transitionOut, undefined, "no transition at the new cut");
    assert.equal(halves.second.transitionOut, "fade 0.8", "the end fade stays at the end");
    const t = await setClipTransition(api, { id: halves.second.id, side: "out", type: "none" });
    assert.equal(t.transitionOut, undefined);
    await assert.rejects(setClipTransition(api, { id: last.id, type: "spin" }), /进出场只能是/);
    html = await hf.readIndex();
    assert.match(html, /data-fade-in="0\.3"/, "the sound eases in with the picture");
  });

  test("overlap transitions run the outgoing shot on, keep the next shot's timing, and come off cleanly", async () => {
    const mediaDir = await mkdtemp(join(tmpdir(), "fec-media-"));
    const rel = await bringIntoProject(api, await makeTestVideo(mediaDir, 4));
    await rm(mediaDir, { recursive: true, force: true });
    const at = (await getProject(api)).duration + 1;
    // A: 0–1.5 s of the file (spare footage after), B: 2–4 s of the file.
    const a = await addMedia(api, { path: rel, start: at });
    await updateClip(api, a.id, { duration: 1.5 });
    const b = await addMedia(api, { path: rel, start: at + 1.5 });
    await updateClip(api, b.id, { duration: 2 });
    let p = await getProject(api);
    const before = (id) => p.clips.find((c) => c.id === id);
    const bBefore = { ...before(b.id) };

    const r = await setCutTransition(api, { from: a.id, to: b.id, type: "push", duration: 0.6 });
    assert.equal(r.how, "overlap");
    p = await getProject(api);
    const A = p.clips.find((c) => c.id === a.id);
    const B = p.clips.find((c) => c.id === b.id);
    assert.equal(A.duration, 2.1, "the outgoing shot plays 0.6 s past the cut");
    assert.equal(B.start, bBefore.start, "the incoming shot keeps its time");
    assert.notEqual(A.track, B.track, "overlapping shots are on different tracks");
    assert.equal(B.transition, `push 0.6 from ${a.id}`);
    const long = await setCutTransition(api, { from: a.id, to: b.id, type: "push", duration: 3 });
    assert.equal(long.how, "overlap");
    assert.equal((await getProject(api)).clips.find((c) => c.id === a.id).duration, 2.25, "never longer than half the shorter shot");
    await setCutTransition(api, { from: a.id, to: b.id, type: "push", duration: 0.6 });
    const cut = (await listCuts(api)).find((c) => c.from === a.id);
    assert.deepEqual([cut.to, cut.type, cut.duration], [b.id, "push", 0.6]);

    // A shot with no spare footage before it and none after the other one fades through.
    await updateClip(api, b.id, { mediaStart: 0 });
    await updateClip(api, a.id, { mediaStart: 2.5, duration: 1.5 });
    const faded = await setCutTransition(api, { from: a.id, to: b.id, type: "wipe", duration: 0.6 });
    assert.equal(faded.how, "edge");
    await updateClip(api, a.id, { mediaStart: 0, duration: 1.5 });

    await setCutTransition(api, { from: a.id, to: b.id, type: "dissolve", duration: 0.6 });
    const cleared = await setCutTransition(api, { from: a.id, to: b.id, type: "none" });
    assert.equal(cleared.how, "none");
    p = await getProject(api);
    assert.equal(p.clips.find((c) => c.id === a.id).duration, 1.5, "back to a plain cut");
    assert.equal(p.clips.find((c) => c.id === b.id).track, bBefore.track);
    await assert.rejects(setCutTransition(api, { from: b.id, to: a.id, type: "push" }), /不是前后相接/);

    // Splitting the outgoing shot moves the transition to its second half.
    await setCutTransition(api, { from: a.id, to: b.id, type: "zoom", duration: 0.6 });
    const halves = await splitClip(api, a.id, at + 0.5);
    p = await getProject(api);
    assert.equal(p.clips.find((c) => c.id === halves.first.id).duration, 0.5);
    assert.equal(p.clips.find((c) => c.id === b.id).transition, `zoom 0.6 from ${halves.second.id}`);
    const mixed = await addTransitions(api, { type: "mix" });
    assert.ok(mixed.overlapped >= 1);
    await addTransitions(api, { type: "none" });
    assert.ok((await listCuts(api)).every((c) => c.type === "none"));
  });

  test("filters colour every shot, add up with adjustments, and come off", async () => {
    const r = await setFilter(api, { filter: "film", intensity: 0.5, brightness: 20 });
    assert.ok(r.clips.length >= 2);
    let html = await hf.readIndex();
    assert.match(html, /<svg[^>]* id="fec-filter-defs"/);
    assert.match(html, /id="fec-film-50"/);
    assert.match(html, /filter: url\(#fec-film-50\) contrast\(0\.98\) saturate\(0\.93\) brightness\(1\.1\)/);
    // Changing one field keeps the rest.
    const one = await setFilter(api, { id: r.clips[0], warmth: -40 });
    assert.deepEqual(one.look, { filter: "film", intensity: 0.5, brightness: 20, warmth: -40 });
    html = await hf.readIndex();
    assert.match(html, /id="fec-temp-c40"/);
    assert.equal(html.match(/id="fec-film-50"/g).length, 1, "each colour matrix once");
    const p = await getProject(api);
    assert.equal(p.clips.find((c) => c.id === r.clips[0]).filter.warmth, -40);
    await setFilter(api, { filter: "none", brightness: 0, warmth: 0 });
    html = await hf.readIndex();
    assert.doesNotMatch(html, / data-fec-filter="/);
    assert.doesNotMatch(html, /filter: url/);
    await assert.rejects(setFilter(api, { filter: "sepia-x" }), /滤镜只能是/);
  });

  test("effects sit on their own track inside the video and move with pause cuts", async () => {
    const length = (await getProject(api)).duration;
    const fx = await addEffect(api, { type: "vhs", start: 1, duration: 2, amount: 0.8 });
    assert.equal(fx.kind, "effect");
    assert.deepEqual([fx.start, fx.duration, fx.effect, fx.amount], [1, 2, "vhs", 0.8]);
    const whole = await addEffect(api, { type: "grain", whole: true });
    assert.equal(whole.duration, length);
    const late = await addEffect(api, { type: "shake", start: length + 50, duration: 5 });
    assert.ok(late.start + late.duration <= length + 0.01, "never past the end of the video");
    assert.equal((await getProject(api)).duration, length, "effects do not make the video longer");
    const html = await hf.readIndex();
    assert.equal(html.match(/id="fec-effects"/g).length, 1);
    assert.match(html, /PLAY ▶/);
    await assert.rejects(addEffect(api, { type: "fireworks" }), /特效只能是/);
    // Effects that filter the whole picture share one filter chain, written once, with
    // its steps side by side (a self-closed tag read as HTML would nest them and break it).
    const g1 = await addEffect(api, { type: "glitch", start: 0, duration: 1 });
    const g2 = await addEffect(api, { type: "rgbsplit", start: 0.5, duration: 1 });
    const chained = await hf.readIndex();
    assert.equal(chained.match(/id="fec-fxc"/g).length, 1);
    const chain = chained.slice(chained.indexOf('id="fec-fxc"'), chained.indexOf("</filter>", chained.indexOf('id="fec-fxc"')));
    assert.match(chain, /id="fec-fxc-m"[^>]*(\/>|>\s*<\/fegaussianblur>)/i, "blur step closed before the next one");
    assert.match(chain, /id="fec-fxc-b"/);
    // Every effect builds without throwing.
    for (const type of Object.keys(EFFECTS)) await removeClip(api, (await addEffect(api, { type, start: 0, duration: 1 })).id);
    for (const id of [fx.id, whole.id, late.id, g1.id, g2.id]) await removeClip(api, id);
  });

  test("text animations go on text only", async () => {
    const t = await addText(api, { text: "逐字出现", start: 0, duration: 2 });
    const r = await setTextAnimation(api, { id: t.id, type: "typewriter", duration: 1.2 });
    assert.deepEqual(r.clips, [t.id]);
    assert.equal((await getProject(api)).clips.find((c) => c.id === t.id).animation, "typewriter 1.2");
    const all = await setTextAnimation(api, { type: "pop" });
    assert.ok(all.clips.includes(t.id));
    const video = (await getProject(api)).clips.find((c) => c.kind === "video");
    await assert.rejects(setTextAnimation(api, { id: video.id, type: "pop" }), /不是文字片段/);
    await setTextAnimation(api, { type: "none" });
    assert.doesNotMatch(await hf.readIndex(), / data-fec-anim="/);
    await removeClip(api, t.id);
  });

  test("background music fills the video, repeats, and dips under speech", async () => {
    const mediaDir = await mkdtemp(join(tmpdir(), "fec-media-"));
    const song = await bringIntoProject(api, await makeTestMusic(mediaDir, 4));
    await rm(mediaDir, { recursive: true, force: true });
    const before = (await getProject(api)).duration;
    const sound = await listSoundClips(api);
    // Pretend every sound clip speaks for its first second.
    const detect = async () => [{ start: 0, end: 1 }];
    const r = await setBackgroundMusic(api, { path: song, volume: 0.25, detect });
    assert.equal(r.clips.length, Math.ceil(before / 4), "repeated to fill the video");
    assert.ok(r.speech >= 1);
    let p = await getProject(api);
    assert.equal(p.duration, before, "music never makes the video longer");
    const music = p.clips.filter((c) => c.music);
    assert.equal(music.length, r.clips.length);
    assert.equal(music[0].volume, 0.25);
    const html = await hf.readIndex();
    assert.match(html, /data-automation="\{&quot;version&quot;:1|data-automation='\{"version":1/, "volume lane written");
    assert.match(html, /"v":0\.3|&quot;v&quot;:0\.3/, "dips to 30% under speech");
    assert.equal((await listSoundClips(api)).length, sound.length, "music is not captioned or cut");

    const again = await setBackgroundMusic(api, { volume: 0.5, duck: false, detect });
    assert.equal(again.src, song, "the same song is laid again");
    p = await getProject(api);
    assert.ok(p.clips.filter((c) => c.music).every((c) => c.volume === 0.5));
    assert.doesNotMatch(await hf.readIndex(), /data-automation/);
    await removeBackgroundMusic(api);
    assert.equal((await getProject(api)).clips.filter((c) => c.music).length, 0);
    await assert.rejects(removeBackgroundMusic(api), /没有背景音乐/);
  });

  test("edits made together become one history entry with the right author", async () => {
    await api.asHistoryEntry({ kind: "agent", name: "Claude Code" }, "加标题", () => addText(api, { text: "标题" }));
    const entry = hf.history.at(-1);
    assert.deepEqual(entry.who, { kind: "agent", name: "Claude Code" });
    assert.equal(entry.label, "加标题");
  });
});

describe("picture and motion", () => {
  let hf;
  let api;
  let tmp;
  let main;
  before(async () => {
    hf = await fakeHyperFrames({ html: emptyStarterProject(STARTER_HTML) });
    api = createProjectApi(hf);
    tmp = await mkdtemp(join(tmpdir(), "fec-motion-"));
    const rel = await bringIntoProject(api, await makeTestVideo(tmp, 4));
    main = await addMedia(api, { path: rel, start: 0 });
  });
  after(async () => {
    await hf.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const style = async (id) => (await getProject(api)).clips.find((c) => c.id === id)?.style ?? "";

  test("placement uses translate / rotate / scale and crop uses object-view-box", async () => {
    const r = await setClipTransform(api, { id: main.id, x: 100, y: -50, scale: 0.5, rotation: 15, flipH: true, crop: [10, 0, 10, 0] });
    assert.deepEqual([r.x, r.y, r.scale, r.rotation, r.flipH], [100, -50, 0.5, 15, true]);
    const st = await style(main.id);
    assert.match(st, /--fec-x: 100/);
    assert.match(st, /scale: calc\(var\(--fec-s\) \* -1\) calc\(var\(--fec-s\) \* 1\)/);
    assert.match(st, /object-view-box: inset\(10% 0% 10% 0%\)/);
    assert.doesNotMatch(st, /transform:/, "transform stays free for transitions and animations");
    assert.match(await hf.readIndex(), /id="fec-motion"/);
    await setClipTransform(api, { id: main.id, x: 0, y: 0, scale: 1, rotation: 0, flipH: false, crop: [0, 0, 0, 0] });
    assert.doesNotMatch(await style(main.id), /--fec-x|object-view-box/, "back to plain when everything is default");
  });

  test("keyframes key values at the playhead, interpolate, and survive a split", async () => {
    await setClipTransform(api, { id: main.id, keyframe: true, at: 0, scale: 1 });
    await setClipTransform(api, { id: main.id, at: 2, scale: 2, x: 200 });
    let m = await getClipMotion(api, { id: main.id, at: 1 });
    assert.equal(m.keyframes.length, 2);
    assert.equal(m.now.scale, 1.5);
    assert.equal(m.now.x, 100);
    await splitClip(api, main.id, 1);
    const second = (await getProject(api)).clips.find((c) => c.kind === "video" && c.start === 1);
    m = await getClipMotion(api, { id: second.id, at: 1 });
    assert.equal(m.keyframes[0].t, 0, "the second half starts with a keyframe where the picture was");
    assert.equal(m.now.scale, 1.5);
    assert.ok(m.keyframes.every((k) => k.t >= 0), "never a keyframe before the clip starts");
    await removeKeyframe(api, { id: second.id, all: true });
    assert.equal((await getClipMotion(api, { id: second.id })).keyframes.length, 0);
    await removeClip(api, second.id);
    await updateClip(api, main.id, { duration: 4 });
    await removeKeyframe(api, { id: main.id, all: true });
    await setClipTransform(api, { id: main.id, scale: 1, x: 0 });
  });

  test("clip animations: in and out, or a combo instead", async () => {
    await setClipAnimation(api, { id: main.id, side: "in", type: "slideleft", duration: 0.6 });
    await setClipAnimation(api, { id: main.id, side: "out", type: "fade", duration: 9 });
    let c = (await getProject(api)).clips.find((x) => x.id === main.id);
    assert.equal(c.animationIn, "slideleft 0.6");
    assert.equal(c.animationOut, "fade 2", "never longer than half the clip");
    await setClipAnimation(api, { id: main.id, side: "combo", type: "breathe" });
    c = (await getProject(api)).clips.find((x) => x.id === main.id);
    assert.equal(c.animationCombo, "breathe");
    assert.equal(c.animationIn, undefined);
    await assert.rejects(setClipAnimation(api, { id: main.id, side: "in", type: "teleport" }), /动画只能是/);
    await setClipAnimation(api, { id: main.id, side: "combo", type: "none" });
  });

  test("a blurred background follows its clip through moves, splits and removal", async () => {
    await setBackground(api, { id: main.id, type: "blur", amount: 30 });
    let doc = parseSourceDocument(await hf.readIndex()).document;
    let bg = doc.querySelector('[data-fec-bg-of="' + main.id + '"]');
    assert.ok(bg, "a background copy is made");
    assert.match(bg.getAttribute("style"), /blur\(30px\)/);
    assert.ok(!(await getProject(api)).clips.some((c) => c.kind === "background"), "hidden from the clip list");
    await updateClip(api, main.id, { start: 1 });
    doc = parseSourceDocument(await hf.readIndex()).document;
    assert.equal(doc.querySelector('[data-fec-bg-of="' + main.id + '"]').getAttribute("data-start"), "1");
    await splitClip(api, main.id, 3);
    doc = parseSourceDocument(await hf.readIndex()).document;
    assert.equal(doc.querySelectorAll("[data-fec-bg-of]").length, 2, "each half has one");
    // An edit made in the editor's own timeline (straight to the file) is caught up later.
    const { content, version } = await api.readText("index.html");
    await api.writeText("index.html", content.replace(/(id="video-1"[^>]*data-start=")1"/, '$12"').replace(/(data-start=")1("[^>]*id="video-1")/, "$12$2"), version);
    await syncIfNeeded(api);
    doc = parseSourceDocument(await hf.readIndex()).document;
    const owner = doc.getElementById(main.id);
    assert.equal(doc.querySelector('[data-fec-bg-of="' + main.id + '"]').getAttribute("data-start"), owner.getAttribute("data-start"));
    const second = (await getProject(api)).clips.find((c) => c.kind === "video" && c.id !== main.id);
    await removeClip(api, second.id);
    await setBackground(api, { type: "none" });
    doc = parseSourceDocument(await hf.readIndex()).document;
    assert.equal(doc.querySelectorAll("[data-fec-bg-of]").length, 0);
    await updateClip(api, main.id, { start: 0, duration: 4 });
  });

  test("picture in picture sits small, on top, and is not a shot for transitions", async () => {
    const rel = (await getProject(api)).clips.find((c) => c.id === main.id).src;
    const pip = await addMedia(api, { path: rel, start: 0.5, pip: true });
    assert.equal(pip.pip, true);
    const m = await getClipMotion(api, { id: pip.id });
    assert.equal(m.scale, 0.42);
    assert.ok(m.x > 0 && m.y < 0, "top right");
    const r = await addTransitions(api, { type: "dissolve" });
    assert.equal(r.cuts, 0, "a picture in picture makes no cut with the main video");
    await removeClip(api, pip.id);
  });

  test("freeze frame holds a still, moves what follows, and reverse makes a backwards copy", async () => {
    const t = await addText(api, { text: "后面的字", start: 3, duration: 1 });
    const f = await freezeFrame(api, { id: main.id, at: 2, duration: 1.5 });
    const p = await getProject(api);
    const still = p.clips.find((c) => c.id === f.id);
    assert.equal(still.kind, "image");
    assert.deepEqual([still.start, still.duration], [2, 1.5]);
    const tail = p.clips.find((c) => c.id === f.after);
    assert.deepEqual([tail.start, tail.duration, tail.mediaStart], [3.5, 2, 2]);
    assert.equal(p.clips.find((c) => c.id === t.id).start, 4.5, "text after the freeze moves too");
    assert.equal(p.duration, 5.5);

    const r = await reverseClip(api, { id: tail.id });
    assert.equal(r.reversed, true);
    let c = (await getProject(api)).clips.find((x) => x.id === tail.id);
    assert.match(c.src, /^assets\/reversed\/.*-rev\.mp4$/);
    assert.equal(c.mediaStart, 0);
    assert.equal(c.reversed, true);
    const back = await reverseClip(api, { id: tail.id });
    assert.equal(back.reversed, false);
    c = (await getProject(api)).clips.find((x) => x.id === tail.id);
    assert.equal(c.mediaStart, 2);
    await assert.rejects(reverseClip(api, { id: t.id }), /只有视频片段能倒放/);
  });
});
