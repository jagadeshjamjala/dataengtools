// Line icons (24px grid, stroke only) for moments and tools. Decorative: the text next to them carries the meaning.
const PATHS: Record<string, string> = {
  migrating: 'M4 7h13l-3-3M20 17H7l3 3',
  'numbers-wrong': 'M4 4h7v16H4zM13 4h7v16h-7zM6 9h3M15 13h3',
  failing: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  backfilling: 'M4 6h16v14H4zM4 10h16M9 3v5M15 3v5',
  understanding: 'M4 5h6v4H4zM14 15h6v4h-6zM7 9v4h10v2',
  inspecting: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M21 21l-5-5',
  'json-flattener': 'M8 4c-2 0-3 1-3 3v2c0 1-1 2-2 3c1 1 2 2 2 3v2c0 2 1 3 3 3M16 4c2 0 3 1 3 3v2c0 1 1 2 2 3c-1 1-2 2-2 3v2c0 2-1 3-3 3',
  'parquet-inspector': 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  'incident-update': 'M3 10v4h4l6 5V5L7 10zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  sharing: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  practising: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M10 8l6 4-6 4z',
  'daily-data-bug': 'M9 7a3 3 0 0 1 6 0M8 8h8v6a4 4 0 0 1-8 0zM12 10v8M4 11h4M16 11h4M5 17l3-1M19 17l-3-1',
  'broken-warehouse': 'M4 7c0-2 16-2 16 0v10c0 2-16 2-16 0zM4 7c0 2 16 2 16 0M4 12c0 2 16 2 16 0M12 9l-2 4h4l-2 4',
  learning: 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
  'migration-landmines': 'M4 7h13l-3-3M20 17H7l3 3',
  mismatch: 'M4 4h7v16H4zM13 4h7v16h-7zM6 9h3M15 13h3',
  'join-explosion': 'M9 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10M15 7a5 5 0 1 0 0 10a5 5 0 1 0 0-10',
  'error-translator': 'M12 3l10 18H2zM12 10v5M12 18h.01',
  'csv-autopsy': 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4',
  'data-masking': 'M3 9c4-3 14-3 18 0v2c0 5-4 8-9 8s-9-3-9-8zM7 12h3M14 12h3',
  'sql-edge-cases': 'M12 3l8 4v6c0 4-3.5 7-8 8-4.5-1-8-4-8-8V7zM9 12l2 2 4-4',
  'data-quality': 'M4 20V10M10 20V4M16 20v-7M3 20h18',
  'schema-drift': 'M4 4h7v7H4zM13 13h7v7h-7zM7.5 11v5.5H13',
  'backfill-planner': 'M4 6h16v14H4zM4 10h16M9 3v5M15 3v5',
  'sql-flow-diagram': 'M4 5h6v4H4zM14 15h6v4h-6zM7 9v4h10v2',
  skillspider: 'M12 3l8 5v8l-8 5-8-5V8zM12 3v18M4 8l16 8M20 8L4 16',
  'de-anatomy': 'M12 3l9 5-9 5-9-5zM3 13l9 5 9-5',
};

export default function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? PATHS.learning} />
    </svg>
  );
}
