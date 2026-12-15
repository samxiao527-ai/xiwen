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
        <strong>{phase === 'reading' ? '正在读取作文文件' : '已收到作文，正在检索资料并逐条评分'}</strong>
        <p>{phase === 'grading' ? '评分标准、引用与范文泄漏都会在服务端核验。请勿关闭页面。' : '文件只用于本次批改。'}</p>
      </div>
      <progress aria-label="正在处理" />
      <span>已等待 {seconds} 秒</span>
    </section>
  );
}
