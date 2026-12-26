"use server";

import { revalidatePath, updateTag } from "next/cache";
import ExcelJS from "exceljs";
import { requireAdmin, requireUser } from "@/app/lib/auth";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { createClient } from "@/app/lib/supabase/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { sendLeadMeetingInvitation, sendLeadGoogleMeetInvitation, sendPhysicalMeetingInviteEmail } from "@/app/lib/email";
import { sendEmailWithUserSmtp } from "@/app/lib/smtp-settings";
import type { MessageTemplate } from "@/app/lib/message-templates";
import { createZoomMeeting, updateZoomMeeting } from "@/app/lib/zoom";
import { validateCdnAttachment } from "@/app/lib/cdn-attachment";
import { createGoogleMeetEvent, updateGoogleMeetEvent } from "@/app/lib/google-calendar";
import { altusContactsRequest } from "@/app/lib/altus-contacts";
import {
  callHasPhone,
  extractAltusSummary,
  extractAltusTranscript,
  normalizePhone,
  type AltusCall,
} from "@/app/lib/altus-call-transcripts";
import { isConnected } from "@/app/lib/altus-call-utils";
import { BANT_FIELD_LABELS, BANT_OPTIONS, bantCustomKey, type BantField } from "@/app/lib/bant";
import {
  notifyActivityHistoryGranted,
  notifyActivityHistoryRequested,
  notifyFreshFormLead,
  notifyLeadAssignment,
  notifyPaidPreStageLead,
} from "@/app/lib/lead-notifications";
import {
  configuredSourceUrl,
  externalLeadRecords,
  externalLeadSources,
  sourceLeadEmail,
  sourceLeadId,
  sourceLeadName,
  sourceLeadPhone,
  sourceRecordValue,
} from "@/app/lib/external-lead-sources";
import { indiaToday, scheduledIndiaDate } from "@/app/lib/lead-event-schedule";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import {
  LEAD_ADDRESS_FIELD_DEFINITIONS,
  isLeadAddressFieldKey,
  type LeadAddressFieldKey,
  validateLeadAddressLocation,
} from "@/app/lib/lead-address-fields";

type ImportResult = {
  ok: boolean;
  message: string;
  imported?: number;
  skipped?: number;
  duplicates?: number;
};

// This non-UUID value cannot be mistaken for a real CRM user. It is accepted
// only by the admin bulk-assignment action below.
const UNASSIGNED_POOL_VALUE = "__unassigned_pool__";

type ProductivityShastraLead = Record<string, unknown>;
type MananvasaLead = {
  id?: string | number;
  source?: string;
  first_name?: string;
  email?: string;
  phone?: string | null;
  topic?: string | null;
  message?: string | null;
  status?: string | null;
  payload_json?: Record<string, unknown> | null;
};
type AltusCorpExternalLead = {
  id?: string;
  submittedAt?: string;
  name?: string;
  company?: string | null;
  email?: string | null;
  phone?: string | null;
  interest?: string | null;
  turnover?: string | null;
  message?: string | null;
  form?: string | null;
  status?: string | null;
};

function stringValue(value: unknown) {
  return typeof value === "string" || typeof value === "number"
    ? String(value).trim()
    : "";
}

function normalizeLeadEmail(value: unknown) {
  const email = stringValue(value).toLowerCase();
  return email.includes("@") ? email : null;
}

type JunkSuppressionCandidate = {
  phoneKey?: string | null;
  emailKey?: string | null;
};

async function filterJunkLeadCandidates<T extends JunkSuppressionCandidate>(
  supabase: ReturnType<typeof createAdminClient>,
  candidates: T[],
) {
  const phoneKeys = [
    ...new Set(candidates.map((candidate) => candidate.phoneKey).filter(Boolean)),
  ];
  const emailKeys = [
    ...new Set(candidates.map((candidate) => candidate.emailKey).filter(Boolean)),
  ];
  if (!phoneKeys.length && !emailKeys.length) {
    return { candidates, skipped: 0, error: null };
  }

  const [phoneResult, emailResult] = await Promise.all([
    phoneKeys.length
      ? supabase
          .from("lead_junk_suppressions")
          .select("identifier_value")
          .eq("identifier_type", "phone")
          .in("identifier_value", phoneKeys)
      : Promise.resolve({ data: [], error: null }),
    emailKeys.length
      ? supabase
          .from("lead_junk_suppressions")
          .select("identifier_value")
          .eq("identifier_type", "email")
          .in("identifier_value", emailKeys)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const error = phoneResult.error ?? emailResult.error;
  if (error) {
    return {
      candidates,
      skipped: 0,
      error:
        error.code === "42P01" || error.code === "PGRST205"
          ? "Junk Lead suppression is not set up yet. Run the Junk Lead database migration first."
          : error.message,
    };
  }
  const suppressedPhones = new Set(
    (phoneResult.data ?? []).map((entry) => entry.identifier_value),
  );
  const suppressedEmails = new Set(
    (emailResult.data ?? []).map((entry) => entry.identifier_value),
  );
  const filtered = candidates.filter(
    (candidate) =>
      !(candidate.phoneKey && suppressedPhones.has(candidate.phoneKey)) &&
      !(candidate.emailKey && suppressedEmails.has(candidate.emailKey)),
  );
  return { candidates: filtered, skipped: candidates.length - filtered.length, error: null };
}

function productivityShastraRecords(
  payload: unknown,
): ProductivityShastraLead[] {
  if (Array.isArray(payload))
    return payload.filter(
      (item): item is ProductivityShastraLead =>
        Boolean(item) && typeof item === "object",
    );
  if (!payload || typeof payload !== "object") return [];
  const root = payload as Record<string, unknown>;
  const candidates = [root.data, root.leads, root.items, root.results];
  for (const candidate of candidates) {
    if (Array.isArray(candidate))
      return candidate.filter(
        (item): item is ProductivityShastraLead =>
          Boolean(item) && typeof item === "object",
      );
    if (candidate && typeof candidate === "object") {
      const nested = candidate as Record<string, unknown>;
      for (const value of [
        nested.data,
        nested.leads,
        nested.items,
        nested.results,
      ]) {
        if (Array.isArray(value))
          return value.filter(
            (item): item is ProductivityShastraLead =>
              Boolean(item) && typeof item === "object",
          );
      }
    }
  }
  return [];
}

function productivityShastraName(lead: ProductivityShastraLead) {
  const firstName = stringValue(
    lead.first_name ??
      lead.firstName ??
      lead.name ??
      lead.full_name ??
      lead.fullName,
  );
  const lastName = stringValue(lead.last_name ?? lead.lastName);
  if (lastName || !firstName.includes(" ")) return { firstName, lastName };
  const [first, ...rest] = firstName.split(/\s+/);
  return { firstName: first, lastName: rest.join(" ") };
}

function mananvasaName(lead: MananvasaLead) {
  const payload = lead.payload_json ?? {};
  const rawName = stringValue(
    lead.first_name ??
      payload.first_name ??
      payload["First Name"] ??
      payload.Name,
  );
  const lastName = stringValue(payload.last_name ?? payload["Last Name"]);
  if (lastName || !rawName.includes(" "))
    return { firstName: rawName, lastName };
  const [firstName, ...rest] = rawName.split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

function mananvasaPhone(lead: MananvasaLead) {
  const payload = lead.payload_json ?? {};
  return (
    stringValue(
      lead.phone ??
        payload.contact ??
        payload["Cell Number"] ??
        payload.phone ??
        payload.mobile,
    ) || null
  );
}

function splitLeadName(name: unknown) {
  const fullName = stringValue(name);
  if (!fullName.includes(" ")) return { firstName: fullName, lastName: "" };
  const [firstName, ...rest] = fullName.split(/\s+/);
  return { firstName, lastName: rest.join(" ") };
}

function altusCorpProductCode(interest: unknown) {
  const normalized = stringValue(interest).toLowerCase().replace(/\s+/g, " ");
  // Website forms without an interest are Altus OS qualified leads by default.
  if (!normalized) return "ALTUS_OS";
  if (normalized.includes("workshop")) return "PSO";
  if (
    normalized.includes("outsourced cxo") ||
    normalized.includes("business process") ||
    normalized.includes("coaching")
  )
    return "RETAINER";
  if (
    normalized.includes("dashboard ceo") ||
    normalized.includes("altus operating system")
  )
    return "ALTUS_OS";
  if (normalized.includes("keynote")) return "KEYNOTE";
  if (normalized.includes("channel partner") || normalized === "other")
    return "AMBASSADOR";
  return "";
}

function websiteLeadFallbackName(email: string, externalId: string) {
  const localPart = email
    .split("@")[0]
    ?.replace(/[._-]+/g, " ")
    .trim();
  return localPart || `Website lead ${externalId.slice(0, 8)}`;
}

function altusCallActivityNote(call: AltusCall, transcript: string) {
  const direction =
    String(call.direction ?? "").toLowerCase() === "incoming"
      ? "Incoming"
      : "Outgoing";
  const seconds = Math.max(
    0,
    Number(call.duration_seconds ?? call.duration ?? 0),
  );
  const duration = seconds
    ? `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`
    : "duration unavailable";
  const startedAt =
    typeof call.started_at === "string" ? new Date(call.started_at) : null;
  const time =
    startedAt && !Number.isNaN(startedAt.getTime())
      ? ` Â· ${startedAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`
      : "";
  return `${direction} Altus Contact call Â· ${duration}${time}\n\nTranscript:\n${transcript}`;
}

function normalizeHeader(value: string) {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') {
      field += '"';
      index += 1;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
      continue;
    }
    if (char === "," && !quoted) {
      row.push(field.trim());
      field = "";
      continue;
    }
    if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function spreadsheetCellText(value: unknown) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    const cell = value as {
      text?: unknown;
      result?: unknown;
      richText?: { text?: unknown }[];
    };
    if (typeof cell.text === "string") return cell.text.trim();
    if (typeof cell.result === "string" || typeof cell.result === "number")
      return String(cell.result).trim();
    if (Array.isArray(cell.richText))
      return cell.richText
        .map((part) => String(part.text ?? ""))
        .join("")
        .trim();
  }
  return String(value).trim();
}

async function parseImportRows(file: File) {
  const isSpreadsheet =
    /\.xlsx$/i.test(file.name) ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (!isSpreadsheet) return parseCsv(await file.text());
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load((await file.arrayBuffer()) as never);
  const sheet = workbook.worksheets[0];
  if (!sheet) return [] as string[][];
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    const parsed = values.map(spreadsheetCellText);
    if (parsed.some(Boolean)) rows.push(parsed);
  });
  return rows;
}

