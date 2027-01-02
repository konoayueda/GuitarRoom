"use client";
import { ArrowRight, AudioLines, BookOpen, ChartNoAxesColumn, Download, FilePlus2, Guitar, Upload } from "lucide-react";
import type { Score } from "@/lib/models";
import { SidebarTrigger } from "./ui/sidebar";
import { GuitarRosette } from "./score-library";

export default function StartGuide({ scores, loading, busy, onDemo, onImport, onTune, onPractice, onBackup, onRecover }: {
  scores: Score[];
  loading: boolean;
  busy: boolean;
  onDemo: (score: Score) => void;
  onImport: () => void;
  onTune: () => void;
  onPractice: () => void;
  onBackup: () => void;
  onRecover: () => void;
}) {
  const demo = scores.find(s => s.demoId !== undefined && !s.arrangement);
  return <div className="library-page pc-guide">
    <header className="library-heading">
      <div className="library-title">
        <SidebarTrigger className="mobile-trigger" aria-label="打开导航" />
        <h1>使用指南</h1><span>弦间 · 1.0.0</span>
      </div>
    </header>
    <section className="library-banner">
      <GuitarRosette />
      <div className="library-feature-copy">
        <small><Guitar size={16}/>第一次练习</small>
        <h2>{demo ? "跟着示范弹一段" : "从自己的曲谱开始"}</h2>
        <p>{demo ? "打开《" + demo.title + "》，点播放听一遍，再试试慢速跟弹。" :
          "导入图片或 PDF，先从原谱选两小节，慢慢弹熟。"}</p>
      </div>
      <button className="button light" disabled={loading} onClick={() => demo ? onDemo(demo) : onImport()}>
        {demo ? "打开示范跟练" : "导入曲谱"}<ArrowRight size={16}/>
      </button>
    </section>
    <div className="pc-steps">
      <section>
        <h2><AudioLines size={18} />弹之前先调音</h2>
        <p>取下变调夹，一次只拨一根空弦。等指针稳定，再调整弦钮。也可以试听参考音，自己对照。</p>
        <p>点「开启麦克风」才会请求权限。声音只在本机分析，不保存、不上传。</p>
        <button className="pc-link" onClick={onTune}>打开调音器 <ArrowRight size={16}/></button>
      </section>
      <section>
        <h2><BookOpen size={18} />把难点单独练</h2>
        <p>图片和 PDF 在「原谱 → 演奏阅读」里标记 A 和 B，开始滚动后可跨页循环。用「练习段」命名保存。</p>
        <p>想听伴奏，可在「原谱」整页识别并逐节校对，或在「写谱」输入和弦自动编排。记得保存编排。</p>
        <button className="pc-link" onClick={onImport} disabled={loading}><FilePlus2 size={16}/>导入图片或 PDF</button>
      </section>
      <section>
        <h2><ChartNoAxesColumn size={18} />跟练、评分和复盘</h2>
        <p>「跟练」里点两个小节编号选段，调低倍速，开一小节预备拍。左手换指看「智能训练」，右手拨弦看「右手节奏」。</p>
        <p>戴上耳机试一次「评分」。单音会检查节奏与音高，扫弦只评节奏。结束后到练习中心查看时长、速度和成绩。</p>
        <button className="pc-link" onClick={onPractice}>查看练习中心 <ArrowRight size={16}/></button>
      </section>
      <section>
        <h2><Download size={18} />换电脑或浏览器</h2>
        <p>先保存所有草稿，导出个人备份，勾选练习数据。换到新设备后恢复 ZIP，核实曲谱、笔记和记录，再清理旧数据。</p>
        <p>恢复会新增副本。只想给朋友发谱时，请从单曲选择「分享这份谱」，并检查原件和歌词中的私人信息。</p>
        <div>
          <button className="pc-link" disabled={busy} onClick={onBackup}><Download size={16}/>导出备份</button>
          <button className="pc-link" disabled={busy} onClick={onRecover}><Upload size={16}/>恢复备份</button>
        </div>
      </section>
    </div>
  </div>;
}
