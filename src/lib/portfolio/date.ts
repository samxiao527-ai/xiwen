const portfolioDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function shanghaiDateParts(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const parts = portfolioDateFormatter.formatToParts(date);
  return {
    year: parts.find((part) => part.type === 'year')!.value,
    month: parts.find((part) => part.type === 'month')!.value,
    day: parts.find((part) => part.type === 'day')!.value,
  };
}

export function formatPortfolioDate(value: string) {
  const parts = shanghaiDateParts(value);
  return parts ? `${parts.year}/${parts.month}/${parts.day}` : value.slice(0, 10);
}

export function formatPortfolioDateKey(value: string) {
  const parts = shanghaiDateParts(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : value.slice(0, 10);
}
