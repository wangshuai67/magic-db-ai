package com.magicsqlai.common;

import com.magicsqlai.vo.SqlRewriteResultVO;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * SQL 语法兼容性改写规则引擎。
 *
 * <p>规则分两类：
 * <ul>
 *   <li><b>可改写规则</b>（rewritable=true）：机械替换即可得到正确语法，直接改写并记录。</li>
 *   <li><b>仅检测规则</b>（rewritable=false）：无法用正则安全改写（如 DECODE、CONNECT BY、(+) 外连接），
 *       只报告问题并标记需人工处理，<b>不修改 SQL</b>。这样输出的 SQL 始终语法完整，
 *       而不是被占位符污染的半成品。</li>
 * </ul>
 */
public class SqlRewriteRules {

    /**
     * 改写规则定义
     *
     * @param name        规则标识
     * @param pattern     匹配模式
     * @param replacement 替换串（仅 rewritable=true 时使用）
     * @param confidence  置信度 HIGH / MEDIUM / LOW
     * @param description 人类可读说明
     * @param rewritable  是否执行替换；false 表示仅检测上报
     */
    public record Rule(
            String name,
            Pattern pattern,
            String replacement,
            String confidence,
            String description,
            boolean rewritable
    ) {
        /** 可安全机械改写的规则 */
        static Rule of(String name, String regex, String replacement, String confidence, String description) {
            return new Rule(name, Pattern.compile(regex, Pattern.CASE_INSENSITIVE),
                    replacement, confidence, description, true);
        }

        /** 仅检测、不改写的规则 */
        static Rule detect(String name, String regex, String confidence, String description) {
            return new Rule(name, Pattern.compile(regex, Pattern.CASE_INSENSITIVE),
                    null, confidence, description, false);
        }
    }

    // ── Oracle/DM -> MySQL/OceanBase(MySQL 模式) ─────────────────────────────
    private static final List<Rule> ORACLE_TO_MYSQL = List.of(
            Rule.of("NVL", "\\bNVL\\s*\\(", "IFNULL(", "HIGH", "NVL() -> IFNULL()"),
            Rule.of("SYSDATE", "\\bSYSDATE\\b", "NOW()", "HIGH", "SYSDATE -> NOW()"),
            Rule.of("SYSTIMESTAMP", "\\bSYSTIMESTAMP\\b", "CURRENT_TIMESTAMP", "HIGH", "SYSTIMESTAMP -> CURRENT_TIMESTAMP"),
            Rule.of("DUAL", "\\s+FROM\\s+DUAL\\b", "", "HIGH", "移除 FROM DUAL"),
            Rule.of("SUBSTR", "\\bSUBSTR\\s*\\(", "SUBSTRING(", "HIGH", "SUBSTR() -> SUBSTRING()"),
            Rule.of("TO_CHAR_YMD", "\\bTO_CHAR\\s*\\(([^,()]+),\\s*'YYYY-MM-DD'\\s*\\)",
                    "DATE_FORMAT($1, '%Y-%m-%d')", "MEDIUM", "TO_CHAR(日期,'YYYY-MM-DD') -> DATE_FORMAT()"),
            Rule.of("TO_DATE_YMD", "\\bTO_DATE\\s*\\(([^,()]+),\\s*'YYYY-MM-DD'\\s*\\)",
                    "STR_TO_DATE($1, '%Y-%m-%d')", "MEDIUM", "TO_DATE(串,'YYYY-MM-DD') -> STR_TO_DATE()"),
            Rule.of("VARCHAR2", "\\bN?VARCHAR2\\s*\\(", "VARCHAR(", "HIGH", "VARCHAR2/NVARCHAR2 -> VARCHAR"),
            Rule.of("CLOB", "\\bN?CLOB\\b", "LONGTEXT", "HIGH", "CLOB/NCLOB -> LONGTEXT"),
            Rule.of("BLOB_ORA", "\\bBLOB\\b", "LONGBLOB", "HIGH", "BLOB -> LONGBLOB"),
            Rule.detect("DECODE", "\\bDECODE\\s*\\(", "LOW",
                    "DECODE() 无法机械转换，需手工改写为 CASE WHEN ... END"),
            Rule.detect("ROWNUM", "\\bROWNUM\\b", "LOW",
                    "ROWNUM 需改写为 LIMIT，分页语义与嵌套子查询位置相关，需人工确认"),
            Rule.detect("CONCAT_PIPE", "\\|\\|", "LOW",
                    "|| 字符串连接在 MySQL 模式下含义不同，需改写为 CONCAT()"),
            Rule.detect("CONNECT_BY", "\\bCONNECT\\s+BY\\b", "LOW",
                    "CONNECT BY 层次查询需改写为递归 CTE（OceanBase 4.x / MySQL 8.0 起支持 WITH RECURSIVE）"),
            Rule.detect("OUTER_JOIN_PLUS", "\\(\\+\\)", "LOW",
                    "Oracle (+) 外连接语法需改写为标准 LEFT/RIGHT OUTER JOIN"),
            Rule.detect("PACKAGE", "\\bCREATE\\s+(OR\\s+REPLACE\\s+)?PACKAGE\\b", "LOW",
                    "MySQL 模式无 PACKAGE 概念，需拆分为独立存储过程/函数"),
            Rule.detect("MERGE", "\\bMERGE\\s+INTO\\b", "MEDIUM",
                    "MERGE INTO 需改写为 INSERT ... ON DUPLICATE KEY UPDATE")
    );

