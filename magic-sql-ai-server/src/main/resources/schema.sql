-- 数据源配置表
CREATE TABLE IF NOT EXISTS data_source (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL COMMENT '连接名称',
    db_type VARCHAR(64) NOT NULL COMMENT '数据库类型 displayName',
    host VARCHAR(200) COMMENT '主机地址',
    port INT COMMENT '端口',
    database_name VARCHAR(100) COMMENT '数据库名',
    environment VARCHAR(20) COMMENT '环境标识: DEV/TEST/SIT/UAT/STAGING/PROD',
    username VARCHAR(100) COMMENT '用户名',
    password VARCHAR(200) COMMENT '密码',
    url VARCHAR(500) COMMENT 'JDBC URL',
    driver_class VARCHAR(200) COMMENT '驱动类名',
    driver_key VARCHAR(100) COMMENT '驱动中心绑定的驱动标识',
    properties TEXT COMMENT '扩展属性(JSON)',
    ssh_enabled TINYINT DEFAULT 0 COMMENT 'SSH隧道开关',
    ssh_host VARCHAR(200) COMMENT 'SSH主机',
    ssh_port INT DEFAULT 22 COMMENT 'SSH端口',
    ssh_username VARCHAR(100) COMMENT 'SSH用户名',
    ssh_password VARCHAR(200) COMMENT 'SSH密码(加密)',
    ssh_private_key TEXT COMMENT 'SSH私钥内容',
    ssh_passphrase VARCHAR(200) COMMENT '私钥口令(加密)',
    ssh_profile_id BIGINT COMMENT '引用的SSH配置(ssh_profile.id)，优先于内联SSH字段',
    folder_path VARCHAR(500) COMMENT '文件夹路径，如 生产/MySQL/Primary',
    deleted TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 兼容旧库：扩容类型 displayName 并逐步补充新增列
ALTER TABLE data_source ALTER COLUMN db_type VARCHAR(64);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS environment VARCHAR(20);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_enabled TINYINT DEFAULT 0;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_host VARCHAR(200);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_port INT DEFAULT 22;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_username VARCHAR(100);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_password VARCHAR(200);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_private_key TEXT;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_passphrase VARCHAR(200);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS folder_path VARCHAR(500);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS driver_key VARCHAR(100);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS deleted TINYINT DEFAULT 0;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS ssh_profile_id BIGINT;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_enabled TINYINT DEFAULT 0;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_host VARCHAR(200);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_port INT;
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_username VARCHAR(100);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_password VARCHAR(200);
ALTER TABLE data_source ADD COLUMN IF NOT EXISTS http_proxy_type VARCHAR(20) DEFAULT 'HTTP';
CREATE INDEX IF NOT EXISTS idx_data_source_ssh_profile ON data_source(ssh_profile_id);

-- SSH 连接配置（可复用的隧道配置，供数据源引用）
CREATE TABLE IF NOT EXISTS ssh_profile (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL COMMENT '配置名称',
    host VARCHAR(200) NOT NULL COMMENT 'SSH主机',
    port INT DEFAULT 22 COMMENT 'SSH端口',
    username VARCHAR(100) COMMENT 'SSH用户名',
    auth_type VARCHAR(20) DEFAULT 'PASSWORD' COMMENT '认证方式: PASSWORD/PRIVATE_KEY',
    password VARCHAR(500) COMMENT 'SSH密码(加密)',
    private_key TEXT COMMENT 'SSH私钥内容(加密)',
    passphrase VARCHAR(500) COMMENT '私钥口令(加密)',
    timeout INT DEFAULT 10 COMMENT '连接超时(秒)',
    deleted TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- SQL执行历史表
CREATE TABLE IF NOT EXISTS sql_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    data_source_id BIGINT COMMENT '数据源ID',
    database_name VARCHAR(100) COMMENT '数据库名',
    sql_content TEXT NOT NULL COMMENT 'SQL内容',
    execution_time INT COMMENT '执行耗时(ms)',
    row_count INT COMMENT '返回行数',
    status TINYINT DEFAULT 1 COMMENT '状态: 0-失败 1-成功',
    error_message TEXT COMMENT '错误信息',
    deleted TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_sql_history_ds_time ON sql_history(data_source_id, create_time);

-- 工具使用记录
CREATE TABLE IF NOT EXISTS tool_usage_record (
    id                    BIGINT AUTO_INCREMENT PRIMARY KEY,
    tool_type             VARCHAR(50) NOT NULL COMMENT '工具类型: DATA_SYNC/DATA_COMPARE/DATA_TRANSFER/DATA_IMPORT/DATA_GENERATOR/BATCH_SQL/DDL_EXPORT/DATA_DICTIONARY/SCHEMA_COMPARE/BACKUP',
    data_source_id        BIGINT COMMENT '数据源ID',
    database_name         VARCHAR(200) COMMENT '数据库名',
    target_data_source_id BIGINT COMMENT '目标数据源ID(跨库工具)',
    target_database_name  VARCHAR(200) COMMENT '目标数据库名(跨库工具)',
    parameters            TEXT COMMENT '操作参数(JSON)',
    result_summary        TEXT COMMENT '结果摘要(JSON)',
    status                VARCHAR(20) DEFAULT 'success' COMMENT '状态: success/failed/running',
    duration              BIGINT COMMENT '耗时(ms)',
    error_message         TEXT COMMENT '错误信息',
    deleted               TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time           TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_tool_record_type_time ON tool_usage_record(tool_type, create_time);
CREATE INDEX IF NOT EXISTS idx_tool_record_ds_time ON tool_usage_record(data_source_id, create_time);

-- Data export background tasks
CREATE TABLE IF NOT EXISTS data_export_task (
    task_id VARCHAR(64) PRIMARY KEY,
    data_source_id BIGINT,
    database_name VARCHAR(200),
    schema_name VARCHAR(200),
    source_type VARCHAR(20),
    table_name VARCHAR(300),
    sql_preview TEXT,
    format VARCHAR(20),
    channel VARCHAR(20),
    status VARCHAR(20),
    file_name VARCHAR(500),
    file_path VARCHAR(1000),
    total_rows BIGINT DEFAULT 0,
    exported_rows BIGINT DEFAULT 0,
    file_size BIGINT DEFAULT 0,
    progress INT DEFAULT 0,
    message TEXT,
    deleted TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    finish_time TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_data_export_task_status_time ON data_export_task(status, create_time);
CREATE INDEX IF NOT EXISTS idx_data_export_task_ds_time ON data_export_task(data_source_id, create_time);

-- 数据同步配置
CREATE TABLE IF NOT EXISTS data_sync_profile (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL COMMENT '配置名称',
    source_datasource_id BIGINT NOT NULL,
    source_database VARCHAR(100),
    source_schema_name VARCHAR(100),
    target_datasource_id BIGINT NOT NULL,
    target_database VARCHAR(100),
    target_schema_name VARCHAR(100),
    table_names TEXT COMMENT '表名列表(JSON)',
    options TEXT COMMENT '扩展选项(JSON)',
    deleted TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE data_sync_profile ADD COLUMN IF NOT EXISTS source_schema_name VARCHAR(100);
ALTER TABLE data_sync_profile ADD COLUMN IF NOT EXISTS target_schema_name VARCHAR(100);

-- 数据传输配置
CREATE TABLE IF NOT EXISTS data_transfer_profile (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL COMMENT '配置名称',
    source_datasource_id BIGINT NOT NULL,
    source_database VARCHAR(100),
    source_schema_name VARCHAR(100),
    target_datasource_id BIGINT NOT NULL,
    target_database VARCHAR(100),
    target_schema_name VARCHAR(100),
    tables TEXT COMMENT '表映射配置(JSON)',
    transfer_structure TINYINT DEFAULT 1,
    transfer_data TINYINT DEFAULT 1,
    batch_size INT DEFAULT 1000,
    deleted TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE data_transfer_profile ADD COLUMN IF NOT EXISTS source_schema_name VARCHAR(100);
ALTER TABLE data_transfer_profile ADD COLUMN IF NOT EXISTS target_schema_name VARCHAR(100);

-- SQL代码片段
CREATE TABLE IF NOT EXISTS sql_snippet (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    title       VARCHAR(200) NOT NULL,
    content     TEXT NOT NULL,
    category    VARCHAR(100),
    tags        VARCHAR(500),
    data_source_id BIGINT,
    sort_order  INT DEFAULT 0,
    deleted     TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 用户设置表
CREATE TABLE IF NOT EXISTS user_settings (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    setting_key VARCHAR(50) NOT NULL COMMENT '设置键，如 global',
    setting_json TEXT NOT NULL COMMENT '设置内容(JSON)',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_settings_key ON user_settings(setting_key);

-- AI 供应商配置表
CREATE TABLE IF NOT EXISTS ai_provider_config (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    provider_key VARCHAR(50) NOT NULL COMMENT '供应商标识，如 openai/qwen/deepseek',
    provider_name VARCHAR(100) NOT NULL COMMENT '显示名称',
    provider_type VARCHAR(20) DEFAULT 'openai_compatible' COMMENT '类型: openai_compatible/anthropic/etc',
    base_url VARCHAR(500) NOT NULL COMMENT 'API Base URL',
    completions_path VARCHAR(200) DEFAULT '/v1/chat/completions' COMMENT 'completions 路径',
    model VARCHAR(100) NOT NULL COMMENT '默认模型名称',
    api_key VARCHAR(500) COMMENT 'API Key',
    temperature DOUBLE DEFAULT 0.2 COMMENT '采样温度',
    max_tokens INT DEFAULT 1000 COMMENT '最大输出Token',
    timeout_seconds INT DEFAULT 60 COMMENT '超时秒数',
    is_default TINYINT DEFAULT 0 COMMENT '是否为默认供应商',
    is_builtin TINYINT DEFAULT 0 COMMENT '是否内置预设',
    enabled TINYINT DEFAULT 1 COMMENT '是否启用',
    region VARCHAR(20) DEFAULT 'global' COMMENT '区域: global/domestic',
    sort_order INT DEFAULT 0 COMMENT '排序',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uk_provider_key (provider_key)
);

-- 备份记录
CREATE TABLE IF NOT EXISTS backup_record (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(200) NOT NULL,
    data_source_id BIGINT NOT NULL,
    database_name   VARCHAR(200),
    backup_type VARCHAR(20) DEFAULT 'full',
    include_data TINYINT DEFAULT 1,
    include_structure TINYINT DEFAULT 1,
    compressed  TINYINT DEFAULT 0,
    file_path   VARCHAR(500),
    file_size   BIGINT DEFAULT 0,
    table_count INT DEFAULT 0,
    row_count   BIGINT DEFAULT 0,
    status      VARCHAR(20) DEFAULT 'pending',
    error_msg   TEXT,
    deleted     TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- �����־
CREATE TABLE IF NOT EXISTS audit_log (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id     BIGINT DEFAULT 0 COMMENT '�û�ID��δ��¼Ϊ0��',
    username    VARCHAR(100) DEFAULT 'anonymous' COMMENT '�û���',
    operation   VARCHAR(50) NOT NULL COMMENT '��������: LOGIN/LOGOUT/QUERY/EXPORT/IMPORT/CREATE/UPDATE/DELETE/EXECUTE/ACTION',
    resource_type VARCHAR(50) COMMENT '��Դ����: DATASOURCE/DATABASE/TABLE/SQL/SETTING/TOOL/AI',
    resource_id VARCHAR(200) COMMENT '��Դ��ʶ',
    detail      TEXT COMMENT '�������飨JSON��',
    client_ip   VARCHAR(50) COMMENT '�ͻ���IP',
    user_agent  VARCHAR(500) COMMENT 'User-Agent',
    status      VARCHAR(20) DEFAULT 'SUCCESS' COMMENT '״̬: SUCCESS/FAILURE',
    error_msg   VARCHAR(1000) COMMENT '������Ϣ',
    duration_ms INT DEFAULT 0 COMMENT '��ʱ����',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, create_time);
CREATE INDEX IF NOT EXISTS idx_audit_op ON audit_log(operation, create_time);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_log(resource_type, resource_id);

-- Local tenant/workspace foundation
CREATE TABLE IF NOT EXISTS tenant (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    type        VARCHAR(20) DEFAULT 'local',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tenant_type ON tenant(type);

-- User foundation for local auth and future multi-tenant editions
CREATE TABLE IF NOT EXISTS sys_user (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id   BIGINT,
    username    VARCHAR(100) NOT NULL UNIQUE,
    password    VARCHAR(500) COMMENT 'Password hash',
    nickname    VARCHAR(100),
    email       VARCHAR(200),
    avatar      VARCHAR(500),
    role        VARCHAR(20) DEFAULT 'USER' COMMENT 'OWNER/ADMIN/USER/GUEST',
    status      TINYINT DEFAULT 1,
    last_login_time TIMESTAMP,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_sys_user_tenant ON sys_user(tenant_id);

/*


-- 用户体系（多用户协同基础）
CREATE TABLE IF NOT EXISTS sys_user (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    tenant_id   BIGINT,
    username    VARCHAR(100) NOT NULL UNIQUE,
    password    VARCHAR(200) NOT NULL COMMENT 'BCrypt加密',
    nickname    VARCHAR(100),
    email       VARCHAR(200),
    avatar      VARCHAR(500),
    role        VARCHAR(20) DEFAULT 'USER' COMMENT 'ADMIN/USER/GUEST',
    status      TINYINT DEFAULT 1 COMMENT '0禁用 1启用',
    last_login_time TIMESTAMP,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 插件市场
*/
CREATE TABLE IF NOT EXISTS plugin (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    plugin_key  VARCHAR(100) NOT NULL UNIQUE,
    name        VARCHAR(200) NOT NULL,
    version     VARCHAR(50) NOT NULL,
    description TEXT,
    author      VARCHAR(100),
    category    VARCHAR(50) COMMENT 'DRIVER/TOOL/THEME/EXTENSION',
    entry_class VARCHAR(300) COMMENT '入口类全限定名',
    jar_path    VARCHAR(500) COMMENT '插件JAR路径',
    status      VARCHAR(20) DEFAULT 'PENDING' COMMENT 'PENDING/ENABLED/DISABLED/ERROR',
    installed_by BIGINT DEFAULT 0,
    install_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_plugin_category ON plugin(category);
CREATE INDEX IF NOT EXISTS idx_plugin_status ON plugin(status);

-- 驱动中心：驱动描述
CREATE TABLE IF NOT EXISTS driver_descriptor (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    driver_key VARCHAR(100) NOT NULL COMMENT '驱动唯一标识，如 mysql/postgresql',
    name VARCHAR(100) NOT NULL COMMENT '驱动名称',
    description TEXT COMMENT '驱动说明',
    category VARCHAR(30) DEFAULT 'sql' COMMENT 'sql/analytic/embedded/timeseries/nosql/graph',
    driver_class VARCHAR(300) COMMENT 'JDBC Driver 类名',
    sample_url VARCHAR(800) COMMENT 'JDBC URL 模板',
    default_port INT COMMENT '默认端口',
    default_database VARCHAR(100) COMMENT '默认数据库',
    default_user VARCHAR(100) COMMENT '默认用户',
    web_url VARCHAR(500) COMMENT '官网',
    icon VARCHAR(100) COMMENT '图标标识',
    embedded TINYINT DEFAULT 0 COMMENT '是否嵌入式驱动',
    promoted TINYINT DEFAULT 0 COMMENT '是否推荐',
    custom TINYINT DEFAULT 0 COMMENT '是否自定义',
    connection_properties TEXT COMMENT '默认连接属性 JSON',
    provider_id VARCHAR(50) DEFAULT 'generic' COMMENT '驱动提供者类型',
    anonymous_access TINYINT DEFAULT 0,
    allows_empty_password TINYINT DEFAULT 0,
    propagate_driver_properties TINYINT DEFAULT 0,
    thread_safe TINYINT DEFAULT 1,
    instantiable TINYINT DEFAULT 1,
    disabled TINYINT DEFAULT 0 COMMENT '软删除/禁用',
    driver_parameters TEXT COMMENT '高级参数 JSON',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uk_driver_descriptor_key ON driver_descriptor(driver_key);
CREATE INDEX IF NOT EXISTS idx_driver_descriptor_disabled ON driver_descriptor(disabled);
CREATE INDEX IF NOT EXISTS idx_driver_descriptor_category ON driver_descriptor(category);

-- 驱动中心：驱动库
CREATE TABLE IF NOT EXISTS driver_library (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    driver_id BIGINT NOT NULL COMMENT 'driver_descriptor.id',
    name VARCHAR(200) NOT NULL COMMENT '库名称',
    type VARCHAR(20) DEFAULT 'maven' COMMENT 'maven/jar',
    version VARCHAR(100) COMMENT '版本',
    size VARCHAR(50) COMMENT '大小展示值',
    status VARCHAR(20) DEFAULT 'missing' COMMENT 'installed/missing/downloading',
    path VARCHAR(800) COMMENT '本地文件路径',
    maven_coords VARCHAR(300) COMMENT 'Maven 坐标',
    files TEXT COMMENT '文件明细 JSON',
    sort_order INT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_driver_library_driver ON driver_library(driver_id);

-- 驱动中心：持久化下载任务
CREATE TABLE IF NOT EXISTS driver_download_task (
    task_id VARCHAR(64) PRIMARY KEY,
    driver_key VARCHAR(200) NOT NULL,
    driver_name VARCHAR(300),
    library_id BIGINT,
    library_index INT,
    library_name VARCHAR(500),
    status VARCHAR(32) NOT NULL,
    current_step VARCHAR(32),
    progress INT,
    completed_units BIGINT DEFAULT 0,
    total_units BIGINT,
    message TEXT,
    error_message TEXT,
    result_reference VARCHAR(500),
    registry_revision INT,
    root_coordinates VARCHAR(300),
    artifact_set_id VARCHAR(200),
    install_key VARCHAR(64),
    artifact_fingerprint VARCHAR(64),
    active_install_key VARCHAR(64),
    source_attempt_history TEXT,
    actual_source VARCHAR(1000),
    verification_status VARCHAR(32),
    expected_sha256 TEXT,
    actual_sha256 TEXT,
    failure_code VARCHAR(64),
    speed_bytes_per_second BIGINT,
    recoverable TINYINT DEFAULT 0,
    retry_of_task_id VARCHAR(64),
    cancelable TINYINT DEFAULT 1,
    cancel_requested TINYINT DEFAULT 0,
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    start_time TIMESTAMP,
    finish_time TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
-- Existing user databases may already have the legacy task table. CREATE TABLE IF NOT EXISTS
-- does not add columns, so keep this replayable migration before creating indexes on new fields.
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS registry_revision INT;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS root_coordinates VARCHAR(300);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS artifact_set_id VARCHAR(200);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS install_key VARCHAR(64);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS artifact_fingerprint VARCHAR(64);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS active_install_key VARCHAR(64);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS source_attempt_history TEXT;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS actual_source VARCHAR(1000);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS verification_status VARCHAR(32);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS expected_sha256 TEXT;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS actual_sha256 TEXT;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS failure_code VARCHAR(64);
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS speed_bytes_per_second BIGINT;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS recoverable TINYINT DEFAULT 0;
ALTER TABLE driver_download_task ADD COLUMN IF NOT EXISTS retry_of_task_id VARCHAR(64);
CREATE INDEX IF NOT EXISTS idx_driver_download_task_target ON driver_download_task(driver_key, library_id);
CREATE INDEX IF NOT EXISTS idx_driver_download_task_status ON driver_download_task(status);
CREATE UNIQUE INDEX IF NOT EXISTS uk_driver_download_task_active_install ON driver_download_task(active_install_key);

-- 已保存的查询
CREATE TABLE IF NOT EXISTS saved_query (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(200) NOT NULL COMMENT '查询名称',
    sql_content TEXT NOT NULL COMMENT 'SQL内容',
    data_source_id BIGINT COMMENT '关联数据源ID',
    database_name VARCHAR(100) COMMENT '数据库名',
    schema_name VARCHAR(100) COMMENT 'Schema名',
    deleted TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_saved_query_ds ON saved_query(data_source_id, database_name);


-- AI 对话历史记录
CREATE TABLE IF NOT EXISTS ai_chat_history (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id         BIGINT DEFAULT 0 COMMENT '用户ID，未登录为0',
    session_id      VARCHAR(64) COMMENT '会话ID，用于关联同一轮对话',
    scene           VARCHAR(50) NOT NULL COMMENT '场景: ai-chat/result-question/sql-generate/sql-fix/sql-optimize/sql-explain/sql-rewrite/index-suggest/data-generator',
    question        TEXT COMMENT '用户问题/输入',
    answer          MEDIUMTEXT COMMENT 'AI回答内容',
    context_snapshot TEXT COMMENT '上下文快照JSON（SQL、表结构、样例数据等）',
    model_provider  VARCHAR(50) COMMENT '使用的模型提供商',
    token_usage     VARCHAR(200) COMMENT 'Token用量JSON {promptTokens, completionTokens, totalTokens}',
    status          VARCHAR(20) DEFAULT 'SUCCESS' COMMENT '状态: SUCCESS/ERROR/TIMEOUT',
    error_msg       VARCHAR(1000) COMMENT '错误信息',
    duration_ms     INT DEFAULT 0 COMMENT '耗时毫秒',
    client_ip       VARCHAR(50) COMMENT '客户端IP',
    create_time     TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_ai_chat_user ON ai_chat_history(user_id, create_time);
CREATE INDEX IF NOT EXISTS idx_ai_chat_scene ON ai_chat_history(scene, create_time);
CREATE INDEX IF NOT EXISTS idx_ai_chat_session ON ai_chat_history(session_id);

-- BI 仪表盘（TASK-040）：看板本体只存布局与部件定义，结果数据每次按 SQL 重跑
CREATE TABLE IF NOT EXISTS bi_dashboard (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(200) NOT NULL COMMENT '看板名称',
    description VARCHAR(1000) COMMENT '看板描述',
    layout      MEDIUMTEXT COMMENT '部件与布局JSON数组 [{i,x,y,w,h,title,sql,dataSourceId,databaseName,schemaName,dbType,chartMode}]',
    deleted     TINYINT DEFAULT 0 COMMENT '逻辑删除',
    create_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    update_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_bi_dashboard_update ON bi_dashboard(update_time);
