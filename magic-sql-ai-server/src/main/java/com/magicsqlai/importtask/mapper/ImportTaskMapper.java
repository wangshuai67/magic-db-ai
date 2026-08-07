package com.magicsqlai.importtask.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.magicsqlai.importtask.entity.ImportTaskEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface ImportTaskMapper extends BaseMapper<ImportTaskEntity> {
    @Update("""
            UPDATE import_task SET status='RUNNING', started_at=CURRENT_TIMESTAMP,
                current_step='准备执行', cancelable=TRUE, updated_at=CURRENT_TIMESTAMP
            WHERE task_id=#{taskId} AND status='PENDING' AND cancel_requested=FALSE
            """)
    int markRunning(@Param("taskId") String taskId);

    @Update("""
            UPDATE import_task SET total_units=#{totalUnits}, current_step='等待执行',
                updated_at=CURRENT_TIMESTAMP
            WHERE task_id=#{taskId} AND status='PENDING' AND cancel_requested=FALSE
            """)
    int markParsed(@Param("taskId") String taskId, @Param("totalUnits") int totalUnits);

    @Update("""
            UPDATE import_task SET status='CANCELING', cancel_requested=TRUE,
                current_step='正在安全停止', cancelable=FALSE, updated_at=CURRENT_TIMESTAMP
            WHERE task_id=#{taskId} AND status IN ('PENDING','RUNNING')
            """)
    int requestCancel(@Param("taskId") String taskId);

    @Select("SELECT cancel_requested FROM import_task WHERE task_id=#{taskId}")
    Boolean isCancelRequested(@Param("taskId") String taskId);

    @Update("""
            UPDATE import_task SET progress=#{progress}, current_step=#{currentStep},
                completed_units=#{completedUnits}, success_units=#{successUnits}, failed_units=#{failedUnits},
                success_rows=#{successRows}, failed_rows=#{failedRows}, updated_at=CURRENT_TIMESTAMP
            WHERE task_id=#{taskId} AND status IN ('RUNNING','CANCELING')
            """)
    int updateProgress(@Param("taskId") String taskId,
                       @Param("progress") int progress,
                       @Param("currentStep") String currentStep,
                       @Param("completedUnits") int completedUnits,
                       @Param("successUnits") int successUnits,
                       @Param("failedUnits") int failedUnits,
                       @Param("successRows") int successRows,
                       @Param("failedRows") int failedRows);

    @Update("""
            UPDATE import_task SET status=#{status}, progress=#{progress}, current_step=#{currentStep},
                completed_units=#{completedUnits}, success_units=#{successUnits}, failed_units=#{failedUnits},
                success_rows=#{successRows}, failed_rows=#{failedRows}, error_message=#{errorMessage},
                cancelable=FALSE, finished_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
            WHERE task_id=#{taskId} AND status=#{expectedStatus}
              AND ((#{status}='CANCELED' AND status IN ('PENDING','RUNNING','CANCELING'))
                OR (#{status} IN ('COMPLETED','COMPLETED_WITH_ERRORS','FAILED')
                    AND status IN ('PENDING','RUNNING')))
            """)
    int finish(@Param("taskId") String taskId,
               @Param("expectedStatus") String expectedStatus,
               @Param("status") String status,
               @Param("progress") int progress,
               @Param("currentStep") String currentStep,
               @Param("completedUnits") int completedUnits,
               @Param("successUnits") int successUnits,
               @Param("failedUnits") int failedUnits,
               @Param("successRows") int successRows,
               @Param("failedRows") int failedRows,
               @Param("errorMessage") String errorMessage);

    @Update("""
            UPDATE import_task SET status='CANCELED', current_step='取消已完成',
                error_message=NULL, cancelable=FALSE, finished_at=CURRENT_TIMESTAMP,
                updated_at=CURRENT_TIMESTAMP
            WHERE status='CANCELING'
            """)
    int markInterruptedCancelingTasksCanceled();

    @Update("""
            UPDATE import_task SET status='FAILED', current_step='任务已中断',
                error_message='应用重启，后台导入已中断；可重试失败批次', cancelable=FALSE,
                finished_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
            WHERE status IN ('PENDING','RUNNING')
            """)
    int markInterruptedTasksFailed();
}
