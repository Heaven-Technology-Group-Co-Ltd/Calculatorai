import { GET as formulas } from "@/app/api/analytics/formulas/route";
import { GET as stats } from "@/app/api/stats/route";
import { POST as report } from "@/app/api/analytics/report/route";
import { GET as finance } from "@/app/api/finance/revenue/route";
import { NextRequest } from "./next.mjs";
import { login } from "./auth.mjs";
import { scope } from "./clock.mjs";

const routes = {formulas, stats, report, finance};

function channel(socket) {
  const replies = new Map();
  let sequence = 0;
  socket.addEventListener("message", event => {
    const reply = JSON.parse(event.data);
    replies.get(reply.id)?.(reply);
    replies.delete(reply.id);
  });
  return async (url, options) => {
    const id = ++sequence;
    const pending = new Promise(resolve => replies.set(id,resolve));
    socket.send(JSON.stringify({id,url,method:options.method,body:options.body}));
    const reply = await pending;
    return new Response(reply.text,{status:reply.status,headers:reply.headers});
  };
}

async function execute(socket, route, invalid) {
  const {instance, cookie} = await login();
  const options = route === "report" ? {method:"POST", body:"{}"} : {};
  const request = new NextRequest("https://qa.invalid/api/" + route + "?days=30", {
    ...options, headers:{cookie:invalid ? cookie+"x" : cookie,"cf-connecting-ip":"192.0.2.42","content-type":"application/json"},
  });
  const query = channel(socket);
  const started = Date.now();
  const reply = await scope.run({instance,query}, () => routes[route](request));
  const document = await reply.json();
  socket.send(JSON.stringify({done:true, status:reply.status, document, ms:Date.now()-started}));
  socket.close(1000);
}

const worker = {
  fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname.slice(1);
    if (!env.CONTROL || request.headers.get("Authorization") !== "Bearer " + env.CONTROL)
      return new Response(null,{status:404});
    if (!Object.hasOwn(routes,route) || request.headers.get("Upgrade") !== "websocket")
      return new Response(null,{status:400});
    const [client,server] = Object.values(new WebSocketPair());
    server.accept();
    execute(server,route,url.searchParams.has("invalid")).catch(failure => {
      server.close(1011,failure.name);
    });
    return new Response(null,{status:101, webSocket:client});
  },
};
export default worker;
