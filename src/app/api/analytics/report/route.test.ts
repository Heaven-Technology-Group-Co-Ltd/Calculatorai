import { vi, test, expect, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { readdirSync, existsSync } from 'node:fs';
import { connect } from 'node:net';

const mock = vi.hoisted(() => ({ gate: vi.fn(), db: vi.fn() }));
vi.mock('@/lib/admin/admin-gate', () => ({ checkAdminGate: mock.gate }));
vi.mock('@/lib/supabase-client', () => ({ getSupabaseAdmin: mock.db }));
vi.mock('@/lib/auth', () => { throw new Error('Unexpected auth import'); });
vi.mock('better-auth', () => { throw new Error('Unexpected Better Auth import'); });

const good = 'https://discord.com/api/webhooks/fixture/not-a-real-token';
const week = '2026-12-20T12:00:00.000Z', earlier = '2026-12-13T12:00:00.000Z';
const now = '2026-12-27T12:00:00.000Z', five = '2026-12-27T11:55:00.000Z';
const counts = { count: 'exact', head: true };
const desc = { ascending: false };
type Sig = readonly unknown[];
type Step = { id: string; sig: Sig; reply?: unknown; reject?: boolean | string };
const sig = (...parts: unknown[]): Sig => parts;
const lookup = (url: string | null = good): Step => ({ id: 'L', sig: sig('discord_webhooks',['select','url'],['eq','status','active'],['eq','event_type','analytics'],['limit',1],['single']),reply:{data:url ? {url} : null} });
const byId = (url: string | null): Step => ({id:'ID',sig:sig('discord_webhooks',['select','url'],['eq','id',1],['single']),reply:{data:url?{url}:null}});
const report = (anchor = now): Step[] => {
  const at=(n:number)=>new Date(+new Date(anchor)-n).toISOString();
  return [
    {id:'Q1', sig:sig('users',['select','*',counts],['gte','created_at',at(604800000)]),reply:{count:2}},
    {id:'Q2', sig:sig('users',['select','*',counts]),reply:{count:20}},
    {id:'Q3', sig:sig('page_views',['select','session_id'],['gte','created_at',at(300000)],['order','created_at',desc],['limit',10000]),reply:{data:[{session_id:'A'},{session_id:'A'},{session_id:null},{}, {session_id:'B'}]}},
    {id:'Q4', sig:sig('formula_usage',['select','formula_id'],['gte','created_at',at(604800000)],['order','created_at',desc],['limit',10000]),reply:{data:[{formula_id:'circle'},{formula_id:'square'},{formula_id:'circle'}]}},
    {id:'Q5', sig:sig('page_views',['select','*',counts],['gte','created_at',at(604800000)]),reply:{count:120}},
    {id:'Q6', sig:sig('page_views',['select','*',counts],['gte','created_at',at(1209600000)],['lt','created_at',at(604800000)]),reply:{count:100}},
    {id:'Q7', sig:sig('page_views',['select','country'],['gte','created_at',at(604800000)],['not','country','is',null],['order','created_at',desc],['limit',10000]),reply:{data:[{country:'TH'},{country:'US'},{country:'TH'}]}},
  ];
};
const range = 'Dec 28-Jan 3, 2027';
const audit = (r=range,reply:unknown={data:{id:71}}):Step=>({id:'A+',sig:sig('admin_audit_log',['insert',{admin_user_id:'fixture-admin',action:'weekly_report_sent',target_type:null,target_id:null,metadata:{range:r}}],['select','id'],['single']),reply});
const compensate = (reply:unknown={error:null}):Step=>({id:'A-',sig:sig('admin_audit_log',['delete'],['eq','id',71]),reply});
const defaultFields = ['+2 new · 20 total · 4 online','circle (2 uses)','120 (+20% WoW)',':flag_th: TH (67%)'];
const assertPayload = (actual:unknown, fields=defaultFields, r=range, t=now) => expect(actual).toEqual({
  username:'Analytics Reporter',embeds:[{title:'📊 Weekly Analytics Report — '+r,color:0x3498db,
    fields:['👥 Users','📐 Top Formula','📈 Page Views','🌍 Top Country'].map((name,i)=>({name,value:fields[i],inline:true})),
    footer:{text:'No PII included — aggregated statistics only'},timestamp:t}]
});
const candidate=process.env.OPT02B_MODE==="candidate";
let split=false, held=0, reverse=false, unhandled:unknown[]=[], errors:string[]=[], observed:unknown;
const onUnhandled=(error:unknown)=>{ unhandled.push(error); };
let queue:Step[], trace:string[], active:number, peak:number, pending:(()=>void)[], problems:Error[], deliveries:unknown[], webhookStatus:number, route:typeof import('./route');
function match(actual:Sig,step?:Step) {
  if(!step || JSON.stringify(actual)!==JSON.stringify(step.sig)) throw new Error('Unexpected query: '+JSON.stringify(actual));
}
function assertDrained() { expect(queue).toEqual([]); expect(pending).toEqual([]); expect(active).toBe(0); expect(problems).toEqual([]); }
function assertSerial() { expect(peak).toBeLessThanOrEqual(1); }
async function pump(p:Promise<Response>) {
  let result:Response|undefined, fail:unknown, done=false;
  void p.then(x=>{result=x;done=true},e=>{fail=e;done=true});
  for(let tick=0;tick<65&&!done;tick++) {
    await new Promise<void>(r=>setImmediate(r));
    const wave=pending.splice(0);
    const ordered=reverse ? wave.reverse() : wave;
    if (split && ordered.length === 2) {
      ordered[0]();
      await new Promise<void>(r=>setImmediate(r));
      expect(done).toBe(false);
      expect(pending).toEqual([]);
      held++;
      ordered[1]();
    } else {
      for (const settle of ordered) settle();
    }
  }
  if(fail) throw fail;
  if(!done || !result) throw new Error('Route did not settle');
  return result;
}
const request = (body:unknown) => new NextRequest('http://fixture.invalid/api/analytics/report',{method:'POST',body:JSON.stringify(body)});
async function run(steps:Step[], body:unknown={}) { queue.push(...steps); const r=await pump(route.POST(request(body))); observed={status:r.status,body:await r.clone().json()}; return r; }
function stages() { return trace.filter(s=>s.startsWith('start:')).map(s=>s.slice(6)); }
function guardUrl(url:unknown) { if (url!==good) throw new Error('Unexpected delivery URL'); }
function verifyOverlay() {
  expect(existsSync('/home/agent')).toBe(false);
  expect(existsSync('/workspace')).toBe(false);
  expect(existsSync('/run')).toBe(false);
  expect(process.env.NODE_OPTIONS).toBeUndefined();
  expect(process.env.HTTPS_PROXY).toBeUndefined();
  expect(readdirSync('.').filter(x=>x.startsWith('.env'))).toEqual([]);
  expect(Object.keys(process.env).sort()).toEqual(expect.arrayContaining(['OPT02B_MODE','TZ']));
  for (const name of Object.keys(process.env)) expect(name).toMatch(/^(OPT02B_MODE|TZ|LANG|HOME|PATH|PWD|NODE_ENV|VITEST.*|TEST|LOCAL|NO_COLOR|FORCE_COLOR|FORCE_TTY|BASE_URL|DEV|MODE|PROD|SSR)$/);
  expect(process.env.HOME).toBe('/tmp/home');
}
test('pre-flight: no inherited config and kernel denies sockets',async()=>{
  verifyOverlay();
  await expect(new Promise<string>((resolve,reject)=>{
    const socket=connect({host:'192.0.2.1', port:443});
    socket.once('connect',()=>{socket.destroy();reject(new Error('Unexpected egress'))});
    socket.once('error',(e:NodeJS.ErrnoException)=>resolve(e.code??'missing'));
    socket.setTimeout(500,()=>{socket.destroy(); reject(new Error('Expected immediate network denial'));});
  })).resolves.toBe('EPERM');
});
beforeEach(async ctx=>{
  verifyOverlay();
  process.on("unhandledRejection",onUnhandled); split=false; held=0; reverse=false; unhandled=[]; errors=[]; observed=undefined; queue=[];trace=[];active=0;peak=0;pending=[];problems=[];deliveries=[];webhookStatus=204;
  vi.useFakeTimers({toFake:['Date']}); vi.setSystemTime(new Date(now));
  vi.spyOn(console,'error').mockImplementation((...args)=>{ for(const arg of args) if(arg instanceof Error) errors.push(arg.message); });
  mock.gate.mockReset().mockResolvedValue({ok:true,user:{id:'fixture-admin'}});
  mock.db.mockReset().mockReturnValue({from(table:string){
    const operations:unknown[]=[table]; let executed=false;
    const builder:Record<string,unknown>={};
    for(const method of ['select','eq','gte','lt','order','limit','not','single','insert','delete'])
      builder[method]=(...args:unknown[])=>{operations.push([method,...args]);return builder};
    builder.then=(ok:(v:unknown)=>unknown, no:(v:unknown)=>unknown)=>{
      const step=queue.shift();
      try {if(executed) throw new Error('Duplicate execution'); executed=true; match(operations,step); }
      catch(e) {problems.push(e as Error);no(e);return;}
      if (!step) return;
      trace.push('start:'+step.id); if(step.id.startsWith('Q')) peak=Math.max(peak,++active);
      pending.push(()=>{trace.push('settle:'+step.id);if(step.id.startsWith('Q')) active--;
        if(step.reject) no(new Error(typeof step.reject==='string'?step.reject:'Synthetic rejection')); else ok(step.reply);});
    };
    return builder;
  }});
  vi.stubGlobal('fetch',vi.fn(async (url:unknown,init:{method:string;headers:unknown;body:string})=>{
    try {guardUrl(url);expect(init.method).toBe('POST');expect(init.headers).toEqual({'Content-Type':'application/json'});}
    catch(e){problems.push(e as Error);throw e;}
    trace.push('delivery'); deliveries.push(JSON.parse(init.body));
    return new Response(null,{status:webhookStatus});
  }));
  if(!ctx.task.name.startsWith('pre-flight') && !ctx.task.name.startsWith('control')) route=await import('./route');
});
afterEach(async ctx=>{
  await new Promise<void>(resolve=>setImmediate(resolve));
  process.off('unhandledRejection',onUnhandled);
  vi.unstubAllGlobals();vi.restoreAllMocks();vi.useRealTimers();
  console.log('case_trace='+JSON.stringify({name:ctx.task.name,trace,peak,held,pending:pending.length,unhandled:unhandled.length,remaining:queue.map(x=>x.id),observed,deliveries,errors}));
  expect(unhandled).toEqual([]);
});
test.each([false,true])('normal exact response/payload all signatures and audit, reverse=%s', async flipped=>{
  reverse=flipped;
  const response=await run([lookup(),...report(),audit()]);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({success:true,data:{sent:true,range}});
  assertPayload(deliveries[0]);expect(deliveries).toHaveLength(1);
  expect(stages()).toEqual(['L','Q1','Q2','Q3','Q4','Q5','Q6','Q7','A+']);
  const waves=candidate?[['L'],['Q1','Q2'],['Q3','Q4'],['Q5','Q6'],['Q7'],['A+']]:stages().map(id=>[id]);
  expect(trace).toEqual([...waves.flatMap(ids=>[...ids.map(id=>'start:'+id),...(reverse?[...ids].reverse():ids).map(id=>'settle:'+id)]),'delivery']);
  expect(peak).toBe(candidate?2:1); assertDrained();
  expect(report()[0].sig[2]).toEqual(['gte','created_at',week]);expect(report()[5].sig[2]).toEqual(['gte','created_at',earlier]);expect(report()[2].sig[2]).toEqual(['gte','created_at',five]);
  console.log('baseline_trace='+JSON.stringify({trace,peak,pending:pending.length,counts:{reports:7,audit:1,deliveries:1}}));
});
test.each([401,403])('gate denial %s prevents all side effects',async status=>{
  mock.gate.mockResolvedValue({ok:false,failure:{status,message:'fixture denied'}});
  expect((await run([])).status).toBe(status);expect(trace).toEqual([]);expect(mock.db).not.toHaveBeenCalled();assertDrained();
});
test.each([{webhook_id:-1},{webhook_id:'1'},{unknown:true}])('invalid schema %j',async body=>{expect((await run([],body)).status).toBe(422);expect(trace).toEqual([]);assertDrained()});
test('explicit ID skips fallback',async()=>{expect((await run([byId(good),...report(),audit()],{webhook_id:1})).status).toBe(200);assertPayload(deliveries[0]);assertDrained()});
test('unresolved explicit ID falls back',async()=>{expect((await run([byId(null),lookup(),...report(),audit()],{webhook_id:1})).status).toBe(200);expect(stages().slice(0,2)).toEqual(['ID','L']);assertDrained()});
test.each([null,'https://example.invalid/nope','http://discord.com/api/webhooks/fixture'])('absent/invalid webhook %s',async url=>{expect((await run([lookup(url)])).status).toBe(400);expect(trace).toEqual(['start:L','settle:L']);assertDrained()});
test('empty report',async()=>{
  const steps=report().map(s=>({...s,reply:{data:[],count:0}}));
  expect((await run([lookup(),...steps,audit()])).status).toBe(200);
  assertPayload(deliveries[0],['+0 new · 0 total · 0 online','N/A','0 (+0% WoW)','N/A']); assertDrained();
});
test.each([[0,'120 (+0% WoW)'],[100,'120 (+20% WoW)'],[150,'120 (-20% WoW)']])('WoW previous count %s', async(prev,expected)=>{
  const s=report();s[5].reply={count:prev}; expect((await run([lookup(),...s,audit()])).status).toBe(200);
  assertPayload(deliveries[0],[defaultFields[0],defaultFields[1],expected,defaultFields[3]]); assertDrained();
});
test.each([10000,10001])('ties and limit at %s fixture rows (database limit simulated)',async size=>{
  const s=report();s[3].reply={data:Array.from({length:size},(_,i)=>({formula_id:i%2?'other':'first'})).slice(0,10000)};
  s[6].reply={data:[{country:'NZ'},{country:'TH'}]};
  expect((await run([lookup(),...s,audit()])).status).toBe(200);
  assertPayload(deliveries[0],[defaultFields[0],'first (5000 uses)',defaultFields[2],':flag_nz: NZ (50%)']);assertDrained();
});
test.each([
  ['2026-12-27T23:59:59.999Z','Dec 28-Jan 3, 2027'],
  ['2026-12-28T00:00:00.000Z','Dec 28-Jan 3, 2027'],
  ['2027-01-04T00:00:00.001Z','Jan 4-Jan 10, 2027'],
])('rolling filters and displayed label separately at %s',async (t,r)=>{
  vi.setSystemTime(new Date(t));expect((await run([lookup(),...report(t),audit(r)])).status).toBe(200);
  assertPayload(deliveries[0],defaultFields,r,t);assertDrained();
});
test.each([0,1,2,3,4,5,6])('KNOWN DEFECT: resolved Supabase error Q%s permits delivery',async i=>{
  const s=report(); s[i].reply={data:null,count:null,error:{message:'fixture error'}};
  expect((await run([lookup(),...s,audit()])).status).toBe(200); expect(deliveries).toHaveLength(1);
  if(i===4) assertPayload(deliveries[0],[defaultFields[0],defaultFields[1],'0 (-100% WoW)',defaultFields[3]]);
  assertDrained();
});
const failures=[
  ...[0,1,2,3,4,5,6].map(i=>[i]),
  [0,1],[2,3],[4,5],
].flatMap(indices=>[false,true].map(flipped=>({indices,flipped})));
test.each(failures)('full queue rejected $indices reversed=$flipped',async ({indices,flipped})=>{
  reverse=flipped; split=candidate;
  const steps=report();
  for(const i of indices) steps[i].reject='Synthetic rejection '+steps[i].id;
  const r=await run([lookup(),...steps,audit()]);
  expect(r.status).toBe(500);
  expect(deliveries).toEqual([]);
  const first=indices[0];
  const end=candidate?Math.min(6,first|1):first;
  expect(held).toBe(candidate?Math.min(3,Math.floor(first/2)+1):0);
  const started=['L',...steps.slice(0,end+1).map(x=>x.id)];
  expect(stages()).toEqual(started);
  expect(trace.filter(x=>x.startsWith('settle:')).sort()).toEqual(started.map(id=>'settle:'+id).sort());
  expect(errors).toContain(String(steps[first].reject));
  for(const i of indices.slice(1)) expect(errors).not.toContain(String(steps[i].reject));
  expect(queue.map(x=>x.id)).toEqual([...steps.slice(end+1).map(x=>x.id),'A+']);
  expect(active).toBe(0);expect(pending).toEqual([]);expect(problems).toEqual([]);
});
test('audit insert rejection never delivers',async()=>{
  expect((await run([lookup(),...report(),{...audit(),reject:true}])).status).toBe(500);
  expect(stages().at(-1)).toBe('A+');expect(deliveries).toEqual([]);assertDrained();
});
test.each([{error:{message:'fixture error'}},{data:null}])('audit insert failed: %j',async a=>{
  expect((await run([lookup(),...report(),audit(range,a)])).status).toBe(500);expect(deliveries).toEqual([]);assertDrained();
});
test.each(['ok','resolved-error','rejected'])('delivery rejection and compensation: %s',async mode=>{
  webhookStatus=503;
  const cp=compensate(mode==='resolved-error'?{error:{message:'x'}}:undefined);cp.reject=mode==='rejected';
  expect((await run([lookup(),...report(),audit(),cp])).status).toBe(500);
  expect(trace.slice(-3)).toEqual(['delivery','start:A-','settle:A-']);
  expect(deliveries).toHaveLength(1);assertDrained();
});
test('control: invalid URL fails closed',()=>expect(()=>guardUrl('https://example.invalid/')).toThrow());
test('control: unknown query is rejected',()=>expect(()=>match(sig('unknown'),lookup())).toThrow());
test('control: duplicate query is rejected',()=>expect(()=>match(lookup().sig,undefined)).toThrow());
test('control: missing query fails drain',()=>{queue.push(lookup());expect(assertDrained).toThrow()});
test('control: unexpected concurrency is caught',()=>{peak=2;expect(assertSerial).toThrow()});
test('control: changed embed is caught',()=>expect(()=>assertPayload({username:'wrong'})).toThrow());
test('control: pending promise is caught',()=>{pending.push(()=>{});expect(assertDrained).toThrow()});
