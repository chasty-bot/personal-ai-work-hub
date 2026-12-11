// Placeholder for the n8n integration. Nothing is sent in this version.
// To connect: store the webhook URL as the N8N_WEBHOOK_URL secret, add a server function in
// src/lib/n8n.functions.ts that POSTs the payload, and call it from notifyN8n below.
// Inbound calls from n8n belong in a server route under src/routes/api/public/ that verifies a shared secret.

export type N8nEvent =
  | "task.created"
  | "task.updated"
  | "task.deleted"
  | "suggestion.approved"
  | "suggestion.rejected";

export interface N8nPayload {
  event: N8nEvent;
  occurredAt: string;
  data: unknown;
}

export const N8N_CONNECTED = false;

export async function notifyN8n(_payload: N8nPayload): Promise<{ sent: boolean }> {
  return { sent: false };
}
