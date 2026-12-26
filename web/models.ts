export const priorities = ["Low", "Normal", "High", "Urgent"] as const;
export const statuses = ["Open", "Pending", "Resolved", "Closed"] as const;
export const kinds = [
  "Hardware",
  "License",
  "Accessory",
  "Consumable",
  "Component",
] as const;
export const assetStatuses = [
  "Ready",
  "Deployed",
  "Pending",
  "Repair",
  "Retired",
] as const;
export const roles = ["requester", "agent", "admin"] as const;
export interface ServiceDesk {
  id: number;
  name: string;
  prefix: string;
  template: string;
  inventory: boolean;
  knowledge: boolean;
  categories: string[];
  mail: string | null;
  version: number;
}
export interface SessionUser extends User {
  desk: ServiceDesk;
  manage: boolean;
}
export interface User {
  id: number;
  sso?: boolean;
  inventory_person?: boolean;
  inventory_profile?: Record<string, string>;
  hardware?: number;
  licenses?: number;
  can_link?: boolean;
  name: string;
  email: string;
  role: (typeof roles)[number];
  active: boolean;
  version: number;
}
export interface Ticket {
  external_number?: string | null;
  group_id?: number | null;
  group_name?: string | null;
  activity?: number;
  unread?: boolean;
  id: number;
  subject: string;
  body: string;
  category: string;
  priority: (typeof priorities)[number];
  status: (typeof statuses)[number];
  requester: string;
  requester_id: number;
  assignee: string | null;
  assignee_id: number | null;
  asset_id: number | null;
  asset_tag: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  due_at: string;
  paused_at?: string | null;
  reply_due?: string | null;
  first_reply?: string | null;
  resolved_at: string | null;
}
interface HistoryEntry {
  action: string;
  author?: string | null;
  actor_name?: string | null;
  data: Record<string, unknown>;
  created_at: string;
}
export interface Conversation extends Ticket {
  merged_into: number | null;
  origin: { source: string; url: string | null } | null;
  messages: {
    id: number;
    author: string;
    body: string;
    internal: boolean;
    created_at: string;
    filename: string | null;
    files: { position: number; filename: string }[];
  }[];
  history: HistoryEntry[];
}
export interface Article {
  id: number;
  title: string;
  body: string;
  internal: boolean;
  created_at: string;
}
export interface Asset {
  service_state?: string;
  legal_hold?: boolean;
  managed?: string;
  observed_at?: string;
  manufacturer?: string;
  expiry?: string;
  id: number;
  tag: string;
  name: string;
  serial: string | null;
  model: string | null;
  category: string | null;
  location: string | null;
  status: (typeof assetStatuses)[number];
  assigned_to: number | null;
  assigned_name: string | null;
  kind: (typeof kinds)[number];
  quantity: number;
  available: number;
  unavailable: number;
  updated_at: string;
  last_audit: string | null;
  next_audit: string | null;
  version: number;
}
export interface RecordDetail extends Asset {
  source?: string;
  installed?: {
    id: number;
    tag: string;
    name: string;
    kind: string;
    quantity: number;
  }[];
  details: Record<string, unknown>;
  allocations: {
    id: number;
    user_id: number | null;
    user_name: string | null;
    asset_id: number | null;
    asset_tag: string | null;
    quantity: number;
    checked_out: string;
    due_at: string | null;
  }[];
  history: HistoryEntry[];
  tickets: Pick<Ticket, "id" | "subject" | "status">[];
}
export interface Settings {
  integrations: {
    name: string;
    state: string;
    message: string;
    updated_at: string;
  }[];
  smtp: boolean;
  failed: number;
  sla: Record<Ticket["priority"], number>;
}
