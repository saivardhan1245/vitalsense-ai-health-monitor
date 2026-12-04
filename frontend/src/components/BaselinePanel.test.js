/** Personal baseline panel renders baselines, deviations and empty states. */

import React from 'react';
import { render, screen } from '@testing-library/react';
import BaselinePanel from './BaselinePanel';

const establishedMetric = {
  metric: 'heartRate',
  label: 'Heart rate',
  unit: 'bpm',
  status: 'within_baseline',
  dataPoints: 6,
  requiredDataPoints: 5,
  baseline: { median: 71.5, usualLow: 68.5, usualHigh: 74.5, sampleCount: 6, spanDays: 5 },
  latest: { value: 71, recordedAt: '2026-12-01T08:00:00.000Z' },
  recentTrend: { direction: 'stable' },
  applicationReferenceRange: '60-100 bpm',
  message: 'Your heart rate of 71 bpm is close to your personal baseline of 71.5 bpm.',
};

const unusualMetric = {
  ...establishedMetric,
  metric: 'spo2',
  label: 'Oxygen saturation',
  unit: '%',
  status: 'unusual',
  baseline: { median: 98, usualLow: 97, usualHigh: 99, sampleCount: 8, spanDays: 7 },
  latest: { value: 89, recordedAt: '2026-12-01T08:00:00.000Z' },
  recentTrend: { direction: 'falling' },
  applicationReferenceRange: '95-100%',
  message: 'Your oxygen saturation of 89 % is below your personal baseline of 98 %. This is different from what is usual for you, not a diagnosis.',
};

const response = (metrics, unusualMetrics = []) => ({
  metrics,
  summary: { totalMetrics: metrics.length, establishedBaselines: metrics.length, unusualMetrics, hasUnusualDeviation: unusualMetrics.length > 0 },
  minimumReadings: 5,
  method: 'Personal baseline = median of your own readings.',
  disclaimer: 'A personal-baseline deviation means a reading is unusual for you specifically. It is not a disease diagnosis.',
});

test('shows the personal baseline, latest reading, trend and explanation', () => {
  render(<BaselinePanel baseline={response([establishedMetric])} loading={false} />);

  expect(screen.getByText('Personal baseline')).toBeInTheDocument();
  expect(screen.getByText('Heart rate')).toBeInTheDocument();
  expect(screen.getByText('71.5 bpm')).toBeInTheDocument();
  expect(screen.getByText('68.5–74.5 bpm')).toBeInTheDocument();
  expect(screen.getByText('Within your range')).toBeInTheDocument();
  expect(screen.getByText('stable')).toBeInTheDocument();
  expect(screen.getByText(/close to your personal baseline/i)).toBeInTheDocument();
});

test('distinguishes the personal range from the application reference range', () => {
  render(<BaselinePanel baseline={response([establishedMetric])} loading={false} />);
  expect(screen.getByText(/standard application reference range is/i)).toBeInTheDocument();
  expect(screen.getByText(/60-100 bpm/)).toBeInTheDocument();
});

test('flags an unusual reading with a safety disclaimer, not a diagnosis', () => {
  render(<BaselinePanel baseline={response([establishedMetric, unusualMetric], ['spo2'])} loading={false} />);

  expect(screen.getByText('Unusual for you')).toBeInTheDocument();
  expect(screen.getByText('1 unusual')).toBeInTheDocument();
  expect(screen.getByText(/Different from your usual pattern/i)).toBeInTheDocument();
  expect(screen.getAllByText(/not a disease diagnosis/i).length).toBeGreaterThan(0);
});

test('shows an insufficient-history empty state when no baseline exists', () => {
  const metrics = [{ metric: 'glucose', label: 'Blood glucose', unit: 'mg/dL', status: 'insufficient_data', dataPoints: 2, requiredDataPoints: 5, message: 'Record 3 more.' }];
  render(<BaselinePanel baseline={{ ...response(metrics), minimumReadings: 5 }} loading={false} />);

  expect(screen.getByText('Not enough history yet')).toBeInTheDocument();
  expect(screen.getByText(/Record at least 5 readings/i)).toBeInTheDocument();
});

test('shows a loading state before data arrives', () => {
  render(<BaselinePanel baseline={null} loading />);
  expect(screen.getByText(/Loading your health data/i)).toBeInTheDocument();
});

test('shows an error state with a retry action', () => {
  const onRetry = jest.fn();
  render(<BaselinePanel baseline={null} loading={false} error="Baseline unavailable." onRetry={onRetry} />);
  expect(screen.getByText('Baseline unavailable.')).toBeInTheDocument();
});
