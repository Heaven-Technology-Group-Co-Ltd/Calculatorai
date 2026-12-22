import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const root = resolve(".wrangler/p52");
const { Client } = createRequire(join(root,"package.json"))("pg");
const bin = process.env.P52_PGBIN ?? "C:/Program Files/PostgreSQL/17/bin";
const cluster = mkdtempSync(join(root,"cluster-"));
const password = randomBytes(32).toString("hex");
const port = 55452;
const admin = process.argv.includes("--admin");
const integrated = process.argv.includes("--integrated");
const scripts = admin ? "scripts/p53" : "scripts/p52";
const migration = admin ? "016_admin_state" : "015_reporting_rpc";

function run(program,args,options={}) {
  const child = spawnSync(program,args,{windowsHide:true,encoding:"utf8",...options});
  if(child.error) throw child.error;
  if(child.status!==0) throw new Error(child.stderr || "Command failed: " + program);
  return child.stdout;
}

async function prepare() {
  const client = new Client({host:"127.0.0.1",port,user:"p52",password,database:"postgres"});
  await client.connect();
  try {
    const location = await client.query("SHOW data_directory");
    assert.equal(resolve(location.rows[0].data_directory),cluster);
    const migrations = admin ? [migration] : [migration, "017_weekly_counts"];
    const setup = [
      scripts + "/tests/schema.sql",
      ...migrations.map(name => "supabase/migrations/" + name + ".sql"),
      "supabase/migrations/018_rpc_visibility.sql",
      scripts + "/tests/assertions.sql",
    ];
    for (const sql of setup) {
      await client.query(readFileSync(sql,"utf8"));
    }
    await client.query("ALTER ROLE service_role LOGIN PASSWORD '" + randomServicePassword + "'");
    if (integrated) {
      const { prepareIntegrated } = await import("../../p54/fixtures/database.mjs");
      await prepareIntegrated(client);
    }
  } finally {
    await client.end();
  }
}

function baseline() {
  if (admin) {
    const source = "f7ae16c2b1f7696be9f7d8672846cc6834c48e8e:src/lib/admin/admin-gate.ts";
    writeFileSync(join(root,"before-admin.ts"), run("git",["show", source]));
    return;
  }
  const revision = "2cd541d1b2b893fad88f9a9eab4d2bed1a9c9291";
  mkdirSync(join(root,"baseline"),{recursive:true});
  for (const file of ["stats/route","stats/percentages","analytics/report/route","finance/revenue/route"]) {
    const destination = join(root,"baseline",file+".ts");
    mkdirSync(resolve(destination,".."),{recursive:true});
    writeFileSync(destination,run("git",["show",revision+":src/app/api/"+file+".ts"]));
  }
}

const randomServicePassword = randomBytes(32).toString("hex");
if (!integrated) baseline();
const pwFile = cluster+".pw";
writeFileSync(pwFile,password+"\n",{flag:"wx",mode:0o600});
try {
  run(join(bin,"initdb"),["-D",cluster,"-U","p52","-A","scram-sha-256","--pwfile="+pwFile,"--no-sync","-E","UTF8","--locale=C"]);
} finally {
  unlinkSync(pwFile);
}
const ctl = join(bin,"pg_ctl");
run(ctl,["-D",cluster,"-l",join(cluster,"server.log"),"-o","-h 127.0.0.1 -p "+port+" -c shared_buffers=32MB -c jit=off","-w","start"],{stdio:"ignore"});
try {
  await prepare();
  const args = integrated && process.argv.includes("--capture-p55") ? ["scripts/p55/fixtures/capture.mjs"] :
    integrated ? ["scripts/p54/measure.mjs"] :
    ["node_modules/vitest/vitest.mjs","run","--config",scripts+"/vitest.config.mjs"];
  if (integrated && process.argv.includes("--report-only")) args.push("--report-only");
  run(process.execPath,args,{
    stdio:"inherit",env:{...process.env,TZ:"UTC",P52_LOCAL_PASSWORD:randomServicePassword,P53_BENCH:admin?"1":"0"},
  });
} finally {
  run(ctl,["-D",cluster,"-m","fast","-w","stop"]);
}
