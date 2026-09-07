package com.magicsqlai.service.impl;

import com.baomidou.mybatisplus.core.conditions.Wrapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.config.DynamicDataSource;
import com.magicsqlai.dto.BackupTaskCreateDTO;
import com.magicsqlai.entity.BackupRecord;
import com.magicsqlai.entity.BackupTask;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.BackupRecordMapper;
import com.magicsqlai.mapper.BackupTaskMapper;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.vo.BackupTaskVO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentMatchers;
import org.mockito.MockedStatic;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.zip.GZIPOutputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.nullable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class BackupRestoreTaskTest {

    private BackupRecordMapper backupRecordMapper;
    private DataSourceMapper dataSourceMapper;
    private BackupTaskMapper backupTaskMapper;
    private BackupServiceImpl service;

    @TempDir
    Path tempDir;

    @BeforeEach
    void setUp() {
        backupRecordMapper = mock(BackupRecordMapper.class);
        dataSourceMapper = mock(DataSourceMapper.class);
        DataSourcePasswordCrypto passwordCrypto = mock(DataSourcePasswordCrypto.class);
        backupTaskMapper = mock(BackupTaskMapper.class);
        service = new BackupServiceImpl(backupRecordMapper, dataSourceMapper, passwordCrypto);
        ReflectionTestUtils.setField(service, "backupTaskMapper", backupTaskMapper);
    }

    @AfterEach
    void tearDown() {
        service.shutdownBackupTaskExecutor();
    }

    @Test
    void restoreRejectsBackupFileWithoutExecutableStatements() throws Exception {
        Path script = tempDir.resolve("empty.sql");
        Files.writeString(script, "-- only comments\n-- nothing to run\n", StandardCharsets.UTF_8);
        when(backupRecordMapper.selectById(42L)).thenReturn(backupRecord(42L, script, 0));

        BusinessException error = assertThrows(BusinessException.class,
                () -> invokeRestore(restoreTask("restore-empty"), restoreRequest(42L)));

        assertEquals("备份文件中没有可执行的 SQL 语句", error.getMessage());
    }

    @Test
    void restoreFailureReportsPartialRestoreAndTruncatedSql() throws Exception {
        Path script = tempDir.resolve("broken.sql");
        Files.writeString(script, "CREATE TABLE demo(id INTEGER);\nTHIS IS NOT VALID SQL;\n", StandardCharsets.UTF_8);
        when(backupRecordMapper.selectById(42L)).thenReturn(backupRecord(42L, script, 0));
        when(dataSourceMapper.selectById(7L)).thenReturn(sqliteDataSource());
        JdbcTemplate sqlite = sqliteJdbc(tempDir.resolve("restore-target.db"));

        BusinessException error;
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(
                            any(DataSource.class), nullable(String.class)))
                    .thenReturn(sqlite);
            error = assertThrows(BusinessException.class,
                    () -> invokeRestore(restoreTask("restore-broken"), restoreRequest(42L)));
        }

        assertTrue(error.getMessage().contains("第 2 条 SQL 执行失败"), error.getMessage());
        assertTrue(error.getMessage().contains("目标库可能已部分恢复"), error.getMessage());
        assertTrue(error.getMessage().contains("SQL: THIS IS NOT VALID SQL"), error.getMessage());
        assertEquals(1, sqlite.queryForObject(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'demo'", Integer.class));
    }

    @Test
    void restoreFailureReportsDeepestJdbcCause() throws Exception {
        Path script = tempDir.resolve("duplicate.sql");
        Files.writeString(script, "CREATE TABLE demo(id INTEGER);\n", StandardCharsets.UTF_8);
        when(backupRecordMapper.selectById(42L)).thenReturn(backupRecord(42L, script, 0));
        when(dataSourceMapper.selectById(7L)).thenReturn(sqliteDataSource());
        JdbcTemplate sqlite = sqliteJdbc(tempDir.resolve("restore-duplicate.db"));
        sqlite.execute("CREATE TABLE demo(id INTEGER)");

        BusinessException error;
        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(
                            any(DataSource.class), nullable(String.class)))
                    .thenReturn(sqlite);
            error = assertThrows(BusinessException.class,
                    () -> invokeRestore(restoreTask("restore-duplicate"), restoreRequest(42L)));
        }

        assertTrue(error.getMessage().contains("第 1 条 SQL 执行失败"), error.getMessage());
        assertTrue(error.getMessage().contains("table demo already exists"), error.getMessage());
        assertTrue(error.getMessage().contains("SQL: CREATE TABLE demo"), error.getMessage());
    }

    @Test
    void restoreDetectsGzipByFileExtensionAndExecutesStatements() throws Exception {
        Path script = tempDir.resolve("compressed.sql.gz");
        try (GZIPOutputStream gzip = new GZIPOutputStream(Files.newOutputStream(script))) {
            gzip.write("CREATE TABLE gz_demo(id INTEGER);\nINSERT INTO gz_demo VALUES (1);\n"
                    .getBytes(StandardCharsets.UTF_8));
        }
        when(backupRecordMapper.selectById(42L)).thenReturn(backupRecord(42L, script, 0));
        when(dataSourceMapper.selectById(7L)).thenReturn(sqliteDataSource());
        when(backupTaskMapper.update(any(BackupTask.class), ArgumentMatchers.<Wrapper<BackupTask>>any()))
                .thenReturn(1);
        JdbcTemplate sqlite = sqliteJdbc(tempDir.resolve("restore-gz.db"));
        BackupTask task = restoreTask("restore-gz");

        try (MockedStatic<DynamicDataSource> dynamicDataSource = mockStatic(DynamicDataSource.class)) {
            dynamicDataSource.when(() -> DynamicDataSource.getJdbcTemplate(
                            any(DataSource.class), nullable(String.class)))
                    .thenReturn(sqlite);
            invokeRestore(task, restoreRequest(42L));
        }

        assertEquals("COMPLETED", task.getStatus());
        assertEquals(Integer.valueOf(100), task.getProgress());
        assertEquals(2L, task.getCompletedUnits());
        assertEquals(2L, task.getSuccessUnits());
        assertEquals(0L, task.getFailedUnits());
        assertEquals("恢复完成", task.getCurrentStep());
        assertEquals("backup:42", task.getResultReference());
        assertEquals(0, task.getCancelable());
        assertEquals(1, sqlite.queryForObject("SELECT COUNT(*) FROM gz_demo", Integer.class));
    }

    @Test
    void createRestoreTaskRequiresBackupRecord() {
        BackupTaskCreateDTO request = new BackupTaskCreateDTO();
        request.setTaskType("RESTORE");

        BusinessException error = assertThrows(BusinessException.class, () -> service.createTask(request));

        assertEquals("恢复任务必须选择备份记录", error.getMessage());
    }

    @Test
    void createRestoreTaskRejectsBackupThatIsNotCompleted() {
        BackupRecord record = backupRecord(42L, tempDir.resolve("ignored.sql"), 0);
        record.setStatus("failed");
        when(backupRecordMapper.selectById(42L)).thenReturn(record);

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.createTask(restoreRequest(42L)));

        assertEquals("只能恢复已完成的备份", error.getMessage());
    }

    @Test
    void createRestoreTaskRejectsMissingBackupFile() {
        when(backupRecordMapper.selectById(42L))
                .thenReturn(backupRecord(42L, tempDir.resolve("missing.sql"), 0));

        BusinessException error = assertThrows(BusinessException.class,
                () -> service.createTask(restoreRequest(42L)));

        assertEquals("备份文件不存在，请重新创建备份", error.getMessage());
    }

    @Test
    void createRestoreTaskBackfillsDataSourceAndDatabaseFromBackup() throws Exception {
        Path script = tempDir.resolve("backup.sql");
        Files.writeString(script, "SELECT 1;\n", StandardCharsets.UTF_8);
        when(backupRecordMapper.selectById(42L)).thenReturn(backupRecord(42L, script, 0));
        when(dataSourceMapper.selectById(7L)).thenReturn(sqliteDataSource());
        CountDownLatch releaseWorkers = occupyBackupExecutor();
        try {
            BackupTaskCreateDTO request = new BackupTaskCreateDTO();
            request.setTaskType("RESTORE");
            request.setBackupId(42L);

            BackupTaskVO created = service.createTask(request);

            assertEquals("RESTORE", created.getTaskType());
            assertEquals("PENDING", created.getStatus());
            assertEquals(7L, created.getDataSourceId());
            assertEquals("appdb", created.getDatabaseName());
            assertEquals(42L, created.getBackupId());
            assertTrue(created.isCancelable());
            assertEquals(7L, request.getDataSourceId());
            assertEquals("appdb", request.getDatabaseName());
            verify(backupTaskMapper).insert(any(BackupTask.class));
        } finally {
            releaseWorkers.countDown();
        }
    }

    @Test
    void markTaskFailedDuringCancellationSettlesInCanceledState() {
        BackupTask task = restoreTask("restore-canceling");
        BackupTask cancelingSnapshot = restoreTask("restore-canceling");
        cancelingSnapshot.setStatus("CANCELING");
        cancelingSnapshot.setCancelable(0);
        cancelingSnapshot.setCurrentStep("正在安全停止，将在当前表或语句完成后停止");
        when(backupTaskMapper.update(any(BackupTask.class), ArgumentMatchers.<Wrapper<BackupTask>>any()))
                .thenReturn(0, 1);
        when(backupTaskMapper.selectById("restore-canceling")).thenReturn(cancelingSnapshot);

        ReflectionTestUtils.invokeMethod(service, "markTaskFailed", task, new IllegalStateException("disk full"));

        assertEquals("CANCELED", task.getStatus());
        assertEquals("任务已取消", task.getCurrentStep());
        assertNull(task.getErrorMessage());
        assertEquals(0, task.getCancelable());
        assertTrue(task.getFinishedAt() != null);
    }

    /** 占满备份执行器的两个工作线程，让 createTask 排入队列的恢复任务不真正执行。 */
    private CountDownLatch occupyBackupExecutor() throws InterruptedException {
        ThreadPoolExecutor executor = (ThreadPoolExecutor) ReflectionTestUtils.getField(service, "backupTaskExecutor");
        CountDownLatch workersStarted = new CountDownLatch(2);
        CountDownLatch releaseWorkers = new CountDownLatch(1);
        for (int i = 0; i < 2; i++) {
            executor.submit(() -> {
                workersStarted.countDown();
                try {
                    releaseWorkers.await();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                }
            });
        }
        assertTrue(workersStarted.await(2, TimeUnit.SECONDS));
        return releaseWorkers;
    }

    private void invokeRestore(BackupTask task, BackupTaskCreateDTO request) throws Exception {
        Class<?> runningType = nestedType("RunningBackupTask");
        Constructor<?> runningConstructor = runningType.getDeclaredConstructor(BackupTask.class, BackupTaskCreateDTO.class);
        runningConstructor.setAccessible(true);
        Object running = runningConstructor.newInstance(task, request);

        Class<?> listenerType = nestedType("TaskProgressListener");
        Constructor<?> listenerConstructor = listenerType.getDeclaredConstructor(BackupServiceImpl.class, runningType);
        listenerConstructor.setAccessible(true);
        Object listener = listenerConstructor.newInstance(service, running);

        Method restore = BackupServiceImpl.class.getDeclaredMethod("executeRestoreTask", runningType, listenerType);
        restore.setAccessible(true);
        try {
            restore.invoke(service, running, listener);
        } catch (InvocationTargetException e) {
            if (e.getCause() instanceof Exception exception) {
                throw exception;
            }
            throw e;
        }
    }

    private static Class<?> nestedType(String simpleName) {
        for (Class<?> type : BackupServiceImpl.class.getDeclaredClasses()) {
            if (simpleName.equals(type.getSimpleName())) {
                return type;
            }
        }
        throw new IllegalStateException("Missing nested type: " + simpleName);
    }

    private BackupRecord backupRecord(Long id, Path file, int compressed) {
        BackupRecord record = new BackupRecord();
        record.setId(id);
        record.setName("backup-" + id);
        record.setDataSourceId(7L);
        record.setDatabaseName("appdb");
        record.setStatus("completed");
        record.setCompressed(compressed);
        record.setFilePath(file.toString());
        return record;
    }

    private BackupTask restoreTask(String taskId) {
        BackupTask task = new BackupTask();
        LocalDateTime now = LocalDateTime.now();
        task.setTaskId(taskId);
        task.setTaskType("RESTORE");
        task.setTitle("restore test");
        task.setDataSourceId(7L);
        task.setDatabaseName("main");
        task.setBackupId(42L);
        task.setStatus("RUNNING");
        task.setProgress(0);
        task.setCurrentStep("准备恢复");
        task.setCompletedUnits(0L);
        task.setSuccessUnits(0L);
        task.setFailedUnits(0L);
        task.setCancelable(1);
        task.setCreatedAt(now);
        task.setStartedAt(now);
        task.setUpdatedAt(now);
        return task;
    }

    private BackupTaskCreateDTO restoreRequest(Long backupId) {
        BackupTaskCreateDTO request = new BackupTaskCreateDTO();
        request.setTaskType("RESTORE");
        request.setDataSourceId(7L);
        request.setDatabaseName("main");
        request.setBackupId(backupId);
        return request;
    }

    private DataSource sqliteDataSource() {
        DataSource dataSource = new DataSource();
        dataSource.setId(7L);
        dataSource.setName("sqlite-ds");
        dataSource.setDbType("SQLITE");
        dataSource.setDatabaseName("main");
        return dataSource;
    }

    private JdbcTemplate sqliteJdbc(Path file) {
        DriverManagerDataSource dataSource = new DriverManagerDataSource();
        dataSource.setDriverClassName("org.sqlite.JDBC");
        dataSource.setUrl("jdbc:sqlite:" + file.toAbsolutePath());
        return new JdbcTemplate(dataSource);
    }
}
