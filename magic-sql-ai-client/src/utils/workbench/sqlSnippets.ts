/**
 * SQL 片段库 — 按方言归属分档。
 *
 * 第 0 档 `dialects: 'all'`：跨方言通用（SQL-92 子集），所有 SQL 数据源都给。
 * 第 1 档 `dialects: ['mysql', ...]`：方言专属，只在归属方言下出现。
 *
 * body 用 Monaco 的 TextMate 片段语法：
 *   `${1:默认值}` 按 Tab 跳转的占位符（默认选中，直接打字即覆盖）
 *   `${1|a,b|}`   下拉选项占位符（表名会在运行时注入）
 *   `$0`          全部跳完后光标落点
 *   同号占位符多处出现会联动编辑
 * 字面量的 `$` 必须写成 `\\$`，否则被当占位符吃掉。
 */

import * as monaco from 'monaco-editor'
import { getDbObjectCapabilities } from '../dbObjectCapabilities'
import { normalizeDbTypeName } from '../dbTypeGuards'
import { resolveSqlDialect, type SqlDialectId } from './sqlDialect'

export interface SqlSnippetDef {
  key: string
  /** 候选列表里的显示文本，同时是默认的匹配文本。 */
  label: string
  /** 覆盖匹配文本。多词片段要显式给，否则 Monaco 只拿光标处的单词去匹配。 */
  filterText?: string
  detail: string
  documentation?: string
  body: string
  dialects: SqlDialectId[] | 'all'
  /**
   * 从归属方言里剔除个别 dbType。Doris / StarRocks 语法属 mysql 家族，
   * 但没有触发器和存储过程，`SHOW TRIGGERS` 这类给了就是错的。
   */
  excludeDbTypes?: string[]
}

/** 表名占位符的约定写法，运行时会被替换成真实表名的选项列表。 */
const TABLE_PLACEHOLDER = /\$\{(\d+):table\}/g

