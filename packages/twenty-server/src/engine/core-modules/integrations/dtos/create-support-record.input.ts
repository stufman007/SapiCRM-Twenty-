// Payload accepted by POST /integrations/support for server-to-server support
// history sync. Maps to a Note by default (configurable via SUPPORT_TARGET_OBJECT).
export type CreateSupportRecordInput = {
  // Note title / ticket subject.
  subject?: string;
  // Body text. Stored as the note's rich-text markdown.
  message?: string;
  // Optional metadata passed through to custom fields if defined.
  status?: string;
  externalId?: string;
  contactEmail?: string;
  channel?: string;
  // ISO date string for when the original support interaction happened.
  occurredAt?: string;
  // Extra fields merged verbatim into the REST payload for custom fields.
  additionalFields?: Record<string, unknown>;
};
