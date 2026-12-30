import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../i18n/useDashboardT", () => ({
  useDashboardT: () => ({ t: (key: string) => ({
    "dashboard.settings.tabsLabel": "Settings sections",
    "dashboard.settings.general": "General",
    "dashboard.settings.profile": "Profile",
    "dashboard.settings.security": "Security",
    "dashboard.settings.billing": "Billing",
    "dashboard.settings.webhooks": "Webhooks",
    "dashboard.settings.general.title": "General settings",
    "dashboard.settings.general.siteName": "Site Name",
    "dashboard.settings.general.description": "Description",
    "dashboard.settings.general.descriptionPlaceholder": "Describe",
    "dashboard.common.save": "Save Changes",
    "dashboard.common.cancel": "Cancel",
  } as Record<string, string>)[key] ?? key }),
}));
vi.mock("../settings/GeneralSettings", () => ({ GeneralSettings: () => <div>GENERAL FORM</div> }));
vi.mock("../settings/ProfileSettings", () => ({ ProfileSettings: () => <div>PROFILE FORM</div> }));
vi.mock("../settings/SecuritySettings", () => ({ SecuritySettings: () => <div>SECURITY</div> }));
vi.mock("../settings/BillingSettings", () => ({ BillingSettings: () => <div>BILLING</div> }));
vi.mock("../settings/WebhookManager", () => ({ WebhookManager: () => <div>WEBHOOKS</div> }));
import { SettingsPage } from "./SettingsPage";

describe("SettingsPage tabs", () => {
  it("renders a tablist with one selected tab and a labelled panel", () => {
    const markup = renderToStaticMarkup(<SettingsPage />);
    expect(markup).toContain('role="tablist"');
    expect(markup.match(/role="tab"/g)).toHaveLength(5);
    expect(markup.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(markup).toContain('role="tabpanel"');
    expect(markup).toContain('aria-labelledby="settings-tab-General"');
    expect(markup).toContain('tabindex="0"');
    expect(markup).toContain('tabindex="-1"');
  });
});