    // ── MySQL/OceanBase(MySQL 模式) -> Oracle/DM ─────────────────────────────
    private static final List<Rule> MYSQL_TO_ORACLE = List.of(
            Rule.of("BACKTICK", "`([^`]+)`", "\"$1\"", "HIGH", "反引号标识符 -> 双引号"),
            Rule.of("IFNULL", "\\bIFNULL\\s*\\(", "NVL(", "HIGH", "IFNULL() -> NVL()"),
            Rule.of("NOW", "\\bNOW\\s*\\(\\s*\\)", "SYSDATE", "HIGH", "NOW() -> SYSDATE"),
            Rule.of("CURDATE", "\\bCURDATE\\s*\\(\\s*\\)", "TRUNC(SYSDATE)", "HIGH", "CURDATE() -> TRUNC(SYSDATE)"),
            Rule.of("SUBSTRING", "\\bSUBSTRING\\s*\\(", "SUBSTR(", "HIGH", "SUBSTRING() -> SUBSTR()"),
            Rule.of("DATE_FORMAT_YMD", "\\bDATE_FORMAT\\s*\\(([^,()]+),\\s*'%Y-%m-%d'\\s*\\)",
                    "TO_CHAR($1, 'YYYY-MM-DD')", "MEDIUM", "DATE_FORMAT() -> TO_CHAR()"),
            Rule.of("DATETIME", "\\bDATETIME\\b", "TIMESTAMP", "HIGH", "DATETIME -> TIMESTAMP"),
            Rule.of("TEXT_TYPES", "\\b(LONG|MEDIUM|TINY)?TEXT\\b", "CLOB", "HIGH", "*TEXT -> CLOB"),
            Rule.of("BLOB_TYPES", "\\b(LONG|MEDIUM|TINY)BLOB\\b", "BLOB", "HIGH", "*BLOB -> BLOB"),
            Rule.of("ENGINE", "\\s*\\bENGINE\\s*=\\s*\\w+", "", "HIGH", "移除 ENGINE 子句"),
            Rule.of("CHARSET", "\\s*\\bDEFAULT\\s+CHARSET\\s*=\\s*\\w+", "", "HIGH", "移除 DEFAULT CHARSET 子句"),
            Rule.detect("LIMIT", "\\bLIMIT\\s+\\d+", "MEDIUM",
                    "LIMIT 需改写为 ROWNUM 子查询（DM7/Oracle 11g）或 OFFSET..FETCH（DM8/Oracle 12c+）"),
            Rule.detect("AUTO_INCREMENT", "\\bAUTO_INCREMENT\\b", "MEDIUM",
                    "AUTO_INCREMENT 需改为 IDENTITY（DM8/Oracle 12c+）或 序列+触发器（DM7/Oracle 11g）"),
            Rule.detect("GROUP_CONCAT", "\\bGROUP_CONCAT\\s*\\(", "LOW",
                    "GROUP_CONCAT() 需改写为 LISTAGG(...) WITHIN GROUP (ORDER BY ...)，分隔符语法不同"),
            Rule.detect("ON_DUP_KEY", "\\bON\\s+DUPLICATE\\s+KEY\\s+UPDATE\\b", "LOW",
                    "ON DUPLICATE KEY UPDATE 需改写为 MERGE INTO"),
            Rule.detect("UNSIGNED", "\\bUNSIGNED\\b", "MEDIUM",
                    "Oracle/DM 无 UNSIGNED，需改为带 CHECK 约束的 NUMBER"),
            Rule.detect("ENUM_SET", "\\b(ENUM|SET)\\s*\\(", "LOW",
                    "ENUM/SET 需改为带 CHECK 约束的 VARCHAR2"),
            Rule.detect("INSERT_IGNORE", "\\bINSERT\\s+IGNORE\\b", "MEDIUM",
                    "INSERT IGNORE 需改写为 MERGE INTO 或错误日志表 (LOG ERRORS)")
    );

