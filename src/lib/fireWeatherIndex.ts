const DMC_DAY_LENGTH_SOUTH = [13.9, 12.4, 10.9, 9.4, 8.0, 7.0, 6.0, 6.5, 7.5, 9.0, 12.8, 13.9];
const DC_SEASON_SOUTH = [-1.6, -1.6, -1.6, 0.9, 3.8, 5.8, 6.4, 5.0, 2.4, 0.4, -1.6, -1.6];

export interface FireWeatherInput {
  temperature: number;
  humidity: number;
  windKmh: number;
  rainfall24hMm: number;
  previousFfmc: number;
  previousDmc: number;
  previousDc: number;
  month: number;
}

export interface FireWeatherComponents {
  ffmc: number;
  dmc: number;
  dc: number;
  isi: number;
  bui: number;
  fwi: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function calculateFfmc(
  temperature: number,
  humidity: number,
  windKmh: number,
  rainfall24hMm: number,
  previousFfmc: number,
): number {
  const rh = clamp(humidity, 0, 100);
  const wind = Math.max(windKmh, 0);
  const previous = clamp(previousFfmc, 0, 101);
  let moisture = 147.2 * (101 - previous) / (59.5 + previous);

  if (rainfall24hMm > 0.5) {
    const effectiveRain = rainfall24hMm - 0.5;
    moisture += 42.5 * effectiveRain * Math.exp(-100 / (251 - moisture)) *
      (1 - Math.exp(-6.93 / effectiveRain));
    if (moisture > 150) {
      moisture += 0.0015 * (moisture - 150) ** 2 * Math.sqrt(effectiveRain);
    }
    moisture = Math.min(moisture, 250);
  }

  const dryEquilibrium =
    0.942 * rh ** 0.679 +
    11 * Math.exp((rh - 100) / 10) +
    0.18 * (21.1 - temperature) * (1 - Math.exp(-0.115 * rh));
  const wetEquilibrium =
    0.618 * rh ** 0.753 +
    10 * Math.exp((rh - 100) / 10) +
    0.18 * (21.1 - temperature) * (1 - Math.exp(-0.115 * rh));

  let fineFuelMoisture = moisture;
  if (moisture > dryEquilibrium) {
    const drying = (
      0.424 * (1 - (rh / 100) ** 1.7) +
      0.0694 * Math.sqrt(wind) * (1 - (rh / 100) ** 8)
    ) * 0.581 * Math.exp(0.0365 * temperature);
    fineFuelMoisture = dryEquilibrium +
      (moisture - dryEquilibrium) * 10 ** -drying;
  } else if (moisture < wetEquilibrium) {
    const wetting = (
      0.424 * (1 - ((100 - rh) / 100) ** 1.7) +
      0.0694 * Math.sqrt(wind) * (1 - ((100 - rh) / 100) ** 8)
    ) * 0.581 * Math.exp(0.0365 * temperature);
    fineFuelMoisture = wetEquilibrium -
      (wetEquilibrium - moisture) * 10 ** -wetting;
  }

  return clamp(59.5 * (250 - fineFuelMoisture) / (147.2 + fineFuelMoisture), 0, 101);
}

function calculateDmc(
  temperature: number,
  humidity: number,
  rainfall24hMm: number,
  previousDmc: number,
  month: number,
): number {
  const rh = clamp(humidity, 0, 100);
  let dmc = Math.max(previousDmc, 0);

  if (rainfall24hMm > 1.5) {
    const effectiveRain = 0.92 * rainfall24hMm - 1.27;
    const moistureBeforeRain = 20 + Math.exp(5.6348 - dmc / 43.43);
    const b = dmc <= 33
      ? 100 / (0.5 + 0.3 * dmc)
      : dmc <= 65
        ? 14 - 1.3 * Math.log(dmc)
        : 6.2 * Math.log(dmc) - 17.2;
    const moistureAfterRain = moistureBeforeRain +
      (1000 * effectiveRain) / (48.77 + b * effectiveRain);
    dmc = moistureAfterRain > 20
      ? Math.max(244.72 - 43.43 * Math.log(moistureAfterRain - 20), 0)
      : 0;
  }

  if (temperature > -1.1) {
    const dayLength = month >= 1 && month <= 12
      ? DMC_DAY_LENGTH_SOUTH[month - 1]
      : 9;
    dmc += 100 * 1.894 * (temperature + 1.1) * (100 - rh) * dayLength * 1e-6;
  }
  return Math.max(dmc, 0);
}

function calculateDc(
  temperature: number,
  rainfall24hMm: number,
  previousDc: number,
  month: number,
): number {
  let dc = Math.max(previousDc, 0);

  if (rainfall24hMm > 2.8) {
    const effectiveRain = 0.83 * rainfall24hMm - 1.27;
    const moistureBeforeRain = 800 * Math.exp(-dc / 400);
    const moistureAfterRain = Math.min(moistureBeforeRain + 3.937 * effectiveRain, 800);
    if (moistureAfterRain > 0) {
      dc = Math.max(400 * Math.log(800 / moistureAfterRain), 0);
    }
  }

  if (temperature > -2.8) {
    const seasonalFactor = month >= 1 && month <= 12
      ? DC_SEASON_SOUTH[month - 1]
      : 0;
    dc += 0.5 * (0.36 * (temperature + 2.8) + seasonalFactor);
  }
  return Math.max(dc, 0);
}

function calculateIsi(ffmc: number, windKmh: number): number {
  const moisture = 147.2 * (101 - ffmc) / (59.5 + ffmc);
  const windFactor = Math.exp(0.05039 * Math.max(windKmh, 0));
  const fineFuelFactor = 91.9 * Math.exp(-0.1386 * moisture) *
    (1 + moisture ** 5.31 / 49_300_000);
  return Math.max(0.208 * windFactor * fineFuelFactor, 0);
}

function calculateBui(dmc: number, dc: number): number {
  if (dmc === 0 && dc === 0) return 0;
  const bui = dmc <= 0.4 * dc
    ? 0.8 * dmc * dc / (dmc + 0.4 * dc)
    : dmc - (1 - 0.8 * dc / (dmc + 0.4 * dc)) *
      (0.92 + (0.0114 * dmc) ** 1.7);
  return Math.max(bui, 0);
}

function calculateFwi(isi: number, bui: number): number {
  const droughtFactor = bui <= 80
    ? 0.626 * bui ** 0.809 + 2
    : 1000 / (25 + 108.64 * Math.exp(-0.023 * bui));
  const buildup = 0.1 * isi * droughtFactor;
  return Math.max(buildup > 1
    ? Math.exp(2.72 * (0.434 * Math.log(buildup)) ** 0.647)
    : buildup, 0);
}

export function calculateFireWeatherIndex(input: FireWeatherInput): FireWeatherComponents {
  const rainfall24hMm = clamp(input.rainfall24hMm, 0, 500);
  const ffmc = calculateFfmc(
    input.temperature,
    input.humidity,
    input.windKmh,
    rainfall24hMm,
    input.previousFfmc,
  );
  const dmc = calculateDmc(
    input.temperature,
    input.humidity,
    rainfall24hMm,
    input.previousDmc,
    input.month,
  );
  const dc = calculateDc(input.temperature, rainfall24hMm, input.previousDc, input.month);
  const isi = calculateIsi(ffmc, input.windKmh);
  const bui = calculateBui(dmc, dc);
  const fwi = calculateFwi(isi, bui);
  return { ffmc, dmc, dc, isi, bui, fwi };
}
