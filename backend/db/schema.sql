-- This module's own tables. No migrations, ever - this file is the single
-- source of truth for this module's schema, edited directly. Every table is
-- prefixed with module.manifest.json's tablePrefix ("ccp4i2_").

-- One CCP4i2 project per (MFF project, user). CCP4i2 React is single-user, so
-- each person has their own CCP4i2 (own database, own folders) and their own
-- CCP4i2 project for each MFF project they use it in.
CREATE TABLE IF NOT EXISTS ccp4i2_projects (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  mff_project_id BIGINT NOT NULL,
  ccp4i2_project_id BIGINT NOT NULL,
  ccp4i2_uuid VARCHAR(64) NULL,
  name VARCHAR(255) NOT NULL,
  directory VARCHAR(1024) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  opened_at TIMESTAMP NULL,
  UNIQUE KEY uq_user_project (user_id, mff_project_id),
  KEY idx_mff_project (mff_project_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Servers this backend started, so that after a backend restart (when their
-- tokens are lost) they can be stopped through the helper.
CREATE TABLE IF NOT EXISTS ccp4i2_servers (
  user_id BIGINT PRIMARY KEY,
  username VARCHAR(255) NOT NULL,
  version VARCHAR(64) NULL,
  started_at TIMESTAMP NULL,
  last_used_at TIMESTAMP NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Facility settings set on the Settings tab (page `admin`).
CREATE TABLE IF NOT EXISTS ccp4i2_settings (
  name VARCHAR(64) PRIMARY KEY,
  value VARCHAR(1024) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
