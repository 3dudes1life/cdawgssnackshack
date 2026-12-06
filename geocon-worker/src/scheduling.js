const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parts(date, timeZone) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date).filter(({ type }) => type !== 'literal').map(({ type, value }) => [type, value]));
}

export function localDateKey(now, timeZone) {
  const value = parts(now, timeZone);
  return `${value.year}-${value.month}-${value.day}`;
}

export function addCalendarDays(date, days) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function weekday(date) { return new Date(`${date}T00:00:00Z`).getUTCDay(); }

export function availableDeliveryDates(schedule, now = new Date()) {
  const timeZone = schedule.timeZone || 'America/Los_Angeles';
  const today = localDateKey(now, timeZone);
  const earliest = localDateKey(new Date(now.getTime() + schedule.minPreparationHours * 3600000), timeZone);
  const latest = addCalendarDays(today, schedule.maxDaysInAdvance);
  const blackout = new Set(schedule.blackoutDates || []);
  const result = [];
  for (let date = earliest; date <= latest; date = addCalendarDays(date, 1)) {
    if (schedule.deliveryWeekdays.includes(weekday(date)) && !blackout.has(date)) result.push(date);
  }
  return result;
}

export function validateDeliveryDate(date, schedule, now = new Date()) {
  if (typeof date !== 'string' || !DATE.test(date) || !availableDeliveryDates(schedule, now).includes(date)) throw new Error('invalid_delivery_date');
  return date;
}
