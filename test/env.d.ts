declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    GEMINI_API_KEY: string;
    OPENROUTER_API_KEY: string;
    COMPILE_WF: Workflow;
    TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
  }
}
