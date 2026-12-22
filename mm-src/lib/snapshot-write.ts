
import { bulk, type Database, type Sql } from "@mm/lib/db";
import { accountKeys, accounts, reportText } from "@mm/lib/legacy";
import { saveReplyFlags, saveSuppression } from "@mm/lib/suppression";
import type { Snapshot } from "@mm/lib/snapshot";
import { asUtc } from "@mm/lib/time";
import { historicalErrors, writeAlerts, writeDailyStats, writeHeartbeat, writeReport, writeWatchdog } from "@mm/lib/tracker-write";

export async function seedSenders(
  tx: Sql, caps?: Snapshot["accountCaps"], window: readonly [string, string] = ["11:30", "19:30"],
) {
  await tx.query(`
    insert into smtp_providers (name,smtp_host,smtp_port,smtp_security,imap_host,imap_port)
    values ('Gmail / Google Workspace','smtp.gmail.com',587,'starttls','imap.gmail.com',993)
    on conflict (name) do nothing
  `);
  await bulk(tx, accountKeys, `
    insert into sender_accounts(key,email,display_name,provider_id,daily_cap,send_window_start,send_window_end,status,offers)
    select r.key,r.email,r.label,p.id,r.cap,r.start,r.finish,'paused',array[r.offer]
    from jsonb_to_recordset($1::jsonb) r(key text,email text,label text,cap int,start time,finish time,offer text)
    join smtp_providers p on p.name='Gmail / Google Workspace'
    on conflict (key) do update set daily_cap=excluded.daily_cap,send_window_start=excluded.send_window_start,
      send_window_end=excluded.send_window_end where $1::jsonb @> '[{"configure":true}]'
  `, (key) => ({
    key, ...accounts[key], cap: caps?.[key] ?? accounts[key].cap,
    start: window[0], finish: window[1], configure: !!caps,
  }));
}

async function writeContacts(tx: Sql, snapshot: Snapshot) {
  const companies = [...new Set(snapshot.contacts.map((row) => row.company).filter(Boolean))];
  await bulk(tx, companies, `
    insert into companies(name) select value from jsonb_array_elements_text($1::jsonb) on conflict(name) do nothing
  `, (name) => name!);
  await bulk(tx, snapshot.contacts, `
    insert into contacts(email,first_name,last_name,full_name,phone,job_title,company_id,city,country,industry,source,likely_fit)
    select r.email,r.first,r.last,r.name,r.phone,r.title,co.id,r.city,r.country,r.industry,r.source,r.fit
    from jsonb_to_recordset($1::jsonb) r(email text,first text,last text,name text,phone text,title text,
      company text,city text,country text,industry text,source text,fit text)
    left join companies co on co.name=r.company
    on conflict (email) do update set first_name=coalesce(contacts.first_name,excluded.first_name),
      last_name=coalesce(contacts.last_name,excluded.last_name), full_name=coalesce(contacts.full_name,excluded.full_name),
      phone=coalesce(contacts.phone,excluded.phone), job_title=coalesce(contacts.job_title,excluded.job_title),
      company_id=coalesce(contacts.company_id,excluded.company_id), city=coalesce(contacts.city,excluded.city),
      country=coalesce(contacts.country,excluded.country), industry=coalesce(contacts.industry,excluded.industry),
      source=coalesce(contacts.source,excluded.source), likely_fit=coalesce(contacts.likely_fit,excluded.likely_fit)
    where (contacts.first_name is null and excluded.first_name is not null) or (contacts.last_name is null and excluded.last_name is not null)
      or (contacts.full_name is null and excluded.full_name is not null) or (contacts.phone is null and excluded.phone is not null)
      or (contacts.job_title is null and excluded.job_title is not null) or (contacts.company_id is null and excluded.company_id is not null)
      or (contacts.city is null and excluded.city is not null) or (contacts.country is null and excluded.country is not null)
      or (contacts.industry is null and excluded.industry is not null) or (contacts.source is null and excluded.source is not null)
      or (contacts.likely_fit is null and excluded.likely_fit is not null)
  `, (row) => row);
}

