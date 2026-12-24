import { withAdmin } from "@/lib/admin/with-admin";
import { NextRequest, NextResponse } from "next/server";
import { SettingEntriesSchema, UpdateSettingSchema } from "@/lib/admin/schemas";
import { setMaintenance, readMaintenanceState } from "@/lib/admin/state";
import { successResponse } from "@/lib/api-response";

function validationError(issues: { message: string }[]) {
  return NextResponse.json({ success: false, error: `Validation failed: ${issues.map((i) => i.message).join("; ")}` }, { status: 422 });
}

/**
 * GET /api/settings
 * Retrieve all site settings including maintenance mode state.
 * Admin only.
 */
export async function GET(request: NextRequest) {
  return withAdmin(request, async ({ supabase }) => {

    const { data, error } = await supabase.from("site_settings").select("*");
    if (error && error.code !== "42P01") throw new Error(error.message);

    const settings: Record<string, string> = {};
    for (const row of data ?? []) {
      settings[row.key] = row.value ?? "";
    }

    const state = await readMaintenanceState();
    settings["maintenance_mode"] = String(state.maintenanceMode);
    settings["maintenance_message"] = state.maintenanceMessage || "";

    return successResponse(settings);
  });
}

/**
 * POST /api/settings
 * Update one or a batch of site settings atomically with their audit rows.
 * Admin only.
 */
type SettingPayload = { entries: { key: string; value: string }[]; maintenanceMessage?: string };

function parseSettingPayload(body: Record<string, unknown>): { ok: true; payload: SettingPayload } | { ok: false; issues: { message: string }[] } {
  const batch = SettingEntriesSchema.safeParse(body);
  if (batch.success) return { ok: true, payload: { entries: batch.data.entries } };
  const single = UpdateSettingSchema.safeParse({ key: body.key, value: body.value, message: body.message });
  if (!single.success) return { ok: false, issues: single.error.issues };
  return { ok: true, payload: { entries: [{ key: single.data.key, value: single.data.value }], maintenanceMessage: single.data.message } };
}

export async function POST(request: NextRequest) {
  return withAdmin(request, async ({ supabase, admin }) => {
    const parsed = parseSettingPayload(await request.json());
    if (!parsed.ok) return validationError(parsed.issues);

    const { entries, maintenanceMessage } = parsed.payload;
    const { data, error } = await supabase.rpc("admin_save_settings", {
      p_admin_id: admin.id,
      p_entries: entries,
    });
    if (error) throw new Error(error.message);

    const maintenance = entries.find((entry) => entry.key === "maintenance_mode");
    if (maintenance) setMaintenance(maintenance.value === "true", maintenanceMessage || "System under maintenance");

    return successResponse(Array.isArray(data) ? data[0] ?? null : data);
  });
}
