import { GET as formulas } from "@/app/api/analytics/formulas/route";
import { GET as stats } from "@/app/api/stats/route";
import { POST as report } from "@/app/api/analytics/report/route";
import { GET as finance } from "@/app/api/finance/revenue/route";
import { NextRequest } from "../../p54/fixtures/next.mjs";
import { login } from "../../p54/fixtures/auth.mjs";
import { scope } from "../../p54/fixtures/clock.mjs";

export const routes = { formulas, stats, finance, report };

export async function invoke(route, query, invalid = false) {
  const {instance, cookie} = await login();
  const options = route === "report" ? {method:"POST",body:"{}"} : {};
  const request = new NextRequest("https://qa.invalid/api/"+route+"?days=30",{
    ...options,headers:{cookie:invalid?cookie+"x":cookie,"content-type":"application/json"},
  });
  const reply = await scope.run({instance,query},()=>routes[route](request));
  return {status:reply.status,document:await reply.json()};
}

export function key(url,options) {
  return JSON.stringify([options.method,url,options.body??null]);
}
