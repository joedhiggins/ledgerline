export function printScale(contentWidthPx: number, pageWidthPx: number): number {
  if (!Number.isFinite(contentWidthPx) || !Number.isFinite(pageWidthPx) ||
      contentWidthPx <= 0 || pageWidthPx <= 0) return 1;
  return Math.min(1, pageWidthPx / contentWidthPx);
}
