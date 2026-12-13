function parseLocalDateInput(dateInput) {
  if (!dateInput) return null;
  if (typeof dateInput === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput.trim());
    if (match) {
      const y = Number(match[1]);
      const mo = Number(match[2]) - 1;
      const d = Number(match[3]);
      // Parse YYYY-MM-DD in local time rather than JS's default UTC midnight
      // so negative-UTC timezones don't shift dates backward by one day.
      const local = new Date(y, mo, d, 12, 0, 0, 0);
      if (local.getFullYear() !== y || local.getMonth() !== mo || local.getDate() !== d) {
        return null;
      }
      return local;
    }
  }
  const date = new Date(dateInput);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function dayKey(dateInput) {
  const date = parseLocalDateInput(dateInput);
  if (!date) return null;

  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function dateDistanceDays(a, b) {
  const da = parseLocalDateInput(a);
  const db = parseLocalDateInput(b);
  if (!da || !db) return NaN;

  const utcA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const utcB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());

  return Math.round((utcB - utcA) / (1000 * 60 * 60 * 24));
}

export function groupByDate(transactions) {
  const groups = {};
  const rows = Array.isArray(transactions) ? transactions : [];
  for (const t of rows) {
    if (!t || typeof t !== 'object') continue;
    const val = t.date || t.created_at;
    if (!val) continue;

    const key = dayKey(val);

    if (!key) continue;
    if (!groups[key]) groups[key] = [];
    groups[key].push(t);
  }
  return Object.entries(groups).sort(([a],[b]) => b.localeCompare(a));
}
