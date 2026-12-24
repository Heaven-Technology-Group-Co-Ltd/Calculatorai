import type { NextRequest } from "next/server";
import { withAdmin } from "@/lib/admin/with-admin";
import { successResponse } from "@/lib/api-response";
import { trafficForLast30Days } from "./traffic-reader";

export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) =>
    successResponse(await trafficForLast30Days(supabase))
  );
}