const GENERIC_SNIPPETS: SqlSnippetDef[] = [
  {
    key: 'select-from',
    label: 'SELECT ... FROM ...',
    filterText: 'SELECT FROM',
    detail: '查询骨架',
    body: 'SELECT\n\t${1:*}\nFROM\n\t${2:table}$0',
    dialects: 'all',
  },
  {
    key: 'select-where',
    label: 'SELECT ... FROM ... WHERE ...',
    filterText: 'SELECT FROM WHERE',
    detail: '带条件查询骨架',
    body: 'SELECT\n\t${1:*}\nFROM\n\t${2:table}\nWHERE\n\t${3:condition}$0',
    dialects: 'all',
  },
  {
    key: 'select-join',
    label: 'SELECT ... JOIN ...',
    filterText: 'SELECT JOIN',
    detail: '内连接查询骨架',
    body: 'SELECT\n\t${1:*}\nFROM\n\t${2:table} ${3:a}\nJOIN\n\t${4:other} ${5:b} ON ${5:b}.${6:id} = ${3:a}.${7:ref_id}\nWHERE\n\t${8:condition}$0',
    dialects: 'all',
  },
  {
    key: 'left-join',
    label: 'LEFT JOIN ... ON ...',
    filterText: 'LEFT JOIN ON',
    detail: '左连接子句',
    body: 'LEFT JOIN ${1:table} ${2:t} ON ${2:t}.${3:id} = ${4:ref}$0',
    dialects: 'all',
  },
  {
    key: 'group-having',
    label: 'GROUP BY ... HAVING ...',
    filterText: 'GROUP BY HAVING',
    detail: '分组聚合骨架',
    body: 'GROUP BY\n\t${1:column}\nHAVING\n\t${2:COUNT(*)} > ${3:1}$0',
    dialects: 'all',
  },
  {
    key: 'count-group',
    label: 'SELECT COUNT(*) GROUP BY ...',
    filterText: 'SELECT COUNT GROUP BY',
    detail: '分组计数',
    body: 'SELECT\n\t${1:column},\n\tCOUNT(*) AS ${2:cnt}\nFROM\n\t${3:table}\nGROUP BY\n\t${1:column}\nORDER BY\n\t${2:cnt} DESC$0',
    dialects: 'all',
  },
  {
    key: 'insert-values',
    label: 'INSERT INTO ... VALUES ...',
    filterText: 'INSERT INTO VALUES',
    detail: '插入骨架',
    body: 'INSERT INTO ${1:table} (${2:col1}, ${3:col2})\nVALUES (${4:val1}, ${5:val2})$0',
    dialects: 'all',
  },
  {
    key: 'insert-select',
    label: 'INSERT INTO ... SELECT ...',
    filterText: 'INSERT INTO SELECT',
    detail: '从查询结果插入',
    body: 'INSERT INTO ${1:target} (${2:col1}, ${3:col2})\nSELECT\n\t${4:col1},\n\t${5:col2}\nFROM\n\t${6:source}\nWHERE\n\t${7:condition}$0',
    dialects: 'all',
  },
  {
    key: 'update-set',
    label: 'UPDATE ... SET ... WHERE ...',
    filterText: 'UPDATE SET WHERE',
    detail: '更新骨架（含 WHERE 保护）',
    body: 'UPDATE ${1:table}\nSET\n\t${2:column} = ${3:value}\nWHERE\n\t${4:condition}$0',
    dialects: 'all',
  },
  {
    key: 'delete-where',
    label: 'DELETE FROM ... WHERE ...',
    filterText: 'DELETE FROM WHERE',
    detail: '删除骨架（含 WHERE 保护）',
    body: 'DELETE FROM ${1:table}\nWHERE\n\t${2:condition}$0',
    dialects: 'all',
  },
  {
    key: 'case-when',
    label: 'CASE WHEN ... THEN ... END',
    filterText: 'CASE WHEN THEN ELSE END',
    detail: '条件表达式',
    body: 'CASE\n\tWHEN ${1:condition} THEN ${2:result}\n\tELSE ${3:other}\nEND AS ${4:alias}$0',
    dialects: 'all',
  },
  {
    key: 'with-cte',
    label: 'WITH ... AS ( ... )',
    filterText: 'WITH AS CTE',
    detail: '公共表表达式',
    body: 'WITH ${1:cte} AS (\n\tSELECT\n\t\t${2:*}\n\tFROM\n\t\t${3:table}\n)\nSELECT\n\t${4:*}\nFROM\n\t${1:cte}$0',
    dialects: 'all',
  },
  {
    key: 'union-all',
    label: 'UNION ALL',
    detail: '结果集合并',
    body: 'SELECT\n\t${1:*}\nFROM\n\t${2:table_a}\nUNION ALL\nSELECT\n\t${1:*}\nFROM\n\t${3:table_b}$0',
    dialects: 'all',
  },
  {
    key: 'window-over',
    label: 'ROW_NUMBER() OVER (PARTITION BY ...)',
    filterText: 'ROW_NUMBER OVER PARTITION BY window',
    detail: '窗口函数',
    body: 'ROW_NUMBER() OVER (PARTITION BY ${1:group_col} ORDER BY ${2:sort_col} DESC) AS ${3:rn}$0',
    dialects: 'all',
  },
  {
    key: 'subquery-in',
    label: 'WHERE ... IN (SELECT ...)',
    filterText: 'WHERE IN SELECT subquery',
    detail: '子查询条件',
    body: 'WHERE ${1:column} IN (\n\tSELECT ${2:column}\n\tFROM ${3:table}\n\tWHERE ${4:condition}\n)$0',
    dialects: 'all',
  },
  {
    key: 'exists',
    label: 'WHERE EXISTS (SELECT ...)',
    filterText: 'WHERE EXISTS SELECT',
    detail: '存在性子查询',
    body: 'WHERE EXISTS (\n\tSELECT 1\n\tFROM ${1:table} ${2:t}\n\tWHERE ${2:t}.${3:ref_id} = ${4:a.id}\n)$0',
    dialects: 'all',
  },
  {
    key: 'create-table',
    label: 'CREATE TABLE ...',
    filterText: 'CREATE TABLE',
    detail: '建表骨架',
    body: 'CREATE TABLE ${1:table_name} (\n\t${2:id} ${3:BIGINT} NOT NULL,\n\t${4:name} ${5:VARCHAR(100)},\n\tPRIMARY KEY (${2:id})\n)$0',
    dialects: 'all',
  },
  {
    key: 'create-index',
    label: 'CREATE INDEX ...',
    filterText: 'CREATE INDEX',
    detail: '建索引',
    body: 'CREATE INDEX ${1:idx_name} ON ${2:table} (${3:column})$0',
    dialects: 'all',
  },
  {
    key: 'create-view',
    label: 'CREATE VIEW ...',
    filterText: 'CREATE VIEW',
    detail: '建视图',
    body: 'CREATE VIEW ${1:view_name} AS\nSELECT\n\t${2:*}\nFROM\n\t${3:table}$0',
    dialects: 'all',
  },
  {
    key: 'alter-add-column',
    label: 'ALTER TABLE ... ADD COLUMN ...',
    filterText: 'ALTER TABLE ADD COLUMN',
    detail: '加列',
    body: 'ALTER TABLE ${1:table}\nADD COLUMN ${2:column} ${3:VARCHAR(100)}$0',
    dialects: 'all',
  },
]

