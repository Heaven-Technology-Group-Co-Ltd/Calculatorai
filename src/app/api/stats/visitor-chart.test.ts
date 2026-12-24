import { describe, expect, it, vi } from "vitest";
import { visitorChartFor } from "./visitor-chart";

const start = new Date(2026,2,7);
function visit(offset: number, session_id: string | null) {
  const time = new Date(start);
  time.setDate(time.getDate()+offset);
  return {created_at:time.toISOString(),session_id};
}

describe("dashboard visitor chart",()=>{
  it("includes the left boundary, resets sessions daily and counts each anonymous visit",()=>{
    const views = [visit(1,"a"),visit(-1,"old"),visit(0,"a"),visit(0,"a"),visit(0,null),
      visit(0,""),visit(0,null),visit(6,"a"),visit(7,"outside")];
    const chart = visitorChartFor(views,start);
    expect(chart.map(day=>day.visitors)).toEqual([4,1,0,0,0,0,1]);
    expect(chart.map(day=>day.views)).toEqual([5,1,0,0,0,0,1]);
    expect(chart[0]).toMatchObject({day:"Sat",date:"2026-03-07",pageViews:5});
  });

  it("compares RFC3339 offsets by instant and labels the local calendar day",()=>{
    const withHostOffset = (date: Date) => {
      const offset = -date.getTimezoneOffset();
      const local = new Date(date.getTime() + offset * 60000).toISOString().slice(0, 19);
      const sign = offset >= 0 ? "+" : "-";
      const abs = Math.abs(offset);
      return local + sign + String(Math.floor(abs / 60)).padStart(2, "0") + ":" + String(abs % 60).padStart(2, "0");
    };
    const at = (dayOffset: number, hour: number) => {
      const time = new Date(start);
      time.setDate(time.getDate() + dayOffset);
      time.setHours(hour, 0, 0, 0);
      return withHostOffset(time);
    };
    const chart = visitorChartFor([
      { created_at: at(6, 18), session_id: "evening" },
      { created_at: at(6, 18), session_id: null },
      { created_at: at(6, 9), session_id: "morning" },
    ], start);
    expect(chart.map(day => day.pageViews)).toEqual([0, 0, 0, 0, 0, 0, 3]);
    expect(chart[6]).toMatchObject({ day: "Fri", date: "2026-03-13", visitors: 3, pageViews: 3 });
    expect(chart[0].date).toBe("2026-03-07");
  });

  it("formats only the 14 day boundaries at the 10,000-row cap",()=>{
    const views = Array.from({length:10000},(_,index)=>visit(index%7,String(index%31)));
    const serialize = vi.spyOn(Date.prototype,"toISOString");
    try {
      const chart = visitorChartFor(views,start);
      expect(serialize).toHaveBeenCalledTimes(14);
      expect(chart.reduce((sum,day)=>sum+day.views,0)).toBe(10000);
      expect(chart.every(day=>day.visitors===31)).toBe(true);
    } finally {
      serialize.mockRestore();
    }
  });
});
