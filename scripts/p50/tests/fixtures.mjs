export const id = "a135d926-af61-42c7-bb4b-ae34c9ec5058";
export const email = "profile@example.invalid";
const link = "https://discord.com/api/webhooks/123456789012345678/" + "x".repeat(68);
const credentials = { email, password: "Fixture12345!", token: "fixture" };
const origin = "https://profile.invalid";
export const inputs = {
  "admin/control":{action:"get_stats",scope:"users"},
  "auth/register": credentials, "auth/verify": credentials,
  "auth/forgot-password": {email}, "auth/reset-password": credentials,
  "finance/invoices": {amount_cents: 100},
  "finance/refunds": {invoice_id: 1, amount_cents: 100},
  "finance/subscriptions": {user_id: id, plan: "basic", amount_monthly: 100},
  "finance/subscriptions/[id]": {status: "active"},
  "history": {calcId:"test",calcTitle:"test",inputs:{},result:"1",unit:"kg"},
  "page-views": {path:"/"},
  "payments/create-checkout-session": {planId:"monthly",successUrl:origin+"/ok", cancelUrl:origin+"/back"},
  "settings": {key:"maintenance_mode",value:"false"},
  "settings/webhooks": {name:"test",url:link,event_type:"custom"},
  "settings/webhooks/[id]": {status:"active"},
  "users/[id]": {name:"tester"},
  "users/[id]/plan": {plan:"basic"},
  "users/[id]/message": {content:"fixture"},
};

export const session = {user:{id,email,name:"fixture"},session:{id,createdAt:"2026-01-01T00:00:00Z",token:"fixture"}};
export const stripe = {
  checkout:{sessions:{
    retrieve:async()=>({client_reference_id:id,metadata:{userId:id},payment_status:"paid"}),
    create:async()=>({id:"cs_test_fixture",url:origin})
  }},
  webhooks:{constructEventAsync:async()=>({id:"evt_fixture",type:"payment_intent.payment_failed",
    data:{object:{id:"pi_fixture",amount:100,metadata:{userId:id}}}})}
};

export const row = {id, email, revoked_at:"2020-01-01T00:00:00Z", plan:"free",is_admin:false, is_banned:false, status:"active",
  url:link, name:"fixture",expires_at:"2099-01-01T00:00:00Z",user_id:id};

export function snapshot() {
  const metric = {checks:1,incidents:0,avgLatencyMs:5,uptimePct:100};
  const services = ["supabase","smtp","stripe","nextjs"];
  const range = {...metric, services:Object.fromEntries(services.map(key=>[key,metric]))};
  return {observedAt:new Date().toISOString(),maintenanceMode:false,
    checks:Object.fromEntries(services.map(key=>[key,{status:"ok",latencyMs:5}])),
    stats:{"24h":range,"7d":range,"30d":range}};
}
