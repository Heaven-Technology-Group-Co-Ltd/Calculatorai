import { invoke, key, routes } from "./handlers.mjs";
import recordings from "../../../.wrangler/p55/replay.json";
import process from "node:process";

function memory() {
  try {
    const { heapUsed, rss } = process.memoryUsage();
    return {heapUsed:heapUsed || null,rss:rss || null};
  } catch (failure) {
    return { unavailable:failure.name };
  }
}

function replay(probe, demoted) {
  return async (url, options)=>{
    const saved = recordings[key(url,options)];
    if (!saved) {
      probe.unknown++;
      throw new Error("Unrecorded request");
    }
    probe.calls++;
    if (demoted && url.endsWith("/p53_admin_state")) {
      return Response.json({...JSON.parse(saved.text), is_admin:false});
    }
    return new Response(saved.text, saved);
  };
}

const worker = {
  async fetch(request,env) {
    if (!env.CONTROL || request.headers.get("Authorization") !== "Bearer "+env.CONTROL)
      return new Response(null,{status:404});
    const url = new URL(request.url);
    const route = url.pathname.slice(1);
    if (!Object.hasOwn(routes,route)) return new Response(null,{status:404});
    const probe = {calls:0,unknown:0};
    const before = memory();
    const reading = await invoke(route,replay(probe,url.searchParams.has("demoted")),url.searchParams.has("invalid"));
    return Response.json({...reading,probe,before,after:memory()},{headers:{"cache-control":"no-store"}});
  },
};
export default worker;