function leadDatabaseFromValue(value: string) {
  const normalized = normalizeHeader(value);
  const aliases: Record<string, string> = {
    database_leads: "database_leads",
    database: "database_leads",
    qualified_leads: "qualified_leads",
    qualified: "qualified_leads",
    reference_leads: "reference_leads",
    reference: "reference_leads",
    uncategorized_leads: "uncategorized_leads",
    uncategorized: "uncategorized_leads",
    leads: "leads",
    lead: "leads",
  };
  return aliases[normalized] ?? null;
}
export async function importLeadsCsv(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<ImportResult> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser();
  const canManageAllLeads = user.roles.includes("admin");
  const canImportOwnLeads = user.roles.some((role) =>
    ["sales_executive", "sales_manager", "consultant", "ambassador"].includes(role),
  );
  if (!canManageAllLeads && !canImportOwnLeads)
    return {
      ok: false,
      message: "You do not have permission to import leads.",
    };
  const userId = user.userId;
  const ambassadorImport = isAmbassadorWorkspace(user.roles);
  // A sales manager may assign imported leads to themselves or a member of their own team (never
  // anyone outside it); anyone else who isn't an admin always gets their imports assigned to themselves,
  // same as before — the Sales Person column is simply ignored for them.
  const managerTeamIds = !canManageAllLeads && user.roles.includes("sales_manager")
    ? new Set([userId, ...(await getSalesManagerTeamMemberIds(userId))])
    : null;
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size)
    return { ok: false, message: "Choose an Excel or CSV file to import." };
  const fallbackLeadDatabase = "database_leads";
  if (file.size > 5 * 1024 * 1024)
    return {
      ok: false,
      message:
        "Import files must be 5 MB or smaller. Use smaller batches for now.",
    };

  let rows: string[][];
  try {
    rows = await parseImportRows(file);
  } catch {
    return {
      ok: false,
      message:
        "The spreadsheet could not be read. Upload a valid .xlsx or CSV file.",
    };
  }
  if (rows.length < 2)
    return {
      ok: false,
      message: "The file needs a header row and at least one lead.",
    };
  const headers = rows[0].map(normalizeHeader);
  // The permission checks above already gate who can import and whose name
  // they can assign to, so writes use the admin client directly: the RLS
  // select-policy on leads depends on the lead_product_assignments row an
  // AFTER INSERT trigger creates, and that ordering isn't guaranteed to be
  // visible yet when the RLS client's own INSERT ... RETURNING runs.
  const supabase = createAdminClient();
  const [
    { data: products },
    { data: stages },
    { data: resolutions },
    { data: mappings },
    { data: tableColumns },
    { data: salesProfiles },
  ] = await Promise.all([
    supabase.from("lead_products").select("id, code"),
    supabase.from("lead_stages").select("id, product_id, name"),
    supabase.from("lead_resolutions").select("id, name"),
    supabase
      .from("lead_product_resolutions")
      .select("product_id, resolution_id"),
    supabase
      .from("lead_table_columns")
      .select("field_key, label, source, field_type, computed_from"),
    supabase
      .from("profiles")
      .select("id, first_name, last_name, full_name")
      .eq("is_suspended", false),
  ]);
  // Ambassador product work is created only through the dedicated Ambassador
  // flows, which apply the matching Pre Sales/Onboarding routing. Keep it out
  // of bulk CSV import so it can't be attached without that routing.
  const productsByCode = new Map(
    (products ?? [])
      .filter((product) => product.code.toUpperCase() !== "AMBASSADOR")
      .map((product) => [product.code.toLowerCase(), product]),
  );
  const stagesByKey = new Map(
    (stages ?? []).map((stage) => [
      `${stage.product_id}:${stage.name.toLowerCase()}`,
      stage.id,
    ]),
  );
  const resolutionByName = new Map(
    (resolutions ?? []).map((resolution) => [
      resolution.name.toLowerCase(),
      resolution.id,
    ]),
  );
  const mappingKeys = new Set(
    (mappings ?? []).map(
      (mapping) => `${mapping.product_id}:${mapping.resolution_id}`,
    ),
  );
  const salesPersonIds = new Map<string, string>();
  (salesProfiles ?? []).forEach((profile) => {
    const fullName =
      [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
      profile.full_name;
    [fullName, profile.full_name]
      .filter((name): name is string => Boolean(name))
      .forEach((name) => salesPersonIds.set(normalizeHeader(name), profile.id));
  });
  const importableColumns = (tableColumns ?? []).filter(
    (column) => !column.computed_from?.length,
  );
  const configuredFieldsByHeader = new Map(
    importableColumns.map((column) => [
      normalizeHeader(column.label),
      column.field_key,
    ]),
  );
  const customColumnsByHeader = new Map(
    importableColumns
      .filter((column) => column.source === "custom")
      .map((column) => [normalizeHeader(column.label), column]),
  );
  const headerFields = headers.map(
    (header) => configuredFieldsByHeader.get(header) ?? header,
  );
  const fieldAt = (record: string[], ...aliases: string[]) => {
    const index =
      aliases
        .map(normalizeHeader)
        .map((alias) => {
          const configuredIndex = headerFields.indexOf(alias);
          return configuredIndex >= 0
            ? configuredIndex
            : headers.indexOf(alias);
        })
        .find((item) => item >= 0) ?? -1;
    return index >= 0 ? (record[index] ?? "").trim() : "";
  };
  const knownHeaders = new Set([
    "lead_name",
    "first_name",
    "first",
    "name",
    "last_name",
    "last",
    "email",
    "phone",
    "phone_number",
    "cell_number",
    "sales_person",
    "assigned_to",
    "product",
    "product_code",
    "products",
    "additional_products",
    "stage",
    "call_resolution",
    "resolution",
    "lead_type",
    "lead_database",
  ]);
  const records: {
    lead: Record<string, unknown>;
    productIds: string[];
    productCodes: string[];
    leadDatabase: string;
    assigneeId: string | null;
  }[] = [];
  let skipped = 0;
  const duplicateDetails: string[] = [];
  const seenPhones = new Set<string>();

  const candidatePhones = [...new Set(
    rows.slice(1)
      .map((record) => fieldAt(record, "cell number", "cell_number", "phone", "phone number", "phone_number").replace(/\D/g, ""))
      .filter((phone) => /^\d{10}$/.test(phone)),
  )];
  const { data: existingLeadsByPhone } = candidatePhones.length
    ? await supabase.from("leads").select("first_name, last_name, phone_key").in("phone_key", candidatePhones)
    : { data: [] as { first_name: string; last_name: string; phone_key: string }[] };
  const existingLeadByPhone = new Map(
    (existingLeadsByPhone ?? []).map((lead) => [lead.phone_key, lead]),
  );

  for (const record of rows.slice(1)) {
    const firstName = fieldAt(
      record,
      "first name",
      "first_name",
      "first",
      "name",
      "lead_name",
    );
    const lastName = fieldAt(record, "last name", "last_name", "last");
    const phone = fieldAt(
      record,
      "cell number",
      "cell_number",
      "phone",
      "phone number",
      "phone_number",
    ).replace(/\D/g, "");
    const salesPerson = fieldAt(
      record,
      "sales person",
      "sales_person",
      "assigned to",
      "assigned_to",
    );
    const assigneeIdFromSheet = salesPerson
      ? (salesPersonIds.get(normalizeHeader(salesPerson)) ?? null)
      : null;
    const assigneeId = canManageAllLeads
      ? assigneeIdFromSheet
      : managerTeamIds && assigneeIdFromSheet && managerTeamIds.has(assigneeIdFromSheet)
        ? assigneeIdFromSheet
        : userId;
    const rowLeadDatabase =
      leadDatabaseFromValue(
        fieldAt(
          record,
          "lead type",
          "lead_type",
          "lead database",
          "lead_database",
        ),
      ) ?? fallbackLeadDatabase;

    const primaryProduct =
      fieldAt(record, "product", "product code", "product_code") || "UNCATEGORIZED";
    const additionalProducts = headers
      .reduce<string[]>((values, header, index) => {
        if (
          header === "products" ||
          /^additional_products?(_\d+)?$/.test(header)
        ) {
          const value = record[index]?.trim();
          if (value) values.push(value);
        }
        return values;
      }, [])
      .join(",");
    const productCodes = [
      ...new Set(
        [primaryProduct, ...additionalProducts.split(/[,;|\n]/)]
          .map((value) => value.trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
    const selectedProducts = productCodes.map((code) =>
      productsByCode.get(code),
    );
    if (
      !firstName ||
      !lastName ||
      !/^\d{10}$/.test(phone) ||
      (canManageAllLeads && salesPerson && !assigneeIdFromSheet) ||
      !selectedProducts.length ||
      selectedProducts.some((product) => !product)
    ) {
      skipped += 1;
      continue;
    }
    const existingLead = existingLeadByPhone.get(phone);
    if (existingLead) {
      duplicateDetails.push(`${[existingLead.first_name, existingLead.last_name].filter(Boolean).join(" ")} (${phone})`);
      continue;
    }
    if (seenPhones.has(phone)) {
      duplicateDetails.push(`${[firstName, lastName].filter(Boolean).join(" ")} (${phone}) — repeated in this file`);
      continue;
    }
    seenPhones.add(phone);
    const productsForLead = selectedProducts as { id: string; code: string }[];
    const product = productsForLead[0];
    const stageName = fieldAt(record, "stage").toLowerCase();
    const resolutionName = fieldAt(
      record,
      "call resolution",
      "resolution",
    ).toLowerCase();
    const resolutionId = resolutionByName.get(resolutionName) ?? null;
    const customData: Record<string, string> = {};
    let hasInvalidLink = false;
    headers.forEach((header, index) => {
      const column = customColumnsByHeader.get(header);
      const value = record[index]?.trim() ?? "";
      if (
        column &&
        !knownHeaders.has(headerFields[index]) &&
        !knownHeaders.has(header) &&
        value
      )
        if (column.field_type === "link" && !isValidLeadLink(value)) {
          hasInvalidLink = true;
        } else {
          customData[column.field_key] = value;
        }
    });
    if (hasInvalidLink) {
      skipped += 1;
      continue;
    }
    records.push({
      productIds: productsForLead.map((selected) => selected.id),
      productCodes: productsForLead.map((selected) => selected.code),
      leadDatabase: product.code.toUpperCase() === "UNCATEGORIZED" ? "uncategorized_leads" : rowLeadDatabase,
      assigneeId,
      lead: {
        product_id: product.id,
        stage_id: stagesByKey.get(`${product.id}:${stageName}`) ?? null,
        latest_resolution_id:
          resolutionId && mappingKeys.has(`${product.id}:${resolutionId}`)
            ? resolutionId
            : null,
        first_name: firstName,
        last_name: lastName,
        email: fieldAt(record, "email") || null,
        phone,
        custom_data: customData,
        assigned_to: assigneeId,
        assigned_at: assigneeId ? new Date().toISOString() : null,
        created_by: userId,
        lead_database: product.code.toUpperCase() === "UNCATEGORIZED" ? "uncategorized_leads" : rowLeadDatabase,
      },
    });
  }
  if (!records.length)
    return {
      ok: false,
      message: duplicateDetails.length
        ? `No new leads found. All ${duplicateDetails.length} row(s) are already stored in the database: ${duplicateDetails.slice(0, 20).join(", ")}${duplicateDetails.length > 20 ? `, and ${duplicateDetails.length - 20} more` : ""}.`
        : "No valid rows found. Each row needs First Name, Last Name, a valid 10-digit Cell Number, an optional valid Sales Person, and valid Product codes. Blank Product values go to Uncategorized Leads.",
      skipped,
      duplicates: duplicateDetails.length,
    };
  for (let index = 0; index < records.length; index += 200) {
    const batch = records.slice(index, index + 200);
    const { data: insertedLeads, error } = await supabase
      .from("leads")
      .insert(batch.map((record) => record.lead))
      .select("id");
    if (error)
      return { ok: false, message: error.message, imported: index, skipped };
    if (insertedLeads?.length) {
      const extraAssignments = insertedLeads.flatMap((lead, batchIndex) =>
        (batch[batchIndex]?.productIds.slice(1) ?? []).map((productId) => ({
          lead_id: lead.id,
          product_id: productId,
          assigned_to: batch[batchIndex]?.assigneeId ?? null,
          assigned_at: batch[batchIndex]?.assigneeId
            ? new Date().toISOString()
            : null,
          focused_on: batch[batchIndex]?.assigneeId ? indiaToday() : null,
          assignment_origin: "import",
          created_by: userId,
        })),
      );
      if (extraAssignments.length) {
        const { error: assignmentsError } = await supabase
          .from("lead_product_assignments")
          .insert(extraAssignments);
        if (assignmentsError)
          return {
            ok: false,
            message: assignmentsError.message,
            imported: index,
            skipped,
          };
      }
      const { data: importedAssignments, error: importedAssignmentsError } = await supabase
        .from("lead_product_assignments").select("id, lead_id, product_id, assigned_to")
        .in("lead_id", insertedLeads.map((lead) => lead.id));
      if (importedAssignmentsError) return { ok: false, message: importedAssignmentsError.message, imported: index + insertedLeads.length, skipped };
      const primaryAssignmentIds = new Map(insertedLeads.map((lead, batchIndex) => [lead.id,
        importedAssignments?.find((assignment) => assignment.lead_id === lead.id && assignment.product_id === batch[batchIndex]?.lead.product_id)?.id,
      ]));
      const primaryAssignmentOwners = new Map(insertedLeads.map((lead, batchIndex) => [lead.id,
        importedAssignments?.find((assignment) => assignment.lead_id === lead.id && assignment.product_id === batch[batchIndex]?.lead.product_id)?.assigned_to ?? null,
      ]));
      // The leads-table AFTER INSERT trigger creates the primary assignment
      // without focused_on, so assigned imports would otherwise never show
      // up in the assignee's Focused Leads until some other process touches
      // the row.
      const assignedPrimaryIds = insertedLeads
        .filter((lead) => primaryAssignmentOwners.get(lead.id))
        .map((lead) => primaryAssignmentIds.get(lead.id))
        .filter((id): id is string => Boolean(id));
      if (assignedPrimaryIds.length) {
        const { error: focusError } = await supabase
          .from("lead_product_assignments")
          .update({ focused_on: indiaToday() })
          .in("id", assignedPrimaryIds);
        if (focusError) return { ok: false, message: focusError.message, imported: index, skipped };
      }
      const { error: activityError } = await supabase
        .from("lead_activities")
        .insert(
          insertedLeads.map((lead, batchIndex) => ({
            lead_id: lead.id,
            lead_product_assignment_id: primaryAssignmentIds.get(lead.id),
            activity_type: "lead_created",
            note: `Lead imported to CRM${batch[batchIndex]?.productCodes.length > 1 ? ` with ${batch[batchIndex].productCodes.join(", ")} product work.` : "."}`,
            metadata: {
              source: "file_import",
              lead_database: batch[batchIndex]?.leadDatabase,
              product_codes: batch[batchIndex]?.productCodes,
              assigned_to: primaryAssignmentOwners.get(lead.id) ?? batch[batchIndex]?.assigneeId,
            },
            created_by: userId,
          })),
        );
      if (activityError)
        return {
          ok: false,
          message: activityError.message,
          imported: index,
          skipped,
        };
    }
  }
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/uncategorized-leads");
  if (ambassadorImport) revalidatePath("/dashboard");
  return {
    ok: true,
    message: duplicateDetails.length
      ? `Leads imported. ${duplicateDetails.length} already existed in the database and were skipped: ${duplicateDetails.slice(0, 20).join(", ")}${duplicateDetails.length > 20 ? `, and ${duplicateDetails.length - 20} more` : ""}.`
      : "Leads imported successfully.",
    imported: records.length,
    skipped,
    duplicates: duplicateDetails.length,
  };
}

export async function syncProductivityShastraQualifiedLeads(actorUserId?: string): Promise<{
  ok: boolean;
  message: string;
  imported?: number;
  updated?: number;
  skipped?: number;
}> {
  try {
    const userId = actorUserId ?? (await requireAdmin()).userId;
    const apiKey = process.env.PRODUCTIVITY_SHASTRA_API_KEY?.trim();
    const baseUrl = (
      process.env.PRODUCTIVITY_SHASTRA_API_BASE_URL?.trim() ||
      "https://productivityshastra.com/api/v1"
    ).replace(/\/+$/, "");
    if (!apiKey)
      return {
        ok: false,
        message:
          "Productivity Shastra is not configured. Add PRODUCTIVITY_SHASTRA_API_KEY to .env.local.",
      };

    const supabase = createAdminClient();
    const { data: product } = await supabase
      .from("lead_products")
      .select("id, code")
      .eq("code", "PSO")
      .eq("is_active", true)
      .maybeSingle();
    if (!product)
      return {
        ok: false,
        message:
          "The active PSO product is required before Productivity Shastra leads can be synced.",
      };
    const sourceUrl = new URL(`${baseUrl}/leads`);
    sourceUrl.searchParams.set("status", "new");
    sourceUrl.searchParams.set("page", "1");
    sourceUrl.searchParams.set("per_page", "100");
    const response = await fetch(sourceUrl, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok)
      return {
        ok: false,
        message: `Productivity Shastra returned ${response.status}.`,
      };
    const records = productivityShastraRecords(payload);
    if (!records.length)
      return {
        ok: true,
        message: "No new Productivity Shastra leads were returned.",
        imported: 0,
        updated: 0,
        skipped: 0,
      };

    const candidates = records
      .map((record) => {
        const { firstName, lastName } = productivityShastraName(record);
        const externalId = stringValue(
          record.id ?? record.lead_id ?? record.uuid,
        );
        const phone =
          stringValue(
            record.phone ??
              record.phone_number ??
              record.mobile ??
              record.mobile_number,
          ) || null;
        const email = normalizeLeadEmail(
          record.email ?? record.email_address,
        );
        return {
          externalId,
          first_name: firstName,
          last_name: lastName || null,
          email,
          phone,
          phoneKey: normalizePhone(phone),
          emailKey: email,
        };
      })
      .filter((record) => record.externalId && record.first_name);
    const skipped = records.length - candidates.length;
    if (!candidates.length)
      return {
        ok: false,
        message:
          "The source response did not contain a lead ID and first name. Check the Productivity Shastra API payload.",
        skipped,
      };

    const junkLeadFilter = await filterJunkLeadCandidates(supabase, candidates);
    if (junkLeadFilter.error)
      return { ok: false, message: junkLeadFilter.error, skipped };
    const eligibleForSync = junkLeadFilter.candidates;
    if (!eligibleForSync.length)
      return {
        ok: true,
        message: `Productivity Shastra sync completed for ${product.code}. ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.`,
        imported: 0,
        updated: 0,
        skipped: skipped + junkLeadFilter.skipped,
      };

    const externalIds = [
      ...new Set(eligibleForSync.map((record) => record.externalId)),
    ];
    const { data: existing, error: existingError } = await supabase
      .from("leads")
      .select("id, external_id")
      .eq("external_source", "productivity_shastra")
      .in("external_id", externalIds);
    if (existingError)
      return {
        ok: false,
        message:
          "Lead source tracking is unavailable. Run the Productivity Shastra leads migration first.",
      };
    const existingByExternalId = new Map(
      (existing ?? []).map((lead) => [lead.external_id, lead.id]),
    );
    const phoneKeys = [
      ...new Set(eligibleForSync.map((record) => record.phoneKey).filter(Boolean)),
    ];
    const { data: existingPhones, error: phoneError } = phoneKeys.length
      ? await supabase
          .from("leads")
          .select("id, phone_key")
          .in("phone_key", phoneKeys)
      : { data: [], error: null };
    if (phoneError)
      return {
        ok: false,
        message:
          "Phone uniqueness is unavailable. Run the unique lead phone migration first.",
      };
    const existingByPhoneKey = new Map(
      (existingPhones ?? [])
        .filter((lead) => lead.phone_key)
        .map((lead) => [lead.phone_key, lead.id]),
    );
    const seenPhoneKeys = new Set<string>();
    let phoneDuplicates = 0;
    const eligibleCandidates = eligibleForSync.filter((record) => {
      if (!record.phoneKey) return true;
      const matchingLeadId = existingByPhoneKey.get(record.phoneKey);
      const sourceLeadId = existingByExternalId.get(record.externalId);
      if (
        (matchingLeadId && matchingLeadId !== sourceLeadId) ||
        seenPhoneKeys.has(record.phoneKey)
      ) {
        phoneDuplicates += 1;
        return false;
      }
      seenPhoneKeys.add(record.phoneKey);
      return true;
    });
    const newRecords = eligibleCandidates.filter(
      (record) => !existingByExternalId.has(record.externalId),
    );
    const updateRecords = eligibleCandidates.filter((record) =>
      existingByExternalId.has(record.externalId),
    );

    if (newRecords.length) {
      const { data: inserted, error: insertError } = await supabase
        .from("leads")
        .insert(
          newRecords.map(
            ({ externalId, first_name, last_name, email, phone }) => ({
              first_name,
              last_name,
              email,
              phone,
              product_id: product.id,
              created_by: userId,
              lead_database: "qualified_leads",
              external_source: "productivity_shastra",
              external_id: externalId,
            }),
          ),
        )
        .select("id");
      if (insertError) return { ok: false, message: insertError.message };
      if (inserted?.length) {
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert(
            inserted.map((lead) => ({
              lead_id: lead.id,
              activity_type: "lead_created",
              note: `Imported from Productivity Shastra as a qualified lead for ${product.code}.`,
              metadata: {
                source: "productivity_shastra",
                lead_database: "qualified_leads",
              },
              created_by: userId,
            })),
          );
        if (activityError) return { ok: false, message: activityError.message };
      }
    }

    const updateResults = await Promise.all(
      updateRecords.map((record) =>
        supabase
          .from("leads")
          .update({
            first_name: record.first_name,
            last_name: record.last_name,
            email: record.email,
            phone: record.phone,
            lead_database: "qualified_leads",
          })
          .eq("id", existingByExternalId.get(record.externalId)!),
      ),
    );
    const updateError = updateResults.find((result) => result.error)?.error;
    if (updateError) return { ok: false, message: updateError.message };
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: `Productivity Shastra sync completed for ${product.code}.${junkLeadFilter.skipped ? ` ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.` : ""}${phoneDuplicates ? ` ${phoneDuplicates} duplicate phone record${phoneDuplicates === 1 ? " was" : "s were"} skipped.` : ""}`,
      imported: newRecords.length,
      updated: updateRecords.length,
      skipped: skipped + junkLeadFilter.skipped + phoneDuplicates,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync Productivity Shastra leads.",
    };
  }
}

// Google Apps Script is one entry in the source registry. Future APIs can add a
// source definition there and reuse this intake pattern without changing lead tables.
type LeadSourceSyncResult = {
  ok: boolean;
  message: string;
  imported?: number;
  updated?: number;
  skipped?: number;
};

async function syncGoogleAppsScriptLeadSource(
  sourceKey: keyof typeof externalLeadSources,
  actorUserId?: string,
): Promise<LeadSourceSyncResult> {
  try {
    const userId = actorUserId ?? (await requireAdmin()).userId;
    const source = externalLeadSources[sourceKey];
    const sourceUrl = configuredSourceUrl(source);
    if (!sourceUrl)
      return {
        ok: false,
        message: `PSO Google Sheet is not configured. Add ${source.apiKeyEnv} to .env.local.`,
      };

    const supabase = createAdminClient();
    // The actual custom_data key for "Form Message" is admin-generated
    // (label slug + a random suffix) once that column exists, so this is
    // looked up by label instead of assuming a fixed key. Falls back to the
    // legacy "form_message" key when the column has not been created yet.
    const { data: customColumns } = await supabase
      .from("lead_table_columns")
      .select("field_key, label")
      .eq("source", "custom");
    const formMessageKey =
      (customColumns ?? []).find((column) => normalizedLeadContactField(column.label) === "formmessage")?.field_key ?? "form_message";
    const { data: product, error: productError } = await supabase
      .from("lead_products")
      .select("id, code")
      .eq("code", source.productCode)
      .eq("is_active", true)
      .maybeSingle();
    if (productError || !product)
      return {
        ok: false,
        message:
          productError?.message ??
          `The active ${source.productCode} product is required before this source can be synced.`,
      };
    const { data: stage, error: stageError } = await supabase
      .from("lead_stages")
      .select("id, name")
      .eq("product_id", product.id)
      .ilike("name", source.stageName)
      .maybeSingle();
    if (stageError || !stage)
      return {
        ok: false,
        message:
          stageError?.message ??
          `Create the ${source.stageName} stage for ${source.productCode} before syncing this source.`,
      };

    const response = await fetch(sourceUrl, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      redirect: "follow",
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok)
      return {
        ok: false,
        message: `${source.label} returned ${response.status}.`,
      };
    const records = externalLeadRecords(payload);
    if (!records.length)
      return {
        ok: true,
        message: `No ${source.label} leads were returned.`,
        imported: 0,
        updated: 0,
        skipped: 0,
      };

    const parsedCandidates = records
      .map((record) => {
        const { firstName, lastName } = sourceLeadName(record);
        const phone = sourceLeadPhone(record);
        const email = sourceLeadEmail(record);
        const scheduleText = sourceRecordValue(
          record,
          source.scheduleSourceFields,
        );
        const formMessage = sourceRecordValue(
          record,
          source.messageSourceFields,
        );
        const customData = {
          ...(scheduleText
            ? { [`${source.externalSource}_schedule`]: scheduleText }
            : {}),
          ...(formMessage ? { [formMessageKey]: formMessage } : {}),
        };
        return {
          externalId: sourceLeadId(
            record,
            firstName,
            phone,
            email,
            source.externalIdSourceFields,
          ),
          firstName,
          lastName,
          phone,
          email,
          phoneKey: normalizePhone(phone),
          emailKey: normalizeLeadEmail(email),
          scheduledEventDate: scheduledIndiaDate(scheduleText),
          customData,
        };
      })
      .filter((record) => record.externalId && record.firstName);
    const candidatesByExternalId = new Map<
      string,
      (typeof parsedCandidates)[number]
    >();
    let repeatedSourceRecords = 0;
    for (const candidate of parsedCandidates) {
      if (candidatesByExternalId.has(candidate.externalId)) {
        repeatedSourceRecords += 1;
        continue;
      }
      candidatesByExternalId.set(candidate.externalId, candidate);
    }
    const candidates = [...candidatesByExternalId.values()];
    const skipped = records.length - parsedCandidates.length;
    if (!candidates.length)
      return {
        ok: false,
        message: `The ${source.label} response needs an ID (or phone/email) and a first name.`,
        skipped,
      };

    const junkLeadFilter = await filterJunkLeadCandidates(supabase, candidates);
    if (junkLeadFilter.error)
      return { ok: false, message: junkLeadFilter.error, skipped: skipped + repeatedSourceRecords };
    const eligibleForSync = junkLeadFilter.candidates;
    if (!eligibleForSync.length)
      return {
        ok: true,
        message: `${source.label} sync completed for ${product.code} to ${stage.name}. ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.`,
        imported: 0,
        updated: 0,
        skipped: skipped + repeatedSourceRecords + junkLeadFilter.skipped,
      };

    const externalIds = [
      ...new Set(eligibleForSync.map((record) => record.externalId)),
    ];
    const { data: existing, error: existingError } = await supabase
      .from("leads")
      .select("id, external_id, custom_data")
      .eq("external_source", source.externalSource)
      .in("external_id", externalIds);
    if (existingError)
      return {
        ok: false,
        message:
          "Lead source tracking is unavailable. Run the external lead-source migration first.",
      };
    const existingByExternalId = new Map(
      (existing ?? [])
        .filter((lead) => lead.external_id)
        .map((lead) => [
          lead.external_id!,
          {
            id: lead.id,
            customData:
              lead.custom_data &&
              typeof lead.custom_data === "object" &&
              !Array.isArray(lead.custom_data)
                ? lead.custom_data
                : {},
          },
        ]),
    );

    // A contact can register for more than one product/source. The mapping table
    // keeps each form submission without replacing the contact's original source.
    const { data: sourceMappings, error: sourceMappingError } = await supabase
      .from("lead_external_sources")
      .select("lead_id, external_id")
      .eq("source", source.externalSource)
      .in("external_id", externalIds);
    if (
      sourceMappingError &&
      sourceMappingError.code !== "42P01" &&
      sourceMappingError.code !== "PGRST205"
    ) {
      return { ok: false, message: sourceMappingError.message };
    }
    const mappedLeadIds = [
      ...new Set((sourceMappings ?? []).map((mapping) => mapping.lead_id)),
    ];
    if (mappedLeadIds.length) {
      const { data: mappedLeads, error: mappedLeadsError } = await supabase
        .from("leads")
        .select("id, custom_data")
        .in("id", mappedLeadIds);
      if (mappedLeadsError)
        return { ok: false, message: mappedLeadsError.message };
      const mappedLeadById = new Map(
        (mappedLeads ?? []).map((lead) => [lead.id, lead]),
      );
      for (const mapping of sourceMappings ?? []) {
        const lead = mappedLeadById.get(mapping.lead_id);
        if (!lead) continue;
        existingByExternalId.set(mapping.external_id, {
          id: lead.id,
          customData:
            lead.custom_data &&
            typeof lead.custom_data === "object" &&
            !Array.isArray(lead.custom_data)
              ? lead.custom_data
              : {},
        });
      }
    }
    const phoneKeys = [
      ...new Set(eligibleForSync.map((record) => record.phoneKey).filter(Boolean)),
    ];
    const { data: existingPhones, error: phoneError } = phoneKeys.length
      ? await supabase
          .from("leads")
          .select("id, phone_key, custom_data")
          .in("phone_key", phoneKeys)
      : { data: [], error: null };
    if (phoneError)
      return {
        ok: false,
        message:
          "Phone uniqueness is unavailable. Run the unique lead phone migration first.",
      };
    const existingByPhoneKey = new Map(
      (existingPhones ?? [])
        .filter((lead) => lead.phone_key)
        .map((lead) => [
          lead.phone_key!,
          {
            id: lead.id,
            customData:
              lead.custom_data &&
              typeof lead.custom_data === "object" &&
              !Array.isArray(lead.custom_data)
                ? lead.custom_data
                : {},
          },
        ]),
    );
    const seenPhoneKeys = new Set<string>();
    let phoneDuplicates = 0;
    const eligible = eligibleForSync.flatMap((record) => {
      const sourceLead = existingByExternalId.get(record.externalId);
      const matchingLead = record.phoneKey
        ? existingByPhoneKey.get(record.phoneKey)
        : undefined;
      if (sourceLead && matchingLead && sourceLead.id !== matchingLead.id) {
        phoneDuplicates += 1;
        return [];
      }
      // This is a brand-new form submission for an existing CRM contact.
      // Keep the contact and route the new product work to their current owner.
      if (
        record.phoneKey &&
        seenPhoneKeys.has(record.phoneKey) &&
        !sourceLead &&
        !matchingLead
      ) {
        phoneDuplicates += 1;
        return [];
      }
      if (record.phoneKey) seenPhoneKeys.add(record.phoneKey);
      return [
        {
          ...record,
          existingLead: sourceLead ?? matchingLead ?? null,
          isFreshPhoneMatch: !sourceLead && Boolean(matchingLead),
        },
      ];
    });
    const newRecords = eligible.filter((record) => !record.existingLead);
    const updates = eligible.filter((record) => record.existingLead);

    if (newRecords.length) {
      const { data: inserted, error: insertError } = await supabase
        .from("leads")
        .insert(
          newRecords.map((record) => ({
            first_name: record.firstName,
            last_name: record.lastName || null,
            email: record.email,
            phone: record.phone,
            product_id: product.id,
            stage_id: stage.id,
            custom_data: record.customData,
            created_by: userId,
            lead_database: source.leadDatabase,
            external_source: source.externalSource,
            external_id: record.externalId,
          })),
        )
        .select("id, external_id");
      if (insertError) return { ok: false, message: insertError.message };
      if (inserted?.length) {
        const { error: mapError } = await supabase
          .from("lead_external_sources")
          .upsert(
            inserted
              .filter((lead) => lead.external_id)
              .map((lead) => ({
                lead_id: lead.id,
                source: source.externalSource,
                external_id: lead.external_id!,
              })),
            { onConflict: "source,external_id" },
          );
        if (
          mapError &&
          mapError.code !== "42P01" &&
          mapError.code !== "PGRST205"
        )
          return { ok: false, message: mapError.message };
        const candidatesById = new Map(
          newRecords.map((record) => [record.externalId, record]),
        );
        const assignmentIdsByDate = new Map<string, string[]>();
        for (const lead of inserted) {
          const scheduledDate = candidatesById.get(
            lead.external_id ?? "",
          )?.scheduledEventDate;
          if (!scheduledDate) continue;
          assignmentIdsByDate.set(scheduledDate, [
            ...(assignmentIdsByDate.get(scheduledDate) ?? []),
            lead.id,
          ]);
        }
        const scheduleUpdates = await Promise.all(
          [...assignmentIdsByDate.entries()].map(([scheduledDate, leadIds]) =>
            supabase
              .from("lead_product_assignments")
              .update({ scheduled_event_date: scheduledDate })
              .eq("product_id", product.id)
              .in("lead_id", leadIds),
          ),
        );
        const scheduleError = scheduleUpdates.find(
          (result) => result.error,
        )?.error;
        if (scheduleError) return { ok: false, message: scheduleError.message };
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert(
            inserted.map((lead) => ({
              lead_id: lead.id,
              activity_type: "lead_created",
              note: `Imported from ${source.label} as a qualified lead for ${product.code} at ${stage.name}.`,
              metadata: {
                source: source.externalSource,
                lead_database: source.leadDatabase,
                product_code: product.code,
                stage: stage.name,
              },
              created_by: userId,
            })),
          );
        if (activityError) return { ok: false, message: activityError.message };
      }
    }

    const updateResults = await Promise.all(
      updates.map(async (record) => {
        const existingLead = record.existingLead!;
        const leadId = existingLead.id;
        const [
          leadUpdate,
          legacyPreStageRepair,
          assignmentPreStageRepair,
          scheduleUpdate,
        ] = await Promise.all([
          supabase
            .from("leads")
            .update({
              first_name: record.firstName,
              last_name: record.lastName || null,
              email: record.email,
              phone: record.phone,
              custom_data: { ...existingLead.customData, ...record.customData },
              lead_database: source.leadDatabase,
            })
            .eq("id", leadId),
          record.isFreshPhoneMatch
            ? supabase
                .from("leads")
                .update({ product_id: product.id, stage_id: stage.id })
                .eq("id", leadId)
            : supabase
                .from("leads")
                .update({ stage_id: stage.id })
                .eq("id", leadId)
                .is("stage_id", null),
          supabase
            .from("lead_product_assignments")
            .update({ stage_id: stage.id })
            .eq("lead_id", leadId)
            .eq("product_id", product.id)
            .is("stage_id", null),
          record.scheduledEventDate
            ? supabase
                .from("lead_product_assignments")
                .update({ scheduled_event_date: record.scheduledEventDate })
                .eq("lead_id", leadId)
                .eq("product_id", product.id)
            : Promise.resolve({ error: null }),
        ]);
        const baseError = [
          leadUpdate,
          legacyPreStageRepair,
          assignmentPreStageRepair,
          scheduleUpdate,
        ].find((result) => result.error)?.error;
        if (baseError) return { error: baseError };

        const { error: mappingError } = await supabase
          .from("lead_external_sources")
          .upsert(
            {
              lead_id: leadId,
              source: source.externalSource,
              external_id: record.externalId,
            },
            { onConflict: "source,external_id" },
          );
        if (
          mappingError &&
          mappingError.code !== "42P01" &&
          mappingError.code !== "PGRST205"
        )
          return { error: mappingError };
        if (!record.isFreshPhoneMatch) return { error: null };

        const { data: assignments, error: assignmentsError } = await supabase
          .from("lead_product_assignments")
          .select("id, product_id, assigned_to")
          .eq("lead_id", leadId)
          .eq("is_active", true)
          .order("assigned_at", { ascending: false });
        if (assignmentsError) return { error: assignmentsError };
        const productAssignment = (assignments ?? []).find(
          (assignment) => assignment.product_id === product.id,
        );
        const ownerId =
          productAssignment?.assigned_to ??
          (assignments ?? []).find((assignment) => assignment.assigned_to)
            ?.assigned_to ??
          null;
        let assignmentId = productAssignment?.id ?? "";
        if (productAssignment) {
          const { error } = await supabase
            .from("lead_product_assignments")
            .update({
              stage_id: stage.id,
              scheduled_event_date: record.scheduledEventDate,
              focused_on: ownerId ? indiaToday() : null,
              assigned_to: ownerId,
              assigned_at: ownerId ? new Date().toISOString() : null,
              assignment_origin: "import",
            })
            .eq("id", productAssignment.id);
          if (error) return { error };
        } else {
          const { data: insertedAssignment, error } = await supabase
            .from("lead_product_assignments")
            .insert({
              lead_id: leadId,
              product_id: product.id,
              stage_id: stage.id,
              scheduled_event_date: record.scheduledEventDate,
              assigned_to: ownerId,
              assigned_at: ownerId ? new Date().toISOString() : null,
              focused_on: ownerId ? indiaToday() : null,
              assignment_origin: "import",
              created_by: userId,
            })
            .select("id")
            .single();
          if (error) return { error };
          assignmentId = insertedAssignment.id;
        }
        const leadName = [record.firstName, record.lastName]
          .filter(Boolean)
          .join(" ");
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert({
            lead_id: leadId,
            lead_product_assignment_id: assignmentId,
            activity_type: "fresh_form_received",
            note: `${source.label} registration received for ${product.code} and moved to ${stage.name}.`,
            metadata: {
              source: source.externalSource,
              product_code: product.code,
              stage: stage.name,
              fresh_form: true,
            },
            created_by: userId,
          });
        if (activityError) return { error: activityError };
        if (ownerId)
          await notifyFreshFormLead({
            userId: ownerId,
            leadName,
            productCode: product.code,
            stageName: stage.name,
            assignmentId,
          });
        return { error: null };
      }),
    );
    const updateError = updateResults.find((result) => result.error)?.error;
    if (updateError) return { ok: false, message: updateError.message };
    revalidatePath("/dashboard/leads");
    const duplicateMessage = [
      repeatedSourceRecords
        ? `${repeatedSourceRecords} repeated source record${repeatedSourceRecords === 1 ? " was" : "s were"} skipped.`
        : "",
      phoneDuplicates
        ? `${phoneDuplicates} duplicate phone record${phoneDuplicates === 1 ? " was" : "s were"} skipped.`
        : "",
      junkLeadFilter.skipped
        ? `${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    return {
      ok: true,
      message: `${source.label} sync completed for ${product.code} to ${stage.name}.${duplicateMessage ? ` ${duplicateMessage}` : ""}`,
      imported: newRecords.length,
      updated: updates.length,
      skipped: skipped + repeatedSourceRecords + junkLeadFilter.skipped + phoneDuplicates,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync Google Sheet leads.",
    };
  }
}

export async function syncGoogleAppsScriptPsoLeads(actorUserId?: string): Promise<LeadSourceSyncResult> {
  return syncGoogleAppsScriptLeadSource("google_apps_script_pso", actorUserId);
}

export async function syncGoogleAppsScriptBssoLeads(actorUserId?: string): Promise<LeadSourceSyncResult> {
  return syncGoogleAppsScriptLeadSource("google_apps_script_bsso", actorUserId);
}

export async function syncMananvasaQualifiedLeads(actorUserId?: string): Promise<{
  ok: boolean;
  message: string;
  imported?: number;
  updated?: number;
  skipped?: number;
}> {
  try {
    const userId = actorUserId ?? (await requireAdmin()).userId;
    const apiKey = process.env.MANANVASA_API_TOKEN?.trim();
    const baseUrl = (
      process.env.MANANVASA_API_BASE_URL?.trim() ||
      "https://mananvasa.com/admin/api"
    ).replace(/\/+$/, "");
    if (!apiKey)
      return {
        ok: false,
        message:
          "Mananvasa is not configured. Add MANANVASA_API_TOKEN to .env.local.",
      };

    const supabase = createAdminClient();
    const requiredProducts = [
      { code: "KEYNOTE", name: "Keynote" },
      { code: "RETAINER", name: "Retainer" },
    ];
    for (const requiredProduct of requiredProducts) {
      const { data: existing, error: existingError } = await supabase
        .from("lead_products")
        .select("id, code, is_active")
        .eq("code", requiredProduct.code)
        .maybeSingle();
      if (existingError) return { ok: false, message: existingError.message };
      if (existing && !existing.is_active)
        return {
          ok: false,
          message: `${requiredProduct.code} exists but is inactive. Activate it in Product Management before syncing.`,
        };
      if (!existing) {
        const { error: createError } = await supabase
          .from("lead_products")
          .insert(requiredProduct);
        if (createError) return { ok: false, message: createError.message };
      }
    }
    const { data: products, error: productError } = await supabase
      .from("lead_products")
      .select("id, code")
      .in("code", ["KEYNOTE", "RETAINER"])
      .eq("is_active", true);
    if (productError || !products?.length)
      return {
        ok: false,
        message:
          productError?.message ??
          "Keynote and Retainer products are unavailable.",
      };
    const productsByCode = new Map(
      products.map((product) => [product.code.toUpperCase(), product]),
    );

    const records: MananvasaLead[] = [];
    let afterId: string | number | null = 0;
    for (let page = 0; page < 20; page += 1) {
      const url = new URL(`${baseUrl}/leads`);
      url.searchParams.set("limit", "50");
      if (afterId) url.searchParams.set("after_id", String(afterId));
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as {
        data?: MananvasaLead[];
        pagination?: {
          has_more?: boolean;
          next_after_id?: string | number | null;
        };
      } | null;
      if (!response.ok)
        return { ok: false, message: `Mananvasa returned ${response.status}.` };
      records.push(...(Array.isArray(payload?.data) ? payload.data : []));
      const nextAfterId = payload?.pagination?.next_after_id ?? null;
      if (!payload?.pagination?.has_more || !nextAfterId) break;
      afterId = nextAfterId;
    }
    if (!records.length)
      return {
        ok: true,
        message: "No Mananvasa leads were returned.",
        imported: 0,
        updated: 0,
        skipped: 0,
      };

    let unsupportedSources = 0;
    const candidates = records.flatMap((lead) => {
      const source = stringValue(lead.source).toLowerCase();
      const productCode =
        source === "keynote"
          ? "KEYNOTE"
          : source === "apply" || source === "tool"
            ? "RETAINER"
            : "";
      const product = productsByCode.get(productCode);
      const { firstName, lastName } = mananvasaName(lead);
      const externalId = stringValue(lead.id);
      if (!productCode) {
        unsupportedSources += 1;
        return [];
      }
      if (!product)
        throw new Error(
          `Create an active ${productCode} product before syncing Mananvasa leads.`,
        );
      if (!externalId || !firstName) return [];
      const phone = mananvasaPhone(lead);
      const email = normalizeLeadEmail(
        lead.email ?? lead.payload_json?.email ?? lead.payload_json?.Email,
      );
      return [
        {
          externalId,
          product,
          first_name: firstName,
          last_name: lastName || null,
          email,
          phone,
          phoneKey: normalizePhone(phone),
          emailKey: email,
          custom_data: {
            mananvasa_source: source,
            mananvasa_topic: stringValue(lead.topic),
            mananvasa_message: stringValue(lead.message),
            mananvasa_status: stringValue(lead.status),
          },
        },
      ];
    });
    const skipped = records.length - candidates.length;
    if (!candidates.length)
      return {
        ok: false,
        message:
          "No eligible Mananvasa records found. Only keynote, apply, and tool sources are imported.",
        skipped,
      };

    const junkLeadFilter = await filterJunkLeadCandidates(supabase, candidates);
    if (junkLeadFilter.error)
      return { ok: false, message: junkLeadFilter.error, skipped };
    const eligibleForSync = junkLeadFilter.candidates;
    if (!eligibleForSync.length)
      return {
        ok: true,
        message: `Mananvasa sync completed. ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.`,
        imported: 0,
        updated: 0,
        skipped: skipped + junkLeadFilter.skipped,
      };

    const externalIds = [
      ...new Set(eligibleForSync.map((record) => record.externalId)),
    ];
    const { data: existing, error: existingError } = await supabase
      .from("leads")
      .select("id, external_id, custom_data")
      .eq("external_source", "mananvasa")
      .in("external_id", externalIds);
    if (existingError)
      return {
        ok: false,
        message:
          "Lead source tracking is unavailable. Run the external lead-source migration first.",
      };
    const existingByExternalId = new Map(
      (existing ?? []).map((lead) => [lead.external_id, lead.id]),
    );
    const existingCustomDataByLeadId = new Map(
      (existing ?? []).map((lead) => [
        lead.id,
        lead.custom_data && typeof lead.custom_data === "object" && !Array.isArray(lead.custom_data)
          ? lead.custom_data as Record<string, unknown>
          : {},
      ]),
    );
    const phoneKeys = [
      ...new Set(eligibleForSync.map((record) => record.phoneKey).filter(Boolean)),
    ];
    const { data: existingPhones, error: phoneError } = phoneKeys.length
      ? await supabase
          .from("leads")
          .select("id, phone_key")
          .in("phone_key", phoneKeys)
      : { data: [], error: null };
    if (phoneError)
      return {
        ok: false,
        message:
          "Phone uniqueness is unavailable. Run the unique lead phone migration first.",
      };
    const existingByPhoneKey = new Map(
      (existingPhones ?? [])
        .filter((lead) => lead.phone_key)
        .map((lead) => [lead.phone_key, lead.id]),
    );
    const seenPhoneKeys = new Set<string>();
    let phoneDuplicates = 0;
    const eligibleCandidates = eligibleForSync.filter((record) => {
      if (!record.phoneKey) return true;
      const matchingLeadId = existingByPhoneKey.get(record.phoneKey);
      const sourceLeadId = existingByExternalId.get(record.externalId);
      if (
        (matchingLeadId && matchingLeadId !== sourceLeadId) ||
        seenPhoneKeys.has(record.phoneKey)
      ) {
        phoneDuplicates += 1;
        return false;
      }
      seenPhoneKeys.add(record.phoneKey);
      return true;
    });
    const newRecords = eligibleCandidates.filter(
      (record) => !existingByExternalId.has(record.externalId),
    );
    const updateRecords = eligibleCandidates.filter((record) =>
      existingByExternalId.has(record.externalId),
    );

    if (newRecords.length) {
      const { data: inserted, error: insertError } = await supabase
        .from("leads")
        .insert(
          newRecords.map(
            ({
              externalId,
              product,
              first_name,
              last_name,
              email,
              phone,
              custom_data,
            }) => ({
              first_name,
              last_name,
              email,
              phone,
              custom_data,
              product_id: product.id,
              created_by: userId,
              lead_database: "qualified_leads",
              external_source: "mananvasa",
              external_id: externalId,
            }),
          ),
        )
        .select("id");
      if (insertError) return { ok: false, message: insertError.message };
      if (inserted?.length) {
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert(
            inserted.map((lead) => ({
              lead_id: lead.id,
              activity_type: "lead_created",
              note: "Imported from Mananvasa as a qualified lead.",
              metadata: {
                source: "mananvasa",
                lead_database: "qualified_leads",
              },
              created_by: userId,
            })),
          );
        if (activityError) return { ok: false, message: activityError.message };
      }
    }

    const updateResults = await Promise.all(
      updateRecords.map((record) => {
        const leadId = existingByExternalId.get(record.externalId)!;
        return supabase
          .from("leads")
          .update({
            first_name: record.first_name,
            last_name: record.last_name,
            email: record.email,
            phone: record.phone,
            custom_data: { ...(existingCustomDataByLeadId.get(leadId) ?? {}), ...record.custom_data },
            lead_database: "qualified_leads",
          })
          .eq("id", leadId);
      }),
    );
    const updateError = updateResults.find((result) => result.error)?.error;
    if (updateError) return { ok: false, message: updateError.message };
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: `Mananvasa sync completed.${junkLeadFilter.skipped ? ` ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.` : ""}${phoneDuplicates ? ` ${phoneDuplicates} duplicate phone record${phoneDuplicates === 1 ? " was" : "s were"} skipped.` : ""}${unsupportedSources ? ` ${unsupportedSources} unsupported source record${unsupportedSources === 1 ? " was" : "s were"} skipped.` : ""}`,
      imported: newRecords.length,
      updated: updateRecords.length,
      skipped: skipped + junkLeadFilter.skipped + phoneDuplicates,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync Mananvasa leads.",
    };
  }
}

export async function syncAltusCorpQualifiedLeads(actorUserId?: string): Promise<{
  ok: boolean;
  message: string;
  imported?: number;
  updated?: number;
  skipped?: number;
}> {
  try {
    const userId = actorUserId ?? (await requireAdmin()).userId;
    const apiKey = process.env.ALTUSCORP_EXTERNAL_LEADS_API_KEY?.trim();
    const baseUrl = (
      process.env.ALTUSCORP_EXTERNAL_LEADS_API_BASE_URL?.trim() ||
      "https://altuscorp.in/api/external"
    ).replace(/\/+$/, "");
    if (!apiKey)
      return {
        ok: false,
        message:
          "AltusCorp website leads are not configured. Add ALTUSCORP_EXTERNAL_LEADS_API_KEY to .env.local.",
      };

    const supabase = createAdminClient();
    const requiredProducts = [
      { code: "PSO", name: "Productivity Shashtra Orientation" },
      { code: "RETAINER", name: "Retainer" },
      { code: "ALTUS_OS", name: "Altus OS" },
      { code: "KEYNOTE", name: "Keynote" },
      { code: "AMBASSADOR", name: "Ambassador" },
    ];
    for (const requiredProduct of requiredProducts) {
      const { data: existing, error } = await supabase
        .from("lead_products")
        .select("id, is_active")
        .eq("code", requiredProduct.code)
        .maybeSingle();
      if (error) return { ok: false, message: error.message };
      if (existing && !existing.is_active)
        return {
          ok: false,
          message: `${requiredProduct.code} exists but is inactive. Activate it in Product Management before syncing.`,
        };
      if (!existing) {
        const { error: createError } = await supabase
          .from("lead_products")
          .insert(requiredProduct);
        if (createError) return { ok: false, message: createError.message };
      }
    }
    const { data: products, error: productError } = await supabase
      .from("lead_products")
      .select("id, code")
      .in(
        "code",
        requiredProducts.map((product) => product.code),
      )
      .eq("is_active", true);
    if (productError || !products?.length)
      return {
        ok: false,
        message:
          productError?.message ??
          "Required AltusCorp products are unavailable.",
      };
    const productsByCode = new Map(
      products.map((product) => [product.code.toUpperCase(), product]),
    );

    const records: AltusCorpExternalLead[] = [];
    let offset = 0;
    for (let page = 0; page < 100; page += 1) {
      const url = new URL(`${baseUrl}/leads`);
      url.searchParams.set("limit", "50");
      url.searchParams.set("offset", String(offset));
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
      });
      const payload = (await response.json().catch(() => null)) as {
        ok?: boolean;
        data?: AltusCorpExternalLead[];
        pagination?: { total?: number; nextOffset?: number | null };
      } | null;
      if (!response.ok || payload?.ok === false)
        return {
          ok: false,
          message: `AltusCorp website API returned ${response.status}.`,
        };
      const pageRecords = Array.isArray(payload?.data) ? payload.data : [];
      records.push(...pageRecords);
      const nextOffset = payload?.pagination?.nextOffset;
      if (
        !pageRecords.length ||
        nextOffset === null ||
        nextOffset === undefined ||
        nextOffset <= offset
      )
        break;
      offset = nextOffset;
    }
    if (!records.length)
      return {
        ok: true,
        message: "No AltusCorp website leads were returned.",
        imported: 0,
        updated: 0,
        skipped: 0,
      };

    let unsupportedInterests = 0;
    const candidates = records.flatMap((lead) => {
      const productCode = altusCorpProductCode(lead.interest);
      const product = productsByCode.get(productCode);
      const externalId = stringValue(lead.id);
      const email = normalizeLeadEmail(lead.email);
      const { firstName: suppliedFirstName, lastName } = splitLeadName(
        lead.name,
      );
      const firstName =
        suppliedFirstName || websiteLeadFallbackName(email ?? "", externalId);
      if (!productCode) {
        unsupportedInterests += 1;
        return [];
      }
      if (!product || !externalId) return [];
      const phone = stringValue(lead.phone) || null;
      return [
        {
          externalId,
          product,
          first_name: firstName,
          last_name: lastName || null,
          email,
          phone,
          phoneKey: normalizePhone(phone),
          emailKey: email,
          custom_data: {
            altuscorp_interest: stringValue(lead.interest),
            altuscorp_company: stringValue(lead.company),
            altuscorp_turnover: stringValue(lead.turnover),
            altuscorp_message: stringValue(lead.message),
            altuscorp_form: stringValue(lead.form),
            altuscorp_status: stringValue(lead.status),
            altuscorp_submitted_at: stringValue(lead.submittedAt),
          },
        },
      ];
    });
    const skipped = records.length - candidates.length;
    if (!candidates.length)
      return {
        ok: false,
        message:
          "No eligible AltusCorp leads found. Check that their interest matches the configured product rules.",
        skipped,
      };

    const junkLeadFilter = await filterJunkLeadCandidates(supabase, candidates);
    if (junkLeadFilter.error)
      return { ok: false, message: junkLeadFilter.error, skipped };
    const eligibleForSync = junkLeadFilter.candidates;
    if (!eligibleForSync.length)
      return {
        ok: true,
        message: `AltusCorp website sync completed. ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.`,
        imported: 0,
        updated: 0,
        skipped: skipped + junkLeadFilter.skipped,
      };

    const externalIds = [
      ...new Set(eligibleForSync.map((record) => record.externalId)),
    ];
    const { data: existing, error: existingError } = await supabase
      .from("leads")
      .select("id, external_id, custom_data")
      .eq("external_source", "altuscorp_website")
      .in("external_id", externalIds);
    if (existingError)
      return {
        ok: false,
        message:
          "Lead source tracking is unavailable. Run the external lead-source migration first.",
      };
    const existingByExternalId = new Map(
      (existing ?? []).map((lead) => [lead.external_id, lead.id]),
    );
    const existingCustomDataByLeadId = new Map(
      (existing ?? []).map((lead) => [
        lead.id,
        lead.custom_data && typeof lead.custom_data === "object" && !Array.isArray(lead.custom_data)
          ? lead.custom_data as Record<string, unknown>
          : {},
      ]),
    );
    const phoneKeys = [
      ...new Set(eligibleForSync.map((record) => record.phoneKey).filter(Boolean)),
    ];
    const { data: existingPhones, error: phoneError } = phoneKeys.length
      ? await supabase
          .from("leads")
          .select("id, phone_key")
          .in("phone_key", phoneKeys)
      : { data: [], error: null };
    if (phoneError)
      return {
        ok: false,
        message:
          "Phone uniqueness is unavailable. Run the unique lead phone migration first.",
      };
    const existingByPhoneKey = new Map(
      (existingPhones ?? [])
        .filter((lead) => lead.phone_key)
        .map((lead) => [lead.phone_key, lead.id]),
    );
    const seenPhoneKeys = new Set<string>();
    let phoneDuplicates = 0;
    const eligible = eligibleForSync.filter((record) => {
      if (!record.phoneKey) return true;
      const sourceLeadId = existingByExternalId.get(record.externalId);
      if (
        (existingByPhoneKey.get(record.phoneKey) &&
          existingByPhoneKey.get(record.phoneKey) !== sourceLeadId) ||
        seenPhoneKeys.has(record.phoneKey)
      ) {
        phoneDuplicates += 1;
        return false;
      }
      seenPhoneKeys.add(record.phoneKey);
      return true;
    });
    const newRecords = eligible.filter(
      (record) => !existingByExternalId.has(record.externalId),
    );
    const updateRecords = eligible.filter((record) =>
      existingByExternalId.has(record.externalId),
    );
    if (newRecords.length) {
      const { data: inserted, error: insertError } = await supabase
        .from("leads")
        .insert(
          newRecords.map(
            ({
              externalId,
              product,
              first_name,
              last_name,
              email,
              phone,
              custom_data,
            }) => ({
              first_name,
              last_name,
              email,
              phone,
              custom_data,
              product_id: product.id,
              created_by: userId,
              lead_database: "qualified_leads",
              external_source: "altuscorp_website",
              external_id: externalId,
            }),
          ),
        )
        .select("id");
      if (insertError) return { ok: false, message: insertError.message };
      if (inserted?.length) {
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert(
            inserted.map((lead) => ({
              lead_id: lead.id,
              activity_type: "lead_created",
              note: "Imported from AltusCorp website as a qualified lead.",
              metadata: {
                source: "altuscorp_website",
                lead_database: "qualified_leads",
              },
              created_by: userId,
            })),
          );
        if (activityError) return { ok: false, message: activityError.message };
      }
    }
    const updateResults = await Promise.all(
      updateRecords.map((record) => {
        const leadId = existingByExternalId.get(record.externalId)!;
        return supabase
          .from("leads")
          .update({
            first_name: record.first_name,
            last_name: record.last_name,
            email: record.email,
            phone: record.phone,
            custom_data: { ...(existingCustomDataByLeadId.get(leadId) ?? {}), ...record.custom_data },
            lead_database: "qualified_leads",
          })
          .eq("id", leadId);
      }),
    );
    const updateError = updateResults.find((result) => result.error)?.error;
    if (updateError) return { ok: false, message: updateError.message };
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: `AltusCorp website sync completed.${junkLeadFilter.skipped ? ` ${junkLeadFilter.skipped} Junk Lead record${junkLeadFilter.skipped === 1 ? " was" : "s were"} skipped.` : ""}${phoneDuplicates ? ` ${phoneDuplicates} duplicate phone record${phoneDuplicates === 1 ? " was" : "s were"} skipped.` : ""}${unsupportedInterests ? ` ${unsupportedInterests} lead${unsupportedInterests === 1 ? " had" : "s had"} an unmapped interest and ${unsupportedInterests === 1 ? "was" : "were"} skipped.` : ""}`,
      imported: newRecords.length,
      updated: updateRecords.length,
      skipped: skipped + junkLeadFilter.skipped + phoneDuplicates,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync AltusCorp website leads.",
    };
  }
}

export async function createManualLead(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>,
): Promise<{ ok: boolean; message: string }> {
  const user = presetUser ?? await requireUser();
  if (
    !user.roles.some((role) =>
      ["admin", "sales_executive", "sales_manager", "consultant", "ambassador"].includes(
        role,
      ),
    )
  )
    return { ok: false, message: "You do not have permission to add leads." };
  const firstName = String(formData.get("firstName") ?? "").trim();
  const lastName = String(formData.get("lastName") ?? "").trim();
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();
  const phone = String(formData.get("phone") ?? "").trim();
  const companyName = String(formData.get("companyName") ?? "").trim().slice(0, 160);
  const productIds = [...new Set(formData.getAll("productId").map(String).map((value) => value.trim()).filter(Boolean))];
  const productId = productIds[0] ?? "";
  const stageId = String(formData.get("stageId") ?? "");
  const ambassadorId = String(formData.get("ambassadorId") ?? "").trim();
  // Set when the lead came through "Add more details" (the manual-add flow's optional detail slider) —
  // extra custom fields entered there are seeded straight into custom_data at creation, same as company name.
  let extraCustomData: Record<string, string> = {};
  const customDataRaw = String(formData.get("customData") ?? "");
  if (customDataRaw) {
    try { const parsed = JSON.parse(customDataRaw); if (parsed && typeof parsed === "object") extraCustomData = Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k, String(v).trim()])); } catch { /* ignore malformed input */ }
  }
  if (
    !firstName ||
    firstName.length > 120 ||
    lastName.length > 120 ||
    email.length > 254 ||
    phone.length > 30 ||
    !productId ||
    productIds.length > 10
  )
    return {
      ok: false,
      message:
        "Enter a first name and choose up to ten products. Check the field lengths.",
    };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return { ok: false, message: "Enter a valid email address." };
  const supabase = createAdminClient();
  const { data: selectedProducts, error: productsError } = await supabase
    .from("lead_products")
    .select("id, code")
    .in("id", productIds)
    .eq("is_active", true)
    .order("code");
  const productsById = new Map((selectedProducts ?? []).map((product) => [product.id, product]));
  const product = productsById.get(productId);
  if (productsError || !product || productsById.size !== productIds.length)
    return { ok: false, message: "Choose active products." };
  if ([...productsById.values()].some((item) => item.code === "AMBASSADOR"))
    return { ok: false, message: "Add Ambassador product work through the Ambassador page, not here." };
  if (ambassadorId) {
    if (!user.roles.some((role) => ["admin", "sales_executive", "sales_manager"].includes(role)))
      return { ok: false, message: "Only an admin, Sales Executive, or Sales Manager can select an Ambassador for a new lead." };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ambassadorId))
      return { ok: false, message: "Choose a valid Ambassador." };
    const [roleResult, profileResult] = await Promise.all([
      supabase.from("user_roles").select("user_id").eq("user_id", ambassadorId).eq("role", "ambassador").maybeSingle(),
      supabase.from("profiles").select("id").eq("id", ambassadorId).eq("is_suspended", false).maybeSingle(),
    ]);
    if (roleResult.error || profileResult.error || !roleResult.data || !profileResult.data)
      return { ok: false, message: "Choose an active Ambassador." };
  }
  // Selecting an Ambassador routes the new lead straight to that Ambassador's own
  // CRM sales person, instead of the staff member who happened to type it in.
  let leadOwnerId = user.userId;
  if (ambassadorId) {
    const { data: resolvedOwnerId } = await supabase.rpc("resolve_ambassador_sales_owner", { target_ambassador_id: ambassadorId });
    if (resolvedOwnerId) leadOwnerId = resolvedOwnerId;
  }
  const routedToAmbassadorOwner = Boolean(ambassadorId) && leadOwnerId !== user.userId;
  if (stageId) {
    const { data: stage } = await supabase
      .from("lead_stages")
      .select("id")
      .eq("id", stageId)
      .eq("product_id", productId)
      .eq("is_active", true)
      .maybeSingle();
    if (!stage)
      return {
        ok: false,
        message: "Choose a stage that belongs to the selected product.",
      };
  }
  const assignedAt = new Date().toISOString();
  const { data: lead, error } = await supabase
    .from("leads")
    .insert({
      first_name: firstName,
      last_name: lastName || null,
      email: email || null,
      phone: phone || null,
      product_id: productId,
      stage_id: stageId || null,
      assigned_to: leadOwnerId,
      assigned_at: assignedAt,
      created_by: user.userId,
      lead_database: "leads",
      channel_partner_ids: ambassadorId ? [ambassadorId] : [],
      ...((companyName || Object.keys(extraCustomData).length) ? { custom_data: { ...extraCustomData, ...(companyName ? { company_name: companyName } : {}) } } : {}),
    })
    .select("id, assigned_to")
    .single();
  if (error || !lead)
    return {
      ok: false,
      message: error?.message || "Unable to create the lead.",
    };
  const { data: assignment } = await supabase
    .from("lead_product_assignments")
    .select("id, assigned_to")
    .eq("lead_id", lead.id)
    .eq("product_id", productId)
    .maybeSingle();
  const today = indiaToday();
  if (assignment) {
    await supabase
      .from("lead_product_assignments")
      .update({ focused_on: today, assignment_origin: "manual" })
      .eq("id", assignment.id);
  }
  const additionalProductIds = productIds.slice(1);
  if (additionalProductIds.length) {
    const { error: additionalError } = await supabase
      .from("lead_product_assignments")
      .insert(additionalProductIds.map((additionalProductId) => ({
        lead_id: lead.id,
        product_id: additionalProductId,
        assigned_to: assignment?.assigned_to ?? lead.assigned_to ?? user.userId,
        assigned_at: assignedAt,
        focused_on: today,
        assignment_origin: "manual",
        created_by: user.userId,
      })));
    if (additionalError)
      return { ok: false, message: `Lead was created, but the remaining product work could not be added: ${additionalError.message}` };
  }
  if (ambassadorId) {
    const { error: ambassadorError } = await supabase
      .from("lead_channel_partners")
      .insert({ lead_id: lead.id, ambassador_id: ambassadorId, assigned_by: user.userId, focused_on: today });
    if (ambassadorError)
      return { ok: false, message: `Lead was created, but the Ambassador could not be linked: ${ambassadorError.message}` };
  }
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: lead.id,
      lead_product_assignment_id: assignment?.id ?? null,
      activity_type: "lead_created",
      note: isAmbassadorWorkspace(user.roles)
        ? `Lead manually added by an Ambassador and routed to the Relationship Manager for ${[...productsById.values()].map((item) => item.code).join(", ")}.`
        : routedToAmbassadorOwner
        ? `Lead manually added and routed to the selected Ambassador's sales person for ${[...productsById.values()].map((item) => item.code).join(", ")}.`
        : `Lead manually added and assigned to the creating CRM user for ${[...productsById.values()].map((item) => item.code).join(", ")}.`,
      metadata: {
        source: "manual_lead_creation",
        assigned_to: assignment?.assigned_to ?? user.userId,
        product_ids: productIds,
        ambassador_id: ambassadorId || null,
      },
      created_by: user.userId,
    });
  if (activityError) return { ok: false, message: activityError.message };
  if (routedToAmbassadorOwner) await notifyLeadAssignment({ userId: leadOwnerId, count: 1, source: "manual" });
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/uncategorized-leads");
  if (ambassadorId) revalidatePath("/dashboard/my-ambassador");
  if (isAmbassadorWorkspace(user.roles)) revalidatePath("/dashboard");
  return {
    ok: true,
    message: isAmbassadorWorkspace(user.roles)
      ? "Lead created and routed to your Relationship Manager."
      : routedToAmbassadorOwner
      ? "Lead created and routed to the selected Ambassador's sales person. An admin can reassign it later if needed."
      : "Lead created and assigned to you.",
  };
}

export async function manuallyAssignLeads(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const isAdmin = user.roles.includes("admin");
  const isSalesManager = user.roles.includes("sales_manager");
  if (!isAdmin && !isSalesManager)
    throw new Error("Only an admin or Sales Manager can reassign leads.");
  const { userId } = user;
  const assigneeId = String(formData.get("assigneeId") ?? "");
  const assignmentIds = [
    ...new Set(formData.getAll("assignmentId").map(String).filter(Boolean)),
  ];
  if (!assigneeId || !assignmentIds.length || assignmentIds.length > 100)
    throw new Error(
      "Choose a user and one or more product assignments to assign.",
    );

  // Managers can update ownership only after this action confirms that both
  // the destination user and every selected assignment belong to their team.
  // The service client is intentionally used only after those checks because
  // the normal row policy lets a user update an assignment only while it
  // remains assigned to them.
  const supabase = createAdminClient();

  // Preserve the lead, product work and full audit trail. Only release the
  // selected product work so the existing round-robin process sees it as
  // available in the unassigned pool again.
  if (assigneeId === UNASSIGNED_POOL_VALUE) {
    if (!isAdmin) {
      throw new Error("Only an admin can return leads to the unassigned pool.");
    }

    const { data: assignments, error: assignmentsError } = await supabase
      .from("lead_product_assignments")
      .select("id, lead_id, product_id")
      .in("id", assignmentIds);
    if (
      assignmentsError ||
      !assignments?.length ||
      assignments.length !== assignmentIds.length
    ) {
      throw new Error("The selected product assignments are no longer available.");
    }

    const { data: releasedAssignments, error: releaseError } = await supabase
      .from("lead_product_assignments")
      .update({
        assigned_to: null,
        assigned_at: null,
        focused_on: null,
        next_follow_up_at: null,
        assignment_origin: "released",
      })
      .in(
        "id",
        assignments.map((assignment) => assignment.id),
      )
      .select("id");
    if (releaseError || releasedAssignments?.length !== assignments.length) {
      throw new Error(
        releaseError?.message ??
          "One or more leads changed before they could be returned to the unassigned pool.",
      );
    }

    const { error: activityError } = await supabase
      .from("lead_activities")
      .insert(
        assignments.map((assignment) => ({
          lead_id: assignment.lead_id,
          lead_product_assignment_id: assignment.id,
          activity_type: "lead_released",
          note: "Returned to the unassigned pool.",
          metadata: {
            released_by: userId,
            source: "manual_assignment",
            product_id: assignment.product_id,
          },
          created_by: userId,
        })),
      );
    if (activityError) throw new Error(activityError.message);

    revalidatePath("/dashboard/leads");
    revalidatePath("/dashboard/dnd-master");
    revalidatePath("/dashboard/old-graduate-master");
    revalidatePath("/dashboard/my-ambassador");
    revalidatePath("/dashboard/uncategorized-leads");
    return;
  }

  let teamMemberIds = new Set<string>();
  if (!isAdmin) {
    teamMemberIds = new Set(await getSalesManagerTeamMemberIds(userId));
    if (!teamMemberIds.size) throw new Error("You do not have a configured sales team.");
    if (assigneeId !== userId && !teamMemberIds.has(assigneeId)) {
      throw new Error("You can assign leads only to yourself or a member of your sales team.");
    }
  }
  const [
    { data: profile, error: profileError },
    { data: roles, error: rolesError },
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, is_suspended, first_name, last_name, full_name")
      .eq("id", assigneeId)
      .single(),
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", assigneeId)
      .in("role", ["sales_executive", "sales_manager", "consultant", "admin"]),
  ]);
  if (
    profileError ||
    !profile ||
    profile.is_suspended ||
    rolesError ||
    !roles?.length
  )
    throw new Error("Choose an active eligible sales user.");

  const { data: assignments, error: assignmentsError } = await supabase
    .from("lead_product_assignments")
    .select(
      "id, lead_id, product_id, assigned_to, is_ambassador, ambassador_user_id, product:lead_products(code), stage:lead_stages(name), lead:leads(first_name, last_name)",
    )
    .in("id", assignmentIds);
  if (assignmentsError || !assignments?.length || assignments.length !== assignmentIds.length)
    throw new Error(
      "The selected product assignments are no longer available.",
    );
  // A manager may move around any work that's currently theirs, unassigned, or already held by one of
  // their own team members — i.e. anything inside their team — not work held by someone outside it. This
  // now also covers an Ambassador's own record: a manager may hand that off within their team too, which
  // cascades the Ambassador's referred leads to the new owner below.
  if (
    !isAdmin &&
    assignments.some(
      (assignment) =>
        assignment.assigned_to !== userId &&
        assignment.assigned_to !== null &&
        !teamMemberIds.has(assignment.assigned_to),
    )
  )
    throw new Error("You can only assign product work that is currently assigned to you, unassigned, or held by one of your team members.");
  const assignedAt = new Date().toISOString();
  const focusedOn = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  let assignmentUpdate = supabase
    .from("lead_product_assignments")
    .update({
      assigned_to: assigneeId,
      assigned_at: assignedAt,
      focused_on: focusedOn,
      assignment_origin: "manual",
    })
    .in(
      "id",
      assignments.map((assignment) => assignment.id),
    )
    .select("id");
  if (!isAdmin) {
    const allowedOwnerIds = [userId, ...teamMemberIds];
    assignmentUpdate = assignmentUpdate.or(`assigned_to.in.(${allowedOwnerIds.join(",")}),assigned_to.is.null`);
  }
  const { data: updatedAssignments, error } = await assignmentUpdate;
  if (error || updatedAssignments?.length !== assignments.length)
    throw new Error(error?.message ?? "One or more leads changed before they could be assigned.");
  const assigneeName =
    profile.full_name ||
    [profile.first_name, profile.last_name].filter(Boolean).join(" ") ||
    "a sales user";
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert(
      assignments.map((assignment) => ({
        lead_id: assignment.lead_id,
        lead_product_assignment_id: assignment.id,
        activity_type: "assigned",
        note: `Product work assigned to ${assigneeName}.`,
        metadata: {
          assigned_to: assigneeId,
          assigned_to_name: assigneeName,
          product_id: assignment.product_id,
        },
        created_by: userId,
      })),
    );
  if (activityError) throw new Error(activityError.message);

  // Reassigning an Ambassador's own record also moves their referred leads: any lead shared with that
  // Ambassador (lead_channel_partners) whose active product work still follows the Ambassador's previous
  // relationship manager moves to the new one too. A lead already manually diverted to someone else keeps
  // that owner — its assigned_to no longer matches the old manager, so it's left alone by design.
  const ambassadorAssignments = assignments.filter((assignment) => assignment.is_ambassador && assignment.ambassador_user_id);
  for (const assignment of ambassadorAssignments) {
    const ambassadorId = assignment.ambassador_user_id!;
    const previousOwnerId = assignment.assigned_to;
    const { data: sharedLeads, error: sharedLeadsError } = await supabase
      .from("lead_channel_partners")
      .select("lead_id")
      .eq("ambassador_id", ambassadorId);
    if (sharedLeadsError) throw new Error("The Ambassador was reassigned, but their referred leads could not be looked up.");
    const sharedLeadIds = (sharedLeads ?? []).map((row) => row.lead_id);
    if (sharedLeadIds.length && previousOwnerId) {
      const { error: cascadeError } = await supabase
        .from("lead_product_assignments")
        .update({ assigned_to: assigneeId, assigned_at: assignedAt, focused_on: focusedOn, assignment_origin: "manual" })
        .in("lead_id", sharedLeadIds)
        .eq("assigned_to", previousOwnerId)
        .eq("is_active", true);
      if (cascadeError) throw new Error("The Ambassador was reassigned, but their referred leads could not be moved to the new owner.");
    }
    const { error: managerError } = await supabase
      .from("ambassador_relationship_managers")
      .upsert(
        { ambassador_id: ambassadorId, crm_user_id: assigneeId, assigned_by: userId, updated_at: assignedAt },
        { onConflict: "ambassador_id" },
      );
    if (managerError) throw new Error("The Ambassador was reassigned, but their saved relationship manager could not be updated.");
  }

  await notifyLeadAssignment({
    userId: assigneeId,
    count: assignments.length,
    source: "manual",
  });
  await Promise.all(
    assignments.map(async (assignment) => {
      const stage = Array.isArray(assignment.stage)
        ? assignment.stage[0]
        : assignment.stage;
      const product = Array.isArray(assignment.product)
        ? assignment.product[0]
        : assignment.product;
      const lead = Array.isArray(assignment.lead)
        ? assignment.lead[0]
        : assignment.lead;
      if (
        !stage?.name ||
        !product?.code ||
        !/^pre\s*(pso|bsso)$/i.test(stage.name)
      )
        return;
      await notifyPaidPreStageLead({
        userId: assigneeId,
        leadName: [lead?.first_name, lead?.last_name].filter(Boolean).join(" "),
        productCode: product.code,
        stageName: stage.name,
        assignmentId: assignment.id,
      });
    }),
  );
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/dnd-master");
  revalidatePath("/dashboard/old-graduate-master");
  revalidatePath("/dashboard/my-ambassador");
  revalidatePath("/dashboard/uncategorized-leads");
}

/** Claim a currently-unassigned product work record — the "Assign to me" action from Global Search. Unlike
 * manuallyAssignLeads (reassigning work someone already has), this only ever touches work with no owner yet,
 * so any sales-side user may use it: to themselves, a Sales Manager to themselves or their own team, and an
 * admin to anyone. The `.is("assigned_to", null)` on the write makes two people claiming at once race-safe —
 * only one update actually matches a row. */
export async function claimUnassignedLeadAssignment(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const isAdmin = user.roles.includes("admin");
  const isSalesManager = user.roles.includes("sales_manager");
  const canClaimLeads = isAdmin || isSalesManager || user.roles.some((role) => role === "sales_executive" || role === "consultant");
  if (!canClaimLeads) throw new Error("You do not have permission to claim leads.");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const assigneeId = String(formData.get("assigneeId") ?? "") || user.userId;
  if (!assignmentId) throw new Error("Choose a product work record to claim.");

  const supabase = createAdminClient();
  if (!isAdmin && assigneeId !== user.userId) {
    if (!isSalesManager) throw new Error("You can only assign an unassigned lead to yourself.");
    const teamMemberIds = new Set(await getSalesManagerTeamMemberIds(user.userId));
    if (!teamMemberIds.has(assigneeId)) throw new Error("You can assign leads only to yourself or a member of your sales team.");
  }

  const [
    { data: profile, error: profileError },
    { data: roles, error: rolesError },
  ] = await Promise.all([
    supabase.from("profiles").select("id, is_suspended, first_name, last_name, full_name").eq("id", assigneeId).single(),
    supabase.from("user_roles").select("role").eq("user_id", assigneeId).in("role", ["sales_executive", "sales_manager", "consultant", "admin"]),
  ]);
  if (profileError || !profile || profile.is_suspended || rolesError || !roles?.length)
    throw new Error("Choose an active eligible sales user.");

  const { data: assignment, error: assignmentError } = await supabase
    .from("lead_product_assignments")
    .select("id, lead_id, product_id, assigned_to, is_ambassador, product:lead_products(code), lead:leads(first_name, last_name)")
    .eq("id", assignmentId)
    .single();
  if (assignmentError || !assignment) throw new Error("This product work record is no longer available.");
  if (assignment.assigned_to) throw new Error("This lead has already been assigned to someone.");
  if (assignment.is_ambassador && !isAdmin) throw new Error("Only an admin can assign an Ambassador.");

  const assignedAt = new Date().toISOString();
  const focusedOn = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const { data: claimed, error: claimError } = await supabase
    .from("lead_product_assignments")
    .update({ assigned_to: assigneeId, assigned_at: assignedAt, focused_on: focusedOn, assignment_origin: "manual" })
    .eq("id", assignmentId)
    .is("assigned_to", null)
    .select("id");
  if (claimError) throw new Error(claimError.message);
  if (!claimed?.length) throw new Error("Someone else just claimed this lead.");

  const assigneeName = profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "a sales user";
  const lead = Array.isArray(assignment.lead) ? assignment.lead[0] : assignment.lead;
  const { error: activityError } = await supabase.from("lead_activities").insert({
    lead_id: assignment.lead_id,
    lead_product_assignment_id: assignmentId,
    activity_type: "assigned",
    note: `Claimed from Global Search and assigned to ${assigneeName}.`,
    metadata: { assigned_to: assigneeId, assigned_to_name: assigneeName, product_id: assignment.product_id },
    created_by: user.userId,
  });
  if (activityError) throw new Error(activityError.message);
  await notifyLeadAssignment({ userId: assigneeId, count: 1, source: "manual" });
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/uncategorized-leads");
  return { ok: true, message: `Assigned to ${assigneeName}.`, leadName: [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") };
}

export async function deleteLeads(
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  await requireAdmin();
  const assignmentIds = [
    ...new Set(formData.getAll("assignmentId").map(String).filter(Boolean)),
  ];
  if (!assignmentIds.length || assignmentIds.length > 100)
    return { ok: false, message: "Select between 1 and 100 leads to delete." };
  const supabase = await createClient();
  const { data: assignments, error: assignmentsError } = await supabase
    .from("lead_product_assignments")
    .select("lead_id")
    .in("id", assignmentIds);
  if (assignmentsError) return { ok: false, message: assignmentsError.message };
  const leadIds = [
    ...new Set((assignments ?? []).map((assignment) => assignment.lead_id)),
  ];
  if (!leadIds.length)
    return {
      ok: false,
      message: "The selected leads are no longer available.",
    };
  const { error } = await supabase.from("leads").delete().in("id", leadIds);
  if (error) return { ok: false, message: error.message };
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/uncategorized-leads");
  return {
    ok: true,
    message: `${leadIds.length} lead${leadIds.length === 1 ? "" : "s"} deleted.`,
  };
}

async function assignmentProductCode(
  supabase: ReturnType<typeof createAdminClient>,
  assignmentId: string,
) {
  const { data } = await supabase
    .from("lead_product_assignments")
    .select("product:lead_products(code)")
    .eq("id", assignmentId)
    .maybeSingle();
  const product = Array.isArray(data?.product)
    ? data?.product[0]
    : data?.product;
  return product?.code ?? null;
}

export async function sendEmailToLead(
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const subject = String(formData.get("subject") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  if (!subject || !body)
    return { ok: false, message: "Enter a subject and a message." };
  if (subject.length > 200 || body.length > 10000)
    return { ok: false, message: "The subject or message is too long." };
  try {
    const { supabase, userId } = await getEditableLead(leadId, assignmentId);
    const [{ data: lead, error }, productCode] = await Promise.all([
      supabase.from("leads").select("email").eq("id", leadId).single(),
      assignmentProductCode(supabase, assignmentId),
    ]);
    if (error || !lead?.email)
      return { ok: false, message: "This lead has no email address." };
    await sendEmailWithUserSmtp(userId, {
      to: lead.email,
      subject,
      text: body,
    });
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "email",
      note: `Email sent to ${lead.email}: ${subject}`,
      metadata: {
        channel: "email",
        direction: "sent",
        to: lead.email,
        subject,
        body,
        product_code: productCode,
      },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: `Email sent to ${lead.email}.` };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error ? error.message : "The email could not be sent.",
    };
  }
}

export async function listTemplatesForAssignment(
  assignmentId: string,
  channel: "email" | "whatsapp",
): Promise<(MessageTemplate & { matchesStage: boolean })[]> {
  await requireUser();
  const supabase = createAdminClient();
  const { data: assignment } = await supabase
    .from("lead_product_assignments")
    .select("product_id, stage_id")
    .eq("id", assignmentId)
    .maybeSingle();
  if (!assignment) return [];
  const { data } = await supabase
    .from("lead_message_templates")
    .select(
      "id, product_id, stage_id, channel, name, subject, body, created_by, stage:lead_stages(name)",
    )
    .eq("product_id", assignment.product_id)
    .eq("channel", channel)
    .order("created_at");
  return (data ?? []).map((template) => {
    const stage = Array.isArray(template.stage)
      ? template.stage[0]
      : template.stage;
    return {
      id: template.id,
      product_id: template.product_id,
      stage_id: template.stage_id,
      stage_name: stage?.name ?? null,
      channel: template.channel as "email" | "whatsapp",
      name: template.name,
      subject: template.subject,
      body: template.body,
      created_by: template.created_by,
      matchesStage:
        !template.stage_id || template.stage_id === assignment.stage_id,
    };
  });
}

export async function logWhatsappMessage(
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const body = String(formData.get("body") ?? "").trim();
  if (!body) return { ok: false, message: "Write a message first." };
  try {
    const { supabase, userId } = await getEditableLead(leadId, assignmentId);
    const [{ data: lead }, productCode] = await Promise.all([
      supabase.from("leads").select("phone").eq("id", leadId).single(),
      assignmentProductCode(supabase, assignmentId),
    ]);
    const { error } = await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "whatsapp_message",
      note: `WhatsApp message to ${lead?.phone ?? "lead"}`,
      metadata: {
        channel: "whatsapp",
        direction: "sent",
        to: lead?.phone ?? null,
        body,
        product_code: productCode,
      },
      created_by: userId,
    });
    if (error) return { ok: false, message: error.message };
    revalidatePath("/dashboard/leads");
    return { ok: true, message: "WhatsApp opened and recorded in Activity." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "The message could not be recorded.",
    };
  }
}

