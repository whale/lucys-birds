/** What the Worker must hold before it shows the birds. Names only, the values are its secrets. */
export const SECRETS = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "GATE_SECRET", "GATE_PASSCODE", "GATE_LINK_KEY", "GEMINI_API_KEY"];
export const missing = (env) => SECRETS.filter((name) => !env[name]);
