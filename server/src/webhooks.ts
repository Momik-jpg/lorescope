import type { Review } from "../../shared/types.js";

export type WebhookEvent = "review.opened" | "review.comment" | "review.approved" | "review.changes_requested" | "review.merged" | "review.closed" | "review.reopened";

export interface WebhookConfig {
  url: string;
  /** Only send these events. All events when left out. */
  events?: WebhookEvent[];
}

export interface WebhookPayload {
  event: WebhookEvent;
  actor: string;
  review: Pick<Review, "id" | "repo" | "title" | "sourceBranch" | "targetBranch" | "status" | "author">;
  /** Link to the review, when Lorescope knows its public address. */
  url: string | null;
  comment?: { body: string; path: string | null };
  /** One line summary; Slack reads `text`, Discord reads `content`. */
  text: string;
  content: string;
}

const VERB: Record<WebhookEvent, string> = {
  "review.opened": "opened",
  "review.comment": "commented on",
  "review.approved": "approved",
  "review.changes_requested": "requested changes on",
  "review.merged": "marked as merged",
  "review.closed": "closed",
  "review.reopened": "reopened",
};

export function buildPayload(
  event: WebhookEvent,
  actor: string,
  review: Review,
  opts: { publicUrl?: string; comment?: { body: string; path: string | null } } = {},
): WebhookPayload {
  const url = opts.publicUrl
    ? `${opts.publicUrl.replace(/\/+$/, "")}/#/${encodeURIComponent(review.repo)}/reviews/${review.id}`
    : null;
  let text = `${actor} ${VERB[event]} review #${review.id} "${review.title}" (${review.sourceBranch} → ${review.targetBranch}) in ${review.repo}`;
  if (opts.comment) {
    const snippet = opts.comment.body.length > 200 ? `${opts.comment.body.slice(0, 197)}...` : opts.comment.body;
    text += `${opts.comment.path ? ` on ${opts.comment.path}` : ""}: ${snippet}`;
  }
  if (url) text += ` ${url}`;
  return {
    event,
    actor,
    review: {
      id: review.id,
      repo: review.repo,
      title: review.title,
      sourceBranch: review.sourceBranch,
      targetBranch: review.targetBranch,
      status: review.status,
      author: review.author,
    },
    url,
    ...(opts.comment ? { comment: opts.comment } : {}),
    text,
    content: text,
  };
}

/**
 * Posts review events as JSON to the configured URLs. Delivery is fire and
 * forget: a slow or failing webhook never blocks or fails a request.
 */
export class Webhooks {
  constructor(
    private readonly hooks: WebhookConfig[],
    private readonly opts: { publicUrl?: string; timeoutMs?: number; onError?: (url: string, err: Error) => void; fetch?: typeof fetch } = {},
  ) {}

  get enabled() {
    return this.hooks.length > 0;
  }

  send(event: WebhookEvent, actor: string, review: Review, comment?: { body: string; path: string | null }): Promise<void> {
    const targets = this.hooks.filter((h) => !h.events || h.events.includes(event));
    if (targets.length === 0) return Promise.resolve();
    const body = JSON.stringify(buildPayload(event, actor, review, { publicUrl: this.opts.publicUrl, comment }));
    const doFetch = this.opts.fetch ?? fetch;
    return Promise.all(
      targets.map(async (h) => {
        try {
          const res = await doFetch(h.url, {
            method: "POST",
            headers: { "content-type": "application/json", "user-agent": "Lorescope" },
            body,
            signal: AbortSignal.timeout(this.opts.timeoutMs ?? 5000),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
        } catch (e) {
          this.opts.onError?.(h.url, e as Error);
        }
      }),
    ).then(() => undefined);
  }
}

export function validateWebhooks(value: unknown): WebhookConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("webhooks must be a list");
  const known = new Set(Object.keys(VERB));
  return value.map((h, i) => {
    const hook = typeof h === "string" ? { url: h } : (h as WebhookConfig);
    if (!hook || typeof hook.url !== "string" || !/^https?:\/\//.test(hook.url)) throw new Error(`webhooks[${i}] needs an http(s) url`);
    for (const e of hook.events ?? []) if (!known.has(e)) throw new Error(`webhooks[${i}] has unknown event ${e}`);
    return { url: hook.url, ...(hook.events ? { events: hook.events } : {}) };
  });
}
