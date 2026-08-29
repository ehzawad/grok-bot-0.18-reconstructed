import test from 'node:test';
import assert from 'node:assert/strict';
import { cronMatches, nextCronTimes, parseCron } from '../src/cron.mjs';

test('cron parser supports ranges, steps, lists and Sunday alias 7', () => {
  const parsed = parseCron('*/15 8-10 * * 1,3,5,7');
  assert(parsed.minute.has(0));
  assert(parsed.minute.has(45));
  assert(parsed.hour.has(9));
  assert(parsed.weekday.has(0));
  assert(parsed.weekday.has(5));
});

test('cron match respects the configured time zone', () => {
  const instant = new Date('2026-08-28T02:00:00.000Z');
  assert.equal(cronMatches('0 8 * * *', instant, 'Asia/Dhaka'), true);
  assert.equal(cronMatches('0 8 * * *', instant, 'UTC'), false);
});

test('cron day-of-month and weekday use standard OR behavior', () => {
  const friday = new Date('2026-08-28T08:00:00.000Z');
  assert.equal(cronMatches('0 8 1 * 5', friday, 'UTC'), true);
});

test('nextCronTimes returns ordered matches', () => {
  const results = nextCronTimes('@hourly', { from: new Date('2026-01-01T00:13:20Z'), timeZone: 'UTC', count: 3 });
  assert.deepEqual(results.map((date) => date.toISOString()), [
    '2026-01-01T01:00:00.000Z',
    '2026-01-01T02:00:00.000Z',
    '2026-01-01T03:00:00.000Z',
  ]);
});

test('invalid cron expressions fail closed', () => {
  assert.throws(() => parseCron('* * *'), /five fields/);
  assert.throws(() => parseCron('61 * * * *'), /outside/);
});