async function writeCampaigns(tx: Sql, snapshot: Snapshot) {
  await bulk(tx, snapshot.batches, `
    insert into campaigns(legacy_key,name,offer,utm_campaign_base,legacy_source,status)
    select r.key,r.name,r.offer,r.tag,'kartik','completed'
    from jsonb_to_recordset($1::jsonb) r(key text,name text,offer text,tag text)
    on conflict (legacy_key) do update set name=excluded.name,offer=excluded.offer,
      utm_campaign_base=coalesce(excluded.utm_campaign_base,campaigns.utm_campaign_base)
  `, (row) => row);
  await bulk(tx, snapshot.steps, `
    insert into sequence_steps(campaign_id,step_no,min_days_after_first,min_days_after_prev,legacy_list_name,thread_with_first)
    select c.id,r.step,r.first_days,r.prev_days,r.list,r.step>1
    from jsonb_to_recordset($1::jsonb) r(batch text,step int,first_days int,prev_days int,list text)
    join campaigns c on c.legacy_key=r.batch
    on conflict (campaign_id,step_no) do update set min_days_after_first=excluded.min_days_after_first,
      min_days_after_prev=excluded.min_days_after_prev,legacy_list_name=excluded.legacy_list_name
  `, (row) => ({
    ...row,
    first_days: row.step === 3 ? snapshot.timing.fu2 : row.step === 2 ? snapshot.timing.fu1 : 0,
    prev_days: row.step === 3 ? snapshot.timing.gap : row.step === 2 ? snapshot.timing.fu1 : 0,
  }));
  await bulk(tx, snapshot.enrollments, `
    insert into enrollments(campaign_id,contact_id,sender_account_id,tracking_token)
    select c.id,p.id,a.id,r.token
    from jsonb_to_recordset($1::jsonb) r(batch text,email text,account text,token text)
    join campaigns c on c.legacy_key=r.batch
    join contacts p on p.email=r.email::citext
    join sender_accounts a on a.key=r.account
    on conflict (campaign_id,contact_id) do update set tracking_token=coalesce(excluded.tracking_token,enrollments.tracking_token)
      where enrollments.tracking_token is null and excluded.tracking_token is not null
  `, (row) => row);
  await bulk(tx, snapshot.lists, `
    insert into lists(name,kind,source_file)
    select c.name || case r.step when 1 then ' · First email' when 2 then ' · Follow-up 1' else ' · Follow-up 2' end,
      'static',r.file
    from jsonb_to_recordset($1::jsonb) r(file text,batch text,step int)
    join campaigns c on c.legacy_key=r.batch
    on conflict (source_file) do update set name=excluded.name
  `, ({ file, batch, step }) => ({ file, batch, step }));
  await bulk(tx, snapshot.lists.flatMap((list) => list.rows.map((row) => ({
    ...row, list: list.list, batch: list.batch, step: list.step, file: list.file,
  }))), `
    with entries as (
      select * from jsonb_to_recordset($1::jsonb)
      r(id text,email text,subject text,parent text,list text,batch text,step int,file text)
    ), step_members as (
      insert into tracker_list_rows(legacy_list,legacy_id,contact_id,step_id,subject,parent_legacy_id)
      select r.list,r.id,p.id,s.id,r.subject,r.parent from entries r
      join contacts p on p.email=r.email::citext join campaigns c on c.legacy_key=r.batch
      join sequence_steps s on s.campaign_id=c.id and s.step_no=r.step
      on conflict (legacy_list,legacy_id) do update set
        contact_id=excluded.contact_id,step_id=excluded.step_id,subject=excluded.subject,parent_legacy_id=excluded.parent_legacy_id
      where (tracker_list_rows.contact_id,tracker_list_rows.step_id,tracker_list_rows.subject,tracker_list_rows.parent_legacy_id)
        is distinct from (excluded.contact_id,excluded.step_id,excluded.subject,excluded.parent_legacy_id)
    )
    insert into list_members(list_id,contact_id)
    select distinct l.id,p.id from entries r join lists l on l.source_file=r.file join contacts p on p.email=r.email::citext
    on conflict do nothing
  `, (row) => row);
}

