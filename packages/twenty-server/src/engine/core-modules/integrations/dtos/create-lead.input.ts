// Friendly payload accepted by POST /integrations/leads from landing pages.
// All fields are optional except that at least an email or a name is required
// (enforced in LeadsIngestionService).
export type CreateLeadInput = {
  firstName?: string;
  lastName?: string;
  // Full name fallback, split on the first space when firstName/lastName are absent.
  name?: string;
  email?: string;
  phone?: string;
  phoneCallingCode?: string;
  jobTitle?: string;
  city?: string;
  company?: string;
  // Free-form attribution data, useful when mapped to custom fields.
  source?: string;
  campaign?: string;
  // Extra fields merged verbatim into the Person REST payload, for custom
  // fields the workspace defines (e.g. { "leadSource": "..." }).
  additionalFields?: Record<string, unknown>;
  // Anti-spam honeypot. If filled, the request is silently accepted and dropped.
  _honeypot?: string;
  // Optional public token when not passed as a header.
  token?: string;
};
