package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataDictionaryService;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.TableVO;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

import java.sql.SQLException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

@Slf4j
@Service
@RequiredArgsConstructor
public class DataDictionaryServiceImpl implements DataDictionaryService {

    private final MetadataService metadataService;
    private final DataSourceMapper dataSourceMapper;

    @Override
    public String generateDictionary(Long dataSourceId, String databaseName, String schemaName,
                                     List<String> tableNames, String format) throws SQLException {
        DataSource ds = dataSourceMapper.selectById(dataSourceId);
        if (ds == null) throw new BusinessException("数据源不存在");

        String normalizedFormat = format == null ? "html" : format.trim().toLowerCase(Locale.ROOT);
        if (!Set.of("html", "markdown").contains(normalizedFormat)) {
            throw new BusinessException("不支持的数据字典格式: " + format);
        }

        List<String> requestedTables = tableNames != null && !tableNames.isEmpty()
                ? tableNames
                : metadataService.getTables(dataSourceId, databaseName, schemaName);
        List<String> tables = new ArrayList<>(new LinkedHashSet<>(requestedTables == null ? List.of() : requestedTables));
        tables.removeIf(t -> t == null || t.isBlank());

        String dsName = ds.getName() != null ? ds.getName() : ds.getHost();
        String timestamp = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));

        List<TableVO> tableDetails = new ArrayList<>(tables.size());
        for (String tableName : tables) {
            try {
                TableVO detail = metadataService.getTableDetail(dataSourceId, databaseName, schemaName, tableName);
                if (detail == null) {
                    throw new BusinessException("表 " + tableName + " 未返回元数据");
                }
                tableDetails.add(detail);
            } catch (BusinessException e) {
                throw e;
            } catch (Exception e) {
                log.warn("Failed to read metadata for table {}", tableName, e);
                throw new BusinessException("读取表 " + tableName + " 的元数据失败: " + rootMessage(e), e);
            }
        }

        if ("html".equals(normalizedFormat)) {
            return generateHtml(dsName, databaseName, schemaName, timestamp, tableDetails);
        }
        return generateMarkdown(dsName, databaseName, schemaName, timestamp, tableDetails);
    }

    private String generateHtml(String dsName, String databaseName, String schemaName,
                                String timestamp, List<TableVO> tables) {
        StringBuilder sb = new StringBuilder();
        sb.append("<!DOCTYPE html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\">")
          .append("<title>数据字典 - ").append(escHtml(databaseName)).append("</title>\n")
          .append("<style>\n")
          .append("body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;margin:20px;background:#f9fafb;color:#1f2937}\n")
          .append("h1{font-size:20px;margin-bottom:4px}\n")
          .append(".meta{color:#6b7280;font-size:13px;margin-bottom:24px}\n")
          .append(".table-section{margin-bottom:24px;background:#fff;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden}\n")
          .append(".table-section h2{font-size:14px;padding:10px 14px;margin:0;background:#f3f4f6;border-bottom:1px solid #e5e7eb}\n")
          .append(".table-section .comment{color:#6b7280;font-weight:normal;margin-left:8px;font-size:13px}\n")
          .append("table{width:100%;border-collapse:collapse;font-size:13px}\n")
          .append("th{background:#f9fafb;text-align:left;padding:6px 10px;border:1px solid #e5e7eb;font-weight:600}\n")
          .append("td{padding:6px 10px;border:1px solid #e5e7eb}\n")
          .append(".tag{display:inline-block;padding:1px 6px;border-radius:3px;font-size:11px;margin-right:4px}\n")
          .append(".tag-pk{background:#fef3c7;color:#92400e}\n")
          .append(".tag-fk{background:#dbeafe;color:#1e40af}\n")
          .append(".index-section,.fk-section,.check-section{padding:10px 14px;border-top:1px solid #e5e7eb}\n")
          .append(".index-section h3,.fk-section h3,.check-section h3{font-size:12px;color:#6b7280;margin:0 0 6px}\n")
          .append("</style></head><body>\n");

        sb.append("<h1>数据字典</h1>\n");
        sb.append("<div class=\"meta\">").append(escHtml(dsName)).append(" / ").append(escHtml(databaseName));
        if (schemaName != null && !schemaName.isBlank()) {
            sb.append(" / ").append(escHtml(schemaName));
        }
        sb.append(" — 生成于 ").append(timestamp).append("</div>\n");

        for (TableVO table : tables) {
            Set<String> fkCols = table.getForeignKeys() != null
                    ? table.getForeignKeys().stream().map(TableVO.ForeignKeyVO::getColumnName).collect(Collectors.toSet())
                    : Set.of();

            sb.append("<div class=\"table-section\">\n");
            sb.append("<h2>").append(escHtml(table.getTableName()));
            if (table.getTableComment() != null && !table.getTableComment().isEmpty()) {
                sb.append("<span class=\"comment\">").append(escHtml(table.getTableComment())).append("</span>");
            }
            sb.append("</h2>\n");

            sb.append("<table><tr><th>列名</th><th>类型</th><th>可空</th><th>默认值</th><th>注释</th><th>约束</th></tr>\n");
            List<TableVO.ColumnVO> columns = table.getColumns() != null ? table.getColumns() : List.of();
            for (TableVO.ColumnVO col : columns) {
                sb.append("<tr>");
                sb.append("<td>").append(escHtml(col.getColumnName())).append("</td>");
                sb.append("<td>").append(escHtml(formatType(col))).append("</td>");
                sb.append("<td>").append(Boolean.TRUE.equals(col.getNullable()) ? "YES" : "NO").append("</td>");
                sb.append("<td>").append(escHtml(col.getDefaultValue() != null ? col.getDefaultValue() : "")).append("</td>");
                sb.append("<td>").append(escHtml(col.getColumnComment() != null ? col.getColumnComment() : "")).append("</td>");
                sb.append("<td>");
                if (Boolean.TRUE.equals(col.getPrimaryKey())) sb.append("<span class=\"tag tag-pk\">PK</span>");
                if (fkCols.contains(col.getColumnName())) sb.append("<span class=\"tag tag-fk\">FK</span>");
                sb.append("</td>");
                sb.append("</tr>\n");
            }
            sb.append("</table>\n");

            if (table.getIndices() != null && !table.getIndices().isEmpty()) {
                sb.append("<div class=\"index-section\"><h3>索引</h3><table><tr><th>索引名</th><th>唯一</th><th>列</th></tr>\n");
                for (TableVO.IndexVO idx : table.getIndices()) {
                    sb.append("<tr><td>").append(escHtml(idx.getIndexName())).append("</td>");
                    sb.append("<td>").append(Boolean.TRUE.equals(idx.getUnique()) ? "YES" : "NO").append("</td>");
                    sb.append("<td>").append(escHtml(String.join(", ", idx.getColumnNames() != null ? idx.getColumnNames() : List.of()))).append("</td></tr>\n");
                }
                sb.append("</table></div>\n");
            }

            if (table.getForeignKeys() != null && !table.getForeignKeys().isEmpty()) {
                sb.append("<div class=\"fk-section\"><h3>外键</h3><table><tr><th>约束名</th><th>列</th><th>引用表</th><th>引用列</th></tr>\n");
                for (TableVO.ForeignKeyVO fk : table.getForeignKeys()) {
                    sb.append("<tr><td>").append(escHtml(fk.getConstraintName() != null ? fk.getConstraintName() : "")).append("</td>");
                    sb.append("<td>").append(escHtml(fk.getColumnName())).append("</td>");
                    sb.append("<td>").append(escHtml(fk.getReferencedTableName())).append("</td>");
                    sb.append("<td>").append(escHtml(fk.getReferencedColumnName())).append("</td></tr>\n");
                }
                sb.append("</table></div>\n");
            }

            if (table.getCheckConstraints() != null && !table.getCheckConstraints().isEmpty()) {
                sb.append("<div class=\"check-section\"><h3>CHECK 约束</h3><table><tr><th>约束名</th><th>表达式</th></tr>\n");
                for (TableVO.CheckConstraintVO chk : table.getCheckConstraints()) {
                    sb.append("<tr><td>").append(escHtml(chk.getConstraintName() != null ? chk.getConstraintName() : "")).append("</td>");
                    sb.append("<td>").append(escHtml(chk.getCheckClause() != null ? chk.getCheckClause() : "")).append("</td></tr>\n");
                }
                sb.append("</table></div>\n");
            }

            sb.append("</div>\n");
        }

        sb.append("</body></html>");
        return sb.toString();
    }

    private String generateMarkdown(String dsName, String databaseName, String schemaName,
                                    String timestamp, List<TableVO> tables) {
        StringBuilder sb = new StringBuilder();
        sb.append("# 数据字典 — ").append(escMd(databaseName)).append("\n\n");
        sb.append("> ").append(escMd(dsName)).append(" / ").append(escMd(databaseName));
        if (schemaName != null && !schemaName.isBlank()) {
            sb.append(" / ").append(escMd(schemaName));
        }
        sb.append(" — ").append(timestamp).append("\n\n");

        for (TableVO table : tables) {
            Set<String> fkCols = table.getForeignKeys() != null
                    ? table.getForeignKeys().stream().map(TableVO.ForeignKeyVO::getColumnName).collect(Collectors.toSet())
                    : Set.of();

            sb.append("## ").append(escMd(table.getTableName()));
            if (table.getTableComment() != null && !table.getTableComment().isEmpty()) {
                sb.append(" — ").append(escMd(table.getTableComment()));
            }
            sb.append("\n\n");

            sb.append("| 列名 | 类型 | 可空 | 默认值 | 注释 | 约束 |\n|------|------|------|--------|------|------|\n");
            List<TableVO.ColumnVO> columns = table.getColumns() != null ? table.getColumns() : List.of();
            for (TableVO.ColumnVO col : columns) {
                String tags = "";
                if (Boolean.TRUE.equals(col.getPrimaryKey())) tags += "PK";
                if (fkCols.contains(col.getColumnName())) tags += (tags.isEmpty() ? "" : ", ") + "FK";
                sb.append("| ").append(escMd(col.getColumnName()))
                  .append(" | ").append(escMd(formatType(col)))
                  .append(" | ").append(Boolean.TRUE.equals(col.getNullable()) ? "YES" : "NO")
                  .append(" | ").append(escMd(col.getDefaultValue()))
                  .append(" | ").append(escMd(col.getColumnComment()))
                  .append(" | ").append(tags)
                  .append(" |\n");
            }
            sb.append("\n");

            if (table.getIndices() != null && !table.getIndices().isEmpty()) {
                sb.append("### 索引\n\n| 索引名 | 唯一 | 列 |\n|--------|------|----|\n");
                for (TableVO.IndexVO idx : table.getIndices()) {
                    sb.append("| ").append(escMd(idx.getIndexName()))
                      .append(" | ").append(Boolean.TRUE.equals(idx.getUnique()) ? "YES" : "NO")
                      .append(" | ").append(escMd(String.join(", ", idx.getColumnNames() != null ? idx.getColumnNames() : List.of())))
                      .append(" |\n");
                }
                sb.append("\n");
            }

            if (table.getForeignKeys() != null && !table.getForeignKeys().isEmpty()) {
                sb.append("### 外键\n\n| 约束名 | 列 | 引用表 | 引用列 |\n|--------|----|--------|--------|\n");
                for (TableVO.ForeignKeyVO fk : table.getForeignKeys()) {
                    sb.append("| ").append(escMd(fk.getConstraintName()))
                      .append(" | ").append(escMd(fk.getColumnName()))
                      .append(" | ").append(escMd(fk.getReferencedTableName()))
                      .append(" | ").append(escMd(fk.getReferencedColumnName()))
                      .append(" |\n");
                }
                sb.append("\n");
            }

            if (table.getCheckConstraints() != null && !table.getCheckConstraints().isEmpty()) {
                sb.append("### CHECK 约束\n\n| 约束名 | 表达式 |\n|--------|--------|\n");
                for (TableVO.CheckConstraintVO chk : table.getCheckConstraints()) {
                    sb.append("| ").append(escMd(chk.getConstraintName()))
                      .append(" | ").append(escMd(chk.getCheckClause()))
                      .append(" |\n");
                }
                sb.append("\n");
            }
        }

        return sb.toString();
    }

    private String formatType(TableVO.ColumnVO col) {
        String type = col.getDataType() != null ? col.getDataType() : "";
        if (col.getColumnSize() != null && col.getColumnSize() > 0) {
            type += "(" + col.getColumnSize();
            if (col.getDecimalDigits() != null && col.getDecimalDigits() > 0) {
                type += "," + col.getDecimalDigits();
            }
            type += ")";
        }
        return type;
    }

    private String escHtml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }

    /**
     * 转义 Markdown 文本和表格单元格。换行会拆散表格行，Markdown 标点会改变字面内容。
     */
    String escMd(String s) { // package-private for unit test
        if (s == null) return "";
        String normalized = s.replace("\r\n", " ").replace("\n", " ").replace("\r", " ");
        String markdownPunctuation = "\\*_{}[]<>()#+-.!|~";
        StringBuilder escaped = new StringBuilder(normalized.length());
        for (int i = 0; i < normalized.length(); i++) {
            char ch = normalized.charAt(i);
            if (ch == 96 || markdownPunctuation.indexOf(ch) >= 0) escaped.append('\\');
            escaped.append(ch);
        }
        return escaped.toString();
    }

    private String rootMessage(Throwable error) {
        Throwable current = error;
        while (current.getCause() != null && current.getCause() != current) current = current.getCause();
        String message = current.getMessage();
        return message == null || message.isBlank() ? current.getClass().getSimpleName() : message;
    }
}
