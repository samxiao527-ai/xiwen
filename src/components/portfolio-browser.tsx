'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { formatPortfolioDate } from '@/lib/portfolio/date';
import { searchPortfolioItems } from '@/lib/portfolio/search';
import type { PortfolioItem } from '@/lib/portfolio/types';

export function PortfolioBrowser({ items }: { items: PortfolioItem[] }) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchPortfolioItems(items, query), [items, query]);
  const searching = query.trim().length > 0;

  return (
    <section className="portfolio-browser" aria-label="学习版本检索">
      <div className="portfolio-search" role="search">
        <label htmlFor="portfolio-query">搜索学习档案</label>
        <div className="portfolio-search__controls">
          <input
            id="portfolio-query"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="标题、原文、学生稿、反馈、解读或日期"
            autoComplete="off"
          />
          {query ? (
            <button type="button" className="button button-secondary" onClick={() => setQuery('')}>
              清除搜索
            </button>
          ) : null}
        </div>
        <p className="portfolio-search__hint">可输入 ISO 日期（YYYY-MM-DD）或卡片上显示的日期。</p>
      </div>

      <p className="portfolio-count" role="status" aria-label="搜索结果计数" aria-live="polite">
        {searching ? `${results.length} / ${items.length} 个学习版本` : `共 ${items.length} 个学习版本`}
      </p>

      {items.length === 0 ? (
        <div className="empty-state portfolio-empty">
          <h2>还没有学习版本</h2>
          <p>保存私人草稿或解锁已完成报告后，会在这里按稿件版本归拢。</p>
          <Link className="button button-primary" href="/reports/new">开始一篇作文</Link>
        </div>
      ) : searching && results.length === 0 ? (
        <div className="empty-state portfolio-empty">
          <h2>没有匹配的学习档案</h2>
          <p>换一个关键词，或清除搜索后查看全部已授权版本。</p>
        </div>
      ) : (
        <div className="portfolio-list">
          {results.map(({ item, matchedFields, excerpts }) => (
            <article className="portfolio-item" data-portfolio-item={item.revisionId} key={item.revisionId}>
              <header className="portfolio-item__header">
                <div>
                  <div className="portfolio-item__badges" aria-label="来源">
                    {item.sources.includes('saved_draft') ? <span>已保存草稿</span> : null}
                    {item.sources.includes('report') ? <span>已解锁报告</span> : null}
                  </div>
                  <h2>{item.title}</h2>
                </div>
                <time dateTime={item.updatedAt}>{item.displayDate}</time>
              </header>
              <p className="portfolio-item__meta">
                {item.assessmentType === 'paper1' ? 'Paper 1' : 'Paper 2'} · {item.level} · 第 {item.revisionNumber} 版
              </p>

              {searching ? (
                <div className="portfolio-search-match">
                  <p className="portfolio-match">匹配字段：{matchedFields.join('、')}</p>
                  <ul className="portfolio-excerpts">
                    {excerpts.map((excerpt, index) => (
                      <li key={`${excerpt.fieldLabel}:${index}`}>
                        <span>{excerpt.fieldLabel}</span>
                        <p className="portfolio-excerpt">{excerpt.text}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {item.reflectionTurns.length > 0 ? (
                <details className="portfolio-reflections">
                  <summary>学习解读（{item.reflectionTurns.length}）</summary>
                  <ol>
                    {item.reflectionTurns.map((turn) => (
                      <li key={turn.assistantMessageId}>
                        <div className="portfolio-turn">
                          <p className="portfolio-turn__label">我的解读</p>
                          <p>{turn.question}</p>
                        </div>
                        <div className="portfolio-turn portfolio-turn--answer">
                          <p className="portfolio-turn__label">AI 回应</p>
                          <p>{turn.answer}</p>
                        </div>
                        <time dateTime={turn.createdAt}>{formatPortfolioDate(turn.createdAt)}</time>
                      </li>
                    ))}
                  </ol>
                </details>
              ) : null}

              <div className="portfolio-item__actions">
                {item.sources.includes('saved_draft') ? (
                  <Link className="button button-secondary" href={`/reports/new?revise=${item.revisionId}`}>继续编辑</Link>
                ) : null}
                {item.reportId ? (
                  <Link className="button button-primary" href={`/reports/${item.reportId}`}>查看报告</Link>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
