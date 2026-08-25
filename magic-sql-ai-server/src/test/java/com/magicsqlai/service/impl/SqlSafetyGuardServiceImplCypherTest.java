package com.magicsqlai.service.impl;

import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.service.analyzer.DruidSqlAnalyzer;
import com.magicsqlai.vo.SqlSafetyCheckVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Neo4j Cypher 只读识别与写关键词词法隔离。
 */
class SqlSafetyGuardServiceImplCypherTest {

    private SqlSafetyGuardServiceImpl guard;

    @BeforeEach
    void setUp() {
        SqlSafetyConfig config = new SqlSafetyConfig();
        config.setGuardEnabled(true);
        config.setReadOnlyDefault(true);
        guard = new SqlSafetyGuardServiceImpl(config, new DruidSqlAnalyzer());
    }

    @Test
    void supportedReadClausesAndPrefixesAreLowRiskReadOnly() {
        List.of(
                "RETURN 1",
                "MATCH (n:Person)",
                "OPTIONAL MATCH (n:Person) RETURN n",
                "WITH 1 AS value RETURN value",
                "UNWIND [1, 2] AS value RETURN value",
                "SHOW INDEXES",
                "EXPLAIN MATCH (n) RETURN n",
                "PROFILE OPTIONAL MATCH (n) RETURN n",
                "USE neo4j MATCH (n) RETURN n",
                "USE analytics RETURN 1",
                "CYPHER runtime=slotted MATCH (n) RETURN n",
                "CYPHER runtime=slotted expressionEngine=interpreted RETURN 1",
                "EXPLAIN CYPHER runtime=slotted MATCH (n) RETURN n",
                "/* SET INSERT */ CYPHER runtime=slotted MATCH (n) RETURN n"
        ).forEach(this::assertLowRiskReadOnly);
    }

    @Test
    void commentsStringsAndBackticksHideWriteKeywordsAndCall() {
        String hiddenKeywords = "CREATE MERGE INSERT SET REMOVE DELETE DETACH DROP ALTER RENAME CALL "
                + "DENY GRANT REVOKE START DATABASE STOP DATABASE ENABLE SERVER DEALLOCATE";
        List.of(
                "// " + hiddenKeywords + "\nRETURN 1",
                "/* " + hiddenKeywords + " */ MATCH (n) RETURN n",
                "MATCH (n) // " + hiddenKeywords + "\nRETURN n",
                "RETURN '" + hiddenKeywords + "' AS text",
                "RETURN \"" + hiddenKeywords + "\" AS text",
                "MATCH (n:`" + hiddenKeywords + "`) RETURN n",
                "RETURN 'escaped \\' DELETE' AS text",
                "MATCH (n:`escaped `` DROP`) RETURN n"
        ).forEach(this::assertLowRiskReadOnly);
    }

