export const SCHEMA_VERSION = 3;

export const CURRENT_SCHEMA = `
    CREATE TABLE IF NOT EXISTS _schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS routes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT NOT NULL,
        short_url TEXT NOT NULL,
        destination_url TEXT NOT NULL,
        UNIQUE(path, short_url, destination_url)
    );
    CREATE INDEX IF NOT EXISTS idx_routes_short_url ON routes(short_url);
    CREATE TABLE IF NOT EXISTS redirects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        route_id INTEGER NOT NULL REFERENCES routes(id)
    );
    CREATE INDEX IF NOT EXISTS idx_redirects_timestamp ON redirects(timestamp);
    CREATE INDEX IF NOT EXISTS idx_redirects_route ON redirects(route_id);
    CREATE TABLE IF NOT EXISTS variables (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        UNIQUE(key, value)
    );
    CREATE INDEX IF NOT EXISTS idx_variables_key ON variables(key);
    CREATE TABLE IF NOT EXISTS redirect_variables (
        redirect_id INTEGER NOT NULL,
        variable_id INTEGER NOT NULL,
        PRIMARY KEY (redirect_id, variable_id)
    );
    CREATE INDEX IF NOT EXISTS idx_redirect_variables_variable ON redirect_variables(variable_id);
    CREATE TABLE IF NOT EXISTS daily_stats (
        day TEXT NOT NULL,
        short_url TEXT NOT NULL,
        event_id TEXT NOT NULL,
        source TEXT NOT NULL,
        medium TEXT NOT NULL,
        campaign TEXT NOT NULL,
        hits INTEGER NOT NULL,
        PRIMARY KEY (day, short_url, event_id, source, medium, campaign)
    );
`;
