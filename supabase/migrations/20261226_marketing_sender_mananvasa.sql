-- Fifth mailbox whose replies Marketing Manager's inbox reads: manan@mananvasa.com.
-- Added paused with no password; the app password (and the host, if it isn't Google Workspace) is entered in
-- Marketing Manager → Sending accounts. Already applied to the CRM database on 2026-12-26.
insert into marketing.sender_accounts(key,email,display_name,kind,daily_cap,send_window_start,send_window_end,min_gap_seconds,status,imap_host,imap_port,smtp_host,smtp_port,smtp_security,username,managed_by_kartik)
values ('mananvasa','manan@mananvasa.com','Manan Vasa','smtp',50,'11:30','19:30',60,'paused','imap.gmail.com',993,'smtp.gmail.com',465,'ssl','manan@mananvasa.com',false)
on conflict (key) do nothing;
