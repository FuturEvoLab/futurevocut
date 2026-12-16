// Speech recognition on this computer, for captions.
//
// sherpa-onnx (Apache-2.0) runs the models; Silero VAD (MIT) finds where each stretch
// of speech starts and ends, which gives the captions their timing. Two models:
//
//   whisper     OpenAI Whisper small (MIT). The default: no conditions on commercial use.
//   sensevoice  Alibaba SenseVoice small, under the FunASR Model License: free to use,
//               including commercially, if you credit the source and keep the model name.
//               Better and much faster on Chinese, with punctuation.
//
// Models download on first use to ~/.cache/futurevocut/models (FEC_MODELS_DIR to change),
// from Hugging Face, or its mirror hf-mirror.com when Hugging Face can't be reached.
// The work runs in a child process so the editor stays responsive.

import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const HOSTS = ["https://huggingface.co", "https://hf-mirror.com"];

export const ENGINES = {
  whisper: {
    label: "Whisper（OpenAI，MIT 许可，可放心商用）",
    repo: "csukuangfj/sherpa-onnx-whisper-small",
    files: ["small-encoder.int8.onnx", "small-decoder.int8.onnx", "small-tokens.txt"],
    approxMB: 360,
  },
  sensevoice: {
    label: "SenseVoice（阿里，中文更准更快；FunASR 模型许可，需注明来源）",
    repo: "csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17",
    files: ["model.int8.onnx", "tokens.txt"],
    approxMB: 230,
  },
};
const VAD = { repo: "csukuangfj/vad", file: "silero_vad.onnx" };

export function modelsDir() {
  return process.env.FEC_MODELS_DIR || join(homedir(), ".cache", "futurevocut", "models");
}

function localPath(repo, file) {
  return join(modelsDir(), repo.replace("/", "__"), file);
}

async function download(repo, file, onBytes) {
  const target = localPath(repo, file);
  if (existsSync(target) && statSync(target).size > 0) return target;
  mkdirSync(dirname(target), { recursive: true });
  const part = `${target}.part`;
  let lastError;
  for (const host of HOSTS) {
    try {
      const res = await fetch(`${host}/${repo}/resolve/main/${file}`, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const total = Number(res.headers.get("content-length")) || 0;
      let received = 0;
      const body = Readable.fromWeb(res.body);
      body.on("data", (c) => {
        received += c.length;
        onBytes?.(received, total);
      });
      await pipeline(body, createWriteStream(part));
      renameSync(part, target);
      return target;
    } catch (err) {
      lastError = err;
      rmSync(part, { force: true });
    }
  }
  throw new Error(`下载模型 ${file} 失败（${lastError?.message ?? lastError}）。请检查网络后重试`);
}

/**
 * Where people speak in a media file: [{ start, end }] in seconds of the file's clock.
 * Needs only the small voice-activity model (2 MB).
 */
export async function detectSpeech(mediaPath, onProgress = () => {}) {
  const vadMissing = !existsSync(localPath(VAD.repo, VAD.file));
  if (vadMissing) onProgress("下载语音检测模型（约 2 MB）…");
  const vad = await download(VAD.repo, VAD.file);
  onProgress("正在找出说话的部分…");
  return runWorker({ mediaPath, engine: "vad", language: "zh", models: { vad } }, onProgress);
}

/** Make sure the VAD and the engine's model are on disk. */
export async function ensureModel(engineKey, onProgress = () => {}) {
  const engine = ENGINES[engineKey];
  if (!engine) throw new Error(`没有这个识别引擎：${engineKey}`);
  const files = [{ repo: VAD.repo, file: VAD.file }, ...engine.files.map((file) => ({ repo: engine.repo, file }))];
  const missing = files.filter(({ repo, file }) => !existsSync(localPath(repo, file)));
  if (missing.length) onProgress(`第一次使用，下载语音模型（约 ${engine.approxMB} MB，只需一次）…`);
  for (const [i, { repo, file }] of missing.entries()) {
    let lastPct = -1;
    await download(repo, file, (got, total) => {
      const pct = total ? Math.floor((got / total) * 100) : -1;
      if (pct !== lastPct && pct % 5 === 0) {
        lastPct = pct;
        onProgress(`下载语音模型 ${i + 1}/${missing.length}：${pct >= 0 ? `${pct}%` : `${Math.round(got / 1e6)} MB`}`);
      }
    });
  }
  const p = (f) => localPath(engine.repo, f);
  return {
    vad: localPath(VAD.repo, VAD.file),
    ...(engineKey === "whisper"
      ? { encoder: p(engine.files[0]), decoder: p(engine.files[1]), tokens: p(engine.files[2]) }
      : { model: p(engine.files[0]), tokens: p(engine.files[1]) }),
  };
}

/**
 * Recognise speech in a media file.
 * Resolves to [{ text, start, end }] in seconds of the file's own clock.
 */
export async function transcribe(mediaPath, { engine = "whisper", language = "zh" } = {}, onProgress = () => {}) {
  const models = await ensureModel(engine, onProgress);
  onProgress("正在识别语音…");
  return runWorker({ mediaPath, engine, language, models }, onProgress);
}

function runWorker(job, onProgress) {
  const worker = join(dirname(fileURLToPath(import.meta.url)), "asr-worker.cjs");
  return new Promise((ok, fail) => {
    const child = spawn(process.execPath, [worker], { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c) => {
      out += c;
      let nl;
      while ((nl = out.indexOf("\n")) >= 0) {
        const line = out.slice(0, nl);
        out = out.slice(nl + 1);
        try {
          const msg = JSON.parse(line);
          if (msg.type === "progress") onProgress(`正在识别语音… ${msg.percent}%`);
          else if (msg.type === "done") ok(msg.segments);
          else if (msg.type === "error") fail(new Error(msg.message));
        } catch {}
      }
    });
    child.stderr.on("data", (c) => (err += c));
    child.on("exit", (code) => {
      if (code !== 0) fail(new Error(`语音识别进程出错：${err.trim().split("\n").slice(-2).join(" ")}`));
    });
    child.stdin.end(JSON.stringify(job));
  });
}
