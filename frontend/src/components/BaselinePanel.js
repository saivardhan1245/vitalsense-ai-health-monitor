import React from 'react';
import { Activity, Gauge, HeartPulse } from 'lucide-react';
import { Badge, EmptyBlock, ErrorBlock, LoadingBlock, Notice, Panel, PanelTitle, formatDateTime, formatMetric } from './ui';

const METRIC_ICONS = {
  systolic: Activity,
  diastolic: Activity,
  glucose: HeartPulse,
  heartRate: HeartPulse,
  spo2: Gauge,
};

const STATUS_TONE = {
  unusual: 'warning',
  within_baseline: 'success',
  insufficient_data: 'neutral',
  no_reading: 'neutral',
};

function formatWithUnit(value, unit) {
  if (value == null) return '—';
  return `${formatMetric(value)}${unit ? ` ${unit}` : ''}`;
}

function formatRange(low, high, unit) {
  if (low == null || high == null) return '—';
  return `${formatMetric(low)}–${formatMetric(high)}${unit ? ` ${unit}` : ''}`;
}

/**
 * Personal baseline panel.
 *
 * Shows, per metric: the patient's own usual range, their latest value, the
 * recent direction, and whether the latest reading departed from their pattern.
 * Personal baselines are deliberately presented separately from the standard
 * application reference range so the two can never be confused.
 */
export default function BaselinePanel({ baseline, loading, error, onRetry }) {
  const metrics = baseline?.metrics || [];
  const established = metrics.filter((metric) => metric.baseline);
  const unusual = baseline?.summary?.unusualMetrics || [];

  return (
    <Panel>
      <PanelTitle
        title="Personal baseline"
        description="How your latest readings compare with what is usual for you."
        action={<Badge tone={unusual.length ? 'warning' : 'neutral'}>{unusual.length ? `${unusual.length} unusual` : 'Stable'}</Badge>}
      />

      {loading && !baseline ? (
        <LoadingBlock compact />
      ) : error ? (
        <ErrorBlock message={error} onRetry={onRetry} />
      ) : established.length === 0 ? (
        <EmptyBlock
          icon={Gauge}
          title="Not enough history yet"
          description={
            baseline?.minimumReadings
              ? `Record at least ${baseline.minimumReadings} readings for a measurement before a personal baseline can be created.`
              : 'A personal baseline appears once you have recorded enough readings.'
          }
        />
      ) : (
        <>
          {unusual.length > 0 && (
            <Notice tone="warning" title="Different from your usual pattern">
              {baseline.disclaimer}
            </Notice>
          )}

          <div className="baseline-grid">
            {established.map((metric) => {
              const Icon = METRIC_ICONS[metric.metric] || Gauge;
              const isUnusual = metric.status === 'unusual';
              return (
                <article className={`baseline-card ${isUnusual ? 'baseline-card-unusual' : ''}`} key={metric.metric}>
                  <div className="baseline-card-head">
                    <span className="baseline-card-icon"><Icon size={16} /></span>
                    <div>
                      <strong>{metric.label}</strong>
                      <small>{metric.baseline.sampleCount} readings · {metric.baseline.spanDays} days</small>
                    </div>
                    <Badge tone={STATUS_TONE[metric.status] || 'neutral'}>
                      {isUnusual ? 'Unusual for you' : 'Within your range'}
                    </Badge>
                  </div>

                  <dl className="baseline-facts">
                    <div>
                      <dt>Your baseline</dt>
                      <dd>{formatWithUnit(metric.baseline.median, metric.unit)}</dd>
                    </div>
                    <div>
                      <dt>Your usual range</dt>
                      <dd>{formatRange(metric.baseline.usualLow, metric.baseline.usualHigh, metric.unit)}</dd>
                    </div>
                    <div>
                      <dt>Latest reading</dt>
                      <dd>
                        {formatWithUnit(metric.latest.value, metric.unit)}
                        <small>{formatDateTime(metric.latest.recordedAt)}</small>
                      </dd>
                    </div>
                    <div>
                      <dt>Recent trend</dt>
                      <dd className="baseline-trend">{metric.recentTrend.direction}</dd>
                    </div>
                  </dl>

                  <p className="baseline-explanation">{metric.message}</p>

                  <p className="subtle-meta baseline-reference">
                    Your personal range is based on your own readings. The standard application reference range is{' '}
                    {metric.applicationReferenceRange} — a different comparison, not a diagnosis.
                  </p>
                </article>
              );
            })}
          </div>

          <p className="subtle-meta baseline-method">{baseline.method}</p>
          <p className="form-disclaimer">{baseline.disclaimer}</p>
        </>
      )}
    </Panel>
  );
}