const MYSQL_SNIPPETS: SqlSnippetDef[] = [
  { key: 'my-show-tables', label: 'SHOW TABLES', detail: 'MySQL · 列出表', body: 'SHOW TABLES$0', dialects: ['mysql'] },
  { key: 'my-show-databases', label: 'SHOW DATABASES', detail: 'MySQL · 列出库', body: 'SHOW DATABASES$0', dialects: ['mysql'] },
  {
    key: 'my-show-columns',
    label: 'SHOW COLUMNS FROM ...',
    filterText: 'SHOW COLUMNS FROM',
    detail: 'MySQL · 列出字段',
    body: 'SHOW COLUMNS FROM ${1:table}$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-show-create-table',
    label: 'SHOW CREATE TABLE ...',
    filterText: 'SHOW CREATE TABLE',
    detail: 'MySQL · 查看建表语句',
    body: 'SHOW CREATE TABLE ${1:table}$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-show-indexes',
    label: 'SHOW INDEXES FROM ...',
    filterText: 'SHOW INDEXES INDEX FROM',
    detail: 'MySQL · 列出索引',
    body: 'SHOW INDEXES FROM ${1:table}$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-show-triggers',
    label: 'SHOW TRIGGERS',
    detail: 'MySQL · 列出触发器',
    body: 'SHOW TRIGGERS$0',
    dialects: ['mysql'],
    // Doris / StarRocks / SelectDB 无触发器
    excludeDbTypes: ['DORIS', 'STARROCKS', 'SELECTDB'],
  },
  {
    key: 'my-show-procedure-status',
    label: 'SHOW PROCEDURE STATUS',
    filterText: 'SHOW PROCEDURE STATUS',
    detail: 'MySQL · 列出存储过程',
    body: "SHOW PROCEDURE STATUS WHERE Db = ${1:DATABASE()}$0",
    dialects: ['mysql'],
    // Doris / StarRocks / SelectDB 无存储过程
    excludeDbTypes: ['DORIS', 'STARROCKS', 'SELECTDB'],
  },
  {
    key: 'my-show-processlist',
    label: 'SHOW FULL PROCESSLIST',
    filterText: 'SHOW FULL PROCESSLIST',
    detail: 'MySQL · 当前连接与执行中的查询',
    body: 'SHOW FULL PROCESSLIST$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-upsert',
    label: 'INSERT ... ON DUPLICATE KEY UPDATE',
    filterText: 'INSERT ON DUPLICATE KEY UPDATE upsert',
    detail: 'MySQL · 插入或更新',
    body: 'INSERT INTO ${1:table} (${2:id}, ${3:name})\nVALUES (${4:1}, ${5:\'v\'})\nON DUPLICATE KEY UPDATE\n\t${3:name} = VALUES(${3:name})$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-limit-page',
    label: 'LIMIT offset, count',
    filterText: 'LIMIT OFFSET page',
    detail: 'MySQL · 分页',
    body: 'LIMIT ${1:0}, ${2:20}$0',
    dialects: ['mysql'],
  },
  {
    key: 'my-explain',
    label: 'EXPLAIN ANALYZE ...',
    filterText: 'EXPLAIN ANALYZE',
    detail: 'MySQL 8+ · 执行计划与实测耗时',
    body: 'EXPLAIN ANALYZE\n${1:SELECT 1}$0',
    dialects: ['mysql'],
    excludeDbTypes: ['DORIS', 'STARROCKS', 'SELECTDB'],
  },
  {
    key: 'my-table-size',
    label: '表体积 TOP 20（information_schema）',
    filterText: 'table size top information_schema',
    detail: 'MySQL · 运维配方',
    documentation: '按数据 + 索引占用排出最大的 20 张表。',
    body: "SELECT\n\tTABLE_NAME,\n\tROUND((DATA_LENGTH + INDEX_LENGTH) / 1024 / 1024, 2) AS size_mb,\n\tTABLE_ROWS\nFROM information_schema.TABLES\nWHERE TABLE_SCHEMA = ${1:DATABASE()}\nORDER BY DATA_LENGTH + INDEX_LENGTH DESC\nLIMIT 20$0",
    dialects: ['mysql'],
  },
]

