package com.magicsqlai.importtask.vo;

import lombok.Builder;
import lombok.Data;

@Data
@Builder
public class ImportTaskBatchVO {
    private Integer index;
    private Integer sourceStartRow;
    private Integer sourceEndRow;
    private Integer rowCount;
    private String status;
    private Integer affectedRows;
    private String errorMessage;
}
