import { useState } from 'react';
import { Flame, Thermometer, Droplets, AlertTriangle, ShieldCheck, Info, ChevronDown, ChevronUp, Wind } from 'lucide-react';
import type { NodeSensorData } from '../hooks/useMultiNodeSensorData';
import { fwiLevelForScore } from '../lib/fwiCategories';
import { timeAgo } from '../lib/timeUtils';

interface KarhutlaCardProps {
  data: NodeSensorData | null;
  isOnline: boolean;
}

function formatOneDecimal(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '--';
  return Number(val).toFixed(1);
}

/**
 * Kalkulasi komponen FWI (Fire Weather Index) menggunakan model Van Wagner 1987
 * yang diadopsi BMKG dalam sistem SPARTAN untuk lahan gambut Indonesia.
 * Input: temperature (°C), humidity (%), soil_moisture (%), soil_temp (°C)
 */
function calculateFwiComponents(
  temp: number | null,
  rh: number | null,
  soilMoisture: number | null,
  soilTemp: number | null
) {
  // Nilai default jika sensor tidak tersedia
  const T = temp ?? 28;       // suhu udara (°C)
  const H = rh ?? 70;         // kelembapan relatif (%)
  const SM = soilMoisture ?? 50; // kadar air tanah (%)
  const ST = soilTemp ?? 28;  // suhu tanah (°C)

  // ═══════════════════════════════════════════════════════════
  // FFMC (Fine Fuel Moisture Code) — Kekeringan Serasah Halus
  // Skala 0-101. Tinggi = kering = mudah terbakar.
  // Rumus: berbasis kelembapan dan suhu udara.
  // ═══════════════════════════════════════════════════════════
  const mo = 147.2 * (101 - 85) / (59.5 + 85); // initial moisture (asumsi FFMC0=85)
  const rf = 0; // asumsi tidak ada hujan (data hujan tidak tersedia)
  let m = mo;
  if (rf > 0.5) {
    const mr = mo + 42.5 * rf * Math.exp(-100 / (251 - mo)) * (1 - Math.exp(-6.93 / rf));
    m = Math.min(mr, 250);
  }
  const Ed = 0.942 * Math.pow(H, 0.679) + 11 * Math.exp((H - 100) / 10) + 0.18 * (21.1 - T) * (1 - Math.exp(-0.115 * H));
  const Ew = 0.618 * Math.pow(H, 0.753) + 10 * Math.exp((H - 100) / 10) + 0.18 * (21.1 - T) * (1 - Math.exp(-0.115 * H));
  let mf: number;
  if (m > Ed) {
    const ko = 0.424 * (1 - Math.pow(H / 100, 1.7)) + 0.0694 * Math.sqrt(0) * (1 - Math.pow(H / 100, 8));
    const kd = ko * 0.581 * Math.exp(0.0365 * T);
    mf = Ed + (m - Ed) * Math.pow(10, -kd);
  } else if (m < Ew) {
    const kl = 0.424 * (1 - Math.pow((100 - H) / 100, 1.7)) + 0.0694 * Math.sqrt(0) * (1 - Math.pow((100 - H) / 100, 8));
    const kw = kl * 0.581 * Math.exp(0.0365 * T);
    mf = Ew - (Ew - m) * Math.pow(10, -kw);
  } else {
    mf = m;
  }
  const ffmc = Math.max(0, Math.min(101, 59.5 * (250 - mf) / (147.2 + mf)));

  // ═══════════════════════════════════════════════════════════
  // DMC (Duff Moisture Code) — Kadar Air Lapisan Gambut Atas
  // Skala 0-∞ (kritis >20). Tinggi = kering = kritis gambut.
  // ═══════════════════════════════════════════════════════════
  const Le = [6.4, 5.0, 3.0, 1.1, 0.4, 0.1, 0, 0.3, 0.9, 1.9, 3.5, 5.3][new Date().getMonth()];
  const K = 1.894 * (T + 1.1) * (100 - H) * Le * 1e-6;
  const DMC0 = 6; // initial DMC (nilai referensi)
  // Koreksi DMC dengan soil_moisture: gambut lembap menurunkan DMC
  const soilMoistureFactor = Math.max(0, Math.min(1, SM / 100));
  const dmc = Math.max(0, (DMC0 + 100 * K) * (1 - soilMoistureFactor * 0.5));

  // ═══════════════════════════════════════════════════════════
  // DC (Drought Code) — Kekeringan Lapisan Dalam Gambut
  // Skala 0-800+. Kritis jika >300. LANGSUNG dikoreksi suhu tanah.
  // ═══════════════════════════════════════════════════════════
  const Lf = [-1.6, -1.6, -1.6, 0.9, 3.8, 5.8, 6.4, 5.0, 2.4, 0.4, -1.6, -1.6][new Date().getMonth()];
  const V = 0.36 * (T + 2.8) + Lf;
  const DC0 = 15; // initial DC
  // Koreksi DC dengan suhu tanah: tanah panas berarti gambut lebih kering dalam
  const soilTempBonus = Math.max(0, (ST - 25) * 5); // setiap 1°C di atas 25°C = +5 DC
  const soilDryFactor = Math.max(0, (100 - SM) / 100);
  const dc = Math.min(800, Math.max(0, DC0 + 0.5 * Math.max(0, V) + soilTempBonus + soilDryFactor * 50));

  // ═══════════════════════════════════════════════════════════
  // ISI (Initial Spread Index) — Laju Penyebaran Api Awal
  // Berbasis FFMC dan kecepatan angin (asumsi angin 10 km/h untuk daerah gambut)
  // ═══════════════════════════════════════════════════════════
  const W = 10; // kecepatan angin default (km/h) — data angin tidak tersedia
  const fW = Math.exp(0.05039 * W);
  const fm = 147.2 * (101 - ffmc) / (59.5 + ffmc);
  const fF = 91.9 * Math.exp(-0.1386 * fm) * (1 + Math.pow(fm, 5.31) / (4.93e7));
  const isi = Math.max(0, 0.208 * fW * fF);

  // ═══════════════════════════════════════════════════════════
  // BUI (Build-up Index) — Akumulasi Total Bahan Bakar Kering
  // Kombinasi DMC dan DC.
  // ═══════════════════════════════════════════════════════════
  let bui: number;
  if (dmc <= 0.4 * dc) {
    bui = 0.8 * dmc * dc / (dmc + 0.4 * dc);
  } else {
    bui = dmc - (1 - 0.8 * dc / (dmc + 0.4 * dc)) * (0.92 + Math.pow(0.0114 * dmc, 1.7));
  }
  bui = Math.max(0, bui);

  return {
    ffmc: Math.round(ffmc * 10) / 10,
    dmc: Math.round(dmc * 10) / 10,
    dc: Math.round(dc * 10) / 10,
    isi: Math.round(isi * 10) / 10,
    bui: Math.round(bui * 10) / 10,
  };
}

