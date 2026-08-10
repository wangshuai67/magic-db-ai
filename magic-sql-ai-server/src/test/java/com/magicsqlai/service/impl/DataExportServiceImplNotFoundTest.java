package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DataExportSchemaInitializer;
import com.magicsqlai.config.SqlSafetyConfig;
import com.magicsqlai.entity.DataExportTask;
import com.magicsqlai.mapper.DataExportTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.SqlSafetyGuardService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 「拿不到导出文件」必须带 404 业务码。
 *
 * <p>{@code DataExportController.download} 靠 {@link BusinessException#getCode()} 决定 HTTP
 * 状态；这里若退回默认 500，下载接口就会回 HTTP 500 而不是 404，
 * 更早的版本（不带 code）甚至会走 GlobalExceptionHandler 变成 HTTP 200 + JSON 错误体，
 * 被客户端当成导出内容存成 .xlsx / .csv。
 */
class DataExportServiceImplNotFoundTest {

    private DataExportTaskMapper taskMapper;
    private DataExportServiceImpl service;

    @TempDir
    Path tempDir;

    @BeforeEach
    void setUp() {
        taskMapper = mock(DataExportTaskMapper.class);
        service = new DataExportServiceImpl(
                mock(DataExportSchemaInitializer.class),
                taskMapper,
                mock(DataSourceMapper.class),
                mock(DataSourcePasswordCrypto.class),
                mock(SqlSafetyGuardService.class),
                mock(SqlSafetyConfig.class)
        );
    }

    @Test
    void getTask_marksMissingTaskAs404() {
        when(taskMapper.selectById("nope")).thenReturn(null);

        BusinessException e = assertThrows(BusinessException.class, () -> service.getTask("nope"));
        assertEquals(404, e.getCode());
        assertEquals("导出任务不存在: nope", e.getMessage());
    }

    @Test
    void getTaskFile_marksMissingTaskAs404() {
        when(taskMapper.selectById("nope")).thenReturn(null);

        BusinessException e = assertThrows(BusinessException.class, () -> service.getTaskFile("nope"));
        assertEquals(404, e.getCode());
        assertEquals("导出任务不存在: nope", e.getMessage());
    }

    /** 任务还没跑完（状态非 SUCCESS）→ 404，不是 500。 */
    @Test
    void getTaskFile_marksUnfinishedTaskAs404() {
        DataExportTask running = new DataExportTask();
        running.setTaskId("T-run");
        running.setStatus("RUNNING");
        when(taskMapper.selectById("T-run")).thenReturn(running);

        BusinessException e = assertThrows(BusinessException.class, () -> service.getTaskFile("T-run"));
        assertEquals(404, e.getCode());
        assertEquals("导出文件尚未生成完成", e.getMessage());
    }

    /** 状态是 SUCCESS 但 filePath 为空 → 仍是 404。 */
    @Test
    void getTaskFile_marksNullFilePathAs404() {
        DataExportTask noPath = new DataExportTask();
        noPath.setTaskId("T-nopath");
        noPath.setStatus("SUCCESS");
        when(taskMapper.selectById("T-nopath")).thenReturn(noPath);

        BusinessException e = assertThrows(BusinessException.class, () -> service.getTaskFile("T-nopath"));
        assertEquals(404, e.getCode());
    }

    /** 记录说成功、路径也在，但物理文件已被删 → 404。 */
    @Test
    void getTaskFile_marksVanishedFileAs404() {
        DataExportTask vanished = new DataExportTask();
        vanished.setTaskId("T-gone");
        vanished.setStatus("SUCCESS");
        vanished.setFilePath(tempDir.resolve("never-written.csv").toString());
        when(taskMapper.selectById("T-gone")).thenReturn(vanished);

        BusinessException e = assertThrows(BusinessException.class, () -> service.getTaskFile("T-gone"));
        assertEquals(404, e.getCode());
        assertEquals("导出文件尚未生成完成", e.getMessage());
    }

    /** 正常路径：SUCCESS + 文件真实存在 → 原样返回，不抛异常。 */
    @Test
    void getTaskFile_returnsPathWhenReady() throws Exception {
        Path file = tempDir.resolve("ready.csv");
        Files.writeString(file, "id\n1\n");
        DataExportTask done = new DataExportTask();
        done.setTaskId("T-ok");
        done.setStatus("SUCCESS");
        done.setFilePath(file.toString());
        when(taskMapper.selectById("T-ok")).thenReturn(done);

        assertEquals(file, service.getTaskFile("T-ok"));
    }

    /** 删除不存在的任务 → 404；正在运行 → 409（状态冲突，不是找不到）。 */
    @Test
    void deleteTask_uses404ForMissingAnd409ForRunning() {
        when(taskMapper.selectById("nope")).thenReturn(null);
        BusinessException missing = assertThrows(BusinessException.class, () -> service.deleteTask("nope"));
        assertEquals(404, missing.getCode());

        DataExportTask running = new DataExportTask();
        running.setTaskId("T-run");
        running.setStatus("RUNNING");
        when(taskMapper.selectById("T-run")).thenReturn(running);
        BusinessException conflict = assertThrows(BusinessException.class, () -> service.deleteTask("T-run"));
        assertEquals(409, conflict.getCode());
        assertEquals("正在运行的导出任务不能删除", conflict.getMessage());
    }
}