const POSTGRESQL_SNIPPETS: SqlSnippetDef[] = [
  {
    key: 'pg-upsert',
    label: 'INSERT ... ON CONFLICT DO UPDATE',
    filterText: 'INSERT ON CONFLICT DO UPDATE upsert',
    detail: 'PostgreSQL · 插入或更新',
    body: 'INSERT INTO ${1:table} (${2:id}, ${3:name})\nVALUES (${4:1}, ${5:\'v\'})\nON CONFLICT (${2:id}) DO UPDATE\n\tSET ${3:name} = EXCLUDED.${3:name}$0',
    dialects: ['postgresql'],
  },
  {
    key: 'pg-on-conflict-nothing',
    label: 'INSERT ... ON CONFLICT DO NOTHING',
    filterText: 'INSERT ON CONFLICT DO NOTHING',
    detail: 'PostgreSQL · 冲突则忽略',
    body: 'INSERT INTO ${1:table} (${2:col})\nVALUES (${3:val})\nON CONFLICT DO NOTHING$0',
    dialects: ['postgresql'],
  },
  {
    key: 'pg-returning',
    label: 'INSERT ... RETURNING ...',
    filterText: 'INSERT RETURNING',
    detail: 'PostgreSQL · 插入并回传',
    body: 'INSERT INTO ${1:table} (${2:col})\nVALUES (${3:val})\nRETURNING ${4:id}$0',
    dialects: ['postgresql'],
  },
  {
    key: 'pg-distinct-on',
    label: 'SELECT DISTINCT ON ...',
    filterText: 'SELECT DISTINCT ON',
    detail: 'PostgreSQL · 按键取首行',
    body: 'SELECT DISTINCT ON (${1:key})\n\t${2:*}\nFROM ${3:table}\nORDER BY ${1:key}, ${4:created_at} DESC$0',
    dialects: ['postgresql'],
  },
  {
    key: 'pg-list-tables',
    label: '列出表（information_schema）',
    filterText: 'SHOW TABLES list information_schema',
    detail: 'PostgreSQL · 对位 MySQL SHOW TABLES',
    body: "SELECT table_name\nFROM information_schema.tables\nWHERE table_schema = ${1:'public'}\nORDER BY table_name$0",
    dialects: ['postgresql'],
  },
  {
    key: 'pg-list-columns',
    label: '列出字段（information_schema）',
    filterText: 'SHOW COLUMNS list information_schema',
    detail: 'PostgreSQL · 对位 MySQL SHOW COLUMNS',
    body: "SELECT column_name, data_type, is_nullable, column_default\nFROM information_schema.columns\nWHERE table_schema = ${1:'public'} AND table_name = ${2:'table'}\nORDER BY ordinal_position$0",
    dialects: ['postgresql'],
  },
  {
    key: 'pg-list-indexes',
    label: '列出索引（pg_indexes）',
    filterText: 'SHOW INDEXES list pg_indexes',
    detail: 'PostgreSQL · 对位 MySQL SHOW INDEXES',
    body: "SELECT indexname, indexdef\nFROM pg_indexes\nWHERE schemaname = ${1:'public'} AND tablename = ${2:'table'}$0",
    dialects: ['postgresql'],
  },
  {
    key: 'pg-explain',
    label: 'EXPLAIN (ANALYZE, BUFFERS) ...',
    filterText: 'EXPLAIN ANALYZE BUFFERS',
    detail: 'PostgreSQL · 执行计划与缓冲统计',
    body: 'EXPLAIN (ANALYZE, BUFFERS, VERBOSE)\n${1:SELECT 1}$0',
    dialects: ['postgresql'],
  },
  {
    key: 'pg-table-size',
    label: '表体积 TOP 20（pg_total_relation_size）',
    filterText: 'table size top pg_total_relation_size',
    detail: 'PostgreSQL · 运维配方',
    body: "SELECT\n\trelname,\n\tpg_size_pretty(pg_total_relation_size(c.oid)) AS total_size\nFROM pg_class c\nJOIN pg_namespace n ON n.oid = c.relnamespace\nWHERE n.nspname = ${1:'public'} AND c.relkind = 'r'\nORDER BY pg_total_relation_size(c.oid) DESC\nLIMIT 20$0",
    dialects: ['postgresql'],
  },
  {
    key: 'pg-activity',
    label: '当前活动会话（pg_stat_activity）',
    filterText: 'pg_stat_activity processlist sessions',
    detail: 'PostgreSQL · 对位 MySQL SHOW PROCESSLIST',
    body: "SELECT pid, usename, state, wait_event_type, query_start, query\nFROM pg_stat_activity\nWHERE state <> 'idle'\nORDER BY query_start$0",
    dialects: ['postgresql'],
  },
  {
    key: 'pg-generate-series',
    label: 'generate_series(...)',
    filterText: 'generate_series',
    detail: 'PostgreSQL · 生成序列',
    body: 'SELECT ${1:n}\nFROM generate_series(${2:1}, ${3:100}) AS ${1:n}$0',
    dialects: ['postgresql'],
  },
]

