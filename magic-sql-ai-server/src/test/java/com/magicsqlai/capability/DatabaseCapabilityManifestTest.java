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

        Set<DbTypeEnum> supportedTypes = EnumSet.copyOf(DbTypeEnum.getSupportedTypes());
        assertEquals(supportedTypes.size(), capabilities.size());
        assertEquals(supportedTypes, manifestTypes);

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
    void keepsRedisAndMongoProfilesExplicitlyConservative() {
        for (DbTypeEnum dbType : List.of(DbTypeEnum.REDIS, DbTypeEnum.MONGODB, DbTypeEnum.MONGODB_NATIVE)) {
            DatabaseCapabilityDto capability = DatabaseCapabilityManifest.forType(dbType);
            assertTrue(capability.knownType());
            assertEquals(DatabaseCapabilityDialectFamily.NOSQL, capability.dialectFamily());
            assertEquals(DatabaseCapabilityIdentifierQuote.NONE, capability.identifierQuote());
            assertTrue(capability.features().values().stream().noneMatch(DatabaseCapabilitySupport::supported));
            assertTrue(capability.features().values().stream().allMatch(value -> value.reason().contains(capability.displayName())));
        }

        for (String alias : List.of("MONGODB", "MongoDB", "MongoDB Native", "MONGODB_NATIVE", "MongoDBNative")) {
            assertEquals("MONGODB_NATIVE", DatabaseCapabilityManifest.resolve(alias).databaseType(), alias);
        }
    }

    @Test
    void keepsP1DatabaseCapabilitiesExplicitAndConservative() {
        record Profile(DbTypeEnum dbType, DatabaseCapabilityDialectFamily dialect,
                       DatabaseCapabilityIdentifierQuote quote, DatabaseCapabilityIdentifierCase identifierCase) {}

        List<Profile> profiles = List.of(
                new Profile(DbTypeEnum.IOTDB, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.CLOUDBERRY, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER),
                new Profile(DbTypeEnum.SELECTDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.KWDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER),
                new Profile(DbTypeEnum.GOLDENDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.TDSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.POLARDB, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.GREATSQL, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.QUESTDB, DatabaseCapabilityDialectFamily.POSTGRESQL, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER),
                new Profile(DbTypeEnum.MANTICORE, DatabaseCapabilityDialectFamily.MYSQL, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.TRINO, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.DOUBLE_QUOTE, DatabaseCapabilityIdentifierCase.LOWER),
                new Profile(DbTypeEnum.SPARK, DatabaseCapabilityDialectFamily.ANSI, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.NEO4J, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE),
                new Profile(DbTypeEnum.ORIENTDB, DatabaseCapabilityDialectFamily.GENERIC, DatabaseCapabilityIdentifierQuote.BACKTICK, DatabaseCapabilityIdentifierCase.PRESERVE)
        );

        for (Profile profile : profiles) {
            DatabaseCapabilityDto capability = DatabaseCapabilityManifest.forType(profile.dbType());
            assertTrue(capability.knownType(), profile.dbType().name());
            assertEquals(profile.dbType().getSchemaStrategy(), capability.schemaStrategy(), profile.dbType().name());
            assertEquals(profile.dialect(), capability.dialectFamily(), profile.dbType().name());
            assertEquals(profile.quote(), capability.identifierQuote(), profile.dbType().name());
            assertEquals(profile.identifierCase(), capability.unquotedIdentifierCase(), profile.dbType().name());
        }

        List<Boolean> greenplumFeatures = DatabaseCapabilityManifest.forType(DbTypeEnum.GREENPLUM)
                .features().values().stream().map(DatabaseCapabilitySupport::supported).toList();
        assertEquals(
                greenplumFeatures,
                DatabaseCapabilityManifest.forType(DbTypeEnum.CLOUDBERRY)
                        .features().values().stream().map(DatabaseCapabilitySupport::supported).toList()
        );

        List<Boolean> mysqlFeatures = DatabaseCapabilityManifest.forType(DbTypeEnum.MYSQL)
                .features().values().stream().map(DatabaseCapabilitySupport::supported).toList();
        for (DbTypeEnum dbType : List.of(DbTypeEnum.GOLDENDB, DbTypeEnum.TDSQL, DbTypeEnum.POLARDB, DbTypeEnum.GREATSQL)) {
            assertEquals(
                    mysqlFeatures,
                    DatabaseCapabilityManifest.forType(dbType)
                            .features().values().stream().map(DatabaseCapabilitySupport::supported).toList(),
                    dbType.name()
            );
        }

        List<Boolean> readOnlyFeatures = List.of(false, false, true, false, false, true, false, false, false, true);
        for (DbTypeEnum dbType : List.of(
                DbTypeEnum.SELECTDB, DbTypeEnum.KWDB, DbTypeEnum.IOTDB, DbTypeEnum.QUESTDB,
                DbTypeEnum.MANTICORE, DbTypeEnum.TRINO, DbTypeEnum.NEO4J, DbTypeEnum.ORIENTDB
        )) {
            DatabaseCapabilityDto capability = DatabaseCapabilityManifest.forType(dbType);
            assertEquals(
                    readOnlyFeatures,
                    capability.features().values().stream().map(DatabaseCapabilitySupport::supported).toList(),
                    dbType.name()
            );
            assertTrue(
                    capability.features().values().stream()
                            .filter(value -> !value.supported())
                            .allMatch(value -> value.reason().contains(capability.displayName())),
                    dbType.name()
            );
        }
    }

    @Test
    void exposesVerifiedFixtureMutationCapabilities() {
        DatabaseCapabilityDto percona = DatabaseCapabilityManifest.forType(DbTypeEnum.PERCONA);
        assertTrue(percona.features().tableDataEdit().supported());
        assertTrue(percona.features().ddl().supported());
        // Percona 与 MySQL 全量同档：真实闭环 spec（52/53/54）在常驻实例上执行
        // 存储过程/导入/跨库/事务，能力清单不得回退到保守别名档。
        assertTrue(percona.features().routineExecution().supported());
        assertTrue(percona.features().importData().supported());
        assertTrue(percona.features().exportData().supported());
        assertTrue(percona.features().systemSchemas().supported());
        assertTrue(percona.features().crossDatabase().supported());
        assertTrue(percona.features().transactions().supported());
        assertTrue(percona.features().cancelQuery().supported());

        DatabaseCapabilityDto scylla = DatabaseCapabilityManifest.forType(DbTypeEnum.SCYLLADB);
        assertTrue(scylla.features().tableDataEdit().supported());
        assertTrue(scylla.features().ddl().supported());
        assertFalse(scylla.features().transactions().supported());
        assertFalse(scylla.features().crossDatabase().supported());

        DatabaseCapabilityDto spark = DatabaseCapabilityManifest.forType(DbTypeEnum.SPARK);
        assertFalse(spark.features().tableDataEdit().supported());
        assertTrue(spark.features().ddl().supported());
        assertFalse(spark.features().transactions().supported());
    }

    @Test
    void keepsNewCuratedJdbcTypesExportOnlyUntilCapabilitiesAreVerified() {
        List<Boolean> exportOnlyFeatures = List.of(false, false, false, false, false, true, false, false, false, false);
        for (DbTypeEnum dbType : List.of(
                DbTypeEnum.CASSANDRA, DbTypeEnum.DATABEND, DbTypeEnum.DATABRICKS,
                DbTypeEnum.YASHANDB, DbTypeEnum.IRIS, DbTypeEnum.ACCESS, DbTypeEnum.ATHENA
        )) {
            DatabaseCapabilityDto capability = DatabaseCapabilityManifest.forType(dbType);
            assertTrue(capability.knownType(), dbType.name());
            assertEquals(dbType.getSchemaStrategy(), capability.schemaStrategy(), dbType.name());
            assertEquals(
                    exportOnlyFeatures,
                    capability.features().values().stream().map(DatabaseCapabilitySupport::supported).toList(),
                    dbType.name()
            );
            assertTrue(
                    capability.features().values().stream()
                            .filter(value -> !value.supported())
                            .allMatch(value -> value.reason().contains(capability.displayName())),
                    dbType.name()
            );
        }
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
