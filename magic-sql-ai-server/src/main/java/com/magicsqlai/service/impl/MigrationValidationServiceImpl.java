package com.magicsqlai.service.impl;

import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.MigrationValidationDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.DataSourceService;
import com.magicsqlai.service.MigrationValidationService;
import com.magicsqlai.vo.MigrationValidationResultVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ResultSetExtractor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.Blob;
import java.sql.Clob;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.PriorityQueue;
import java.util.regex.Pattern;

/**
 * 迁移一致性校验实现。
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class MigrationValidationServiceImpl implements MigrationValidationService {

    private static final int MAX_SAMPLE_ROWS = 10_000;
    private static final Pattern IDENTIFIER_SEGMENT = Pattern.compile("[\\p{L}_][\\p{L}\\p{N}_$#]*");

    private final DataSourceService dataSourceService;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public MigrationValidationResultVO validate(MigrationValidationDTO dto) {
        if (dto == null || dto.getTables() == null) {
            throw new IllegalArgumentException("校验请求和表列表不能为空");
        }
        double samplingRate = normalizeSamplingRate(dto.getSamplingRate());
        log.info("开始迁移一致性校验: {} 张表", dto.getTables().size());

        try {
            DataSource sourceDs = dataSourceService.getById(dto.getSourceConnectionId());
            DataSource targetDs = dataSourceService.getById(dto.getTargetConnectionId());
            if (sourceDs == null) {
                throw new IllegalArgumentException("源数据源不存在: " + dto.getSourceConnectionId());
            }
            if (targetDs == null) {
                throw new IllegalArgumentException("目标数据源不存在: " + dto.getTargetConnectionId());
            }

            DataSource sourceDsCopy = new DataSource();
            org.springframework.beans.BeanUtils.copyProperties(sourceDs, sourceDsCopy);
            sourceDsCopy.setPassword(passwordCrypto.decryptIfPresent(sourceDs.getPassword()));

            DataSource targetDsCopy = new DataSource();
            org.springframework.beans.BeanUtils.copyProperties(targetDs, targetDsCopy);
            targetDsCopy.setPassword(passwordCrypto.decryptIfPresent(targetDs.getPassword()));

            JdbcTemplate sourceJdbc = DynamicDataSource.getJdbcTemplate(sourceDsCopy, dto.getSourceDatabase());
            JdbcTemplate targetJdbc = DynamicDataSource.getJdbcTemplate(targetDsCopy, dto.getTargetDatabase());

            List<MigrationValidationResultVO.TableValidationResult> tableResults = new ArrayList<>();
            int consistentCount = 0;
            int inconsistentCount = 0;

            for (String tableName : dto.getTables()) {
                try {
                    MigrationValidationResultVO.TableValidationResult result = validateTable(
                            sourceJdbc, targetJdbc, sourceDs.getDbType(), targetDs.getDbType(),
                            tableName, samplingRate, dto.getPrimaryKeyColumns());
                    tableResults.add(result);

                    if (Boolean.TRUE.equals(result.getConsistent())) {
                        consistentCount++;
                    } else {
                        inconsistentCount++;
                    }
                } catch (Exception e) {
                    log.error("校验表 {} 失败: {}", tableName, e.getMessage(), e);
                    tableResults.add(MigrationValidationResultVO.TableValidationResult.builder()
                            .tableName(tableName)
                            .consistent(false)
                            .diffSummary("校验失败: " + e.getMessage())
                            .build());
                    inconsistentCount++;
                }
            }

            return MigrationValidationResultVO.builder()
                    .totalTables(dto.getTables().size())
                    .consistentTables(consistentCount)
                    .inconsistentTables(inconsistentCount)
                    .tableResults(tableResults)
                    .build();
        } catch (IllegalArgumentException e) {
            throw e;
        } catch (Exception e) {
            log.error("迁移一致性校验失败", e);
            throw new RuntimeException("校验失败: " + e.getMessage(), e);
        }
    }

    /**
     * 精确比较单张表。全量模式比较全部规范化行；抽样模式始终保留精确行数，
     * 有主键时按主键排序后限量，无主键时流式扫描全表并保留确定性的最小样本。
     */
    private MigrationValidationResultVO.TableValidationResult validateTable(
            JdbcTemplate sourceJdbc, JdbcTemplate targetJdbc,
            String sourceDbType, String targetDbType,
            String tableName, double samplingRate, List<String> primaryKeyColumns) {

        String sourceCountSql = buildCountSql(sourceDbType, tableName);
        String targetCountSql = buildCountSql(targetDbType, tableName);
        Long sourceCountValue = sourceJdbc.queryForObject(sourceCountSql, Long.class);
        Long targetCountValue = targetJdbc.queryForObject(targetCountSql, Long.class);
        long sourceCount = sourceCountValue == null ? 0L : sourceCountValue;
        long targetCount = targetCountValue == null ? 0L : targetCountValue;
        long diff = targetCount - sourceCount;

        if (diff != 0) {
            return MigrationValidationResultVO.TableValidationResult.builder()
                    .tableName(tableName)
                    .consistent(false)
                    .sourceRowCount(sourceCount)
                    .targetRowCount(targetCount)
                    .rowCountDiff(diff)
                    .diffSummary(String.format("行数不一致: 源 %d 行, 目标 %d 行, 差异 %+d 行",
                            sourceCount, targetCount, diff))
                    .build();
        }

        boolean sampled = samplingRate < 1.0d;
        int sampleLimit = sampled ? sampleLimit(sourceCount, samplingRate) : Integer.MAX_VALUE;
        List<String> primaryKeys = normalizedPrimaryKeys(primaryKeyColumns);
        boolean primaryKeySample = sampled && !primaryKeys.isEmpty();

        String sourceDataSql = buildDataSql(sourceDbType, tableName, primaryKeys, primaryKeySample, sampleLimit);
        String targetDataSql = buildDataSql(targetDbType, tableName, primaryKeys, primaryKeySample, sampleLimit);
        int retainedRows = sampled && !primaryKeySample ? sampleLimit : Integer.MAX_VALUE;

        List<String> sourceRows = queryCanonicalRows(sourceJdbc, sourceDataSql, retainedRows);
        List<String> targetRows = queryCanonicalRows(targetJdbc, targetDataSql, retainedRows);
        sourceRows.sort(Comparator.naturalOrder());
        targetRows.sort(Comparator.naturalOrder());

        boolean consistent = sourceRows.equals(targetRows);
        long inconsistentRows = consistent ? 0L : countInconsistentRows(sourceRows, targetRows);
        String summary = buildContentSummary(consistent, sampled, primaryKeySample,
                sourceRows.size(), sourceCount, samplingRate, inconsistentRows);

        return MigrationValidationResultVO.TableValidationResult.builder()
                .tableName(tableName)
                .consistent(consistent)
                .sourceRowCount(sourceCount)
                .targetRowCount(targetCount)
                .rowCountDiff(0L)
                .diffSummary(summary)
                .sampleInconsistentRows(inconsistentRows)
                .build();
    }

    private double normalizeSamplingRate(Double samplingRate) {
        if (samplingRate == null) {
            return 1.0d;
        }
        if (!Double.isFinite(samplingRate) || samplingRate <= 0.0d || samplingRate > 1.0d) {
            throw new IllegalArgumentException("samplingRate 必须大于 0 且小于等于 1");
        }
        return samplingRate;
    }

    private int sampleLimit(long rowCount, double samplingRate) {
        if (rowCount == 0L) {
            return 0;
        }
        long requested = Math.max(1L, (long) Math.ceil(rowCount * samplingRate));
        return (int) Math.min(MAX_SAMPLE_ROWS, requested);
    }

    private List<String> normalizedPrimaryKeys(List<String> primaryKeyColumns) {
        if (primaryKeyColumns == null || primaryKeyColumns.isEmpty()) {
            return List.of();
        }
        List<String> normalized = new ArrayList<>(primaryKeyColumns.size());
        for (String column : primaryKeyColumns) {
            if (column == null || column.isBlank()) {
                throw new IllegalArgumentException("主键列名不能为空");
            }
            validateIdentifierSegment(column);
            normalized.add(column);
        }
        return normalized;
    }

    private String buildCountSql(String dbType, String tableName) {
        return "SELECT COUNT(*) FROM " + quoteQualifiedIdentifier(tableName, dbType);
    }

    private String buildDataSql(String dbType, String tableName, List<String> primaryKeys,
                                boolean primaryKeySample, int sampleLimit) {
        String quotedTable = quoteQualifiedIdentifier(tableName, dbType);
        if (!primaryKeySample) {
            return "SELECT * FROM " + quotedTable;
        }

        String orderBy = primaryKeys.stream()
                .map(column -> quoteIdentifierSegment(column, dbType))
                .reduce((left, right) -> left + ", " + right)
                .orElseThrow();
        if (isDbType(dbType, "SQLSERVER")) {
            return "SELECT TOP (" + sampleLimit + ") * FROM " + quotedTable + " ORDER BY " + orderBy;
        }
        if (isDbType(dbType, "INFORMIX", "GBASE8S")) {
            return "SELECT FIRST " + sampleLimit + " * FROM " + quotedTable + " ORDER BY " + orderBy;
        }

        String ordered = "SELECT * FROM " + quotedTable + " ORDER BY " + orderBy;
        if (isDbType(dbType, "ORACLE", "DM", "DAMENG")) {
            return "SELECT * FROM (" + ordered + ") WHERE ROWNUM <= " + sampleLimit;
        }
        if (isDbType(dbType, "DB2", "DB2_AS400")) {
            return ordered + " FETCH FIRST " + sampleLimit + " ROWS ONLY";
        }
        return ordered + " LIMIT " + sampleLimit;
    }

    private List<String> queryCanonicalRows(JdbcTemplate jdbc, String sql, int retainedLimit) {
        return jdbc.query(sql, (ResultSetExtractor<List<String>>) rs -> {
            ResultSetMetaData metadata = rs.getMetaData();
            List<Integer> columnIndexes = sortedColumnIndexes(metadata);
            if (retainedLimit == Integer.MAX_VALUE) {
                List<String> rows = new ArrayList<>();
                while (rs.next()) {
                    rows.add(canonicalRow(rs, metadata, columnIndexes));
                }
                return rows;
            }

            PriorityQueue<String> retained = new PriorityQueue<>(
                    Math.max(1, retainedLimit), Comparator.reverseOrder());
            while (rs.next()) {
                String row = canonicalRow(rs, metadata, columnIndexes);
                if (retained.size() < retainedLimit) {
                    retained.offer(row);
                } else if (retainedLimit > 0 && row.compareTo(retained.peek()) < 0) {
                    retained.poll();
                    retained.offer(row);
                }
            }
            return new ArrayList<>(retained);
        });
    }

    private List<Integer> sortedColumnIndexes(ResultSetMetaData metadata) throws SQLException {
        List<Integer> indexes = new ArrayList<>(metadata.getColumnCount());
        for (int index = 1; index <= metadata.getColumnCount(); index++) {
            indexes.add(index);
        }
        indexes.sort(Comparator
                .comparing((Integer index) -> columnLabel(metadata, index).toLowerCase(Locale.ROOT))
                .thenComparingInt(Integer::intValue));
        return indexes;
    }

    private String columnLabel(ResultSetMetaData metadata, int index) {
        try {
            return metadata.getColumnLabel(index);
        } catch (SQLException e) {
            throw new IllegalStateException("读取列元数据失败", e);
        }
    }

    private String canonicalRow(java.sql.ResultSet rs, ResultSetMetaData metadata,
                                List<Integer> columnIndexes) throws SQLException {
        StringBuilder row = new StringBuilder();
        for (Integer index : columnIndexes) {
            String label = metadata.getColumnLabel(index).toLowerCase(Locale.ROOT);
            String value = canonicalValue(rs.getObject(index));
            appendLengthPrefixed(row, label);
            appendLengthPrefixed(row, value);
        }
        return row.toString();
    }

    private String canonicalValue(Object value) throws SQLException {
        if (value == null) {
            return "NULL";
        }
        if (value instanceof byte[] bytes) {
            return "B:" + Base64.getEncoder().encodeToString(bytes);
        }
        if (value instanceof Blob blob) {
            return "B:" + Base64.getEncoder().encodeToString(blob.getBytes(1, Math.toIntExact(blob.length())));
        }
        if (value instanceof Clob clob) {
            return "S:" + clob.getSubString(1, Math.toIntExact(clob.length()));
        }
        if (value instanceof Number number) {
            try {
                BigDecimal decimal = new BigDecimal(number.toString()).stripTrailingZeros();
                return "N:" + decimal.toPlainString();
            } catch (NumberFormatException ignored) {
                return "N:" + number;
            }
        }
        if (value instanceof java.sql.Timestamp timestamp) {
            return "T:" + timestamp.toLocalDateTime();
        }
        if (value instanceof java.sql.Date date) {
            return "D:" + date.toLocalDate();
        }
        if (value instanceof java.sql.Time time) {
            return "T:" + time.toLocalTime();
        }
        return "S:" + value;
    }

    private void appendLengthPrefixed(StringBuilder target, String value) {
        target.append(value.length()).append(':').append(value);
    }

    private long countInconsistentRows(List<String> sourceRows, List<String> targetRows) {
        int sourceIndex = 0;
        int targetIndex = 0;
        long sourceOnly = 0L;
        long targetOnly = 0L;
        while (sourceIndex < sourceRows.size() && targetIndex < targetRows.size()) {
            int comparison = sourceRows.get(sourceIndex).compareTo(targetRows.get(targetIndex));
            if (comparison == 0) {
                sourceIndex++;
                targetIndex++;
            } else if (comparison < 0) {
                sourceOnly++;
                sourceIndex++;
            } else {
                targetOnly++;
                targetIndex++;
            }
        }
        sourceOnly += sourceRows.size() - sourceIndex;
        targetOnly += targetRows.size() - targetIndex;
        return Math.max(sourceOnly, targetOnly);
    }

    private String buildContentSummary(boolean consistent, boolean sampled, boolean primaryKeySample,
                                       int comparedRows, long totalRows, double samplingRate,
                                       long inconsistentRows) {
        if (!sampled) {
            return consistent ? null : "数据内容不一致: " + inconsistentRows + " 行存在差异";
        }

        String strategy = primaryKeySample
                ? "按主键排序"
                : "无主键，扫描全表后按规范化行内容确定性选样";
        String prefix = consistent ? "确定性抽样一致" : "抽样数据不一致: " + inconsistentRows + " 行存在差异";
        return String.format(Locale.ROOT, "%s；比较 %d/%d 行（抽样率 %.4f，%s，单表最多 %d 行）",
                prefix, comparedRows, totalRows, samplingRate, strategy, MAX_SAMPLE_ROWS);
    }

    private String quoteQualifiedIdentifier(String identifier, String dbType) {
        if (identifier == null || identifier.isBlank()) {
            throw new IllegalArgumentException("表名不能为空");
        }
        String[] segments = identifier.split("\\.", -1);
        List<String> quoted = new ArrayList<>(segments.length);
        for (String segment : segments) {
            validateIdentifierSegment(segment);
            quoted.add(quoteIdentifierSegment(segment, dbType));
        }
        return String.join(".", quoted);
    }

    private void validateIdentifierSegment(String identifier) {
        if (identifier.length() > 128 || !IDENTIFIER_SEGMENT.matcher(identifier).matches()) {
            throw new IllegalArgumentException("非法标识符: " + identifier);
        }
    }

    private String quoteIdentifierSegment(String identifier, String dbType) {
        if (isDbType(dbType, "MYSQL", "MARIADB", "TIDB", "DORIS", "STARROCKS",
                "PERCONA", "MATRIXONE", "GREPTIMEDB", "AURORA_MYSQL")) {
            return "`" + identifier + "`";
        }
        if (isDbType(dbType, "SQLSERVER", "AZURE_SQL", "AZURE_SYNAPSE", "BABELFISH")) {
            return "[" + identifier + "]";
        }
        return "\"" + identifier + "\"";
    }

    private boolean isDbType(String actual, String... expected) {
        if (actual == null) {
            return false;
        }
        for (String candidate : expected) {
            if (actual.equalsIgnoreCase(candidate)) {
                return true;
            }
        }
        return false;
    }
}