    // ── SQL Server -> PostgreSQL/Kingbase/openGauss ──────────────────────────
    private static final List<Rule> SQLSERVER_TO_PG = List.of(
            Rule.of("BRACKET_QUOTE", "\\[([^\\]\\[]+)\\]", "\"$1\"", "HIGH", "方括号标识符 -> 双引号"),
            Rule.of("ISNULL", "\\bISNULL\\s*\\(", "COALESCE(", "HIGH", "ISNULL() -> COALESCE()"),
            Rule.of("GETUTCDATE", "\\bGETUTCDATE\\s*\\(\\s*\\)", "(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')", "HIGH", "GETUTCDATE() -> CURRENT_TIMESTAMP AT TIME ZONE 'UTC'"),
            Rule.of("GETDATE", "\\bGETDATE\\s*\\(\\s*\\)", "CURRENT_TIMESTAMP", "HIGH", "GETDATE() -> CURRENT_TIMESTAMP"),
            Rule.of("LEN", "\\bLEN\\s*\\(", "LENGTH(", "HIGH", "LEN() -> LENGTH()"),
            Rule.of("NVARCHAR_MAX", "\\bNVARCHAR\\s*\\(\\s*MAX\\s*\\)", "TEXT", "HIGH", "NVARCHAR(MAX) -> TEXT"),
            Rule.of("VARCHAR_MAX", "\\bVARCHAR\\s*\\(\\s*MAX\\s*\\)", "TEXT", "HIGH", "VARCHAR(MAX) -> TEXT"),
            Rule.of("NVARCHAR", "\\bNVARCHAR\\s*\\(", "VARCHAR(", "HIGH", "NVARCHAR -> VARCHAR"),
            Rule.of("DATETIME2", "\\bDATETIME2\\s*(\\(\\s*\\d+\\s*\\))?", "TIMESTAMP", "MEDIUM", "DATETIME2 -> TIMESTAMP（小数秒精度上限降为 6 位）"),
            Rule.of("UNIQUEIDENTIFIER", "\\bUNIQUEIDENTIFIER\\b", "UUID", "HIGH", "UNIQUEIDENTIFIER -> UUID"),
            Rule.of("BIT_TYPE", "\\bBIT\\b", "BOOLEAN", "MEDIUM", "BIT -> BOOLEAN"),
            Rule.of("IDENTITY_SPEC", "\\bIDENTITY\\s*\\(\\s*\\d+\\s*,\\s*\\d+\\s*\\)",
                    "GENERATED BY DEFAULT AS IDENTITY", "MEDIUM", "IDENTITY(m,n) -> GENERATED BY DEFAULT AS IDENTITY"),
            Rule.detect("TOP", "\\bSELECT\\s+(DISTINCT\\s+)?TOP\\s+\\d+", "MEDIUM",
                    "TOP n 需改写为末尾 LIMIT n；含 WITH TIES / PERCENT 需人工处理"),
            Rule.detect("PLUS_CONCAT", "'\\s*\\+|\\+\\s*'", "LOW",
                    "+ 字符串连接需改为 ||，需人工区分数值加法"),
            Rule.detect("OUTPUT", "\\bOUTPUT\\s+(INSERTED|DELETED)\\.", "LOW",
                    "OUTPUT INSERTED/DELETED 需改写为 RETURNING 子句"),
            Rule.detect("PIVOT", "\\b(UN)?PIVOT\\b", "LOW",
                    "PIVOT/UNPIVOT 需改写为 CASE WHEN 聚合或 crosstab()"),
            Rule.detect("TSQL_VAR", "@\\w+", "LOW",
                    "T-SQL @变量需改写为 PL/pgSQL DECLARE 声明段变量"),
            Rule.detect("TEMP_TABLE", "#\\w+", "LOW",
                    "T-SQL #临时表需改写为 CREATE TEMPORARY TABLE"),
            Rule.detect("TRY_CATCH", "\\bBEGIN\\s+(TRY|CATCH)\\b", "LOW",
                    "TRY...CATCH 需改写为 BEGIN ... EXCEPTION WHEN OTHERS THEN"),
            Rule.detect("RAISERROR", "\\bRAISERROR\\b|\\bTHROW\\b", "LOW",
                    "RAISERROR/THROW 需改写为 RAISE EXCEPTION"),
            Rule.detect("DATEPART", "\\bDATE(PART|ADD|DIFF)\\s*\\(", "LOW",
                    "DATEPART/DATEADD/DATEDIFF 需改写为 EXTRACT / interval 运算")
    );

