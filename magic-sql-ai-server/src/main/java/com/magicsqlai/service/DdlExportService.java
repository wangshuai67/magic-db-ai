package com.magicsqlai.service;

import java.sql.SQLException;

public interface DdlExportService {

    String exportTableDdl(Long dataSourceId, String databaseName, String schemaName, String tableName,
                          boolean includeIndexes, boolean includeForeignKeys) throws SQLException;

    String exportObjectDdl(Long dataSourceId, String databaseName, String schemaName, String objectKind, String objectName) throws SQLException;

    /**
     * 精确导出依附于父表的对象；目前 PostgreSQL trigger 使用 parentTableName 消除同 schema 同名歧义。
     * 旧实现可继续只实现五参数入口。
     */
    default String exportObjectDdl(Long dataSourceId, String databaseName, String schemaName,
                                   String objectKind, String objectName, String parentTableName) throws SQLException {
        return exportObjectDdl(dataSourceId, databaseName, schemaName, objectKind, objectName);
    }

    String exportDatabaseDdl(Long dataSourceId, String databaseName, String schemaName,
                             boolean includeIndexes, boolean includeForeignKeys,
                             boolean includeViews, boolean includeProcedures) throws SQLException;
}
