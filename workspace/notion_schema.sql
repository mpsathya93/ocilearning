-- Personal workspace, v1. MySQL 8.4 / InnoDB. Run once in a fresh database.
-- mysql -u root -p < notion_schema.sql
-- Set UTC on each application connection. Use a separate application account.
CREATE DATABASE notion_app CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE notion_app;
SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Accounts and membership. Store a password hash or use an external identity.
CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(254) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255),
  disabled_at DATETIME(6),
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
) ENGINE=InnoDB;

CREATE TABLE workspaces (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  created_by BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Create an owner membership in the same transaction as the workspace.
-- Preserve revoked rows for attribution. Check revoked_at before granting access.
CREATE TABLE workspace_members (
  workspace_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  member_role ENUM('owner','admin','member','guest') NOT NULL,
  joined_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  revoked_at DATETIME(6),
  PRIMARY KEY (workspace_id,user_id),
  KEY by_user (user_id,revoked_at),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- 2. Documents. NULL parent means root. Use gaps of 1024 and order by sort_key,id.
-- Serialize moves and reject cycles in the service. Hide descendants of trashed pages.
CREATE TABLE pages (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workspace_id BIGINT UNSIGNED NOT NULL,
  parent_id BIGINT UNSIGNED,
  created_by BIGINT UNSIGNED NOT NULL,
  title VARCHAR(500) NOT NULL DEFAULT 'Untitled',
  icon VARCHAR(128),
  visibility ENUM('private','workspace','inherit') NOT NULL DEFAULT 'private',
  sort_key BIGINT NOT NULL DEFAULT 1024,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at DATETIME(6),
  UNIQUE KEY page_scope (workspace_id,id),
  KEY children (workspace_id,parent_id,deleted_at,sort_key,id),
  KEY trash (workspace_id,deleted_at),
  FULLTEXT KEY title_search (title),
  FOREIGN KEY (workspace_id,created_by) REFERENCES workspace_members(workspace_id,user_id),
  FOREIGN KEY (workspace_id,parent_id) REFERENCES pages(workspace_id,id)
) ENGINE=InnoDB;

-- content holds rich text spans and editor attributes, never nested children.
-- Maintain plain_text alongside content for full-text search.
CREATE TABLE blocks (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  page_id BIGINT UNSIGNED NOT NULL,
  parent_block_id BIGINT UNSIGNED,
  block_type VARCHAR(48) NOT NULL,
  sort_key BIGINT NOT NULL DEFAULT 1024,
  content JSON NOT NULL,
  plain_text MEDIUMTEXT,
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  deleted_at DATETIME(6),
  UNIQUE KEY block_scope (page_id,id),
  KEY siblings (page_id,parent_block_id,deleted_at,sort_key,id),
  FULLTEXT KEY body_search (plain_text),
  FOREIGN KEY (page_id) REFERENCES pages(id),
  FOREIGN KEY (page_id,parent_block_id) REFERENCES blocks(page_id,id)
) ENGINE=InnoDB;

-- Capture title, metadata and the complete block tree in each snapshot.
CREATE TABLE page_versions (
  workspace_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  saved_by BIGINT UNSIGNED NOT NULL,
  snapshot JSON NOT NULL,
  saved_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (page_id,revision),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,saved_by) REFERENCES workspace_members(workspace_id,user_id)
) ENGINE=InnoDB;

-- 3. Sharing and collaboration. Permissions are enforced by the application.
CREATE TABLE page_permissions (
  workspace_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  access_level ENUM('view','comment','edit','manage') NOT NULL,
  PRIMARY KEY (page_id,user_id),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,user_id) REFERENCES workspace_members(workspace_id,user_id)
) ENGINE=InnoDB;

CREATE TABLE favorites (
  workspace_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  sort_key BIGINT NOT NULL DEFAULT 1024,
  PRIMARY KEY (user_id,page_id),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,user_id) REFERENCES workspace_members(workspace_id,user_id)
) ENGINE=InnoDB;

CREATE TABLE page_comments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workspace_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  block_id BIGINT UNSIGNED,
  reply_to BIGINT UNSIGNED,
  author_id BIGINT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  resolved_at DATETIME(6),
  deleted_at DATETIME(6),
  UNIQUE KEY comment_scope (page_id,id),
  KEY discussion (page_id,created_at),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,author_id) REFERENCES workspace_members(workspace_id,user_id),
  FOREIGN KEY (page_id,block_id) REFERENCES blocks(page_id,id),
  FOREIGN KEY (page_id,reply_to) REFERENCES page_comments(page_id,id)
) ENGINE=InnoDB;

-- Private object storage. Authorize downloads against the page.
CREATE TABLE attachments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workspace_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  block_id BIGINT UNSIGNED,
  uploaded_by BIGINT UNSIGNED NOT NULL,
  object_key VARBINARY(1024) NOT NULL UNIQUE,
  filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(150) NOT NULL,
  size_bytes BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (page_id,block_id) REFERENCES blocks(page_id,id),
  FOREIGN KEY (workspace_id,uploaded_by) REFERENCES workspace_members(workspace_id,user_id)
) ENGINE=InnoDB;

