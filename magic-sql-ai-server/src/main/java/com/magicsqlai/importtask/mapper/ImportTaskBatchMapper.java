package com.magicsqlai.importtask.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.magicsqlai.importtask.entity.ImportTaskBatchEntity;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface ImportTaskBatchMapper extends BaseMapper<ImportTaskBatchEntity> {
    @Select("SELECT * FROM import_task_batch WHERE task_id=#{taskId} ORDER BY batch_index")
    List<ImportTaskBatchEntity> selectByTaskId(@Param("taskId") String taskId);

    @Select("SELECT * FROM import_task_batch WHERE task_id=#{taskId} AND status='FAILED' AND sql_text IS NOT NULL ORDER BY batch_index")
    List<ImportTaskBatchEntity> selectRetryableFailed(@Param("taskId") String taskId);

    @Update("UPDATE import_task_batch SET status='RUNNING' WHERE id=#{id}")
    int markRunning(@Param("id") Long id);

    @Update("UPDATE import_task_batch SET status='COMPLETED', affected_rows=#{affectedRows}, error_message=NULL, sql_text=NULL WHERE id=#{id}")
    int markCompleted(@Param("id") Long id, @Param("affectedRows") int affectedRows);

    @Update("UPDATE import_task_batch SET status='FAILED', affected_rows=0, error_message=#{errorMessage} WHERE id=#{id}")
    int markFailed(@Param("id") Long id, @Param("errorMessage") String errorMessage);

    @Update("""
            UPDATE import_task_batch SET status='FAILED', affected_rows=0, error_message=#{errorMessage}
            WHERE task_id=#{taskId} AND status='PENDING'
            """)
    int markPendingFailedByTaskId(@Param("taskId") String taskId,
                                  @Param("errorMessage") String errorMessage);

    @Update("""
            UPDATE import_task_batch SET status='FAILED', error_message='应用重启前未完成'
            WHERE status IN ('PENDING','RUNNING')
            """)
    int markInterruptedBatchesFailed();

    @Delete("DELETE FROM import_task_batch WHERE task_id=#{taskId}")
    int deleteByTaskId(@Param("taskId") String taskId);
}
