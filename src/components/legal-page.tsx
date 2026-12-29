import type { ReactNode } from 'react';
import { CURRENT_TERMS_VERSION } from '@/lib/account/terms';

export function LegalPage({ title, children, version = CURRENT_TERMS_VERSION }: { title: string; children: ReactNode; version?: string }) {
  return (
    <main id="content" className="mx-auto w-full max-w-3xl px-6 py-14">
      <article className="flex flex-col gap-8">
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-neutral-500">版本：{version} · 生效日期：{version}</p>
        </header>
        {children}
      </article>
    </main>
  );
}

export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl font-semibold">{title}</h2>
      <div className="flex flex-col gap-3 text-[15px] leading-7 text-neutral-700">{children}</div>
    </section>
  );
}
