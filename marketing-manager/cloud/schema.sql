CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, full_name TEXT, company TEXT, job_title TEXT, city TEXT, industry TEXT, source TEXT, lifecycle_stage TEXT, lead_score INTEGER, created_at TEXT);
CREATE TABLE IF NOT EXISTS sender_accounts (id TEXT PRIMARY KEY, key TEXT, name TEXT, email TEXT, status TEXT, daily_cap INTEGER);
CREATE TABLE IF NOT EXISTS campaigns (id TEXT PRIMARY KEY, name TEXT, offer TEXT, status TEXT, source TEXT, created_at TEXT);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, external_key TEXT UNIQUE, contact_id TEXT, sender_account_id TEXT, campaign_id TEXT, batch_key TEXT, step_no INTEGER, subject TEXT, status TEXT, recipient_email TEXT, sent_at TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, external_key TEXT UNIQUE, type TEXT NOT NULL, message_id INTEGER, contact_id TEXT, sender_account_id TEXT, occurred_at TEXT NOT NULL, likely_bot INTEGER DEFAULT 0, source TEXT, url TEXT, token TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS suppression (email TEXT PRIMARY KEY COLLATE NOCASE, reason TEXT, category TEXT, added_at TEXT);
CREATE TABLE IF NOT EXISTS tokens (token TEXT PRIMARY KEY, email TEXT, offer TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
