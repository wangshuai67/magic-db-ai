package com.magicsqlai.service.impl;

import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * resolveEffectiveSchema 的纯逻辑单测。
 *
 * 回归的是一个真实的性能事故：工作台在 selectedConn 就绪、selectedWorkbenchDb 还没填充的那一拍
 * 会发出 GET /api/metadata/schema-hint?dataSourceId=X（既不带 database 也不带 schema）。
 * 修复前 SCHEMA_ONLY 分支把 null 直接交给 DatabaseMetaData，Oracle 退化成全实例扫描，
 * 实测单次 getTables 耗时 100~307 秒，占满 Druid 连接池（max-active=10），
 * 把并行的备份任务一起拖到超时；返回的还是各 schema 混在一起的脏表名，并被缓存下来。
 */
class MetadataEffectiveSchemaTest {

    private final DataSourceMapper mapper = mock(DataSourceMapper.class);
    private final MetadataServiceImpl service =
            new MetadataServiceImpl(mapper, mock(DataSourcePasswordCrypto.class));

    private DataSource oracleConfig(String username) {
        DataSource ds = new DataSource();
        ds.setId(84L);
        ds.setDbType("Oracle");
        ds.setUsername(username);
        return ds;
    }

    @Test
    void fallsBackToLoginSchemaWhenNeitherDatabaseNorSchemaGiven() {
        when(mapper.selectById(84L)).thenReturn(oracleConfig("system"));

        // 登录用户大写后即目标 schema；Oracle 的 DatabaseMetaData 要求大写
        assertEquals("SYSTEM", service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, null, null));
    }

    @Test
    void treatsEmptyStringsAsAbsent() {
        when(mapper.selectById(84L)).thenReturn(oracleConfig("MAGIC_TEST"));

        assertEquals("MAGIC_TEST", service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, "", ""));
    }

    @Test
    void prefersExplicitSchemaOverEverythingElse() {
        assertEquals("MAGIC_TEST", service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, "IGNORED_DB", "MAGIC_TEST"));
        // 显式 schema 已足够，不该为了兜底再查一次数据源配置
        verify(mapper, never()).selectById(any());
    }

    @Test
    void usesDatabaseNameAsSchemaForSchemaOnlyDialects() {
        // SCHEMA_ONLY 没有"库"这一层：getDatabases() 返回的就是 schema 列表，
        // 所以库节点传下来的 databaseName 本身就是 schema。
        assertEquals("MAGIC_TEST", service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, "MAGIC_TEST", null));
        verify(mapper, never()).selectById(any());
    }

    @Test
    void doesNotInventSchemaForCatalogDialects() {
        // MySQL / PG / SQLServer 有真实的库层，schema 为空就该保持为空，
        // 否则 CATALOG_ONLY 会凭空多出一个 schema 过滤条件。
        assertNull(service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.CATALOG_ONLY, "testdata", null));
        assertNull(service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.CATALOG_THEN_SCHEMA, "testdb", null));
        assertNull(service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.FLAT, null, null));
        verify(mapper, never()).selectById(any());
    }

    @Test
    void returnsNullWhenLoginUserIsUnavailable() {
        when(mapper.selectById(84L)).thenReturn(oracleConfig(null));
        assertNull(service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, null, null));

        when(mapper.selectById(84L)).thenReturn(null);
        assertNull(service.resolveEffectiveSchema(
                84L, DbTypeEnum.SchemaStrategy.SCHEMA_ONLY, null, null));
    }
}
