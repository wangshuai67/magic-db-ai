package com.magicsqlai.vo.mysql;

import lombok.Data;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * MySQL table partition metadata. Values are read-only server metadata.
 */
@Data
public class MySqlPartitionVO {

    private String partitionName;
    private Integer ordinalPosition;
    private String method;
    private String expression;
    private String description;
    private Long tableRows;
    private Long avgRowLength;
    private Long dataLength;
    private Long maxDataLength;
    private Long indexLength;
    private Long dataFree;
    private LocalDateTime createTime;
    private LocalDateTime updateTime;
    private LocalDateTime checkTime;
    private Long checksum;
    private String comment;
    private String nodegroup;
    private String tablespaceName;
    private List<MySqlSubpartitionVO> subpartitions = new ArrayList<>();
}
