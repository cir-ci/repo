import { z } from 'zod'

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes')

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v)

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_URL: z.string().default('http://localhost:3000'),
  PREVIOUS_PUBLIC_URLS: z.string().default(''),
  TRUSTED_PROXIES: z.preprocess(emptyToUndefined, z.string().optional()),
  BETTER_AUTH_SECRET: z
    .string({ error: 'is required (generate one with: openssl rand -base64 32)' })
    .min(32, 'must be at least 32 characters (generate one with: openssl rand -base64 32)'),
  DATABASE_URL: z.string({ error: 'is required' }).min(1, 'is required'),
  CIRCI_MIGRATIONS: z.preprocess(emptyToUndefined, z.string().optional()),
  CIRCI_WEB_DIST: z.preprocess(emptyToUndefined, z.string().optional()),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(10),
  STORAGE_DRIVER: z.enum(['fs', 's3']).default('fs'),
  STORAGE_PATH: z.string().default('/var/lib/circi/files'),
  S3_BUCKET: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_REGION: z.string().default('us-east-1'),
  S3_ENDPOINT: z.preprocess(emptyToUndefined, z.url().optional()),
  S3_FORCE_PATH_STYLE: z.preprocess(emptyToUndefined, bool.optional()),
  S3_ACCESS_KEY_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_SECRET_ACCESS_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  S3_CONNECT_TIMEOUT_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(1).max(600).default(10),
  ),
  S3_REQUEST_TIMEOUT_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(1).max(3600).default(60),
  ),
  SMTP_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  SMTP_PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65535).optional()),
  SMTP_SECURE: z.preprocess(emptyToUndefined, bool.optional()),
  SMTP_USER: z.preprocess(emptyToUndefined, z.string().optional()),
  SMTP_PASSWORD: z.preprocess(emptyToUndefined, z.string().optional()),
  SMTP_FROM: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_EMAIL_ENABLED: z.preprocess(emptyToUndefined, bool.optional()),
  WEBHOOK_ALLOW_PRIVATE_ADDRESSES: z.preprocess(emptyToUndefined, bool.optional()),
  WEBHOOK_ALLOWED_PRIVATE_HOSTS: z.preprocess(emptyToUndefined, z.string().optional()),
  GITHUB_APP_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  GITHUB_APP_PRIVATE_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  GITHUB_APP_WEBHOOK_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  GITHUB_API_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  SLACK_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  SLACK_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  SLACK_API_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Web push signing keys (a pair, both or neither); without them the server makes its own on first use. */
  VAPID_PUBLIC_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  VAPID_PRIVATE_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  /** The contact the push services may use (`mailto:` or `https:`); default the dashboard's address. */
  VAPID_SUBJECT: z.preprocess(emptyToUndefined, z.string().optional()),
  STATIC_SITES_HOST: z.preprocess(emptyToUndefined, z.string().optional()),
  STATIC_SITES_MAX_MB: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(5000).default(200),
  ),
  /**
   * Pixel comparison of the diff step: the Rust addon (the default: fastest and leanest; `perf/` measures it), pixelmatch in a worker-thread pool, or pixelmatch on the
   * event loop. The first two fall back to js when they can't run.
   */
  CIRCI_DIFF_ENGINE: z.preprocess(
    emptyToUndefined,
    z.enum(['js', 'js-workers', 'native']).default('native'),
  ),
  /** Threads of the `js-workers` engine; default one less than the available cores, at least 1. */
  CIRCI_DIFF_THREADS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(256).optional(),
  ),
  JOB_RETENTION_DAYS: z.preprocess(emptyToUndefined, z.coerce.number().min(0).default(14)),
  GC_GRACE_HOURS: z.preprocess(emptyToUndefined, z.coerce.number().min(0).default(24)),
  UPLOAD_TIMEOUT_MINUTES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(0).default(60),
  ),
  /** First wait before a failed job is retried; each further wait doubles (2, 4, 8, ...). */
  JOB_RETRY_BASE_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0.01).max(3600).default(2),
  ),
  /** The longest wait between two attempts of a job. */
  JOB_RETRY_MAX_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0.01).max(86_400).default(300),
  ),
  /** The most dashboard live streams (`GET /api/live`) one server process keeps open; more get a 503 with Retry-After. */
  LIVE_MAX_STREAMS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(100_000).default(2000),
  ),
  /** How long a webhook receiver may take to answer a delivery. */
  WEBHOOK_TIMEOUT_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0.1).max(600).default(10),
  ),
  /** How long one GitHub API request may take (the App from GITHUB_APP_*). */
  GITHUB_API_TIMEOUT_SECONDS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0.1).max(600).default(15),
  ),
  AUTH_PASSWORD_ENABLED: z.preprocess(emptyToUndefined, bool.optional()),
  AUTH_SSO_ENABLED: z.preprocess(emptyToUndefined, bool.optional()),
  AUTH_GITHUB_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_GITHUB_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_GOOGLE_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_GOOGLE_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_GITLAB_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_GITLAB_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  /** A self-managed GitLab's address; default gitlab.com. */
  AUTH_GITLAB_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_OIDC_ISSUER: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_OIDC_CLIENT_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_OIDC_CLIENT_SECRET: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_OIDC_NAME: z.preprocess(emptyToUndefined, z.string().optional()),
  AUTH_OIDC_TRUSTED_FOR_EMAIL: z.preprocess(emptyToUndefined, bool.optional()),
  WORKSPACE_CREATION: z.preprocess(emptyToUndefined, z.enum(['admin', 'anyone']).default('admin')),
})