export async function addLeadProductAssignment(formData: FormData) {
  const { userId } = await requireAdmin();
  const leadId = String(formData.get("leadId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  const assigneeId = String(formData.get("assigneeId") ?? "");
  if (!leadId || !productId) throw new Error("Choose one lead and a product.");
  const supabase = await createClient();
  const { data: product, error: productError } = await supabase
    .from("lead_products")
    .select("id, code")
    .eq("id", productId)
    .eq("is_active", true)
    .single();
  if (productError || !product) throw new Error("Choose an active product.");
  if (assigneeId) {
    const [{ data: profile }, { data: roles }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, is_suspended")
        .eq("id", assigneeId)
        .single(),
      supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", assigneeId)
        .in("role", ["sales_executive", "sales_manager", "consultant", "admin"]),
    ]);
    if (!profile || profile.is_suspended || !roles?.length)
      throw new Error("Choose an active eligible sales user.");
  }
  const { data: assignment, error } = await supabase
    .from("lead_product_assignments")
    .insert({
      lead_id: leadId,
      product_id: productId,
      assigned_to: assigneeId || null,
      assigned_at: assigneeId ? new Date().toISOString() : null,
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505")
      throw new Error(`This lead already has ${product.code} work assigned.`);
    throw new Error(error.message);
  }
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignment.id,
      activity_type: "product_added",
      note: `${product.code} product work added${assigneeId ? " and assigned" : ""}.`,
      metadata: { product_id: productId, assigned_to: assigneeId || null },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  if (assigneeId)
    await notifyLeadAssignment({
      userId: assigneeId,
      count: 1,
      source: "manual",
    });
  revalidatePath("/dashboard/leads");
}

export async function addProductToMyLead(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const sourceAssignmentId = String(formData.get("sourceAssignmentId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  if (!leadId || !sourceAssignmentId || !productId)
    throw new Error("Choose a product to add.");
  const { supabase, userId } = await getEditableLead(
    leadId,
    sourceAssignmentId,
  );
  const { data: product, error: productError } = await supabase
    .from("lead_products")
    .select("id, code")
    .eq("id", productId)
    .eq("is_active", true)
    .single();
  if (productError || !product) throw new Error("Choose an active product.");
  if (product.code === "AMBASSADOR") throw new Error("Add Ambassador product work through the Ambassador page, not here.");
  const { data: assignment, error } = await supabase
    .from("lead_product_assignments")
    .insert({
      lead_id: leadId,
      product_id: productId,
      assigned_to: userId,
      assigned_at: new Date().toISOString(),
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505")
      throw new Error(`This lead already has ${product.code} product work.`);
    throw new Error(error.message);
  }
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignment.id,
      activity_type: "product_added",
      note: `${product.code} product work added by the assigned CRM user.`,
      metadata: {
        product_id: productId,
        source_assignment_id: sourceAssignmentId,
      },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

// Adds another product from the Details tab without changing ownership. This
// allows an admin, Sales Manager, or the assigned Sales Executive to keep a
// lead's existing product work and create an additional product work record.
export async function addProductToLeadDetails(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const leadId = String(formData.get("leadId") ?? "");
  const sourceAssignmentId = String(formData.get("sourceAssignmentId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  if (!leadId || !sourceAssignmentId || !productId)
    throw new Error("Choose a product to add.");

  const { supabase, lead: sourceAssignment, userId } = await getEditableLead(
    leadId,
    sourceAssignmentId,
    verifiedMobileUser(presetUser),
  );
  const { data: product, error: productError } = await supabase
    .from("lead_products")
    .select("id, code")
    .eq("id", productId)
    .eq("is_active", true)
    .single();
  if (productError || !product) throw new Error("Choose an active product.");
  const { data: removed, error: removedError } = await supabase.from("lead_product_assignments")
    .select("id, assigned_to, is_active, removed_from_crm").eq("lead_id", leadId).eq("product_id", productId).maybeSingle();
  if (removedError && removedError.code !== "42703" && removedError.code !== "PGRST204") throw new Error(removedError.message);
  if (removed && !removed.is_active && removed.removed_from_crm) {
    const actor = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
    const team = actor.roles.includes("sales_manager") ? await getSalesManagerTeamMemberIds(actor.userId) : [];
    if (!actor.roles.includes("admin") && removed.assigned_to !== actor.userId && !team.includes(removed.assigned_to ?? "")) throw new Error("Only the product owner, their manager, or an admin can restore this product.");
    const { error } = await supabase.from("lead_product_assignments").update({ is_active: true, removed_from_crm: false, updated_at: new Date().toISOString() }).eq("id", removed.id).eq("is_active", false).eq("removed_from_crm", true);
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard/leads");
    revalidatePath("/dashboard/team-leads");
    return;
  }

  const { data: assignment, error: assignmentError } = await supabase
    .from("lead_product_assignments")
    .insert({
      lead_id: leadId,
      product_id: productId,
      assigned_to: sourceAssignment.assigned_to ?? userId,
      assigned_at: new Date().toISOString(),
      created_by: userId,
    })
    .select("id")
    .single();
  if (assignmentError) {
    if (assignmentError.code === "23505")
      throw new Error(`This lead already has ${product.code} product work.`);
    throw new Error(assignmentError.message);
  }

  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignment.id,
      activity_type: "product_added",
      note: `${product.code} product work added from Lead Details.`,
      metadata: { product_id: productId, source_assignment_id: sourceAssignmentId },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

// presetUser lets a caller that has already authenticated outside the cookie-based web session
// (currently: the mobile Bearer-token API routes under app/api/mobile/*) reuse this exact same
// ownership/scope check instead of re-deriving it — requireUser() only works against a cookie
// session, so it cannot run inside a request authenticated by a bearer token.
async function getEditableLead(leadId: string, assignmentId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const user = presetUser ?? await requireUser();
  if (
    !user.roles.includes("admin") &&
    !user.roles.some(
      (role) => role === "sales_executive" || role === "sales_manager" || role === "ambassador",
    )
  )
    throw new Error("You do not have permission to update leads.");
  if (!assignmentId)
    throw new Error("Choose the product work record to update.");
  const supabase = createAdminClient();
  const [{ data: lead, error }, { data: assignment, error: assignmentError }] =
    await Promise.all([
      supabase.from("leads").select("id, phone, email").eq("id", leadId).single(),
      supabase
        .from("lead_product_assignments")
        .select("id, lead_id, product_id, assigned_to")
        .eq("id", assignmentId)
        .eq("lead_id", leadId)
        .single(),
    ]);
  if (error || !lead || assignmentError || !assignment)
    throw new Error(
      "This product work record is no longer available to update.",
    );
  const isDirectAssignee = assignment.assigned_to === user.userId;
  const isManagerTeamAssignee =
    !user.roles.includes("admin") &&
    !isDirectAssignee &&
    user.roles.includes("sales_manager") &&
    Boolean(assignment.assigned_to) &&
    (await getSalesManagerTeamMemberIds(user.userId)).includes(assignment.assigned_to!);
  let isSelectedChannelPartner = false;
  if (!user.roles.includes("admin") && !isDirectAssignee && isAmbassadorWorkspace(user.roles)) {
    const { data: partner, error: partnerError } = await supabase
      .from("lead_channel_partners")
      .select("lead_id")
      .eq("lead_id", leadId)
      .eq("ambassador_id", user.userId)
      .maybeSingle();
    if (partnerError)
      throw new Error("Channel Partner access is not available. Run the latest Channel Partner migration first.");
    isSelectedChannelPartner = Boolean(partner);
  }
  if (!user.roles.includes("admin") && !isDirectAssignee && !isManagerTeamAssignee && !isSelectedChannelPartner)
    throw new Error("You can update only product work assigned to you or a member of your team.");
  return { supabase, lead: assignment, contact: lead, userId: user.userId };
}

export async function saveLeadChannelPartners(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  if (isAmbassadorWorkspace(user.roles)) return { ok: false, message: "Ambassadors cannot change Channel Partner selections." };
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const ids = [...new Set(formData.getAll("ambassadorIds").map(String))];
  if (ids.length > 100 || ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id))) return { ok: false, message: "Choose valid Ambassadors." };
  const { supabase, lead: assignment } = await getEditableLead(leadId, assignmentId, user);
  if (ids.length) {
    const [roles, profiles] = await Promise.all([
      supabase.from("user_roles").select("user_id").eq("role", "ambassador").in("user_id", ids),
      supabase.from("profiles").select("id").eq("is_suspended", false).in("id", ids),
    ]);
    if (roles.error || profiles.error || ids.some((id) => !roles.data?.some((row) => row.user_id === id) || !profiles.data?.some((row) => row.id === id))) return { ok: false, message: "Choose active Ambassadors." };
  }
  const { data: existingPartners, error: existingError } = await supabase
    .from("lead_channel_partners")
    .select("ambassador_id")
    .eq("lead_id", leadId);
  if (existingError)
    return { ok: false, message: "Channel Partners could not be saved. Run the latest Channel Partner migration in Supabase, then retry." };
  const existingIds = new Set((existingPartners ?? []).map((partner) => partner.ambassador_id));
  const selectedIds = new Set(ids);
  const removedIds = [...existingIds].filter((id) => !selectedIds.has(id));
  const addedIds = ids.filter((id) => !existingIds.has(id));
  if (removedIds.length) {
    const { error } = await supabase.from("lead_channel_partners").delete().eq("lead_id", leadId).in("ambassador_id", removedIds);
    if (error) return { ok: false, message: "Channel Partners could not be updated. Please retry." };
  }
  if (addedIds.length) {
    const { error } = await supabase.from("lead_channel_partners").insert(addedIds.map((ambassadorId) => ({
      lead_id: leadId,
      ambassador_id: ambassadorId,
      assigned_by: user.userId,
      focused_on: indiaToday(),
    })));
    if (error) return { ok: false, message: "Channel Partners could not be updated. Please retry." };
  }
  // A newly linked Ambassador routes this product work to that Ambassador's own CRM sales
  // person, same as picking an Ambassador when the lead is first created. An admin can still
  // reassign it afterwards through the normal reassignment tools.
  let routedToAmbassadorOwner = false;
  for (const ambassadorId of addedIds) {
    const { data: resolvedOwnerId } = await supabase.rpc("resolve_ambassador_sales_owner", { target_ambassador_id: ambassadorId });
    if (!resolvedOwnerId || resolvedOwnerId === assignment.assigned_to) continue;
    const assignedAt = new Date().toISOString();
    const { error: routeError } = await supabase
      .from("lead_product_assignments")
      .update({ assigned_to: resolvedOwnerId, assigned_at: assignedAt, focused_on: indiaToday(), assignment_origin: "manual" })
      .eq("id", assignmentId);
    if (routeError) return { ok: false, message: "Channel Partners were saved, but routing to the Ambassador's sales person failed. Please reassign manually." };
    await supabase.from("leads").update({ assigned_to: resolvedOwnerId, assigned_at: assignedAt }).eq("id", leadId);
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "assigned",
      note: "Routed to the linked Ambassador's sales person.",
      metadata: { assigned_to: resolvedOwnerId, ambassador_id: ambassadorId, source: "ambassador_channel_partner" },
      created_by: user.userId,
    });
    await notifyLeadAssignment({ userId: resolvedOwnerId, count: 1, source: "manual" });
    routedToAmbassadorOwner = true;
    break;
  }
  // Keep the original lightweight field in sync for older displays and exports.
  const { error: legacyError } = await supabase.from("leads").update({ channel_partner_ids: ids }).eq("id", leadId);
  if (legacyError && !["42703", "PGRST204"].includes(legacyError.code ?? ""))
    return { ok: false, message: "Channel Partners were saved, but the lead display could not be refreshed. Please reload the page." };
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/products", "layout");
  return { ok: true, message: routedToAmbassadorOwner ? "Channel Partners saved and the lead was routed to the Ambassador's sales person." : "Channel Partners saved." };
}

export async function saveLeadSeniorAmbassador(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  if (isAmbassadorWorkspace(user.roles)) return { ok: false, message: "Ambassadors cannot change Senior Ambassador selections." };
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const seniorAmbassadorId = String(formData.get("seniorAmbassadorId") ?? "").trim();
  if (seniorAmbassadorId && !/^[0-9a-f-]{36}$/i.test(seniorAmbassadorId)) return { ok: false, message: "Choose a valid Senior Ambassador." };
  const { supabase } = await getEditableLead(leadId, assignmentId);
  if (seniorAmbassadorId) {
    const [roles, profiles] = await Promise.all([
      supabase.from("user_roles").select("user_id").eq("role", "ambassador").eq("user_id", seniorAmbassadorId),
      supabase.from("profiles").select("id").eq("id", seniorAmbassadorId).eq("is_suspended", false),
    ]);
    if (roles.error || profiles.error || !roles.data?.length || !profiles.data?.length)
      return { ok: false, message: "Choose an active Ambassador." };
    const { error } = await supabase.from("lead_senior_ambassadors").upsert({
      lead_id: leadId,
      senior_ambassador_id: seniorAmbassadorId,
      selected_by: user.userId,
      selected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    if (error) return { ok: false, message: "Senior Ambassador could not be saved. Run the latest database migration, then retry." };
  } else {
    const { error } = await supabase.from("lead_senior_ambassadors").delete().eq("lead_id", leadId);
    if (error && !["42P01", "PGRST205"].includes(error.code ?? "")) return { ok: false, message: "Senior Ambassador could not be cleared. Please retry." };
  }
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  revalidatePath("/dashboard/my-ambassador");
  revalidatePath("/dashboard");
  return { ok: true, message: seniorAmbassadorId ? "Senior Ambassador saved." : "Senior Ambassador cleared." };
}

export async function createLeadActivity(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const activityType = String(formData.get("activityType") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();
  const allowedActivityTypes = ["offline_meeting", "online_meeting"];
  if (!leadId || !allowedActivityTypes.includes(activityType))
    throw new Error("Choose a valid meeting activity.");
  if (!note || note.length > 2000)
    throw new Error("Write a meeting note of up to 2,000 characters.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const { error } = await supabase.from("lead_activities").insert({
    lead_id: leadId,
    lead_product_assignment_id: assignmentId,
    activity_type: activityType,
    note,
    metadata: { source: "manual_meeting" },
    created_by: userId,
  });
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}
export async function createLeadNote(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>, actorSource?: string) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (!leadId || !note || note.length > 2000)
    throw new Error("Write a note of up to 2,000 characters.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId, presetUser);
  const { error } = await supabase.from("lead_activities").insert({
    lead_id: leadId,
    lead_product_assignment_id: assignmentId,
    activity_type: "note",
    note,
    created_by: userId,
    source: actorSource ?? (presetUser ? "mobile" : null),
  });
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

export async function updateLeadNote(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const activityId = String(formData.get("activityId") ?? "");
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  if (!activityId || !note || note.length > 2000)
    return { ok: false, message: "Write a note of up to 2,000 characters." };
  const viewer = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const { supabase, userId } = await getEditableLead(leadId, assignmentId, viewer);
  const { data: existing, error: existingError } = await supabase
    .from("lead_activities")
    .select("id, activity_type")
    .eq("id", activityId)
    .eq("lead_id", leadId)
    .maybeSingle();
  if (existingError || !existing) return { ok: false, message: "This note is no longer available to edit." };
  if (existing.activity_type !== "note") return { ok: false, message: "Only a note can be edited." };
  const { error } = await supabase
    .from("lead_activities")
    .update({ note, edited_at: new Date().toISOString(), edited_by: userId, edited_by_name: viewer.displayName })
    .eq("id", activityId);
  if (error) return { ok: false, message: error.code === "42703" ? "Run the latest note-editing migration (edited_at/edited_by) in Supabase first." : error.message };
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  return { ok: true, message: "Note updated." };
}

/** True when the viewer may merge this lead: an admin always can; otherwise every active
 * product assignment on the lead must be theirs, or a team member's if they manage a team.
 * A lead with no active assignment (fully unassigned) can only be merged by an admin. */
async function canMergeLead(
  supabase: ReturnType<typeof createAdminClient>,
  leadId: string,
  user: Awaited<ReturnType<typeof requireUser>>,
) {
  if (user.roles.includes("admin")) return true;
  const { data: assignments, error } = await supabase
    .from("lead_product_assignments")
    .select("assigned_to")
    .eq("lead_id", leadId)
    .eq("is_active", true);
  if (error) throw new Error("Unable to check merge permission for this lead.");
  if (!assignments?.length) return false;
  const team = user.roles.includes("sales_manager") ? await getSalesManagerTeamMemberIds(user.userId) : [];
  return assignments.every(
    (assignment) => assignment.assigned_to === user.userId || (!!assignment.assigned_to && team.includes(assignment.assigned_to)),
  );
}

export type MergeLeadCandidate = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  products: string[];
};

/** Lets a sales person, their manager, or an admin find another lead to merge the given
 * one into, by name/phone/email. Excludes the lead itself and anything already merged away. */
export async function searchLeadMergeCandidates(leadId: string, query: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<MergeLeadCandidate[]> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const term = query.trim();
  if (!leadId || term.length < 2) return [];
  const supabase = createAdminClient();
  const { data: rows, error } = await supabase
    .from("leads")
    .select("id, first_name, last_name, phone, email, lead_product_assignments(product_id, is_active, lead_products(name))")
    .is("merged_into_lead_id", null)
    .neq("id", leadId)
    .or(`first_name.ilike.%${term}%,last_name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%`)
    .limit(25);
  if (error) throw new Error("Unable to search for leads to merge.");
  const eligible = await Promise.all(
    (rows ?? []).map(async (row) => ({ row, ok: await canMergeLead(supabase, row.id, user) })),
  );
  return eligible
    .filter((item) => item.ok)
    .map(({ row }) => ({
      id: row.id,
      name: [row.first_name, row.last_name].filter(Boolean).join(" "),
      phone: row.phone,
      email: row.email,
      products: [
        ...new Set(
          (row.lead_product_assignments ?? [])
            .filter((assignment) => assignment.is_active)
            .map((assignment) => (assignment.lead_products as unknown as { name: string } | null)?.name)
            .filter((name): name is string => Boolean(name)),
        ),
      ],
    }));
}

/** Merges `absorbedLeadId` into `primaryLeadId`: the primary keeps its own identity and
 * stays open; the absorbed lead's differing contact details are added to the primary as a
 * secondary contact, its product assignments and activity history move onto the primary
 * (so the timeline reads as one, in date order), and the absorbed lead is marked merged
 * rather than deleted, so anything that still points at its id keeps resolving. */
export async function mergeLeads(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const primaryLeadId = String(formData.get("primaryLeadId") ?? "");
  const absorbedLeadId = String(formData.get("absorbedLeadId") ?? "");
  if (!primaryLeadId || !absorbedLeadId || primaryLeadId === absorbedLeadId)
    return { ok: false, message: "Choose two different leads to merge." };
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const supabase = createAdminClient();

  const [{ data: primary, error: primaryError }, { data: absorbed, error: absorbedError }] = await Promise.all([
    supabase.from("leads").select("id, first_name, last_name, email, phone, merged_into_lead_id").eq("id", primaryLeadId).single(),
    supabase.from("leads").select("id, first_name, last_name, email, phone, merged_into_lead_id").eq("id", absorbedLeadId).single(),
  ]);
  if (primaryError || !primary || absorbedError || !absorbed)
    return { ok: false, message: "One of these leads is no longer available." };
  if (primary.merged_into_lead_id || absorbed.merged_into_lead_id)
    return { ok: false, message: "One of these leads has already been merged." };

  const [primaryOk, absorbedOk] = await Promise.all([
    canMergeLead(supabase, primaryLeadId, user),
    canMergeLead(supabase, absorbedLeadId, user),
  ]);
  if (!primaryOk || !absorbedOk)
    return { ok: false, message: "You can only merge leads assigned to you, your team, or — if unassigned — as an admin." };

  // 1. Carry the absorbed lead's own contact details onto the primary as a secondary
  // contact, but only the parts that actually differ (that's the whole point of the merge —
  // e.g. a second phone number the same person used on the Ambassador form).
  const differs =
    absorbed.phone !== primary.phone || (absorbed.email ?? null) !== (primary.email ?? null);
  if (differs) {
    const { error: contactError } = await supabase.from("lead_contacts").insert({
      lead_id: primaryLeadId,
      first_name: absorbed.first_name,
      last_name: absorbed.last_name,
      email: absorbed.email !== primary.email ? absorbed.email : null,
      phone: absorbed.phone !== primary.phone ? absorbed.phone : null,
      contact_type: "secondary",
      created_by: user.userId,
    });
    if (contactError) return { ok: false, message: "Could not carry the duplicate lead's contact details across." };
  }

  // Any additional contacts already recorded on the absorbed lead move across too. A
  // second "primary" extra-contact can't coexist with the real one's, so it's demoted.
  const { data: extraContacts, error: extraContactsError } = await supabase
    .from("lead_contacts")
    .select("id, contact_type")
    .eq("lead_id", absorbedLeadId);
  if (extraContactsError) return { ok: false, message: "Could not read the duplicate lead's extra contacts." };
  for (const contact of extraContacts ?? []) {
    await supabase
      .from("lead_contacts")
      .update({ lead_id: primaryLeadId, contact_type: "secondary" })
      .eq("id", contact.id);
  }

  // 2. Every activity, note and call — whichever product it happened under — funnels onto
  // ONE assignment on the primary, so the merged lead reads as a single timeline in date
  // order no matter which product tab is open (every activity/call query in this app is
  // scoped to one product assignment, so leaving history split across assignments would
  // make the merge look like it never happened). This must run BEFORE the absorbed lead's
  // own assignments are touched below: deleting a clashing one cascade-deletes activities
  // still pointing at it.
  const { data: primaryAssignments, error: primaryAssignmentsError } = await supabase
    .from("lead_product_assignments")
    .select("id, product_id")
    .eq("lead_id", primaryLeadId)
    .order("created_at", { ascending: true });
  if (primaryAssignmentsError) return { ok: false, message: "Could not read the primary lead's product assignments." };
  const targetAssignmentId = primaryAssignments?.[0]?.id ?? null;
  if (targetAssignmentId) {
    const { error: moveActivitiesError } = await supabase
      .from("lead_activities")
      .update({ lead_id: primaryLeadId, lead_product_assignment_id: targetAssignmentId })
      .eq("lead_id", absorbedLeadId);
    if (moveActivitiesError) return { ok: false, message: "Could not move the duplicate lead's activity history across." };
    const { error: moveCallsError } = await supabase
      .from("lead_call_log")
      .update({ lead_id: primaryLeadId, lead_product_assignment_id: targetAssignmentId })
      .eq("lead_id", absorbedLeadId);
    if (moveCallsError) return { ok: false, message: "Could not move the duplicate lead's call history across." };
    const { error: moveGoogleMeetingsError } = await supabase
      .from("lead_google_meetings")
      .update({ lead_id: primaryLeadId, lead_product_assignment_id: targetAssignmentId })
      .eq("lead_id", absorbedLeadId);
    if (moveGoogleMeetingsError) return { ok: false, message: "Could not move the duplicate lead's Google Meet history across." };
    const { error: moveProposalsError } = await supabase
      .from("lead_proposals")
      .update({ lead_id: primaryLeadId, lead_product_assignment_id: targetAssignmentId })
      .eq("lead_id", absorbedLeadId);
    if (moveProposalsError) return { ok: false, message: "Could not move the duplicate lead's proposals across." };
  } else {
    // The primary itself has no product assignment yet (shouldn't normally happen) — still
    // move the lead_id across so nothing is orphaned, even though no tab shows it until one exists.
    // lead_proposals requires a product assignment, so it's left on the absorbed lead in this case.
    await supabase.from("lead_activities").update({ lead_id: primaryLeadId }).eq("lead_id", absorbedLeadId);
    await supabase.from("lead_call_log").update({ lead_id: primaryLeadId }).eq("lead_id", absorbedLeadId);
    await supabase.from("lead_google_meetings").update({ lead_id: primaryLeadId }).eq("lead_id", absorbedLeadId);
  }
  // Zoom meetings and call transcripts aren't tied to a specific product assignment, so
  // moving the lead_id alone is enough to bring them under the primary either way.
  await supabase.from("lead_zoom_meetings").update({ lead_id: primaryLeadId }).eq("lead_id", absorbedLeadId);
  await supabase.from("lead_call_transcripts").update({ lead_id: primaryLeadId }).eq("lead_id", absorbedLeadId);

  // 3. Move the absorbed lead's product assignments across too, so "Products & Life Cycle"
  // still lists everything it was working — its activity history has already moved above,
  // so a clashing product (the primary already works it) can simply be dropped.
  const { data: absorbedAssignments, error: absorbedAssignmentsError } = await supabase
    .from("lead_product_assignments")
    .select("id, product_id")
    .eq("lead_id", absorbedLeadId);
  if (absorbedAssignmentsError) return { ok: false, message: "Could not read the duplicate lead's product assignments." };
  for (const assignment of absorbedAssignments ?? []) {
    const clash = (primaryAssignments ?? []).find((item) => item.product_id === assignment.product_id);
    if (clash) await supabase.from("lead_product_assignments").delete().eq("id", assignment.id);
    else await supabase.from("lead_product_assignments").update({ lead_id: primaryLeadId }).eq("id", assignment.id);
  }

  // 4. Leave a record of the merge on the primary's timeline, and mark the absorbed lead
  // merged — never deleted, so anything still pointing at its id keeps resolving to it.
  const mergedIntoAssignmentId = targetAssignmentId;
  if (mergedIntoAssignmentId) {
    await supabase.from("lead_activities").insert({
      lead_id: primaryLeadId,
      lead_product_assignment_id: mergedIntoAssignmentId,
      activity_type: "note",
      note: `Merged duplicate lead "${[absorbed.first_name, absorbed.last_name].filter(Boolean).join(" ")}"${absorbed.phone ? ` (${absorbed.phone})` : ""} into this record.`,
      created_by: user.userId,
    });
  }
  await supabase.from("lead_merges").insert({
    primary_lead_id: primaryLeadId,
    absorbed_lead_id: absorbedLeadId,
    absorbed_first_name: absorbed.first_name,
    absorbed_last_name: absorbed.last_name,
    absorbed_email: absorbed.email,
    absorbed_phone: absorbed.phone,
    merged_by: user.userId,
    merged_by_name: user.displayName,
  });
  const { error: markMergedError } = await supabase
    .from("leads")
    .update({ merged_into_lead_id: primaryLeadId, is_closed: true })
    .eq("id", absorbedLeadId);
  if (markMergedError)
    return { ok: false, message: markMergedError.code === "42703" ? "Run the latest lead-merge migration in Supabase first." : markMergedError.message };

  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  return { ok: true, message: "Leads merged." };
}

/** Repairs a lead merged before this fix shipped. Earlier, a duplicate lead's activity,
 * calls, meetings, transcripts and proposals either stayed under their own product
 * assignment (only folding lead_id, not the assignment) or — for meetings/transcripts/
 * proposals, which weren't touched at all yet — never moved off the absorbed lead's id in
 * the first place, so they vanished once that lead was marked merged and closed. This pulls
 * all of it onto the primary's oldest assignment. Only runs for a lead with a recorded merge
 * (lead_merges); safe to call again — it's a no-op once everything is already combined. */
export async function resyncMergedLeadHistory(leadId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
  const supabase = createAdminClient();
  if (!(await canMergeLead(supabase, leadId, user)))
    return { ok: false, message: "You can only do this for a lead assigned to you, your team, or — if unassigned — as an admin." };

  const { data: merges, error: mergesError } = await supabase.from("lead_merges").select("absorbed_lead_id").eq("primary_lead_id", leadId);
  if (mergesError) return { ok: false, message: mergesError.code === "42P01" ? "Run the latest lead-merge migration in Supabase first." : mergesError.message };
  if (!merges?.length) return { ok: false, message: "This lead has no recorded merge to combine history from." };
  const absorbedIds = merges.map((merge) => merge.absorbed_lead_id);

  const { data: assignments, error: assignmentsError } = await supabase
    .from("lead_product_assignments")
    .select("id")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true });
  if (assignmentsError || !assignments?.length) return { ok: false, message: "This lead has no product assignment to attach history to." };
  const targetAssignmentId = assignments[0].id;
  const otherAssignmentIds = assignments.slice(1).map((assignment) => assignment.id);

  // 1. Pull across anything that, under an older version of the merge, never left the
  // absorbed lead's own id at all (meetings, transcripts and proposals weren't moved yet).
  for (const absorbedId of absorbedIds) {
    const moves = await Promise.all([
      supabase.from("lead_activities").update({ lead_id: leadId, lead_product_assignment_id: targetAssignmentId }).eq("lead_id", absorbedId),
      supabase.from("lead_call_log").update({ lead_id: leadId, lead_product_assignment_id: targetAssignmentId }).eq("lead_id", absorbedId),
      supabase.from("lead_google_meetings").update({ lead_id: leadId, lead_product_assignment_id: targetAssignmentId }).eq("lead_id", absorbedId),
      supabase.from("lead_proposals").update({ lead_id: leadId, lead_product_assignment_id: targetAssignmentId }).eq("lead_id", absorbedId),
      supabase.from("lead_zoom_meetings").update({ lead_id: leadId }).eq("lead_id", absorbedId),
      supabase.from("lead_call_transcripts").update({ lead_id: leadId }).eq("lead_id", absorbedId),
      supabase.from("lead_contacts").update({ lead_id: leadId, contact_type: "secondary" }).eq("lead_id", absorbedId),
    ]);
    const failed = moves.find((move) => move.error);
    if (failed?.error) return { ok: false, message: failed.error.message };
  }

  // 2. Fold anything already on this lead but still siloed under one of its other product
  // assignments (the original bug: activities/calls moved lead_id but not the assignment).
  if (otherAssignmentIds.length) {
    const folds = await Promise.all([
      supabase.from("lead_activities").update({ lead_product_assignment_id: targetAssignmentId }).eq("lead_id", leadId).in("lead_product_assignment_id", otherAssignmentIds),
      supabase.from("lead_call_log").update({ lead_product_assignment_id: targetAssignmentId }).eq("lead_id", leadId).in("lead_product_assignment_id", otherAssignmentIds),
      supabase.from("lead_google_meetings").update({ lead_product_assignment_id: targetAssignmentId }).eq("lead_id", leadId).in("lead_product_assignment_id", otherAssignmentIds),
      supabase.from("lead_proposals").update({ lead_product_assignment_id: targetAssignmentId }).eq("lead_id", leadId).in("lead_product_assignment_id", otherAssignmentIds),
    ]);
    const failed = folds.find((fold) => fold.error);
    if (failed?.error) return { ok: false, message: failed.error.message };
  }

  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  return { ok: true, message: "Combined this lead's activity, calls, meetings, transcripts and proposals into one timeline." };
}

/** Called by the new owner of a transferred lead (see lead_history_access_grants, written by
 * deleteUserAccount) to ask an admin for the previous owner's pre-transfer activity history,
 * hidden by default. Notifies every admin; grantLeadHistoryAccess below lets one of them
 * respond with full or date-range access. */
export async function requestLeadHistoryAccess(leadId: string, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const user = verifiedMobileUser(presetUser) ?? await requireUser();
  const admin = createAdminClient();
  const { data: grant, error: grantError } = await admin
    .from("lead_history_access_grants")
    .select("id, access_level")
    .eq("lead_id", leadId)
    .eq("restricted_user_id", user.userId)
    .maybeSingle();
  if (grantError) return { ok: false, message: "Unable to submit the request." };
  if (!grant) return { ok: false, message: "This lead's earlier activity history isn't restricted." };
  if (grant.access_level === "full") return { ok: true, message: "You already have full access to this lead's history." };

  const requestedAt = new Date().toISOString();
  const { error: updateError } = await admin
    .from("lead_history_access_grants")
    .update({ access_level: grant.access_level === "range" ? "range" : "requested", requested_at: requestedAt })
    .eq("id", grant.id);
  if (updateError) return { ok: false, message: "Unable to submit the request." };

  const [{ data: lead }, { data: adminRoles }] = await Promise.all([
    admin.from("leads").select("first_name, last_name").eq("id", leadId).maybeSingle(),
    admin.from("user_roles").select("user_id").eq("role", "admin"),
  ]);
  const leadName = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ");
  try {
    await notifyActivityHistoryRequested({
      adminUserIds: (adminRoles ?? []).map((row) => row.user_id),
      leadId,
      leadName,
      requestedByName: user.displayName,
    });
  } catch { /* the request is recorded even if the admin notification fails */ }
  return { ok: true, message: "Requested — an admin will review it." };
}

/** Admin responds to a requestLeadHistoryAccess above (or grants proactively): either the full
 * pre-transfer history, or only activity within a chosen date range. Notifies the new owner. */
export async function grantLeadHistoryAccess(
  leadId: string,
  restrictedUserId: string,
  input: { level: "full" } | { level: "range"; rangeStart: string; rangeEnd: string },
  presetUser?: Awaited<ReturnType<typeof requireUser>>,
): Promise<{ ok: boolean; message: string }> {
  const mobileAdmin = verifiedMobileUser(presetUser); // presetUser: mobile only
  if (mobileAdmin && !mobileAdmin.roles.includes("admin")) return { ok: false, message: "Only an admin can grant history access." };
  const admin2 = mobileAdmin ?? await requireAdmin();
  if (input.level === "range" && (!input.rangeStart || !input.rangeEnd)) {
    return { ok: false, message: "Choose both a start and end date." };
  }
  const admin = createAdminClient();
  const grantedAt = new Date().toISOString();
  const { data: grant, error: updateError } = await admin
    .from("lead_history_access_grants")
    .update({
      access_level: input.level,
      range_start: input.level === "range" ? input.rangeStart : null,
      range_end: input.level === "range" ? input.rangeEnd : null,
      granted_by: admin2.userId,
      granted_at: grantedAt,
    })
    .eq("lead_id", leadId)
    .eq("restricted_user_id", restrictedUserId)
    .select("id")
    .maybeSingle();
  if (updateError || !grant) return { ok: false, message: "Unable to grant access." };

  const { data: lead } = await admin.from("leads").select("first_name, last_name").eq("id", leadId).maybeSingle();
  const leadName = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ");
  try {
    await notifyActivityHistoryGranted({ userId: restrictedUserId, leadId, leadName, accessLevel: input.level });
  } catch { /* access is granted even if the notification fails */ }
  return { ok: true, message: input.level === "full" ? "Full history access granted." : "Date-range history access granted." };
}

export async function createLeadNoteWithAttachment(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const note = String(formData.get("note") ?? "").trim();
    const attachmentUrl = String(formData.get("attachmentUrl") ?? "").trim();
    const attachmentName = String(formData.get("attachmentName") ?? "").trim().slice(0, 180);
    const attachmentMime = String(formData.get("attachmentMime") ?? "").trim().slice(0, 120);
    const attachmentSize = Number(formData.get("attachmentSize") ?? 0);
    if (!leadId || !assignmentId || (!note && !attachmentUrl)) throw new Error("Add a note or attachment.");
    if (note.length > 2000) throw new Error("Write a note of up to 2,000 characters.");

    let attachment: { url: string; name: string; mime: string; size: number } | null = null;
    if (attachmentUrl) {
      const base = process.env.CDN_PUBLIC_BASE_URL?.replace(/\/+$/, "");
      if (!base) throw new Error("CDN attachments are not configured yet.");
      const baseUrl = new URL(base);
      const uploadedUrl = new URL(attachmentUrl);
      if (uploadedUrl.origin !== baseUrl.origin || !uploadedUrl.pathname.startsWith(`${baseUrl.pathname}/`)) {
        throw new Error("The attachment must be uploaded through the approved CDN.");
      }
      if (!attachmentName || !attachmentMime || !Number.isFinite(attachmentSize) || attachmentSize < 1 || attachmentSize > 100 * 1024 * 1024) {
        throw new Error("The attachment information is invalid.");
      }
      attachment = { url: uploadedUrl.toString(), name: attachmentName, mime: attachmentMime, size: Math.floor(attachmentSize) };
    }

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const { error } = await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "note",
      note: note || null,
      metadata: attachment ? { attachments: [attachment] } : {},
      created_by: userId,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard/leads");
    return { ok: true, message: attachment ? "Note and attachment saved." : "Note saved." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to save the note." };
  }
}

/** A proposal document (quote/agreement) attached to a lead, with an admin-only approval gate before it can be
 * sent to the client — distinct from a plain note attachment because of that approval + send workflow. */
export async function createLeadProposal(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const details = String(formData.get("details") ?? "").trim().slice(0, 2000);
    const fileUrl = String(formData.get("fileUrl") ?? "").trim();
    const fileName = String(formData.get("fileName") ?? "").trim().slice(0, 180);
    const fileMime = String(formData.get("fileMime") ?? "").trim().slice(0, 120);
    const fileSize = Number(formData.get("fileSize") ?? 0);
    if (!leadId || !assignmentId || !fileUrl) throw new Error("Choose a proposal document to upload.");
    const url = validateCdnAttachment(fileUrl, fileName, fileMime, fileSize);

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const { error } = await supabase.from("lead_proposals").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      file_url: url,
      file_name: fileName,
      file_mime: fileMime,
      file_size: Math.floor(fileSize),
      details: details || null,
      created_by: userId,
    });
    if (error) throw new Error(error.message);
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "proposal_uploaded",
      note: `Proposal uploaded: ${fileName}.`,
      metadata: { attachments: [{ url, name: fileName, mime: fileMime, size: Math.floor(fileSize) }] },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: "Proposal uploaded. Awaiting approval." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to save the proposal." };
  }
}

/** Only an admin may approve (or un-approve) a proposal — the Clients send icons on this row stay disabled
 * everywhere else in the UI until approved is true, but this is the actual enforcement. */
export async function setLeadProposalApproval(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const user = verifiedMobileUser(presetUser) ?? await requireUser(); // presetUser: mobile only
    if (!user.roles.includes("admin")) throw new Error("Only an admin can approve a proposal.");
    const proposalId = String(formData.get("proposalId") ?? "");
    const approved = String(formData.get("approved") ?? "") === "true";
    if (!proposalId) throw new Error("Choose a proposal.");
    const supabase = createAdminClient();
    const { error } = await supabase
      .from("lead_proposals")
      .update({ approved, approved_by: approved ? user.userId : null, approved_at: approved ? new Date().toISOString() : null })
      .eq("id", proposalId);
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard/leads");
    return { ok: true, message: approved ? "Proposal approved." : "Approval removed." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to update the approval." };
  }
}

/** Emails the proposal document as a real attachment (via the sender's own SMTP) — only once the proposal is
 * approved. The composer picks To/Cc/Bcc from anywhere in the CRM (not just this lead's own contacts, see
 * /api/crm2/email-recipients) and can write a custom subject/body and add extra files, which are also
 * recorded on this lead's Attachments tab so there's a record of everything that went out. */
export async function sendLeadProposalEmail(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const proposalId = String(formData.get("proposalId") ?? "");
    const normEmails = (key: string) => [...new Set(formData.getAll(key).map(String).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const to = normEmails("to");
    const cc = normEmails("cc");
    const bcc = normEmails("bcc");
    if (!leadId || !assignmentId || !proposalId || !to.length) throw new Error("Add at least one recipient in To.");
    if ([...to, ...cc, ...bcc].some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new Error("One of the recipients has an invalid email address.");

    const subjectInput = String(formData.get("subject") ?? "").trim().slice(0, 200);
    const bodyInput = String(formData.get("body") ?? "").trim().slice(0, 5000);
    let extraAttachmentsRaw: unknown;
    try { extraAttachmentsRaw = JSON.parse(String(formData.get("extraAttachments") ?? "[]")); } catch { throw new Error("Invalid attachments."); }
    if (!Array.isArray(extraAttachmentsRaw) || extraAttachmentsRaw.length > 10) throw new Error("Attach up to 10 extra files.");
    const extraAttachments = (extraAttachmentsRaw as { url: string; name: string; mime: string; size: number }[]).map((a) => ({
      url: validateCdnAttachment(a.url, a.name, a.mime, a.size), name: String(a.name).slice(0, 180), mime: String(a.mime).slice(0, 120), size: Math.floor(Number(a.size)),
    }));

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const [{ data: proposal, error: proposalError }, { data: lead }] = await Promise.all([
      supabase.from("lead_proposals").select("file_url, file_name, approved").eq("id", proposalId).eq("lead_id", leadId).single(),
      supabase.from("leads").select("first_name, last_name").eq("id", leadId).single(),
    ]);
    if (proposalError || !proposal) throw new Error("This proposal is no longer available.");
    if (!proposal.approved) throw new Error("This proposal has not been approved yet.");
    const leadName = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || "there";

    const subject = subjectInput || `Proposal — ${leadName}`;
    const body = bodyInput || `Hi,\n\nPlease find the attached proposal.\n\nRegards`;

    try {
      // Sent via the clicking user's own connected mailbox (My email · SMTP), same as every other
      // lead email in the CRM — "From" is simply not shown in the compose modal.
      await sendEmailWithUserSmtp(userId, {
        to, cc, bcc, subject, text: body,
        attachments: [{ filename: proposal.file_name, path: proposal.file_url }, ...extraAttachments.map((a) => ({ filename: a.name, path: a.url }))],
      });
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : "Could not send the email. Check your SMTP settings.");
    }

    // Move this lead's Activity Resolution to "Proposal Sent" (same resolution classic CRM's call-outcome
    // picker uses), so the Lead Master table reflects it immediately — same pattern as other activity-driven
    // resolution updates (e.g. Demo Given). Best-effort: skip quietly if that resolution isn't configured,
    // rather than failing an email that already sent.
    const { data: proposalSentResolution } = await supabase.from("lead_resolutions").select("id").ilike("name", "Proposal Sent").eq("is_active", true).maybeSingle();
    if (proposalSentResolution?.id) {
      await supabase.from("lead_product_assignments").update({ latest_resolution_id: proposalSentResolution.id }).eq("id", assignmentId).eq("lead_id", leadId);
    }

    const recipientNote = [`To: ${to.join(", ")}`, cc.length ? `Cc: ${cc.join(", ")}` : "", bcc.length ? `Bcc: ${bcc.join(", ")}` : ""].filter(Boolean).join(" · ");
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "proposal_sent",
      note: `Proposal emailed — ${recipientNote}.`,
      metadata: { channel: "email", proposal_id: proposalId, to, cc, bcc, subject, resolution_id: proposalSentResolution?.id ?? null },
      created_by: userId,
    });
    // Every extra file sent alongside the proposal also lands on this lead's Attachments tab, so there's a
    // single, visible record of exactly what went out — same shape createLeadNoteWithAttachment uses.
    for (const a of extraAttachments) {
      await supabase.from("lead_activities").insert({
        lead_id: leadId,
        lead_product_assignment_id: assignmentId,
        activity_type: "note",
        note: `Attached with the proposal email to ${to.join(", ")}.`,
        metadata: { attachments: [a] },
        created_by: userId,
      });
    }

    revalidatePath("/dashboard/leads");
    return { ok: true, message: `Emailed to ${to.length} recipient${to.length > 1 ? "s" : ""}${cc.length || bcc.length ? " (plus cc/bcc)" : ""}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to send the proposal." };
  }
}


/** General compose-and-send for a lead (the CRM's "New email" window): To/Cc/Bcc, a subject, the message as
 * plain text and, when a design template was picked, its HTML, plus any files uploaded to the lead first.
 * Same rules as the proposal email: sent from the clicking user's own connected mailbox (My email · SMTP),
 * logged on the lead as an "email" activity, and every extra file also lands on the lead's Attachments tab. */
export async function sendLeadComposedEmail(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const normEmails = (key: string) => [...new Set(formData.getAll(key).map(String).map((e) => e.trim().toLowerCase()).filter(Boolean))];
    const to = normEmails("to");
    const cc = normEmails("cc");
    const bcc = normEmails("bcc");
    if (!leadId || !assignmentId || !to.length) throw new Error("Add at least one recipient in To.");
    if (to.length + cc.length + bcc.length > 30) throw new Error("Send to 30 people at most from here.");
    if ([...to, ...cc, ...bcc].some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) throw new Error("One of the recipients has an invalid email address.");
    const subject = String(formData.get("subject") ?? "").trim().slice(0, 200);
    const text = String(formData.get("body") ?? "").trim().slice(0, 20000);
    const htmlRaw = String(formData.get("html") ?? "").trim();
    if (!subject) throw new Error("Add a subject.");
    if (!text && !htmlRaw) throw new Error("Write a message first.");
    if (htmlRaw.length > 300000) throw new Error("This email is too large to send.");
    // The HTML comes from the template library; strip anything that could run in a mail client.
    const html = htmlRaw ? htmlRaw.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "") : undefined;
    const templateKey = String(formData.get("templateKey") ?? "").slice(0, 120) || null;
    let extraAttachmentsRaw: unknown;
    try { extraAttachmentsRaw = JSON.parse(String(formData.get("extraAttachments") ?? "[]")); } catch { throw new Error("Invalid attachments."); }
    if (!Array.isArray(extraAttachmentsRaw) || extraAttachmentsRaw.length > 10) throw new Error("Attach up to 10 files.");
    const extraAttachments = (extraAttachmentsRaw as { url: string; name: string; mime: string; size: number }[]).map((a) => ({
      url: validateCdnAttachment(a.url, a.name, a.mime, a.size), name: String(a.name).slice(0, 180), mime: String(a.mime).slice(0, 120), size: Math.floor(Number(a.size)),
    }));

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const plain = text || (html ?? "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|tr|h\d)>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\n{3,}/g, "\n\n").trim();
    // Schedule send: keep it for the scheduled run (app/lib/scheduled-lead-emails.ts), which sends it at its time
    // from this same person's mailbox and logs it on the lead then.
    const sendAtRaw = String(formData.get("sendAt") ?? "").trim();
    if (sendAtRaw) {
      const sendAt = new Date(sendAtRaw);
      if (Number.isNaN(sendAt.getTime())) throw new Error("Pick a valid date and time to send.");
      if (sendAt.getTime() < Date.now() + 60_000) throw new Error("Pick a time at least a minute from now.");
      if (sendAt.getTime() > Date.now() + 90 * 86_400_000) throw new Error("Pick a time within the next 90 days.");
      const { error: schedError } = await supabase.from("lead_scheduled_emails").insert({
        lead_id: leadId, assignment_id: assignmentId, user_id: userId, to_emails: to, cc_emails: cc, bcc_emails: bcc,
        subject, body_text: plain, body_html: html ?? null, template_key: templateKey, attachments: extraAttachments, send_at: sendAt.toISOString(),
      });
      if (schedError) throw new Error("The email could not be scheduled.");
      const when = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(sendAt);
      await supabase.from("lead_activities").insert({
        lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "note",
        note: `Email scheduled for ${when} IST — ${subject} (To: ${to.join(", ")})`,
        metadata: { channel: "email", scheduled: true, send_at: sendAt.toISOString(), to, cc, bcc, subject }, created_by: userId,
      });
      revalidatePath("/dashboard/leads");
      return { ok: true, message: `Email scheduled for ${when} IST.` };
    }
    try {
      await sendEmailWithUserSmtp(userId, { to, cc, bcc, subject, text: plain, html, attachments: extraAttachments.map((a) => ({ filename: a.name, path: a.url })) });
    } catch (e) {
      throw new Error(e instanceof Error ? e.message : "Could not send the email. Check your SMTP settings.");
    }
    const recipientNote = [`To: ${to.join(", ")}`, cc.length ? `Cc: ${cc.join(", ")}` : "", bcc.length ? `Bcc: ${bcc.join(", ")}` : ""].filter(Boolean).join(" · ");
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "email",
      note: `Email sent — ${subject} (${recipientNote})`,
      metadata: { channel: "email", direction: "sent", to, cc, bcc, subject, body: plain.slice(0, 5000), template_key: templateKey, attachments: extraAttachments },
      created_by: userId,
    });
    for (const a of extraAttachments) {
      await supabase.from("lead_activities").insert({
        lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "note",
        note: `Attached with the email "${subject}" to ${to.join(", ")}.`, metadata: { attachments: [a] }, created_by: userId,
      });
    }
    revalidatePath("/dashboard/leads");
    return { ok: true, message: `Email sent to ${to.join(", ")}${cc.length || bcc.length ? " (plus cc/bcc)" : ""}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to send this email." };
  }
}
/** No WhatsApp Business API is wired up for automatic sends — this just logs that the share link was opened
 * (the actual message, pre-filled with the proposal link, is sent by the user themselves in WhatsApp), same
 * as every other WhatsApp touch-point in this CRM (see whatsapp-lead-modal.tsx). */
export async function logLeadProposalWhatsAppShare(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const proposalId = String(formData.get("proposalId") ?? "");
    const contactLabel = String(formData.get("contactLabel") ?? "a contact").trim().slice(0, 200);
    if (!leadId || !assignmentId || !proposalId) throw new Error("Choose a proposal.");
    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const { data: proposal, error: proposalError } = await supabase.from("lead_proposals").select("approved").eq("id", proposalId).eq("lead_id", leadId).single();
    if (proposalError || !proposal) throw new Error("This proposal is no longer available.");
    if (!proposal.approved) throw new Error("This proposal has not been approved yet.");
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "proposal_sent",
      note: `Proposal shared on WhatsApp with ${contactLabel}.`,
      metadata: { channel: "whatsapp", proposal_id: proposalId },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: "Logged." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to log this share." };
  }
}

/** "What to send next": logs a WhatsApp message sent from the lead's buttons (opened in WhatsApp with the text ready). */
export async function logLeadQuickWhatsApp(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string; userId?: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const text = String(formData.get("text") ?? "").trim().slice(0, 4000);
    const label = String(formData.get("label") ?? "").trim().slice(0, 120);
    if (!leadId || !assignmentId || !text) throw new Error("Nothing to send.");
    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "whatsapp_message",
      note: `WhatsApp message sent${label ? ` (${label})` : ""}.`,
      metadata: { channel: "whatsapp", direction: "sent", body: text, via: "whatsapp_app" },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: "Logged.", userId };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to log this message." };
  }
}

