import { CronExpressionParser } from 'cron-parser';

const DAY_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface ScheduleInput {
  type?: string;
  time?: string;
  days?: Array<string | number>;
  cronExpression?: string;
}

/** Builds a 5-field cron expression from the schedule chosen in the UI. */
export function buildCronExpression(schedule: ScheduleInput | undefined | null): string {
  if (!schedule) return '0 9 * * *';

  if ((schedule.type === 'cron' || schedule.type === 'custom') && schedule.cronExpression) {
    assertValidCron(schedule.cronExpression);
    return schedule.cronExpression.trim();
  }

  const [h, m] = String(schedule.time || '09:00').split(':').map((n) => parseInt(n, 10));
  const hours = Number.isInteger(h) && h >= 0 && h <= 23 ? h : 9;
  const minutes = Number.isInteger(m) && m >= 0 && m <= 59 ? m : 0;

  if (schedule.type === 'weekly' && Array.isArray(schedule.days) && schedule.days.length > 0) {
    const nums = schedule.days
      .map((d) => (typeof d === 'number' ? d : DAY_MAP[d]))
      .filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
    if (nums.length > 0) {
      return `${minutes} ${hours} * * ${[...new Set(nums)].sort().join(',')}`;
    }
  }
  return `${minutes} ${hours} * * *`;
}

export function assertValidCron(expression: string): void {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw Object.assign(new Error('Cron expression must have exactly 5 fields'), { status: 400 });
  }
  try {
    CronExpressionParser.parse(expression);
  } catch (e) {
    throw Object.assign(new Error(`Invalid cron expression: ${(e as Error).message}`), { status: 400 });
  }
}

export function isValidTimezone(tz: string | undefined | null): tz is string {
  if (!tz) return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Next run time strictly after `from`. */
export function computeNextRun(cron: string, timezone: string, from: Date = new Date()): Date {
  const interval = CronExpressionParser.parse(cron, {
    currentDate: from,
    tz: isValidTimezone(timezone) ? timezone : 'UTC',
  });
  return interval.next().toDate();
}

/** Day name ("Mon") of a date in the given timezone. */
export function dayNameInTimezone(date: Date, timezone: string): string {
  const name = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: isValidTimezone(timezone) ? timezone : 'UTC',
  }).format(date);
  return DAY_NAMES.includes(name) ? name : DAY_NAMES[date.getUTCDay()];
}

export function formatSchedule(schedule: string): string {
  const parts = schedule.split(' ');
  if (parts.length !== 5) return schedule;
  const time = `${parts[1].padStart(2, '0')}:${parts[0].padStart(2, '0')}`;
  if (parts[4] === '*') return `Daily at ${time}`;
  const days = parts[4].split(',').map((d) => DAY_NAMES[parseInt(d, 10)] ?? d);
  return `Weekly on ${days.join(', ')} at ${time}`;
}