    @Test
    void realWriteKeywordsAreBlockedByReadOnlyPolicy() {
        List.of(
                "CREATE (n:Person)",
                "MERGE (n:Person {id: 1}) RETURN n",
                "INSERT (n:Person {id: 1}) RETURN n",
                "MATCH (n) SET n.age = 1 RETURN n",
                "MATCH (n) REMOVE n.age RETURN n",
                "MATCH (n) DELETE n",
                "MATCH (n) DETACH DELETE n"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("MEDIUM", result.getRiskLevel(), cypher);
            assertEquals("当前策略为只读模式，写入语句默认禁止", result.getReason(), cypher);
        });
    }

    @Test
    void unknownStatementsFailClosedInReadOnlyMode() {
        List.of(
                "LOAD CSV FROM 'file:///people.csv' AS row RETURN row",
                "FOREACH (value IN [1, 2] | SET value = value)",
                "NOT_A_CYPHER_STATEMENT"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("MEDIUM", result.getRiskLevel(), cypher);
        });
    }

    @Test
    void databasePrivilegeAndServerManagementCommandsAreBlocked() {
        List.of(
                "DENY MATCH {*} ON GRAPH neo4j TO reader",
                "GRANT ROLE reader TO user",
                "REVOKE ACCESS ON DATABASE neo4j FROM reader",
                "START DATABASE neo4j",
                "STOP DATABASE neo4j",
                "ENABLE SERVER 'server-1'",
                "DEALLOCATE DATABASES FROM SERVER 'server-1'",
                "TERMINATE TRANSACTIONS 'transaction-1'"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("HIGH", result.getRiskLevel(), cypher);
        });
    }

    @Test
    void explainAndProfileWritesAreBlockedConservatively() {
        List.of(
                "EXPLAIN CREATE (n:Person)",
                "EXPLAIN MATCH (n) SET n.reviewed = true RETURN n",
                "EXPLAIN INSERT (n:Person {id: 1})",
                "PROFILE CREATE (n:Person)",
                "PROFILE MATCH (n) DELETE n",
                "PROFILE INSERT (n:Person {id: 1})"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("MEDIUM", result.getRiskLevel(), cypher);
            assertEquals("当前策略为只读模式，写入语句默认禁止", result.getReason(), cypher);
        });
    }

    @Test
    void explainCannotBypassWritesOrAdminCommandsInLaterStatements() {
        List.of(
                "EXPLAIN MATCH (n) RETURN n; MATCH (m) SET m.reviewed = true RETURN m",
                "EXPLAIN RETURN 1; INSERT (n:Person {id: 1})",
                "EXPLAIN CYPHER runtime=slotted MATCH (n) RETURN n; MATCH (m) DELETE m",
                "USE neo4j MATCH (n) RETURN n; MATCH (m) SET m.flag = true"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("MEDIUM", result.getRiskLevel(), cypher);
            assertEquals("当前策略为只读模式，写入语句默认禁止", result.getReason(), cypher);
        });

        List.of(
                "EXPLAIN MATCH (n) RETURN n; STOP DATABASE neo4j",
                "EXPLAIN RETURN 1; ENABLE SERVER 'server-1'",
                "EXPLAIN MATCH (n) RETURN n; GRANT ROLE reader TO user"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("HIGH", result.getRiskLevel(), cypher);
        });
    }

    @Test
    void realDropRemainsHighRisk() {
        SqlSafetyCheckVO result = guard.inspect("DROP INDEX idx_name", "NEO4J");

        assertFalse(result.isSafe());
        assertFalse(result.isReadOnly());
        assertEquals("HIGH", result.getRiskLevel());
        assertEquals("检测到高危关键词（DROP/TRUNCATE/GRANT/REVOKE/BACKUP/RESTORE/SHUTDOWN/KILL/FLUSH）",
                result.getReason());
    }

    @Test
    void opaqueCallRemainsHighRiskWhereverItAppears() {
        List.of(
                "CALL db.labels()",
                "MATCH (n) CALL { WITH n RETURN n } RETURN n"
        ).forEach(cypher -> {
            SqlSafetyCheckVO result = guard.inspect(cypher, "NEO4J");
            assertFalse(result.isSafe(), cypher);
            assertFalse(result.isReadOnly(), cypher);
            assertEquals("HIGH", result.getRiskLevel(), cypher);
            assertEquals("CALL/EXEC/EXECUTE 调用存储过程或函数，无法检测其内部是否包含高危操作，默认按高危处理",
                    result.getReason(), cypher);
        });
    }

    @Test
    void displayNameAndCaseInsensitiveDbTypeAreRecognized() {
        assertLowRiskReadOnly("RETURN 1", "neo4j");
        assertLowRiskReadOnly("RETURN 1", "Neo4j");
    }

    @Test
    void nonCypherDbTypeBehaviorIsUnchanged() {
        SqlSafetyCheckVO result = guard.inspect("RETURN 1", "MYSQL");
        assertFalse(result.isReadOnly());
    }

    @Test
    void nullDbTypeBehaviorIsUnchanged() {
        SqlSafetyCheckVO result = guard.inspect("RETURN 1", (String) null);
        assertFalse(result.isReadOnly());
    }

    private void assertLowRiskReadOnly(String cypher) {
        assertLowRiskReadOnly(cypher, "NEO4J");
    }

    private void assertLowRiskReadOnly(String cypher, String dbType) {
        SqlSafetyCheckVO result = guard.inspect(cypher, dbType);
        assertTrue(result.isSafe(), cypher);
        assertTrue(result.isReadOnly(), cypher);
        assertEquals("LOW", result.getRiskLevel(), cypher);
        assertEquals("只读语句，可执行", result.getReason(), cypher);
    }
}
