package com.magicsqlai.service.impl;

import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class SqlExecutorExecutionContextTest {

    @Test
    void oracleWorkspaceSelectionUsesSchemaWithoutReplacingConfiguredSid() {
        SqlExecutorServiceImpl.ExecutionContext context =
                SqlExecutorServiceImpl.resolveExecutionContext(DbTypeEnum.ORACLE, "SYSTEM", null);

        assertNull(context.databaseName());
        assertEquals("SYSTEM", context.schemaName());
    }

    @Test
    void mysqlWorkspaceSelectionStillTargetsSelectedCatalog() {
        SqlExecutorServiceImpl.ExecutionContext context =
                SqlExecutorServiceImpl.resolveExecutionContext(DbTypeEnum.MYSQL, "testdata", null);

        assertEquals("testdata", context.databaseName());
        assertNull(context.schemaName());
    }

    @Test
    void postgresDuplicateDatabaseAndSchemaKeepsOriginalConnectionDatabase() {
        SqlExecutorServiceImpl.ExecutionContext context =
                SqlExecutorServiceImpl.resolveExecutionContext(DbTypeEnum.POSTGRESQL, "public", "public");

        assertNull(context.databaseName());
        assertEquals("public", context.schemaName());
    }
}
