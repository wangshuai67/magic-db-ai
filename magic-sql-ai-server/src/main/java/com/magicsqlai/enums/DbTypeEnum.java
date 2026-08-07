package com.magicsqlai.enums;

import lombok.Getter;

import java.util.Arrays;
import java.util.List;

/**
 * 数据库类型枚举
 */
@Getter
public enum DbTypeEnum {

    MYSQL("MySQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    MARIADB("MariaDB", "org.mariadb.jdbc.Driver", "jdbc:mariadb://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.MARIADB),
    POSTGRESQL("PostgreSQL", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    GREENPLUM("Greenplum", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    OPENGAUSS("openGauss", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    KINGBASE("Kingbase", "com.kingbase8.Driver", "jdbc:kingbase8://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.KINGBASE),
    KINGBASE_ES("KingbaseES", "com.kingbase8.Driver", "jdbc:kingbase8://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.KINGBASE),
    GAUSSDB("GaussDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    SUNDB("SUNDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    COCKROACHDB("CockroachDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}?sslmode=disable", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    REDSHIFT("Redshift", "com.amazon.redshift.jdbc.Driver", "jdbc:redshift://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.REDSHIFT),
    ORACLE("Oracle", "oracle.jdbc.OracleDriver", "jdbc:oracle:thin:@${host}:${port}:${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.ORACLE),
    DM("DM", "dm.jdbc.driver.DmDriver", "jdbc:dm://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.DM),
    GBASE8A("GBase8a", "com.gbase.jdbc.Driver", "jdbc:gbase://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY),
    GBASE8S("GBase8s", "com.gbasedbt.jdbc.IfxDriver", "jdbc:gbasedbt-sqli://${host}:${port}/${database}:INFORMIXSERVER=myserver", SchemaStrategy.SCHEMA_ONLY),
    DB2("DB2", "com.ibm.db2.jcc.DB2Driver", "jdbc:db2://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.DB2),
    INFORMIX("Informix", "com.informix.jdbc.IfxDriver", "jdbc:informix-sqli://${host}:${port}/${database}:INFORMIXSERVER=myserver", SchemaStrategy.SCHEMA_ONLY, DriverFamily.INFORMIX),
    SQLSERVER("SQL Server", "com.microsoft.sqlserver.jdbc.SQLServerDriver", "jdbc:sqlserver://${host}:${port};databaseName=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.SQLSERVER),
    SQLITE("SQLite", "org.sqlite.JDBC", "jdbc:sqlite:${database}", SchemaStrategy.FLAT, DriverFamily.SQLITE),
    H2("H2", "org.h2.Driver", "jdbc:h2:tcp://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.H2),
    HIVE("Hive", "org.apache.hive.jdbc.HiveDriver", "jdbc:hive2://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.HIVE),
    CLICKHOUSE("ClickHouse", "com.clickhouse.jdbc.ClickHouseDriver", "jdbc:clickhouse://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.CLICKHOUSE),
    DORIS("Doris", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    STARROCKS("StarRocks", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    OCEANBASE("OceanBase", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    OCEANBASE_ORACLE("OceanBase Oracle", "oracle.jdbc.OracleDriver", "jdbc:oracle:thin:@${host}:${port}:${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.ORACLE),
    TIDB("TiDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    PRESTO("Presto", "io.prestosql.jdbc.PrestoDriver", "jdbc:presto://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.PRESTO),
    APACHE_KYLIN("Apache Kylin", "org.apache.kylin.jdbc.Driver", "jdbc:kylin://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.KYLIN),
    XUGUDB("xuguDB", "com.xugu.cloudjdbc.Driver", "jdbc:xugu://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY),
    BIGQUERY("BigQuery", "com.simba.googlebigquery.jdbc.Driver", "jdbc:bigquery://https://www.googleapis.com/bigquery/v2:443;ProjectId=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA),
    ELASTICSEARCH("Elasticsearch", "org.elasticsearch.xpack.sql.jdbc.EsDriver", "jdbc:es://${host}:${port}", SchemaStrategy.CATALOG_ONLY),
    TDENGINE("TDengine", "com.taosdata.jdbc.rs.RestfulDriver", "jdbc:TAOS-RS://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.TDENGINE),
    MONGODB("MongoDB", "com.mongodb.jdbc.MongoDriver", "jdbc:mongodb://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.MONGODB),
    MONGODB_NATIVE("MongoDB Native", "", "", SchemaStrategy.CATALOG_ONLY),
    REDIS("Redis", "", "", SchemaStrategy.CATALOG_ONLY),
    KAFKA("Kafka", "", "", SchemaStrategy.FLAT),
    DUCKDB("DuckDB", "org.duckdb.DuckDBDriver", "jdbc:duckdb:${database}", SchemaStrategy.FLAT, DriverFamily.DUCKDB);

    private final String displayName;
    private final String driverClass;
    private final String urlTemplate;
    private final SchemaStrategy schemaStrategy;
    private final DriverFamily driverFamily;

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy) {
        this(displayName, driverClass, urlTemplate, schemaStrategy, DriverFamily.GENERIC);
    }

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy, DriverFamily driverFamily) {
        this.displayName = displayName;
        this.driverClass = driverClass;
        this.urlTemplate = urlTemplate;
        this.schemaStrategy = schemaStrategy;
        this.driverFamily = driverFamily;
    }

    public static DbTypeEnum fromName(String name) {
        return Arrays.stream(values())
                .filter(e -> e.name().equalsIgnoreCase(name) || e.getDisplayName().equalsIgnoreCase(name))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unsupported database type: " + name));
    }

    public static List<DbTypeEnum> getSupportedTypes() {
        return List.of(values());
    }

    public boolean isNoSql() {
        return this == MONGODB_NATIVE || this == REDIS || this == KAFKA;
    }

    public String buildUrl(String host, Integer port, String database) {
        return buildUrl(host, port, database, null);
    }

    public String buildUrl(String host, Integer port, String database, String propertiesJson) {
        // NoSQL 数据库没有 JDBC URL
        if (isNoSql()) {
            return "";
        }
        // Oracle: 使用 serviceName 或 sid 生成专用 URL
        if (this == ORACLE || this == OCEANBASE_ORACLE) {
            return buildOracleUrl(host, port, database, propertiesJson);
        }
        // ClickHouse: 支持 http/native 协议切换
        if (this == CLICKHOUSE) {
            return buildClickHouseUrl(host, port, database, propertiesJson);
        }
        // SQL Server: 支持 instanceName
        if (this == SQLSERVER) {
            return buildSqlServerUrl(host, port, database, propertiesJson);
        }
        // GBase8s: 驱动属性使用 Informix 风格的分号参数，实例名与 Locale 由连接高级属性提供
        if (this == GBASE8S) {
            return buildGBase8sUrl(host, port, database, propertiesJson);
        }

        boolean hasDatabase = database != null && !database.isBlank();
        String url = urlTemplate
                .replace("${host}", host != null ? host : "")
                .replace("${port}", port != null ? String.valueOf(port) : "")
                .replace("${database}", hasDatabase ? database : "");
        if (!hasDatabase) {
            url = url.replaceAll(";\\w+=;?", "");
            url = url.replaceAll(":(\\?|$)", "$1");
            url = url.replaceAll("/\\?", "?");
            while (url.endsWith(":") || url.endsWith("/")) {
                url = url.substring(0, url.length() - 1);
            }
        }
        return url;
    }

    private String buildGBase8sUrl(String host, Integer port, String database, String propertiesJson) {
        String h = host != null ? host : "";
        String p = port != null ? String.valueOf(port) : "";
        String db = database != null ? database.trim() : "";
        String params = normalizeGBase8sParams(extractExtraParams(propertiesJson));

        String base = "jdbc:gbasedbt-sqli://" + h + ":" + p;
        if (db.isEmpty()) {
            return base;
        }
        return base + "/" + db + ":" + params;
    }

    private String extractExtraParams(String propertiesJson) {
        if (propertiesJson == null || propertiesJson.isBlank()) return "";
        try {
            com.fasterxml.jackson.databind.JsonNode root =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(propertiesJson);
            String extraParams = root.path("extraParams").asText("").trim();
            if (!extraParams.isEmpty()) return extraParams;

            com.fasterxml.jackson.databind.JsonNode driverProps = root.path("driverProps");
            if (!driverProps.isArray()) return "";
            java.util.List<String> entries = new java.util.ArrayList<>();
            for (com.fasterxml.jackson.databind.JsonNode item : driverProps) {
                String key = item.path("key").asText("").trim();
                if (!key.isEmpty()) {
                    entries.add(key + "=" + item.path("value").asText(""));
                }
            }
            return String.join(";", entries);
        } catch (Exception ignored) {
            return "";
        }
    }

    private String normalizeGBase8sParams(String rawParams) {
        String raw = rawParams != null ? rawParams.trim() : "";
        if (!raw.isEmpty() && !raw.contains("=")) {
            raw = "INFORMIXSERVER=" + raw;
        }

        java.util.List<String> params = new java.util.ArrayList<>();
        for (String item : raw.replace('&', ';').split(";")) {
            String value = item.trim();
            if (!value.isEmpty()) params.add(value);
        }

        boolean hasServerName = params.stream()
                .map(item -> item.substring(0, item.indexOf('=') >= 0 ? item.indexOf('=') : item.length()).trim())
                .anyMatch(key -> "INFORMIXSERVER".equalsIgnoreCase(key) || "GBASEDBTSERVER".equalsIgnoreCase(key));
        if (!hasServerName) {
            params.add(0, "INFORMIXSERVER=myserver");
        }
        return String.join(";", params) + ";";
    }

    private java.util.Map<String, String> parseProperties(String propertiesJson) {
        java.util.Map<String, String> map = new java.util.LinkedHashMap<>();
        if (propertiesJson == null || propertiesJson.isBlank()) return map;
        try {
            com.fasterxml.jackson.databind.JsonNode node =
                    new com.fasterxml.jackson.databind.ObjectMapper().readTree(propertiesJson);
            node.fields().forEachRemaining(e -> map.put(e.getKey(), e.getValue().asText("")));
        } catch (Exception ignored) {}
        return map;
    }

    private String buildOracleUrl(String host, Integer port, String database, String propertiesJson) {
        java.util.Map<String, String> props = parseProperties(propertiesJson);
        String serviceName = props.getOrDefault("serviceName", "");
        String sid = props.getOrDefault("sid", "");
        String driver = props.getOrDefault("oracleDriver", "thin");
        String h = host != null ? host : "localhost";
        int p = port != null ? port : 1521;

        if (!serviceName.isBlank()) {
            return "jdbc:oracle:" + driver + ":@//" + h + ":" + p + "/" + serviceName;
        } else if (!sid.isBlank()) {
            return "jdbc:oracle:" + driver + ":@" + h + ":" + p + ":" + sid;
        } else if (database != null && !database.isBlank()) {
            return "jdbc:oracle:" + driver + ":@" + h + ":" + p + ":" + database;
        } else {
            return "jdbc:oracle:" + driver + ":@" + h + ":" + p;
        }
    }

    private String buildClickHouseUrl(String host, Integer port, String database, String propertiesJson) {
        java.util.Map<String, String> props = parseProperties(propertiesJson);
        String protocol = props.getOrDefault("clickhouseProtocol", "http");
        String h = host != null ? host : "localhost";
        int p = port != null ? port : 8123;
        boolean hasDatabase = database != null && !database.isBlank();

        // http 协议默认端口 8123，native 协议默认端口 9000
        // compress=0: clickhouse-jdbc 0.6.x 默认 LZ4 压缩需额外依赖，禁用压缩避免 ClassNotFound
        if ("native".equals(protocol)) {
            return "jdbc:clickhouse://" + h + ":" + p + (hasDatabase ? "/" + database : "") + "?protocol=native&compress=0";
        }
        return "jdbc:clickhouse://" + h + ":" + p + (hasDatabase ? "/" + database : "") + "?compress=0";
    }

    private String buildSqlServerUrl(String host, Integer port, String database, String propertiesJson) {
        java.util.Map<String, String> props = parseProperties(propertiesJson);
        String instanceName = props.getOrDefault("instanceName", "");
        String h = host != null ? host : "localhost";
        int p = port != null ? port : 1433;
        StringBuilder sb = new StringBuilder("jdbc:sqlserver://").append(h);
        if (!instanceName.isBlank()) {
            sb.append("\\").append(instanceName);
        }
        sb.append(":").append(p);
        if (database != null && !database.isBlank()) {
            sb.append(";databaseName=").append(database);
        }
        // SQL Server JDBC driver 9.4+ defaults encrypt=true; internal servers often need it off
        String ssl = props.getOrDefault("ssl", "");
        if ("true".equalsIgnoreCase(ssl)) {
            sb.append(";encrypt=true");
            if ("true".equalsIgnoreCase(props.getOrDefault("sslSkipVerify", ""))) {
                sb.append(";trustServerCertificate=true");
            }
        } else {
            sb.append(";encrypt=false");
        }
        return sb.toString();
    }

    /**
     * 元数据层级策略
     */
    public enum SchemaStrategy {
        /** Catalog ≈ Database，无 Schema 层（如 MySQL） */
        CATALOG_ONLY,
        /** Catalog = Database，内部有 Schema 层（如 PostgreSQL、SQL Server） */
        CATALOG_THEN_SCHEMA,
        /** 无 Catalog，Schema 为首层（如 Oracle） */
        SCHEMA_ONLY,
        /** 无层级，扁平（如 SQLite） */
        FLAT
    }

    @Getter
    public enum DriverFamily {
        GENERIC("generic", ""),
        MYSQL("mysql", "com.mysql:mysql-connector-j:8.3.0"),
        MARIADB("mysql", "org.mariadb.jdbc:mariadb-java-client:3.3.3"),
        POSTGRESQL("postgresql", "org.postgresql:postgresql:42.6.2"),
        ORACLE("oracle", "com.oracle.database.jdbc:ojdbc11:21.9.0.0"),
        SQLSERVER("sqlserver", "com.microsoft.sqlserver:mssql-jdbc:12.4.2.jre11"),
        SQLITE("sqlite", "org.xerial:sqlite-jdbc:3.43.2.0"),
        H2("generic", "com.h2database:h2:2.2.224"),
        CLICKHOUSE("generic", "com.clickhouse:clickhouse-jdbc:0.6.5"),
        DUCKDB("generic", "org.duckdb:duckdb_jdbc:1.1.3"),
        TDENGINE("generic", "com.taosdata.jdbc:taos-jdbcdriver:3.2.7"),
        MONGODB("generic", "org.mongodb:mongodb-jdbc:2.1.4"),
        DB2("generic", "com.ibm.db2:jcc:12.1.5.0"),
        INFORMIX("generic", "com.ibm.informix:jdbc:15.0.1.2"),
        HIVE("generic", "org.apache.hive:hive-jdbc:jar:standalone:4.1.0"),
        PRESTO("generic", "io.prestosql:presto-jdbc:350"),
        KYLIN("generic", "org.apache.kylin:kylin-jdbc:5.0.3"),
        REDSHIFT("generic", "com.amazon.redshift:redshift-jdbc42:2.2.7"),
        DM("generic", "com.dameng:DmJdbcDriver18:8.1.3.140"),
        KINGBASE("generic", "cn.com.kingbase:kingbase8:9.0.1.jre7");

        private final String providerId;
        private final String mavenCoords;

        DriverFamily(String providerId, String mavenCoords) {
            this.providerId = providerId;
            this.mavenCoords = mavenCoords;
        }
    }
}