    // ── SQL Server -> Oracle/DM/OceanBase(Oracle 模式) ───────────────────────
    private static final List<Rule> SQLSERVER_TO_ORACLE = List.of(
            Rule.of("BRACKET_QUOTE", "\\[([^\\]\\[]+)\\]", "\"$1\"", "HIGH", "方括号标识符 -> 双引号"),
            Rule.of("ISNULL", "\\bISNULL\\s*\\(", "NVL(", "HIGH", "ISNULL() -> NVL()"),
            Rule.of("GETDATE", "\\bGET(UTC)?DATE\\s*\\(\\s*\\)", "SYSDATE", "HIGH", "GETDATE()/GETUTCDATE() -> SYSDATE"),
            Rule.of("LEN", "\\bLEN\\s*\\(", "LENGTH(", "HIGH", "LEN() -> LENGTH()"),
            Rule.of("NVARCHAR_MAX", "\\bNVARCHAR\\s*\\(\\s*MAX\\s*\\)", "NCLOB", "HIGH", "NVARCHAR(MAX) -> NCLOB"),
            Rule.of("VARCHAR_MAX", "\\bVARCHAR\\s*\\(\\s*MAX\\s*\\)", "CLOB", "HIGH", "VARCHAR(MAX) -> CLOB"),
            Rule.of("NVARCHAR", "\\bNVARCHAR\\s*\\(", "NVARCHAR2(", "HIGH", "NVARCHAR -> NVARCHAR2"),
            Rule.of("VARCHAR_N", "\\bVARCHAR\\s*\\(", "VARCHAR2(", "HIGH", "VARCHAR -> VARCHAR2"),
            Rule.of("DATETIME2", "\\bDATETIME2\\s*(\\(\\s*\\d+\\s*\\))?", "TIMESTAMP", "MEDIUM", "DATETIME2 -> TIMESTAMP"),
            Rule.of("DATETIME_SS", "\\b(SMALL)?DATETIME\\b", "DATE", "MEDIUM", "DATETIME/SMALLDATETIME -> DATE（Oracle DATE 含时分秒）"),
            Rule.of("BIT_TYPE", "\\bBIT\\b", "NUMBER(1)", "MEDIUM", "BIT -> NUMBER(1)"),
            Rule.of("UNIQUEIDENTIFIER", "\\bUNIQUEIDENTIFIER\\b", "VARCHAR2(36)", "MEDIUM", "UNIQUEIDENTIFIER -> VARCHAR2(36)"),
            Rule.detect("TOP", "\\bSELECT\\s+(DISTINCT\\s+)?TOP\\s+\\d+", "MEDIUM",
                    "TOP n 需改写为 ROWNUM 子查询（DM7/11g）或 FETCH FIRST n ROWS ONLY（DM8/12c+）"),
            Rule.detect("IDENTITY_SPEC", "\\bIDENTITY\\s*\\(\\s*\\d+\\s*,\\s*\\d+\\s*\\)", "MEDIUM",
                    "IDENTITY 需改为 GENERATED AS IDENTITY（DM8/12c+）或 序列+触发器（DM7/11g）"),
            Rule.detect("PLUS_CONCAT", "'\\s*\\+|\\+\\s*'", "LOW",
                    "+ 字符串连接需改为 ||，需人工区分数值加法"),
            Rule.detect("OUTPUT", "\\bOUTPUT\\s+(INSERTED|DELETED)\\.", "LOW",
                    "OUTPUT INSERTED/DELETED 需改写为 RETURNING INTO"),
            Rule.detect("PIVOT", "\\b(UN)?PIVOT\\b", "LOW",
                    "PIVOT/UNPIVOT 语法与 Oracle 不完全一致，需人工核对"),
            Rule.detect("TSQL_VAR", "@\\w+", "LOW",
                    "T-SQL @变量需改写为 PL/SQL DECLARE 声明段变量"),
            Rule.detect("TEMP_TABLE", "#\\w+", "LOW",
                    "T-SQL #临时表需改写为 GLOBAL TEMPORARY TABLE"),
            Rule.detect("TRY_CATCH", "\\bBEGIN\\s+(TRY|CATCH)\\b", "LOW",
                    "TRY...CATCH 需改写为 EXCEPTION WHEN OTHERS THEN"),
            Rule.detect("RAISERROR", "\\bRAISERROR\\b|\\bTHROW\\b", "LOW",
                    "RAISERROR/THROW 需改写为 RAISE_APPLICATION_ERROR"),
            Rule.detect("DATEPART", "\\bDATE(PART|ADD|DIFF)\\s*\\(", "LOW",
                    "DATEPART/DATEADD/DATEDIFF 需改写为 EXTRACT / 日期算术")
    );

