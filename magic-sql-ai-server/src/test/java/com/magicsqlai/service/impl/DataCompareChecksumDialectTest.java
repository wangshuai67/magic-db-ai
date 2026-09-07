package com.magicsqlai.service.impl;

import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MetadataService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

/**
 * DataCompareServiceImpl 的 checksum 查询 SQL 方言级单测。
 *
 * 既有 DataCompareServiceImplTest / DataCompareSyncScriptDialectTest 覆盖的是
 * 「对比结果 → 同步脚本」那一段，checksum 这一段（真正跑在被对比库上的分页查询）
 * 只有 MySQL 口径被间接走到过。这里锁定四个主流方言的分页语法与 MD5 表达式：
 *
 *  - MySQL / PostgreSQL：LIMIT ? OFFSET ?，库内算 MD5
 *  - SQLServer：OFFSET ? ROWS FETCH NEXT ? ROWS ONLY（偏移在前），HASHBYTES 算 MD5
 *  - Oracle：11g 没有 OFFSET/FETCH，必须 ROWNUM 双层包装，且 MD5 由 Java 端算
 *
 * 分页语法与占位符绑定顺序是成对的：SQLServer 是 (offset, batchSize)，
 * Oracle 是 (offset + batchSize, offset)，其余是 (batchSize, offset)。
 * 绑定顺序错了不会报语法错，而是静默返回错误的行区间，所以这里显式钉住配对关系。
 */
class DataCompareChecksumDialectTest {

    private final DataCompareServiceImpl service = new DataCompareServiceImpl(
            mock(MetadataService.class), mock(DataSourceMapper.class), mock(DataSourcePasswordCrypto.class));

    private static final List<String> KEYS = List.of("id");
    private static final List<String> ALL_COLS = List.of("id", "name");

    private String checksumSql(String dbType) throws Exception {
        return checksumSql(dbType, null);
    }

    private String checksumSql(String dbType, String schemaName) throws Exception {
        Method m = DataCompareServiceImpl.class.getDeclaredMethod(
                "buildChecksumSql", String.class, String.class, String.class, List.class, List.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, schemaName, "orders", KEYS, ALL_COLS);
    }

    private String md5Expr(String dbType) throws Exception {
        Method m = DataCompareServiceImpl.class.getDeclaredMethod(
                "buildMd5Expression", String.class, List.class);
        m.setAccessible(true);
        return (String) m.invoke(service, dbType, ALL_COLS);
    }

    // ── 分页语法：每个方言必须用自己支持的写法 ─────────────────────────────────

    @Test
    void mysql_usesLimitOffsetAndInDatabaseMd5() throws Exception {
        String sql = checksumSql("MySQL");
        assertTrue(sql.endsWith("ORDER BY `id` LIMIT ? OFFSET ?"), sql);
        assertTrue(sql.contains("MD5(CONCAT_WS('|', COALESCE(`id`, ''), COALESCE(`name`, '')))"), sql);
        assertTrue(sql.contains("AS _chk"), sql);
        // 只查主键 + checksum，不把整表列拉回来
        assertTrue(sql.startsWith("SELECT `id`, MD5("), sql);
    }

    @Test
    void postgres_castsToTextBeforeConcatSoNonTextColumnsDoNotBlowUp() throws Exception {
        String sql = checksumSql("PostgreSQL");
        assertTrue(sql.endsWith("ORDER BY \"id\" LIMIT ? OFFSET ?"), sql);
        // PG 的 CONCAT_WS 对非文本类型不会隐式转换，少了 ::text 会直接报错
        assertTrue(sql.contains("COALESCE(\"id\"::text, '')"), sql);
        assertTrue(sql.contains("COALESCE(\"name\"::text, '')"), sql);
    }

    @Test
    void postgres_qualifiesChecksumTableWithExplicitSchema() throws Exception {
        String sql = checksumSql("PostgreSQL", "source_schema");
        assertTrue(sql.contains(" FROM \"source_schema\".\"orders\" ORDER BY \"id\""), sql);
    }

    @Test
    void sqlServer_putsOffsetBeforeFetchAndUsesHashbytes() throws Exception {
        String sql = checksumSql("SQLServer");
        assertTrue(sql.endsWith("ORDER BY [id] OFFSET ? ROWS FETCH NEXT ? ROWS ONLY"), sql);
        assertFalse(sql.contains("LIMIT"), "T-SQL 没有 LIMIT: " + sql);
        assertTrue(sql.contains("CONVERT(VARCHAR(32), HASHBYTES('MD5', CONCAT("), sql);
        // CONCAT 的分隔符必须是 N'|'，否则和其它方言的 '|' 拼接口径不一致
        assertTrue(sql.contains("N'|'"), sql);
        assertTrue(sql.contains("CAST([name] AS NVARCHAR(MAX))"), sql);
    }