const ORACLE_SNIPPETS: SqlSnippetDef[] = [
  {
    key: 'ora-select-dual',
    label: 'SELECT ... FROM dual',
    filterText: 'SELECT FROM dual',
    detail: 'Oracle · 无表查询',
    body: 'SELECT ${1:SYSDATE} FROM dual$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-rownum-page',
    label: '分页（ROWNUM 嵌套）',
    filterText: 'ROWNUM page limit pagination',
    detail: 'Oracle 11g 及以下 · 分页',
    documentation: 'ROWNUM 必须在外层过滤，直接写 ROWNUM BETWEEN 取不到第二页。',
    body: 'SELECT *\nFROM (\n\tSELECT t.*, ROWNUM AS rn\n\tFROM (\n\t\tSELECT ${1:*}\n\t\tFROM ${2:table}\n\t\tORDER BY ${3:id}\n\t) t\n\tWHERE ROWNUM <= ${4:20}\n)\nWHERE rn > ${5:0}$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-fetch-first',
    label: 'OFFSET ... FETCH FIRST ... ROWS ONLY',
    filterText: 'OFFSET FETCH FIRST ROWS ONLY page limit',
    detail: 'Oracle 12c+ · 分页',
    body: 'OFFSET ${1:0} ROWS FETCH FIRST ${2:20} ROWS ONLY$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-merge',
    label: 'MERGE INTO ... USING ...',
    filterText: 'MERGE INTO USING upsert',
    detail: 'Oracle · 插入或更新',
    body: 'MERGE INTO ${1:target} t\nUSING (SELECT ${2:1} AS ${3:id}, ${4:\'v\'} AS ${5:name} FROM dual) s\n\tON (t.${3:id} = s.${3:id})\nWHEN MATCHED THEN\n\tUPDATE SET t.${5:name} = s.${5:name}\nWHEN NOT MATCHED THEN\n\tINSERT (${3:id}, ${5:name}) VALUES (s.${3:id}, s.${5:name})$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-connect-by',
    label: 'CONNECT BY PRIOR ...（层级查询）',
    filterText: 'CONNECT BY PRIOR START WITH hierarchy',
    detail: 'Oracle · 递归层级查询',
    body: 'SELECT ${1:*}, LEVEL\nFROM ${2:table}\nSTART WITH ${3:parent_id} IS NULL\nCONNECT BY PRIOR ${4:id} = ${3:parent_id}\nORDER SIBLINGS BY ${5:id}$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-list-tables',
    label: '列出表（user_tables）',
    filterText: 'SHOW TABLES list user_tables all_tables',
    detail: 'Oracle · 对位 MySQL SHOW TABLES',
    body: 'SELECT table_name, num_rows\nFROM user_tables\nORDER BY table_name$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-list-columns',
    label: '列出字段（user_tab_columns）',
    filterText: 'SHOW COLUMNS list user_tab_columns',
    detail: 'Oracle · 对位 MySQL SHOW COLUMNS',
    body: "SELECT column_name, data_type, data_length, nullable, data_default\nFROM user_tab_columns\nWHERE table_name = ${1:'TABLE_NAME'}\nORDER BY column_id$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-list-indexes',
    label: '列出索引（user_ind_columns）',
    filterText: 'SHOW INDEXES list user_indexes',
    detail: 'Oracle · 对位 MySQL SHOW INDEXES',
    body: "SELECT i.index_name, i.uniqueness, c.column_name, c.column_position\nFROM user_indexes i\nJOIN user_ind_columns c ON c.index_name = i.index_name\nWHERE i.table_name = ${1:'TABLE_NAME'}\nORDER BY i.index_name, c.column_position$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-ddl',
    label: '查看建表语句（DBMS_METADATA）',
    filterText: 'SHOW CREATE TABLE ddl dbms_metadata',
    detail: 'Oracle · 对位 MySQL SHOW CREATE TABLE',
    body: "SELECT DBMS_METADATA.GET_DDL('TABLE', ${1:'TABLE_NAME'}) FROM dual$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-sessions',
    label: '当前会话（v$session）',
    filterText: 'sessions processlist v$session',
    detail: 'Oracle · 对位 MySQL SHOW PROCESSLIST',
    body: "SELECT sid, serial#, username, status, machine, sql_id, event\nFROM v\\$session\nWHERE username IS NOT NULL\nORDER BY status$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-table-size',
    label: '表体积 TOP 20（user_segments）',
    filterText: 'table size top user_segments',
    detail: 'Oracle · 运维配方',
    body: "SELECT segment_name, ROUND(bytes / 1024 / 1024, 2) AS size_mb\nFROM user_segments\nWHERE segment_type = 'TABLE'\nORDER BY bytes DESC\nFETCH FIRST 20 ROWS ONLY$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-listagg',
    label: 'LISTAGG(...) WITHIN GROUP',
    filterText: 'LISTAGG WITHIN GROUP group_concat',
    detail: 'Oracle · 对位 MySQL GROUP_CONCAT',
    body: "LISTAGG(${1:column}, ${2:','}) WITHIN GROUP (ORDER BY ${3:column}) AS ${4:joined}$0",
    dialects: ['oracle'],
  },
  {
    key: 'ora-sequence',
    label: 'CREATE SEQUENCE ...',
    filterText: 'CREATE SEQUENCE',
    detail: 'Oracle · 建序列',
    body: 'CREATE SEQUENCE ${1:seq_name}\n\tSTART WITH ${2:1}\n\tINCREMENT BY ${3:1}\n\tNOCACHE\n\tNOCYCLE$0',
    dialects: ['oracle'],
  },
  {
    key: 'ora-plsql-block',
    label: 'BEGIN ... EXCEPTION ... END;（匿名块）',
    filterText: 'BEGIN EXCEPTION END plsql block declare',
    detail: 'Oracle · PL/SQL 匿名块',
    body: 'DECLARE\n\t${1:v_count} NUMBER;\nBEGIN\n\tSELECT COUNT(*) INTO ${1:v_count} FROM ${2:table};\n\tDBMS_OUTPUT.PUT_LINE(${1:v_count});\nEXCEPTION\n\tWHEN OTHERS THEN\n\t\tDBMS_OUTPUT.PUT_LINE(SQLERRM);\nEND;\n/$0',
    dialects: ['oracle'],
  },
]

