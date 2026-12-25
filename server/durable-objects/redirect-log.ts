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

export class RedirectLog extends DurableObject<unknown> {
    sql: SqlStorage;

    constructor(ctx: DurableObjectState, env: unknown) {
        super(ctx, env);
        this.sql = ctx.storage.sql;
        initSchema(this.sql);
    }

    async log(entry: RedirectLogEntry): Promise<void> {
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
