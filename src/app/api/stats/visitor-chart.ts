interface Visit {
  created_at: string;
  session_id: string | null;
}

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayWindow(start: Date, offset: number) {
  const day = new Date(start);
  day.setDate(day.getDate() + offset);
  const end = new Date(day);
  end.setDate(end.getDate() + 1);
  const date = [day.getFullYear(), String(day.getMonth() + 1).padStart(2, "0"), String(day.getDate()).padStart(2, "0")].join("-");
  return { from: Date.parse(day.toISOString()), until: Date.parse(end.toISOString()), date, label: weekdays[day.getDay()] };
}

export function visitorChartFor(views: readonly Visit[], start: Date) {
  const days = Array.from({ length: 7 }, (_, offset) => dayWindow(start, offset));
  return days.map(({ from, until, date, label }) => {
    const sessions = new Set<string>();
    let anonymous = 0;
    let pageViews = 0;
    for (const view of views) {
      const timestamp = Date.parse(view.created_at);
      if (!Number.isFinite(timestamp) || timestamp < from || timestamp >= until) continue;
      pageViews++;
      if (view.session_id) sessions.add(view.session_id);
      else anonymous++;
    }
    return { day: label, date, visitors: sessions.size + anonymous, pageViews, views: pageViews };
  });
}
