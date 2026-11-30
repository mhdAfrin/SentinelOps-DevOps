const path = require('node:path')
const fs = require('node:fs/promises')
const { pool } = require('../config/database')

async function ensureMigrationsTable(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version VARCHAR(64) PRIMARY KEY,
      description VARCHAR(255) NOT NULL,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `)
}

async function columnExists(conn, table, column) {
  const [rows] = await conn.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [table, column],
  )
  return rows.length > 0
}

async function indexExists(conn, table, indexName) {
  const [rows] = await conn.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [table, indexName],
  )
  return rows.length > 0
}

async function fkExists(conn, table, constraintName) {
  const [rows] = await conn.query(
    `SELECT 1 FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY' LIMIT 1`,
    [table, constraintName],
  )
  return rows.length > 0
}

async function addColumnIfMissing(conn, table, column, definition) {
  if (!(await columnExists(conn, table, column))) {
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`)
  }
}

async function addIndexIfMissing(conn, table, indexName, columnsSql) {
  if (!(await indexExists(conn, table, indexName))) {
    await conn.query(`ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` (${columnsSql})`)
  }
}

async function addUniqueIfMissing(conn, table, indexName, columnsSql) {
  if (!(await indexExists(conn, table, indexName))) {
    await conn.query(`ALTER TABLE \`${table}\` ADD UNIQUE INDEX \`${indexName}\` (${columnsSql})`)
  }
}

async function addForeignKeyIfMissing(conn, table, constraintName, fkSql) {
  if (!(await fkExists(conn, table, constraintName))) {
    await conn.query(`ALTER TABLE \`${table}\` ADD CONSTRAINT \`${constraintName}\` ${fkSql}`)
  }
}

const helpers = {
  addColumnIfMissing,
  addIndexIfMissing,
  addUniqueIfMissing,
  addForeignKeyIfMissing,
}

async function runMigrations(dbPool = pool) {
  const migrationsDir = path.join(__dirname, '../db/migrations')
  const files = (await fs.readdir(migrationsDir)).filter(f => f.endsWith('.js')).sort()

  const conn = await dbPool.getConnection()
  try {
    await ensureMigrationsTable(conn)
    const [appliedRows] = await conn.query('SELECT version FROM schema_migrations')
    const applied = new Set(appliedRows.map(r => r.version))

    for (const file of files) {
      const migration = require(path.join(migrationsDir, file))
      if (applied.has(migration.version)) continue

      await migration.up(conn, helpers)
      await conn.query(
        'INSERT INTO schema_migrations (version, description) VALUES (?, ?)',
        [migration.version, migration.description || file],
      )
    }
  } finally {
    conn.release()
  }
}

module.exports = { runMigrations, helpers }