const SQLSERVER_SNIPPETS: SqlSnippetDef[] = [
  {
    key: 'ms-select-top',
    label: 'SELECT TOP n ...',
    filterText: 'SELECT TOP limit',
    detail: 'SQL Server · 取前 N 行',
    body: 'SELECT TOP ${1:20}\n\t${2:*}\nFROM ${3:table}\nORDER BY ${4:id} DESC$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-offset-fetch',
    label: 'OFFSET ... FETCH NEXT ... ROWS ONLY',
    filterText: 'OFFSET FETCH NEXT ROWS ONLY page limit',
    detail: 'SQL Server 2012+ · 分页',
    body: 'ORDER BY ${1:id}\nOFFSET ${2:0} ROWS FETCH NEXT ${3:20} ROWS ONLY$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-merge',
    label: 'MERGE ... USING ...',
    filterText: 'MERGE USING upsert',
    detail: 'SQL Server · 插入或更新',
    documentation: 'SQL Server 的 MERGE 语句必须以分号结束，否则报错。',
    body: 'MERGE ${1:target} AS t\nUSING (VALUES (${2:1}, ${3:\'v\'})) AS s (${4:id}, ${5:name})\n\tON t.${4:id} = s.${4:id}\nWHEN MATCHED THEN\n\tUPDATE SET t.${5:name} = s.${5:name}\nWHEN NOT MATCHED THEN\n\tINSERT (${4:id}, ${5:name}) VALUES (s.${4:id}, s.${5:name});$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-list-tables',
    label: '列出表（sys.tables）',
    filterText: 'SHOW TABLES list sys.tables',
    detail: 'SQL Server · 对位 MySQL SHOW TABLES',
    body: 'SELECT s.name AS schema_name, t.name AS table_name\nFROM sys.tables t\nJOIN sys.schemas s ON s.schema_id = t.schema_id\nORDER BY s.name, t.name$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-list-columns',
    label: '列出字段（sys.columns）',
    filterText: 'SHOW COLUMNS list sys.columns',
    detail: 'SQL Server · 对位 MySQL SHOW COLUMNS',
    body: "SELECT c.name, ty.name AS data_type, c.max_length, c.is_nullable\nFROM sys.columns c\nJOIN sys.types ty ON ty.user_type_id = c.user_type_id\nWHERE c.object_id = OBJECT_ID(${1:'dbo.table'})\nORDER BY c.column_id$0",
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-list-indexes',
    label: '列出索引（sys.indexes）',
    filterText: 'SHOW INDEXES list sys.indexes',
    detail: 'SQL Server · 对位 MySQL SHOW INDEXES',
    body: "SELECT i.name AS index_name, i.type_desc, i.is_unique, c.name AS column_name\nFROM sys.indexes i\nJOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id\nJOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id\nWHERE i.object_id = OBJECT_ID(${1:'dbo.table'})\nORDER BY i.name, ic.key_ordinal$0",
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-sessions',
    label: '当前请求（sys.dm_exec_requests）',
    filterText: 'sessions processlist dm_exec_requests',
    detail: 'SQL Server · 对位 MySQL SHOW PROCESSLIST',
    body: 'SELECT r.session_id, r.status, r.wait_type, r.total_elapsed_time, t.text\nFROM sys.dm_exec_requests r\nCROSS APPLY sys.dm_exec_sql_text(r.sql_handle) t\nWHERE r.session_id <> @@SPID$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-table-size',
    label: '表体积 TOP 20',
    filterText: 'table size top',
    detail: 'SQL Server · 运维配方',
    body: 'SELECT TOP 20\n\tt.name AS table_name,\n\tp.rows AS row_count,\n\tSUM(a.total_pages) * 8 / 1024 AS size_mb\nFROM sys.tables t\nJOIN sys.indexes i ON i.object_id = t.object_id\nJOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id = i.index_id\nJOIN sys.allocation_units a ON a.container_id = p.partition_id\nGROUP BY t.name, p.rows\nORDER BY size_mb DESC$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-try-catch',
    label: 'BEGIN TRY ... BEGIN CATCH ...',
    filterText: 'BEGIN TRY CATCH transaction',
    detail: 'SQL Server · 事务与错误处理',
    body: 'BEGIN TRY\n\tBEGIN TRANSACTION;\n\t${1:-- statements}\n\tCOMMIT TRANSACTION;\nEND TRY\nBEGIN CATCH\n\tIF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;\n\tSELECT ERROR_NUMBER() AS err_no, ERROR_MESSAGE() AS err_msg;\nEND CATCH$0',
    dialects: ['sqlserver'],
  },
  {
    key: 'ms-string-agg',
    label: 'STRING_AGG(...)',
    filterText: 'STRING_AGG group_concat',
    detail: 'SQL Server 2017+ · 对位 MySQL GROUP_CONCAT',
    body: "STRING_AGG(${1:column}, ${2:','}) WITHIN GROUP (ORDER BY ${3:column}) AS ${4:joined}$0",
    dialects: ['sqlserver'],
  },
]

