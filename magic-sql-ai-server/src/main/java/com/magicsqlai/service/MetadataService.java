package com.magicsqlai.service;

import com.magicsqlai.dto.CreateDatabaseDTO;
import com.magicsqlai.dto.RenameObjectDTO;
import com.magicsqlai.vo.CreateDatabaseResultVO;
import com.magicsqlai.vo.SchemaHintVO;
import com.magicsqlai.vo.TableVO;

import java.sql.SQLException;
import java.util.List;
import java.util.Map;

public interface MetadataService {

    /**
     * 获取数据库列表
     */
    List<String> getDatabases(Long dataSourceId) throws SQLException;

    /**
     * 获取元数据层级策略
     */
    String getMetadataStrategy(Long dataSourceId);

    /**
     * 获取数据库版本字符串（用于前端版本门控）
     * 返回格式示例：PostgreSQL "14.5", MySQL "8.0.32", SQL Server "15.0.2000.5"
     */
    String getDatabaseVersion(Long dataSourceId) throws SQLException;

    /**
     * 获取 JDBC 驱动报告的数据库产品名与原始产品版本，用于运行时产品识别。
     */
    Map<String, String> getDatabaseProduct(Long dataSourceId) throws SQLException;

    /**
     * 获取 Schema 列表（仅对 CATALOG_THEN_SCHEMA 类型数据库有效）
     */
    List<String> getSchemas(Long dataSourceId, String databaseName) throws SQLException;

    /**
     * 创建逻辑库（MySQL/PostgreSQL/SQL Server）或新建 SQLite 文件库并登记为连接
     */
    CreateDatabaseResultVO createDatabase(CreateDatabaseDTO dto);

    /**
     * 获取表列表
     */
    List<String> getTables(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取视图列表
     */
    List<String> getViews(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取函数列表
     */
    List<String> getFunctions(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取存储过程列表
     */
    List<String> getProcedures(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取触发器列表
     */
    List<String> getTriggers(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取触发器所属表名，取不到返回 null。
     *
     * <p>PostgreSQL 的 {@code DROP TRIGGER name ON table} 语法必须带所属表，而触发器列表
     * 只返回名字。此方法按需单条解析，避免改动 {@link #getTriggers} 的返回类型。</p>
     */
    String getTriggerTable(Long dataSourceId, String databaseName, String schemaName, String triggerName) throws SQLException;

    /**
     * 获取表详情（包含字段和索引）
     */
    TableVO getTableDetail(Long dataSourceId, String databaseName, String schemaName, String tableName) throws SQLException;

    /**
     * 获取 Schema Hint（表名和列名，用于 SQL 编辑器自动补全）。
     * 默认包含列信息，保持向后兼容。
     */
    SchemaHintVO getSchemaHint(Long dataSourceId, String databaseName, String schemaName) throws SQLException;

    /**
     * 获取 Schema Hint，可选择是否加载列信息。
     * 补全场景传 {@code includeColumns=false} 只取表名，避免大库首次进库整库拉列。
     * 列按需通过 {@code getTableDetail} 懒加载。
     */
    SchemaHintVO getSchemaHint(Long dataSourceId, String databaseName, String schemaName, boolean includeColumns) throws SQLException;

    /**
     * 智能 Schema 上下文：基于用户查询意图筛选相关表结构。
     * 当表数量 > 100 时，通过关键词匹配返回最相关的表，避免大库场景下上下文过长。
     * <p>
     * 面向<strong>自然语言</strong>输入（Ask Data / NL2SQL）：按表名关键词召回。
     */
    SchemaHintVO getSmartSchemaContext(Long dataSourceId, String databaseName, String schemaName, String userQuery) throws SQLException;

    /**
     * SQL 输入的 Schema 上下文：解析 SQL 提取物理表，只加载被引用的表结构喂给 AI。
     * <p>
     * 面向<strong>SQL</strong>输入（优化 / 解释 / 修复 / Review）：用 Druid AST 精准抽表，
     * 仅返回 SQL 实际引用的表结构，避免整库 schema 冗余。解析失败或未命中任何表时，
     * 回退到 {@link #getSmartSchemaContext} 的关键词召回，保证 AI 仍有可用上下文。
     */
    SchemaHintVO getSchemaContextForSql(Long dataSourceId, String databaseName, String schemaName, String sql) throws SQLException;

    /**
     * 获取序列列表（PostgreSQL 等支持序列的数据库）
     */
    List<Map<String, Object>> getSequences(Long dataSourceId, String schemaName) throws SQLException;

    /**
     * 获取扩展列表（PostgreSQL）
     */
    List<Map<String, Object>> getExtensions(Long dataSourceId) throws SQLException;

    /**
     * 获取表空间列表（PostgreSQL / Oracle）
     */
    List<Map<String, Object>> getTablespaces(Long dataSourceId) throws SQLException;

    /**
     * 重命名数据库对象（表/视图）
     */
    void renameObject(RenameObjectDTO dto) throws SQLException;
}