    // ── SQL Server -> MySQL/OceanBase(MySQL 模式) ────────────────────────────
    private static final List<Rule> SQLSERVER_TO_MYSQL = List.of(
            Rule.of("BRACKET_QUOTE", "\\[([^\\]\\[]+)\\]", "`$1`", "HIGH", "方括号标识符 -> 反引号"),
            Rule.of("ISNULL", "\\bISNULL\\s*\\(", "IFNULL(", "HIGH", "ISNULL() -> IFNULL()"),
            Rule.of("GETDATE", "\\bGETDATE\\s*\\(\\s*\\)", "NOW()", "HIGH", "GETDATE() -> NOW()"),
            Rule.of("GETUTCDATE", "\\bGETUTCDATE\\s*\\(\\s*\\)", "UTC_TIMESTAMP()", "HIGH", "GETUTCDATE() -> UTC_TIMESTAMP()"),
            Rule.of("LEN", "\\bLEN\\s*\\(", "CHAR_LENGTH(", "HIGH", "LEN() -> CHAR_LENGTH()"),
            Rule.of("NVARCHAR_MAX", "\\bNVARCHAR\\s*\\(\\s*MAX\\s*\\)", "LONGTEXT", "HIGH", "NVARCHAR(MAX) -> LONGTEXT"),
            Rule.of("VARCHAR_MAX", "\\bVARCHAR\\s*\\(\\s*MAX\\s*\\)", "LONGTEXT", "HIGH", "VARCHAR(MAX) -> LONGTEXT"),
            Rule.of("NVARCHAR", "\\bNVARCHAR\\s*\\(", "VARCHAR(", "HIGH", "NVARCHAR -> VARCHAR"),
            Rule.of("DATETIME2", "\\bDATETIME2\\s*\\(\\s*\\d+\\s*\\)", "DATETIME(6)", "MEDIUM", "DATETIME2(n) -> DATETIME(6)（精度上限 6 位）"),
            Rule.of("DATETIME2_PLAIN", "\\bDATETIME2\\b", "DATETIME(6)", "MEDIUM", "DATETIME2 -> DATETIME(6)"),
            Rule.of("BIT_TYPE", "\\bBIT\\b", "TINYINT(1)", "MEDIUM", "BIT -> TINYINT(1)"),
            Rule.of("UNIQUEIDENTIFIER", "\\bUNIQUEIDENTIFIER\\b", "CHAR(36)", "MEDIUM", "UNIQUEIDENTIFIER -> CHAR(36)"),
            Rule.of("IDENTITY_SPEC", "\\bIDENTITY\\s*\\(\\s*\\d+\\s*,\\s*\\d+\\s*\\)", "AUTO_INCREMENT", "MEDIUM", "IDENTITY(m,n) -> AUTO_INCREMENT（起始值需单独设置）"),
            Rule.detect("TOP", "\\bSELECT\\s+(DISTINCT\\s+)?TOP\\s+\\d+", "MEDIUM",
                    "TOP n 需改写为末尾 LIMIT n"),
            Rule.detect("PLUS_CONCAT", "'\\s*\\+|\\+\\s*'", "LOW",
                    "+ 字符串连接需改为 CONCAT()，需人工区分数值加法"),
            Rule.detect("OUTPUT", "\\bOUTPUT\\s+(INSERTED|DELETED)\\.", "LOW",
                    "MySQL 模式无 RETURNING，OUTPUT 子句需改为先查后写或触发器"),
            Rule.detect("PIVOT", "\\b(UN)?PIVOT\\b", "LOW",
                    "PIVOT/UNPIVOT 需改写为 CASE WHEN 聚合"),
            Rule.detect("TSQL_VAR", "@\\w+", "LOW",
                    "T-SQL @变量与 MySQL 用户变量语义不同（作用域/赋值），需人工改写"),
            Rule.detect("TEMP_TABLE", "#\\w+", "LOW",
                    "T-SQL #临时表需改写为 CREATE TEMPORARY TABLE"),
            Rule.detect("TRY_CATCH", "\\bBEGIN\\s+(TRY|CATCH)\\b", "LOW",
                    "TRY...CATCH 需改写为 DECLARE ... HANDLER"),
            Rule.detect("SEQUENCE", "\\bNEXT\\s+VALUE\\s+FOR\\b", "LOW",
                    "MySQL 模式无 SEQUENCE，NEXT VALUE FOR 需改为 AUTO_INCREMENT 或序列表模拟"),
            Rule.detect("MERGE", "\\bMERGE\\b", "LOW",
                    "MERGE 需改写为 INSERT ... ON DUPLICATE KEY UPDATE")
    );

