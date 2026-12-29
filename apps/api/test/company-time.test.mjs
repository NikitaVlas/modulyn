// Phase 12 (N10): «сегодня» и час по времени компании, даты без времени.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, companyNow, dayString, isTimeZone, parseDay } from '../dist/company-time.js';

test('the company day differs from UTC around midnight, in winter and in summer', () => {
  assert.deepEqual(companyNow('Europe/Berlin', new Date('2026-12-31T22:59:00Z')), { today: '2026-12-31', hour: 23 });
  assert.deepEqual(companyNow('Europe/Berlin', new Date('2026-12-31T23:00:00Z')), { today: '2027-01-01', hour: 0 });
  assert.deepEqual(companyNow('Europe/Berlin', new Date('2027-06-30T22:00:00Z')), { today: '2027-07-01', hour: 0 });
  assert.deepEqual(companyNow('Europe/Berlin', new Date('2027-03-28T01:00:00Z')), { today: '2027-03-28', hour: 3 }, 'clock change');
});

test('days: strict format, real dates, month ends', () => {
  assert.equal(dayString(parseDay('2028-02-29')), '2028-02-29');
  for (const bad of ['2027-02-29', '2027-2-1', '2027-13-01', '01.02.2027', '', null, 20270101]) assert.equal(parseDay(bad), null, String(bad));
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-27', 7), '2027-04-03');
  assert.equal(isTimeZone('Europe/Berlin'), true);
  assert.equal(isTimeZone('Berlin'), false);
});
