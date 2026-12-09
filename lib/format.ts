// A fixed locale keeps the prerendered HTML and the browser in agreement.
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export const formatNumber = (value: number) => number.format(value);

export function formatHz(hz: number): string {
  return `${number.format(hz < 100 ? Math.round(hz * 10) / 10 : Math.round(hz))} Hz`;
}

export function formatLength(metres: number): string {
  if (metres >= 0.1) return `${number.format(Math.round(metres * 100))} cm`;
  if (metres >= 0.01) return `${number.format(Math.round(metres * 1000) / 10)} cm`;
  return `${number.format(Math.round(metres * 10000) / 10)} mm`;
}
