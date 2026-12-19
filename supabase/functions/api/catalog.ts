/**
 * Connector registry: the single source of truth for the Plugins marketplace.
 * To add an integration, add ONE entry to CATALOG. No page changes are needed.
 *
 * Support kinds, per AI provider:
 *   native  - the AI vendor ships it inside its own app/API. Sayvonex cannot operate or revoke it; the UI links to the vendor.
 *   custom  - Sayvonex runs it on the server and hands the AI a tool (any AI that supports tool calls).
 * `impl` says how Sayvonex itself can run the connector:
 *   builtin - written in this repo (GitHub, Google Drive, Telegram)
 *   mcp     - the vendor's official remote MCP server (auth: token = paste an API key/PAT; oauth = server needs OAuth sign-in that
 *             Sayvonex cannot complete yet, so it only works if you already hold an access token; none = open server)
 *   none    - nothing implemented here (native-only, shown for information)
 */
export type AiKey = 'openai' | 'anthropic' | 'gemini' | 'xai' | 'perplexity'
export type Source = { url: string; note?: string }
export type Entry = {
  id: string; name: string; category: string; desc: string
  logo: string // simple-icons slug, or a file in /logos/
  impl: 'builtin' | 'mcp' | 'none'
  mcp?: { url: string; auth: 'token' | 'oauth' | 'none'; docs: string; tokenHelp?: string }
  native?: Partial<Record<AiKey, Source>>
}

