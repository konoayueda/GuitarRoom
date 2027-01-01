import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { openMicrophone, type MicFrame } from "../lib/microphone";

function fixture(t: TestContext) {
  function mock(key: string, value: unknown) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const track = Object.assign(new EventTarget(), {
    muted: false, label: "模拟输入", readyState: "live", stops: 0,
    stop() { this.stops++; this.readyState = "ended"; },
  });
  const input = { getTracks: () => [track], getAudioTracks: () => [track] };
  const requests: MediaStreamConstraints[] = [];
  const devices = {
    getUserMedia(constraints: MediaStreamConstraints) {
      requests.push(constraints);
      return Promise.resolve(input);
    },
  };
  const agent: { mediaDevices?: typeof devices } = { mediaDevices: devices };
  mock("navigator", agent);
  mock("isSecureContext", true);

  let poll: (() => void) | undefined;
  mock("setInterval", (fn: () => void, step: number) => {
    assert.equal(step, 30);
    poll = fn;
    return 1;
  });
  mock("clearInterval", () => { poll = undefined; });
  const analyser = {
    fftSize: 0,
    getFloatTimeDomainData(value: Float32Array) {
      for (let i = 0; i < value.length; i++) {
        const at = context.currentTime - 1 + (i - value.length) / context.sampleRate;
        value[i] = at > 0 ? Math.sin(2 * Math.PI * 110 * at) * 0.1 : 0;
      }
    },
  };
  const source = {
    connected: false,
    connect(node: unknown) { assert.equal(node, analyser); this.connected = true; },
    disconnect() { this.connected = false; },
  };
  const context = Object.assign(new EventTarget(), {
    sampleRate: 48000, currentTime: 0.9, state: "running",
    resume() { return Promise.resolve(); },
    createAnalyser: () => analyser,
    createMediaStreamSource(s: unknown) { assert.equal(s, input); return source; },
    get destination() { return undefined; },
  });
  const controller = new AbortController();
  const frames: MicFrame[] = [], errors: string[] = [];
  function open(deviceId?: string) {
    return openMicrophone(context as unknown as AudioContext, {
      deviceId, signal: controller.signal,
      onFrame: f => frames.push(f), onEnd: message => errors.push(message),
    });
  }
  const advance = (time: number) => { context.currentTime = time; poll?.(); };
  function released() {
    assert.equal(poll, undefined);
    assert.equal(track.stops, 1);
    assert.equal(source.connected, false);
  }
  return { mock, open, advance, released, agent, devices, input, track, source,
    analyser, controller, context, requests, frames, errors };
}

test("只在调用时请求指定音频输入，无外放，帧内仅包含派生测量值，停用多次也只释放一次", async t => {
  const f = fixture(t);
  assert.deepEqual(f.requests, []);
  const session = await f.open("target");
  assert.equal(session.label, "模拟输入");
  assert.deepEqual(f.requests, [{ video: false, audio: {
    channelCount: 1, echoCancellation: false, autoGainControl: false,
    noiseSuppression: false, deviceId: { exact: "target" },
  } }]);
  assert.equal(f.analyser.fftSize, 4096);
  assert.ok(f.source.connected);
  for (const time of [0.95, 0.98, 1.01, 1.04, 1.07, 1.1]) f.advance(time);
  assert.deepEqual(f.frames[0], { time: 0.95, rms: 0, peak: 0 });
  const last = f.frames.at(-1)!;
  assert.ok(last.rms > 0.065 && last.rms < 0.075);
  assert.ok(last.peak > 0.099 && last.peak < 0.101);
  assert.ok(last.hz && Math.abs(last.hz - 110) < 0.1 && last.confidence! > 0.95);
  const onsets = f.frames.flatMap(frame => frame.onset ?? []);
  assert.equal(onsets.length, 1);
  assert.ok(Math.abs(onsets[0] - 1) < 0.006);
  f.controller.abort();
  session.stop();
  f.track.dispatchEvent(new Event("ended"));
  f.advance(1.3);
  f.released();
  assert.equal(f.frames.length, 6);
  assert.deepEqual(f.errors, []);
});

test("请求期间中止立即退出，随后批准的输入也会被释放，未连接音频图", async t => {
  const f = fixture(t);
  let grant: (stream: typeof f.input) => void;
  f.devices.getUserMedia = () => new Promise(resolve => { grant = resolve; });
  const pending = f.open();
  f.controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  grant!(f.input);
  await Promise.resolve();
  f.released();
  assert.equal(f.analyser.fftSize, 0);
  assert.deepEqual(f.errors, []);
  await assert.rejects(f.open(), { name: "AbortError" });
});

test("音频上下文恢复失败、权限已批准后初始化异常都停止采集", async t => {
  const f = fixture(t);
  f.context.resume = () => Promise.reject(new Error("unavailable"));
  await assert.rejects(f.open(), /无法启动拾音/);
  f.released();
  f.context.resume = () => Promise.resolve();
  f.track.readyState = "live";
  f.track.stops = 0;
  f.context.createMediaStreamSource = () => { throw new DOMException("disconnected", "NotReadableError"); };
  await assert.rejects(f.open(), /占用/);
  f.released();
  f.track.dispatchEvent(new Event("ended"));
  assert.deepEqual(f.errors, []);
});

test("权限拒绝、无设备、占用、非安全地址和缺失接口给出可操作提示", async t => {
  const f = fixture(t);
  for (const [name, expected] of [
    ["NotAllowedError", /权限/], ["OverconstrainedError", /默认输入/],
    ["NotFoundError", /连接/], ["NotReadableError", /占用/],
  ] as const) {
    f.devices.getUserMedia = () => Promise.reject(new DOMException("", name));
    await assert.rejects(f.open(), expected);
  }
  f.agent.mediaDevices = undefined;
  await assert.rejects(f.open(), /浏览器不支持/);
  f.mock("isSecureContext", false);
  await assert.rejects(f.open(), /HTTPS/);
  assert.equal(f.track.stops, 0);
  assert.equal(f.analyser.fftSize, 0);
});

for (const failure of ["拔出设备", "上下文中断", "持续静音", "读取异常"]) {
  test(failure + "后清理音源，仅通知一次", async t => {
    const f = fixture(t);
    const session = await f.open();
    if (failure === "拔出设备") f.track.dispatchEvent(new Event("ended"));
    if (failure === "上下文中断") {
      f.context.state = "suspended";
      f.context.dispatchEvent(new Event("statechange"));
    }
    if (failure === "持续静音") {
      f.track.muted = true;
      f.advance(1);
      f.advance(1.8);
      assert.ok(f.source.connected);
      f.advance(2.05);
    }
    if (failure === "读取异常") {
      f.analyser.getFloatTimeDomainData = () => { throw new Error(); };
      f.advance(1.2);
    }
    f.released();
    f.track.dispatchEvent(new Event("ended"));
    session.stop();
    assert.equal(f.errors.length, 1);
    assert.equal(f.frames.length, 0);
  });
}