async function writeMessages(tx: Sql, snapshot: Snapshot) {
  await bulk(tx, snapshot.messages, `
    with entries as (
      select * from jsonb_to_recordset($1::jsonb)
      r(key text,list text,id text,batch text,step int,account text,email text,subject text,status text,error text,
        "messageId" text,"replyTo" text,sent timestamptz,logged timestamptz,html text,body text)
    ), saved as (
      insert into messages(external_key,legacy_list,legacy_id,batch_key,step_no,sender_account_id,contact_id,
        recipient_email,subject,status,error,rfc_message_id,in_reply_to,sent_at,logged_at,body_html,body_text,
        step_id,enrollment_id)
      select r.key,r.list,r.id,r.batch,r.step,a.id,p.id,r.email,r.subject,r.status,r.error,r."messageId",
        r."replyTo",r.sent,r.logged,r.html,r.body,s.id,e.id
      from entries r
      join sender_accounts a on a.key=r.account join contacts p on p.email=r.email::citext
      join campaigns c on c.legacy_key=r.batch join sequence_steps s on s.campaign_id=c.id and s.step_no=r.step
      join enrollments e on e.campaign_id=c.id and e.contact_id=p.id
      on conflict (external_key) do update set status=excluded.status,error=excluded.error,logged_at=excluded.logged_at,
        subject=coalesce(excluded.subject,messages.subject),rfc_message_id=coalesce(excluded.rfc_message_id,messages.rfc_message_id),
        in_reply_to=coalesce(excluded.in_reply_to,messages.in_reply_to),
        body_html=coalesce(excluded.body_html,messages.body_html),body_text=coalesce(excluded.body_text,messages.body_text),
        recipient_email=excluded.recipient_email,contact_id=excluded.contact_id,step_id=excluded.step_id,
        enrollment_id=excluded.enrollment_id
      where (messages.status,messages.error,messages.logged_at,messages.recipient_email,messages.contact_id,messages.step_id,messages.enrollment_id)
          is distinct from (excluded.status,excluded.error,excluded.logged_at,excluded.recipient_email,excluded.contact_id,excluded.step_id,excluded.enrollment_id)
        or (messages.subject is null and excluded.subject is not null) or (messages.rfc_message_id is null and excluded.rfc_message_id is not null)
        or (messages.in_reply_to is null and excluded.in_reply_to is not null) or (messages.body_html is null and excluded.body_html is not null)
        or (messages.body_text is null and excluded.body_text is not null)
      returning id,external_key,contact_id,sender_account_id,status,sent_at
    )
    insert into events(external_key,type,message_id,contact_id,sender_account_id,occurred_at,source)
    select 'message:' || external_key,'sent',id,contact_id,sender_account_id,sent_at,'kartik_sentlog'
    from saved where status='sent'
    on conflict (external_key) do update set contact_id=excluded.contact_id,message_id=excluded.message_id
      where (events.contact_id,events.message_id) is distinct from (excluded.contact_id,excluded.message_id)
  `, (row) => row);
  await tx.query(`
    delete from messages old using messages confirmed
    where old.external_key like 'outcome:%' and confirmed.status='sent'
      and old.legacy_list=confirmed.legacy_list and old.legacy_id=confirmed.legacy_id
      and confirmed.logged_at>=old.logged_at
  `);
}

async function writeActivity(tx: Sql, snapshot: Snapshot) {
  await saveSuppression(tx, snapshot.suppression, "import");
  await tx.query(`
    with matching as (
      select s.email,s.added_at,s.category,m.id message_id,m.sender_account_id,c.id contact_id
      from suppression s join contacts c on c.email=s.email
      left join lateral (
        select id,sender_account_id from messages
        where contact_id=c.id and status='sent' and sent_at<=s.added_at
        order by sent_at desc,id desc limit 1
      ) m on true
    ), linked as (
      update suppression s set source_message_id=x.message_id from matching x
      where x.email=s.email and s.source_message_id is distinct from x.message_id and s.added_by in ('import','feed')
    )
    insert into events (external_key,type,message_id,contact_id,sender_account_id,occurred_at,source)
    select 'suppression:' || email::text, case when category='opt_out' then 'opt_out'
      when category in ('hard_bounce','soft_bounce_final') then 'bounce' else 'suppressed' end,
      message_id,contact_id,sender_account_id,added_at,'kartik_suppression'
    from matching
    on conflict (external_key) do update set type=excluded.type,message_id=excluded.message_id,
      sender_account_id=excluded.sender_account_id,occurred_at=excluded.occurred_at
      where (events.type,events.message_id,events.sender_account_id,events.occurred_at)
        is distinct from (excluded.type,excluded.message_id,excluded.sender_account_id,excluded.occurred_at)
  `);
  await saveReplyFlags(tx, snapshot.replies, "kartik_reply_flag");
  await bulk(tx, snapshot.activity, `
    with entries as (
      select * from jsonb_to_recordset($1::jsonb) r(key text,type text,message text,email text,date timestamptz,
        bot boolean,url text,tag text,"userAgent" text,note text)
    ), saved as (
      insert into events(external_key,type,message_id,contact_id,sender_account_id,occurred_at,likely_bot,meta,source)
      select r.key,r.type,m.id,c.id,m.sender_account_id,r.date,r.bot,jsonb_build_object('ua',r."userAgent",'note',r.note),
        'tracker_sheet'
      from entries r join contacts c on c.email=r.email::citext left join messages m on m.external_key=r.message
      on conflict (external_key) do update set message_id=excluded.message_id,likely_bot=excluded.likely_bot
      where (events.message_id,events.likely_bot) is distinct from (excluded.message_id,excluded.likely_bot)
      returning id,external_key,type,occurred_at
    )
    insert into link_clicks(event_id,url,utm_campaign,via,clicked_at)
    select s.id,e.url,e.tag,'landing',s.occurred_at from saved s join entries e on e.key=s.external_key where s.type='click'
    on conflict (event_id) do nothing
  `, (row) => ({ ...row, message: row.message?.key }));
}

