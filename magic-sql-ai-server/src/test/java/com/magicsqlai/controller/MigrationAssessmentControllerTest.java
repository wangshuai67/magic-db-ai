package com.magicsqlai.controller;

import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.service.MigrationAssessmentService;
import com.magicsqlai.vo.MigrationAssessmentReportVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * POST /api/migration/assess 的参数校验契约。
 *
 * <p>背景：DTO 原先没有任何校验注解，控制器也没有 @Valid。缺 targetDbType 的请求会一路走到
 * {@code TypeMappingHelper.getFamily(null)} 抛 NPE，接口返回 500。
 * tests/13_xinchuang 里那条「缺 targetDbType 返回 400」曾经是绿的，但绿的原因是配置里的
 * MYSQL_DS_ID 已失效、先命中了「数据源不存在」分支——换成有效数据源后 500 就暴露了。
 * 这里把 400 锁在控制器层，不再依赖数据源是否存在。
 */
class MigrationAssessmentControllerTest {

    private MigrationAssessmentService migrationAssessmentService;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        migrationAssessmentService = mock(MigrationAssessmentService.class);
        MigrationAssessmentController controller =
                new MigrationAssessmentController(migrationAssessmentService);
        mockMvc = MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    void missingTargetDbTypeIsRejectedAsBadRequestWithoutTouchingService() throws Exception {
        mockMvc.perform(post("/api/migration/assess")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"sourceDatabase\":\"shop\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("targetDbType 不能为空"));

        verify(migrationAssessmentService, never()).assess(any());
    }

    @Test
    void blankTargetDbTypeIsRejectedAsBadRequest() throws Exception {
        mockMvc.perform(post("/api/migration/assess")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"sourceDatabase\":\"shop\","
                                + "\"targetDbType\":\"   \"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("targetDbType 不能为空"));

        verify(migrationAssessmentService, never()).assess(any());
    }

    @Test
    void missingSourceConnectionIdIsRejectedAsBadRequest() throws Exception {
        mockMvc.perform(post("/api/migration/assess")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceDatabase\":\"shop\",\"targetDbType\":\"DM\"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("sourceConnectionId 不能为空"));

        verify(migrationAssessmentService, never()).assess(any());
    }

    @Test
    void validRequestReachesServiceAndReturnsReport() throws Exception {
        when(migrationAssessmentService.assess(any())).thenReturn(
                MigrationAssessmentReportVO.builder()
                        .overallRisk("MEDIUM")
                        .estimatedEffort("1-2 人天")
                        .totalObjects(7)
                        .typeIssues(List.of())
                        .objectIssues(List.of())
                        .recommendations(List.of())
                        .build());

        mockMvc.perform(post("/api/migration/assess")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"sourceDatabase\":\"shop\","
                                + "\"targetDbType\":\"DM\",\"targetVersion\":\"8.1\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.overallRisk").value("MEDIUM"))
                .andExpect(jsonPath("$.data.totalObjects").value(7));

        verify(migrationAssessmentService).assess(any());
    }

    /** sourceDatabase 允许为空（Oracle 等按 schema 组织的库不需要库名），不能误拦。 */
    @Test
    void absentSourceDatabaseIsStillAccepted() throws Exception {
        when(migrationAssessmentService.assess(any())).thenReturn(
                MigrationAssessmentReportVO.builder().overallRisk("LOW").build());

        mockMvc.perform(post("/api/migration/assess")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sourceConnectionId\":1,\"targetDbType\":\"ORACLE\"}"))
                .andExpect(jsonPath("$.code").value(200));

        verify(migrationAssessmentService).assess(any());
    }
}
