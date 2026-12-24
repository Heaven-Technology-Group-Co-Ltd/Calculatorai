import { betterAuth } from "better-auth/minimal";
import { customSession } from "better-auth/plugins";
import { serializeSignedCookie } from "qa-call";
import { customSessionPayload } from "@/lib/auth-config";
import { scope } from "./clock.mjs";

const userId = "a135d926-af61-42c7-bb4b-ae34c9ec5058";
export async function login() {
  const { memoryAdapter } = await import("better-auth/adapters/memory");
  const token = crypto.randomUUID();
  const secret = crypto.randomUUID() + crypto.randomUUID();
  const createdAt = new Date();
  const store = {
    user:[{id:userId, name:"QA", email:"profile@example.invalid", emailVerified:true, createdAt, updatedAt:createdAt}],
    session:[{id:crypto.randomUUID(), token, userId, createdAt, updatedAt:createdAt,
      expiresAt:new Date(Date.now()+3600000)}], account:[], verification:[],
  };
  const instance = betterAuth({
    baseURL:"https://qa.invalid", secret, database:memoryAdapter(store),
    advanced:{useSecureCookies:false, cookies:{session_token:{name:"qa-session"}}},
    session:{expiresIn:3600, updateAge:3600, cookieCache:{enabled:false}},
    plugins:[customSession(customSessionPayload)],
  });
  const cookie = await serializeSignedCookie("qa-session",token,secret);
  return {instance, cookie:cookie.split(";")[0]};
}

export const auth = {api:{getSession: options => scope.getStore().instance.api.getSession(options)}};
