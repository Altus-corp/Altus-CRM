// CRM-embedded Marketing Manager is the live control plane on crm2.altuscorp.in.
// MM_HOSTED=1 is only for a leftover read-only online copy (the old marketing.altuscorp.in view).
export const isMmHostedReadonly = () => process.env.MM_HOSTED === "1";