function normalizedLeadContactField(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

export async function createLeadContact(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const firstName = String(formData.get("firstName") ?? "").trim().slice(0, 120);
    const lastName = String(formData.get("lastName") ?? "").trim().slice(0, 120);
    const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
    const phone = String(formData.get("phone") ?? "").trim().slice(0, 20);
    const designation = String(formData.get("designation") ?? "").trim().slice(0, 160);
    const departmentFunction = String(formData.get("departmentFunction") ?? "").trim().slice(0, 160);
    const contactType = String(formData.get("contactType") ?? "secondary");
    if (!leadId || !assignmentId || !firstName) throw new Error("First name is required.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");
    if (!["primary", "secondary"].includes(contactType)) throw new Error("Choose Primary or Secondary contact.");

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const { data: fields, error: fieldsError } = await supabase
      .from("lead_table_columns")
      .select("field_key, label, source, field_type, options")
      .eq("source", "custom")
      .eq("field_type", "dropdown");
    if (fieldsError) throw new Error("Contact dropdown configuration could not be loaded.");
    const validateDropdown = (label: string, value: string) => {
      if (!value) return;
      const column = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === label);
      if (!column || !Array.isArray(column.options) || !column.options.includes(value)) {
        throw new Error(`Choose a valid ${label === "designation" ? "Designation" : "Department/Function"}.`);
      }
    };
    validateDropdown("designation", designation);
    validateDropdown("departmentfunction", departmentFunction);

    if (contactType === "primary") {
      const { data: currentLead, error: currentLeadError } = await supabase
        .from("leads")
        .select("first_name, last_name, email, phone, custom_data")
        .eq("id", leadId)
        .single();
      if (currentLeadError || !currentLead) throw new Error("This lead is no longer available.");
      const designationField = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === "designation");
      const departmentField = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === "departmentfunction");
      const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data)
        ? currentLead.custom_data as Record<string, unknown>
        : {};
      const { error: oldContactError } = await supabase.from("lead_contacts").insert({
        lead_id: leadId,
        first_name: currentLead.first_name,
        last_name: currentLead.last_name || null,
        email: currentLead.email || null,
        phone: currentLead.phone || null,
        designation: designationField ? String(currentCustomData[designationField.field_key] ?? "") || null : null,
        department_function: departmentField ? String(currentCustomData[departmentField.field_key] ?? "") || null : null,
        contact_type: "secondary",
        created_by: userId,
      });
      if (oldContactError) throw new Error(oldContactError.message);
      const nextCustomData: Record<string, unknown> = { ...currentCustomData };
      if (designationField) nextCustomData[designationField.field_key] = designation;
      if (departmentField) nextCustomData[departmentField.field_key] = departmentFunction;
      const { error: promoteError } = await supabase
        .from("leads")
        .update({
          first_name: firstName,
          last_name: lastName || null,
          email: email || null,
          phone: phone || currentLead.phone || null,
          custom_data: nextCustomData,
          updated_at: new Date().toISOString(),
        })
        .eq("id", leadId);
      if (promoteError) throw new Error(promoteError.message);
      // Primary contacts created by the first version of this feature are
      // legacy child rows. Keep them as history, but no longer display them as
      // a competing primary once the canonical lead contact is promoted.
      const { error: demoteError } = await supabase
        .from("lead_contacts")
        .update({ contact_type: "secondary", updated_at: new Date().toISOString() })
        .eq("lead_id", leadId)
        .eq("contact_type", "primary");
      if (demoteError) throw new Error(demoteError.message);
    } else {
      const { error } = await supabase.from("lead_contacts").insert({
        lead_id: leadId,
        first_name: firstName,
        last_name: lastName || null,
        email: email || null,
        phone: phone || null,
        designation: designation || null,
        department_function: departmentFunction || null,
        contact_type: "secondary",
        created_by: userId,
      });
      if (error) throw new Error(error.message);
    }
    const name = [firstName, lastName].filter(Boolean).join(" ");
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "contact_added",
      note: contactType === "primary" ? `${name} promoted to the lead's Primary contact; the previous lead contact was saved as Secondary.` : `${name} added as Secondary contact.`,
      metadata: { contact_type: contactType, designation: designation || null, department_function: departmentFunction || null },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: contactType === "primary" ? "Primary contact updated; previous lead contact moved to Secondary." : "Secondary contact added." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to add the contact." };
  }
}