    // ── Oracle/DM -> PostgreSQL/Kingbase/openGauss ───────────────────────────
    private static final List<Rule> ORACLE_TO_PG = List.of(
            Rule.of("NVL", "\\bNVL\\s*\\(", "COALESCE(", "HIGH", "NVL() -> COALESCE()"),
            Rule.of("SYSDATE", "\\bSYSDATE\\b", "CURRENT_TIMESTAMP", "HIGH", "SYSDATE -> CURRENT_TIMESTAMP"),
            Rule.of("SYSTIMESTAMP", "\\bSYSTIMESTAMP\\b", "CURRENT_TIMESTAMP", "HIGH", "SYSTIMESTAMP -> CURRENT_TIMESTAMP"),
            Rule.of("DUAL", "\\s+FROM\\s+DUAL\\b", "", "HIGH", "移除 FROM DUAL"),
            Rule.of("VARCHAR2", "\\bN?VARCHAR2\\s*\\(", "VARCHAR(", "HIGH", "VARCHAR2/NVARCHAR2 -> VARCHAR"),
            Rule.of("NUMBER_PS", "\\bNUMBER\\s*\\(", "NUMERIC(", "HIGH", "NUMBER(p,s) -> NUMERIC(p,s)"),
            Rule.of("CLOB", "\\bN?CLOB\\b", "TEXT", "HIGH", "CLOB/NCLOB -> TEXT"),
            Rule.of("BLOB", "\\bBLOB\\b", "BYTEA", "HIGH", "BLOB -> BYTEA"),
            Rule.detect("ROWNUM", "\\bROWNUM\\b", "MEDIUM",
                    "ROWNUM 需改写为 LIMIT / ROW_NUMBER() OVER ()，分页语义需人工确认"),
            Rule.detect("DECODE", "\\bDECODE\\s*\\(", "LOW",
                    "DECODE() 需改写为 CASE WHEN ... END（金仓/openGauss 的 Oracle 兼容模式下可保留）"),
            Rule.detect("CONNECT_BY", "\\bCONNECT\\s+BY\\b", "LOW",
                    "CONNECT BY 层次查询需改写为 WITH RECURSIVE"),
            Rule.detect("OUTER_JOIN_PLUS", "\\(\\+\\)", "LOW",
                    "Oracle (+) 外连接需改写为标准 LEFT/RIGHT OUTER JOIN"),
            Rule.detect("PACKAGE", "\\bCREATE\\s+(OR\\s+REPLACE\\s+)?PACKAGE\\b", "LOW",
                    "原生 PG 无 PACKAGE，需拆为 schema + 函数；金仓 V8R6 Oracle 模式部分支持"),
            Rule.detect("MERGE", "\\bMERGE\\s+INTO\\b", "MEDIUM",
                    "MERGE INTO 需改写为 INSERT ... ON CONFLICT（PG 15 起支持原生 MERGE）"),
            Rule.detect("NUMBER_BARE", "\\bNUMBER\\b(?!\\s*\\()", "MEDIUM",
                    "无精度 NUMBER 建议显式映射为 NUMERIC 或 BIGINT，避免变长数值性能损失"),
            Rule.detect("MINUS", "\\bMINUS\\b", "HIGH",
                    "MINUS 需改写为 EXCEPT")
    );

