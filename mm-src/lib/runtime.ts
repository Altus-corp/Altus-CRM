// Per-request copy of URL settings (refreshed from DB config by the API dispatcher).
import { configDefaults } from "@mm/lib/config-defaults";
export const runtime = { buffer_api_url: configDefaults.buffer_api_url, resend_api_url: configDefaults.resend_api_url };
