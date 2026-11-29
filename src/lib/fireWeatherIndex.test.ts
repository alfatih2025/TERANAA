import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateFireWeatherIndex, type FireWeatherInput } from './fireWeatherIndex';

const dryDay: FireWeatherInput = {
  temperature: 30.5,
  humidity: 72,
  windKmh: 10,
  rainfall24hMm: 0,
  previousFfmc: 85,
  previousDmc: 6,
  previousDc: 15,
  month: 11,
};

test('rainfall reduces the daily moisture codes compared with a dry day', () => {
  const dry = calculateFireWeatherIndex(dryDay);
  const wet = calculateFireWeatherIndex({ ...dryDay, rainfall24hMm: 20 });

  assert.ok(wet.ffmc < dry.ffmc);
  assert.ok(wet.dmc < dry.dmc);
  assert.ok(wet.dc < dry.dc);
  assert.ok(wet.fwi < dry.fwi);
});

test('wind participates in FFMC drying and increases spread potential', () => {
  const calm = calculateFireWeatherIndex({ ...dryDay, windKmh: 0 });
  const windy = calculateFireWeatherIndex({ ...dryDay, windKmh: 25 });

  assert.ok(windy.ffmc > calm.ffmc);
  assert.ok(windy.isi > calm.isi);
});

test('FWI calculation remains finite at the lower code boundaries', () => {
  const minimum = calculateFireWeatherIndex({
    ...dryDay,
    previousFfmc: 0,
    previousDmc: 0,
    previousDc: 0,
  });

  assert.ok(Object.values(minimum).every(Number.isFinite));
});
