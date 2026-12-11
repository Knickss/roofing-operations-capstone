export function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
}: {
  active?: boolean;
  payload?: Array<{ value?: number; name?: string; color?: string }>;
  label?: string;
  valueFormatter: (value: number) => string;
}) {
  if (!active || !payload?.length) return null;

  const showNames = payload.length > 1;

  return (
    <div className="rounded-lg border border-line bg-popover px-3 py-2 shadow-md">
      <p className="mb-1 text-xs font-medium text-ink-muted">{label}</p>
      {payload.map((entry, index) => (
        <p
          key={entry.name ?? index}
          className="flex items-center gap-2 text-sm tabular-nums text-ink-strong"
        >
          {entry.color ? (
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: entry.color }}
            />
          ) : null}
          {showNames && entry.name ? (
            <span className="font-medium text-ink-muted">{entry.name}</span>
          ) : null}
          <span className="font-semibold">
            {valueFormatter(Number(entry.value ?? 0))}
          </span>
        </p>
      ))}
    </div>
  );
}
