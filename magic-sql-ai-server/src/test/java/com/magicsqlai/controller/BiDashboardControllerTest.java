package com.magicsqlai.controller;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.GlobalExceptionHandler;
import com.magicsqlai.entity.BiDashboard;
import com.magicsqlai.mapper.BiDashboardMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.time.LocalDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@DisplayName("BI 看板控制器")
class BiDashboardControllerTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private BiDashboardMapper dashboardMapper;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        dashboardMapper = mock(BiDashboardMapper.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new BiDashboardController(dashboardMapper))
                .setControllerAdvice(new GlobalExceptionHandler())
                .build();
    }

    @Test
    @DisplayName("无 keyword 列表按更新时间倒序并返回完整 data")
    void listWithoutKeywordOrdersByUpdateTime() throws Exception {
        BiDashboard first = dashboard(2L, "销售看板", "[]");
        BiDashboard second = dashboard(1L, "库存看板", "[]");
        when(dashboardMapper.selectList(any())).thenReturn(List.of(first, second));

        mockMvc.perform(get("/api/bi/dashboard/list"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].id").value(2))
                .andExpect(jsonPath("$.data[0].name").value("销售看板"));

        LambdaQueryWrapper<BiDashboard> wrapper = capturedListWrapper();
        assertThat(wrapper.getParamNameValuePairs()).isEmpty();
        assertThat(wrapper.getSqlSegment()).containsIgnoringCase("ORDER BY update_time DESC");
    }

    @Test
    @DisplayName("keyword 同时模糊匹配名称和描述且参数不丢失")
    void listWithKeywordBuildsNameOrDescriptionFilter() throws Exception {
        when(dashboardMapper.selectList(any())).thenReturn(List.of());

        mockMvc.perform(get("/api/bi/dashboard/list").param("keyword", "季度 销售"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data").isArray());

        LambdaQueryWrapper<BiDashboard> wrapper = capturedListWrapper();
        assertThat(wrapper.getSqlSegment())
                .containsIgnoringCase("name LIKE")
                .containsIgnoringCase("description LIKE")
                .containsIgnoringCase("OR")
                .containsIgnoringCase("ORDER BY update_time DESC");
        assertThat(wrapper.getParamNameValuePairs().values())
                .containsExactlyInAnyOrder("%季度 销售%", "%季度 销售%");
    }

    @Test
    @DisplayName("空白 keyword 不生成 LIKE 条件")
    void blankKeywordDoesNotAddFilter() throws Exception {
        when(dashboardMapper.selectList(any())).thenReturn(List.of());

        mockMvc.perform(get("/api/bi/dashboard/list").param("keyword", "   "))
                .andExpect(jsonPath("$.code").value(200));

        LambdaQueryWrapper<BiDashboard> wrapper = capturedListWrapper();
        assertThat(wrapper.getSqlSegment()).doesNotContainIgnoringCase("LIKE");
        assertThat(wrapper.getParamNameValuePairs()).isEmpty();
    }

    @Test
    @DisplayName("列表持久层异常转为失败 Result")
    void listMapperFailureReturnsErrorResult() throws Exception {
        when(dashboardMapper.selectList(any())).thenThrow(new IllegalStateException("H2 unavailable"));

        mockMvc.perform(get("/api/bi/dashboard/list"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("IllegalStateException: H2 unavailable"))
                .andExpect(jsonPath("$.data").doesNotExist());
    }

    @Test
    @DisplayName("详情精确按 id 查询并返回布局")
    void detailReturnsDashboardByExactId() throws Exception {
        BiDashboard found = dashboard(7L, "经营看板", "[{\"i\":\"w-1\"}]");
        when(dashboardMapper.selectById(7L)).thenReturn(found);

        mockMvc.perform(get("/api/bi/dashboard/7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(7))
                .andExpect(jsonPath("$.data.name").value("经营看板"))
                .andExpect(jsonPath("$.data.layout").value("[{\"i\":\"w-1\"}]"));

        verify(dashboardMapper).selectById(7L);
    }

    @Test
    @DisplayName("不存在的详情返回业务 code=404")
    void detailMissingReturnsBusinessNotFound() throws Exception {
        when(dashboardMapper.selectById(404L)).thenReturn(null);

        mockMvc.perform(get("/api/bi/dashboard/404"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(404))
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.message").value("看板不存在或已删除: 404"));
    }

    @Test
    @DisplayName("非数字 id 返回参数错误且不访问 Mapper")
    void nonNumericIdIsRejectedBeforeMapper() throws Exception {
        mockMvc.perform(get("/api/bi/dashboard/not-a-number"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("参数类型错误: id"));

        verifyNoInteractions(dashboardMapper);
    }

    @Test
    @DisplayName("创建忽略客户端 id 与审计字段并返回数据库生成 id")
    void createClearsClientManagedFieldsAndReturnsGeneratedId() throws Exception {
        doAnswer(invocation -> {
            BiDashboard value = invocation.getArgument(0);
            value.setId(31L);
            return 1;
        }).when(dashboardMapper).insert(any(BiDashboard.class));
        String body = "{\"id\":999,\"name\":\"新看板\",\"description\":\"说明\"," 
                + "\"layout\":\"[{\\\"i\\\":\\\"w-1\\\"}]\",\"deleted\":1,"
                + "\"createTime\":\"2020-01-01T00:00:00\",\"updateTime\":\"2020-01-02T00:00:00\"}";

        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(31))
                .andExpect(jsonPath("$.data.name").value("新看板"))
                .andExpect(jsonPath("$.data.layout").value("[{\"i\":\"w-1\"}]"))
                .andExpect(jsonPath("$.data.deleted").doesNotExist())
                .andExpect(jsonPath("$.data.createTime").doesNotExist())
                .andExpect(jsonPath("$.data.updateTime").doesNotExist());

        ArgumentCaptor<BiDashboard> captor = ArgumentCaptor.forClass(BiDashboard.class);
        verify(dashboardMapper).insert(captor.capture());
        BiDashboard inserted = captor.getValue();
        assertThat(inserted.getId()).isEqualTo(31L);
        assertThat(inserted.getDeleted()).isNull();
        assertThat(inserted.getCreateTime()).isNull();
        assertThat(inserted.getUpdateTime()).isNull();
    }

    @Test
    @DisplayName("创建时空布局归一化为 JSON 空数组")
    void createNormalizesMissingLayoutToEmptyArray() throws Exception {
        when(dashboardMapper.insert(any())).thenReturn(1);

        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"空看板\"}"))
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.layout").value("[]"));

        ArgumentCaptor<BiDashboard> captor = ArgumentCaptor.forClass(BiDashboard.class);
        verify(dashboardMapper).insert(captor.capture());
        assertThat(captor.getValue().getLayout()).isEqualTo("[]");
    }

    @Test
    @DisplayName("创建缺失名称返回 400 且不持久化")
    void createRejectsMissingName() throws Exception {
        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"layout\":\"[]\"}"))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("看板名称不能为空"));

        verify(dashboardMapper, never()).insert(any());
    }

    @Test
    @DisplayName("名称 201 字符被拒绝且 200 字符边界允许")
    void createEnforcesNameLengthBoundary() throws Exception {
        when(dashboardMapper.insert(any())).thenReturn(1);

        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("名".repeat(200), "[]")))
                .andExpect(jsonPath("$.code").value(200));
        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("名".repeat(201), "[]")))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("看板名称长度不能超过 200 个字符"));

        verify(dashboardMapper, times(1)).insert(any());
    }

    @Test
    @DisplayName("非法布局 JSON 返回 400 且不持久化")
    void createRejectsMalformedLayoutJson() throws Exception {
        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("坏布局", "[{")))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value(org.hamcrest.Matchers.startsWith("看板布局不是合法 JSON:")));

        verify(dashboardMapper, never()).insert(any());
    }

    @Test
    @DisplayName("布局必须是数组而非对象或 JSON null")
    void createRejectsNonArrayLayouts() throws Exception {
        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("对象布局", "{}")))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("看板布局必须是 JSON 数组"));
        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("空值布局", "null")))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("看板布局必须是 JSON 数组"));

        verify(dashboardMapper, never()).insert(any());
    }

    @Test
    @DisplayName("布局 UTF-8 字节数恰为 64KB 时允许持久化")
    void createAcceptsLayoutAtExactByteLimit() throws Exception {
        String layout = "[\"" + "a".repeat(65_532) + "\"]";
        assertThat(layout.getBytes(java.nio.charset.StandardCharsets.UTF_8)).hasSize(65_536);
        when(dashboardMapper.insert(any())).thenReturn(1);

        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("边界看板", layout)))
                .andExpect(jsonPath("$.code").value(200));

        verify(dashboardMapper).insert(any());
    }

    @Test
    @DisplayName("布局超过 64KB 时返回 400 且不持久化")
    void createRejectsLayoutAboveByteLimit() throws Exception {
        String layout = "[\"" + "a".repeat(65_533) + "\"]";

        mockMvc.perform(post("/api/bi/dashboard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("超限看板", layout)))
                .andExpect(jsonPath("$.code").value(400))
                .andExpect(jsonPath("$.message").value("看板布局超过 64KB 上限，请减少部件数量"));

        verify(dashboardMapper, never()).insert(any());
    }

    @Test
    @DisplayName("更新先校验存在性，覆盖路径 id 并回读持久化结果")
    void updateUsesPathIdAndReturnsReloadedRow() throws Exception {
        BiDashboard existing = dashboard(8L, "旧看板", "[]");
        BiDashboard reloaded = dashboard(8L, "新看板", "[{\"i\":\"saved\"}]");
        when(dashboardMapper.selectById(8L)).thenReturn(existing, reloaded);
        when(dashboardMapper.updateById(any())).thenReturn(1);
        String body = "{\"id\":999,\"name\":\"新看板\",\"layout\":\"[{\\\"i\\\":\\\"saved\\\"}]\","
                + "\"deleted\":1,\"createTime\":\"2020-01-01T00:00:00\"}";

        mockMvc.perform(put("/api/bi/dashboard/8")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.data.id").value(8))
                .andExpect(jsonPath("$.data.name").value("新看板"))
                .andExpect(jsonPath("$.data.layout").value("[{\"i\":\"saved\"}]"));

        ArgumentCaptor<BiDashboard> captor = ArgumentCaptor.forClass(BiDashboard.class);
        verify(dashboardMapper).updateById(captor.capture());
        assertThat(captor.getValue().getId()).isEqualTo(8L);
        assertThat(captor.getValue().getDeleted()).isNull();
        assertThat(captor.getValue().getCreateTime()).isNull();
        verify(dashboardMapper, times(2)).selectById(8L);
    }

    @Test
    @DisplayName("更新不存在记录返回 404 且不执行写入")
    void updateMissingDoesNotWrite() throws Exception {
        when(dashboardMapper.selectById(99L)).thenReturn(null);

        mockMvc.perform(put("/api/bi/dashboard/99")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"新名\",\"layout\":\"[]\"}"))
                .andExpect(jsonPath("$.code").value(404))
                .andExpect(jsonPath("$.message").value("看板不存在或已删除: 99"));

        verify(dashboardMapper, never()).updateById(any());
    }

    @Test
    @DisplayName("更新布局非法时不执行 updateById")
    void updateRejectsInvalidLayoutBeforeWrite() throws Exception {
        when(dashboardMapper.selectById(8L)).thenReturn(dashboard(8L, "旧看板", "[]"));

        mockMvc.perform(put("/api/bi/dashboard/8")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(jsonBody("新看板", "not-json")))
                .andExpect(jsonPath("$.code").value(400));

        verify(dashboardMapper, never()).updateById(any());
    }

    @Test
    @DisplayName("删除精确调用逻辑删除入口并返回空 data")
    void deleteCallsMapperWithExactId() throws Exception {
        when(dashboardMapper.deleteById(12L)).thenReturn(1);

        mockMvc.perform(delete("/api/bi/dashboard/12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(200))
                .andExpect(jsonPath("$.message").value("success"))
                .andExpect(jsonPath("$.data").doesNotExist());

        verify(dashboardMapper).deleteById(12L);
    }

    @Test
    @DisplayName("删除持久层异常返回失败 Result")
    void deleteMapperFailureReturnsErrorResult() throws Exception {
        when(dashboardMapper.deleteById(12L)).thenThrow(new IllegalStateException("delete failed"));

        mockMvc.perform(delete("/api/bi/dashboard/12"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(500))
                .andExpect(jsonPath("$.message").value("IllegalStateException: delete failed"));
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private LambdaQueryWrapper<BiDashboard> capturedListWrapper() {
        ArgumentCaptor<LambdaQueryWrapper> captor = ArgumentCaptor.forClass(LambdaQueryWrapper.class);
        verify(dashboardMapper).selectList(captor.capture());
        TableInfoHelper.initTableInfo(
                new MapperBuilderAssistant(new MybatisConfiguration(), ""), BiDashboard.class);
        return captor.getValue();
    }

    private String jsonBody(String name, String layout) throws Exception {
        BiDashboard dashboard = new BiDashboard();
        dashboard.setName(name);
        dashboard.setLayout(layout);
        return objectMapper.writeValueAsString(dashboard);
    }

    private static BiDashboard dashboard(Long id, String name, String layout) {
        BiDashboard dashboard = new BiDashboard();
        dashboard.setId(id);
        dashboard.setName(name);
        dashboard.setDescription(name + "说明");
        dashboard.setLayout(layout);
        dashboard.setDeleted(0);
        dashboard.setCreateTime(LocalDateTime.of(2026, 8, 1, 9, 0));
        dashboard.setUpdateTime(LocalDateTime.of(2026, 8, 2, 10, 0));
        return dashboard;
    }
}
