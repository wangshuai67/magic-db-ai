package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.magicsqlai.dto.SchemaChangeDdlHistoryQueryDTO;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.entity.SqlHistory;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.mapper.SqlHistoryMapper;
import com.magicsqlai.service.SchemaChangeDdlHistoryService;
import com.magicsqlai.vo.PageResult;
import com.magicsqlai.vo.SchemaChangeDdlHistoryVO;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class SchemaChangeDdlHistoryServiceImpl implements SchemaChangeDdlHistoryService {

    private static final Pattern LEADING_COMMENTS = Pattern.compile("^(\\s*(--[^\\n]*\\n|/\\*[\\s\\S]*?\\*/))*\\s*", Pattern.CASE_INSENSITIVE);
    private static final Pattern DDL_PREFIX = Pattern.compile("^\\s*(CREATE|ALTER|DROP|TRUNCATE|RENAME)\\s+", Pattern.CASE_INSENSITIVE);
    private static final Pattern CREATE_PATTERN = Pattern.compile("^\\s*CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:TEMPORARY\\s+)?(TABLE|INDEX|UNIQUE\\s+INDEX|VIEW|DATABASE|SCHEMA|PROCEDURE|FUNCTION|TRIGGER)\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(.+?)(?:\\s|\\(|$)", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern ALTER_PATTERN = Pattern.compile("^\\s*ALTER\\s+(TABLE|DATABASE|SCHEMA|VIEW)\\s+(?:IF\\s+EXISTS\\s+)?(.+?)(?:\\s|$)", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern DROP_PATTERN = Pattern.compile("^\\s*DROP\\s+(TABLE|INDEX|VIEW|DATABASE|SCHEMA|PROCEDURE|FUNCTION|TRIGGER)\\s+(?:IF\\s+EXISTS\\s+)?(.+?)(?:\\s|;|$)", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern TRUNCATE_PATTERN = Pattern.compile("^\\s*TRUNCATE\\s+(?:TABLE\\s+)?(.+?)(?:\\s|;|$)", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);
    private static final Pattern RENAME_PATTERN = Pattern.compile("^\\s*RENAME\\s+TABLE\\s+(.+?)\\s+TO\\s+(.+?)(?:\\s|;|$)", Pattern.CASE_INSENSITIVE | Pattern.DOTALL);

    private final SqlHistoryMapper sqlHistoryMapper;
    private final DataSourceMapper dataSourceMapper;

    @Override
    public PageResult<SchemaChangeDdlHistoryVO> searchHistory(SchemaChangeDdlHistoryQueryDTO query) {
        int page = query.getPage() == null || query.getPage() < 1 ? 1 : query.getPage();
        int pageSize = query.getPageSize() == null || query.getPageSize() < 1 ? 20 : Math.min(query.getPageSize(), 100);

        LambdaQueryWrapper<SqlHistory> wrapper = baseWrapper(query)
                .orderByDesc(SqlHistory::getCreateTime);
        List<SqlHistory> candidates = sqlHistoryMapper.selectList(wrapper);

        String requiredType = normalize(query.getDdlType());
        List<SchemaChangeDdlHistoryVO> all = new ArrayList<>();
        for (SqlHistory history : candidates) {
            DdlInfo info = parseDdl(history.getSqlContent());
            if (info == null) continue;
            if (StringUtils.hasText(requiredType) && !requiredType.equals(info.ddlType())) continue;
            all.add(toVO(history, info));
        }

        long total = all.size();
        int from = Math.min((page - 1) * pageSize, all.size());
        int to = Math.min(from + pageSize, all.size());
        return PageResult.of(all.subList(from, to), total, page, pageSize);
    }

    private LambdaQueryWrapper<SqlHistory> baseWrapper(SchemaChangeDdlHistoryQueryDTO query) {
        LambdaQueryWrapper<SqlHistory> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(SqlHistory::getStatus, 1);
        if (query.getDataSourceId() != null) wrapper.eq(SqlHistory::getDataSourceId, query.getDataSourceId());
        if (StringUtils.hasText(query.getDatabaseName())) wrapper.eq(SqlHistory::getDatabaseName, query.getDatabaseName());
        if (query.getStartTime() != null) wrapper.ge(SqlHistory::getCreateTime, query.getStartTime());
        if (query.getEndTime() != null) wrapper.le(SqlHistory::getCreateTime, query.getEndTime());
        if (StringUtils.hasText(query.getKeyword())) wrapper.like(SqlHistory::getSqlContent, query.getKeyword());
        // Coarse database-side pre-filter; final filtering still uses parser for compatibility with old history rows.
        wrapper.and(w -> w.like(SqlHistory::getSqlContent, "CREATE")
                .or().like(SqlHistory::getSqlContent, "ALTER")
                .or().like(SqlHistory::getSqlContent, "DROP")
                .or().like(SqlHistory::getSqlContent, "TRUNCATE")
                .or().like(SqlHistory::getSqlContent, "RENAME"));
        return wrapper;
    }

    private SchemaChangeDdlHistoryVO toVO(SqlHistory history, DdlInfo info) {
        SchemaChangeDdlHistoryVO vo = new SchemaChangeDdlHistoryVO();
        vo.setId(history.getId());
        vo.setDataSourceId(history.getDataSourceId());
        if (history.getDataSourceId() != null) {
            DataSource ds = dataSourceMapper.selectById(history.getDataSourceId());
            vo.setDataSourceName(ds != null ? ds.getName() : "未知数据源");
        }
        vo.setDatabaseName(history.getDatabaseName());
        vo.setSqlContent(history.getSqlContent());
        vo.setExecutionTime(history.getExecutionTime());
        vo.setRowCount(history.getRowCount());
        vo.setStatus(history.getStatus());
        vo.setCreateTime(history.getCreateTime());
        vo.setDdlType(info.ddlType());
        vo.setObjectType(info.objectType());
        vo.setObjectName(info.objectName());
        vo.setParsed(info.parsed());
        Risk risk = assessRisk(history.getSqlContent(), info);
        vo.setRiskLevel(risk.level());
        vo.setRiskDescription(risk.description());
        return vo;
    }

    private DdlInfo parseDdl(String sql) {
        String s = stripLeadingComments(sql);
        if (!DDL_PREFIX.matcher(s).find()) return null;
        Matcher m = CREATE_PATTERN.matcher(s);
        if (m.find()) {
            String objectType = normalizeObjectType(m.group(1));
            return new DdlInfo("CREATE", objectType, cleanIdentifier(m.group(2)), true);
        }
        m = ALTER_PATTERN.matcher(s);
        if (m.find()) return new DdlInfo("ALTER", normalizeObjectType(m.group(1)), cleanIdentifier(m.group(2)), true);
        m = DROP_PATTERN.matcher(s);
        if (m.find()) return new DdlInfo("DROP", normalizeObjectType(m.group(1)), cleanIdentifier(m.group(2)), true);
        m = TRUNCATE_PATTERN.matcher(s);
        if (m.find()) return new DdlInfo("TRUNCATE", "TABLE", cleanIdentifier(m.group(1)), true);
        m = RENAME_PATTERN.matcher(s);
        if (m.find()) return new DdlInfo("RENAME", "TABLE", cleanIdentifier(m.group(1)) + " -> " + cleanIdentifier(m.group(2)), true);
        Matcher prefix = DDL_PREFIX.matcher(s);
        String ddlType = prefix.find() ? normalize(prefix.group(1)) : "DDL";
        return new DdlInfo(ddlType, "UNKNOWN", "未识别对象", false);
    }

    private Risk assessRisk(String sql, DdlInfo info) {
        String upper = stripLeadingComments(sql).toUpperCase(Locale.ROOT);
        if (!info.parsed()) return new Risk("REVIEW", "未识别 DDL，需人工确认");
        if (upper.matches("(?s).*\\bDROP\\s+(TABLE|DATABASE|SCHEMA)\\b.*") || upper.matches("(?s).*\\bTRUNCATE\\b.*")) {
            return new Risk("HIGH", "破坏性结构变更");
        }
        if (upper.matches("(?s).*\\bDROP\\s+COLUMN\\b.*") || upper.matches("(?s).*\\b(MODIFY|CHANGE)\\s+(COLUMN\\s+)?[A-Z0-9_`\".]+.*")) {
            return new Risk("MEDIUM_HIGH", "字段删除或类型变更");
        }
        if (upper.matches("(?s).*\\bCREATE\\s+UNIQUE\\s+INDEX\\b.*") || upper.matches("(?s).*\\bADD\\s+UNIQUE\\b.*")) {
            return new Risk("MEDIUM_HIGH", "唯一约束或唯一索引变更");
        }
        if (upper.matches("(?s).*\\bCREATE\\s+TABLE\\b.*") || upper.matches("(?s).*\\bADD\\s+COLUMN\\b.*") || upper.matches("(?s).*\\bCREATE\\s+INDEX\\b.*")) {
            return new Risk("MEDIUM", "新增结构对象");
        }
        return new Risk("LOW", "结构变更");
    }

    private String stripLeadingComments(String sql) {
        return LEADING_COMMENTS.matcher(sql == null ? "" : sql).replaceFirst("").trim();
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
    }

    private String normalizeObjectType(String value) {
        String type = normalize(value).replaceAll("\\s+", "_");
        return "SCHEMA".equals(type) ? "DATABASE" : type;
    }

    private String cleanIdentifier(String raw) {
        if (raw == null) return "未识别对象";
        String s = raw.trim();
        s = s.replaceFirst("(?i)^ONLY\\s+", "");
        int comma = s.indexOf(',');
        if (comma >= 0) s = s.substring(0, comma);
        s = s.replaceAll("^[`\\\"']+|[`\\\"';]+$", "");
        return s.isBlank() ? "未识别对象" : s;
    }

    private record DdlInfo(String ddlType, String objectType, String objectName, boolean parsed) {}
    private record Risk(String level, String description) {}
}
