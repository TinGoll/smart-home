export const AUTOMATION_TIME_ZONE = Symbol('AUTOMATION_TIME_ZONE');

export function createScheduleFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

export function readScheduleSlot(formatter: Intl.DateTimeFormat, timestamp: number): { date: string; time: string } {
  const parts = new Map(formatter.formatToParts(timestamp).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}`,
    time: `${parts.get('hour')}:${parts.get('minute')}`,
  };
}

export function crossesThreshold(previous: number, current: number, comparison: 'above' | 'below', threshold: number): boolean {
  return comparison === 'above'
    ? previous <= threshold && current > threshold
    : previous >= threshold && current < threshold;
}