// The primary contact lives on the canonical leads row. Promoting a saved
// secondary swaps its data into that row, keeps the former primary as another
// secondary, and removes the promoted child row to avoid duplicates.
export async function makeLeadContactPrimary(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const contactId = String(formData.get("contactId") ?? "");
    if (!leadId || !assignmentId || !contactId) throw new Error("Choose a Secondary contact.");

    const { userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const admin = createAdminClient();
    const [contactResult, leadResult, fieldsResult] = await Promise.all([
      admin
        .from("lead_contacts")
        .select("id, first_name, last_name, email, phone, designation, department_function")
        .eq("id", contactId)
        .eq("lead_id", leadId)
        .maybeSingle(),
      admin
        .from("leads")
        .select("first_name, last_name, email, phone, custom_data")
        .eq("id", leadId)
        .single(),
      admin
        .from("lead_table_columns")
        .select("field_key, label")
        .eq("source", "custom")
        .eq("field_type", "dropdown"),
    ]);
    if (contactResult.error || !contactResult.data) throw new Error("That Secondary contact is no longer available.");
    if (leadResult.error || !leadResult.data) throw new Error("This lead is no longer available.");
    if (fieldsResult.error) throw new Error("Contact field configuration could not be loaded.");

    const contact = contactResult.data;
    const currentLead = leadResult.data;
    const fields = fieldsResult.data ?? [];
    const designationField = fields.find((field) => normalizedLeadContactField(field.label) === "designation");
    const departmentField = fields.find((field) => normalizedLeadContactField(field.label) === "departmentfunction");
    const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data)
      ? currentLead.custom_data as Record<string, unknown>
      : {};

    const { error: preserveError } = await admin.from("lead_contacts").insert({
      lead_id: leadId,
      first_name: currentLead.first_name,
      last_name: currentLead.last_name || null,
      email: currentLead.email || null,
      phone: currentLead.phone || null,
      designation: designationField ? String(currentCustomData[designationField.field_key] ?? "") || null : null,
      department_function: departmentField ? String(currentCustomData[departmentField.field_key] ?? "") || null : null,
      contact_type: "secondary",
      created_by: userId,
    });
    if (preserveError) throw new Error(preserveError.message);

    const nextCustomData: Record<string, unknown> = { ...currentCustomData };
    if (designationField) nextCustomData[designationField.field_key] = contact.designation || "";
    if (departmentField) nextCustomData[departmentField.field_key] = contact.department_function || "";
    const { error: promoteError } = await admin
      .from("leads")
      .update({
        first_name: contact.first_name,
        last_name: contact.last_name || null,
        email: contact.email || null,
        phone: contact.phone || currentLead.phone || null,
        custom_data: nextCustomData,
        updated_at: new Date().toISOString(),
      })
      .eq("id", leadId);
    if (promoteError) throw new Error(promoteError.message);

    const { error: removeError } = await admin
      .from("lead_contacts")
      .delete()
      .eq("id", contactId)
      .eq("lead_id", leadId);
    if (removeError) throw new Error(removeError.message);

    const previousName = [currentLead.first_name, currentLead.last_name].filter(Boolean).join(" ");
    const primaryName = [contact.first_name, contact.last_name].filter(Boolean).join(" ");
    const { error: activityError } = await admin.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "contact_promoted",
      note: `${primaryName} made Primary contact. ${previousName || "Previous lead contact"} moved to Secondary.`,
      metadata: { promoted_contact_id: contactId, previous_primary_name: previousName || null },
      created_by: userId,
    });
    if (activityError) throw new Error(activityError.message);

    revalidatePath("/dashboard/leads");
    return { ok: true, message: `${primaryName} is now the Primary contact. The previous Primary is kept as Secondary.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to make this contact Primary." };
  }
}

// Corrects a contact's own details in place. The synthetic Primary id
// ("lead-<leadId>") edits the canonical leads row directly; any other id
// edits its lead_contacts row. Neither path promotes or demotes a contact,
// unlike createLeadContact and makeLeadContactPrimary.
export async function updateLeadContact(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  try {
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const contactId = String(formData.get("contactId") ?? "");
    const firstName = String(formData.get("firstName") ?? "").trim().slice(0, 120);
    const lastName = String(formData.get("lastName") ?? "").trim().slice(0, 120);
    const email = String(formData.get("email") ?? "").trim().toLowerCase().slice(0, 254);
    const phone = String(formData.get("phone") ?? "").trim().slice(0, 20);
    const designation = String(formData.get("designation") ?? "").trim().slice(0, 160);
    const departmentFunction = String(formData.get("departmentFunction") ?? "").trim().slice(0, 160);
    if (!leadId || !assignmentId || !contactId || !firstName) throw new Error("First name is required.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address.");

    const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const { data: fields, error: fieldsError } = await supabase
      .from("lead_table_columns")
      .select("field_key, label, source, field_type, options")
      .eq("source", "custom")
      .eq("field_type", "dropdown");
    if (fieldsError) throw new Error("Contact dropdown configuration could not be loaded.");
    const validateDropdown = (label: string, value: string) => {
      if (!value) return;
      const column = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === label);
      if (!column || !Array.isArray(column.options) || !column.options.includes(value)) {
        throw new Error(`Choose a valid ${label === "designation" ? "Designation" : "Department/Function"}.`);
      }
    };
    validateDropdown("designation", designation);
    validateDropdown("departmentfunction", departmentFunction);

    if (contactId === `lead-${leadId}`) {
      const { data: currentLead, error: currentLeadError } = await supabase
        .from("leads")
        .select("custom_data")
        .eq("id", leadId)
        .single();
      if (currentLeadError || !currentLead) throw new Error("This lead is no longer available.");
      const designationField = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === "designation");
      const departmentField = (fields ?? []).find((field) => normalizedLeadContactField(field.label) === "departmentfunction");
      const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data)
        ? currentLead.custom_data as Record<string, unknown>
        : {};
      const nextCustomData: Record<string, unknown> = { ...currentCustomData };
      if (designationField) nextCustomData[designationField.field_key] = designation;
      if (departmentField) nextCustomData[departmentField.field_key] = departmentFunction;
      const { error: updateError } = await supabase
        .from("leads")
        .update({
          first_name: firstName,
          last_name: lastName || null,
          email: email || null,
          phone: phone || null,
          custom_data: nextCustomData,
          updated_at: new Date().toISOString(),
        })
        .eq("id", leadId);
      if (updateError) throw new Error(updateError.message);
    } else {
      const { error: updateError } = await supabase
        .from("lead_contacts")
        .update({
          first_name: firstName,
          last_name: lastName || null,
          email: email || null,
          phone: phone || null,
          designation: designation || null,
          department_function: departmentFunction || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", contactId)
        .eq("lead_id", leadId);
      if (updateError) throw new Error(updateError.message);
    }

    const name = [firstName, lastName].filter(Boolean).join(" ");
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "contact_updated",
      note: `${name}'s contact details were updated.`,
      metadata: { contact_id: contactId },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: "Contact updated." };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to update this contact." };
  }
}

