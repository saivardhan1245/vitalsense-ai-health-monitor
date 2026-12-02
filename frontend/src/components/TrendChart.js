import React, { useId } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatDate } from './ui';

function valueLabel(value, unit) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return `${Number.isInteger(value) ? value : value.toFixed(1)}${unit ? ` ${unit}` : ''}`;
}

export default function TrendChart({ data = [], metric = 'systolic', unit = '', height = 230, label }) {
  const chartId = `trend-fill-${useId().replace(/:/g, '')}`;
  const cleanData = data.filter((point) => typeof point[metric] === 'number' && Number.isFinite(point[metric]));
  if (cleanData.length < 2) return null;

  return (
    <div className="chart-wrap" role="img" aria-roledescription="trend chart" aria-label={`${label || metric} trend chart with ${cleanData.length} recorded values`}>
      <ResponsiveContainer width="100%" height={height}>
        <AreaChart data={cleanData} margin={{ top: 12, right: 12, bottom: 0, left: -18 }}>
          <defs>
            <linearGradient id={chartId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.015} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} strokeDasharray="4 6" />
          <XAxis
            dataKey="recordedAt"
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--muted)', fontSize: 11 }}
            tickFormatter={(value) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(value))}
            minTickGap={28}
          />
          <YAxis
            axisLine={false}
            tickLine={false}
            tick={{ fill: 'var(--muted)', fontSize: 11 }}
            width={48}
            domain={['auto', 'auto']}
          />
          <Tooltip
            cursor={{ stroke: 'var(--chart-cursor)', strokeDasharray: '4 4' }}
            labelFormatter={(value) => formatDate(value, { year: 'numeric' })}
            formatter={(value) => [valueLabel(value, unit), label || metric]}
            contentStyle={{
              background: 'var(--tooltip-bg)',
              border: '1px solid var(--border-strong)',
              borderRadius: 12,
              color: 'var(--text)',
              boxShadow: 'var(--shadow-soft)',
            }}
            labelStyle={{ color: 'var(--muted)', marginBottom: 4 }}
          />
          <Area
            type="monotone"
            dataKey={metric}
            stroke="var(--accent)"
            strokeWidth={2.5}
            fill={`url(#${chartId})`}
            connectNulls
            activeDot={{ r: 5, stroke: 'var(--surface)', strokeWidth: 2 }}
            dot={{ r: 2.5, strokeWidth: 0, fill: 'var(--accent)' }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
