import type { Metadata } from "next";
import "./globals.css";
import "./practice-room.css";
import "./library.css";
import "./chord-workspace.css";
import "./editor-workspace.css";
import "./practice-segments.css";
import "./performance-loop.css";
import "./count-in.css";
import "./chord-coach.css";
import "./coach-diagrams.css";
import "./picking-guide.css";
import "./finger-demo.css";
import "./training.css";
import "./right-hand.css";
import "./rhythm-room.css";
import "./rhythm-editor.css";
import "./listening-room.css";
import "./scan-room.css";
import "./auto-accompaniment.css";
import "./practice-center.css";
export const metadata: Metadata = {
  title: "弦间 · 个人吉他练习室",
  description: "收藏一份曲谱，留下一段练习。你的私人吉他练习室。",
  icons: { icon: "/favicon.svg" },
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
