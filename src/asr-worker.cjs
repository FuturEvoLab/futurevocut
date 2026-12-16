// Child process for src/asr.mjs: decode audio with FFmpeg, cut it into stretches of
// speech with Silero VAD, recognise each stretch. Talks JSON lines on stdout.

const { spawn } = require("node:child_process");
const sherpa = require("sherpa-onnx-node");

const SR = 16000;
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");

function decode(mediaPath) {
  return new Promise((ok, fail) => {
    const ff = spawn("ffmpeg", ["-v", "error", "-i", mediaPath, "-vn", "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"]);
    const chunks = [];
    let err = "";
    ff.stdout.on("data", (c) => chunks.push(c));
    ff.stderr.on("data", (c) => (err += c));
    ff.on("error", () => fail(new Error("找不到 FFmpeg，请先安装 FFmpeg")));
    ff.on("exit", (code) => {
      if (code !== 0) return fail(new Error(`读取音频失败：${err.trim()}`));
      const buf = Buffer.concat(chunks);
      // Copy into an aligned buffer for Float32Array.
      const aligned = new Float32Array(buf.length / 4);
      Buffer.from(aligned.buffer).set(buf.subarray(0, aligned.length * 4));
      ok(aligned);
    });
  });
}

async function main() {
  let input = "";
  for await (const c of process.stdin) input += c;
  const { mediaPath, engine, language, models } = JSON.parse(input);

  const samples = await decode(mediaPath);
  if (samples.length === 0) throw new Error("这段素材里没有声音");

  const vad = new sherpa.Vad(
    {
      sileroVad: {
        model: models.vad,
        threshold: 0.5,
        minSilenceDuration: 0.3,
        minSpeechDuration: 0.2,
        maxSpeechDuration: 12,
        windowSize: 512,
      },
      sampleRate: SR,
      numThreads: 1,
      debug: false,
    },
    60,
  );
  const stretches = [];
  const take = () => {
    while (!vad.isEmpty()) {
      const s = vad.front();
      vad.pop();
      stretches.push({ start: s.start / SR, samples: s.samples });
    }
  };
  for (let i = 0; i + 512 <= samples.length; i += 512) {
    vad.acceptWaveform(samples.subarray(i, i + 512));
    take();
  }
  vad.flush();
  take();

  // Speech detection only (for cutting out pauses): where the speech is, no words.
  if (engine === "vad") {
    const segments = stretches.map((s) => ({ start: s.start, end: s.start + s.samples.length / SR }));
    send({ type: "done", segments, length: samples.length / SR });
    return;
  }

  const modelConfig =
    engine === "whisper"
      ? { whisper: { encoder: models.encoder, decoder: models.decoder, language, task: "transcribe" } }
      : { senseVoice: { model: models.model, language, useInverseTextNormalization: 1 } };
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SR, featureDim: 80 },
    modelConfig: { ...modelConfig, tokens: models.tokens, numThreads: 4, provider: "cpu", debug: 0 },
  });

  const segments = [];
  stretches.forEach((s, i) => {
    const stream = recognizer.createStream();
    // The VAD starts a stretch a little late and clips the first syllable: give the
    // model the real audio from a moment before to a moment after.
    const from = Math.max(0, Math.round((s.start - 0.25) * SR));
    const to = Math.min(samples.length, Math.round(s.start * SR) + s.samples.length + Math.round(0.15 * SR));
    stream.acceptWaveform({ samples: samples.subarray(from, to), sampleRate: SR });
    recognizer.decode(stream);
    const text = recognizer.getResult(stream).text.trim();
    if (text) segments.push({ text, start: s.start, end: s.start + s.samples.length / SR });
    send({ type: "progress", percent: Math.round(((i + 1) / stretches.length) * 100) });
  });
  send({ type: "done", segments });
}

main().catch((err) => {
  send({ type: "error", message: String(err?.message ?? err) });
  process.exitCode = 1;
});