    // ── MySQL -> PostgreSQL/Kingbase/openGauss ───────────────────────────────
    private static final List<Rule> MYSQL_TO_PG = List.of(
            Rule.of("BACKTICK", "`([^`]+)`", "\"$1\"", "HIGH", "反引号标识符 -> 双引号"),
            Rule.of("IFNULL", "\\bIFNULL\\s*\\(", "COALESCE(", "HIGH", "IFNULL() -> COALESCE()"),
            Rule.of("NOW", "\\bNOW\\s*\\(\\s*\\)", "CURRENT_TIMESTAMP", "HIGH", "NOW() -> CURRENT_TIMESTAMP"),
            Rule.of("CURDATE", "\\bCURDATE\\s*\\(\\s*\\)", "CURRENT_DATE", "HIGH", "CURDATE() -> CURRENT_DATE"),
            Rule.of("AUTO_INCREMENT", "\\s*\\bAUTO_INCREMENT\\b", " GENERATED BY DEFAULT AS IDENTITY", "HIGH", "AUTO_INCREMENT -> GENERATED BY DEFAULT AS IDENTITY"),
            Rule.of("TINYINT_BOOL", "\\bTINYINT\\s*\\(\\s*1\\s*\\)", "BOOLEAN", "MEDIUM", "TINYINT(1) -> BOOLEAN"),
            Rule.of("DATETIME", "\\bDATETIME\\b", "TIMESTAMP", "HIGH", "DATETIME -> TIMESTAMP"),
            Rule.of("TEXT_TYPES", "\\b(LONG|MEDIUM|TINY)TEXT\\b", "TEXT", "HIGH", "*TEXT -> TEXT"),
            Rule.of("BLOB_TYPES", "\\b(LONG|MEDIUM|TINY)?BLOB\\b", "BYTEA", "HIGH", "*BLOB -> BYTEA"),
            Rule.of("DATE_FORMAT_YMD", "\\bDATE_FORMAT\\s*\\(([^,()]+),\\s*'%Y-%m-%d'\\s*\\)",
                    "TO_CHAR($1, 'YYYY-MM-DD')", "MEDIUM", "DATE_FORMAT() -> TO_CHAR()"),
            Rule.of("ENGINE", "\\s*\\bENGINE\\s*=\\s*\\w+", "", "HIGH", "移除 ENGINE 子句"),
            Rule.of("CHARSET", "\\s*\\bDEFAULT\\s+CHARSET\\s*=\\s*\\w+", "", "HIGH", "移除 DEFAULT CHARSET 子句"),
            Rule.of("COLLATE", "\\s*\\bCOLLATE\\s*=\\s*\\w+", "", "MEDIUM", "移除 COLLATE 子句"),
            Rule.of("UNSIGNED", "\\s*\\bUNSIGNED\\b", "", "MEDIUM", "移除 UNSIGNED（PG 无此修饰，取值上限减半）"),
            Rule.detect("GROUP_CONCAT", "\\bGROUP_CONCAT\\s*\\(", "MEDIUM",
                    "GROUP_CONCAT() 需改写为 STRING_AGG(expr, ',')，分隔符为必填参数"),
            Rule.detect("LIMIT_OFFSET_COMMA", "\\bLIMIT\\s+\\d+\\s*,\\s*\\d+", "MEDIUM",
                    "LIMIT m,n 需改写为 LIMIT n OFFSET m（参数顺序相反）"),
            Rule.detect("ON_DUP_KEY", "\\bON\\s+DUPLICATE\\s+KEY\\s+UPDATE\\b", "LOW",
                    "ON DUPLICATE KEY UPDATE 需改写为 INSERT ... ON CONFLICT ... DO UPDATE"),
            Rule.detect("ENUM_SET", "\\b(ENUM|SET)\\s*\\(", "LOW",
                    "ENUM/SET 需改为 CREATE TYPE 枚举或带 CHECK 约束的 VARCHAR"),
            Rule.detect("INSERT_IGNORE", "\\bINSERT\\s+IGNORE\\b", "MEDIUM",
                    "INSERT IGNORE 需改写为 INSERT ... ON CONFLICT DO NOTHING"),
            Rule.detect("BACKTICK_DDL_COMMENT", "\\bCOMMENT\\s+'", "MEDIUM",
                    "列内联 COMMENT 需改为独立的 COMMENT ON COLUMN 语句")
    );

