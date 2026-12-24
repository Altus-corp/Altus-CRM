# Marketing Manager MCP server

Wraps the Marketing Manager REST API (`/api/v1`) as MCP tools, so Grok Bot, Claude or Codex can read numbers and manage campaigns, workflows, templates, lists, dashboards, accounts and Buffer posts.

Sending email, publishing posts and deleting data stay blocked unless Rohan turns on the matching approval in **Settings → Approvals** *and* the call passes `approve: true`.

## 1. Create an API key
Open Marketing Manager → **Settings & API** → API keys → name it (e.g. "Grok Bot MCP") → **Create key**. Copy the `mm_…` key (shown once).

## 2. Install
```powershell
cd "C:\Users\RAKESH DUBEY\Documents\Projects\Marketing Manager\mcp"
npm.cmd install
```

## 3. Add to a client
Server command: `node "C:\Users\RAKESH DUBEY\Documents\Projects\Marketing Manager\mcp\server.mjs"`
Env: `MM_API_KEY=mm_…` and optionally `MM_API_URL=http://127.0.0.1:3210/api/v1`.

**Claude Desktop / Claude Code** (`claude_desktop_config.json` or `claude mcp add`):
```json
{ "mcpServers": { "marketing-manager": {
  "command": "node",
  "args": ["C:\\Users\\RAKESH DUBEY\\Documents\\Projects\\Marketing Manager\\mcp\\server.mjs"],
  "env": { "MM_API_KEY": "mm_...", "MM_API_URL": "http://127.0.0.1:3210/api/v1" } } } }
```
Claude Code one-liner: `claude mcp add marketing-manager --env MM_API_KEY=mm_... -- node "C:\Users\RAKESH DUBEY\Documents\Projects\Marketing Manager\mcp\server.mjs"`

**Codex** (`~/.codex/config.toml`):
```toml
[mcp_servers.marketing-manager]
command = "node"
args = ["C:\\Users\\RAKESH DUBEY\\Documents\\Projects\\Marketing Manager\\mcp\\server.mjs"]
env = { MM_API_KEY = "mm_...", MM_API_URL = "http://127.0.0.1:3210/api/v1" }
```

**Grok Bot**: add a custom MCP connector with the same command/args/env on Kartik, or (once deployed) call the REST API directly with `Authorization: Bearer mm_…`.

## Tools
Read: list_endpoints, get_stats, list_metrics, query_metric, list_activity, list_accounts, list_campaigns, get_campaign, list_contacts, get_contact, list_sends, list_bounces, list_replies, list_suppression, list_templates, get_template, list_lists, list_dashboards, get_dashboard, dns_check, list_buffer_accounts, list_buffer_posts, list_social_posts.
Write: create_campaign, update_campaign, save_workflow, simulate_campaign, create_template, update_template, ai_draft_email, create_list, add_list_members, add_suppression, add_sending_account, test_account, pause_account, resume_account, push_event, reimport_kartik, create_dashboard, update_dashboard, create_social_post, api_request.

## Push events from anywhere (REST)
```bash
curl -X POST http://127.0.0.1:3210/api/v1/events -H "Authorization: Bearer mm_..." -H "Content-Type: application/json" \
  -d '{"kind":"campaign_run","title":"Batch 26 started on altus","account":"altus"}'
```
The event pops up as a toast and in Live activity within 5 seconds.
