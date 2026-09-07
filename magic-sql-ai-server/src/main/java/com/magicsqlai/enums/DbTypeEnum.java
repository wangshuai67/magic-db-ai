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
    REDSHIFT("Redshift", "com.amazon.redshift.Driver", "jdbc:redshift://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.REDSHIFT),
    ORACLE("Oracle", "oracle.jdbc.OracleDriver", "jdbc:oracle:thin:@${host}:${port}:${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.ORACLE),
    DM("DM", "dm.jdbc.driver.DmDriver", "jdbc:dm://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.DM),
    GBASE8A("GBase8a", "com.gbase.jdbc.Driver", "jdbc:gbase://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.GBASE8A),
    GBASE8S("GBase8s", "com.gbasedbt.jdbc.Driver", "jdbc:gbasedbt-sqli://${host}:${port}/${database}:INFORMIXSERVER=myserver", SchemaStrategy.SCHEMA_ONLY, DriverFamily.GBASE8S),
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
    XUGUDB("xuguDB", "com.xugu.cloudjdbc.Driver", "jdbc:xugu://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.XUGUDB),
    BIGQUERY("BigQuery", "com.google.cloud.bigquery.jdbc.BigQueryDriver", "jdbc:bigquery://https://bigquery.googleapis.com:443;ProjectId=${database};OAuthType=3", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.BIGQUERY),
    ELASTICSEARCH("Elasticsearch", "org.elasticsearch.xpack.sql.jdbc.EsDriver", "jdbc:es://${host}:${port}", SchemaStrategy.CATALOG_ONLY, DriverFamily.ELASTICSEARCH),
    TDENGINE("TDengine", "com.taosdata.jdbc.rs.RestfulDriver", "jdbc:TAOS-RS://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.TDENGINE),
    /** @deprecated Historical MongoDB alias; canonicalized to {@link #MONGODB_NATIVE}. */
    @Deprecated
    MONGODB("MongoDB", "", "", SchemaStrategy.CATALOG_ONLY, RuntimeKind.NATIVE),
    MONGODB_NATIVE("MongoDB", "", "", SchemaStrategy.CATALOG_ONLY, RuntimeKind.NATIVE),
    REDIS("Redis", "", "", SchemaStrategy.CATALOG_ONLY, RuntimeKind.NATIVE),
    KAFKA("Kafka", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    DUCKDB("DuckDB", "org.duckdb.DuckDBDriver", "jdbc:duckdb:${database}", SchemaStrategy.FLAT, DriverFamily.DUCKDB),
    IOTDB("Apache IoTDB", "org.apache.iotdb.jdbc.IoTDBDriver", "jdbc:iotdb://${host}:${port}/", SchemaStrategy.SCHEMA_ONLY, DriverFamily.IOTDB),
    CLOUDBERRY("Apache Cloudberry", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    SELECTDB("SelectDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    KWDB("KWDB", "com.kaiwudb.Driver", "jdbc:kaiwudb://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.KWDB),
    GOLDENDB("GoldenDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    TDSQL("TDSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    POLARDB("PolarDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    GREATSQL("GreatSQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    QUESTDB("QuestDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    MANTICORE("Manticore Search", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?characterEncoding=utf8&maxAllowedPacket=512000&serverTimezone=UTC", SchemaStrategy.FLAT, DriverFamily.MYSQL),
    TRINO("Trino", "io.trino.jdbc.TrinoDriver", "jdbc:trino://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.TRINO),
    SPARK("Apache Spark", "org.apache.hive.jdbc.HiveDriver", "jdbc:hive2://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.HIVE),
    YUGABYTEDB("YugabyteDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    ALLOYDB("AlloyDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    SINGLESTORE("SingleStore", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.MYSQL),
    SNOWFLAKE("Snowflake", "net.snowflake.client.jdbc.SnowflakeDriver", "jdbc:snowflake://${host}:${port}/?db=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.SNOWFLAKE),
    FIREBIRD("Firebird", "org.firebirdsql.jdbc.FBDriver", "jdbc:firebirdsql://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.FIREBIRD),
    SYBASE("Sybase ASE", "net.sourceforge.jtds.jdbc.Driver", "jdbc:jtds:sybase://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.JTDS),
    SAP_HANA("SAP HANA", "com.sap.db.jdbc.Driver", "jdbc:sap://${host}:${port}/?databaseName=${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.SAPHANA),
    VERTICA("Vertica", "com.vertica.jdbc.Driver", "jdbc:vertica://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.VERTICA),
    TERADATA("Teradata", "com.teradata.jdbc.TeraDriver", "jdbc:teradata://${host}/DATABASE=${database},DBS_PORT=${port}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.TERADATA),
    EXASOL("Exasol", "com.exasol.jdbc.EXADriver", "jdbc:exa:${host}:${port};schema=${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.EXASOL),
    HIGHGO("HighGo", "com.highgo.jdbc.Driver", "jdbc:highgo://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.HIGHGO),
    VASTBASE("Vastbase", "cn.com.vastbase.Driver", "jdbc:vastbase://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.VASTBASE),
    NEO4J("Neo4j", "org.neo4j.jdbc.Neo4jDriver", "jdbc:neo4j://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.NEO4J),
    ORIENTDB("OrientDB", "com.orientechnologies.orient.jdbc.OrientJdbcDriver", "jdbc:orient:remote:${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.ORIENTDB),
    CASSANDRA("Cassandra", "com.ing.data.cassandra.jdbc.CassandraDriver", "jdbc:cassandra://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.CASSANDRA),
    DATABEND("Databend", "com.databend.jdbc.DatabendDriver", "jdbc:databend://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.DATABEND),
    DATABRICKS("Databricks", "com.databricks.client.jdbc.Driver", "jdbc:databricks://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.DATABRICKS),
    YASHANDB("YashanDB", "com.yashandb.jdbc.Driver", "jdbc:yasdb://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.YASHANDB),
    IRIS("InterSystems IRIS", "com.intersystems.jdbc.IRISDriver", "jdbc:IRIS://${host}:${port}/${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.IRIS),
    ACCESS("Microsoft Access", "net.ucanaccess.jdbc.UcanaccessDriver", "jdbc:ucanaccess://${database}", SchemaStrategy.FLAT, DriverFamily.ACCESS),
    ATHENA("Amazon Athena", "com.amazon.athena.jdbc.AthenaDriver", "jdbc:athena://Region=us-east-1;WorkGroup=primary;", SchemaStrategy.CATALOG_ONLY, DriverFamily.ATHENA),
    TIMESCALEDB("TimescaleDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    EDB("EDB Postgres Advanced Server", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    NEON("Neon", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    SUPABASE("Supabase", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    RISINGWAVE("RisingWave", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    MATERIALIZE("Materialize", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    CRATEDB("CrateDB", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    AURORA_POSTGRESQL("Amazon Aurora PostgreSQL", "org.postgresql.Driver", "jdbc:postgresql://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.POSTGRESQL),
    PERCONA("Percona Server for MySQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    MATRIXONE("MatrixOne", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    GREPTIMEDB("GreptimeDB", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    AURORA_MYSQL("Amazon Aurora MySQL", "com.mysql.cj.jdbc.Driver", "jdbc:mysql://${host}:${port}/${database}?useSSL=false&serverTimezone=UTC&allowPublicKeyRetrieval=true", SchemaStrategy.CATALOG_ONLY, DriverFamily.MYSQL),
    AZURE_SQL("Azure SQL Database", "com.microsoft.sqlserver.jdbc.SQLServerDriver", "jdbc:sqlserver://${host}:${port};databaseName=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.SQLSERVER),
    AZURE_SYNAPSE("Azure Synapse Analytics", "com.microsoft.sqlserver.jdbc.SQLServerDriver", "jdbc:sqlserver://${host}:${port};databaseName=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.SQLSERVER),
    BABELFISH("Babelfish for Aurora PostgreSQL", "com.microsoft.sqlserver.jdbc.SQLServerDriver", "jdbc:sqlserver://${host}:${port};databaseName=${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.SQLSERVER),
    ORACLE_AUTONOMOUS("Oracle Autonomous Database", "oracle.jdbc.OracleDriver", "jdbc:oracle:thin:@${host}:${port}:${database}", SchemaStrategy.SCHEMA_ONLY, DriverFamily.ORACLE),
    SCYLLADB("ScyllaDB", "com.ing.data.cassandra.jdbc.CassandraDriver", "jdbc:cassandra://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.CASSANDRA),
    KYUUBI("Apache Kyuubi", "org.apache.hive.jdbc.HiveDriver", "jdbc:hive2://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.HIVE),
    STARBURST("Starburst Enterprise", "io.trino.jdbc.TrinoDriver", "jdbc:trino://${host}:${port}/${database}", SchemaStrategy.CATALOG_THEN_SCHEMA, DriverFamily.TRINO),
    BYCONITY("ByConity", "com.clickhouse.jdbc.ClickHouseDriver", "jdbc:clickhouse://${host}:${port}/${database}", SchemaStrategy.CATALOG_ONLY, DriverFamily.CLICKHOUSE),
    ZOOKEEPER("Apache ZooKeeper", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    RABBITMQ("RabbitMQ", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    ROCKETMQ("Apache RocketMQ", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    PULSAR("Apache Pulsar", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    QDRANT("Qdrant", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    MILVUS("Milvus", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    WEAVIATE("Weaviate", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE),
    CHROMA("ChromaDB", "", "", SchemaStrategy.FLAT, RuntimeKind.NATIVE);

    private final String displayName;
    private final String driverClass;
    private final String urlTemplate;
    private final SchemaStrategy schemaStrategy;
    private final DriverFamily driverFamily;
    private final RuntimeKind runtimeKind;

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy) {
        this(displayName, driverClass, urlTemplate, schemaStrategy, DriverFamily.GENERIC, RuntimeKind.JDBC);
    }

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy, DriverFamily driverFamily) {
        this(displayName, driverClass, urlTemplate, schemaStrategy, driverFamily, RuntimeKind.JDBC);
    }

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy, RuntimeKind runtimeKind) {
        this(displayName, driverClass, urlTemplate, schemaStrategy, DriverFamily.GENERIC, runtimeKind);
    }

    DbTypeEnum(String displayName, String driverClass, String urlTemplate, SchemaStrategy schemaStrategy,
               DriverFamily driverFamily, RuntimeKind runtimeKind) {
        this.displayName = displayName;
        this.driverClass = driverClass;
        this.urlTemplate = urlTemplate;
        this.schemaStrategy = schemaStrategy;
        this.driverFamily = driverFamily;
        this.runtimeKind = runtimeKind;
    }

    public static DbTypeEnum fromName(String name) {
        String normalized = name == null ? "" : name.trim()
                .toUpperCase(java.util.Locale.ROOT)
                .replace('-', '_')
                .replace(' ', '_');
        if ("MONGODB".equals(normalized)
                || "MONGODB_NATIVE".equals(normalized)
                || "MONGODBNATIVE".equals(normalized)) {
            return MONGODB_NATIVE;
        }
        return Arrays.stream(values())
                .filter(e -> e.name().equalsIgnoreCase(name) || e.getDisplayName().equalsIgnoreCase(name))
                .findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Unsupported database type: " + name));
    }

    public static List<DbTypeEnum> getSupportedTypes() {
        return Arrays.stream(values())
                .filter(dbType -> dbType != MONGODB)
                .toList();
    }

    public boolean isNative() {
        return runtimeKind == RuntimeKind.NATIVE;
    }

    /**
     * Compatibility alias for callers that historically used "NoSQL" to mean
     * "not routed through JDBC". Transport/runtime decisions should use {@link #isNative()}.
     */
    public boolean isNoSql() {
        return isNative();
    }

    public String buildUrl(String host, Integer port, String database) {
        return buildUrl(host, port, database, null);
    }

    public String buildUrl(String host, Integer port, String database, String propertiesJson) {
        // Native runtimes do not expose a JDBC URL.
        if (isNative()) {
            return "";
        }
        if (this == IOTDB) {
            return "jdbc:iotdb://" + (host != null ? host : "") + ":"
                    + (port != null ? port : "") + "/";
        }
        if (this == TRINO) {
            String h = host != null ? host : "";
            String p = port != null ? String.valueOf(port) : "";
            String catalog = database != null ? database.trim() : "";
            String schema = parseProperties(propertiesJson).getOrDefault("schema", "").trim();
            String base = "jdbc:trino://" + h + ":" + p;
            if (catalog.isEmpty()) {
                return base;
            }
            return base + "/" + catalog + (schema.isEmpty() ? "" : "/" + schema);
        }
        if (this == BIGQUERY) {
            return buildBigQueryUrl(database, propertiesJson);
        }
        // Oracle: 使用 serviceName 或 sid 生成专用 URL
        if (this == ORACLE || this == OCEANBASE_ORACLE || this == ORACLE_AUTONOMOUS) {
            return buildOracleUrl(host, port, database, propertiesJson);
        }
        // ClickHouse: 支持 http/native 协议切换
        if (this == CLICKHOUSE || this == BYCONITY) {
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
        if (this == CASSANDRA || this == SCYLLADB) {
            return buildCassandraUrl(host, port, database, propertiesJson);
        }

        boolean hasDatabase = database != null && !database.isBlank();
        String url = urlTemplate
                .replace("${host}", host != null ? host : "")
                .replace("${port}", port != null ? String.valueOf(port) : "")
                .replace("${database}", hasDatabase ? database : "");
        if (!hasDatabase) {
            url = url.replaceAll(";\\w+=(?=;|$)", "");
            // Comma-separated parameter lists (Teradata): drop the now-empty DATABASE= entry
            // instead of leaving "DATABASE=,DBS_PORT=1234".
            url = url.replaceAll("(?<=[/,])\\w+=(,|$)", "");
            url = url.replaceAll(":(\\?|$)", "$1");
            url = url.replaceAll("/\\?", "?");
            // Dangling query parameters (Snowflake "?db=", SAP HANA "?databaseName=") would be
            // sent verbatim and rejected by the driver, so strip the whole empty query string.
            url = url.replaceAll("[?&]\\w+=$", "");
            while (url.endsWith(":") || url.endsWith("/") || url.endsWith("?") || url.endsWith("&")) {
                url = url.substring(0, url.length() - 1);
            }
        }
        return url;
    }

    private String buildBigQueryUrl(String database, String propertiesJson) {
        com.fasterxml.jackson.databind.JsonNode root = null;
        if (propertiesJson != null && !propertiesJson.isBlank()) {
            try {
                root = new com.fasterxml.jackson.databind.ObjectMapper().readTree(propertiesJson);
            } catch (Exception ignored) {}
        }

        String projectId = database != null ? database.trim() : "";
        String dataset = root != null ? root.path("bigQueryDataset").asText("").trim() : "";
        String authMode = root != null ? root.path("bigQueryAuthMode").asText("adc").trim() : "adc";
        boolean serviceAccount = "service-account".equalsIgnoreCase(authMode);

        StringBuilder url = new StringBuilder("jdbc:bigquery://https://bigquery.googleapis.com:443");
        if (!projectId.isEmpty()) {
            url.append(";ProjectId=").append(projectId);
        }
        if (!dataset.isEmpty()) {
            url.append(";DefaultDataset=").append(dataset);
        }
        url.append(";OAuthType=").append(serviceAccount ? "0" : "3");
        if (serviceAccount && root != null) {
            String keyPath = root.path("bigQueryServiceAccountKeyPath").asText("").trim();
            if (!keyPath.isEmpty()) {
                url.append(";OAuthPvtKeyPath=").append(keyPath);
            }
        }

        java.util.List<String> extraProperties = new java.util.ArrayList<>();
        if (root != null) {
            String extraParams = root.path("extraParams").asText("");
            extraProperties.addAll(Arrays.asList(extraParams.split(";")));
            com.fasterxml.jackson.databind.JsonNode driverProps = root.path("driverProps");
            if (driverProps.isArray()) {
                for (com.fasterxml.jackson.databind.JsonNode item : driverProps) {
                    extraProperties.add(item.path("key").asText("") + "=" + item.path("value").asText(""));
                }
            }
        }
        for (String property : extraProperties) {
            String entry = property.trim();
            int separator = entry.indexOf('=');
            if (separator <= 0) continue;
            String key = entry.substring(0, separator).trim();
            if (isBigQueryReservedProperty(key)) continue;
            url.append(';').append(key).append('=').append(entry.substring(separator + 1).trim());
        }
        return url.toString();
    }

    private boolean isBigQueryReservedProperty(String key) {
        return "ProjectId".equalsIgnoreCase(key)
                || "DefaultDataset".equalsIgnoreCase(key)
                || "OAuthType".equalsIgnoreCase(key)
                || "OAuthPvtKeyPath".equalsIgnoreCase(key);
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

    private String buildCassandraUrl(String host, Integer port, String database, String propertiesJson) {
        String h = host != null ? host : "";
        String p = port != null ? String.valueOf(port) : "";
        String db = database != null ? database.trim() : "";
        String base = "jdbc:cassandra://" + h + ":" + p + (db.isEmpty() ? "" : "/" + db);
        String localDatacenter = parseProperties(propertiesJson).getOrDefault("localDatacenter", "").trim();
        return localDatacenter.isEmpty()
                ? base
                : base + "?localdatacenter=" + localDatacenter;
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

    public enum RuntimeKind {
        JDBC,
        NATIVE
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
        DB2("generic", "com.ibm.db2:jcc:12.1.5.0"),
        INFORMIX("generic", "com.ibm.informix:jdbc:15.0.1.2"),
        HIVE("generic", "org.apache.hive:hive-jdbc:jar:standalone:4.1.0"),
        PRESTO("generic", "io.prestosql:presto-jdbc:350"),
        KYLIN("generic", "org.apache.kylin:kylin-jdbc:5.0.3"),
        REDSHIFT("generic", "com.amazon.redshift:redshift-jdbc42:2.2.7"),
        DM("generic", "com.dameng:DmJdbcDriver18:8.1.3.140"),
        KINGBASE("generic", "cn.com.kingbase:kingbase8:9.0.1.jre7"),
        IOTDB("generic", "org.apache.iotdb:iotdb-jdbc:jar:jar-with-dependencies:2.0.3"),
        KWDB("generic", "com.kaiwudb:kaiwudb-jdbc:2.0.4"),
        TRINO("generic", "io.trino:trino-jdbc:483"),
        GBASE8A("generic", "com.magicsqlai.curated.vendor.gbase:gbase8a-jdbc-bundle:9.5.0.10-build1"),
        GBASE8S("generic", "com.gbasedbt:jdbc:3.6.3.2"),
        XUGUDB("generic", "com.xugudb:xugu-jdbc:12.3.8"),
        BIGQUERY("generic", "com.google.cloud:google-cloud-bigquery-jdbc:1.2.0"),
        ELASTICSEARCH("generic", "org.elasticsearch.plugin:x-pack-sql-jdbc:8.11.3"),
        SNOWFLAKE("generic", "net.snowflake:snowflake-jdbc:3.19.0"),
        FIREBIRD("generic", "org.firebirdsql.jdbc:jaybird:6.0.5"),
        JTDS("generic", "net.sourceforge.jtds:jtds:1.3.1"),
        SAPHANA("generic", "com.sap.cloud.db.jdbc:ngdbc:2.29.7"),
        VERTICA("generic", "com.vertica.jdbc:vertica-jdbc:25.3.0-0"),
        TERADATA("generic", "com.teradata.jdbc:terajdbc:20.00.00.58"),
        EXASOL("generic", "com.exasol:exasol-jdbc:26.2.8"),
        HIGHGO("postgresql", "com.highgo:HgdbJdbc:6.2.5"),
        VASTBASE("postgresql", "cn.com.vastdata:vastbase-jdbc:2.15v"),
        NEO4J("generic", "org.neo4j:neo4j-jdbc-full-bundle:6.14.0"),
        ORIENTDB("generic", "com.orientechnologies:orientdb-jdbc:3.2.55"),
        CASSANDRA("generic", "com.ing.data:cassandra-jdbc-wrapper:4.12.0"),
        DATABEND("generic", "com.databend:databend-jdbc:0.4.6"),
        DATABRICKS("generic", "com.databricks:databricks-jdbc:3.3.3"),
        YASHANDB("generic", "com.yashandb:yashandb-jdbc:1.10.7"),
        IRIS("generic", "com.intersystems:intersystems-jdbc:3.10.5"),
        ACCESS("generic", "io.github.spannm:ucanaccess:5.1.6"),
        ATHENA("generic", "com.magicsqlai.curated.vendor.amazon.athena:athena-jdbc-with-dependencies:3.7.0");

        private final String providerId;
        private final String mavenCoords;

        DriverFamily(String providerId, String mavenCoords) {
            this.providerId = providerId;
            this.mavenCoords = mavenCoords;
        }
    }
}
