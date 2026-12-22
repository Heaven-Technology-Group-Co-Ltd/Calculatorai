import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const { Pool } = createRequire(resolve(".wrangler/p52/package.json"))("pg");
const tables = new Set(["page_views","users","formula_usage","payments","refunds"]);
const fields = new Set(["id","created_at","last_active_at","country","user_agent","name","formula_id",
  "session_id","currency","amount_cents","status"]);
const procedures = {
  p52_weekly_counts:["p_start","p_previous","p_cutoff"],
  p52_finance:["p_since"],
  p52_payment_months:["p_since"],
  p52_dashboard_counts:["p_users_since","p_views_since","p_previous_since","p_active_since"],
};
function column(name) {
  assert.ok(fields.has(name), name);
  return name;
}

function filter(name, expression, params) {
  const key = column(name);
  if (expression === "not.is.null") return key + " is not null";
  const [op,...parts] = expression.split(".");
  const value = parts.join(".");
  if (op === "in") {
    assert.equal(value,"(succeeded,partially_refunded,refunded)");
    return key + " in ('succeeded','partially_refunded','refunded')";
  }
  const operator = new Map([["gt",">"],["lt","<"],["gte",">="],["eq","="]]).get(op);
  assert.ok(operator);
  return key + operator + "$" + params.push(value);
}

function orderBy(order) {
  if (!order) return "";
  const [name,direction] = order.split(".");
  assert.ok(["asc","desc"].includes(direction));
  return " order by " + column(name) + " " + direction;
}

function readQuery(table, search, head) {
  assert.ok(tables.has(table));
  const columns = head ? "count(*)::int as total" : search.get("select").split(",").map(column).join(",");
  const params = [];
  const conditions = [...search].filter(([key])=>!["select","order","limit","offset"].includes(key))
    .map(([key,value])=>filter(key,value,params));
  const where = conditions.length ? " where "+conditions.join(" and ") : "";
  const limit = search.has("limit") ? " limit $"+params.push(search.get("limit")) : "";
  const offset = search.has("offset") ? " offset $"+params.push(search.get("offset")) : "";
  return ["select "+columns+" from public."+table+where+orderBy(search.get("order"))+limit+offset,params];
}

function encode(rows, probe, headers = {}) {
  const json = JSON.stringify(rows);
  probe.bytes += Buffer.byteLength(json);
  return new Response(json, {headers:{"content-type":"application/json", ...headers}});
}

async function query(pool,url,options,probe) {
  const name = url.pathname.split("/").at(-1);
  if (url.pathname.startsWith("/rest/v1/rpc/")) {
    assert.ok(Object.hasOwn(procedures,name));
    const args = JSON.parse(options.body);
    const keys = procedures[name];
    assert.deepEqual(Object.keys(args).sort(),[...keys].sort());
    const placeholders = keys.map((_,index)=>"$"+(index+1)).join(",");
    const {rows} = await pool.query("select public."+name+"("+placeholders+") as summary",keys.map(key=>args[key]));
    return encode(rows[0].summary, probe);
  }
  const head = options.method==="HEAD";
  const {rows} = await pool.query(...readQuery(name,url.searchParams,head));
  if (head) return new Response(null,{headers:{"content-range":"*/"+rows[0].total}});
  if (name !== "payments") return encode(rows,probe);
  const filters = new URLSearchParams(url.searchParams);
  for (const key of ["order","offset","limit"]) filters.delete(key);
  const totals = await pool.query(...readQuery(name,filters,true));
  return encode(rows,probe,{"content-range":"0-"+(rows.length-1)+"/"+totals.rows[0].total});
}

export function openDatabase() {
  const password = process.env.P52_LOCAL_PASSWORD;
  assert.match(password??"",/^[a-f0-9]{64}$/);
  return new Pool({host:"127.0.0.1",port:55452,user:"service_role",database:"postgres",
    password,max:8,options:"-c timezone=UTC",ssl:false});
}

export function transport(pool, probe) {
  return async (target,options={})=>{
    const url = new URL(target);
    if(url.origin==="https://discord.com") {
      assert.deepEqual(probe.events,["audit"]);
      probe.events.push("delivery");
      probe.message=JSON.parse(options.body);
      return Response.json({});
    }
    assert.equal(url.origin,"https://db.invalid");
    if(url.pathname.endsWith("/discord_webhooks")) return Response.json({url:"https://discord.com/api/webhooks/123/fixture"});
    if(url.pathname.endsWith("/admin_audit_log")) {
      probe.events.push("audit");
      return Response.json({id:1});
    }
    probe.calls++;
    try {
      return await query(pool,url,options,probe);
    } catch(failure) {
      probe.failure=failure;
      throw failure;
    }
  };
}
