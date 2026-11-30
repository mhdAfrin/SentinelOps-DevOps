module.exports = {
  version: '002_rules_incidents_alerts_audit',
  description: 'Add detection rules, condition states, incident lifecycle, durable alert FKs, and audit activity',
  async up(conn, { addColumnIfMissing, addIndexIfMissing, addUniqueIfMissing, addForeignKeyIfMissing }) {
    // Configurable detection rules
    await conn.query(`
      CREATE TABLE IF NOT EXISTS detection_rules (
        id VARCHAR(64) PRIMARY KEY,
        rule_key VARCHAR(40) NOT NULL,
        name VARCHAR(120) NOT NULL,
        scope VARCHAR(24) NOT NULL DEFAULT 'service',
        metric_key VARCHAR(40) NOT NULL,
        warning_threshold DOUBLE NULL,
        critical_threshold DOUBLE NULL,
        recovery_threshold DOUBLE NULL,
        breach_samples INT NOT NULL DEFAULT 3,
        recovery_samples INT NOT NULL DEFAULT 3,
        min_requests INT NOT NULL DEFAULT 20,
        window_seconds INT NOT NULL DEFAULT 60,
        notify_cooldown_seconds INT NOT NULL DEFAULT 300,
        recovery_cooldown_seconds INT NOT NULL DEFAULT 300,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `)

    const defaultRules = [
      ['rule-host-cpu', 'cpu', 'Host CPU Usage', 'host', 'cpuUsage', 80, 90, 75, 3, 3, 0, 30, 300, 300],
      ['rule-host-mem', 'memory', 'Host Memory Usage', 'host', 'memoryUsage', 85, 92, 80, 3, 3, 0, 30, 300, 300],
      ['rule-host-disk', 'disk', 'Host Disk Usage', 'host', 'diskUsage', 85, 90, 82, 3, 3, 0, 30, 300, 300],
      ['rule-svc-avail', 'availability', 'Service Availability', 'service', 'availability', 1, 3, 3, 3, 3, 0, 15, 300, 300],
      ['rule-svc-err', 'http_5xx', 'HTTP 5xx Error Rate', 'service', 'httpErrorRate', 0.02, 0.05, 0.01, 2, 3, 20, 60, 300, 300],
      ['rule-svc-p95', 'latency_p95', 'Service p95 Latency (ms)', 'service', 'p95LatencyMs', 600, 1000, 800, 2, 3, 20, 60, 300, 300],
      ['rule-telemetry-stale', 'telemetry_stale', 'Telemetry Freshness', 'telemetry', 'staleSeconds', 30, 60, 15, 2, 3, 0, 60, 300, 300],
    ]
    for (const r of defaultRules) {
      await conn.query(
        `INSERT IGNORE INTO detection_rules
         (id, rule_key, name, scope, metric_key, warning_threshold, critical_threshold, recovery_threshold,
          breach_samples, recovery_samples, min_requests, window_seconds, notify_cooldown_seconds, recovery_cooldown_seconds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r,
      )
    }

    // Condition states with debouncing, cooldowns, and unique fingerprint
    await conn.query(`
      CREATE TABLE IF NOT EXISTS condition_states (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        environment VARCHAR(32) NOT NULL DEFAULT 'lab',
        target_id VARCHAR(64) NOT NULL,
        rule_key VARCHAR(40) NOT NULL,
        rule_id VARCHAR(64) NULL,
        incident_id VARCHAR(20) NULL,
        alert_id VARCHAR(20) NULL,
        severity VARCHAR(20) NULL,
        state VARCHAR(24) NOT NULL DEFAULT 'Healthy',
        pending_breach_count INT NOT NULL DEFAULT 0,
        healthy_count INT NOT NULL DEFAULT 0,
        first_seen DATETIME(3) NULL,
        last_seen DATETIME(3) NULL,
        last_notified DATETIME(3) NULL,
        cooldown_until DATETIME(3) NULL,
        recovery_cooldown_until DATETIME(3) NULL,
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
      )
    `)
    await addUniqueIfMissing(conn, 'condition_states', 'uq_condition_fingerprint', 'environment, target_id, rule_key')

    // Extend incidents
    await addColumnIfMissing(conn, 'incidents', 'service_id', 'VARCHAR(64) NULL')
    await addColumnIfMissing(conn, 'incidents', 'environment', "VARCHAR(32) NOT NULL DEFAULT 'lab'")
    await addColumnIfMissing(conn, 'incidents', 'origin', "VARCHAR(24) NOT NULL DEFAULT 'manual'")
    await addColumnIfMissing(conn, 'incidents', 'priority', "VARCHAR(16) NOT NULL DEFAULT 'P2'")
    await addColumnIfMissing(conn, 'incidents', 'assigned_team_id', 'INT NULL')
    await addColumnIfMissing(conn, 'incidents', 'acknowledged_at', 'DATETIME NULL')
    await addColumnIfMissing(conn, 'incidents', 'in_progress_at', 'DATETIME NULL')
    await addColumnIfMissing(conn, 'incidents', 'closed_at', 'DATETIME NULL')
    await addColumnIfMissing(conn, 'incidents', 'resolution_notes', 'TEXT NULL')
    await addColumnIfMissing(conn, 'incidents', 'version', 'INT NOT NULL DEFAULT 1')

    await addForeignKeyIfMissing(conn, 'incidents', 'fk_incidents_service', 'FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL')
    await addForeignKeyIfMissing(conn, 'incidents', 'fk_incidents_team', 'FOREIGN KEY (assigned_team_id) REFERENCES teams(id) ON DELETE SET NULL')
    await addIndexIfMissing(conn, 'incidents', 'idx_incidents_status_created', 'status, created_at')

    // Backfill origin for existing MON- incidents
    await conn.query(`UPDATE incidents SET origin = 'monitor' WHERE id LIKE 'MON-%' AND origin = 'manual'`)

    // Extend alerts with durable incident/service/rule foreign keys
    await addColumnIfMissing(conn, 'alerts', 'incident_id', 'VARCHAR(20) NULL')
    await addColumnIfMissing(conn, 'alerts', 'service_id', 'VARCHAR(64) NULL')
    await addColumnIfMissing(conn, 'alerts', 'rule_id', 'VARCHAR(64) NULL')
    await addColumnIfMissing(conn, 'alerts', 'first_seen', 'DATETIME NULL')
    await addColumnIfMissing(conn, 'alerts', 'last_seen', 'DATETIME NULL')
    await addColumnIfMissing(conn, 'alerts', 'resolved_at', 'DATETIME NULL')

    await addForeignKeyIfMissing(conn, 'alerts', 'fk_alerts_incident', 'FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE SET NULL')
    await addForeignKeyIfMissing(conn, 'alerts', 'fk_alerts_service', 'FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL')
    await addForeignKeyIfMissing(conn, 'alerts', 'fk_alerts_rule', 'FOREIGN KEY (rule_id) REFERENCES detection_rules(id) ON DELETE SET NULL')
    await addIndexIfMissing(conn, 'alerts', 'idx_alerts_incident', 'incident_id')

    // Backfill active links from legacy monitor_conditions if present
    await conn.query(`
      UPDATE alerts a
      JOIN monitor_conditions mc ON mc.alert_id = a.id
      SET a.incident_id = mc.incident_id
      WHERE a.incident_id IS NULL AND mc.incident_id IS NOT NULL
    `)

    // Incident activity audit timeline
    await conn.query(`
      CREATE TABLE IF NOT EXISTS incident_activity (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        incident_id VARCHAR(20) NOT NULL,
        actor_id INT NULL,
        actor_name VARCHAR(120) NULL,
        action_type VARCHAR(32) NOT NULL,
        previous_value VARCHAR(255) NULL,
        new_value VARCHAR(255) NULL,
        comment TEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
        FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL,
        INDEX idx_activity_incident_time (incident_id, created_at)
      )
    `)
  },
}
