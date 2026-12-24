// The same predicates drive both the navigation counts and the ticket query.
export const active =
  "t.status in ('Open','Pending') and t.merged_into is null";
export const unread =
  "t.assignee_id=$1 and not exists(select 1 from ticket_reads tr where tr.ticket_id=t.id and tr.user_id=$1 and tr.activity=t.activity)";
const overdue = "t.due_at<now() and t.paused_at is null";
export const risk = `t.paused_at is null and t.imported_at is null and
 (t.due_at between now() and now()+interval '30 minutes' or
 (t.first_reply is null and t.reply_due between now() and now()+interval '30 minutes'))`;
const team = "t.group_id in (select id from desk_teams where $1=any(members))";
export const views = {
  mine: "t.assignee_id=$1",
  "my-overdue": "t.assignee_id=$1 and " + overdue,
  group: "t.assignee_id is null and " + team,
  team,
  attention:
    "exists(select 1 from desk_watches w where w.ticket=t.id and w.agent=$1 and w.seen<t.activity)",
  following: "t.id in (select ticket from desk_watches where agent=$1)",
  risk,
  unassigned: "t.assignee_id is null and t.group_id is null",
  unread,
  overdue,
};
