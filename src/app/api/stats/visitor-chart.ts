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
  return { from: day.toISOString(), until: end.toISOString(), label: weekdays[day.getDay()] };
}

export function visitorChartFor(views: readonly Visit[], start: Date) {
  const days = Array.from({ length: 7 }, (_, offset) => dayWindow(start, offset));
  return days.map(({ from, until, label }) => {
    const sessions = new Set<string>();
    let anonymous = 0;
    let pageViews = 0;
    for (const view of views) {
      if (view.created_at < from || view.created_at >= until) continue;
      pageViews++;
      if (view.session_id) sessions.add(view.session_id);
      else anonymous++;
    }
    return { day: label, date: from.slice(0, 10), visitors: sessions.size + anonymous, pageViews, views: pageViews };
  });
}
