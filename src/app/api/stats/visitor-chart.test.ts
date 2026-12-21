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
    expect(chart[0]).toMatchObject({day:"Sat",date:start.toISOString().slice(0,10),pageViews:5});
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
