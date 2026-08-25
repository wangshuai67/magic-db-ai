package com.magicsqlai.rocketmq.controller;

import com.magicsqlai.rocketmq.service.RocketMqService;
import com.magicsqlai.rocketmq.vo.RocketMqConsumerGroupPageVO;
import com.magicsqlai.rocketmq.vo.RocketMqMessageVO;
import com.magicsqlai.rocketmq.vo.RocketMqSendResultVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicDetailVO;
import com.magicsqlai.rocketmq.vo.RocketMqTopicPageVO;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class RocketMqControllerTest {

    private final RocketMqService service = mock(RocketMqService.class);
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new RocketMqController(service)).build();
    }

    @Test
    void exposesEveryPhaseOneEndpointWithResultEnvelope() throws Exception {
        when(service.testConnection(7L)).thenReturn(true);
        when(service.topics(any())).thenReturn(new RocketMqTopicPageVO());
        when(service.topicDetail(any())).thenReturn(new RocketMqTopicDetailVO());
        when(service.sendMessage(any())).thenReturn(new RocketMqSendResultVO());
        when(service.viewMessage(any())).thenReturn(new RocketMqMessageVO());
        when(service.consumerGroups(any())).thenReturn(new RocketMqConsumerGroupPageVO());

        postJson("/api/rocketmq/test-connection", "{\"id\":7,\"name\":\"RocketMQ Test\",\"dbType\":\"ROCKETMQ\"}")
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").value(true));
        postJson("/api/rocketmq/topics", "{\"dataSourceId\":7}").andExpect(status().isOk());
        postJson("/api/rocketmq/topic-detail", "{\"dataSourceId\":7,\"topicName\":\"orders\"}")
                .andExpect(status().isOk());
        postJson("/api/rocketmq/topic/create", "{\"dataSourceId\":7,\"topicName\":\"orders\",\"queueNums\":8,\"confirmation\":\"CREATE TOPIC orders\"}")
                .andExpect(status().isOk());
        postJson("/api/rocketmq/topic/delete", "{\"dataSourceId\":7,\"topicName\":\"orders\",\"confirmation\":\"DELETE TOPIC orders\"}")
                .andExpect(status().isOk());
        postJson("/api/rocketmq/message/send", "{\"dataSourceId\":7,\"topicName\":\"orders\",\"payload\":\"x\"}")
                .andExpect(status().isOk());
        postJson("/api/rocketmq/message/view", "{\"dataSourceId\":7,\"topicName\":\"orders\",\"msgId\":\"m1\"}")
                .andExpect(status().isOk());
        postJson("/api/rocketmq/consumer-groups", "{\"dataSourceId\":7}").andExpect(status().isOk());

        verify(service).createTopic(any());
        verify(service).deleteTopic(any());
    }

    @Test
    void validationRejectsMissingRequiredPayloadFields() throws Exception {
        postJson("/api/rocketmq/message/send", "{\"dataSourceId\":7,\"topicName\":\"orders\"}")
                .andExpect(status().isBadRequest());
        postJson("/api/rocketmq/topic/create", "{\"dataSourceId\":7,\"queueNums\":0}")
                .andExpect(status().isBadRequest());
        postJson("/api/rocketmq/message/view", "{\"dataSourceId\":7,\"topicName\":\"orders\"}")
                .andExpect(status().isBadRequest());
    }

    private org.springframework.test.web.servlet.ResultActions postJson(String path, String body) throws Exception {
        return mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content(body));
    }
}
