package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.driver.registry.DriverRegistryChangedException;
import com.magicsqlai.service.DriverCenterService;
import com.magicsqlai.service.DriverDownloadTaskService;
import com.magicsqlai.vo.DriverDownloadTaskVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class DriverDownloadTaskControllerTest {

    private DriverDownloadTaskService driverDownloadTaskService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        driverDownloadTaskService = mock(DriverDownloadTaskService.class);
        DriverCenterService driverCenterService = mock(DriverCenterService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(
                        new DriverCenterController(driverCenterService, driverDownloadTaskService))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void createDownloadTaskUsesRealRouteAndReturnsTaskJson() throws Exception {
        DriverDownloadTaskVO task = task("download-task-1", "PENDING", "等待下载", true);
        when(driverDownloadTaskService.createTask("mysql", 1)).thenReturn(task);

        mockMvc.perform(post("/api/drivers/mysql/libraries/1/download-tasks"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("download-task-1"))
                .andExpect(jsonPath("$.data.taskType").value("DRIVER_DOWNLOAD"))
                .andExpect(jsonPath("$.data.title").value("下载 MySQL 驱动"))
                .andExpect(jsonPath("$.data.driverKey").value("mysql"))
                .andExpect(jsonPath("$.data.driverName").value("MySQL"))
                .andExpect(jsonPath("$.data.libraryId").value(21))
                .andExpect(jsonPath("$.data.libraryIndex").value(1))
                .andExpect(jsonPath("$.data.libraryName").value("mysql-connector-j"))
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.currentStep").value("等待下载"))
                .andExpect(jsonPath("$.data.progress").doesNotExist())
                .andExpect(jsonPath("$.data.totalUnits").doesNotExist())
                .andExpect(jsonPath("$.data.cancelable").value(true));

        verify(driverDownloadTaskService).createTask("mysql", 1);
        verifyNoMoreInteractions(driverDownloadTaskService);
    }

    @Test
    void getDownloadTaskUsesRealRouteAndReturnsTaskJson() throws Exception {
        DriverDownloadTaskVO task = task("download-task-2", "RUNNING", "正在下载", true);
        task.setProgress(40);
        task.setCompletedUnits(400L);
        task.setTotalUnits(1000L);
        when(driverDownloadTaskService.getTask("download-task-2")).thenReturn(task);

        mockMvc.perform(get("/api/drivers/download-tasks/download-task-2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("download-task-2"))
                .andExpect(jsonPath("$.data.status").value("RUNNING"))
                .andExpect(jsonPath("$.data.currentStep").value("正在下载"))
                .andExpect(jsonPath("$.data.progress").value(40))
                .andExpect(jsonPath("$.data.completedUnits").value(400))
                .andExpect(jsonPath("$.data.totalUnits").value(1000))
                .andExpect(jsonPath("$.data.cancelable").value(true));

        verify(driverDownloadTaskService).getTask("download-task-2");
        verifyNoMoreInteractions(driverDownloadTaskService);
    }

    @Test
    void cancelDownloadTaskUsesRealRouteAndReturnsTaskJson() throws Exception {
        DriverDownloadTaskVO task = task("download-task-3", "CANCELING", "正在取消", false);
        when(driverDownloadTaskService.cancelTask("download-task-3")).thenReturn(task);

        mockMvc.perform(post("/api/drivers/download-tasks/download-task-3/cancel"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.taskId").value("download-task-3"))
                .andExpect(jsonPath("$.data.taskType").value("DRIVER_DOWNLOAD"))
                .andExpect(jsonPath("$.data.driverKey").value("mysql"))
                .andExpect(jsonPath("$.data.libraryIndex").value(1))
                .andExpect(jsonPath("$.data.status").value("CANCELING"))
                .andExpect(jsonPath("$.data.currentStep").value("正在取消"))
                .andExpect(jsonPath("$.data.cancelable").value(false));

        verify(driverDownloadTaskService).cancelTask("download-task-3");
        verifyNoMoreInteractions(driverDownloadTaskService);
    }

    @Test
    void retryDownloadTaskReturnsRegistryChangedAsHttp409() throws Exception {
        when(driverDownloadTaskService.retryTask("stale-task"))
                .thenThrow(new DriverRegistryChangedException());

        mockMvc.perform(post("/api/drivers/download-tasks/stale-task/retry"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(409))
                .andExpect(jsonPath("$.message").value("REGISTRY_CHANGED"));

        verify(driverDownloadTaskService).retryTask("stale-task");
        verifyNoMoreInteractions(driverDownloadTaskService);
    }

    @Test
    void retryDownloadTaskUsesRealRouteAndReturnsLineage() throws Exception {
        DriverDownloadTaskVO task = task("download-task-4", "PENDING", "PENDING", true);
        task.setRetryOfTaskId("download-task-3");
        task.setRecoverable(false);
        when(driverDownloadTaskService.retryTask("download-task-3")).thenReturn(task);

        mockMvc.perform(post("/api/drivers/download-tasks/download-task-3/retry"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.taskId").value("download-task-4"))
                .andExpect(jsonPath("$.data.retryOfTaskId").value("download-task-3"))
                .andExpect(jsonPath("$.data.status").value("PENDING"));

        verify(driverDownloadTaskService).retryTask("download-task-3");
        verifyNoMoreInteractions(driverDownloadTaskService);
    }

    private DriverDownloadTaskVO task(String taskId, String status, String currentStep, boolean cancelable) {
        return DriverDownloadTaskVO.builder()
                .taskId(taskId)
                .taskType("DRIVER_DOWNLOAD")
                .title("下载 MySQL 驱动")
                .driverKey("mysql")
                .driverName("MySQL")
                .libraryId(21L)
                .libraryIndex(1)
                .libraryName("mysql-connector-j")
                .status(status)
                .currentStep(currentStep)
                .cancelable(cancelable)
                .build();
    }
}