CREATE TABLE page_links (
  workspace_id BIGINT UNSIGNED NOT NULL,
  source_id BIGINT UNSIGNED NOT NULL,
  target_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (source_id,target_id),
  KEY backlinks (workspace_id,target_id,source_id),
  FOREIGN KEY (workspace_id,source_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,target_id) REFERENCES pages(workspace_id,id)
) ENGINE=InnoDB;

CREATE TABLE tags (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workspace_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(100) NOT NULL,
  UNIQUE KEY tag_scope (workspace_id,id),
  UNIQUE KEY tag_name (workspace_id,name),
  FOREIGN KEY (workspace_id) REFERENCES workspaces(id)
) ENGINE=InnoDB;

CREATE TABLE page_tags (
  workspace_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  tag_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (page_id,tag_id),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id),
  FOREIGN KEY (workspace_id,tag_id) REFERENCES tags(workspace_id,id)
) ENGINE=InnoDB;

-- 4. User-defined databases. A collection lives on a page. Every row is itself
-- a page, with pages.title as the built-in title column. Do not ALTER TABLE
-- when a user adds a property. Store a definition and sparse typed values.
CREATE TABLE collections (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  workspace_id BIGINT UNSIGNED NOT NULL,
  host_page_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(200) NOT NULL,
  UNIQUE KEY collection_scope (workspace_id,id),
  FOREIGN KEY (workspace_id,host_page_id) REFERENCES pages(workspace_id,id)
) ENGINE=InnoDB;

CREATE TABLE collection_rows (
  workspace_id BIGINT UNSIGNED NOT NULL,
  collection_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  sort_key BIGINT NOT NULL DEFAULT 1024,
  PRIMARY KEY (collection_id,page_id),
  UNIQUE KEY one_collection (page_id),
  KEY row_order (collection_id,sort_key,page_id),
  FOREIGN KEY (workspace_id,collection_id) REFERENCES collections(workspace_id,id),
  FOREIGN KEY (workspace_id,page_id) REFERENCES pages(workspace_id,id)
) ENGINE=InnoDB;

-- For select properties store stable option IDs and labels in settings.
CREATE TABLE collection_properties (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  collection_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  property_type ENUM('text','number','date','checkbox','select','multi_select','url') NOT NULL,
  settings JSON,
  sort_key BIGINT NOT NULL DEFAULT 1024,
  UNIQUE KEY property_scope (collection_id,id),
  UNIQUE KEY property_name (collection_id,name),
  FOREIGN KEY (collection_id) REFERENCES collections(id)
) ENGINE=InnoDB;

-- Missing cell = no row. Validate property type and allowed option IDs in the service.
-- text_value holds text, URL or select ID. json_value holds multi-select IDs.
CREATE TABLE property_values (
  collection_id BIGINT UNSIGNED NOT NULL,
  page_id BIGINT UNSIGNED NOT NULL,
  property_id BIGINT UNSIGNED NOT NULL,
  text_value TEXT,
  number_value DECIMAL(30,8),
  date_value DATETIME(6),
  bool_value TINYINT UNSIGNED,
  json_value JSON,
  PRIMARY KEY (collection_id,page_id,property_id),
  KEY by_date (collection_id,property_id,date_value),
  KEY by_number (collection_id,property_id,number_value),
  KEY by_option (collection_id,property_id,text_value(100)),
  CHECK (bool_value IN (0,1)),
  CHECK ((text_value IS NOT NULL) + (number_value IS NOT NULL) +
         (date_value IS NOT NULL) + (bool_value IS NOT NULL) +
         (json_value IS NOT NULL) = 1),
  FOREIGN KEY (collection_id,page_id) REFERENCES collection_rows(collection_id,page_id),
  FOREIGN KEY (collection_id,property_id) REFERENCES collection_properties(collection_id,id)
) ENGINE=InnoDB;

-- Store property IDs, filter rules, sorts and visible columns. Never execute raw SQL from config.
CREATE TABLE collection_views (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  collection_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  view_type ENUM('table','board','calendar','list','gallery') NOT NULL,
  config JSON NOT NULL,
  sort_key BIGINT NOT NULL DEFAULT 1024,
  FOREIGN KEY (collection_id) REFERENCES collections(id)
) ENGINE=InnoDB;

-- Autosave protocol, after checking edit permission and starting a transaction:
-- UPDATE pages SET revision=revision+1
-- WHERE workspace_id=? AND id=? AND revision=? AND deleted_at IS NULL;
-- Require exactly one affected row or roll back and report a conflict.
-- Write block changes and a page_versions snapshot, then commit together.
-- Hard deletes are deliberately restricted. Soft-delete first, purge dependent
-- rows and children before parents, and clean up stored files separately.