    @Test
    void oracle_wrapsWithRownumBecause11gHasNoOffsetFetch() throws Exception {
        String sql = checksumSql("Oracle");
        assertTrue(sql.contains("WHERE ROWNUM <= ?"), sql);
        assertTrue(sql.contains("WHERE chk_rn_ > ?"), sql);
        assertFalse(sql.contains("OFFSET"), "Oracle 11g 不支持 OFFSET/FETCH: " + sql);
        assertFalse(sql.contains("LIMIT"), "Oracle 没有 LIMIT: " + sql);
        // Oracle 走 Java 端算 checksum，所以必须把参与比对的所有列都查出来
        assertTrue(sql.contains("SELECT \"id\", \"name\" FROM \"orders\""), sql);
        assertNull(md5Expr("Oracle"), "Oracle 分支应回落到 Java 端计算");
    }

    /** DM / OceanBase Oracle 与 Oracle 同族，必须走同一套 ROWNUM 包装。 */
    @ParameterizedTest
    @CsvSource({"DM", "OCEANBASE_ORACLE"})
    void oracleFamilyDialectsShareTheRownumPagination(String dbType) throws Exception {
        String sql = checksumSql(dbType);
        assertTrue(sql.contains("ROWNUM"), dbType + ": " + sql);
        assertFalse(sql.contains("LIMIT"), dbType + ": " + sql);
    }

    // ── 绑定顺序：与 fetchChecksumBatch 的分支必须配对 ────────────────────────

    /**
     * 分页 SQL 里两个 `?` 的语义顺序，和 fetchChecksumBatch 传参的顺序必须一致。
     * 这里用「第一个 ? 是否是 offset」来表达配对关系：
     *  - SQLServer：OFFSET ? 在前 → 第一个绑定是 offset
     *  - Oracle：ROWNUM <= ? 在前 → 第一个绑定是 offset + batchSize
     *  - 其余：LIMIT ? 在前 → 第一个绑定是 batchSize
     */
    @ParameterizedTest
    @CsvSource({
            "MySQL,      LIMIT ? OFFSET ?",
            "PostgreSQL, LIMIT ? OFFSET ?",
            "SQLServer,  OFFSET ? ROWS FETCH NEXT ? ROWS ONLY",
    })
    void paginationClauseMatchesTheDocumentedBindOrder(String dbType, String expectedTail) throws Exception {
        assertTrue(checksumSql(dbType).endsWith(expectedTail.trim()),
                dbType + " 的分页子句应为 " + expectedTail + "，实际: " + checksumSql(dbType));
    }

    /**
     * DB2 分支写的是 `OFFSET ? ROWS FETCH FIRST ? ROWS ONLY`（偏移在前），
     * 但 fetchChecksumBatch 只对 SQLSERVER / Oracle 做了特判，DB2 落到 else 分支
     * 按 (batchSize, offset) 绑定 —— 顺序正好反了。
     *
     * 反了的后果不是报错而是静默错行：offset=0 的第一批会变成
     * `OFFSET 500 ROWS FETCH FIRST 0 ROWS`，直接漏掉整批数据，
     * 对比结果把两边都当成「缺失行」。
     *
     * 这条测试钉住修复后的形态：DB2 与 SQLServer 采用同一套「偏移在前」绑定。
     */
    @Test
    void db2_offsetFirstClauseMustBeBoundOffsetFirst() throws Exception {
        String sql = checksumSql("DB2");
        assertTrue(sql.contains("OFFSET ? ROWS FETCH FIRST ? ROWS ONLY"), sql);
        assertTrue(offsetBoundFirst("DB2"),
                "DB2 的分页子句偏移在前，绑定顺序也必须偏移在前，否则第一批就取到 FETCH FIRST 0 ROWS");
    }

    @Test
    void sqlServerAndDb2AgreeOnOffsetFirst_whileMysqlDoesNot() throws Exception {
        assertTrue(offsetBoundFirst("SQLServer"));
        assertTrue(offsetBoundFirst("DB2"));
        assertFalse(offsetBoundFirst("MySQL"), "MySQL 是 LIMIT ? OFFSET ?，行数在前");
    }

    /** 复用被测类自己的判定，避免测试里重复一份分支逻辑。 */
    private boolean offsetBoundFirst(String dbType) throws Exception {
        Method m = DataCompareServiceImpl.class.getDeclaredMethod("isOffsetBoundFirst", String.class);
        m.setAccessible(true);
        return (boolean) m.invoke(service, dbType);
    }

    // ── 引用转义：checksum SQL 也要能扛住带引号的列名 ──────────────────────────

    @Test
    void embeddedQuotesInColumnNamesAreEscapedPerDialect() throws Exception {
        Method m = DataCompareServiceImpl.class.getDeclaredMethod(
                "buildMd5Expression", String.class, List.class);
        m.setAccessible(true);
        assertTrue(((String) m.invoke(service, "PostgreSQL", List.of("we\"ird")))
                .contains("\"we\"\"ird\"::text"));
        assertTrue(((String) m.invoke(service, "SQLServer", List.of("we]ird")))
                .contains("[we]]ird]"));
    }
}
