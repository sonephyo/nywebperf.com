/// <reference types="@cloudflare/workers-types" />

import { DurableObject } from 'cloudflare:workers';
import { initSchema } from './redirect-log.migrations';

export type RedirectLogEntry = {
    timestamp: string;
    path: string;
    shortUrl: string;
    destinationUrl: string;
    vars: Record<string, string>;
};

export type DailyStat = {
    day: string;
    shortUrl: string;
    eventId: string;
    source: string;
    medium: string;
    campaign: string;
    hits: number;
};

export class RedirectLog extends DurableObject<unknown> {
    sql: SqlStorage;

    constructor(ctx: DurableObjectState, env: unknown) {
        super(ctx, env);
        this.sql = ctx.storage.sql;
        ctx.storage.transactionSync(() => initSchema(this.sql));
    }

    async log(entry: RedirectLogEntry): Promise<void> {
        // One transaction, so the raw log and the daily counts cannot diverge.
        this.ctx.storage.transactionSync(() => {
            this.insertRedirect(entry);
            this.countDailyHit(entry);
        });
    }

    /** Daily hit counts, optionally limited to an inclusive range of UTC days (YYYY-MM-DD). */
    async stats(range: { from?: string; to?: string } = {}): Promise<DailyStat[]> {
        return this.sql.exec<DailyStat>(
            `SELECT day, short_url AS shortUrl, event_id AS eventId, source, medium, campaign, hits
             FROM daily_stats
             WHERE day >= ? AND day <= ?
             ORDER BY day, short_url, event_id, source, medium, campaign`,
            range.from ?? '0000-01-01',
            range.to ?? '9999-12-31',
        ).toArray();
    }

    private countDailyHit({ timestamp, shortUrl, vars }: RedirectLogEntry): void {
        this.sql.exec(
            `INSERT INTO daily_stats (day, short_url, event_id, source, medium, campaign, hits)
             VALUES (?, ?, ?, ?, ?, ?, 1)
             ON CONFLICT DO UPDATE SET hits = hits + 1`,
            timestamp.slice(0, 10),
            shortUrl,
            vars.eventId ?? '',
            vars.source ?? '',
            vars.medium ?? '',
            vars.campaign ?? '',
        );
    }

    private insertRedirect(entry: RedirectLogEntry): void {
        this.sql.exec(
            'INSERT OR IGNORE INTO routes (path, short_url, destination_url) VALUES (?, ?, ?)',
            entry.path,
            entry.shortUrl,
            entry.destinationUrl,
        );
        const route = this.sql.exec<{ id: number }>(
            'SELECT id FROM routes WHERE path = ? AND short_url = ? AND destination_url = ?',
            entry.path,
            entry.shortUrl,
            entry.destinationUrl,
        ).one();
        const redirect = this.sql.exec<{ id: number }>(
            'INSERT INTO redirects (timestamp, route_id) VALUES (?, ?) RETURNING id',
            entry.timestamp,
            route.id,
        ).one();

        for (const [key, value] of Object.entries(entry.vars)) {
            if (value === undefined || value === null || value === '') continue;
            this.sql.exec(
                'INSERT OR IGNORE INTO variables (key, value) VALUES (?, ?)',
                key,
                value,
            );
            const variable = this.sql.exec<{ id: number }>(
                'SELECT id FROM variables WHERE key = ? AND value = ?',
                key,
                value,
            ).one();
            this.sql.exec(
                'INSERT OR IGNORE INTO redirect_variables (redirect_id, variable_id) VALUES (?, ?)',
                redirect.id,
                variable.id,
            );
        }
    }
}