const SQLITE_SNIPPETS: SqlSnippetDef[] = [
  {
    key: 'lite-list-tables',
    label: '列出表（sqlite_master）',
    filterText: 'SHOW TABLES list sqlite_master',
    detail: 'SQLite · 对位 MySQL SHOW TABLES',
    body: "SELECT name FROM sqlite_master\nWHERE type = 'table' AND name NOT LIKE 'sqlite_%'\nORDER BY name$0",
    dialects: ['sqlite'],
  },
  {
    key: 'lite-table-info',
    label: 'PRAGMA table_info(...)',
    filterText: 'PRAGMA table_info SHOW COLUMNS',
    detail: 'SQLite · 对位 MySQL SHOW COLUMNS',
    body: 'PRAGMA table_info(${1:table})$0',
    dialects: ['sqlite'],
  },
  {
    key: 'lite-index-list',
    label: 'PRAGMA index_list(...)',
    filterText: 'PRAGMA index_list SHOW INDEXES',
    detail: 'SQLite · 对位 MySQL SHOW INDEXES',
    body: 'PRAGMA index_list(${1:table})$0',
    dialects: ['sqlite'],
  },
  {
    key: 'lite-ddl',
    label: '查看建表语句（sqlite_master.sql）',
    filterText: 'SHOW CREATE TABLE ddl sqlite_master',
    detail: 'SQLite · 对位 MySQL SHOW CREATE TABLE',
    body: "SELECT sql FROM sqlite_master WHERE name = ${1:'table'}$0",
    dialects: ['sqlite'],
  },
  {
    key: 'lite-upsert',
    label: 'INSERT ... ON CONFLICT DO UPDATE',
    filterText: 'INSERT ON CONFLICT DO UPDATE upsert',
    detail: 'SQLite 3.24+ · 插入或更新',
    body: 'INSERT INTO ${1:table} (${2:id}, ${3:name})\nVALUES (${4:1}, ${5:\'v\'})\nON CONFLICT(${2:id}) DO UPDATE SET\n\t${3:name} = excluded.${3:name}$0',
    dialects: ['sqlite'],
  },
  {
    key: 'lite-insert-or-replace',
    label: 'INSERT OR REPLACE INTO ...',
    filterText: 'INSERT OR REPLACE IGNORE',
    detail: 'SQLite · 覆盖式插入',
    body: 'INSERT OR REPLACE INTO ${1:table} (${2:id}, ${3:name})\nVALUES (${4:1}, ${5:\'v\'})$0',
    dialects: ['sqlite'],
  },
  {
    key: 'lite-foreign-keys',
    label: 'PRAGMA foreign_keys = ON',
    filterText: 'PRAGMA foreign_keys',
    detail: 'SQLite · 开启外键约束（默认关闭）',
    body: 'PRAGMA foreign_keys = ${1|ON,OFF|}$0',
    dialects: ['sqlite'],
  },
]

const CLICKHOUSE_SNIPPETS: SqlSnippetDef[] = [
  { key: 'ch-show-tables', label: 'SHOW TABLES', detail: 'ClickHouse · 列出表', body: 'SHOW TABLES$0', dialects: ['clickhouse'] },
  {
    key: 'ch-describe',
    label: 'DESCRIBE TABLE ...',
    filterText: 'DESCRIBE TABLE SHOW COLUMNS',
    detail: 'ClickHouse · 对位 MySQL SHOW COLUMNS',
    body: 'DESCRIBE TABLE ${1:table}$0',
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-show-create',
    label: 'SHOW CREATE TABLE ...',
    filterText: 'SHOW CREATE TABLE',
    detail: 'ClickHouse · 查看建表语句',
    body: 'SHOW CREATE TABLE ${1:table}$0',
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-create-mergetree',
    label: 'CREATE TABLE ... ENGINE = MergeTree',
    filterText: 'CREATE TABLE MergeTree ENGINE',
    detail: 'ClickHouse · MergeTree 建表',
    body: 'CREATE TABLE ${1:table_name}\n(\n\t${2:id} UInt64,\n\t${3:event_date} Date,\n\t${4:name} String\n)\nENGINE = MergeTree\nPARTITION BY toYYYYMM(${3:event_date})\nORDER BY (${3:event_date}, ${2:id})$0',
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-parts',
    label: '分区与体积（system.parts）',
    filterText: 'system.parts table size partition',
    detail: 'ClickHouse · 运维配方',
    body: "SELECT\n\ttable,\n\tpartition,\n\tsum(rows) AS rows,\n\tformatReadableSize(sum(bytes_on_disk)) AS size\nFROM system.parts\nWHERE active AND database = ${1:currentDatabase()}\nGROUP BY table, partition\nORDER BY sum(bytes_on_disk) DESC\nLIMIT 20$0",
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-query-log',
    label: '慢查询（system.query_log）',
    filterText: 'system.query_log slow queries',
    detail: 'ClickHouse · 运维配方',
    body: "SELECT\n\tquery_duration_ms,\n\tread_rows,\n\tformatReadableSize(memory_usage) AS memory,\n\tquery\nFROM system.query_log\nWHERE type = 'QueryFinish' AND event_time > now() - INTERVAL ${1:1} HOUR\nORDER BY query_duration_ms DESC\nLIMIT 20$0",
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-processes',
    label: '当前查询（system.processes）',
    filterText: 'system.processes processlist',
    detail: 'ClickHouse · 对位 MySQL SHOW PROCESSLIST',
    body: 'SELECT query_id, user, elapsed, read_rows, formatReadableSize(memory_usage) AS memory, query\nFROM system.processes\nORDER BY elapsed DESC$0',
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-final',
    label: 'SELECT ... FINAL',
    filterText: 'SELECT FINAL deduplicate',
    detail: 'ClickHouse · 读取时合并去重（代价高）',
    body: 'SELECT ${1:*}\nFROM ${2:table} FINAL\nWHERE ${3:condition}$0',
    dialects: ['clickhouse'],
  },
  {
    key: 'ch-optimize',
    label: 'OPTIMIZE TABLE ... FINAL',
    filterText: 'OPTIMIZE TABLE FINAL merge',
    detail: 'ClickHouse · 强制合并分区',
    body: 'OPTIMIZE TABLE ${1:table} ${2|FINAL,DEDUPLICATE|}$0',
    dialects: ['clickhouse'],
  },
]