async function finalizeEnrollments(tx: Sql) {
  await tx.query(`
    with activity as (
      select m.enrollment_id,max(m.step_no) filter(where m.status='sent') completed_step
      from messages m where m.enrollment_id is not null group by m.enrollment_id
    ), planned as (
      select s.campaign_id,l.contact_id,max(s.step_no) last_step
      from tracker_list_rows l join sequence_steps s on s.id=l.step_id
      group by s.campaign_id,l.contact_id
    ), reply_flags as (
      select distinct contact_id,sender_account_id from events where type='reply'
    ), results as (
      select e.id,
        case when r.contact_id is not null then 'replied'
          when sup.category in ('hard_bounce','soft_bounce_final') then 'bounced'
          when sup.email is not null then 'suppressed'
          when p1.last_step>coalesce(a.completed_step,0) then 'active'
          else 'completed' end as new_status
      from enrollments e join contacts p on p.id=e.contact_id
      left join activity a on a.enrollment_id=e.id
      left join planned p1 on p1.campaign_id=e.campaign_id and p1.contact_id=e.contact_id
      left join suppression sup on sup.email=p.email
      left join reply_flags r on r.contact_id=e.contact_id and r.sender_account_id=e.sender_account_id
    )
    update enrollments e set status=r.new_status from results r where r.id=e.id and e.status is distinct from r.new_status
  `);
  await tx.query(`
    update campaigns c set status=case when exists (
      select 1 from enrollments e where e.campaign_id=c.id and e.status='active'
    ) then 'running' else 'completed' end where c.legacy_source='kartik'
  `);
}

async function recalculateMissingDays(tx: Sql) {
  await tx.query(`
    with sends as (
      select sender_account_id,(sent_at at time zone 'Asia/Kolkata')::date as day,
        count(distinct recipient_email)::int sent from messages where status='sent'
      group by sender_account_id,(sent_at at time zone 'Asia/Kolkata')::date
    ), other as (
      select sender_account_id,(occurred_at at time zone 'Asia/Kolkata')::date as day,
        count(*) filter (where type='bounce')::int bounced,
        count(distinct contact_id) filter (where type='reply')::int replied,
        count(*) filter (where type='opt_out')::int opt_outs
      from events where type in ('bounce','reply','opt_out') and sender_account_id is not null
      group by sender_account_id,(occurred_at at time zone 'Asia/Kolkata')::date
    )
    insert into account_daily_stats(sender_account_id,day,cap,sent,bounced,replied,opt_outs)
    select a.id,coalesce(s.day,o.day),a.daily_cap,coalesce(s.sent,0),coalesce(o.bounced,0),coalesce(o.replied,0),coalesce(o.opt_outs,0)
    from sends s full join other o on s.sender_account_id=o.sender_account_id and s.day=o.day
    join sender_accounts a on a.id=coalesce(s.sender_account_id,o.sender_account_id)
    on conflict (sender_account_id,day) do nothing
  `);
}

