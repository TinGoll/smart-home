import { useEffect, useRef } from 'react';
import type { TemperatureHistory } from '@smart-home/shared';
import Box from '@mui/material/Box';
import { useTheme, type Theme } from '@mui/material/styles';
import { formatTemperature } from '../model/temperature-format';

export function TemperatureChart({ history }: { history: TemperatureHistory }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { palette } = useTheme();

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const render = () => drawChart(canvas, history, palette);
    const observer = new ResizeObserver(render);
    observer.observe(canvas);
    render();
    return () => observer.disconnect();
  }, [history, palette]);

  return (
    <Box component="canvas" ref={ref} role="img" aria-label="График температуры за выбранный период"
      sx={{ display: 'block', width: '100%', height: { xs: 210, md: 265 } }} />
  );
}

function drawChart(canvas: HTMLCanvasElement, history: TemperatureHistory, palette: Theme['palette']): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  context.scale(density, density);
  context.font = '12px system-ui, sans-serif';

  const { points, from, to, intervalMs } = history;
  const low = Math.min(...points.map(({ celsius }) => celsius));
  const high = Math.max(...points.map(({ celsius }) => celsius));
  const scale = Math.max(1, Math.abs(low), Math.abs(high));
  const span = high / scale - low / scale;
  const labelWidth = Math.max(context.measureText(formatTemperature(low)).width, context.measureText(formatTemperature(high)).width);
  const left = Math.min(width * 0.32, labelWidth + 12);
  const right = width - 8;
  const top = 12;
  const bottom = height - 32;
  const x = (time: number) => left + (time - from) / (to - from) * (right - left);
  const y = (value: number) => span > 0
    ? bottom - (value / scale - low / scale) / span * (bottom - top)
    : (bottom + top) / 2;

  context.lineWidth = 1;
  context.strokeStyle = palette.divider;
  context.fillStyle = palette.text.secondary;
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  const ticks = span > 0 ? [high, high / 2 + low / 2, low] : [low];
  for (const value of ticks) {
    const line = y(value);
    context.beginPath();
    context.moveTo(left, line);
    context.lineTo(right, line);
    context.stroke();
    context.fillText(formatTemperature(value), left - 8, line, left - 8);
  }

  const timeFormat = new Intl.DateTimeFormat('ru-RU', {
    hour: '2-digit', minute: '2-digit', ...(to - from > 3_600_000 && { day: '2-digit', month: '2-digit' }),
  });
  context.textAlign = 'left';
  context.fillText(timeFormat.format(from), left, height - 14);
  context.textAlign = 'right';
  context.fillText(timeFormat.format(to), right, height - 14);

  context.strokeStyle = palette.primary.main;
  context.lineWidth = 2;
  context.beginPath();
  let previousTime: number | undefined;
  for (const { recordedAt, celsius } of points) {
    if (previousTime === undefined || recordedAt - previousTime > intervalMs * 3) {
      context.moveTo(x(recordedAt), y(celsius));
    } else {
      context.lineTo(x(recordedAt), y(celsius));
    }
    previousTime = recordedAt;
  }
  context.stroke();
  context.fillStyle = palette.primary.main;
  for (const { recordedAt, celsius } of points) {
    context.beginPath();
    context.arc(x(recordedAt), y(celsius), points.length <= 30 ? 3 : 1.5, 0, 2 * Math.PI);
    context.fill();
  }
}