export const AI_NAMES: Record<AiKey, string> = { openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini', xai: 'Grok', perplexity: 'Perplexity' }

const S = {
  openai: { url: 'https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt' },
  openaiApi: { url: 'https://developers.openai.com/api/docs/guides/tools-connectors-mcp', note: 'Also an OpenAI API connector' },
  claude: { url: 'https://support.anthropic.com/en/articles/11724452-browsing-and-connecting-to-tools-from-the-directory' },
  gemini: { url: 'https://support.google.com/gemini/answer/14959807' },
  grok: { url: 'https://grok.com/news/grok-connectors' },
  pplx: { url: 'https://docs.perplexity.ai/docs/agent-api/tools/connectors', note: 'Perplexity API managed connector' },
}

export const CATALOG: Entry[] = [
  // ----- Developer -----
  { id: 'github', name: 'GitHub', category: 'Developer', logo: 'github', impl: 'builtin', desc: 'Read repositories and files, and propose commits. Every push needs your approval.', native: { openai: S.openai, gemini: S.gemini, xai: S.grok, perplexity: S.pplx } },
  { id: 'gitlab', name: 'GitLab', category: 'Developer', logo: 'gitlab', impl: 'none', desc: 'Repositories, merge requests and pipelines.', native: { openai: S.openai } },
  { id: 'sentry', name: 'Sentry', category: 'Developer', logo: 'sentry', impl: 'mcp', mcp: { url: 'https://mcp.sentry.dev/mcp', auth: 'oauth', docs: 'https://docs.sentry.io/product/sentry-mcp/' }, desc: 'Inspect errors and issues in your Sentry projects.', native: { anthropic: S.claude } },
  { id: 'cloudflare', name: 'Cloudflare', category: 'Developer', logo: 'cloudflare', impl: 'none', desc: 'Workers, DNS, storage and account resources.', native: { anthropic: S.claude } },
  { id: 'netlify', name: 'Netlify', category: 'Developer', logo: 'netlify', impl: 'none', desc: 'Sites, deploys and build logs.', native: { anthropic: S.claude } },
  { id: 'supabase', name: 'Supabase', category: 'Developer', logo: 'supabase', impl: 'mcp', mcp: { url: 'https://mcp.supabase.com/mcp', auth: 'token', docs: 'https://supabase.com/docs/guides/getting-started/mcp', tokenHelp: 'Create a personal access token in your Supabase account settings.' }, desc: 'Projects, tables and SQL. Writes need your approval.', native: { anthropic: S.claude } },
  { id: 'datadog', name: 'Datadog', category: 'Developer', logo: 'datadog', impl: 'none', desc: 'Monitors, logs and metrics.', native: { perplexity: S.pplx } },
  { id: 'vercel', name: 'Vercel', category: 'Developer', logo: 'vercel', impl: 'mcp', mcp: { url: 'https://mcp.vercel.com', auth: 'oauth', docs: 'https://vercel.com/docs/mcp/vercel-mcp' }, desc: 'Projects, deployments and logs.' },
  // ----- Productivity -----
  { id: 'notion', name: 'Notion', category: 'Productivity', logo: 'notion', impl: 'mcp', mcp: { url: 'https://mcp.notion.com/mcp', auth: 'oauth', docs: 'https://developers.notion.com/docs/mcp' }, desc: 'Search and edit pages and databases.', native: { openai: S.openai, anthropic: S.claude, xai: S.grok, perplexity: S.pplx } },
  { id: 'linear', name: 'Linear', category: 'Productivity', logo: 'linear', impl: 'mcp', mcp: { url: 'https://mcp.linear.app/mcp', auth: 'token', docs: 'https://linear.app/docs/mcp', tokenHelp: 'Create a personal API key in Linear → Settings → Security & access.' }, desc: 'Issues, projects and sprint progress.', native: { anthropic: S.claude, xai: S.grok, perplexity: S.pplx } },
  { id: 'atlassian', name: 'Atlassian (Jira & Confluence)', category: 'Productivity', logo: 'atlassian', impl: 'mcp', mcp: { url: 'https://mcp.atlassian.com/v1/sse', auth: 'oauth', docs: 'https://www.atlassian.com/platform/remote-mcp-server' }, desc: 'Jira issues and Confluence pages.', native: { anthropic: S.claude } },
  { id: 'asana', name: 'Asana', category: 'Productivity', logo: 'asana', impl: 'mcp', mcp: { url: 'https://mcp.asana.com/sse', auth: 'oauth', docs: 'https://developers.asana.com/docs/using-asanas-mcp-server' }, desc: 'Tasks and projects.', native: { anthropic: S.claude } },
  { id: 'zapier', name: 'Zapier', category: 'Automation', logo: 'zapier', impl: 'none', desc: 'Trigger automations across thousands of apps.', native: { anthropic: S.claude } },
  { id: 'canva', name: 'Canva', category: 'Design', logo: 'canva', impl: 'none', desc: 'Designs and brand assets.', native: { openai: S.openai } },
  // ----- Communication -----
  { id: 'telegram', name: 'Telegram', category: 'Communication', logo: 'telegram', impl: 'builtin', desc: 'Let this AI answer you in your own Telegram bot.' },
  { id: 'slack', name: 'Slack', category: 'Communication', logo: 'slack', impl: 'none', desc: 'Channels, threads and messages.', native: { openai: S.openai, perplexity: S.pplx } },
  { id: 'teams', name: 'Microsoft Teams', category: 'Communication', logo: 'microsoftteams', impl: 'none', desc: 'Chats and channels.', native: { openai: S.openaiApi } },
  { id: 'intercom', name: 'Intercom', category: 'Communication', logo: 'intercom', impl: 'none', desc: 'Conversations and customers.', native: { anthropic: S.claude } },
  // ----- Google -----
  { id: 'gdrive', name: 'Google Drive', category: 'Files & Storage', logo: 'gdrive', impl: 'builtin', desc: 'Read files that Sayvonex saved in your Drive folder.', native: { openai: S.openai, gemini: S.gemini, xai: S.grok, perplexity: S.pplx, anthropic: S.claude } },
  { id: 'gmail', name: 'Gmail', category: 'Email & Calendar', logo: 'gmail', impl: 'none', desc: 'Search and draft email.', native: { openai: S.openaiApi, gemini: S.gemini, xai: S.grok } },
  { id: 'gcalendar', name: 'Google Calendar', category: 'Email & Calendar', logo: 'googlecalendar', impl: 'none', desc: 'View and create events.', native: { openai: S.openaiApi, gemini: S.gemini, xai: S.grok } },
  { id: 'gdocs', name: 'Google Docs', category: 'Files & Storage', logo: 'googledocs', impl: 'none', desc: 'Read and edit documents.', native: { gemini: S.gemini, xai: S.grok } },
  { id: 'gsheets', name: 'Google Sheets', category: 'Files & Storage', logo: 'googlesheets', impl: 'none', desc: 'Read and edit spreadsheets.', native: { xai: S.grok } },
  { id: 'gkeep', name: 'Google Keep', category: 'Productivity', logo: 'googlekeep', impl: 'none', desc: 'Notes and lists.', native: { gemini: S.gemini } },
  { id: 'gtasks', name: 'Google Tasks', category: 'Productivity', logo: 'googletasks', impl: 'none', desc: 'To-do lists.', native: { gemini: S.gemini } },
  { id: 'gchat', name: 'Google Chat', category: 'Communication', logo: 'googlechat', impl: 'none', desc: 'Spaces and messages.', native: { gemini: S.gemini } },
  { id: 'gclassroom', name: 'Google Classroom', category: 'Education', logo: 'googleclassroom', impl: 'none', desc: 'Courses and assignments.', native: { gemini: S.gemini } },
  // ----- Microsoft & files -----
  { id: 'sharepoint', name: 'SharePoint', category: 'Files & Storage', logo: 'microsoftsharepoint', impl: 'none', desc: 'Sites, files and lists.', native: { openai: S.openai, xai: S.grok } },
  { id: 'onedrive', name: 'OneDrive', category: 'Files & Storage', logo: 'microsoftonedrive', impl: 'none', desc: 'Personal and shared files.', native: { xai: S.grok } },
  { id: 'outlook-mail', name: 'Outlook Email', category: 'Email & Calendar', logo: 'microsoftoutlook', impl: 'none', desc: 'Search and draft email.', native: { openai: S.openai, xai: S.grok } },
  { id: 'outlook-calendar', name: 'Outlook Calendar', category: 'Email & Calendar', logo: 'microsoftoutlook', impl: 'none', desc: 'Meetings and invites.', native: { openai: S.openai, xai: S.grok } },
  { id: 'onenote', name: 'OneNote', category: 'Productivity', logo: 'microsoftonenote', impl: 'none', desc: 'Notebooks and pages.', native: { openai: S.openai } },
  { id: 'dropbox', name: 'Dropbox', category: 'Files & Storage', logo: 'dropbox', impl: 'none', desc: 'Files and folders.', native: { openai: S.openaiApi } },
  { id: 'box', name: 'Box', category: 'Files & Storage', logo: 'box', impl: 'none', desc: 'Files and folders.', native: { openai: S.openai } },
  { id: 'icloud-mail', name: 'iCloud Mail', category: 'Email & Calendar', logo: 'icloud', impl: 'none', desc: 'Mail (read).', native: { openai: S.openai } },
  { id: 'icloud-calendar', name: 'iCloud Calendar', category: 'Email & Calendar', logo: 'icloud', impl: 'none', desc: 'Calendar (read).', native: { openai: S.openai } },
  // ----- Payments & business -----
  { id: 'stripe', name: 'Stripe', category: 'Payments', logo: 'stripe', impl: 'mcp', mcp: { url: 'https://mcp.stripe.com', auth: 'token', docs: 'https://docs.stripe.com/mcp', tokenHelp: 'Use a restricted API key with the narrowest permissions you need.' }, desc: 'Customers, payments and subscriptions. Writes need your approval.', native: { anthropic: S.claude } },
  { id: 'paypal', name: 'PayPal', category: 'Payments', logo: 'paypal', impl: 'none', desc: 'Payments and invoices.', native: { anthropic: S.claude } },
  { id: 'square', name: 'Square', category: 'Payments', logo: 'square', impl: 'none', desc: 'Sales and inventory.', native: { anthropic: S.claude } },
  { id: 'plaid', name: 'Plaid', category: 'Payments', logo: 'plaid', impl: 'none', desc: 'Bank data.', native: { anthropic: S.claude } },
  { id: 'zillow', name: 'Zillow', category: 'Other', logo: 'zillow', impl: 'none', desc: 'Property search.', native: { openai: S.openai } },
]

export const catalogEntry = (id: string) => CATALOG.find(e => e.id === id)
/** Entries Sayvonex itself can connect. */
export const connectable = (e: Entry) => e.impl !== 'none'

/** Which vendor-hosted features exist for an AI, plus the generic "bring your own MCP server" route. */
export const AI_NOTES: Record<AiKey, { docs: string; browse: string }> = {
  openai: { docs: 'https://help.openai.com/en/articles/11487775-connected-apps-in-chatgpt', browse: 'Browse all apps in ChatGPT' },
  anthropic: { docs: 'https://support.anthropic.com/en/articles/11724452-browsing-and-connecting-to-tools-from-the-directory', browse: 'Browse the full Claude connector directory (thousands of connectors)' },
  gemini: { docs: 'https://support.google.com/gemini/answer/14959807', browse: 'Gemini connected apps' },
  xai: { docs: 'https://grok.com/news/grok-connectors', browse: 'Grok connectors' },
  perplexity: { docs: 'https://docs.perplexity.ai/docs/agent-api/tools/connectors', browse: 'Perplexity connectors' },
}
