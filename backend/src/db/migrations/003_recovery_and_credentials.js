module.exports = {
  version: '003_recovery_and_credentials',
  description: 'Add recovery policies, recovery actions with leases/cooldowns, scoped agent credentials, and system controls',
  async up(conn, { addIndexIfMissing, addUniqueIfMissing }) {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS recovery_policies (
        id VARCHAR(64) PRIMARY KEY,
        service_id VARCHAR(64) NOT NULL,
        name VARCHAR(120) NOT NULL,
        allowed_action VARCHAR(32) NOT NULL DEFAULT 'start_or_restart',
        approval_mode VARCHAR(16) NOT NULL DEFAULT 'manual',
        max_attempts INT NOT NULL DEFAULT 2,
        min_retry_interval_seconds INT NOT NULL DEFAULT 60,
        cooldown_seconds INT NOT NULL DEFAULT 300,
        warmup_seconds INT NOT NULL DEFAULT 15,
        compose_project VARCHAR(64) NOT NULL DEFAULT 'otel-demo',
        compose_service VARCHAR(64) NOT NULL,
        expected_image_digest VARCHAR(128) NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
      )
    `)

    await conn.query(`
      CREATE TABLE IF NOT EXISTS recovery_actions (
        id VARCHAR(36) PRIMARY KEY,
        incident_id VARCHAR(20) NOT NULL,
        service_id VARCHAR(64) NOT NULL,
        policy_id VARCHAR(64) NOT NULL,
        idempotency_key VARCHAR(96) NOT NULL,
        correlation_id VARCHAR(64) NOT NULL,
        requested_by INT NULL,
        approved_by INT NULL,
        approval_mode VARCHAR(16) NOT NULL DEFAULT 'manual',
        action_name VARCHAR(32) NOT NULL DEFAULT 'start_or_restart',
        status VARCHAR(32) NOT NULL DEFAULT 'PendingApproval',
        attempt_count INT NOT NULL DEFAULT 0,
        max_attempts INT NOT NULL DEFAULT 2,
        lease_owner VARCHAR(80) NULL,
        lease_expires_at DATETIME(3) NULL,
        cooldown_until DATETIME(3) NULL,
        container_identity VARCHAR(128) NULL,
        process_started TINYINT(1) NULL,
        business_verified TINYINT(1) NULL,
        result_summary VARCHAR(500) NULL,
        verification_evidence JSON NULL,
        started_at DATETIME(3) NULL,
        finished_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        FOREIGN KEY (incident_id) REFERENCES incidents(id) ON DELETE CASCADE,
        FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE,
        FOREIGN KEY (policy_id) REFERENCES recovery_policies(id) ON DELETE CASCADE,
        FOREIGN KEY (requested_by) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
      )
    `)
    await addUniqueIfMissing(conn, 'recovery_actions', 'uq_recovery_idempotency', 'idempotency_key')
    await addIndexIfMissing(conn, 'recovery_actions', 'idx_recovery_status_lease', 'status, lease_expires_at')
    await addIndexIfMissing(conn, 'recovery_actions', 'idx_recovery_service_time', 'service_id, created_at')

    await conn.query(`
      CREATE TABLE IF NOT EXISTS agent_credentials (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        scope VARCHAR(32) NOT NULL,
        target_id VARCHAR(64) NULL,
        token_hash CHAR(64) NOT NULL UNIQUE,
        status VARCHAR(16) NOT NULL DEFAULT 'Active',
        expires_at DATETIME NULL,
        last_used_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `)

    await conn.query(`
      CREATE TABLE IF NOT EXISTS system_controls (
        control_key VARCHAR(64) PRIMARY KEY,
        control_value VARCHAR(128) NOT NULL,
        updated_by INT NULL,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `)
    await conn.query(`INSERT IGNORE INTO system_controls (control_key, control_value) VALUES ('recovery_paused', 'false')`)
  },
}
