import { redirect } from "next/navigation";

// Marketing Manager's API and MCP reference now lives in the CRM's API & Docs, with the CRM's own API keys.
export default function Page() { redirect("/marketplace-api-docs#marketing-manager"); }
