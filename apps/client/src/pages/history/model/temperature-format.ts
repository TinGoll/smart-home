const temperature = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const scientific = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1, notation: 'scientific' });

export function formatTemperature(value: number): string {
  return (Math.abs(value) >= 1_000 ? scientific : temperature).format(value) + ' °C';
}
