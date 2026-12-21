import { createClient } from "@supabase/supabase-js";
import { scope } from "./clock.mjs";
const client = createClient("https://db.invalid","fixture",{
  auth:{ persistSession:false, autoRefreshToken:false },
  global:{ fetch:(url, options) => scope.getStore().query(String(url), options) },
});
export const getSupabaseAdmin = () => client;
