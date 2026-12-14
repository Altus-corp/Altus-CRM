-- Read helpers for learner screens.

-- Learners may know how many FAQ questions a video has, never the questions themselves
-- (those reach them only through the attempt service, without correct answers).
create function lms.faq_question_count(video uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::int from lms.faq_questions where video_id = video and active
$$;
grant execute on function lms.faq_question_count(uuid) to authenticated, lms_system;

-- Media metadata (length, thumbnail path) is not personal data. The object path is only
-- ever turned into a short-lived signed URL by the server; it is never sent to browsers.
drop policy media_read on lms.media_assets;
create policy media_read on lms.media_assets for select to authenticated using (true);

-- The reminder cap is a setting (1–3 per day, Z7). The service enforces it under a
-- per-Ambassador lock; this index keeps the check fast.
alter table lms.learning_reminders drop constraint learning_reminders_ambassador_id_sent_on_key;
create index learning_reminders_amb_day_idx on lms.learning_reminders (ambassador_id, sent_on);
