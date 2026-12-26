'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { PanelLeftOpen } from 'lucide-react';
import { MatrixMark } from '@/components/brand';

interface ProductHistoryValue {
  open: boolean;
  isMobile: boolean;
  setOpen: (open: boolean) => void;
}

const ProductHistoryContext = createContext<ProductHistoryValue | null>(null);

export function ProductHistoryProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1199px)');
    const update = () => {
      setIsMobile(query.matches);
      setOpen(!query.matches);
    };
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return (
    <ProductHistoryContext.Provider value={{ open, isMobile, setOpen }}>
      {children}
    </ProductHistoryContext.Provider>
  );
}

export function useProductHistory() {
  const context = useContext(ProductHistoryContext);
  if (!context) throw new Error('useProductHistory 必须在 ProductHistoryProvider 内使用');
  return context;
}

/** 移动端常驻侧边轨：品牌标记展开历史抽屉，下方由页面提供“新建”入口。 */
export function MobileHistoryRail({ controls, open, children }: { controls: string; open: boolean; children?: ReactNode }) {
  const { setOpen } = useProductHistory();
  return (
    <aside className="conversation-sidebar mobile-history-rail" aria-label="侧边操作栏">
      <div className="sidebar-collapsed-actions">
        <button
          type="button"
          className="chat-sidebar-icon-button chat-sidebar-rail-button chat-sidebar-rail-toggle"
          aria-label="记录"
          title="记录"
          aria-controls={controls}
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <MatrixMark className="chat-sidebar-rail-mark" />
          <PanelLeftOpen className="chat-sidebar-rail-panel" size={18} aria-hidden="true" />
        </button>
        {children}
      </div>
    </aside>
  );
}
