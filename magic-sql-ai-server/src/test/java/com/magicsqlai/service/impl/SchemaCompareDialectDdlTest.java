package com.magicsqlai.service.impl;

import com.magicsqlai.vo.SchemaCompareResultVO;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * SchemaCompareServiceImpl 的方言级 DDL 单测。
 *
 * 既有 SchemaCompareServiceImplTest 只在 MYSQL 口径下验证外键差异，
 * 而结构对比生成的建表 / 改列 SQL 是要真的丢到目标库执行的（数据库节点右键的
 * 「结构对比 → 同步」链路），四个主流方言的语法差异这里逐条钉住：
 *
 *  - 引用风格：MySQL 反引号 / PG+Oracle 双引号 / SQLServer 方括号
 *  - 改列语法：MySQL MODIFY COLUMN / PG ALTER COLUMN ... TYPE / 其余 ALTER COLUMN
 *  - 删外键语法：MySQL DROP FOREIGN KEY / 其余 DROP CONSTRAINT
 *  - Oracle 列定义：DEFAULT 必须在 NOT NULL 之前（否则 ORA-00907）
 */
class SchemaCompareDialectDdlTest {

    private final SchemaCompareServiceImpl service = new SchemaCompareServiceImpl(null, null);

    // ── helpers ─────────────────────────────────────────────────────────────

    private TableVO.ColumnVO col(String name, String type, boolean nullable, String defaultValue, boolean pk) {
        TableVO.ColumnVO c = new TableVO.ColumnVO();
        c.setColumnName(name);
        c.setDataType(type);
        c.setNullable(nullable);
        c.setDefaultValue(defaultValue);
        c.setPrimaryKey(pk);
        return c;
    }

    private TableVO.ForeignKeyVO fk(String constraint, String col, String refTable, String refCol) {
        TableVO.ForeignKeyVO f = new TableVO.ForeignKeyVO();
        f.setConstraintName(constraint);
        f.setColumnName(col);
        f.setReferencedTableName(refTable);
        f.setReferencedColumnName(refCol);
        return f;
    }

    private TableVO tableOf(List<TableVO.ColumnVO> columns, List<TableVO.ForeignKeyVO> fks) {
        TableVO t = new TableVO();
        t.setTableName("emp");
        t.setColumns(columns);
        t.setIndices(List.of());
        t.setForeignKeys(fks);
        return t;
    }

    private String createTableSql(TableVO table, String dbType) throws Exception {
        Method m = SchemaCompareServiceImpl.class.getDeclaredMethod(
                "generateCreateTableSql", TableVO.class, String.class);
        m.setAccessible(true);
        return (String) m.invoke(service, table, dbType);
    }

    private SchemaCompareResultVO.TableDiff compare(TableVO src, TableVO tgt, String dbType) throws Exception {
        Method m = SchemaCompareServiceImpl.class.getDeclaredMethod(
                "compareTables", String.class, TableVO.class, TableVO.class, String.class);
        m.setAccessible(true);
        return (SchemaCompareResultVO.TableDiff) m.invoke(service, "emp", src, tgt, dbType);
    }

    /** 非空 + 有默认值的列 —— 正是 Oracle 上会踩 ORA-00907 的形态。 */
    private TableVO notNullWithDefaultTable() {
        return tableOf(List.of(
                col("id", "INT", false, null, true),
                col("status", "INT", false, "0", false)), List.of());
    }

    // ── Oracle：DEFAULT 在 NOT NULL 之前 ─────────────────────────────────────

    @ParameterizedTest
    @ValueSource(strings = {"Oracle", "DM", "OCEANBASE_ORACLE"})
    void oracleFamily_createTable_putsDefaultBeforeNotNull(String dbType) throws Exception {
        String sql = createTableSql(notNullWithDefaultTable(), dbType);
        assertTrue(sql.contains("DEFAULT 0 NOT NULL"), dbType + " 应 DEFAULT 在前: " + sql);
        assertFalse(sql.contains("NOT NULL DEFAULT"), dbType + " 会抛 ORA-00907: " + sql);
    }

    @ParameterizedTest
    @CsvSource({"MySQL", "PostgreSQL", "SQLServer"})
    void otherDialects_createTable_keepNotNullBeforeDefault(String dbType) throws Exception {
        String sql = createTableSql(notNullWithDefaultTable(), dbType);
        assertTrue(sql.contains("NOT NULL DEFAULT 0"), dbType + ": " + sql);
    }

    // ── 引用风格 ─────────────────────────────────────────────────────────────

    @Test
    void createTable_quotesIdentifiersPerDialect() throws Exception {
        TableVO t = notNullWithDefaultTable();
        assertTrue(createTableSql(t, "MySQL").contains("CREATE TABLE `emp`"));
        assertTrue(createTableSql(t, "PostgreSQL").contains("CREATE TABLE \"emp\""));
        assertTrue(createTableSql(t, "Oracle").contains("CREATE TABLE \"emp\""));
        assertTrue(createTableSql(t, "SQLServer").contains("CREATE TABLE [emp]"));
    }

