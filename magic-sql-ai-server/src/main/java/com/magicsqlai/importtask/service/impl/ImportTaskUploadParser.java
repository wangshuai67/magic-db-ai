package com.magicsqlai.importtask.service.impl;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.common.SqlDialectHelper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.importtask.dto.ImportTaskBatchDTO;
import com.magicsqlai.importtask.dto.ImportTaskUploadDTO;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.utils.SqlIdentifierUtils;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.PushbackReader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

@Component
@RequiredArgsConstructor
public class ImportTaskUploadParser {
    static final int DEFAULT_BATCH_SIZE = 500;
    private static final int DELIMITER_SAMPLE_CHARS = 64 * 1024;

    private final ObjectMapper objectMapper;
    private final DataSourceMapper dataSourceMapper;

    public void streamBatches(Path file, ImportTaskUploadDTO request, BooleanSupplier cancelRequested,
                              Consumer<ImportTaskBatchDTO> batchConsumer) {
        DataSource dataSource = dataSourceMapper.selectById(request.getDataSourceId());
        if (dataSource == null) {
            throw new BusinessException(404, "数据源不存在");
        }
        if (cancelRequested.getAsBoolean()) return;
        int batchSize = request.getBatchSize() == null ? DEFAULT_BATCH_SIZE : request.getBatchSize();
        String importType = request.getImportType().toUpperCase(Locale.ROOT);
        String qualifiedTable = qualifiedTableName(request, dataSource.getDbType());
        try {
            if ("CSV".equals(importType)) {
                streamCsv(file, qualifiedTable, dataSource.getDbType(), batchSize, cancelRequested, batchConsumer);
            } else if ("JSON".equals(importType)) {
                streamJson(file, qualifiedTable, dataSource.getDbType(), batchSize, cancelRequested, batchConsumer);
            } else {
                throw new BusinessException(400, "直传导入仅支持 CSV 或 JSON 文件");
            }
        } catch (BusinessException error) {
            throw error;
        } catch (IOException error) {
            throw new BusinessException("读取上传导入文件失败", error);
        }
    }

    private void streamCsv(Path file, String qualifiedTable, String dbType, int batchSize,
                           BooleanSupplier cancelRequested,
                           Consumer<ImportTaskBatchDTO> batchConsumer) throws IOException {
        char delimiter = detectDelimiter(file);
        try (CsvRecordReader reader = new CsvRecordReader(Files.newInputStream(file), delimiter)) {
            List<String> headers = reader.readRecord();
            validateHeaders(headers, "CSV");
            List<List<Object>> rows = new ArrayList<>(batchSize);
            int sourceRow = 2;
            int batchStartRow = sourceRow;
            int batchIndex = 0;
            List<String> record;
            while (!cancelRequested.getAsBoolean() && (record = reader.readRecord()) != null) {
                List<Object> row = new ArrayList<>(headers.size());
                for (int index = 0; index < headers.size(); index++) {
                    if (index >= record.size() || "\\N".equals(record.get(index))) {
                        row.add(null);
                    } else {
                        row.add(record.get(index));
                    }
                }
                rows.add(row);
                if (rows.size() == batchSize) {
                    emitBatch(batchConsumer, batchIndex++, batchStartRow, sourceRow,
                            qualifiedTable, headers, rows, dbType);
                    rows = new ArrayList<>(batchSize);
                    batchStartRow = sourceRow + 1;
                }
                sourceRow++;
            }
            if (!cancelRequested.getAsBoolean() && !rows.isEmpty()) {
                emitBatch(batchConsumer, batchIndex, batchStartRow, sourceRow - 1,
                        qualifiedTable, headers, rows, dbType);
            }
        }
    }

