module.exports = {
  version: '001_systems_and_services',
  description: 'Extend servers for capacity/network metrics, add teams and services inventory',
  async up(conn, { addColumnIfMissing, addIndexIfMissing }) {
    // Extend servers (systems) with environment, source, capacity & network fields
    await addColumnIfMissing(conn, 'servers', 'environment', "VARCHAR(32) NOT NULL DEFAULT 'lab'")
    await addColumnIfMissing(conn, 'servers', 'metric_source', "VARCHAR(32) NOT NULL DEFAULT 'native-agent'")
    await addColumnIfMissing(conn, 'servers', 'enabled', 'TINYINT(1) NOT NULL DEFAULT 1')
    await addColumnIfMissing(conn, 'servers', 'system_kind', "VARCHAR(24) NOT NULL DEFAULT 'host'")
    await addColumnIfMissing(conn, 'servers', 'ram_total_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'ram_used_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'ram_available_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'disk_total_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'disk_used_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'disk_free_bytes', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'net_rx_bps', 'DOUBLE NULL')
    await addColumnIfMissing(conn, 'servers', 'net_tx_bps', 'DOUBLE NULL')
    await addColumnIfMissing(conn, 'servers', 'net_rx_errors', 'BIGINT NULL')
    await addColumnIfMissing(conn, 'servers', 'net_tx_errors', 'BIGINT NULL')

    // Extend metrics with network/capacity snapshots for history charts
    await addColumnIfMissing(conn, 'metrics', 'net_rx_bps', 'DOUBLE NULL')
    await addColumnIfMissing(conn, 'metrics', 'net_tx_bps', 'DOUBLE NULL')

    // Teams and team_members
    await conn.query(`
      CREATE TABLE IF NOT EXISTS teams (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(64) NOT NULL UNIQUE,
        description VARCHAR(255) NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `)

    await conn.query(`
      CREATE TABLE IF NOT EXISTS team_members (
        team_id INT NOT NULL,
        user_id INT NOT NULL,
        is_lead TINYINT(1) NOT NULL DEFAULT 0,
        joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (team_id, user_id),
        FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `)

    // Seed core teams
    const defaultTeams = [
      ['Backend', 'API, checkout, cart, payment, and order processing services'],
      ['Frontend', 'React dashboard, OTel storefront UI, and edge proxy'],
      ['DevOps', 'CI/CD, containers, telemetry pipeline, and host infrastructure'],
      ['Database', 'MySQL, Valkey, and persistent storage reliability'],
    ]
    for (const [name, desc] of defaultTeams) {
      await conn.query(
        'INSERT IGNORE INTO teams (name, description) VALUES (?, ?)',
        [name, desc],
      )
    }

    // Registered services inventory
    await conn.query(`
      CREATE TABLE IF NOT EXISTS services (
        id VARCHAR(64) PRIMARY KEY,
        environment VARCHAR(32) NOT NULL DEFAULT 'otel-demo',
        application_id INT NULL,
        system_id VARCHAR(40) NULL,
        display_name VARCHAR(120) NOT NULL,
        owner_team_id INT NULL,
        protocol VARCHAR(24) NOT NULL DEFAULT 'HTTP/gRPC',
        probe_policy VARCHAR(64) NOT NULL DEFAULT 'prometheus-only',
        telemetry_service VARCHAR(80) NOT NULL,
        dependencies_json JSON NULL,
        health_state VARCHAR(24) NOT NULL DEFAULT 'Unknown',
        last_observed_at DATETIME(3) NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (application_id) REFERENCES applications(id) ON DELETE SET NULL,
        FOREIGN KEY (system_id) REFERENCES servers(id) ON DELETE SET NULL,
        FOREIGN KEY (owner_team_id) REFERENCES teams(id) ON DELETE SET NULL
      )
    `)
    await addIndexIfMissing(conn, 'services', 'idx_services_env_state', 'environment, health_state')

    // Normalize legacy 'DevOps Engineer' role or keep compatible while supporting admin/operator/viewer
    await conn.query(`
      UPDATE users SET role = 'admin' WHERE id = 1 AND role = 'DevOps Engineer'
    `)
    await conn.query(`
      UPDATE users SET role = 'operator' WHERE role = 'DevOps Engineer'
    `)
  },
}
