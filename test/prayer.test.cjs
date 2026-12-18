'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { prayerTimesUtc, dayPrayers, METHODS } = require('../src/prayer');

const day = '2026-12-18';
const lat = 30.12511;
const lng = 31.25053;
const tz = 'Africa/Cairo';

test('Shubra El Kheima Egyptian schedule stays within one minute of the reference', () => {
  // https://www.esalah.com/prayer-times/egypt/al-qalyubiyah/shubra-al-khaymah/month/
  const reference = { fajr: '05:12', sunrise: '06:45', dhuhr: '11:51', asr: '14:39', maghrib: '16:58', isha: '18:21' };
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
  for (const [key, date] of Object.entries(prayerTimesUtc(day, lat, lng, METHODS.egyptian))) {
    assert.ok(Math.abs(mins(time.format(date)) - mins(reference[key])) <= 1, key);
    assert.equal(date.getUTCSeconds(), 0, key);
  }
});

test('default MWL calculation remains unchanged for existing callers', () => {
  const times = prayerTimesUtc(day, 30.0444, 31.2357);
  assert.deepEqual(times, prayerTimesUtc(day, 30.0444, 31.2357, METHODS.mwl));
  assert.equal(times.fajr.toISOString().slice(11, 16), '03:19');
  assert.equal(times.isha.toISOString().slice(11, 16), '16:18');
});

test('next Fajr after Isha uses the same method and city on the next local day', () => {
  const now = new Date('2026-12-18T19:00:00Z');
  const { current, next } = dayPrayers(day, lat, lng, tz, now, METHODS.egyptian);
  assert.equal(current, 'isha');
  assert.equal(next.key, 'fajr');
  assert.ok(next.tomorrow);
  assert.equal(next.ts, prayerTimesUtc('2026-12-19', lat, lng, METHODS.egyptian).fajr.toISOString());
  assert.equal(next.in_ms, Date.parse(next.ts) - now.getTime());
});
