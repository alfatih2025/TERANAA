export const FWI_LEVEL_LABELS = [
  'RENDAH',
  'SEDANG',
  'TINGGI',
  'SANGAT TINGGI',
] as const;

export function fwiLevelForScore(score: number): 0 | 1 | 2 | 3 {
  if (score > 13) return 3;
  if (score >= 7) return 2;
  if (score >= 2) return 1;
  return 0;
}

export function fwiLevelLabel(level: number): string {
  const index = Number.isFinite(level)
    ? Math.min(Math.max(Math.trunc(level), 0), FWI_LEVEL_LABELS.length - 1)
    : 0;
  return FWI_LEVEL_LABELS[index];
}