    private void streamJson(Path file, String qualifiedTable, String dbType, int batchSize,
                            BooleanSupplier cancelRequested,
                            Consumer<ImportTaskBatchDTO> batchConsumer) throws IOException {
        List<String> headers = collectJsonHeaders(file, cancelRequested);
        if (cancelRequested.getAsBoolean()) return;
        validateHeaders(headers, "JSON");
        try (InputStream input = Files.newInputStream(file);
             JsonParser parser = objectMapper.getFactory().createParser(input)) {
            requireJsonArray(parser);
            List<List<Object>> rows = new ArrayList<>(batchSize);
            int sourceRow = 2;
            int batchStartRow = sourceRow;
            int batchIndex = 0;
            JsonToken token;
            while (!cancelRequested.getAsBoolean() && (token = parser.nextToken()) != JsonToken.END_ARRAY) {
                if (token == null) {
                    throw new BusinessException(400, "JSON 数组未正常结束");
                }
                if (token != JsonToken.START_OBJECT) {
                    throw new BusinessException(400, "JSON 导入仅支持对象数组");
                }
                JsonNode record = objectMapper.readTree(parser);
                List<Object> row = new ArrayList<>(headers.size());
                for (String header : headers) {
                    row.add(jsonValue(record.get(header)));
                }
                rows.add(row);
                if (rows.size() == batchSize) {
                    emitBatch(batchConsumer, batchIndex++, batchStartRow, sourceRow,
                            qualifiedTable, headers, rows, dbType);
                    rows = new ArrayList<>(batchSize);
                    batchStartRow = sourceRow + 1;
                }
                sourceRow++;
            }
            if (!cancelRequested.getAsBoolean() && !rows.isEmpty()) {
                emitBatch(batchConsumer, batchIndex, batchStartRow, sourceRow - 1,
                        qualifiedTable, headers, rows, dbType);
            }
        }
    }

    private List<String> collectJsonHeaders(Path file, BooleanSupplier cancelRequested) throws IOException {
        Set<String> headers = new LinkedHashSet<>();
        try (InputStream input = Files.newInputStream(file);
             JsonParser parser = objectMapper.getFactory().createParser(input)) {
            requireJsonArray(parser);
            JsonToken token;
            while (!cancelRequested.getAsBoolean() && (token = parser.nextToken()) != JsonToken.END_ARRAY) {
                if (token == null) {
                    throw new BusinessException(400, "JSON 数组未正常结束");
                }
                if (token != JsonToken.START_OBJECT) {
                    throw new BusinessException(400, "JSON 导入仅支持对象数组");
                }
                JsonNode record = objectMapper.readTree(parser);
                Iterator<String> names = record.fieldNames();
                names.forEachRemaining(headers::add);
            }
        }
        return new ArrayList<>(headers);
    }

    private static void requireJsonArray(JsonParser parser) throws IOException {
        if (parser.nextToken() != JsonToken.START_ARRAY) {
            throw new BusinessException(400, "JSON 导入根节点必须是数组");
        }
    }

    private Object jsonValue(JsonNode value) throws IOException {
        if (value == null || value.isNull()) return null;
        if (value.isTextual()) return value.textValue();
        if (value.isBoolean()) return value.booleanValue();
        if (value.isIntegralNumber()) return value.bigIntegerValue();
        if (value.isFloatingPointNumber()) return value.decimalValue();
        return objectMapper.writeValueAsString(value);
    }

    private static void emitBatch(Consumer<ImportTaskBatchDTO> batchConsumer, int batchIndex,
                                  int sourceStartRow, int sourceEndRow, String qualifiedTable,
                                  List<String> headers, List<List<Object>> rows, String dbType) {
        ImportTaskBatchDTO batch = new ImportTaskBatchDTO();
        batch.setIndex(batchIndex);
        batch.setSourceStartRow(sourceStartRow);
        batch.setSourceEndRow(sourceEndRow);
        batch.setRowCount(rows.size());
        batch.setSql(buildInsertSql(qualifiedTable, headers, rows, dbType));
        batchConsumer.accept(batch);
    }

    private static String buildInsertSql(String qualifiedTable, List<String> headers,
                                         List<List<Object>> rows, String dbType) {
        StringBuilder sql = new StringBuilder("INSERT INTO ").append(qualifiedTable).append(" (");
        for (int index = 0; index < headers.size(); index++) {
            if (index > 0) sql.append(", ");
            sql.append(SqlIdentifierUtils.quoteId(headers.get(index), dbType));
        }
        sql.append(") VALUES\n");
        for (int rowIndex = 0; rowIndex < rows.size(); rowIndex++) {
            if (rowIndex > 0) sql.append(",\n");
            sql.append('(');
            List<Object> row = rows.get(rowIndex);
            for (int columnIndex = 0; columnIndex < row.size(); columnIndex++) {
                if (columnIndex > 0) sql.append(", ");
                sql.append(sqlValue(row.get(columnIndex), dbType));
            }
            sql.append(')');
        }
        return sql.append(';').toString();
    }

