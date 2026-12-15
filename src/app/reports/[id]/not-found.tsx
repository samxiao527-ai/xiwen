import Link from 'next/link';

export default function ReportNotFound() {
  return (
    <main className="shell" id="content">
      <h1>找不到这份报告</h1>
      <p>报告不存在，或它不属于当前账号。</p>
      <Link className="button button-primary" href="/">返回首页</Link>
    </main>
  );
}
