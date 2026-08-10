package com.magicsqlai.capability;

import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class DatabaseCapabilityManifestTest {

    @Test
    void coversEveryDbTypeExactlyOnceWithExplicitSupportReasons() {
        List<DatabaseCapabilityDto> capabilities = DatabaseCapabilityManifest.all();
        Set<DbTypeEnum> manifestTypes = capabilities.stream()
                .map(capability -> DbTypeEnum.valueOf(capability.databaseType()))
                .collect(Collectors.toSet());

        assertEquals(38, capabilities.size());
        assertEquals(EnumSet.allOf(DbTypeEnum.class), manifestTypes);

        for (DatabaseCapabilityDto capability : capabilities) {
            assertTrue(capability.knownType(), capability.databaseType());
            assertNotNull(capability.schemaStrategy(), capability.databaseType());
            assertNotNull(capability.dialectFamily(), capability.databaseType());
            assertNotNull(capability.identifierQuote(), capability.databaseType());
            assertNotNull(capability.unquotedIdentifierCase(), capability.databaseType());
            for (DatabaseCapabilitySupport support : capability.features().values()) {
                if (support.supported()) {
                    assertNull(support.reason(), capability.databaseType());
                } else {
                    assertFalse(support.reason().isBlank(), capability.databaseType());
                }
            }
        }
    }

    @Test
    void exposesPreciseCapabilitiesForPrimaryRelationalFamilies() {
        DatabaseCapabilityDto mysql = DatabaseCapabilityManifest.forType(DbTypeEnum.MYSQL);
        assertEquals(DbTypeEnum.SchemaStrategy.CATALOG_ONLY, mysql.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.MYSQL, mysql.dialectFamily());
        assertEquals(DatabaseCapabilityIdentifierQuote.BACKTICK, mysql.identifierQuote());
        assertTrue(mysql.features().tableDataEdit().supported());
        assertTrue(mysql.features().routineExecution().supported());
        assertTrue(mysql.features().crossDatabase().supported());

        DatabaseCapabilityDto postgresql = DatabaseCapabilityManifest.forType(DbTypeEnum.POSTGRESQL);
        assertEquals(DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, postgresql.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.POSTGRESQL, postgresql.dialectFamily());
        assertEquals(DatabaseCapabilityIdentifierCase.LOWER, postgresql.unquotedIdentifierCase());
        assertTrue(postgresql.features().ddl().supported());
        assertFalse(postgresql.features().crossDatabase().supported());

        DatabaseCapabilityDto oracle = DatabaseCapabilityManifest.forType(DbTypeEnum.ORACLE);
        assertEquals(DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, oracle.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.ORACLE, oracle.dialectFamily());
        assertEquals(DatabaseCapabilityIdentifierCase.UPPER, oracle.unquotedIdentifierCase());
        assertTrue(oracle.features().routineExecution().supported());

        DatabaseCapabilityDto sqlServer = DatabaseCapabilityManifest.forType(DbTypeEnum.SQLSERVER);
        assertEquals(DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, sqlServer.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.SQLSERVER, sqlServer.dialectFamily());
        assertEquals(DatabaseCapabilityIdentifierQuote.BRACKET, sqlServer.identifierQuote());
        assertTrue(sqlServer.features().crossDatabase().supported());

        DatabaseCapabilityDto sqlite = DatabaseCapabilityManifest.forType(DbTypeEnum.SQLITE);
        assertEquals(DbTypeEnum.SchemaStrategy.FLAT, sqlite.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.SQLITE, sqlite.dialectFamily());
        assertTrue(sqlite.features().tableDataEdit().supported());
        assertFalse(sqlite.features().routineExecution().supported());
        assertFalse(sqlite.features().systemSchemas().supported());
        assertFalse(sqlite.features().cancelQuery().supported());
    }

    @Test
    void keepsRedisAndMongoProfilesExplicitlyFailClosedForSqlOperations() {
        for (DbTypeEnum dbType : List.of(DbTypeEnum.REDIS, DbTypeEnum.MONGODB_NATIVE)) {
            DatabaseCapabilityDto capability = DatabaseCapabilityManifest.forType(dbType);
            assertTrue(capability.knownType());
            assertEquals(DatabaseCapabilityDialectFamily.NOSQL, capability.dialectFamily());
            assertEquals(DatabaseCapabilityIdentifierQuote.NONE, capability.identifierQuote());
            assertTrue(capability.features().values().stream().noneMatch(DatabaseCapabilitySupport::supported));
            assertTrue(capability.features().values().stream().allMatch(value -> value.reason().contains(capability.displayName())));
        }

        DatabaseCapabilityDto mongodbJdbc = DatabaseCapabilityManifest.forType(DbTypeEnum.MONGODB);
        assertEquals(DatabaseCapabilityDialectFamily.GENERIC, mongodbJdbc.dialectFamily());
        assertFalse(mongodbJdbc.features().tableDataEdit().supported());
        assertFalse(mongodbJdbc.features().ddl().supported());
        assertFalse(mongodbJdbc.features().explain().supported());
        assertTrue(mongodbJdbc.features().exportData().supported());
    }

    @Test
    void resolvesEnumAndDisplayNamesCaseInsensitively() {
        assertEquals("SQLSERVER", DatabaseCapabilityManifest.resolve("sqlserver").databaseType());
        assertEquals("SQLSERVER", DatabaseCapabilityManifest.resolve("SQL Server").databaseType());
        assertEquals("OCEANBASE_ORACLE", DatabaseCapabilityManifest.resolve("oceanbase oracle").databaseType());
    }

    @Test
    void unknownTypesUseStableFailClosedCapability() {
        DatabaseCapabilityDto unknown = DatabaseCapabilityManifest.resolve("FutureDB");

        assertFalse(unknown.knownType());
        assertEquals("FUTUREDB", unknown.databaseType());
        assertEquals("FutureDB", unknown.displayName());
        assertEquals(DbTypeEnum.SchemaStrategy.FLAT, unknown.schemaStrategy());
        assertEquals(DatabaseCapabilityDialectFamily.GENERIC, unknown.dialectFamily());
        assertEquals(DatabaseCapabilityIdentifierQuote.NONE, unknown.identifierQuote());
        assertTrue(unknown.features().values().stream().noneMatch(DatabaseCapabilitySupport::supported));
        assertTrue(unknown.features().values().stream().allMatch(value -> value.reason().contains("FutureDB")));
    }
}
