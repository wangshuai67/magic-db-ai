package com.magicsqlai.utils;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class SqlServerSchemaQualifierTest {

    @Test
    void qualifiesUnqualifiedFromTableForSqlServer() {
        String sql = "SELECT *\nFROM AuditDDLEvents";

        String qualified = SqlServerSchemaQualifier.qualify(sql, "SQL Server", "E6Log");

        assertEquals("SELECT *\nFROM [E6Log].[AuditDDLEvents]", qualified);
    }

    @Test
    void qualifiesUnqualifiedJoinTableForSqlServer() {
        String sql = "SELECT * FROM AuditDDLEvents a JOIN Users u ON u.id = a.user_id";

        String qualified = SqlServerSchemaQualifier.qualify(sql, "SQLSERVER", "E6Log");

        assertEquals("SELECT * FROM [E6Log].[AuditDDLEvents] a JOIN [E6Log].[Users] u ON u.id = a.user_id", qualified);
    }

    @Test
    void keepsQualifiedObjectsUnchanged() {
        String sql = "SELECT * FROM dbo.AuditDDLEvents JOIN [E6Log].[Users] u ON 1 = 1";

        String qualified = SqlServerSchemaQualifier.qualify(sql, "SQL Server", "E6Log");

        assertEquals(sql, qualified);
    }

    @Test
    void keepsSubqueryAndCteReferencesUnchanged() {
        String sql = "WITH AuditDDLEvents AS (SELECT * FROM dbo.AuditDDLEvents) SELECT * FROM AuditDDLEvents";

        String qualified = SqlServerSchemaQualifier.qualify(sql, "SQL Server", "E6Log");

        assertEquals(sql, qualified);
    }

    @Test
    void onlyAppliesToSqlServer() {
        String sql = "SELECT * FROM AuditDDLEvents";

        String qualified = SqlServerSchemaQualifier.qualify(sql, "PostgreSQL", "E6Log");

        assertEquals(sql, qualified);
    }
}