const ALL_SNIPPETS: SqlSnippetDef[] = [
  ...GENERIC_SNIPPETS,
  ...MYSQL_SNIPPETS,
  ...POSTGRESQL_SNIPPETS,
  ...ORACLE_SNIPPETS,
  ...SQLSERVER_SNIPPETS,
  ...SQLITE_SNIPPETS,
  ...CLICKHOUSE_SNIPPETS,
]

const TABLE_DDL_SNIPPET_KEYS = new Set(['create-table', 'create-index', 'alter-add-column'])
const VIEW_DDL_SNIPPET_KEYS = new Set(['create-view'])
const TABLE_INSERT_SNIPPET_KEYS = new Set([
  'insert-values', 'insert-select', 'my-upsert',
  'pg-upsert', 'pg-on-conflict-nothing', 'pg-returning',
])
const TABLE_UPDATE_SNIPPET_KEYS = new Set(['update-set', 'delete-where'])

/** 便于测试穷举全部片段。 */
export function getAllSqlSnippets(): SqlSnippetDef[] {
  return ALL_SNIPPETS
}

/**
 * 取某个 dbType 可用的片段：通用档 + 归属方言档，再剔掉 excludeDbTypes。
 * 对象能力未开放写入或 DDL 时，同步剔除对应 DML / DDL 片段。
 * 非 SQL 数据源返回空数组。
 */
export function getSqlSnippets(dbType?: string): SqlSnippetDef[] {
  const dialect = resolveSqlDialect(dbType)
  if (!dialect) return []
  const normalized = normalizeDbTypeName(dbType)
  const capabilities = getDbObjectCapabilities(dbType)
  return ALL_SNIPPETS.filter(def => {
    if (def.excludeDbTypes?.includes(normalized)) return false
    if (TABLE_DDL_SNIPPET_KEYS.has(def.key) && capabilities.actions.table.create !== true) return false
    if (VIEW_DDL_SNIPPET_KEYS.has(def.key) && capabilities.actions.view.create !== true) return false
    if (TABLE_INSERT_SNIPPET_KEYS.has(def.key) && capabilities.actions.table.generateInsert !== true) return false
    if (TABLE_UPDATE_SNIPPET_KEYS.has(def.key) && capabilities.actions.table.generateUpdate !== true) return false
    return def.dialects === 'all' || def.dialects.includes(dialect)
  })
}

/**
 * 把 `${N:table}` 占位符换成真实表名的下拉选项。表名含 `$` `,` `|` `}` 的跳过——
 * 这些字符在片段语法里有特殊含义，注进去会让整个片段解析错位。
 */
export function injectTableChoices(body: string, tableNames: string[]): string {
  const safe = tableNames.filter(n => n && !/[$,|}\\]/.test(n)).slice(0, 30)
  if (!safe.length) return body
  return body.replace(TABLE_PLACEHOLDER, (_m, index: string) => `\${${index}|${safe.join(',')}|}`)
}

/**
 * 转成 Monaco 补全项。`insertTextRules: InsertAsSnippet` 是占位符生效的开关——
 * 少了它整段 body 会被当字面量插入，用户会看到一堆 `${1:...}`。
 */
export function buildSqlSnippetItems(
  defs: SqlSnippetDef[],
  /**
   * 固定区间，或按候选匹配文本逐项算区间的函数。多词片段必须用函数版，否则替换
   * 区间可能超出用户实际打出的那段短语。
   */
  range: monaco.IRange | ((matchText: string) => monaco.IRange),
  tableNames: string[] = [],
  sortPrefix = '1'
): monaco.languages.CompletionItem[] {
  return defs.map(def => {
    const filterText = def.filterText ?? def.label
    return {
    label: def.label,
    kind: monaco.languages.CompletionItemKind.Snippet,
    insertText: injectTableChoices(def.body, tableNames),
    insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
    filterText,
    range: typeof range === 'function' ? range(filterText) : range,
    detail: def.detail,
    documentation: def.documentation ? { value: def.documentation } : undefined,
    sortText: `${sortPrefix}_${def.key}`,
    }
  })
}