    /**
     * 获取适用的改写规则集。同家族或无匹配组合返回空列表。
     */
    public static List<Rule> getRules(String sourceDbType, String targetDbType) {
        String src = normalizeFamily(sourceDbType);
        String tgt = normalizeFamily(targetDbType);

        if (src.equals(tgt)) return List.of();

        if (src.equals("ORACLE") && tgt.equals("MYSQL")) return ORACLE_TO_MYSQL;
        if (src.equals("MYSQL") && tgt.equals("ORACLE")) return MYSQL_TO_ORACLE;
        if (src.equals("SQLSERVER") && tgt.equals("PG")) return SQLSERVER_TO_PG;
        if (src.equals("SQLSERVER") && tgt.equals("ORACLE")) return SQLSERVER_TO_ORACLE;
        if (src.equals("SQLSERVER") && tgt.equals("MYSQL")) return SQLSERVER_TO_MYSQL;
        if (src.equals("ORACLE") && tgt.equals("PG")) return ORACLE_TO_PG;
        if (src.equals("MYSQL") && tgt.equals("PG")) return MYSQL_TO_PG;

        return List.of();
    }

    /**
     * 归一化数据库家族。与 TypeMappingHelper.getFamily 保持一致的分类口径。
     */
    static String normalizeFamily(String dbType) {
        if (dbType == null) return "UNKNOWN";
        String upper = dbType.toUpperCase();

        if (upper.matches("MYSQL|MARIADB|TIDB|DORIS|STARROCKS|OCEANBASE|GBASE8A|PERCONA|MATRIXONE|GREPTIMEDB|AURORA_MYSQL")) return "MYSQL";
        if (upper.matches("POSTGRESQL|POSTGRES|GREENPLUM|OPENGAUSS|GAUSSDB|KINGBASE|KINGBASE_ES|SUNDB|COCKROACHDB|VASTBASE|TIMESCALEDB|EDB|NEON|SUPABASE|RISINGWAVE|MATERIALIZE|CRATEDB|AURORA_POSTGRESQL")) return "PG";
        if (upper.matches("ORACLE|DM|DAMENG|OCEANBASE_ORACLE|ORACLE_AUTONOMOUS|XUGUDB")) return "ORACLE";
        if (upper.equals("SQLSERVER") || upper.equals("MSSQL") || upper.equals("AZURE_SQL")
                || upper.equals("AZURE_SYNAPSE") || upper.equals("BABELFISH")) return "SQLSERVER";

        return upper;
    }

    /**
     * 应用改写规则。
     *
     * <p>可改写规则按顺序替换；仅检测规则只登记问题，不改动 SQL。
     * 任一 LOW 置信度规则命中即置 requiresManualReview=true。
     */
    public static RewriteResult applyRules(String sql, String sourceDbType, String targetDbType) {
        if (sql == null || sql.isBlank()) {
            return new RewriteResult(sql, new ArrayList<>(), false, 0);
        }

        List<Rule> rules = getRules(sourceDbType, targetDbType);
        if (rules.isEmpty()) {
            return new RewriteResult(sql, new ArrayList<>(), false, 0);
        }

        String result = sql;
        List<SqlRewriteResultVO.CompatibilityIssue> issues = new ArrayList<>();
        boolean requiresReview = false;
        int rewrittenCount = 0;

        for (Rule rule : rules) {
            Matcher matcher = rule.pattern().matcher(result);
            if (!matcher.find()) continue;

            String firstMatch = matcher.group();

            if (rule.rewritable()) {
                // group 引用 ($1) 需保留，故不做 quoteReplacement
                result = rule.pattern().matcher(result).replaceAll(rule.replacement());
                rewrittenCount++;
                issues.add(SqlRewriteResultVO.CompatibilityIssue.builder()
                        .description(rule.description())
                        .originalSyntax(firstMatch)
                        .rewrittenSyntax(rule.replacement().isBlank() ? "(已移除)" : rule.replacement())
                        .confidence(rule.confidence())
                        .build());
            } else {
                issues.add(SqlRewriteResultVO.CompatibilityIssue.builder()
                        .description(rule.description())
                        .originalSyntax(firstMatch)
                        .rewrittenSyntax("(需人工改写，已保留原样)")
                        .confidence(rule.confidence())
                        .build());
            }

            if ("LOW".equals(rule.confidence())) {
                requiresReview = true;
            }
        }

        return new RewriteResult(result, issues, requiresReview, rewrittenCount);
    }

    /**
     * @param sql                  改写后的 SQL（仅检测规则不会改动它）
     * @param issues               命中的兼容性问题
     * @param requiresManualReview 是否存在需人工处理的项
     * @param rewrittenRuleCount   实际执行替换的规则数
     */
    public record RewriteResult(
            String sql,
            List<SqlRewriteResultVO.CompatibilityIssue> issues,
            boolean requiresManualReview,
            int rewrittenRuleCount
    ) {}
}
