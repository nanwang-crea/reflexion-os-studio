import type { DatabaseSync } from 'node:sqlite'
import { migrateDeveloper } from './developer.js'

export function migrateEndpointAndMedia(
  db: DatabaseSync,
  version: number,
): void {
  const tableColumns = (
    table: 'provider_profiles' | 'provider_models' | 'runs',
  ) => db.prepare(`PRAGMA table_info(${table})`).all()
  if (version < 54) migrateDeveloper(db)
  if (
    version < 55 &&
    !tableColumns('provider_profiles').some(
      (column) => column.name === 'endpoint_mode',
    )
  )
    db.exec(
      "ALTER TABLE provider_profiles ADD COLUMN endpoint_mode TEXT NOT NULL DEFAULT 'base'",
    )
  if (
    version < 56 &&
    !tableColumns('runs').some((column) => column.name === 'media_options_json')
  )
    db.exec('ALTER TABLE runs ADD COLUMN media_options_json TEXT')
  if (version < 57) {
    if (
      !tableColumns('provider_models').some(
        (column) => column.name === 'routing_json',
      )
    )
      db.exec('ALTER TABLE provider_models ADD COLUMN routing_json TEXT')
    if (
      !tableColumns('runs').some((column) => column.name === 'media_job_json')
    )
      db.exec('ALTER TABLE runs ADD COLUMN media_job_json TEXT')
  }
}
