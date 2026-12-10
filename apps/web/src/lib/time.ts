/**
 * Parse YYYY-MM-DD ceremony date into local calendar Date at 20:00 local ceremony start
 * (and local midnight for calendar-day diffing).
 */
export function parseLocalDateParts(dateStr: string): { y: number; m: number; d: number } {
  const [yStr, mStr, dStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  return { y, m, d };
}

/**
 * Compute local calendar days until ceremonyDate (`T-{days}d`).
 */
export function daysUntilCeremony(ceremonyDate: string, now: Date = new Date()): number {
  const { y, m, d } = parseLocalDateParts(ceremonyDate);
  const targetMidnight = new Date(y, m - 1, d, 0, 0, 0, 0);
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const diffDays = Math.round(
    (targetMidnight.getTime() - todayMidnight.getTime()) / (24 * 3600 * 1000)
  );
  return diffDays;
}

export function formatShortCountdown(ceremonyDate: string, now: Date = new Date()): string {
  const days = daysUntilCeremony(ceremonyDate, now);
  if (days > 0) return `T-${days}d`;
  if (days === 0) return "TODAY";
  return "FINAL";
}

/**
 * Live ticking countdown for `/` Launch Hub:
 * - `T-34d · 07h 14m` when < 60 days out
 * - `T-103d` when >= 60 days out
 */
export function formatLiveHubCountdown(ceremonyDate: string, now: Date = new Date()): string {
  const { y, m, d } = parseLocalDateParts(ceremonyDate);
  // Ceremonies air ~20:00 local evening
  const target = new Date(y, m - 1, d, 20, 0, 0, 0);
  const diffMs = target.getTime() - now.getTime();
  if (diffMs <= 0) {
    const calDays = daysUntilCeremony(ceremonyDate, now);
    return calDays === 0 ? "LIVE TONIGHT" : "CEREMONY FINAL";
  }

  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days >= 60) {
    return `${days}d to ceremony`;
  }
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return `${days}d ${hh}h ${mm}m`;
}

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatCeremonyDate(ceremonyDate: string): string {
  const { y, m, d } = parseLocalDateParts(ceremonyDate);
  const mon = MONTHS_SHORT[m - 1] ?? "";
  return `${mon} ${d}, ${y}`;
}

/**
 * Smart relative age formatter (`just now`, `14m ago`, `6h ago`, `1d ago`).
 */
export function formatSmartAge(isoTimestamp: string | null, now: Date = new Date()): string {
  if (!isoTimestamp) return "pending";
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return "unknown";

  const diffSec = Math.max(0, Math.floor((now.getTime() - ts) / 1000));
  if (diffSec < 90) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function isSnapshotStale(
  isoTimestamp: string | null,
  staleAfterHours: number = 30,
  now: Date = new Date()
): boolean {
  if (!isoTimestamp) return false;
  const ts = Date.parse(isoTimestamp);
  if (!Number.isFinite(ts)) return true;
  const ageHours = (now.getTime() - ts) / (3600 * 1000);
  return ageHours > staleAfterHours;
}