    @Test
    void createTable_emitsPrimaryKeyClauseWithDialectQuoting() throws Exception {
        assertTrue(createTableSql(notNullWithDefaultTable(), "MySQL").contains("PRIMARY KEY (`id`)"));
        assertTrue(createTableSql(notNullWithDefaultTable(), "SQLServer").contains("PRIMARY KEY ([id])"));
    }

    // ── 改列语法：三种方言三种写法 ─────────────────────────────────────────────

    @ParameterizedTest
    @CsvSource({
            "MySQL,      MODIFY COLUMN `status` BIGINT",
            "PostgreSQL, ALTER COLUMN \"status\" TYPE BIGINT",
            "Oracle,     ALTER COLUMN \"status\" BIGINT",
            "SQLServer,  ALTER COLUMN [status] BIGINT",
    })
    void modifyColumn_usesDialectSpecificSyntax(String dbType, String expected) throws Exception {
        TableVO src = tableOf(List.of(col("id", "INT", false, null, true),
                col("status", "BIGINT", true, null, false)), List.of());
        TableVO tgt = tableOf(List.of(col("id", "INT", false, null, true),
                col("status", "INT", true, null, false)), List.of());

        SchemaCompareResultVO.TableDiff diff = compare(src, tgt, dbType);

        assertEquals(SchemaCompareResultVO.DiffType.MODIFIED, diff.getType());
        assertTrue(diff.getAlterSql().contains(expected.trim()),
                dbType + " 期望包含 [" + expected.trim() + "]，实际:\n" + diff.getAlterSql());
    }

    /** PG 的 ALTER COLUMN 必须带 TYPE 关键字，漏了就是语法错。 */
    @Test
    void postgres_modifyColumn_requiresTypeKeyword() throws Exception {
        TableVO src = tableOf(List.of(col("status", "BIGINT", true, null, false)), List.of());
        TableVO tgt = tableOf(List.of(col("status", "INT", true, null, false)), List.of());
        String sql = compare(src, tgt, "PostgreSQL").getAlterSql();
        assertTrue(sql.contains("TYPE BIGINT"), sql);
        assertFalse(sql.contains("MODIFY COLUMN"), "PG 没有 MODIFY COLUMN: " + sql);
    }

    // ── 删外键语法：MySQL 与标准 SQL 不同 ─────────────────────────────────────

    @ParameterizedTest
    @CsvSource({
            "MySQL,      DROP FOREIGN KEY `fk_dept`",
            "PostgreSQL, DROP CONSTRAINT \"fk_dept\"",
            "Oracle,     DROP CONSTRAINT \"fk_dept\"",
            "SQLServer,  DROP CONSTRAINT [fk_dept]",
    })
    void dropForeignKey_usesDialectSpecificKeyword(String dbType, String expected) throws Exception {
        List<TableVO.ColumnVO> cols = List.of(col("id", "INT", false, null, true),
                col("dept_id", "INT", true, null, false));
        TableVO src = tableOf(cols, List.of());
        TableVO tgt = tableOf(cols, List.of(fk("fk_dept", "dept_id", "dept", "id")));

        String sql = compare(src, tgt, dbType).getAlterSql();

        assertTrue(sql.contains(expected.trim()),
                dbType + " 期望包含 [" + expected.trim() + "]，实际:\n" + sql);
    }

    @ParameterizedTest
    @CsvSource({"PostgreSQL", "Oracle", "SQLServer"})
    void nonMysqlDialects_neverEmitDropForeignKeyKeyword(String dbType) throws Exception {
        List<TableVO.ColumnVO> cols = List.of(col("dept_id", "INT", true, null, false));
        TableVO src = tableOf(cols, List.of());
        TableVO tgt = tableOf(cols, List.of(fk("fk_dept", "dept_id", "dept", "id")));
        String sql = compare(src, tgt, dbType).getAlterSql();
        assertFalse(sql.contains("DROP FOREIGN KEY"), dbType + " 只认 DROP CONSTRAINT: " + sql);
    }

    // ── 加列 / 删列 ──────────────────────────────────────────────────────────

    @ParameterizedTest
    @CsvSource({
            "MySQL,      ADD COLUMN `note`",
            "PostgreSQL, ADD COLUMN \"note\"",
            "Oracle,     ADD COLUMN \"note\"",
            "SQLServer,  ADD COLUMN [note]",
    })
    void addColumn_quotesPerDialect(String dbType, String expected) throws Exception {
        TableVO src = tableOf(List.of(col("id", "INT", false, null, true),
                col("note", "VARCHAR", true, null, false)), List.of());
        TableVO tgt = tableOf(List.of(col("id", "INT", false, null, true)), List.of());
        String sql = compare(src, tgt, dbType).getAlterSql();
        assertTrue(sql.contains(expected.trim()), dbType + ": " + sql);
    }

    @Test
    void identicalTables_reportedUnchangedAcrossDialects() throws Exception {
        for (String dbType : List.of("MySQL", "PostgreSQL", "Oracle", "SQLServer")) {
            TableVO t = notNullWithDefaultTable();
            assertEquals(SchemaCompareResultVO.DiffType.UNCHANGED, compare(t, notNullWithDefaultTable(), dbType).getType(),
                    dbType + " 相同结构应判定 UNCHANGED");
        }
    }
}
