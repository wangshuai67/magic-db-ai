package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.MySqlPartitionMetadataService;
import com.magicsqlai.vo.mysql.MySqlPartitionVO;
import com.magicsqlai.vo.mysql.MySqlSubpartitionVO;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class MySqlPartitionMetadataServiceImpl implements MySqlPartitionMetadataService {

    static final String PARTITIONS_SQL = "SELECT PARTITION_NAME, SUBPARTITION_NAME, "
            + "PARTITION_ORDINAL_POSITION, SUBPARTITION_ORDINAL_POSITION, "
            + "PARTITION_METHOD, SUBPARTITION_METHOD, PARTITION_EXPRESSION, SUBPARTITION_EXPRESSION, "
            + "PARTITION_DESCRIPTION, TABLE_ROWS, AVG_ROW_LENGTH, DATA_LENGTH, MAX_DATA_LENGTH, "
            + "INDEX_LENGTH, DATA_FREE, CREATE_TIME, UPDATE_TIME, CHECK_TIME, CHECKSUM, "
            + "PARTITION_COMMENT, NODEGROUP, TABLESPACE_NAME "
            + "FROM information_schema.PARTITIONS "
            + "WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND PARTITION_NAME IS NOT NULL "
            + "ORDER BY PARTITION_ORDINAL_POSITION, SUBPARTITION_ORDINAL_POSITION";

    private final DataSourceMapper dataSourceMapper;
    private final DataSourcePasswordCrypto passwordCrypto;

    @Override
    public List<MySqlPartitionVO> getPartitions(Long dataSourceId, String databaseName, String tableName)
            throws SQLException {
        if (dataSourceId == null) {
            throw new BusinessException("数据源不能为空");
        }
        String database = requireText(databaseName, "数据库名不能为空");
        String table = requireText(tableName, "表名不能为空");

        DataSource config = dataSourceMapper.selectById(dataSourceId);
        if (config == null) {
            throw new BusinessException("数据源不存在");
        }
        if (!isNativeMySql(config.getDbType())) {
            throw new BusinessException("当前仅支持 MySQL 兼容分区元数据");
        }

        JdbcTemplate jdbc = jdbcTemplate(config);
        return jdbc.query(PARTITIONS_SQL, statement -> {
            statement.setString(1, database);
            statement.setString(2, table);
        }, (ResultSet rs) -> mapRows(rs));
    }

    static boolean isNativeMySql(String dbType) {
        if (dbType == null) return false;
        String normalized = dbType.trim().toUpperCase(Locale.ROOT).replaceAll("[ _-]", "");
        return normalized.equals("MYSQL")
                || normalized.equals("MARIADB")
                || normalized.equals("PERCONA")
                || normalized.equals("PERCONASERVERFORMYSQL");
    }

    static List<MySqlPartitionVO> mapRows(ResultSet rs) throws SQLException {
        Map<String, MySqlPartitionVO> partitions = new LinkedHashMap<>();
        while (rs.next()) {
            String partitionName = rs.getString("PARTITION_NAME");
            if (partitionName == null || partitionName.isBlank()) {
                continue;
            }
            MySqlPartitionVO partition = partitions.computeIfAbsent(partitionName,
                    ignored -> mapPartition(rs));
            String subpartitionName = rs.getString("SUBPARTITION_NAME");
            if (subpartitionName != null && !subpartitionName.isBlank()) {
                MySqlSubpartitionVO subpartition = mapSubpartition(rs);
                partition.getSubpartitions().add(subpartition);
                aggregatePartitionStats(partition, subpartition);
            }
        }
        return new ArrayList<>(partitions.values());
    }

    private static MySqlPartitionVO mapPartition(ResultSet rs) {
        MySqlPartitionVO vo = new MySqlPartitionVO();
        try {
            vo.setPartitionName(rs.getString("PARTITION_NAME"));
            vo.setOrdinalPosition(getInteger(rs, "PARTITION_ORDINAL_POSITION"));
            vo.setMethod(rs.getString("PARTITION_METHOD"));
            vo.setExpression(rs.getString("PARTITION_EXPRESSION"));
            vo.setDescription(rs.getString("PARTITION_DESCRIPTION"));
            vo.setComment(rs.getString("PARTITION_COMMENT"));
            vo.setNodegroup(rs.getString("NODEGROUP"));
            vo.setTablespaceName(rs.getString("TABLESPACE_NAME"));
            if (rs.getString("SUBPARTITION_NAME") == null) {
                copyStats(vo, rs);
            }
            return vo;
        } catch (SQLException e) {
            throw new PartitionMetadataMappingException(e);
        }
    }

    private static MySqlSubpartitionVO mapSubpartition(ResultSet rs) {
        try {
            MySqlSubpartitionVO vo = new MySqlSubpartitionVO();
            vo.setSubpartitionName(rs.getString("SUBPARTITION_NAME"));
            vo.setOrdinalPosition(getInteger(rs, "SUBPARTITION_ORDINAL_POSITION"));
            vo.setMethod(rs.getString("SUBPARTITION_METHOD"));
            vo.setExpression(rs.getString("SUBPARTITION_EXPRESSION"));
            vo.setDescription(rs.getString("PARTITION_DESCRIPTION"));
            vo.setComment(rs.getString("PARTITION_COMMENT"));
            vo.setNodegroup(rs.getString("NODEGROUP"));
            vo.setTablespaceName(rs.getString("TABLESPACE_NAME"));
            copyStats(vo, rs);
            return vo;
        } catch (SQLException e) {
            throw new PartitionMetadataMappingException(e);
        }
    }

    private static void aggregatePartitionStats(MySqlPartitionVO partition, MySqlSubpartitionVO child) {
        partition.setTableRows(sum(partition.getTableRows(), child.getTableRows()));
        partition.setDataLength(sum(partition.getDataLength(), child.getDataLength()));
        partition.setMaxDataLength(sum(partition.getMaxDataLength(), child.getMaxDataLength()));
        partition.setIndexLength(sum(partition.getIndexLength(), child.getIndexLength()));
        partition.setDataFree(sum(partition.getDataFree(), child.getDataFree()));
        partition.setChecksum(sum(partition.getChecksum(), child.getChecksum()));
        if (partition.getAvgRowLength() == null) {
            partition.setAvgRowLength(child.getAvgRowLength());
        }
        if (partition.getCreateTime() == null) partition.setCreateTime(child.getCreateTime());
        if (partition.getUpdateTime() == null) partition.setUpdateTime(child.getUpdateTime());
        if (partition.getCheckTime() == null) partition.setCheckTime(child.getCheckTime());
    }

    private static void copyStats(MySqlPartitionVO vo, ResultSet rs) throws SQLException {
        vo.setTableRows(getLong(rs, "TABLE_ROWS"));
        vo.setAvgRowLength(getLong(rs, "AVG_ROW_LENGTH"));
        vo.setDataLength(getLong(rs, "DATA_LENGTH"));
        vo.setMaxDataLength(getLong(rs, "MAX_DATA_LENGTH"));
        vo.setIndexLength(getLong(rs, "INDEX_LENGTH"));
        vo.setDataFree(getLong(rs, "DATA_FREE"));
        vo.setCreateTime(getDateTime(rs, "CREATE_TIME"));
        vo.setUpdateTime(getDateTime(rs, "UPDATE_TIME"));
        vo.setCheckTime(getDateTime(rs, "CHECK_TIME"));
        vo.setChecksum(getLong(rs, "CHECKSUM"));
    }

    private static void copyStats(MySqlSubpartitionVO vo, ResultSet rs) throws SQLException {
        vo.setTableRows(getLong(rs, "TABLE_ROWS"));
        vo.setAvgRowLength(getLong(rs, "AVG_ROW_LENGTH"));
        vo.setDataLength(getLong(rs, "DATA_LENGTH"));
        vo.setMaxDataLength(getLong(rs, "MAX_DATA_LENGTH"));
        vo.setIndexLength(getLong(rs, "INDEX_LENGTH"));
        vo.setDataFree(getLong(rs, "DATA_FREE"));
        vo.setCreateTime(getDateTime(rs, "CREATE_TIME"));
        vo.setUpdateTime(getDateTime(rs, "UPDATE_TIME"));
        vo.setCheckTime(getDateTime(rs, "CHECK_TIME"));
        vo.setChecksum(getLong(rs, "CHECKSUM"));
    }

    private static Long sum(Long left, Long right) {
        if (left == null) return right;
        if (right == null) return left;
        return left + right;
    }

    private static Integer getInteger(ResultSet rs, String column) throws SQLException {
        int value = rs.getInt(column);
        return rs.wasNull() ? null : value;
    }

    private static Long getLong(ResultSet rs, String column) throws SQLException {
        long value = rs.getLong(column);
        return rs.wasNull() ? null : value;
    }

    private static LocalDateTime getDateTime(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toLocalDateTime();
    }

    private JdbcTemplate jdbcTemplate(DataSource config) {
        DataSource copy = new DataSource();
        BeanUtils.copyProperties(config, copy);
        copy.setPassword(passwordCrypto.decryptIfPresent(config.getPassword()));
        try {
            return DynamicDataSource.getJdbcTemplate(copy, config.getDatabaseName());
        } catch (SQLException e) {
            throw new BusinessException("获取 MySQL 连接失败: " + e.getMessage());
        }
    }

    private static String requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new BusinessException(message);
        }
        return value.trim();
    }

    static class PartitionMetadataMappingException extends RuntimeException {
        PartitionMetadataMappingException(SQLException cause) {
            super(cause);
        }
    }
}