    private static String sqlValue(Object value, String dbType) {
        if (value == null) return "NULL";
        // PG 系 boolean 列不接受 1/0 字面量，必须写 TRUE/FALSE
        // （口径与 DataCompareServiceImpl 的 formatValue 一致）
        if (value instanceof Boolean bool) {
            boolean pg = dbType != null && SqlDialectHelper.isPGFamily(dbType);
            return pg ? (bool ? "TRUE" : "FALSE") : (bool ? "1" : "0");
        }
        if (value instanceof Number number) {
            if (number instanceof Double doubleValue && !Double.isFinite(doubleValue)) return "NULL";
            if (number instanceof Float floatValue && !Float.isFinite(floatValue)) return "NULL";
            if (number instanceof BigDecimal decimal) return decimal.toPlainString();
            return number.toString();
        }
        return "'" + value.toString().replace("'", "''") + "'";
    }

    private static String qualifiedTableName(ImportTaskUploadDTO request, String dbType) {
        String table = SqlIdentifierUtils.quoteId(request.getTableName().trim(), dbType);
        String schema = trimToNull(request.getSchemaName());
        return schema == null ? table : SqlIdentifierUtils.quoteId(schema, dbType) + "." + table;
    }

    private static void validateHeaders(List<String> headers, String type) {
        if (headers == null || headers.isEmpty()) {
            throw new BusinessException(400, type + " 文件没有可用表头");
        }
        Set<String> seen = new HashSet<>();
        for (String header : headers) {
            if (header == null || header.isBlank()) {
                throw new BusinessException(400, type + " 文件包含空列名");
            }
            if (!seen.add(header)) {
                throw new BusinessException(400, type + " 文件包含重复列名: " + header);
            }
        }
    }

    private static char detectDelimiter(Path file) throws IOException {
        try (BufferedReader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
            int[] counts = new int[4];
            char[] candidates = {',', '\t', ';', '|'};
            boolean quoted = false;
            int read = 0;
            int ch;
            while (read++ < DELIMITER_SAMPLE_CHARS && (ch = reader.read()) >= 0) {
                if (ch == 0xfeff && read == 1) continue;
                if (ch == '"') {
                    quoted = !quoted;
                    continue;
                }
                if (!quoted && (ch == '\n' || ch == '\r')) break;
                if (!quoted) {
                    for (int index = 0; index < candidates.length; index++) {
                        if (ch == candidates[index]) counts[index]++;
                    }
                }
            }
            int best = 0;
            for (int index = 1; index < counts.length; index++) {
                if (counts[index] > counts[best]) best = index;
            }
            return counts[best] == 0 ? ',' : candidates[best];
        }
    }

    private static String trimToNull(String value) {
        if (value == null || value.isBlank()) return null;
        return value.trim();
    }

    private static final class CsvRecordReader implements AutoCloseable {
        private final PushbackReader reader;
        private final char delimiter;
        private boolean firstCharacter = true;

        private CsvRecordReader(InputStream input, char delimiter) {
            this.reader = new PushbackReader(new BufferedReader(
                    new InputStreamReader(input, StandardCharsets.UTF_8)), 2);
            this.delimiter = delimiter;
        }

        private List<String> readRecord() throws IOException {
            while (true) {
                List<String> fields = new ArrayList<>();
                StringBuilder field = new StringBuilder();
                boolean quoted = false;
                boolean started = false;
                int ch;
                while ((ch = reader.read()) >= 0) {
                    if (firstCharacter) {
                        firstCharacter = false;
                        if (ch == 0xfeff) continue;
                    }
                    started = true;
                    if (quoted) {
                        if (ch == '"') {
                            int next = reader.read();
                            if (next == '"') {
                                field.append('"');
                            } else {
                                quoted = false;
                                if (next >= 0) reader.unread(next);
                            }
                        } else {
                            field.append((char) ch);
                        }
                        continue;
                    }
                    if (ch == '"' && field.length() == 0) {
                        quoted = true;
                    } else if (ch == delimiter) {
                        fields.add(field.toString());
                        field.setLength(0);
                    } else if (ch == '\n' || ch == '\r') {
                        if (ch == '\r') {
                            int next = reader.read();
                            if (next >= 0 && next != '\n') reader.unread(next);
                        }
                        fields.add(field.toString());
                        break;
                    } else {
                        field.append((char) ch);
                    }
                }
                if (ch < 0) {
                    if (!started && fields.isEmpty() && field.length() == 0) return null;
                    if (quoted) throw new BusinessException(400, "CSV 文件存在未闭合引号");
                    fields.add(field.toString());
                }
                if (fields.stream().allMatch(value -> value.trim().isEmpty())) {
                    if (ch < 0) return null;
                    continue;
                }
                return fields;
            }
        }

        @Override
        public void close() throws IOException {
            reader.close();
        }
    }
}
