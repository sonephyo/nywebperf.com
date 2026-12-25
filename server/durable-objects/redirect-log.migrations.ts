/// <reference types="@cloudflare/workers-types" />

import { CURRENT_SCHEMA, SCHEMA_VERSION } from './redirect-log.schema';

function tableExists(sql: SqlStorage, name: string): boolean {
    const rows = [...sql.exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table' AND name = ?",
        name,
    )];
    return rows.length > 0;
}

function readSchemaVersion(sql: SqlStorage): number {
    if (!tableExists(sql, '_schema_meta')) return 0;
    const [row] = [...sql.exec<{ value: string }>(
        "SELECT value FROM _schema_meta WHERE key = 'version'",
    )];
    if (!row) return 0;
    return Number(row.value) || 0;
}

function writeSchemaVersion(sql: SqlStorage, version: number): void {
    sql.exec(
        `INSERT INTO _schema_meta (key, value) VALUES ('version', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        String(version),
    );
}

function hasLegacyRedirectsTable(sql: SqlStorage): boolean {
    const [row] = [...sql.exec<{ sql: string | null }>(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='redirects'",
    )];
    if (!row) return false;
    const createSql = row.sql ?? '';
    // v1 defined redirects(... path TEXT NOT NULL ...). v2 has no `path` column.
    return /\bpath\b\s+TEXT\b/i.test(createSql);
}

// v1 stored path / short_url / destination_url on every `redirects` row.
// v2 normalizes them into a `routes` table and keeps only `route_id` on each redirect.
function migrateV1ToV2(sql: SqlStorage): void {
    sql.exec(`
        CREATE TABLE routes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL,
            short_url TEXT NOT NULL,
            destination_url TEXT NOT NULL,
            UNIQUE(path, short_url, destination_url)
        )
    `);
    sql.exec(`
        INSERT INTO routes (path, short_url, destination_url)
        SELECT DISTINCT path, short_url, destination_url FROM redirects
    `);
    sql.exec(`
        CREATE TABLE redirects_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            route_id INTEGER NOT NULL REFERENCES routes(id)
        )
    `);
    sql.exec(`
        INSERT INTO redirects_new (id, timestamp, route_id)
        SELECT r.id, r.timestamp, rt.id
        FROM redirects r
        JOIN routes rt
          ON r.path = rt.path
         AND r.short_url = rt.short_url
         AND r.destination_url = rt.destination_url
    `);
    sql.exec('DROP TABLE redirects');
    sql.exec('ALTER TABLE redirects_new RENAME TO redirects');
    sql.exec('CREATE INDEX idx_routes_short_url ON routes(short_url)');
    sql.exec('CREATE INDEX idx_redirects_timestamp ON redirects(timestamp)');
    sql.exec('CREATE INDEX idx_redirects_route ON redirects(route_id)');
    sql.exec(`
        CREATE TABLE IF NOT EXISTS _schema_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    `);
}

// v3 adds `daily_stats`. Count the hits logged before it existed.
function backfillDailyStats(sql: SqlStorage): void {
    sql.exec(`
        INSERT INTO daily_stats (day, short_url, event_id, source, medium, campaign, hits)
        SELECT day, short_url, event_id, source, medium, campaign, COUNT(*)
        FROM (
            SELECT
                substr(r.timestamp, 1, 10) AS day,
                rt.short_url AS short_url,
                COALESCE(MAX(CASE WHEN v.key = 'eventId' THEN v.value END), '') AS event_id,
                COALESCE(MAX(CASE WHEN v.key = 'source' THEN v.value END), '') AS source,
                COALESCE(MAX(CASE WHEN v.key = 'medium' THEN v.value END), '') AS medium,
                COALESCE(MAX(CASE WHEN v.key = 'campaign' THEN v.value END), '') AS campaign
            FROM redirects r
            JOIN routes rt ON rt.id = r.route_id
            LEFT JOIN redirect_variables rv ON rv.redirect_id = r.id
            LEFT JOIN variables v ON v.id = rv.variable_id
            GROUP BY r.id
        )
        GROUP BY day, short_url, event_id, source, medium, campaign
    `);
}

export function initSchema(sql: SqlStorage): void {
    const version = readSchemaVersion(sql);
    if (version >= SCHEMA_VERSION) return;

    if (hasLegacyRedirectsTable(sql)) migrateV1ToV2(sql);
    // Every statement is IF NOT EXISTS, so this only adds what is missing.
    sql.exec(CURRENT_SCHEMA);
    if (version < 3) backfillDailyStats(sql);

    writeSchemaVersion(sql, SCHEMA_VERSION);
}