async function reconcile(tx: Sql, snapshot: Snapshot) {
  const summary = (await tx.query<{
    contacts: number; statuses: Record<string, number>; accounts: Record<string, number>;
    suppression: number; replies: number; opens: number; clicks: number;
  }>(`
    select (select count(*)::int from contacts) contacts,
      (select jsonb_object_agg(status,total) from (select status,count(*)::int total from messages group by status) t) statuses,
      (select jsonb_object_agg(key,total) from
        (select a.key,count(m.id)::int total from sender_accounts a left join messages m
          on m.sender_account_id=a.id and m.status='sent' group by a.key) t) accounts,
      (select count(*)::int from suppression) suppression,
      (select count(*)::int from events where type='reply') replies,
      (select count(*)::int from events where type='open') opens,
      (select count(*)::int from events where type='click') clicks
  `))[0];
  const expected = snapshot.messages.filter((message) => message.status === "sent").map((message) => message.key);
  const [verified] = await tx.query<{ sent: number; suppressed: number; replies: number; tracking: number }>(`
    select
      (select count(*)::int from messages where external_key=any($1::text[]) and status='sent') sent,
      (select count(*)::int from suppression where email::text=any($2::text[])) suppressed,
      (select count(*)::int from events where type='reply' and external_key=any($3::text[])) replies,
      (select count(*)::int from events where type in ('open','click') and external_key=any($4::text[])) tracking
  `, [expected, snapshot.suppression.map((row) => row.email),
    snapshot.replies.map((row) => `reply:${row.account}:${row.email}:${row.date}`),
    snapshot.activity.map((row) => row.key)]);
  if (verified.sent !== expected.length || verified.suppressed !== snapshot.suppression.length ||
      verified.replies !== snapshot.replies.length || verified.tracking !== snapshot.activity.length ||
      (snapshot.rawSent === 9947 && expected.length < 9947)) {
    throw new Error("Reconciliation mismatch. Snapshot import rolled back.");
  }
  return {
    ...summary, snapshotSentRows: snapshot.rawSent, importedSent: verified.sent,
    importedSuppression: verified.suppressed, importedReplyFlags: verified.replies,
    trackingExportImported: snapshot.hasTracking, unmatchedTrackingEvents: snapshot.unmatchedTracking,
  };
}

export async function importSnapshot(db: Database, snapshot: Snapshot) {
  return db.transaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(87620262)");
    const [existing] = await tx.query<{ capture: Date | string }>("select captured_at capture from tracker_state where key='snapshot'");
    if (existing && new Date(existing.capture).toISOString() > snapshot.captured) {
      throw new Error("A newer snapshot is already imported.");
    }
    await seedSenders(tx, snapshot.accountCaps, snapshot.window);
    await writeContacts(tx, snapshot);
    await writeCampaigns(tx, snapshot);
    await writeMessages(tx, snapshot);
    await writeActivity(tx, snapshot);
    await finalizeEnrollments(tx);
    await writeDailyStats(tx, snapshot.feed);
    await recalculateMissingDays(tx);
    for (const report of snapshot.reports) await writeReport(tx, report);
    await writeWatchdog(tx, snapshot.watchdogRows);
    const [live] = await tx.query<{ capture: Date | string }>("select captured_at capture from tracker_state where key='feed'");
    if (!live || new Date(live.capture).toISOString() <= snapshot.captured) {
      await writeHeartbeat(tx, { ...snapshot, report: snapshot.reports.at(-1) });
    }
    await writeAlerts(tx, historicalErrors(snapshot.errors));
    await writeAlerts(tx, snapshot.messages.filter((message) => message.status === "ambiguous").map((message) => ({
      key: "ambiguity:" + message.key, kind: "ambiguous_send", severity: "critical", account: message.account,
      message: "Send still needs confirmation", at: message.logged, detail: { email: message.email },
    })));
    await tx.query(`
      update alerts a set resolved_at=$1
      where a.kind='ambiguous_send' and a.resolved_at is null
        and not exists(select 1 from messages m where m.status='ambiguous' and 'ambiguity:' || m.external_key=a.external_key)
    `, [snapshot.captured]);
    for (const preview of snapshot.previews) {
      await tx.query(`
        insert into tracker_previews(day,captured_at,payload) values($1,$2,$3)
        on conflict (day) do update set captured_at=excluded.captured_at,payload=excluded.payload
        where excluded.captured_at>=tracker_previews.captured_at
      `, [preview.day, asUtc(preview.payload.preview_now_ist) ?? snapshot.captured, JSON.stringify(preview.payload)]);
    }
    const syncCandidates = Array.isArray(snapshot.sync.candidates) ? snapshot.sync.candidates.filter((value) =>
      value && typeof value.email === "string" && typeof value.reason === "string" && typeof value.date === "string"
      && /^(opt_out|unsubscribe)/i.test(value.reason),
    ).map((value) => ({ email: value.email, reason: reportText(value.reason), date: value.date,
      remarks: typeof value.remarks === "string" ? reportText(value.remarks) : "",
    })) : [];
    await tx.query(`
      insert into tracker_state(key,captured_at,detail) values('snapshot',$1,$2)
      on conflict (key) do update set captured_at=excluded.captured_at,detail=excluded.detail
    `, [snapshot.captured, JSON.stringify({
      hasTracking: snapshot.hasTracking, unmatchedTracking: snapshot.unmatchedTracking,
      feedAt: asUtc(snapshot.feed.generated_at_ist), syncAt: asUtc(snapshot.sync.at_ist), syncCandidates,
    })]);
    return reconcile(tx, snapshot);
  });
}
