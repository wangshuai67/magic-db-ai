package com.magicsqlai.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.baomidou.mybatisplus.core.toolkit.Constants;
import com.magicsqlai.entity.BackupTask;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface BackupTaskMapper extends BaseMapper<BackupTask> {

    /**
     * Guard the legacy full-entity persistence path from reviving a task after cancellation or completion.
     * Explicit state transitions use a separate CAS wrapper in BackupServiceImpl; this override is the
     * final safety net for progress writes that still call BaseMapper.updateById().
     */
    @Override
    @Update("""
            <script>
            UPDATE backup_task
            SET backup_id = #{et.backupId},
                status = #{et.status},
                progress = #{et.progress},
                current_step = #{et.currentStep},
                completed_units = #{et.completedUnits},
                total_units = #{et.totalUnits},
                success_units = #{et.successUnits},
                failed_units = #{et.failedUnits},
                result_reference = #{et.resultReference},
                error_message = #{et.errorMessage},
                cancelable = #{et.cancelable},
                started_at = #{et.startedAt},
                finished_at = #{et.finishedAt},
                updated_at = #{et.updatedAt}
            WHERE task_id = #{et.taskId}
              AND (
                    status = #{et.status}
                    OR (
                        status IN ('PENDING', 'RUNNING')
                        AND #{et.status} IN ('RUNNING', 'CANCELING', 'COMPLETED', 'FAILED', 'CANCELED')
                    )
                    OR (status = 'CANCELING' AND #{et.status} = 'CANCELED')
                  )
            </script>
            """)
    int updateById(@Param(Constants.ENTITY) BackupTask entity);
}
