import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RepoConfig } from "./backend/cliBackend.js";
import { validateWebhooks, type WebhookConfig } from "./webhooks.js";

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  demo: boolean;
  loreBin: string;
  authHeader?: string;
  /** Public address of this Lorescope, used for links in webhook messages. */
  publicUrl?: string;
  /**
   * Host names people use to reach Lorescope, besides localhost, IP addresses
   * and the host of publicUrl. Requests for other names are refused.
   */
  allowedHosts: string[];
  repos: RepoConfig[];
  webhooks: WebhookConfig[];
}

const KNOWN_KEYS = new Set(["host", "port", "dataDir", "demo", "loreBin", "authHeader", "publicUrl", "allowedHosts", "repos", "webhooks"]);

export class ConfigError extends Error {}

/**
 * Read lorescope.json (or LORESCOPE_CONFIG) and the environment. Settings in
 * the environment win over the file. Throws ConfigError with a message that
 * says what to fix.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, argv: string[] = process.argv): { config: Config; warnings: string[] } {
  const file = env.LORESCOPE_CONFIG ?? "lorescope.json";
  const warnings: string[] = [];
  let fromFile: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      fromFile = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      throw new ConfigError(`${file} is not valid JSON: ${(e as Error).message}`);
    }
    if (!fromFile || typeof fromFile !== "object" || Array.isArray(fromFile)) throw new ConfigError(`${file} must contain a JSON object`);
    for (const key of Object.keys(fromFile)) if (!KNOWN_KEYS.has(key)) warnings.push(`${file}: unknown setting "${key}" is ignored`);
  } else if (env.LORESCOPE_CONFIG) {
    throw new ConfigError(`config file ${file} does not exist`);
  }

  const repos: RepoConfig[] = [];
  if (fromFile.repos !== undefined) {
    if (!Array.isArray(fromFile.repos)) throw new ConfigError(`${file}: "repos" must be a list`);
    fromFile.repos.forEach((r, i) => repos.push(checkRepo(r, `${file}: repos[${i}]`)));
  }
  // LORESCOPE_REPOS="name=lore://host:41337/repo,other=..." for container setups.
  if (env.LORESCOPE_REPOS) {
    for (const pair of env.LORESCOPE_REPOS.split(",")) {
      if (!pair.trim()) continue;
      const eq = pair.indexOf("=");
      if (eq < 0) throw new ConfigError(`LORESCOPE_REPOS: "${pair}" should look like name=lore://host:41337/repo`);
      repos.push(checkRepo({ name: pair.slice(0, eq).trim(), url: pair.slice(eq + 1).trim() }, "LORESCOPE_REPOS"));
    }
  }
  const names = new Set<string>();
  for (const r of repos) {
    if (names.has(r.name)) throw new ConfigError(`repository name "${r.name}" is used twice`);
    names.add(r.name);
  }

  const portRaw = env.PORT ?? fromFile.port ?? 3000;
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError(`port must be a number from 0 to 65535, got ${JSON.stringify(portRaw)}`);

  let webhooks: WebhookConfig[];
  try {
    webhooks = validateWebhooks(fromFile.webhooks);
    if (env.LORESCOPE_WEBHOOKS) webhooks.push(...validateWebhooks(env.LORESCOPE_WEBHOOKS.split(",").map((u) => u.trim()).filter(Boolean)));
  } catch (e) {
    throw new ConfigError((e as Error).message);
  }

  const publicUrl = env.LORESCOPE_PUBLIC_URL ?? (fromFile.publicUrl as string | undefined);
  if (publicUrl !== undefined && !/^https?:\/\/\S+$/.test(publicUrl)) throw new ConfigError(`publicUrl must start with http:// or https://`);

  const allowedRaw = env.LORESCOPE_ALLOWED_HOSTS ?? fromFile.allowedHosts ?? [];
  const allowedList = typeof allowedRaw === "string" ? allowedRaw.split(",") : allowedRaw;
  if (!Array.isArray(allowedList)) throw new ConfigError(`allowedHosts must be a list of host names`);
  const allowedHosts: string[] = [];
  for (const h of allowedList) {
    const name = typeof h === "string" ? h.trim().toLowerCase() : h;
    if (name === "") continue;
    if (typeof name !== "string" || !/^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/.test(name) || name.length > 253) {
      throw new ConfigError(`allowedHosts: ${JSON.stringify(h)} is not a host name (no scheme, port or path, e.g. lorescope.example.com)`);
    }
    allowedHosts.push(name);
  }
  if (publicUrl !== undefined) {
    try {
      allowedHosts.push(new URL(publicUrl).hostname.toLowerCase());
    } catch {
      throw new ConfigError(`publicUrl ${JSON.stringify(publicUrl)} is not a valid URL`);
    }
  }

  const demo = argv.includes("--demo") ? true : env.LORESCOPE_DEMO ? env.LORESCOPE_DEMO !== "0" : (fromFile.demo as boolean | undefined) ?? repos.length === 0;
  return {
    config: {
      host: env.HOST ?? (fromFile.host as string | undefined) ?? "127.0.0.1",
      port,
      dataDir: resolve(env.LORESCOPE_DATA ?? (fromFile.dataDir as string | undefined) ?? "data"),
      demo,
      loreBin: env.LORE_BIN ?? (fromFile.loreBin as string | undefined) ?? "lore",
      authHeader: env.LORESCOPE_AUTH_HEADER ?? (fromFile.authHeader as string | undefined),
      publicUrl,
      allowedHosts,
      repos,
      webhooks,
    },
    warnings,
  };
}

function checkRepo(value: unknown, where: string): RepoConfig {
  const r = value as Partial<RepoConfig> | null;
  if (!r || typeof r !== "object") throw new ConfigError(`${where} must be an object with "name" and "url"`);
  if (typeof r.name !== "string" || !/^[\w.-]{1,100}$/.test(r.name)) {
    throw new ConfigError(`${where}: name ${JSON.stringify(r.name)} may only use letters, digits, ".", "_" and "-"`);
  }
  if (typeof r.url !== "string" || !/^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(r.url)) {
    throw new ConfigError(`${where}: url for "${r.name}" should look like lore://host:41337/${r.name}`);
  }
  return { name: r.name, url: r.url, ...(typeof r.description === "string" ? { description: r.description } : {}) };
}
