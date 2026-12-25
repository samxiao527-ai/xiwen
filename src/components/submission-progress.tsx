'use client';

import { useEffect, useState } from 'react';

export function SubmissionProgress({ phase }: { phase: 'reading' | 'grading' }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((value) => value + 1), 1_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section className="submission-progress" aria-label="批改进度">
      <div>
        <strong>{phase === 'reading' ? '正在读取作文文件' : '已收到作文，正在对照标准生成反馈'}</strong>
        <p>{phase === 'grading' ? '系统正在核查评分依据与原文引用，请勿关闭页面。' : '文件只用于本次批改。'}</p>
      </div>
      <progress aria-label="正在处理" />
      <span>已等待 {seconds} 秒</span>
    </section>
  );
}
