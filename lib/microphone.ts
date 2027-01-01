import { createOnsetDetector } from "./onset";
import { detectPitch } from "./pitch";

export type MicFrame = {
  /** AudioContext seconds for this reading and, when present, the new attack. */
  time: number;
  onset?: number;
  rms: number;
  peak: number;
  hz?: number;
  confidence?: number;
};

type Options = {
  signal: AbortSignal;
  deviceId?: string;
  onFrame: (frame: MicFrame) => void;
  onEnd: (message: string) => void;
};

function inputError(reason: unknown) {
  switch ((reason as { name?: string } | null)?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "未获得麦克风权限，请在浏览器和系统隐私设置中允许访问后重试。";
    case "NotFoundError":
    case "OverconstrainedError":
      return "未找到可用的麦克风，请检查连接或改用默认输入。";
    case "NotReadableError":
    case "AbortError":
      return "麦克风可能被占用或已断开，请关闭占用设备的应用后重试。";
    default:
      return "无法启动拾音，请检查麦克风和浏览器音频设置后重试。";
  }
}

function analyse(context: AudioContext, analyser: AnalyserNode) {
  const rate = context.sampleRate;
  analyser.fftSize = 2 ** Math.ceil(Math.log2(rate * 0.075));
  // Limit the pitch window at unusual sample rates. All refreshes reuse
  // this buffer, and only the derived measurements leave this function.
  const samples = new Float32Array(analyser.fftSize);
  const recent = samples.subarray(-Math.round(rate * 0.095));
  const meter = recent.subarray(-Math.round(rate * 0.025));
  const detectOnset = createOnsetDetector(rate);
  return function read(): MicFrame {
    const time = context.currentTime;
    analyser.getFloatTimeDomainData(samples);
    let energy = 0, peak = 0;
    for (const x of meter) {
      energy += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    const rms = Math.sqrt(energy / meter.length);
    const onset = detectOnset(recent, time);
    const pitch = rms > 0.001 ? detectPitch(recent, rate) : null;
    return { time, rms, peak, ...pitch, ...(onset !== undefined ? { onset } : {}) };
  };
}

/** Open only on a user gesture. The caller owns the shared audio context. */
export async function openMicrophone(
  context: AudioContext, { signal, deviceId, onFrame, onEnd }: Options,
): Promise<{ stop: () => void; label: string }> {
  const aborted = () => new DOMException("已取消拾音。", "AbortError");
  if (signal.aborted) throw aborted();
  if (globalThis.isSecureContext === false)
    throw new Error("当前地址无法使用麦克风，请通过本机 127.0.0.1 或 HTTPS 打开。");
  const devices = globalThis.navigator?.mediaDevices;
  if (!devices?.getUserMedia)
    throw new Error("浏览器不支持麦克风拾音，请使用新版 Edge 或 Chrome。");
  if (context.state === "closed") throw new Error("音频已关闭，请刷新页面后重试。");

  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stream: MediaStream | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let cancelPending: (() => void) | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    signal.removeEventListener("abort", cancel);
    context.removeEventListener("statechange", stateChange);
    if (timer !== undefined) clearInterval(timer);
    for (const track of stream?.getTracks() ?? []) {
      track.removeEventListener("ended", disconnected);
      track.stop();
    }
    source?.disconnect();
  }
  function cancel() {
    stop();
    cancelPending?.();
  }
  function interrupt(message: string) {
    if (stopped) return;
    stop();
    onEnd(message);
  }
  function disconnected() {
    interrupt("麦克风已断开，请重新连接或选择其他输入。");
  }
  function stateChange() {
    if (context.state !== "running") interrupt("音频被系统中断，请重新开启拾音。");
  }
  async function request() {
    const input = await devices.getUserMedia({
      video: false,
      audio: {
        channelCount: 1, echoCancellation: false, autoGainControl: false, noiseSuppression: false,
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
      },
    });
    // Browser permission prompts cannot be dismissed programmatically.
    // A later grant must never revive a cancelled session.
    if (stopped) {
      for (const track of input.getTracks()) track.stop();
      throw aborted();
    }
    stream = input;
    return input;
  }

  signal.addEventListener("abort", cancel, { once: true });
  try {
    const cancellation = new Promise<never>((_, reject) => {
      cancelPending = () => reject(aborted());
    });
    const [, input] = await Promise.race([Promise.all([context.resume(), request()]), cancellation]);
    if (stopped) throw aborted();
    const track = input.getAudioTracks()[0];
    if (!track || track.readyState === "ended" || context.state !== "running")
      throw new DOMException("Input unavailable", "NotReadableError");
    track.addEventListener("ended", disconnected);
    context.addEventListener("statechange", stateChange);
    const analyser = context.createAnalyser();
    const read = analyse(context, analyser);
    source = context.createMediaStreamSource(input);
    source.connect(analyser); // No output connection, even at zero gain.
    let mutedAt: number | undefined;
    timer = setInterval(() => {
      if (stopped) return;
      if (track.readyState === "ended") return disconnected();
      // Devices can start muted for a few audio blocks while warming up.
      if (track.muted) {
        mutedAt ??= context.currentTime;
        if (context.currentTime - mutedAt >= 1)
          interrupt("麦克风输入已暂停，请检查设备静音开关后重试。");
        return;
      }
      mutedAt = undefined;
      try { onFrame(read()); }
      catch { interrupt("读取声音失败，请检查麦克风后重试。"); }
    }, 30);
    return { stop, label: track.label || "默认麦克风" };
  } catch (error) {
    stop();
    if (signal.aborted) throw aborted();
    throw new Error(inputError(error));
  } finally {
    cancelPending = undefined;
  }
}