export function KarhutlaCard({ data, isOnline }: KarhutlaCardProps) {
  const [showFdrsDetails, setShowFdrsDetails] = useState(false);

  // FWI levels follow the score bands; level 4 is reserved for the separate peat-temperature warning.
  const soilTemp = data?.soil_temp ?? null;
  const soilMoisture = data?.soil_moisture ?? null;
  const fwiScore = data?.fwi ?? 0;

  // Hitung komponen FWI secara client-side jika data dari sensor tidak lengkap
  const derived = calculateFwiComponents(
    data?.temperature ?? null,
    data?.humidity ?? null,
    soilMoisture,
    soilTemp
  );

  const ffmc = data?.ffmc ?? derived.ffmc;
  const dmc = data?.dmc ?? derived.dmc;
  const dc = data?.dc ?? derived.dc;
  const isi = data?.isi ?? derived.isi;
  const bui = data?.bui ?? derived.bui;

  const scoreLevel = fwiLevelForScore(fwiScore);
  const level = soilTemp !== null && soilTemp >= 50.0 ? 4 : scoreLevel;

  // Konfigurasi Level BMKG
  const levelConfig = [
    {
      label: 'RENDAH (0–1)',
      statusText: 'Lahan gambut basah. Potensi kebakaran sangat kecil.',
      colorClass: 'text-green-700 dark:text-green-400',
      badgeBg: 'bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 border-green-300 dark:border-green-700',
      glowBg: 'bg-green-500',
      progressColor: 'bg-green-500',
      recommendation: 'Kondisi gambut aman dan lembap. Pertahankan tata kelola air dan sekat kanal alami.',
      severity: 'safe',
    },
    {
      label: 'SEDANG (2–6)',
      statusText: 'Api dapat tersulut namun penyebaran masih lambat.',
      colorClass: 'text-yellow-700 dark:text-yellow-300',
      badgeBg: 'bg-yellow-100 text-yellow-900 dark:bg-yellow-900/60 dark:text-yellow-200 border-yellow-300 dark:border-yellow-700',
      glowBg: 'bg-yellow-500',
      progressColor: 'bg-yellow-500',
      recommendation: 'Lakukan pemantauan berkala pada lapisan serasah permukaan dan hindari aktivitas pembakaran lahan.',
      severity: 'moderate',
    },
    {
      label: 'TINGGI (7–13)',
      statusText: 'Lahan gambut mengering. Api mudah tersulut dan menyebar.',
      colorClass: 'text-orange-700 dark:text-orange-400',
      badgeBg: 'bg-orange-100 text-orange-900 dark:bg-orange-950/60 dark:text-orange-200 border-orange-300 dark:border-orange-700',
      glowBg: 'bg-orange-500',
      progressColor: 'bg-orange-500',
      recommendation: 'Siaga karhutla! Lakukan pembasahan berkala (rewetting) dan siagakan pompa air serta sekat kanal.',
      severity: 'warning',
    },
    {
      label: 'SANGAT TINGGI (>13)',
      statusText: 'Kondisi sangat kering! Api menyebar cepat dan sangat sulit dipadamkan.',
      colorClass: 'text-red-700 dark:text-red-400',
      badgeBg: 'bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200 border-red-300 dark:border-red-700',
      glowBg: 'bg-red-500',
      progressColor: 'bg-red-500',
      recommendation: 'PERINGATAN DARURAT: Aktifkan pompa pembasahan gambut intensif dan larang mutlak aktivitas api di sekitar lahan!',
      severity: 'danger',
    },
    {
      label: 'DARURAT (SUHU GAMBUT ≥50°C)',
      statusText: 'Suhu tanah kedalaman ≥ 50°C! Terdeteksi indikasi api/bara gambut aktif (smoldering fire).',
      colorClass: 'text-fuchsia-600 dark:text-fuchsia-400',
      badgeBg: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-900/60 dark:text-fuchsia-200 border-fuchsia-400 dark:border-fuchsia-600 animate-pulse',
      glowBg: 'bg-fuchsia-600',
      progressColor: 'bg-fuchsia-600',
      recommendation: 'TINDAKAN CEPAT: Terdeteksi panas ekstrem di bawah tanah! Lakukan injeksi air langsung ke lapisan gambut (peat injection).',
      severity: 'critical',
    },
  ];

  const currentLevel = levelConfig[Math.min(Math.max(level, 0), 4)];

  return (
    <div className="glass-card p-5 sm:p-6 flex flex-col relative overflow-hidden border border-slate-200 dark:border-slate-800 group shadow-md transition-all duration-300 hover:shadow-xl">
      {/* Background Glow dinamis sesuai level bahaya */}
      <div
        className={`absolute -right-24 -top-24 w-72 h-72 rounded-full blur-3xl opacity-20 pointer-events-none transition-colors duration-1000 ${currentLevel.glowBg}`}
      />

      {/* Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4 relative z-10">
        <div className="flex items-center gap-3">
          <div className={`p-2.5 rounded-2xl ${level >= 3 ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400' : level === 2 ? 'bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-400' : level === 1 ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/60 dark:text-yellow-300' : 'bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-400'}`}>
            <Flame className={`w-6 h-6 ${level >= 3 ? 'animate-bounce text-red-500' : ''}`} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Node 3: Pencegahan Karhutla Gambut
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Sistem Peringatan Dini FDRS BMKG (Fire Weather Index)
            </p>
          </div>
        </div>

        {/* Status Online Badge */}
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
              isOnline
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            {isOnline ? 'Sensor Aktif' : 'Menunggu Sinyal'}
          </span>
        </div>
      </div>

      {/* Banner Utama Status FWI BMKG */}
      <div className="mb-5 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 relative z-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Tingkat Bahaya Karhutla (BMKG):
            </span>
          </div>
          <span className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-black uppercase border ${currentLevel.badgeBg}`}>
            {currentLevel.label}
          </span>
        </div>

        <p className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 mb-3">
          {currentLevel.statusText}
        </p>

        {/* FWI Score Bar */}
        <div>
          <div className="flex justify-between items-center text-xs mb-1 font-semibold">
            <span className="text-slate-500 dark:text-slate-400">Skor FWI: <strong className={currentLevel.colorClass}>{formatOneDecimal(fwiScore)}</strong></span>
            <span className="text-slate-500 dark:text-slate-400">Skala BMKG: 0 - 50+</span>
          </div>
          <div className="h-2.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden flex">
            {/* Step 1: Rendah (0-8) */}
            <div className="h-full bg-blue-500" style={{ width: '16%' }} title="Rendah: 0-8" />
            {/* Step 2: Sedang (9-17) */}
            <div className="h-full bg-emerald-500" style={{ width: '18%' }} title="Sedang: 9-17" />
            {/* Step 3: Tinggi (18-32) */}
            <div className="h-full bg-amber-500" style={{ width: '30%' }} title="Tinggi: 18-32" />
            {/* Step 4: Sangat Tinggi (>32) */}
            <div className="h-full bg-rose-500" style={{ width: '36%' }} title="Sangat Tinggi: >32" />
          </div>
          <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 mt-1 px-0.5">
            <span>🔵 0 Rendah</span>
            <span>🟢 9 Sedang</span>
            <span>🟡 18 Tinggi</span>
            <span>🔴 32+ Sangat Tinggi</span>
          </div>
        </div>
      </div>

      {/* Grid 4 Sensor Utama */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 mb-4 relative z-10">
        {/* 1. Suhu Tanah Gambut (DS18B20) */}
        <div className={`rounded-2xl p-3.5 border transition-all ${
          soilTemp !== null && soilTemp >= 50
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
            : soilTemp !== null && soilTemp >= 40
            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700'
            : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800/60'
        }`}>
          <div className="flex items-center gap-1.5 mb-1.5">
            <Thermometer className="w-4 h-4 text-rose-500" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Suhu Gambut</span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              {formatOneDecimal(soilTemp)}
            </span>
            <span className="text-xs font-semibold text-slate-500">°C</span>
          </div>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">DS18B20 (Bawah Tanah)</span>
        </div>

        {/* 2. Kadar Air Tanah Gambut (Capacitive) */}
        <div className={`rounded-2xl p-3.5 border transition-all ${
          soilMoisture !== null && soilMoisture < 30
            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700'
            : soilMoisture !== null && soilMoisture < 50
            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700'
            : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800/60'
        }`}>
          <div className="flex items-center gap-1.5 mb-1.5">
            <Droplets className="w-4 h-4 text-emerald-500" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Kadar Air Gambut</span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              {formatOneDecimal(soilMoisture)}
            </span>
            <span className="text-xs font-semibold text-slate-500">%</span>
          </div>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">
            {soilMoisture !== null && soilMoisture < 30 ? '⚠️ Kering Kritis' : 'Kapasitif v1.2'}
          </span>
        </div>

        {/* 3. Suhu Udara Mikro (DHT22) */}
        <div className="bg-slate-50 dark:bg-slate-900/50 rounded-2xl p-3.5 border border-slate-200 dark:border-slate-800/60">
          <div className="flex items-center gap-1.5 mb-1.5">
            <Thermometer className="w-4 h-4 text-amber-500" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Suhu Udara</span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              {formatOneDecimal(data?.temperature)}
            </span>
            <span className="text-xs font-semibold text-slate-500">°C</span>
          </div>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">DHT22 (Mikroklimat)</span>
        </div>

        {/* 4. Kelembaban Udara (DHT22) */}
        <div className="bg-slate-50 dark:bg-slate-900/50 rounded-2xl p-3.5 border border-slate-200 dark:border-slate-800/60">
          <div className="flex items-center gap-1.5 mb-1.5">
            <Droplets className="w-4 h-4 text-blue-500" />
            <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Lembap Udara</span>
          </div>
          <div className="flex items-baseline gap-1">
            <span className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white">
              {formatOneDecimal(data?.humidity)}
            </span>
            <span className="text-xs font-semibold text-slate-500">%</span>
          </div>
          <span className="text-[10px] text-slate-500 dark:text-slate-400">Laju Evaporasi</span>
        </div>
      </div>

      {/* Rekomendasi Tindakan / Pencegahan */}
      <div className={`p-3.5 rounded-2xl border mb-4 relative z-10 flex items-start gap-3 ${
        level >= 3
          ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/30 dark:border-red-900 dark:text-red-200'
          : level === 2
          ? 'bg-orange-50 border-orange-200 text-orange-900 dark:bg-orange-950/30 dark:border-orange-900 dark:text-orange-200'
          : level === 1
          ? 'bg-yellow-50 border-yellow-200 text-yellow-900 dark:bg-yellow-950/30 dark:border-yellow-900 dark:text-yellow-200'
          : 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-200'
      }`}>
        {level >= 2 ? (
          <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
        ) : (
          <ShieldCheck className="w-5 h-5 flex-shrink-0 mt-0.5" />
        )}
        <div className="text-xs sm:text-sm font-medium">
          <strong>Rekomendasi Pencegahan: </strong>
          {currentLevel.recommendation}
        </div>
      </div>

      {/* Accordion Detail 6 Parameter FDRS BMKG */}
      <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden relative z-10">
        <button
          onClick={() => setShowFdrsDetails(!showFdrsDetails)}
          className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-900/70 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300 text-xs font-bold flex items-center justify-between transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-blue-500" />
            Detail 6 Komponen Indeks BMKG FDRS
          </span>
          {showFdrsDetails ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showFdrsDetails && (
          <div className="p-4 bg-white dark:bg-slate-950/60 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pb-3">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">FFMC (Bahan Bakar Halus):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-100">{formatOneDecimal(ffmc)}</span>
                <span className="text-[10px] text-slate-400 block">Kekeringan serasah</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">DMC (Lapisan Sedang):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-100">{formatOneDecimal(dmc)}</span>
                <span className="text-[10px] text-slate-400 block">Kadar air gambut atas</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">DC (Kekeringan Dalam):</span>
                <span className="text-sm font-black text-rose-600 dark:text-rose-400">{formatOneDecimal(dc)}</span>
                <span className="text-[10px] text-slate-400 block">★ Kritis Lahan Gambut</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">ISI (Penyebaran Api):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-100">{formatOneDecimal(isi)}</span>
                <span className="text-[10px] text-slate-400 block">Laju kecepatan awal</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">BUI (Akumulasi Bahan):</span>
                <span className="text-sm font-black text-slate-800 dark:text-slate-100">{formatOneDecimal(bui)}</span>
                <span className="text-[10px] text-slate-400 block">Total bahan kering</span>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/40">
                <span className="text-slate-500 font-medium block">FWI (Indeks Akhir):</span>
                <span className={`text-sm font-black ${currentLevel.colorClass}`}>{formatOneDecimal(fwiScore)}</span>
                <span className="text-[10px] text-slate-400 block">Tingkat bahaya api</span>
              </div>
            </div>
            <p className="pt-2 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              * Perhitungan menggunakan model Van Wagner 1987 yang diadopsi resmi oleh BMKG pada sistem SPARTAN. 
              Khusus lahan gambut, nilai DC (Drought Code) dikoreksi langsung oleh data sensor kelembaban kapasitif 
              dan probe suhu kedalaman DS18B20. Nilai FFMC/DMC/DC/ISI/BUI dihitung otomatis dari data suhu & 
              kelembapan apabila tidak dikirim langsung oleh ESP32.
            </p>
          </div>
        )}
      </div>

      {/* Footer Timestamp */}
      <div className="mt-4 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 relative z-10 font-medium">
        <span>Lokasi: Lahan Gambut / Sektor Pencegahan Api</span>
        <span>
          {data?.created_at ? `Data: ${timeAgo(data.created_at)}` : 'Menunggu data sensor...'}
        </span>
      </div>
    </div>
  );
}
