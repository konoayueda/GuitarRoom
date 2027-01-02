"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { audioContext } from "@/lib/audio";
import { openMicrophone, type MicFrame } from "@/lib/microphone";
import { savePerformance } from "@/lib/performance-history";
import { beginTake, durationMs, type PerformancePiece, type TakeOptions, type TakePosition } from "@/lib/performance-take";
import type { PerformanceResult, ScoreTarget } from "@/lib/performance-score";

type Connection = "off" | "pending" | "live";

export function useListening() {
  const [connection, setConnection] = useState<Connection>("off");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [label, setLabel] = useState("");
  const [reading, setReading] = useState<MicFrame>();
  const [error, setError] = useState("");
  const [position, setPosition] = useState<TakePosition>();
  const [result, setResult] = useState<PerformanceResult>();
  const controller = useRef<AbortController | null>(null);
  const run = useRef<{ take: ReturnType<typeof beginTake>; piece: PerformancePiece } | null>(null);

  const release = useCallback(() => {
    run.current?.take.stop();
    run.current = null;
    controller.current?.abort();
    controller.current = null;
  }, []);

  const stop = useCallback((reason = "") => {
    release();
    setReading(undefined);
    setConnection("off");
    setPosition(undefined);
    setError(reason);
  }, [release]);

  useEffect(() => {
    const away = () => {
      if (controller.current) stop("已停止拾音。回到页面后，可重新开启麦克风。");
    };
    const blur = () => {
      // A browser permission prompt may briefly take focus before a stream exists.
      if (connection === "live") away();
    };
    const visibility = () => { if (document.hidden) away(); };
    window.addEventListener("blur", blur);
    window.addEventListener("pagehide", away);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", blur);
      window.removeEventListener("pagehide", away);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [stop, connection]);
  useEffect(() => release, [release]);

  async function connect(input = deviceId) {
    release();
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    setError("");
    setReading(undefined);
    setResult(undefined);
    setConnection("pending");
    let lastPaint = -Infinity;
    const frequencies: number[] = [];
    let unvoiced = 0;
    function onFrame(frame: MicFrame) {
      if (signal.aborted) return;
      const update = frame.time - lastPaint >= 0.045;
      if (update) lastPaint = frame.time;
      const attempt = run.current;
      if (attempt) {
        const step = attempt.take.frame(frame);
        if (!step) return;
        if (step.result) {
          const { piece } = attempt;
          stop();
          setResult(step.result);
          if (step.result.total !== null &&
            !savePerformance(piece.scoreId, piece.label, piece.bpm, step.result, Math.round(durationMs(piece)))) {
            setError("本次成绩未保存，仍可查看明细。请检查评分记录和浏览器存储空间。");
          }
          return;
        }
        if (update) setPosition(step.position);
      }
      if (frame.hz) {
        unvoiced = 0;
        frequencies.push(frame.hz);
        if (frequencies.length > 3) frequencies.shift();
      } else if (++unvoiced >= 3) frequencies.length = 0;
      if (update) {
        const median = [...frequencies].sort((a, b) => a - b)[Math.floor(frequencies.length / 2)];
        setReading({ ...frame, hz: median });
      }
    }
    try {
      const mic = await openMicrophone(audioContext(), {
        signal, deviceId: input || undefined, onFrame,
        onEnd: message => { if (!signal.aborted) stop(message); },
      });
      if (signal.aborted || document.hidden || !document.hasFocus()) {
        mic.stop();
        if (!signal.aborted) stop("页面未处于前台，已停止拾音。请回到页面后重试。");
        return;
      }
      setLabel(mic.label || "系统默认麦克风");
      setConnection("live");
      // Device labels may only be available after the user grants permission.
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        if (!signal.aborted) setDevices(all.filter(d => d.kind === "audioinput" && d.deviceId));
      } catch { /* Keep using the active input if device enumeration is unavailable. */ }
    } catch (e) {
      if (!signal.aborted) stop(e instanceof Error ? e.message : "无法启用麦克风，请检查浏览器权限。");
    }
  }

  function changeDevice(id: string) {
    setDeviceId(id);
    if (connection === "live") void connect(id);
  }

  function start(piece: PerformancePiece, targets: ScoreTarget[], options: TakeOptions) {
    if (connection !== "live" || run.current || !targets.length || !controller.current) return;
    setResult(undefined);
    setError("");
    run.current = { piece, take: beginTake(audioContext(), piece, targets, options) };
    setPosition({ elapsed: -1, remaining: 0, beat: 1, count: 0, played: 0, current: 0 });
  }
  function reset() { stop(); setResult(undefined); }
  return { connection, error, reading, deviceId, devices, label, result, position, connect,
    changeDevice, stop, start, reset };
}
