'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

interface ProductHistoryValue {
  open: boolean;
  isMobile: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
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
    <ProductHistoryContext.Provider value={{ open, isMobile, setOpen, toggle: () => setOpen((value) => !value) }}>
      {children}
    </ProductHistoryContext.Provider>
  );
}

export function useProductHistory() {
  const context = useContext(ProductHistoryContext);
  if (!context) throw new Error('useProductHistory 必须在 ProductHistoryProvider 内使用');
  return context;
}
