import { z } from "zod";

const id = z.number().int().positive().max(2147483647);
const text = (limit: number) => z.string().trim().min(1).max(limit);
const priority = z.enum(["Low", "Normal", "High", "Urgent"]);
const current = {
  ticket_id: id,
  revision: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .describe(
      "Copy the revision from get_ticket after reviewing the latest conversation.",
    ),
};

export const searches = {
  ask_knowledge_base: z.strictObject({ question: text(2000) }),
  search_knowledge_base: z.strictObject({ query: text(160) }),
  search_tickets: z.strictObject({ query: text(160) }),
  get_ticket: z.strictObject({ ticket_id: id }),
};
export const proposals = {
  propose_create_ticket: z.strictObject({
    requester_id: id,
    subject: text(240),
    body: text(10000),
    priority: priority.default("Normal"),
  }),
  propose_reply: z.strictObject({ ...current, body: text(10000) }),
  propose_update_ticket: z
    .strictObject({
      ...current,
      status: z.enum(["Open", "Pending", "Resolved", "Closed"]).optional(),
      priority: priority.optional(),
    })
    .refine((v) => v.status || v.priority, "Choose status or priority"),
  propose_assign_ticket: z.strictObject({ ...current, assignee_id: id }),
};
export const definitions = { ...searches, ...proposals };
const names = Object.keys(definitions) as (keyof typeof definitions)[];
export const call = z.strictObject({ tool: z.enum(names), input: z.unknown() });
export type Proposal = {
  [K in keyof typeof proposals]: {
    tool: K;
    input: z.infer<(typeof proposals)[K]>;
  };
}[keyof typeof proposals];
export function parseProposal(tool: string, input: unknown): Proposal {
  const name = z
    .enum(Object.keys(proposals) as (keyof typeof proposals)[])
    .parse(tool);
  return { tool: name, input: proposals[name].parse(input) } as Proposal;
}
