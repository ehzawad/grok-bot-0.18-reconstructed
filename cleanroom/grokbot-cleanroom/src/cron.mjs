const ALIASES = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
};

function expandExpression(expression) {
  return ALIASES[expression.trim().toLowerCase()] ?? expression.trim();
}

function parseAtom(atom, min, max) {
  if (!/^\d+$/.test(atom)) throw new Error(`Invalid cron number: ${atom}`);
  const value = Number(atom);
  if (value < min || value > max) throw new Error(`Cron value ${value} is outside ${min}-${max}`);
  return value;
}

function parseField(source, min, max) {
  const result = new Set();
  for (const segment of source.split(',')) {
    const [rangeSource, stepSource] = segment.split('/');
    const step = stepSource === undefined ? 1 : parseAtom(stepSource, 1, max - min + 1);
    let start;
    let end;
    if (rangeSource === '*') {
      start = min;
      end = max;
    } else if (rangeSource.includes('-')) {
      const [from, to] = rangeSource.split('-');
      start = parseAtom(from, min, max);
      end = parseAtom(to, min, max);
      if (end < start) throw new Error(`Invalid cron range: ${rangeSource}`);
    } else {
      start = parseAtom(rangeSource, min, max);
      end = start;
    }
    for (let value = start; value <= end; value += step) result.add(value);
  }
  return result;
}

export function parseCron(expression) {
  const normalized = expandExpression(expression);
  const fields = normalized.split(/\s+/);
  if (fields.length !== 5) throw new Error('Cron expression must contain five fields: minute hour day month weekday.');
  return {
    expression: normalized,
    minute: parseField(fields[0], 0, 59),
    hour: parseField(fields[1], 0, 23),
    day: parseField(fields[2], 1, 31),
    month: parseField(fields[3], 1, 12),
    weekday: new Set([...parseField(fields[4], 0, 7)].map((value) => value === 7 ? 0 : value)),
    dayWildcard: fields[2] === '*',
    weekdayWildcard: fields[4] === '*',
  };
}

function dateParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    minute: Number(parts.minute),
    hour: Number(parts.hour),
    day: Number(parts.day),
    month: Number(parts.month),
    weekday: weekdayMap[parts.weekday],
  };
}

export function cronMatches(expressionOrParsed, date = new Date(), timeZone = 'UTC') {
  const cron = typeof expressionOrParsed === 'string' ? parseCron(expressionOrParsed) : expressionOrParsed;
  const parts = dateParts(date, timeZone);
  const dayMatches = cron.day.has(parts.day);
  const weekdayMatches = cron.weekday.has(parts.weekday);
  const calendarMatches = cron.dayWildcard && cron.weekdayWildcard
    ? true
    : cron.dayWildcard
      ? weekdayMatches
      : cron.weekdayWildcard
        ? dayMatches
        : dayMatches || weekdayMatches;
  return cron.minute.has(parts.minute)
    && cron.hour.has(parts.hour)
    && cron.month.has(parts.month)
    && calendarMatches;
}

export function nextCronTimes(expression, { from = new Date(), timeZone = 'UTC', count = 3, maxMinutes = 527_040 } = {}) {
  const parsed = parseCron(expression);
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  const results = [];
  for (let index = 0; index < maxMinutes && results.length < count; index += 1) {
    if (cronMatches(parsed, cursor, timeZone)) results.push(new Date(cursor));
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return results;
}
