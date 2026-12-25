// 可同时在页面、路由与代理中使用的纯函数；不要在这里引入服务端请求上下文。
export function isAuthBypassEnabled(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.AUTH_BYPASS === '1';
}

export function isLocalBypassHost(host: string | null | undefined): boolean {
  if (!host) return false;
  const value = host.trim().toLowerCase();
  const portIndex = value.lastIndexOf(':');
  let hostname = value;
  if (portIndex !== -1) {
    const port = value.slice(portIndex + 1);
    if (!/^\d+$/.test(port)) return false;
    hostname = value.slice(0, portIndex);
  }
  return hostname === '127.0.0.1' || hostname === 'localhost';
}

export function isAuthBypassHost(host: string | null | undefined): boolean {
  return process.env.NODE_ENV !== 'production' && isAuthBypassEnabled() && isLocalBypassHost(host);
}
