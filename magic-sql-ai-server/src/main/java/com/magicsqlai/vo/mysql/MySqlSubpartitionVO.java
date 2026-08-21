package com.magicsqlai.vo.mysql;

import lombok.Data;

import java.time.LocalDateTime;

/**
 * MySQL subpartition metadata.
 */
@Data
public class MySqlSubpartitionVO {

    private String subpartitionName;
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
}
