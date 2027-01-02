"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { savePracticeLog, scrollTimer, type PracticeLog } from "@/lib/practice-log";

export function recordPractice(scoreId: string, entry?: PracticeLog) {
  if (entry && !savePracticeLog(scoreId, entry)) {
    toast.warning("未能保存本次练习，请检查浏览器存储权限或剩余空间。");
  }
}

// Keep the same counter across re-renders, speed changes and page boundaries.
// Only the reader knows whether a frame actually moved a ready page.
export function useScrollTimer(scoreId: string, running: boolean, label: string) {
  const [timer] = useState(scrollTimer);
  useEffect(() => {
    if (!running) return;
    const flush = () => recordPractice(scoreId, timer.finish(label));
    const visibility = () => { if (document.hidden) flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", visibility);
      flush();
    };
  }, [scoreId, running, label, timer]);
  return timer;
}