// Sends from the mailbox of whoever the product work is currently assigned
// to, not the clicking admin's own mailbox, so an Ambassador or lead contact
// always hears from the correct Sales Person regardless of who triggers it.
export async function sendEmailToLeadContact(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>): Promise<{ ok: boolean; message: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const to = String(formData.get("to") ?? "").trim().toLowerCase();
  const subject = String(formData.get("subject") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, message: "Enter a valid email address." };
  if (!subject || !body) return { ok: false, message: "Enter a subject and a message." };
  if (subject.length > 200 || body.length > 10000) return { ok: false, message: "The subject or message is too long." };
  try {
    const { supabase, lead: assignment, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
    const ownerId = assignment.assigned_to ?? userId;
    await sendEmailWithUserSmtp(ownerId, { to, subject, text: body });
    await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "email",
      note: `Email sent to ${to}: ${subject}`,
      metadata: { channel: "email", direction: "sent", to, subject, body },
      created_by: userId,
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: `Email sent to ${to}.` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to send this email." };
  }
}

// Resolves which CRM user actually placed each matched call (by Altus's own `user` email on the call),
// so a fallback-created "call" activity credits the real caller — e.g. an admin calling a lead assigned to
// someone else — rather than whoever happened to be viewing the lead when this sync ran.
async function resolveAltusCallerAttribution(callerEmails: (string | undefined)[]) {
  const needed = new Set(callerEmails.map((value) => value?.trim().toLowerCase()).filter((value): value is string => Boolean(value)));
  const attribution = new Map<string, { id: string; name: string | null; email: string }>();
  if (!needed.size) return attribution;
  const admin = createAdminClient();
  const [{ data: authUsers }, { data: profiles }] = await Promise.all([
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    admin.from("profiles").select("id, first_name, last_name, full_name"),
  ]);
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile]));
  for (const user of authUsers?.users ?? []) {
    const userEmail = user.email?.trim().toLowerCase();
    if (!userEmail || !needed.has(userEmail)) continue;
    const profile = profileById.get(user.id);
    const name = profile?.full_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || null;
    attribution.set(userEmail, { id: user.id, name, email: userEmail });
  }
  return attribution;
}

export async function syncLeadCallTranscripts(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>,
): Promise<{ ok: boolean; message: string; synced?: number }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  if (!leadId) return { ok: false, message: "Lead is required." };
  const { supabase, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
  const [
    { data: lead, error: leadError },
    { data: authResult, error: authError },
    { data: leadAssignments, error: assignmentsError },
    { data: contacts, error: contactsError },
  ] = await Promise.all([
    supabase.from("leads").select("phone, first_name, last_name").eq("id", leadId).single(),
    supabase.auth.admin.getUserById(userId),
    supabase
      .from("lead_product_assignments")
      .select("id")
      .eq("lead_id", leadId)
      .eq("is_active", true),
    supabase.from("lead_contacts").select("phone, first_name, last_name").eq("lead_id", leadId),
  ]);
  const phone = normalizePhone(lead?.phone);
  const contactNames = new Map<string, string[]>();
  for (const contact of [lead, ...(contacts ?? [])]) {
    if (!contact) continue;
    const number = normalizePhone(contact.phone);
    const name = [contact.first_name, contact.last_name].filter(Boolean).join(" ").trim();
    if (number && name) contactNames.set(number, [...(contactNames.get(number) ?? []), name]);
  }
  const email = authResult.user?.email?.trim().toLowerCase();
  const secondaryPhones = [...new Set((contacts ?? []).map((c) => normalizePhone(c.phone)).filter((p) => p && p !== phone))];
  if (contactsError) return { ok: false, message: "Unable to load this lead's contacts for call matching." };
  if (leadError || (!phone && !secondaryPhones.length))
    return {
      ok: false,
      message:
        "This lead needs a valid phone number before transcripts can be matched.",
    };
  if (authError || !email || assignmentsError)
    return {
      ok: false,
      message:
        "Your CRM email or product assignments are unavailable for Altus Contact sync.",
    };
  const automaticAssignmentId =
    leadAssignments?.length === 1 ? leadAssignments[0].id : null;
  try {
    // A secondary number may be shared by multiple leads. Only match it by phone when it belongs to
    // this lead alone; otherwise a call or transcript could be exposed or reassigned to the wrong lead.
    const safePhones = new Set(phone ? [phone] : []);
    let skippedContacts = 0;
    for (const candidate of secondaryPhones) {
      const pattern = `%${candidate.split("").join("%")}%`;
      const [{ data: otherContacts, error: contactLookupError }, { data: otherLeads, error: leadLookupError }] = await Promise.all([
        supabase.from("lead_contacts").select("lead_id, phone").ilike("phone", pattern).limit(1001),
        supabase.from("leads").select("id").eq("phone_key", candidate).limit(2),
      ]);
      if (contactLookupError || leadLookupError || (otherContacts?.length ?? 0) >= 1001 || (otherContacts ?? []).some((c) => c.lead_id !== leadId && normalizePhone(c.phone) === candidate) || (otherLeads ?? []).some((l) => l.id !== leadId)) { skippedContacts++; continue; }
      safePhones.add(candidate);
    }
    const calls = await altusContactsRequest<AltusCall[]>("/calls?limit=100");
    // Match by phone number alone, not by whoever is viewing this lead right now: any CRM user may have
    // placed the call (e.g. an admin calling a lead assigned to someone else), and the transcript must still
    // land on this lead no matter who later opens it to trigger this sync.
    const matched = (calls.data ?? []).filter(
      (call) =>
        [...safePhones].some((number) => callHasPhone(call, number)) &&
        call.id !== undefined &&
        call.id !== null,
    );
    if (!matched.length)
      return {
        ok: true,
        message:
          skippedContacts ? "No calls matched. A secondary contact number could not be matched safely because it may be shared or could not be checked." : "No Altus Contact calls matched this lead's phone numbers yet.",
        synced: 0,
      };
    const callerAttribution = await resolveAltusCallerAttribution(matched.map((call) => call.user));
    const callIds = matched.map((call) => String(call.id));
    const { data: existing, error: existingError } = await supabase
      .from("lead_call_transcripts")
      .select("altus_call_id, lead_id, lead_product_assignment_id")
      .in("altus_call_id", callIds);
    if (existingError) throw new Error("Unable to check existing call transcripts.");
    const existingIds = new Set(
      (existing ?? []).map((item) => item.altus_call_id),
    );
    let synced = 0;
    let available = 0;
    for (const call of matched) {
      const callId = String(call.id);
      const existingTranscript = (existing ?? []).find((item) => item.altus_call_id === callId);
      if (existingTranscript && existingTranscript.lead_id !== leadId) continue;
      const detailed = await altusContactsRequest<AltusCall>(
        `/calls/${encodeURIComponent(callId)}`,
      );
      const detailedCall = detailed.data ?? call;
      const transcript = extractAltusTranscript(detailedCall);
      let { data: existingActivity } = await supabase
        .from("lead_activities")
        .select("id, lead_product_assignment_id, metadata")
        .eq("lead_id", leadId)
        .eq("activity_type", "call")
        .contains("metadata", { source: "altus_contacts", call_id: callId })
        .maybeSingle();
      if (!existingActivity) {
        const { data: pendingDial } = await supabase
          .from("lead_activities")
          .select("id, lead_product_assignment_id, metadata")
          .eq("lead_id", leadId)
          .eq("activity_type", "call")
          .contains("metadata", {
            source: "altus_contacts",
            request_id: callId,
          })
          .maybeSingle();
        existingActivity = pendingDial;
      }
      const matchedPhone = [...safePhones].find((number) => callHasPhone(detailedCall, number)) ?? [...safePhones].find((number) => callHasPhone(call, number)) ?? null;
      const matchedNames = matchedPhone ? [...new Set(contactNames.get(matchedPhone) ?? [])] : [];
      const metadata = {
        ...(existingActivity?.metadata && typeof existingActivity.metadata === "object" ? existingActivity.metadata : {}),
        source: "altus_contacts",
        call_id: callId,
        direction: detailedCall.direction ?? null,
        duration_seconds:
          detailedCall.duration_seconds ?? detailedCall.duration ?? null,
        started_at: detailedCall.started_at ?? detailedCall.created_at ?? null,
        connected: isConnected(detailedCall),
        transcript: transcript || null,
        matched_phone: matchedPhone,
        contact_name: matchedNames.length === 1 ? matchedNames[0] : null,
      };
      if (existingActivity) {
        const { error: activityError } = await supabase
          .from("lead_activities")
          .update({
            note: altusCallActivityNote(detailedCall, transcript),
            metadata,
          })
          .eq("id", existingActivity.id);
        if (activityError) throw new Error(activityError.message);
      } else {
        const caller = callerAttribution.get((detailedCall.user ?? "").trim().toLowerCase());
        const { error: activityError } = await supabase
          .from("lead_activities")
          .insert({
            lead_id: leadId,
            lead_product_assignment_id: assignmentId,
            activity_type: "call",
            note: altusCallActivityNote(detailedCall, transcript),
            metadata,
            created_by: caller?.id ?? userId,
            created_by_name: caller?.name ?? null,
            created_by_email: caller?.email ?? null,
          });
        if (activityError) throw new Error(activityError.message);
      }
      if (!transcript) continue;
      available += 1;
      const summaryInfo = extractAltusSummary(detailedCall);
      const transcriptPayload = {
          lead_id: leadId,
          lead_product_assignment_id: existingTranscript ? existingTranscript.lead_product_assignment_id : existingActivity?.lead_product_assignment_id ?? automaticAssignmentId,
          altus_call_id: callId,
          transcript_text: transcript,
          summary: summaryInfo.summary || null,
          key_points: summaryInfo.keyPoints,
          action_items: summaryInfo.actionItems,
          sentiment: summaryInfo.sentiment,
          disposition: summaryInfo.disposition,
          language: summaryInfo.language,
          source_payload: detailed.data ?? call,
          updated_at: new Date().toISOString(),
      };
      const { error } = existingTranscript
        ? await supabase.from("lead_call_transcripts").update(transcriptPayload).eq("altus_call_id", callId).eq("lead_id", leadId)
        : await supabase.from("lead_call_transcripts").insert(transcriptPayload);
      if (error?.code === "23505") continue; // Another sync claimed the call; never reassign it.
      if (error) throw new Error(error.message);
      if (!existingIds.has(callId)) synced += 1;
    }
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: (available
        ? `${matched.length} matching call${matched.length === 1 ? "" : "s"} checked; ${available} transcript${available === 1 ? "" : "s"} available, ${synced} newly saved.`
        : `${matched.length} matching call${matched.length === 1 ? "" : "s"} found, but Altus Contacts has not finished a transcript for them yet.`) + (skippedContacts ? " Some secondary numbers could not be matched safely." : ""),
      synced,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync call transcripts.",
    };
  }
}

export async function syncLeadTranscriptByCallId(
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const callId = String(formData.get("callId") ?? "").trim();
  if (!leadId || !/^\d+$/.test(callId))
    return { ok: false, message: "Enter a valid Altus Contact call ID." };
  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const [
    { data: lead, error: leadError },
    { data: authResult, error: authError },
    { data: leadAssignments, error: assignmentsError },
  ] = await Promise.all([
    supabase.from("leads").select("phone").eq("id", leadId).single(),
    supabase.auth.admin.getUserById(userId),
    supabase
      .from("lead_product_assignments")
      .select("id")
      .eq("lead_id", leadId)
      .eq("is_active", true),
  ]);
  const phone = normalizePhone(lead?.phone);
  const email = authResult.user?.email?.trim().toLowerCase();
  if (leadError || !phone)
    return {
      ok: false,
      message:
        "This lead needs a valid phone number before transcripts can be matched.",
    };
  if (authError || !email || assignmentsError)
    return {
      ok: false,
      message:
        "Your CRM email or product assignments are unavailable for Altus Contact sync.",
    };
  const automaticAssignmentId =
    leadAssignments?.length === 1 ? leadAssignments[0].id : null;
  try {
    const response = await altusContactsRequest<AltusCall>(`/calls/${callId}`);
    const call = response.data;
    if (!call)
      return { ok: false, message: "Altus Contact could not find that call." };
    if (!callHasPhone(call, phone))
      return {
        ok: false,
        message: "That call's phone number does not match this lead.",
      };
    const transcript = extractAltusTranscript(call);
    let { data: existingActivity } = await supabase
      .from("lead_activities")
      .select("id")
      .eq("lead_id", leadId)
      .eq("activity_type", "call")
      .contains("metadata", { source: "altus_contacts", call_id: callId })
      .maybeSingle();
    if (!existingActivity) {
      const { data: pendingDial } = await supabase
        .from("lead_activities")
        .select("id")
        .eq("lead_id", leadId)
        .eq("activity_type", "call")
        .contains("metadata", { source: "altus_contacts", request_id: callId })
        .maybeSingle();
      existingActivity = pendingDial;
    }
    const metadata = {
      source: "altus_contacts",
      call_id: callId,
      direction: call.direction ?? null,
      duration_seconds: call.duration_seconds ?? call.duration ?? null,
      started_at: call.started_at ?? call.created_at ?? null,
      connected: isConnected(call),
      transcript: transcript || null,
    };
    if (existingActivity) {
      const { error: activityError } = await supabase
        .from("lead_activities")
        .update({ note: altusCallActivityNote(call, transcript), metadata })
        .eq("id", existingActivity.id);
      if (activityError) throw new Error(activityError.message);
    } else {
      const caller = (await resolveAltusCallerAttribution([call.user])).get((call.user ?? "").trim().toLowerCase());
      const { error: activityError } = await supabase
        .from("lead_activities")
        .insert({
          lead_id: leadId,
          lead_product_assignment_id: assignmentId,
          activity_type: "call",
          note: altusCallActivityNote(call, transcript),
          metadata,
          created_by: caller?.id ?? userId,
          created_by_name: caller?.name ?? null,
          created_by_email: caller?.email ?? null,
        });
      if (activityError) throw new Error(activityError.message);
    }
    if (!transcript) {
      revalidatePath("/dashboard/leads");
      return {
        ok: true,
        message:
          "Call direction, time, and duration were saved. The transcript is not available yet.",
      };
    }
    const { data: existing } = await supabase
      .from("lead_call_transcripts")
      .select("id")
      .eq("altus_call_id", callId)
      .maybeSingle();
    const summaryInfo = extractAltusSummary(call);
    const { error } = await supabase.from("lead_call_transcripts").upsert(
      {
        lead_id: leadId,
        lead_product_assignment_id: automaticAssignmentId,
        altus_call_id: callId,
        transcript_text: transcript,
        summary: summaryInfo.summary || null,
        key_points: summaryInfo.keyPoints,
        action_items: summaryInfo.actionItems,
        sentiment: summaryInfo.sentiment,
        disposition: summaryInfo.disposition,
        language: summaryInfo.language,
        source_payload: call,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "altus_call_id" },
    );
    if (error) throw new Error(error.message);
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: existing
        ? "Transcript refreshed."
        : "Call transcript saved to this lead.",
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to sync call transcript.",
    };
  }
}

