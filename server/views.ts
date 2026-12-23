// The same predicates drive both the navigation counts and the ticket query.
export const active =
  "t.status in ('Open','Pending') and t.merged_into is null";
export const unread =
  "t.assignee_id=$1 and not exists(select 1 from ticket_reads tr where tr.ticket_id=t.id and tr.user_id=$1 and tr.activity=t.activity)";
export const views = {
  mine: "t.assignee_id=$1",
  "my-overdue":
    "t.assignee_id=$1 and t.due_at<current_date and t.paused_at is null",
  group: "t.group_id in (select id from desk_teams where $1=any(members))",
  unassigned: "t.assignee_id is null and t.group_id is null",
  unread,
  overdue: "t.due_at<now() and t.paused_at is null",
};
