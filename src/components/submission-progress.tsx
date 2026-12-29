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
      <strong>{phase === 'reading' ? '正在读取作文文件' : '正在生成详细报告'}</strong>
      <span>已等待 {seconds} 秒</span>
      <progress aria-label="正在处理" />
    </section>
  );
}