export async function attachTranscriptToProduct(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const transcriptId = String(formData.get("transcriptId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  if (!leadId || !transcriptId || !assignmentId)
    throw new Error("Choose a transcript and product.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const [
    { data: transcript, error: transcriptError },
    { data: assignment, error: assignmentError },
  ] = await Promise.all([
    supabase
      .from("lead_call_transcripts")
      .select("id, altus_call_id")
      .eq("id", transcriptId)
      .eq("lead_id", leadId)
      .single(),
    supabase
      .from("lead_product_assignments")
      .select("id, product:lead_products(code)")
      .eq("id", assignmentId)
      .eq("lead_id", leadId)
      .single(),
  ]);
  if (transcriptError || !transcript || assignmentError || !assignment)
    throw new Error("This transcript or product is no longer available.");
  const { error } = await supabase
    .from("lead_call_transcripts")
    .update({
      lead_product_assignment_id: assignmentId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", transcriptId);
  if (error) throw new Error(error.message);
  await supabase
    .from("lead_activities")
    .update({ lead_product_assignment_id: assignmentId })
    .eq("lead_id", leadId)
    .eq("activity_type", "call")
    .contains("metadata", {
      source: "altus_contacts",
      call_id: transcript.altus_call_id,
    });
  const product = Array.isArray(assignment.product)
    ? assignment.product[0]
    : assignment.product;
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "transcript_attached",
      note: `Altus call transcript #${transcript.altus_call_id} attached to ${product?.code ?? "this product"}.`,
      metadata: {
        transcript_id: transcriptId,
        altus_call_id: transcript.altus_call_id,
      },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
}

export async function updateLeadDetails(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const rawValues = String(formData.get("values") ?? "");
  if (!leadId) throw new Error("Lead is required.");
  let values: { key?: unknown; label?: unknown; value?: unknown }[];
  try {
    values = JSON.parse(rawValues);
  } catch {
    throw new Error("Invalid lead details.");
  }
  if (!Array.isArray(values) || values.length > 100)
    throw new Error("Invalid lead details.");

  const mobileUser = verifiedMobileUser(presetUser); // undefined for every web call
  const actor = mobileUser ?? await requireUser();
  const canOverrideReadOnly = actor.roles.includes("admin");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId, mobileUser);
  const [
    { data: lead, error: leadError },
    { data: columns, error: columnsError },
  ] = await Promise.all([
    supabase
      .from("leads")
      .select("first_name, last_name, email, phone, custom_data")
      .eq("id", leadId)
      .single(),
    supabase
      .from("lead_table_columns")
      // `read_only` is an optional future schema flag. Do not request it
      // here: existing CRM databases do not have that column yet, and a
      // missing column makes Supabase reject the whole configuration query.
      .select("field_key, label, source, field_type, options, computed_from"),
  ]);
  if (leadError || !lead) throw new Error("This lead is no longer available.");
  if (columnsError || !columns) throw new Error("Lead fields are unavailable.");

  const configured = new Map(
    columns.map((column) => [column.field_key, { ...column, read_only: false }]),
  );
  const customData = { ...(lead.custom_data ?? {}) } as Record<string, unknown>;
  const update: Record<string, unknown> = { custom_data: customData };
  const changes: { label: string; from: string; to: string }[] = [];
    const addressValues: Partial<Record<LeadAddressFieldKey, string>> = {};
    // A SPANCO custom dropdown is admin-created, not a system column, but "Abandoned" already means something
    // specific here (Call Resolution "Abandoned" releases the lead and surfaces it in admin's DND Master) —
    // moving SPANCO to Abandoned should move the lead there too, not sit as an unrelated label.
    let spancoAbandoned = false;
  let demoGivenSelected = false;
  for (const input of values) {
    const key = typeof input.key === "string" ? input.key : "";
    const value = typeof input.value === "string" ? input.value.trim() : "";
    const column = configured.get(key);
      const addressFieldKey = isLeadAddressFieldKey(key) ? key : null;
      // first_name/last_name/email/phone are handled unconditionally below regardless of whether this CRM
      // happens to also have a lead_table_columns row for them (e.g. "lead_name" is configured but a plain
      // "last_name" row often isn't) — so they must bypass the "no configured column" guard that custom fields need.
      const isStandardIdentityKey = key === "lead_name" || key === "first_name" || key === "last_name" || key === "email" || key === "phone" || key === "company_name";
      if ((!column && !addressFieldKey && !isStandardIdentityKey) || column?.computed_from?.length || (column?.read_only && !canOverrideReadOnly)) continue;
      const normalizedLabel = column?.label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "") ?? "";
    if (normalizedLabel === "channelpartner") continue;
    if (
      key === "lead_name" ||
      key === "first_name" ||
      normalizedLabel === "firstname"
    ) {
      const from = lead.first_name ?? "";
      if (from !== value) changes.push({ label: column?.label ?? "First name", from, to: value });
      update.first_name = value;
    } else if (key === "last_name" || normalizedLabel === "lastname") {
      const from = lead.last_name ?? "";
      if (from !== value) changes.push({ label: column?.label ?? "Last name", from, to: value });
      update.last_name = value || null;
    } else if (key === "email") {
      const from = lead.email ?? "";
      if (from !== value) changes.push({ label: column?.label ?? "Email", from, to: value });
      update.email = value || null;
    } else if (key === "phone") {
      const from = lead.phone ?? "";
      if (from !== value) changes.push({ label: column?.label ?? "Phone", from, to: value });
      update.phone = value || null;
    } else if (key === "company_name" && !column) {
      // Company has no dedicated leads column — it's always stored in custom_data, same as a custom field,
      // but (on at least some CRMs) with no lead_table_columns row of its own to configure it.
      const from = String(customData.company_name ?? "");
      if (from !== value) changes.push({ label: "Company", from, to: value });
      customData.company_name = value || null;
      } else if (addressFieldKey) {
        if (addressFieldKey === "google_map" && value && !isValidLeadLink(value)) {
          throw new Error("Google Map must start with https:// or www.");
        }
        const from = String(customData[addressFieldKey] ?? "");
        const label = column?.label ?? LEAD_ADDRESS_FIELD_DEFINITIONS.find((field) => field.field_key === addressFieldKey)?.label ?? addressFieldKey;
        if (from !== value) changes.push({ label, from, to: value });
        customData[addressFieldKey] = value;
        addressValues[addressFieldKey] = value;
    } else if (column?.source === "custom") {
      const options = Array.isArray(column.options)
        ? column.options.filter((option): option is string => typeof option === "string")
        : [];
      if (column.field_type === "dropdown" && value && !options.includes(value)) {
        throw new Error(`${column.label} must be selected from the configured dropdown options.`);
      }
      if (column.field_type === "number" && value && !Number.isFinite(Number(value))) {
        throw new Error(`${column.label} must be a valid number.`);
      }
      if (column.field_type === "date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(`${column.label} must be a valid date.`);
      }
      if (column.field_type === "link" && value && !isValidLeadLink(value)) {
        throw new Error(`${column.label} must start with https:// or www.`);
      }
      if (column.field_type === "checkbox" && !["", "true", "false"].includes(value)) {
        throw new Error(`${column.label} must be a valid checkbox value.`);
      }
      const isCheckbox = column.field_type === "checkbox";
      const from = isCheckbox ? (customData[key] ? "Yes" : "No") : String(customData[key] ?? "");
      const to = isCheckbox ? (value === "true" ? "Yes" : "No") : value;
      if (from !== to) changes.push({ label: column.label, from, to });
      customData[key] = isCheckbox ? value === "true" : value;
      if (normalizedLabel === "demogiven" && from !== to && to.toLowerCase() === "yes") demoGivenSelected = true;
      if (normalizedLabel === "spanco" && from !== to && to === "Abandoned") spancoAbandoned = true;
    }
  }
    const addressValidation = ["country", "state", "city"].some((key) => key in addressValues) ? validateLeadAddressLocation(
      Object.fromEntries(
        LEAD_ADDRESS_FIELD_DEFINITIONS.map((field) => [
          field.field_key,
          addressValues[field.field_key] ?? String(customData[field.field_key] ?? ""),
        ]),
      ) as Partial<Record<LeadAddressFieldKey, string>>,
    ) : null;
    if (addressValidation) throw new Error(addressValidation);
  if ("first_name" in update && !update.first_name)
    throw new Error("First name is required.");
  let demoResolutionId: string | null = null;
  if (demoGivenSelected) {
    const { data: assignment, error: assignmentError } = await supabase.from("lead_product_assignments").select("is_ambassador").eq("id", assignmentId).eq("lead_id", leadId).single();
    if (assignmentError) throw new Error(assignmentError.message);
    if (assignment?.is_ambassador) {
      const { data: resolution, error: resolutionError } = await supabase.from("lead_resolutions").select("id").ilike("name", "Demo Given").eq("is_active", true).maybeSingle();
      if (resolutionError || !resolution) throw new Error("The active Demo Given resolution is unavailable.");
      demoResolutionId = resolution.id;
    }
  }
  const { error } = await supabase
    .from("leads")
    .update(update)
    .eq("id", leadId);
  if (error) throw new Error(error.message);
  if (demoResolutionId) {
    const { error: resolutionError } = await supabase.from("lead_product_assignments").update({ latest_resolution_id: demoResolutionId, ringing_streak: 0, stall_streak: 0 }).eq("id", assignmentId).eq("lead_id", leadId);
    if (resolutionError) throw new Error(resolutionError.message);
    const { error: activityError } = await supabase.from("lead_activities").insert({ lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "resolution_updated", note: "Activity resolution set to Demo Given when Demo Given was marked Yes.", metadata: { resolution_id: demoResolutionId }, created_by: userId });
    if (activityError) throw new Error(activityError.message);
  }
  if (changes.length) {
    const { error: activityError } = await supabase
      .from("lead_activities")
      .insert({
        lead_id: leadId,
        lead_product_assignment_id: assignmentId,
        activity_type: "details_updated",
        note: `Updated ${changes.map((c) => `${c.label} (${c.from || "—"} → ${c.to || "—"})`).join(", ")}.`,
        metadata: { changes },
        created_by: userId,
      });
    if (activityError) throw new Error(activityError.message);
  }
  if (spancoAbandoned) {
    const { data: abandonedResolution } = await supabase
      .from("lead_resolutions")
      .select("id")
      .ilike("name", "Abandoned")
      .eq("is_active", true)
      .maybeSingle();
    if (abandonedResolution) {
      // Best-effort: the SPANCO value itself is already saved above regardless of whether this succeeds.
      try {
        const resolutionForm = new FormData();
        resolutionForm.set("leadId", leadId);
        resolutionForm.set("assignmentId", assignmentId);
        resolutionForm.set("resolutionId", abandonedResolution.id);
        await updateLeadResolutionInline(resolutionForm, mobileUser);
      } catch { /* ignore — SPANCO save already succeeded */ }
    }
  }
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

function normalizedCustomOption(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function isValidLeadLink(value: string) {
  if (!/^(https:\/\/|www\.)/i.test(value)) return false;
  try {
    const url = new URL(value.startsWith("www.") ? `https://${value}` : value);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

// "Nature of Business" is intentionally the only shared dropdown that a
// sales user may extend. The lead still has to be assigned to that user, and
// the field must already expose an Other/Others option.
export async function addNatureOfBusinessOption(formData: FormData): Promise<{ ok: boolean; message: string; value?: string }> {
  try {
    const actor = await requireUser();
    if (!actor.roles.some((role) => role === "admin" || role === "sales_executive" || role === "sales_manager")) {
      throw new Error("Only CRM sales users can add a Nature of Business option.");
    }
    const leadId = String(formData.get("leadId") ?? "");
    const assignmentId = String(formData.get("assignmentId") ?? "");
    const fieldKey = String(formData.get("fieldKey") ?? "");
    const requestedValue = String(formData.get("value") ?? "").trim().slice(0, 120);
    if (!leadId || !assignmentId || !fieldKey || !requestedValue) throw new Error("Enter a Nature of Business value.");

    const { supabase, userId } = await getEditableLead(leadId, assignmentId);
    const { data: column, error: columnError } = await supabase
      .from("lead_table_columns")
      .select("id, label, source, field_type, options")
      .eq("field_key", fieldKey)
      .maybeSingle();
    if (columnError || !column) throw new Error("Nature of Business field is not available.");
    if (column.source !== "custom" || column.field_type !== "dropdown" || normalizedCustomOption(column.label) !== "natureofbusiness") {
      throw new Error("Only the Nature of Business dropdown can be extended this way.");
    }
    const options = Array.isArray(column.options)
      ? column.options.filter((option): option is string => typeof option === "string" && Boolean(option.trim()))
      : [];
    if (!options.some((option) => ["other", "others"].includes(normalizedCustomOption(option)))) {
      throw new Error("Add an Other or Others option to Nature of Business before entering a custom value.");
    }
    const existingOption = options.find((option) => normalizedCustomOption(option) === normalizedCustomOption(requestedValue));
    const value = existingOption ?? requestedValue;
    if (!existingOption && options.length >= 200) throw new Error("Nature of Business already has the maximum of 200 options.");

    if (!existingOption) {
      const { error: optionsError } = await supabase
        .from("lead_table_columns")
        .update({ options: [...options, value] })
        .eq("id", column.id);
      if (optionsError) throw new Error(optionsError.message);
    }
    const { data: lead, error: leadError } = await supabase
      .from("leads")
      .select("custom_data")
      .eq("id", leadId)
      .single();
    if (leadError || !lead) throw new Error("This lead is no longer available.");
    const customData = { ...(lead.custom_data ?? {}), [fieldKey]: value };
    const { error: updateError } = await supabase
      .from("leads")
      .update({ custom_data: customData, updated_at: new Date().toISOString() })
      .eq("id", leadId);
    if (updateError) throw new Error(updateError.message);
    const { error: activityError } = await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "nature_of_business_added",
      note: `Nature of Business set to ${value}${existingOption ? "." : " and added to the dropdown."}`,
      metadata: { field_key: fieldKey, value, added_option: !existingOption },
      created_by: userId,
    });
    if (activityError) throw new Error(activityError.message);
    updateTag("lead-shared-config");
    revalidatePath("/dashboard/leads");
    revalidatePath("/dashboard/lead-settings");
    return { ok: true, message: existingOption ? "Nature of Business saved." : "Nature of Business added and saved.", value };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to add Nature of Business." };
  }
}

export async function updateLeadProductInline(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  if (!leadId || !productId)
    throw new Error("A lead and product are required.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const { data: product, error: productError } = await supabase
    .from("lead_products")
    .select("id, code, name")
    .eq("id", productId)
    .eq("is_active", true)
    .single();
  if (productError || !product) throw new Error("Choose an active product.");
  if (product.code === "AMBASSADOR") throw new Error("Add Ambassador product work through the Ambassador page, not here.");
  const { error } = await supabase
    .from("lead_product_assignments")
    .update({
      product_id: productId,
      stage_id: null,
      latest_resolution_id: null,
    })
    .eq("id", assignmentId);
  if (error) throw new Error(error.message);
  // Keep the legacy lead product/database fields aligned when this product
  // assignment is intentionally moved into the Uncategorized holding pool.
  if (product.code.trim().toUpperCase() === "UNCATEGORIZED") {
    const { error: leadError } = await supabase
      .from("leads")
      .update({
        product_id: product.id,
        stage_id: null,
        latest_resolution_id: null,
        lead_database: "uncategorized_leads",
      })
      .eq("id", leadId);
    if (leadError) throw new Error(leadError.message);
  }
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "product_updated",
      note: `Product changed to ${product.code || product.name}.`,
      metadata: { product_id: product.id },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  revalidatePath("/dashboard/uncategorized-leads");
}

export async function updateLeadStageInline(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const stageId = String(formData.get("stageId") ?? "");
  if (!leadId || !stageId) throw new Error("A lead and stage are required.");
  const { supabase, lead, userId } = await getEditableLead(
    leadId,
    assignmentId,
    presetUser,
  );
  const { data: stage, error: stageError } = await supabase
    .from("lead_stages")
    .select("id, name")
    .eq("id", stageId)
    .eq("product_id", lead.product_id)
    .eq("is_active", true)
    .single();
  if (stageError || !stage)
    throw new Error("Choose a stage for this lead's product.");
  const { data: previous } = await supabase
    .from("lead_product_assignments")
    .select("stage:lead_stages(name)")
    .eq("id", assignmentId)
    .maybeSingle();
  const previousStage = Array.isArray(previous?.stage) ? previous.stage[0] : previous?.stage;
  const { error } = await supabase
    .from("lead_product_assignments")
    .update({ stage_id: stageId })
    .eq("id", assignmentId);
  if (error) throw new Error(error.message);
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "stage_updated",
      note: previousStage?.name && previousStage.name !== stage.name ? `Stage changed from ${previousStage.name} to ${stage.name}.` : `Stage changed to ${stage.name}.`,
      metadata: { stage_id: stage.id, from: previousStage?.name ?? null, to: stage.name },
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

// BANT is a lead qualification score (Budget / Authority / Need / Timeline) — one system column with four
// sub-dropdowns, not a generic per-column value. Each sub-value is stored as its own scalar custom_data key
// (bant_b/bant_a/bant_n/bant_t), not nested under one "bant" object, because the workspace loader drops any
// custom_data value that isn't a plain scalar when it builds a lead's editable field map.
export async function updateLeadBantField(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>, actorSource?: string) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const field = String(formData.get("field") ?? "") as BantField;
  const value = String(formData.get("value") ?? "");
  if (!leadId || !BANT_FIELD_LABELS[field]) throw new Error("A lead and BANT field are required.");
  if (value && !BANT_OPTIONS[field].includes(value)) throw new Error("Choose a valid BANT option.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId, presetUser);
  const detail = String(formData.get("detail") ?? "").trim();
  let detailKey = "";
  if (value === "Confirmed" && (field === "b" || field === "n" || field === "t")) {
    if (!detail || detail.length > 2000) throw new Error("Enter the confirmation details (up to 2,000 characters).");
    if (field === "t") {
      const { data: columns, error } = await supabase.from("lead_table_columns").select("field_key, label, source, field_type, options").eq("source", "custom");
      if (error) throw new Error("Unable to load Expected Closing options.");
      const column = (columns ?? []).find((c) => String(c.label).trim().toLowerCase().replace(/[^a-z0-9]+/g, "") === "expectedclosing" && c.field_type === "dropdown");
      if (!column || !Array.isArray(column.options) || !column.options.includes(detail)) throw new Error("Choose a configured Expected Closing option.");
      detailKey = column.field_key;
    } else detailKey = field === "b" ? "bant_budget_range" : "bant_need_note";
  }
  const { data: leadRow, error: leadError } = await supabase
    .from("leads")
    .select("custom_data")
    .eq("id", leadId)
    .single();
  if (leadError || !leadRow) throw new Error("This lead is no longer available.");
  const customData: Record<string, unknown> =
    leadRow.custom_data && typeof leadRow.custom_data === "object" && !Array.isArray(leadRow.custom_data)
      ? { ...(leadRow.custom_data as Record<string, unknown>) }
      : {};
  const key = bantCustomKey(field);
  const from = String(customData[key] ?? "");
  customData[key] = value;
  if (detailKey) customData[detailKey] = detail;
  if (field === "a" && value === "Confirmed" && detail) customData.bant_decision_maker_name = detail.slice(0, 241);
  const { error } = await supabase
    .from("leads")
    .update({ custom_data: customData, updated_at: new Date().toISOString() })
    .eq("id", leadId);
  if (error) throw new Error(error.message);
  if (from !== value) {
    const label = BANT_FIELD_LABELS[field];
    const { error: activityError } = await supabase.from("lead_activities").insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "details_updated",
      note: `BANT ${label} changed from ${from || "—"} to ${value || "—"}.`,
      metadata: { changes: [{ label: `BANT ${label}`, from, to: value }] },
      created_by: userId,
      source: actorSource ?? (presetUser ? "mobile" : null),
    });
    if (activityError) throw new Error(activityError.message);
  }
  revalidatePath("/dashboard/leads");
}

export async function updateLeadResolutionInline(formData: FormData, presetUser?: Awaited<ReturnType<typeof requireUser>>, actorSource?: string) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const resolutionId = String(formData.get("resolutionId") ?? "");
  const followUpAt = String(formData.get("followUpAt") ?? "");
  const followUpNote = String(formData.get("followUpNote") ?? "").trim();
  const conversionAmountRaw = String(formData.get("conversionAmount") ?? "").trim();
  if (!leadId || !resolutionId)
    throw new Error("A lead and call resolution are required.");
  const followUpDate = followUpAt ? new Date(followUpAt) : null;
  if (followUpAt && (!followUpDate || Number.isNaN(followUpDate.getTime())))
    throw new Error("Choose a valid follow-up date and time.");
  const { supabase, lead, contact, userId } = await getEditableLead(
    leadId,
    assignmentId,
    presetUser,
  );
  // Fails open the same way the pickers do (components/crm2/LeadWindow.tsx's availableResolutions,
  // ResolutionPicker's options): a product with no resolution mappings configured yet shows every
  // resolution as a choice, so this check only enforces the mapping once the product actually has one.
  const { data: productMappings, error: productMappingsError } = await supabase
    .from("lead_product_resolutions")
    .select("id, resolution_id")
    .eq("product_id", lead.product_id);
  if (productMappingsError) throw new Error(productMappingsError.message);
  if (productMappings.length && !productMappings.some((m) => m.resolution_id === resolutionId))
    throw new Error("Choose a call resolution for this lead's product.");
  const update: {
    latest_resolution_id: string;
    next_follow_up_at?: string | null;
    focused_on?: null;
    stage_id?: string;
    ringing_streak?: number;
    stall_streak?: number;
    conversion_amount?: number;
  } = {
    latest_resolution_id: resolutionId,
  };
  if (followUpDate) update.next_follow_up_at = followUpDate.toISOString();
  const { data: resolution } = await supabase
    .from("lead_resolutions")
    .select("name")
    .eq("id", resolutionId)
    .single();
  const resolutionName = resolution?.name ?? "selected resolution";
  const normalizedResolution = resolutionName
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[,_/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Five Ringing resolutions in a row (no other resolution in between) sends
  // the lead back to Admin's unassigned pool, the same release used for
  // Abandoned. Any other resolution breaks the streak back to zero. Ten
  // consecutive resolutions from the "No Busy" / "Call Back" / "Call for
  // Next" group do the same, counted together as one streak since they're
  // all stall outcomes with no real progress.
  // Matches "Ringing" and renamed/merged variants like "Ringing/Did Not Pick" or
  // "Ringing Did Not Pick" — the slash is normalized to a space above, so this
  // catches the resolution whether or not an admin has renamed it to include
  // "Did Not Pick".
  const isRinging = /^ringing\b/.test(normalizedResolution);
  const isStallFamily = ["no busy", "call back", "call for next"].includes(normalizedResolution);
  const { data: currentAssignment, error: currentAssignmentError } = await supabase
    .from("lead_product_assignments")
    .select("ringing_streak, stall_streak")
    .eq("id", assignmentId)
    .single();
  if (currentAssignmentError) throw new Error(currentAssignmentError.message);
  const nextRingingStreak = isRinging ? (currentAssignment?.ringing_streak ?? 0) + 1 : 0;
  const releasesForRingingStreak = isRinging && nextRingingStreak >= 5;
  update.ringing_streak = releasesForRingingStreak ? 0 : nextRingingStreak;
  const nextStallStreak = isStallFamily ? (currentAssignment?.stall_streak ?? 0) + 1 : 0;
  const releasesForStallStreak = isStallFamily && nextStallStreak >= 10;
  update.stall_streak = releasesForStallStreak ? 0 : nextStallStreak;
  const requiresFollowUp =
    /follow\s*up/i.test(normalizedResolution) ||
    normalizedResolution === "verbal yes" ||
    normalizedResolution === "scheduled" ||
    normalizedResolution === "meeting scheduled" ||
    normalizedResolution === "invite again" ||
    normalizedResolution === "tentative" ||
    normalizedResolution === "next month";
  if (requiresFollowUp && !followUpDate)
    throw new Error("Choose a follow-up date and time.");
  const isInviteAgain = normalizedResolution === "invite again" && Boolean(followUpDate);
  // "Cancelled" / "Meeting Cancelled" clears the pending follow-up date (nothing is scheduled
  // anymore) and requires a note explaining why, same spot where that note is captured for other
  // resolutions — no date is asked for here.
  const isCancelled = normalizedResolution === "cancelled" || normalizedResolution === "meeting cancelled";
  if (isCancelled && !followUpNote)
    throw new Error("Add a note explaining why this was cancelled.");

  const requiresConversionAmount = ["fully paid", "partial paid"].includes(normalizedResolution);
  if (requiresConversionAmount) {
    const conversionAmount = Number(conversionAmountRaw);
    if (!conversionAmountRaw || Number.isNaN(conversionAmount) || conversionAmount <= 0)
      throw new Error("Enter the conversion amount.");
    update.conversion_amount = conversionAmount;
  }

  let transfersToPsOnboarding = false;
  if (["deposit paid", "fully paid"].includes(normalizedResolution)) {
    const [{ data: sourceProduct }, { data: sourceAssignment }] = await Promise.all([
      supabase.from("lead_products").select("code").eq("id", lead.product_id).single(),
      supabase.from("lead_product_assignments").select("stage:lead_stages(name)").eq("id", assignmentId).single(),
    ]);
    const sourceStage = Array.isArray(sourceAssignment?.stage) ? sourceAssignment.stage[0] : sourceAssignment?.stage;
    transfersToPsOnboarding = sourceProduct?.code?.trim().toUpperCase() === "PSO" && sourceStage?.name?.trim().toLowerCase() === "post pso";
  }

  // Registration is product-specific: a PSO registration begins at Pre PSO,
  // and a BSSO registration begins at Pre BSSO.  Do not apply this to other
  // products that happen to use a similarly named resolution.
  let registeredStageName: string | null = null;
  if (normalizedResolution === "registered") {
    const { data: product, error: productError } = await supabase
      .from("lead_products")
      .select("code")
      .eq("id", lead.product_id)
      .single();
    if (productError || !product)
      throw new Error("This lead's product could not be found.");

    const productCode = product.code.trim().toUpperCase();
    registeredStageName =
      productCode === "PSO"
        ? "Pre PSO"
        : productCode === "BSSO"
          ? "Pre BSSO"
          : null;

    if (registeredStageName) {
      const { data: stage, error: stageError } = await supabase
        .from("lead_stages")
        .select("id")
        .eq("product_id", lead.product_id)
        .eq("name", registeredStageName)
        .eq("is_active", true)
        .maybeSingle();
      if (stageError || !stage)
        throw new Error(
          `${registeredStageName} is not configured for this product. Ask an admin to add the stage first.`,
        );
      update.stage_id = stage.id;
    }
  }
  // "I will get back" also covers its renamed/merged variants ("I will get Back/Don't follow up",
  // and the "I wil get back" typo some products were configured with) — apostrophes are stripped
  // above, so this matches on the "i will get back"/"i wil get back" prefix regardless of what
  // (if anything) follows it.
  const isDoNotCall =
    [
      "dnd",
      "not interested",
      "lost",
      "wrong number",
      "junk lead",
      "escalated",
      "already done",
    ].includes(normalizedResolution) || /^i\s*wi?ll?\s*get\s*back\b/.test(normalizedResolution);
  const isJunkLead = normalizedResolution === "junk lead";
  const isOldGraduate = normalizedResolution === "old graduate";
  const isAbandoned = normalizedResolution === "abandoned";
  // Status work remains assigned to its current owner. It is hidden from Lead Master,
  // but administrators and Sales Managers can reassign it from its status workspace.
  // Abandoned work returns to Admin's unassigned pool. The activity trail
  // below preserves the CRM user who released it and the exact time. Five
  // consecutive Ringing resolutions releases it the same way.
  const releasesAssignment = isAbandoned || releasesForRingingStreak || releasesForStallStreak;
  if (releasesAssignment || isCancelled) update.next_follow_up_at = null;
  // Status-work leads remain owned by the CRM user, but must immediately leave
  // the daily calling list. Lead Master visibility is handled by resolution
  // filtering in the workspace.
  if (isDoNotCall || isOldGraduate) update.focused_on = null;
  if (isDoNotCall) {
    const { error: doNotCallError } = await supabase
      .from("lead_do_not_call_entries")
      .upsert(
        {
          user_id: userId,
          lead_id: leadId,
          lead_product_assignment_id: assignmentId,
          resolution_id: resolutionId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,lead_product_assignment_id" },
      );
    if (doNotCallError)
      throw new Error(
        doNotCallError.code === "42P01" || doNotCallError.code === "PGRST205"
          ? "Do Not Call is not set up yet. Run the Do Not Call database migration first."
          : doNotCallError.message,
      );
  }
  if (isJunkLead) {
    const identifiers = [
      ...(normalizePhone(contact.phone)
        ? [{ identifier_type: "phone", identifier_value: normalizePhone(contact.phone)! }]
        : []),
      ...(normalizeLeadEmail(contact.email)
        ? [{ identifier_type: "email", identifier_value: normalizeLeadEmail(contact.email)! }]
        : []),
    ];
    if (identifiers.length) {
      const { error: suppressionError } = await supabase
        .from("lead_junk_suppressions")
        .upsert(
          identifiers.map((identifier) => ({
            ...identifier,
            source_lead_id: leadId,
            marked_by: userId,
            marked_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })),
          { onConflict: "identifier_type,identifier_value" },
        );
      if (suppressionError)
        throw new Error(
          suppressionError.code === "42P01" || suppressionError.code === "PGRST205"
            ? "Junk Lead suppression is not set up yet. Run the Junk Lead database migration first."
            : suppressionError.message,
        );
    }
  }
  if (isOldGraduate) {
    const { error: oldGraduateError } = await supabase
      .from("lead_old_graduate_entries")
      .upsert(
        {
          user_id: userId,
          lead_id: leadId,
          lead_product_assignment_id: assignmentId,
          resolution_id: resolutionId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,lead_product_assignment_id" },
      );
    if (oldGraduateError)
      throw new Error(
        oldGraduateError.code === "42P01" ||
          oldGraduateError.code === "PGRST205"
          ? "Old Graduate is not set up yet. Run the Old Graduate database migration first."
          : oldGraduateError.message,
      );
  }
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "resolution_updated",
      note: `Activity resolution set to ${resolutionName}.${requiresConversionAmount ? ` Conversion amount: ${update.conversion_amount}.` : ""}${registeredStageName ? ` Moved to ${registeredStageName}.` : ""}${isAbandoned ? " Released to Admin's unassigned pool and available in the Abandoned workspace." : releasesForRingingStreak ? " Released to Admin's unassigned pool after 5 consecutive Ringing resolutions." : releasesForStallStreak ? " Released to Admin's unassigned pool after 10 consecutive No Busy/Call Back/Call for Next resolutions." : isDoNotCall || isOldGraduate ? " It remains assigned and is available only in its status workspace." : isCancelled ? " Follow-up date cleared." : ""}${isCancelled && followUpNote ? ` Note: ${followUpNote}` : ""}`,
      metadata: {
        resolution_id: resolutionId,
        released_to_admin_pool: releasesAssignment,
        ringing_streak: update.ringing_streak,
        stall_streak: update.stall_streak,
        ...(requiresConversionAmount ? { conversion_amount: update.conversion_amount } : {}),
        ...(isCancelled && followUpNote ? { cancellation_note: followUpNote } : {}),
      },
      created_by: userId,
      source: actorSource ?? (presetUser ? "mobile" : null),
    });
  if (activityError) throw new Error(activityError.message);
  if (releasesAssignment) {
    const { error: releaseActivityError } = await supabase
      .from("lead_activities")
      .insert({
        lead_id: leadId,
        lead_product_assignment_id: assignmentId,
        activity_type: "lead_released",
        note: releasesForRingingStreak ? "Released to Admin's unassigned pool after 5 consecutive Ringing resolutions." : releasesForStallStreak ? "Released to Admin's unassigned pool after 10 consecutive No Busy/Call Back/Call for Next resolutions." : `Released to Admin's unassigned pool after ${resolutionName}.`,
        metadata: { resolution_id: resolutionId, released_by: userId, released_for_ringing_streak: releasesForRingingStreak, released_for_stall_streak: releasesForStallStreak },
        created_by: userId,
        source: actorSource ?? (presetUser ? "mobile" : null),
      });
    if (releaseActivityError) throw new Error(releaseActivityError.message);
  }
  const { error } = await supabase
    .from("lead_product_assignments")
    .update(
      releasesAssignment
        ? {
            ...update,
            assigned_to: null,
            assigned_at: null,
            focused_on: null,
            assignment_origin: "released",
          }
        : update,
    )
    .eq("id", assignmentId);
  if (error) throw new Error(error.message);
  if (followUpDate) {
    const { error: followUpActivityError } = await supabase
      .from("lead_activities")
      .insert({
        lead_id: leadId,
        lead_product_assignment_id: assignmentId,
        activity_type: "follow_up_scheduled",
        note: followUpNote
          ? `Follow-up scheduled: ${followUpNote}`
          : "Follow-up scheduled.",
        follow_up_at: followUpDate.toISOString(),
        metadata: followUpNote ? { follow_up_note: followUpNote } : {},
        created_by: userId,
        source: actorSource ?? (presetUser ? "mobile" : null),
      });
    if (followUpActivityError) throw new Error(followUpActivityError.message);
  }
  if (isInviteAgain) {
    // Best-effort and kept out of the main update above: this column only exists once the Invite
    // Again reminder migration has run, and a resolution save must still succeed before then.
    await supabase
      .from("lead_product_assignments")
      .update({ invite_again_reminder_notified_at: null })
      .eq("id", assignmentId);
  }
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  if (isDoNotCall) revalidatePath("/dashboard/dnd-master");
  if (isAbandoned) revalidatePath("/dashboard/dnd-master");
  if (isOldGraduate) revalidatePath("/dashboard/old-graduate-master");
  revalidatePath("/dashboard/my-ambassador");
  revalidatePath("/dashboard/products", "layout");
  return { transferredToPsOnboarding: transfersToPsOnboarding };
}

export async function updateLeadFollowUp(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const followUpAt = String(formData.get("followUpAt") ?? "");
  const followUpDate = followUpAt ? new Date(followUpAt) : null;
  if (!leadId || !followUpDate || Number.isNaN(followUpDate.getTime()))
    throw new Error("Choose a valid follow-up date and time.");
  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const { error } = await supabase
    .from("lead_product_assignments")
    .update({ next_follow_up_at: followUpDate.toISOString() })
    .eq("id", assignmentId);
  if (error) throw new Error(error.message);
  const { error: activityError } = await supabase
    .from("lead_activities")
    .insert({
      lead_id: leadId,
      lead_product_assignment_id: assignmentId,
      activity_type: "follow_up_rescheduled",
      note: "Follow-up date updated.",
      follow_up_at: followUpDate.toISOString(),
      created_by: userId,
    });
  if (activityError) throw new Error(activityError.message);
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
}

// A <input type="datetime-local"> value ("YYYY-MM-DDTHH:mm") carries no timezone — `new Date(...)` parses it in
// whatever timezone the server process happens to be running in, not the IST the picker is meant for. On a
// server that isn't itself set to IST (most production hosts default to UTC) that silently shifts every
// scheduled meeting by the IST offset. Anchor it to IST explicitly instead of trusting the server's local zone.
function parseIstDateTimeLocal(raw: string): Date {
  const withSeconds = raw.length === 16 ? `${raw}:00` : raw;
  return new Date(`${withSeconds}+05:30`);
}

function normalizeResolutionName(name: string) {
  return name.trim().toLowerCase().replace(/[,_/-]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Scheduling a Zoom meeting, Google Meet, or physical meeting invite is itself the outcome of that
 * call — it should set the lead's Activity Resolution to "Meeting Scheduled" (or "Scheduled" where
 * that product hasn't configured "Meeting Scheduled"), the same way picking it manually would, instead
 * of leaving the resolution on whatever it was before the meeting was booked. Best-effort: a failure
 * here must never undo an already-created meeting, so errors are swallowed. `meetingAt` is omitted for
 * the physical-meeting invite, which has no date field of its own — the resolution still changes, just
 * without moving the follow-up date. */
async function applyMeetingScheduledResolution(
  supabase: ReturnType<typeof createAdminClient>,
  params: { leadId: string; assignmentId: string; productId: string; userId: string; meetingAt?: Date; via: string },
) {
  try {
    const { data: mappings } = await supabase
      .from("lead_product_resolutions")
      .select("resolution_id, resolution:lead_resolutions(id, name, is_active)")
      .eq("product_id", params.productId)
      .eq("is_active", true);
    const candidates = (mappings ?? [])
      .map((mapping) => (Array.isArray(mapping.resolution) ? mapping.resolution[0] : mapping.resolution))
      .filter((resolution): resolution is { id: string; name: string; is_active: boolean } => Boolean(resolution?.is_active));
    const target =
      candidates.find((resolution) => normalizeResolutionName(resolution.name) === "meeting scheduled") ??
      candidates.find((resolution) => normalizeResolutionName(resolution.name) === "scheduled");
    if (!target) return;
    const { error: updateError } = await supabase
      .from("lead_product_assignments")
      .update({
        latest_resolution_id: target.id,
        ringing_streak: 0,
        stall_streak: 0,
        ...(params.meetingAt ? { next_follow_up_at: params.meetingAt.toISOString() } : {}),
      })
      .eq("id", params.assignmentId);
    if (updateError) return;
    await supabase.from("lead_activities").insert({
      lead_id: params.leadId,
      lead_product_assignment_id: params.assignmentId,
      activity_type: "resolution_updated",
      note: `Activity resolution set to ${target.name} (${params.via} scheduled).`,
      metadata: { resolution_id: target.id, auto_set_via: params.via },
      created_by: params.userId,
    });
  } catch {
    // Meeting already created — never fail the caller over this.
  }
}

export async function scheduleLeadZoomMeeting(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<{ ok: boolean; message: string; joinUrl?: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const topic = String(formData.get("topic") ?? "").trim();
  const agenda = String(formData.get("agenda") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "");
  const duration = Number(formData.get("duration") ?? 0);
  const startDate = parseIstDateTimeLocal(startTime);
  const extraEmails = [...new Set(
    String(formData.get("extraEmails") ?? "")
      .split(/[,\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )];
  if (
    !leadId ||
    !topic ||
    topic.length > 200 ||
    agenda.length > 2000 ||
    !startTime ||
    Number.isNaN(startDate.getTime()) ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 480
  )
    return {
      ok: false,
      message:
        "Enter a title, valid meeting time, and duration between 5 and 480 minutes.",
    };
  if (extraEmails.length > 20 || extraEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    return {
      ok: false,
      message: "Enter valid email addresses (up to 20), separated by commas.",
    };
  const attachmentRaw = String(formData.get("attachment") ?? "").trim();
  let attachment: { url: string; name: string; mime: string; size: number } | null = null;
  if (attachmentRaw) {
    let parsed: { url?: unknown; name?: unknown; mime?: unknown; size?: unknown };
    try {
      parsed = JSON.parse(attachmentRaw);
    } catch {
      return { ok: false, message: "Invalid attachment." };
    }
    try {
      const url = validateCdnAttachment(String(parsed.url ?? ""), String(parsed.name ?? ""), String(parsed.mime ?? ""), Number(parsed.size ?? 0));
      attachment = { url, name: String(parsed.name ?? "attachment").slice(0, 180), mime: String(parsed.mime ?? "").slice(0, 120), size: Math.floor(Number(parsed.size ?? 0)) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "Invalid attachment." };
    }
  }

  const { supabase, lead, userId } = await getEditableLead(
    leadId,
    assignmentId,
    verifiedMobileUser(presetUser),
  );
  const { data: leadDetails, error: leadError } = await supabase
    .from("leads")
    .select("first_name, last_name, email")
    .eq("id", leadId)
    .single();
  if (leadError || !leadDetails?.email)
    return {
      ok: false,
      message:
        "This lead needs an email address before sending a Zoom invitation.",
    };
  const hostEmail = process.env.ZOOM_HOST_EMAIL?.trim();
  if (!hostEmail)
    return {
      ok: false,
      message:
        "Zoom host is not configured. Add ZOOM_HOST_EMAIL to .env.local.",
    };
  const salesPersonIds = [...new Set([userId, lead.assigned_to].filter((id): id is string => Boolean(id)))];
  const salesPersonAuthResults = await Promise.all(
    salesPersonIds.map((id) => supabase.auth.admin.getUserById(id)),
  );
  const salesPersonEmails = salesPersonAuthResults
    .map((result) => result.data.user?.email)
    .filter((email): email is string => Boolean(email));

  try {
    const meeting = await createZoomMeeting({
      hostEmail,
      topic,
      agenda,
      startTime: startDate.toISOString(),
      duration,
    });
    const { error: saveError } = await supabase
      .from("lead_zoom_meetings")
      .insert({
        lead_id: lead.lead_id,
        zoom_meeting_id: String(meeting.id),
        host_user_id: userId,
        topic,
        agenda: agenda || null,
        start_time: startDate.toISOString(),
        duration_minutes: duration,
        join_url: meeting.join_url,
        start_url: meeting.start_url ?? null,
        password: meeting.password ?? null,
      });
    if (saveError) throw new Error(saveError.message);
    const name =
      [leadDetails.first_name, leadDetails.last_name]
        .filter(Boolean)
        .join(" ") || "there";
    const allInviteEmails = [...new Set([leadDetails.email, ...salesPersonEmails, ...extraEmails])];
    let inviteMessage = "Invitation email sent.";
    try {
      await sendLeadMeetingInvitation({
        userId,
        email: allInviteEmails,
        name,
        topic,
        agenda,
        startTime: startDate.toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        }),
        duration,
        joinUrl: meeting.join_url,
        meetingId: String(meeting.id),
        password: meeting.password ?? null,
        attachments: attachment ? [{ filename: attachment.name, path: attachment.url }] : undefined,
      });
    } catch (error) {
      inviteMessage = `Meeting created, but ${error instanceof Error ? error.message : "the invitation email could not be sent."}`;
    }
    const { error: activityError } = await supabase
      .from("lead_activities")
      .insert({
        lead_id: lead.lead_id,
        lead_product_assignment_id: assignmentId,
        activity_type: "zoom_meeting_scheduled",
        note: `Zoom meeting scheduled: ${topic}. ${inviteMessage} Recipients: ${allInviteEmails.join(", ")}.${attachment ? ` Attachment: ${attachment.name}.` : ""}`,
        metadata: {
          zoom_meeting_id: String(meeting.id),
          join_url: meeting.join_url,
          start_time: startDate.toISOString(),
          duration_minutes: duration,
        },
        created_by: userId,
      });
    if (activityError) throw new Error(activityError.message);
    if (attachment) {
      await supabase.from("lead_activities").insert({
        lead_id: lead.lead_id,
        lead_product_assignment_id: assignmentId,
        activity_type: "note",
        note: `Attachment sent with Zoom meeting invitation: ${topic}.`,
        metadata: { attachments: [{ url: attachment.url, name: attachment.name }] },
        created_by: userId,
      });
    }
    await applyMeetingScheduledResolution(supabase, {
      leadId: lead.lead_id,
      assignmentId,
      productId: lead.product_id,
      userId,
      meetingAt: startDate,
      via: "Zoom meeting",
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: inviteMessage, joinUrl: meeting.join_url };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to schedule Zoom meeting.",
    };
  }
}

export async function scheduleLeadGoogleMeet(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<{ ok: boolean; message: string; meetUrl?: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const topic = String(formData.get("topic") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "");
  const duration = Number(formData.get("duration") ?? 0);
  const startDate = parseIstDateTimeLocal(startTime);
  const extraEmails = [...new Set(
    String(formData.get("extraEmails") ?? "")
      .split(/[,\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )];
  if (
    !leadId ||
    !assignmentId ||
    !topic ||
    topic.length > 200 ||
    description.length > 2000 ||
    !startTime ||
    Number.isNaN(startDate.getTime()) ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 480
  )
    return {
      ok: false,
      message:
        "Enter a title, valid meeting time, and duration between 5 and 480 minutes.",
    };
  if (extraEmails.length > 20 || extraEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    return {
      ok: false,
      message: "Enter valid email addresses (up to 20), separated by commas.",
    };
  const attachmentRaw = String(formData.get("attachment") ?? "").trim();
  let attachment: { url: string; name: string; mime: string; size: number } | null = null;
  if (attachmentRaw) {
    let parsed: { url?: unknown; name?: unknown; mime?: unknown; size?: unknown };
    try {
      parsed = JSON.parse(attachmentRaw);
    } catch {
      return { ok: false, message: "Invalid attachment." };
    }
    try {
      const url = validateCdnAttachment(String(parsed.url ?? ""), String(parsed.name ?? ""), String(parsed.mime ?? ""), Number(parsed.size ?? 0));
      attachment = { url, name: String(parsed.name ?? "attachment").slice(0, 180), mime: String(parsed.mime ?? "").slice(0, 120), size: Math.floor(Number(parsed.size ?? 0)) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "Invalid attachment." };
    }
  }
  const { supabase, lead, userId } = await getEditableLead(
    leadId,
    assignmentId,
    verifiedMobileUser(presetUser),
  );
  const { data: leadDetails, error: leadError } = await supabase
    .from("leads")
    .select("first_name, last_name, email")
    .eq("id", leadId)
    .single();
  if (leadError || !leadDetails?.email)
    return {
      ok: false,
      message:
        "This lead needs an email address before sending a Google Calendar invitation.",
    };
  const salesPersonIds = [...new Set([userId, lead.assigned_to].filter((id): id is string => Boolean(id)))];
  const salesPersonAuthResults = await Promise.all(
    salesPersonIds.map((id) => supabase.auth.admin.getUserById(id)),
  );
  const salesPersonEmails = salesPersonAuthResults
    .map((result) => result.data.user?.email)
    .filter((email): email is string => Boolean(email));
  const allAttendeeEmails = [...new Set([leadDetails.email, ...salesPersonEmails, ...extraEmails])];
  try {
    const meeting = await createGoogleMeetEvent({
      topic,
      description,
      startTime: startDate.toISOString(),
      duration,
      attendeeEmails: allAttendeeEmails,
    });
    const { error: saveError } = await supabase
      .from("lead_google_meetings")
      .insert({
        lead_id: lead.lead_id,
        lead_product_assignment_id: assignmentId,
        google_event_id: meeting.eventId,
        host_user_id: userId,
        topic,
        description: description || null,
        start_time: startDate.toISOString(),
        duration_minutes: duration,
        meet_url: meeting.meetUrl,
        calendar_url: meeting.calendarUrl,
      });
    if (saveError) throw new Error(saveError.message);
    const clientName =
      [leadDetails.first_name, leadDetails.last_name]
        .filter(Boolean)
        .join(" ") || "there";
    const clientInviteEmails = [...new Set([leadDetails.email, ...salesPersonEmails, ...extraEmails])];
    let inviteMessage = "Calendar invitation sent.";
    try {
      await sendLeadGoogleMeetInvitation({
        userId,
        email: clientInviteEmails,
        name: clientName,
        topic,
        description,
        startTime: startDate.toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        }),
        duration,
        meetUrl: meeting.meetUrl,
        attachments: attachment ? [{ filename: attachment.name, path: attachment.url }] : undefined,
      });
    } catch (error) {
      inviteMessage = `Meeting created, but ${error instanceof Error ? error.message : "the invitation email could not be sent."}`;
    }
    const { error: activityError } = await supabase
      .from("lead_activities")
      .insert({
        lead_id: lead.lead_id,
        lead_product_assignment_id: assignmentId,
        activity_type: "google_meet_scheduled",
        note: `Google Meet scheduled: ${topic}. ${inviteMessage} Recipients: ${clientInviteEmails.join(", ")}.${attachment ? ` Attachment: ${attachment.name}.` : ""}`,
        metadata: {
          google_event_id: meeting.eventId,
          meet_url: meeting.meetUrl,
          start_time: startDate.toISOString(),
          duration_minutes: duration,
        },
        created_by: userId,
      });
    if (activityError) throw new Error(activityError.message);
    if (attachment) {
      await supabase.from("lead_activities").insert({
        lead_id: lead.lead_id,
        lead_product_assignment_id: assignmentId,
        activity_type: "note",
        note: `Attachment sent with Google Meet invitation: ${topic}.`,
        metadata: { attachments: [{ url: attachment.url, name: attachment.name }] },
        created_by: userId,
      });
    }
    await applyMeetingScheduledResolution(supabase, {
      leadId: lead.lead_id,
      assignmentId,
      productId: lead.product_id,
      userId,
      meetingAt: startDate,
      via: "Google Meet",
    });
    revalidatePath("/dashboard/leads");
    return {
      ok: true,
      message: meeting.autoRecordingAccepted
        ? `Google Meet created. ${inviteMessage} This meeting will record automatically.`
        : `Google Meet created. ${inviteMessage} Google did not confirm auto-recording for this meeting — your Workspace plan may not support it.`,
      meetUrl: meeting.meetUrl,
    };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? error.message
          : "Unable to schedule Google Meet.",
    };
  }
}

export async function rescheduleLeadZoomMeeting(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<{ ok: boolean; message: string }> {
  const meetingRowId = String(formData.get("meetingId") ?? "");
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const topic = String(formData.get("topic") ?? "").trim();
  const agenda = String(formData.get("agenda") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "");
  const duration = Number(formData.get("duration") ?? 0);
  const startDate = parseIstDateTimeLocal(startTime);
  const extraEmails = [...new Set(
    String(formData.get("extraEmails") ?? "")
      .split(/[,\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )];
  if (
    !meetingRowId ||
    !leadId ||
    !topic ||
    topic.length > 200 ||
    agenda.length > 2000 ||
    !startTime ||
    Number.isNaN(startDate.getTime()) ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 480
  )
    return {
      ok: false,
      message:
        "Enter a title, valid meeting time, and duration between 5 and 480 minutes.",
    };
  if (extraEmails.length > 20 || extraEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    return {
      ok: false,
      message: "Enter valid email addresses (up to 20), separated by commas.",
    };

  const { supabase, lead, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
  const [{ data: leadDetails, error: leadError }, { data: existingMeeting, error: meetingError }] = await Promise.all([
    supabase.from("leads").select("first_name, last_name, email").eq("id", leadId).single(),
    supabase.from("lead_zoom_meetings").select("zoom_meeting_id, join_url, password").eq("id", meetingRowId).eq("lead_id", leadId).single(),
  ]);
  if (leadError || !leadDetails?.email)
    return { ok: false, message: "This lead needs an email address before sending a Zoom invitation." };
  if (meetingError || !existingMeeting)
    return { ok: false, message: "This meeting is no longer available." };
  const salesPersonIds = [...new Set([userId, lead.assigned_to].filter((id): id is string => Boolean(id)))];
  const salesPersonAuthResults = await Promise.all(salesPersonIds.map((id) => supabase.auth.admin.getUserById(id)));
  const salesPersonEmails = salesPersonAuthResults.map((result) => result.data.user?.email).filter((email): email is string => Boolean(email));

  try {
    await updateZoomMeeting({
      meetingId: existingMeeting.zoom_meeting_id,
      topic,
      agenda,
      startTime: startDate.toISOString(),
      duration,
    });
    const { error: saveError } = await supabase
      .from("lead_zoom_meetings")
      .update({ topic, agenda: agenda || null, start_time: startDate.toISOString(), duration_minutes: duration })
      .eq("id", meetingRowId);
    if (saveError) throw new Error(saveError.message);
    const name = [leadDetails.first_name, leadDetails.last_name].filter(Boolean).join(" ") || "there";
    const allInviteEmails = [...new Set([leadDetails.email, ...salesPersonEmails, ...extraEmails])];
    let inviteMessage = "Reschedule email sent.";
    try {
      await sendLeadMeetingInvitation({
        userId,
        email: allInviteEmails,
        name,
        topic,
        agenda,
        startTime: startDate.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        duration,
        joinUrl: existingMeeting.join_url,
        meetingId: existingMeeting.zoom_meeting_id,
        password: existingMeeting.password ?? null,
        rescheduled: true,
      });
    } catch (error) {
      inviteMessage = `Meeting rescheduled, but ${error instanceof Error ? error.message : "the notification email could not be sent."}`;
    }
    await supabase.from("lead_activities").insert({
      lead_id: lead.lead_id,
      lead_product_assignment_id: assignmentId,
      activity_type: "zoom_meeting_scheduled",
      note: `Zoom meeting rescheduled: ${topic}. ${inviteMessage} Recipients: ${allInviteEmails.join(", ")}.`,
      metadata: {
        zoom_meeting_id: existingMeeting.zoom_meeting_id,
        join_url: existingMeeting.join_url,
        start_time: startDate.toISOString(),
        duration_minutes: duration,
      },
      created_by: userId,
    });
    await applyMeetingScheduledResolution(supabase, {
      leadId: lead.lead_id,
      assignmentId,
      productId: lead.product_id,
      userId,
      meetingAt: startDate,
      via: "Zoom meeting",
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: inviteMessage };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to reschedule the Zoom meeting." };
  }
}

export async function rescheduleLeadGoogleMeet(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<{ ok: boolean; message: string }> {
  const meetingRowId = String(formData.get("meetingId") ?? "");
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const topic = String(formData.get("topic") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const startTime = String(formData.get("startTime") ?? "");
  const duration = Number(formData.get("duration") ?? 0);
  const startDate = parseIstDateTimeLocal(startTime);
  const extraEmails = [...new Set(
    String(formData.get("extraEmails") ?? "")
      .split(/[,\s]+/)
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean),
  )];
  if (
    !meetingRowId ||
    !leadId ||
    !assignmentId ||
    !topic ||
    topic.length > 200 ||
    description.length > 2000 ||
    !startTime ||
    Number.isNaN(startDate.getTime()) ||
    !Number.isInteger(duration) ||
    duration < 5 ||
    duration > 480
  )
    return {
      ok: false,
      message:
        "Enter a title, valid meeting time, and duration between 5 and 480 minutes.",
    };
  if (extraEmails.length > 20 || extraEmails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
    return {
      ok: false,
      message: "Enter valid email addresses (up to 20), separated by commas.",
    };

  const { supabase, lead, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
  const [{ data: leadDetails, error: leadError }, { data: existingMeeting, error: meetingError }] = await Promise.all([
    supabase.from("leads").select("first_name, last_name, email").eq("id", leadId).single(),
    supabase.from("lead_google_meetings").select("google_event_id, meet_url").eq("id", meetingRowId).eq("lead_id", leadId).single(),
  ]);
  if (leadError || !leadDetails?.email)
    return { ok: false, message: "This lead needs an email address before sending a Google Calendar invitation." };
  if (meetingError || !existingMeeting)
    return { ok: false, message: "This meeting is no longer available." };
  const salesPersonIds = [...new Set([userId, lead.assigned_to].filter((id): id is string => Boolean(id)))];
  const salesPersonAuthResults = await Promise.all(salesPersonIds.map((id) => supabase.auth.admin.getUserById(id)));
  const salesPersonEmails = salesPersonAuthResults.map((result) => result.data.user?.email).filter((email): email is string => Boolean(email));

  try {
    await updateGoogleMeetEvent({
      eventId: existingMeeting.google_event_id,
      topic,
      description,
      startTime: startDate.toISOString(),
      duration,
      meetUrl: existingMeeting.meet_url,
    });
    const { error: saveError } = await supabase
      .from("lead_google_meetings")
      .update({ topic, description: description || null, start_time: startDate.toISOString(), duration_minutes: duration })
      .eq("id", meetingRowId);
    if (saveError) throw new Error(saveError.message);
    const clientName = [leadDetails.first_name, leadDetails.last_name].filter(Boolean).join(" ") || "there";
    const clientInviteEmails = [...new Set([leadDetails.email, ...salesPersonEmails, ...extraEmails])];
    let inviteMessage = "Reschedule email sent.";
    try {
      await sendLeadGoogleMeetInvitation({
        userId,
        email: clientInviteEmails,
        name: clientName,
        topic,
        description,
        startTime: startDate.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        duration,
        meetUrl: existingMeeting.meet_url,
        rescheduled: true,
      });
    } catch (error) {
      inviteMessage = `Meeting rescheduled, but ${error instanceof Error ? error.message : "the notification email could not be sent."}`;
    }
    await supabase.from("lead_activities").insert({
      lead_id: lead.lead_id,
      lead_product_assignment_id: assignmentId,
      activity_type: "google_meet_scheduled",
      note: `Google Meet rescheduled: ${topic}. ${inviteMessage} Recipients: ${clientInviteEmails.join(", ")}.`,
      metadata: {
        google_event_id: existingMeeting.google_event_id,
        meet_url: existingMeeting.meet_url,
        start_time: startDate.toISOString(),
        duration_minutes: duration,
      },
      created_by: userId,
    });
    await applyMeetingScheduledResolution(supabase, {
      leadId: lead.lead_id,
      assignmentId,
      productId: lead.product_id,
      userId,
      meetingAt: startDate,
      via: "Google Meet",
    });
    revalidatePath("/dashboard/leads");
    return { ok: true, message: inviteMessage };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Unable to reschedule the Google Meet." };
  }
}

export async function sendPhysicalMeetingInvite(
  formData: FormData,
  presetUser?: Awaited<ReturnType<typeof requireUser>>, // mobile only
): Promise<{ ok: boolean; message: string }> {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const addressLine1 = String(formData.get("addressLine1") ?? "").trim();
  const addressLine2 = String(formData.get("addressLine2") ?? "").trim();
  const addressLine3 = String(formData.get("addressLine3") ?? "").trim();
  const pinCode = String(formData.get("pinCode") ?? "").trim();
  const mapUrl = String(formData.get("mapUrl") ?? "").trim();
  const parkingAvailable = String(formData.get("parkingAvailable") ?? "") === "yes";
  const parkingFirstName = String(formData.get("parkingFirstName") ?? "").trim();
  const parkingLastName = String(formData.get("parkingLastName") ?? "").trim();
  const parkingContactNumber = String(formData.get("parkingContactNumber") ?? "").trim();

  if (!leadId || !assignmentId)
    return { ok: false, message: "Choose the lead to invite." };
  if (!addressLine1 || addressLine1.length > 200)
    return { ok: false, message: "Enter address line 1." };
  if (addressLine2.length > 200 || addressLine3.length > 200)
    return { ok: false, message: "Address lines must be 200 characters or fewer." };
  if (!pinCode || !/^[0-9]{4,10}$/.test(pinCode))
    return { ok: false, message: "Enter a valid pin code." };
  if (mapUrl && !/^https?:\/\//i.test(mapUrl))
    return { ok: false, message: "Enter a valid Google Maps link, starting with http:// or https://." };
  if (parkingAvailable) {
    if (!parkingFirstName)
      return { ok: false, message: "Enter the parking contact's first name." };
    if (parkingContactNumber.replace(/\D/g, "").length < 7)
      return { ok: false, message: "Enter a valid parking contact number." };
  }

  const { supabase, lead, userId } = await getEditableLead(leadId, assignmentId, verifiedMobileUser(presetUser));
  const { data: leadDetails, error: leadError } = await supabase
    .from("leads")
    .select("first_name, last_name, email")
    .eq("id", leadId)
    .single();
  if (leadError) return { ok: false, message: "Unable to load this lead's contact details." };

  const clientName =
    [leadDetails?.first_name, leadDetails?.last_name].filter(Boolean).join(" ") || "there";
  const parkingContactName = parkingAvailable
    ? [parkingFirstName, parkingLastName].filter(Boolean).join(" ")
    : null;
  const metadata = {
    address_line1: addressLine1,
    address_line2: addressLine2 || null,
    address_line3: addressLine3 || null,
    pin_code: pinCode,
    map_url: mapUrl || null,
    parking_available: parkingAvailable,
    parking_contact_name: parkingContactName,
    parking_contact_number: parkingAvailable ? parkingContactNumber : null,
  };

  let inviteMessage = "Invitation email sent.";
  if (leadDetails?.email) {
    try {
      await sendPhysicalMeetingInviteEmail({
        email: leadDetails.email,
        name: clientName,
        addressLine1,
        addressLine2: addressLine2 || null,
        addressLine3: addressLine3 || null,
        pinCode,
        mapUrl: mapUrl || null,
        parkingAvailable,
        parkingContactName,
        parkingContactNumber: parkingAvailable ? parkingContactNumber : null,
      });
    } catch {
      inviteMessage = "Invite saved, but the email could not be sent. Check SMTP configuration.";
    }
  } else {
    inviteMessage = "Invite saved. This lead has no email address, so no invitation email was sent.";
  }

  const { error: activityError } = await supabase.from("lead_activities").insert({
    lead_id: lead.lead_id,
    lead_product_assignment_id: assignmentId,
    activity_type: "physical_meeting_invite_sent",
    note: `Physical meeting invite sent: ${[addressLine1, addressLine2, addressLine3].filter(Boolean).join(", ")}, Pin ${pinCode}. ${inviteMessage}`,
    metadata,
    created_by: userId,
  });
  if (activityError) return { ok: false, message: activityError.message };

  await applyMeetingScheduledResolution(supabase, {
    leadId: lead.lead_id,
    assignmentId,
    productId: lead.product_id,
    userId,
    via: "Physical meeting",
  });

  revalidatePath("/dashboard/leads");
  return { ok: true, message: inviteMessage };
}

export async function saveLeadTablePreferences(formData: FormData) {
  const { userId } = await requireUser();
  const raw = String(formData.get("preferences") ?? "");
  let preferences: {
    order?: unknown;
    widths?: unknown;
    frozen?: unknown;
    hidden?: unknown;
  };
  try {
    preferences = JSON.parse(raw);
  } catch {
    throw new Error("Invalid table preferences.");
  }
  const order = Array.isArray(preferences.order)
    ? preferences.order
        .filter((item): item is string => typeof item === "string")
        .slice(0, 100)
    : [];
  const frozen = Array.isArray(preferences.frozen)
    ? preferences.frozen
        .filter((item): item is string => typeof item === "string")
        .slice(0, 20)
    : [];
  const hidden = Array.isArray(preferences.hidden)
    ? preferences.hidden
        .filter((item): item is string => typeof item === "string")
        .slice(0, 100)
    : [];
  const widths = Object.fromEntries(
    Object.entries(preferences.widths ?? {})
      .filter(
        ([key, value]) =>
          typeof key === "string" &&
          typeof value === "number" &&
          value >= 90 &&
          value <= 800,
      )
      .slice(0, 100),
  );
  const supabase = await createClient();
  const { error } = await supabase.from("lead_table_preferences").upsert(
    {
      user_id: userId,
      column_order: order,
      column_widths: widths,
      frozen_column_keys: frozen,
      hidden_column_keys: hidden,
      layout_version: 1,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);
  revalidatePath("/dashboard/leads");
}

export async function savePreConfirmation(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const field = String(formData.get("field") ?? "");
  const value = String(formData.get("value") ?? "").trim();
  if (!leadId || !assignmentId) throw new Error("Choose the lead to update.");

  const { supabase, lead, userId } = await getEditableLead(
    leadId,
    assignmentId,
  );
  const { data: assignment, error: assignmentError } = await supabase
    .from("lead_product_assignments")
    .select("product:lead_products(code), stage:lead_stages(name)")
    .eq("id", assignmentId)
    .single();
  const product = Array.isArray(assignment?.product)
    ? assignment.product[0]
    : assignment?.product;
  const stage = Array.isArray(assignment?.stage)
    ? assignment.stage[0]
    : assignment?.stage;
  if (
    assignmentError ||
    product?.code?.toUpperCase() !== "PSO" ||
    stage?.name?.toLowerCase() !== "pre pso"
  )
    throw new Error(
      "Confirmation details apply only to PSO leads in the Pre PSO stage.",
    );

  if (field !== "notes") throw new Error("Unknown confirmation field.");
  if (value.length > 2000)
    throw new Error("Write confirmation notes of up to 2,000 characters.");
  const update = { confirmation_notes: value || null };

  const { error } = await supabase.from("lead_pre_pso_details").upsert(
    {
      assignment_id: assignmentId,
      lead_id: leadId,
      ...update,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "assignment_id" },
  );
  if (error)
    throw new Error(
      error.code === "42P01" || error.code === "PGRST205"
        ? "Pre PSO details are not set up yet. Run 20261025_create_lead_pre_pso_details.sql in the Supabase SQL Editor."
        : error.message,
    );
}

// A user's choice in an admin-defined stage dropdown. An empty optionId clears the choice.
export async function saveStageDropdownValue(formData: FormData) {
  const leadId = String(formData.get("leadId") ?? "");
  const assignmentId = String(formData.get("assignmentId") ?? "");
  const dropdownId = String(formData.get("dropdownId") ?? "");
  const optionId = String(formData.get("optionId") ?? "");
  if (!leadId || !assignmentId || !dropdownId)
    throw new Error("Choose the lead to update.");

  const { supabase, userId } = await getEditableLead(leadId, assignmentId);
  const [{ data: assignment }, { data: dropdown }] = await Promise.all([
    supabase
      .from("lead_product_assignments")
      .select("stage_id, product_id")
      .eq("id", assignmentId)
      .single(),
    supabase
      .from("lead_stage_dropdowns")
      .select("id, label, stage_id, product_id")
      .eq("id", dropdownId)
      .eq("is_active", true)
      .maybeSingle(),
  ]);
  if (
    !assignment ||
    !dropdown ||
    dropdown.stage_id !== assignment.stage_id ||
    dropdown.product_id !== assignment.product_id
  )
    throw new Error(
      "This dropdown does not apply to the lead's current stage.",
    );

  if (!optionId) {
    const { error } = await supabase
      .from("lead_stage_dropdown_values")
      .delete()
      .eq("assignment_id", assignmentId)
      .eq("dropdown_id", dropdownId);
    if (error) throw new Error(error.message);
    return { transferredToPsOnboarding: false };
  }
  const { data: option } = await supabase
    .from("lead_stage_dropdown_options")
    .select("id, label")
    .eq("id", optionId)
    .eq("dropdown_id", dropdownId)
    .eq("is_active", true)
    .maybeSingle();
  if (!option)
    throw new Error("Choose one of the options listed for this dropdown.");
  const { error } = await supabase.from("lead_stage_dropdown_values").upsert(
    {
      assignment_id: assignmentId,
      dropdown_id: dropdownId,
      option_id: optionId,
      lead_id: leadId,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "assignment_id,dropdown_id" },
  );
  if (error) throw new Error(error.message);

  // The database trigger performs the actual transfer. This result only lets
  // the product board show a clear confirmation to the CRM user.
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const transferredToPsOnboarding =
    ["salesresolution", "salesresolutions"].includes(normalize(dropdown.label)) &&
    ["depositpaid", "fullypaid"].includes(normalize(option.label));
  return { transferredToPsOnboarding };
}
