package com.magicsqlai.service.analyzer;

import com.alibaba.druid.DbType;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class P1SqlAnalyzerAndSplitterTest {

    @Test
    void mapsP1ParsersBySqlDialectRatherThanWireProtocolAlone() throws Exception {
        DruidSqlAnalyzer analyzer = new DruidSqlAnalyzer();
        Method method = DruidSqlAnalyzer.class.getDeclaredMethod("mapDbType", String.class);
        method.setAccessible(true);

        for (String type : List.of("SELECTDB", "GOLDENDB", "TDSQL", "POLARDB", "GREATSQL", "MANTICORE")) {
            assertEquals(DbType.mysql, method.invoke(analyzer, type), type);
        }
        for (String type : List.of("CLOUDBERRY", "KWDB")) {
            assertEquals(DbType.postgresql, method.invoke(analyzer, type), type);
        }
        assertEquals(DbType.other, method.invoke(analyzer, "QUESTDB"));
        assertEquals(DbType.other, method.invoke(analyzer, "IOTDB"));
        assertEquals(DbType.presto, method.invoke(analyzer, "TRINO"));
        assertEquals(DbType.hive, method.invoke(analyzer, "SPARK"));
    }

    @Test
    void enablesDelimiterOnlyForConfirmedMysqlScriptDialects() {
        SqlScriptSplitter splitter = new SqlScriptSplitter();
        String routine = "DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END$$\nDELIMITER ;";

        assertEquals(1, splitter.split("GOLDENDB", routine).size());
        assertEquals(1, splitter.split("TDSQL", routine).size());

        String unsupported = "DELIMITER $$\n  SELECT 1; SELECT 2;\nDELIMITER ;\nSELECT 3;";
        assertEquals(List.of("SELECT 1", "SELECT 2", "SELECT 3"),
                splitter.split("SELECTDB", unsupported));
        assertEquals(List.of("SELECT 1", "SELECT 2", "SELECT 3"),
                splitter.split("MANTICORE", unsupported));
    }

    @Test
    void keepsQuestDbGenericWhileCloudberryAndKwdbProtectDollarQuotedBodies() {
        SqlScriptSplitter splitter = new SqlScriptSplitter();
        String script = "SELECT $tag$a;b$tag$; SELECT 2";

        assertEquals(2, splitter.split("CLOUDBERRY", script).size());
        assertEquals(2, splitter.split("KWDB", script).size());
        assertEquals(3, splitter.split("QUESTDB", script).size());
    }

    @Test
    void mysqlWireP1DialectsStillHonorBackslashEscapedQuotes() {
        SqlScriptSplitter splitter = new SqlScriptSplitter();
        String script = "SELECT 'a\\';b'; SELECT 2";

        assertEquals(2, splitter.split("SELECTDB", script).size());
        assertEquals(2, splitter.split("MANTICORE", script).size());
    }
}
