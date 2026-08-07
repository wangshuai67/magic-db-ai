package com.magicsqlai.vo;

import lombok.Data;

import java.util.List;

@Data
public class DataTransferProgressVO {
    private String taskId;
    private String currentTable;
    private int completedTables;
    private int totalTables;
    private long currentTableRowsTransferred;
    private String status; // RUNNING, COMPLETED, FAILED
    private String message;

    /**
     * 终态汇总。异步传输时前端只能拿到 /progress，拿不到 execute 的同步结果对象，
     * 原先这几项一律缺失：结果页的按表明细永远是空表，失败表数只能从 message
     * 里正则抠，总行数退化成"最后一张表的行数"。任务里本来就算好了这些值，
     * 到达终态时一并挂到 progress 上给前端。
     */
    private Integer successTables;
    private Integer failedTables;
    private Long totalRowsTransferred;
    private Long totalDurationMs;
    private List<DataTransferResultVO.TableTransferResult> tableResults;
}
