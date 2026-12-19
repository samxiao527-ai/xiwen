import type { Metadata } from 'next';
import { PortfolioBrowser } from '@/components/portfolio-browser';
import { requireUser } from '@/lib/auth';
import { loadLearnerPortfolio } from '@/lib/portfolio/service';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import '@/app/portfolio.css';

export const metadata: Metadata = { title: '学习档案' };
export const dynamic = 'force-dynamic';

export default async function PortfolioPage() {
  const user = await requireUser();
  const items = await loadLearnerPortfolio(createSupabaseAdminClient(), user.id);
  return (
    <main className="shell portfolio-shell" id="content" tabIndex={-1}>
      <header className="portfolio-header">
        <p className="eyebrow">个人学习记录</p>
        <h1>学习档案</h1>
        <p>私人草稿与已解锁报告按稿件版本归拢，只显示你本人有权查看的内容。</p>
      </header>
      <PortfolioBrowser items={items} />
    </main>
  );
}
