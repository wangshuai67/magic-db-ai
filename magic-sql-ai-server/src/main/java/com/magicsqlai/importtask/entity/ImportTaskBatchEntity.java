package com.magicsqlai.importtask.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;

@Data
@TableName("import_task_batch")
public class ImportTaskBatchEntity {
    @TableId(type = IdType.AUTO)
    private Long id;
    private String taskId;
    private Integer batchIndex;
    private Integer sourceStartRow;
    private Integer sourceEndRow;
    private Integer rowCount;
    private String sqlText;
    private String status;
    private Integer affectedRows;
    private String errorMessage;
}
