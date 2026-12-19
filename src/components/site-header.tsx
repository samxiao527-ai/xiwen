import Link from 'next/link';
import { LexoraLogo } from '@/components/brand';
import { MarketingNav } from '@/components/marketing/marketing-nav';
import { UserMenu } from '@/components/ui/user-menu';
import { getCurrentUser } from '@/lib/auth';
import { ProductNav } from './product-nav';
import { CourseMenu } from './course-menu';

export async function SiteHeader() {
  const user = await getCurrentUser();
  return (
    <header className="site-header marketing-site-header">
      <div className="header-inner">
        <Link className="brand" href="/" aria-label="Lexora 析文首页">
          <LexoraLogo />
          <span className="marketing-brand-divider" aria-hidden="true" />
          {user ? null : (
            <>
              <span className="marketing-brand-name">析文</span>
              <span className="marketing-brand-course">IB 中文 A</span>
            </>
          )}
        </Link>
        {user ? <><CourseMenu /><ProductNav session={<UserMenu email={user.email ?? '本地用户'} />} /></> : <MarketingNav session={<Link className="marketing-login-link" href="/login">登录</Link>} />}
      </div>
    </header>
  );
}
