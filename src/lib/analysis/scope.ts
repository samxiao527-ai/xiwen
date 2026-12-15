import { parseAnalysisScopeRequest, type AnalysisScope } from './schema';

const pad = (value: number) => String(value).padStart(2, '0');

function assertValidTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new Error(`时区无效：${timeZone}`);
  }
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
}

function zonedParts(instant: Date, timeZone: string): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const values: Record<string, string> = {};
  for (const part of parts) values[part.type] = part.value;
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
  };
}

// 本地 wall time 与 UTC 的毫秒偏移；DST 边界处迭代两次收敛。
function zonedOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const values: Record<string, string> = {};
  for (const part of parts) values[part.type] = part.value;
  const hour = Number(values.hour) % 24;
  const asUTC = Date.UTC(
    Number(values.year),
    Number(values.month) - 1,
    Number(values.day),
    hour,
    Number(values.minute),
    Number(values.second),
  );
  return asUTC - instant.getTime();
}

function zonedDateString(instant: Date, timeZone: string): string {
  const { year, month, day } = zonedParts(instant, timeZone);
  return `${year}-${pad(month)}-${pad(day)}`;
}

// timeZone 当地日期的当日 00:00 对应的 UTC 时刻，dayShift 相对 instant 的当地日期。
export function startOfZonedDay(instant: Date, timeZone: string, dayShift = 0): Date {
  const { year, month, day } = zonedParts(instant, timeZone);
  const wall = Date.UTC(year, month - 1, day + dayShift);
  let offset = zonedOffsetMs(new Date(wall), timeZone);
  let utc = new Date(wall - offset);
  offset = zonedOffsetMs(utc, timeZone);
  utc = new Date(wall - offset);
  return utc;
}

export function defaultTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

export function resolveAnalysisScope(requestRaw: unknown, now: Date, timeZone: string): AnalysisScope {
  const request = parseAnalysisScopeRequest(requestRaw);
  const zone = request.timeZone ?? timeZone;
  assertValidTimeZone(zone);

  let from: Date;
  let to: Date;
  let days: number | null;
  if (request.timeRange) {
    from = new Date(request.timeRange.from);
    to = new Date(request.timeRange.to);
    days = null;
  } else {
    days = request.days ?? 30;
    from = startOfZonedDay(now, zone, -(days - 1));
    to = now;
  }

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    fromDate: zonedDateString(from, zone),
    toDate: zonedDateString(to, zone),
    days,
    paperType: request.paperType ?? null,
    works: request.works ?? null,
    limit: request.limit ?? null,
    includeSavedDrafts: request.includeSavedDrafts ?? false,
    revisions: request.revisions ?? 'latest',
  };
}
