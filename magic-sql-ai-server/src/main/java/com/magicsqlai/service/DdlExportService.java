package com.magicsqlai.service;

import java.sql.SQLException;

public interface DdlExportService {

    String exportTableDdl(Long dataSourceId, String databaseName, String schemaName, String tableName,
                          boolean includeIndexes, boolean includeForeignKeys) throws SQLException;

    String exportObjectDdl(Long dataSourceId, String databaseName, String schemaName, String objectKind, String objectName) throws SQLException;

    String exportDatabaseDdl(Long dataSourceId, String databaseName, String schemaName,
                             boolean includeIndexes, boolean includeForeignKeys,
                             boolean includeViews, boolean includeProcedures) throws SQLException;
}
